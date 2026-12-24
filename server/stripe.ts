// Paying into the balance with Stripe, and taking a refund back out of it. No library: plain calls to
// Stripe's HTTP API, and the signature of what Stripe sends us is checked with Web Crypto, so the same
// code runs in development and in the hosted Worker. This file has no Node imports.
//
// The Stripe account is shared with other services of the company. Every endpoint of the account is told
// about every payment, so everything made here carries the mark below and nothing without it is touched.

import type { Db } from './db.ts';
import { MICRO, balanceOf, refundOut, topUp } from './ledger.ts';

export interface Stripe {
  /** The secret key and the signing secret of our endpoint, read when needed and never kept in a page or a log. */
  key: () => string;
  hook: () => string;
  go?: typeof fetch;
}

const MARK = 'video_topup';
/** Whole US dollars one payment may add. */
export const TOPUP_MIN = 5;
export const TOPUP_MAX = 500;
/** Stripe counts US dollars in cents; the balance is kept in millionths of a dollar. */
const CENT = MICRO / 100;
/** A message from Stripe older than this is not believed (a copy sent again by someone else). */
const MAX_AGE_S = 300;

export class StripeProblem extends Error {}

async function call(stripe: Stripe, method: 'GET' | 'POST', path: string, fields?: Record<string, string>): Promise<any> {
  const res = await (stripe.go ?? fetch)('https://api.stripe.com/v1/' + path, {
    method,
    headers: { authorization: 'Bearer ' + stripe.key(), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    body: fields ? new URLSearchParams(fields).toString() : undefined,
  });
  const data = await res.json().catch(() => null) as any;
  if (!res.ok || !data) throw new StripeProblem(`stripe answered ${res.status}: ${String(data?.error?.message ?? '').slice(0, 200)}`);
  return data;
}

/** Opens a payment page at Stripe for this user and amount. The user is sent to the address returned. */
export async function startTopUp(stripe: Stripe, user: { id: string; email: string }, dollars: number, origin: string): Promise<{ url: string }> {
  const session = await call(stripe, 'POST', 'checkout/sessions', {
    mode: 'payment',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(dollars * 100),
    'line_items[0][price_data][product_data][name]': `Balance top-up (US$${dollars})`,
    client_reference_id: user.id,
    customer_email: user.email,
    'metadata[kind]': MARK,
    'metadata[user]': user.id,
    'payment_intent_data[metadata][kind]': MARK,
    'payment_intent_data[metadata][user]': user.id,
    success_url: origin + '/credits?paid={CHECKOUT_SESSION_ID}',
    cancel_url: origin + '/credits',
  });
  if (typeof session.url !== 'string') throw new StripeProblem('stripe gave no payment page');
  return { url: session.url };
}

/** Puts a paid session into the balance, once however often it is reported. True when it is in (now or before). */
async function settle(db: Db, session: any, at: string): Promise<boolean> {
  if (session?.metadata?.kind !== MARK || session.mode !== 'payment') return false;
  if (session.payment_status !== 'paid' || session.currency !== 'usd') return false;
  const user = String(session.metadata.user ?? '');
  const intent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  const cents = Number(session.amount_total);
  if (!user || typeof intent !== 'string' || !Number.isInteger(cents) || cents <= 0) return false;
  if (!(await db.get('select 1 from video_users where id = ?', user))) return false;
  // The row is the lock: only the report that makes it adds to the balance.
  const made = await db.run('insert into video_payments (id, session, user_id, amount, refunded, created_at) values (?, ?, ?, ?, 0, ?) on conflict(id) do nothing',
    intent, String(session.id), user, cents * CENT, at);
  if (made) await topUp(db, user, cents * CENT, 'stripe:' + intent, at);
  return true;
}

/** The user came back from the payment page: ask Stripe about that session and put it in if it was paid. */
export async function confirmTopUp(stripe: Stripe, db: Db, user: string, sessionId: string, at: string): Promise<boolean> {
  if (!/^cs_[A-Za-z0-9_]{10,200}$/.test(sessionId)) return false;
  const session = await call(stripe, 'GET', 'checkout/sessions/' + sessionId);
  if (session?.metadata?.user !== user) return false;
  return settle(db, session, at);
}

/** A refund made at Stripe leaves the balance too. What the user has already spent cannot be taken; the rest is noted. */
async function refunded(db: Db, charge: any, at: string): Promise<void> {
  const intent = typeof charge?.payment_intent === 'string' ? charge.payment_intent : charge?.payment_intent?.id;
  const cents = Number(charge?.amount_refunded);
  if (typeof intent !== 'string' || !Number.isInteger(cents) || cents <= 0) return;
  const paid = await db.get<{ user_id: string; amount: number; refunded: number }>('select user_id, amount, refunded from video_payments where id = ?', intent);
  if (!paid) return; // not one of ours
  const total = Math.min(cents * CENT, paid.amount);
  // Only the step from what was known before counts, and only the report that makes the step takes it.
  if (!(await db.run('update video_payments set refunded = ? where id = ? and refunded < ?', total, intent, total))) return;
  const step = total - paid.refunded;
  const taken = Math.min(step, Math.max(0, (await balanceOf(db, paid.user_id)).free));
  await refundOut(db, paid.user_id, taken, `stripe:${intent}` + (taken < step ? ` (${step - taken} already spent)` : ''), at);
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
function same(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** True when the body really came from Stripe: signed with our endpoint's secret, and not long ago. */
export async function signed(secret: string, body: string, header: string, now: Date): Promise<boolean> {
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = parts.find((p) => p[0] === 't')?.[1] ?? '';
  const given = parts.filter((p) => p[0] === 'v1').map((p) => p[1] ?? '');
  if (!/^\d+$/.test(t) || !given.length || Math.abs(now.getTime() / 1000 - Number(t)) > MAX_AGE_S) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const want = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`)));
  return given.some((g) => same(g, want));
}

/** What Stripe tells our endpoint. Anything that is not ours, or was handled before, is answered and left alone. */
export async function stripeHook(stripe: Stripe, db: Db, req: Request, now: Date): Promise<Response> {
  const body = await req.text();
  if (body.length > 1_000_000 || !(await signed(stripe.hook(), body, req.headers.get('stripe-signature') ?? '', now))) return new Response('bad signature', { status: 400 });
  let event: any;
  try { event = JSON.parse(body); } catch { return new Response('bad body', { status: 400 }); }
  const at = now.toISOString();
  const object = event?.data?.object;
  if (event?.type === 'checkout.session.completed' || event?.type === 'checkout.session.async_payment_succeeded') await settle(db, object, at);
  else if (event?.type === 'charge.refunded') await refunded(db, object, at);
  return new Response('ok');
}
