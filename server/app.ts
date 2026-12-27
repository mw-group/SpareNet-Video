// The video service API. One function, Request in and Response out, so the same code runs under Node
// (local development) and on a hosted platform (production). All routes live under /api/.
// This file has no Node imports.

import type { Db } from './db.ts';
import { admin, levelOf, sees, siteOf, topupsOf } from './admin.ts';
import { blueprint, works } from './works.ts';
import type { Adapter, Capability } from './adapters.ts';
import { credits, library } from './library.ts';
import { ASPECTS, Problem, subtitles, autopilot, copyProject, retakes, addFree, copyNode, editFree, editScript, givePicture, linkRef, placeExtra, removeNode, chat, ownPicture, refresh, settlePlan, confirmNode, confirmStep, createProject, estimate, listProjects, placeNodes, runNode, runStep, useVersion, versionsOf, view, writeScript, checkText, checkUpload, leave, type Env } from './engine.ts';
import { allow } from './limits.ts';
import { isSuspended } from './guard.ts';
import { balanceOf, topUp } from './ledger.ts';
import { STEPS } from './steps.ts';
import { StripeProblem, TOPUP_MAX, TOPUP_MIN, confirmTopUp, startTopUp, stripeHook, type Stripe } from './stripe.ts';

export interface Deps extends Env {
  /** Checks a sign-in token of the shared SpareNets account system. Null when the token is not valid. */
  verifyAccount?: (token: string) => Promise<{ id: string; email: string; name: string; by?: string } | null>;
  /** Address and publishable key of the account system, handed to the browser so it can show the sign-in form. */
  accounts?: { url: string; key: string };
  /** The version of the terms a user must have agreed to before using the service. Missing: nobody is asked. */
  terms?: string;
  /** Development only: sign in by e-mail alone and add test money. Never set in production. */
  devLogin?: boolean;
  /** E-mail addresses of the people who run the service. Only they reach /api/admin/. */
  admins?: string[];
  /** The addresses the people who run the service must come from. Empty or missing: from anywhere. */
  adminIps?: string[];
  /** The models each kind of work can go to, by name. The first one is used unless another is chosen in the admin pages. */
  choices?: Partial<Record<Capability, Record<string, Adapter>>>;
  /** What the service itself has paid the model companies and the most it may pay, in millionths of a US dollar. */
  spend?: { limit: number; spent(): Promise<number> };
  /** Paying into the balance. Without it the pages offer no top-up. */
  stripe?: Stripe;
}

interface About { bio: string; country: string; city: string; role: string; use: string; level: string; joined: string; seen: string | null; by: string }
interface User { id: string; email: string; name: string; avatar?: string | null; face?: Record<string, string | boolean> | null; about?: About }
/** What a person may tell about themselves, and what each answer has to look like. All of it is optional. */
const ABOUT: Record<string, (v: string) => boolean> = {
  bio: (v) => v.length <= 160,
  country: (v) => /^[A-Z]{2}$/.test(v),
  city: (v) => v.length <= 60,
  role: (v) => ['person', 'student', 'creator', 'company'].includes(v),
  use: (v) => ['short', 'ad', 'teach', 'story', 'other'].includes(v),
  level: (v) => ['new', 'some', 'pro'].includes(v),
};
/**
 * The face column holds one of two things: the address of an uploaded picture, or the choices of a drawn
 * face as JSON (short words and switches that the page turns into a picture).
 */
function shown(stored: string | null | undefined): { avatar: string | null; face: Record<string, string | boolean> | null } {
  if (!stored) return { avatar: null, face: null };
  if (!stored.startsWith('{')) return { avatar: stored, face: null };
  try { return { avatar: null, face: JSON.parse(stored) }; } catch { return { avatar: null, face: null }; }
}
/** Pictures a user may show as a face, and the most one may weigh (as base64 text). */
const AVATARS = ['image/png', 'image/jpeg', 'image/webp'];
const AVATAR_MOST = 700_000;
const COOKIE = 'vd_session';
const SESSION_DAYS = 30;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

/** Fields of a request that are choices from a fixed list, ids or file contents: not words a person wrote. */
const NOT_WORDS = new Set(['id', 'step', 'kind', 'version', 'from', 'like', 'aspect', 'quality', 'mime', 'data', 'op', 'what', 'which', 'after', 'size', 'angle', 'move', 'cut', 'purpose', 'scene', 'who', 'state']);

/** Everything in a request that a person wrote in words, one piece per line. */
export function wordsOf(value: unknown, key = ''): string {
  if (typeof value === 'string') return NOT_WORDS.has(key) || /^[0-9a-f-]{36}$/.test(value) ? '' : value.trim();
  if (Array.isArray(value)) return value.map((v) => wordsOf(v, key)).filter(Boolean).join('\n');
  if (value && typeof value === 'object') return Object.entries(value).map(([k, v]) => wordsOf(v, k)).filter(Boolean).join('\n');
  return '';
}

function cookieOf(req: Request): string {
  const m = (req.headers.get('cookie') ?? '').match(new RegExp(`(?:^|; )${COOKIE}=([^;]+)`));
  return m ? m[1] : '';
}

async function userOf(db: Db, req: Request, now: Date): Promise<User | null> {
  const token = cookieOf(req);
  if (!token) return null;
  const u = await db.get<Record<string, string | null>>(
    `select u.id, u.email, u.name, u.created_at, s.expires_at, p.name shown, p.avatar, p.bio, p.country, p.city, p.role, p.use, p.level, p.seen_at, p.seen_by
     from video_sessions s join video_users u on u.id = s.user_id left join video_profiles p on p.user_id = u.id where s.token = ?`, token);
  if (!u || u.expires_at! <= now.toISOString()) return null;
  const about: About = { bio: u.bio ?? '', country: u.country ?? '', city: u.city ?? '', role: u.role ?? '', use: u.use ?? '', level: u.level ?? '', joined: u.created_at!, seen: u.seen_at ?? null, by: u.seen_by ?? '' };
  return { id: u.id!, email: u.email!, name: u.shown || u.name!, ...shown(u.avatar), about };
}

async function signIn(db: Db, who: User, by: string, now: Date, secure: boolean): Promise<Response> {
  // An address is unique here. If another row holds it (a development sign-in, or an account that gave the address up), that row steps aside.
  await db.run("update video_users set email = id || ':' || email where email = ? and id <> ?", who.email, who.id);
  await db.run('insert into video_users (id, email, name, created_at) values (?, ?, ?, ?) on conflict(id) do update set email = excluded.email, name = excluded.name', who.id, who.email, who.name, now.toISOString());
  // Someone who deleted their account here and comes back starts as new (a stop by the content check stays in force).
  await db.run('delete from video_left where user_id = ?', who.id);
  await db.run('insert into video_profiles (user_id, seen_at, seen_by, updated_at) values (?, ?, ?, ?) on conflict(user_id) do update set seen_at = excluded.seen_at, seen_by = excluded.seen_by', who.id, now.toISOString(), by, now.toISOString());
  const token = crypto.randomUUID() + crypto.randomUUID();
  await db.run('insert into video_sessions (token, user_id, expires_at) values (?, ?, ?)', token, who.id, new Date(now.getTime() + SESSION_DAYS * 86400_000).toISOString());
  return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}` });
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  try {
    return await route(req, deps);
  } catch (e) {
    if (e instanceof Problem) return json({ error: e.code }, e.status);
    console.error(e);
    return json({ error: 'internal' }, 500);
  }
}

async function route(req: Request, deps: Deps): Promise<Response> {
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  const url = new URL(req.url);
  const fromOffice = !deps.adminIps?.length || deps.adminIps.includes(req.headers.get('cf-connecting-ip') ?? '');
  const path = url.pathname.replace(/\/+$/, '');
  const post = req.method === 'POST';
  const get = req.method === 'GET';
  // The body is read once and handed to whoever asks: the content check reads it before the route does.
  let read: Promise<Record<string, unknown>> | null = null;
  const body = () => (read ??= (async () => { try { return (await req.json()) as Record<string, unknown>; } catch { return {}; } })());
  let m: RegExpMatchArray | null;

  // The films shown to everyone, signed in or not.
  if (get && path === '/api/works') return json({ works: await works(db) });

  // Pictures and clips made locally. Addresses are unguessable; the files carry nothing but what was generated.
  if (get && (m = path.match(/^\/api\/files\/([0-9a-f-]{36})$/))) {
    const f = await deps.files.get(path);
    if (!f) return json({ error: 'not_found' }, 404);
    // A generated SVG must never be able to run script when opened on its own.
    const headers: Record<string, string> = { 'content-type': f.mime, 'cache-control': 'private, max-age=31536000, immutable', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes' };
    // Some browsers play a clip only when the server can hand out a part of it.
    const range = (req.headers.get('range') ?? '').match(/^bytes=(\d*)-(\d*)$/);
    if (range && (range[1] || range[2])) {
      const size = f.bytes.length;
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
      return new Response(f.bytes.subarray(start, end + 1) as BodyInit, { status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}` } });
    }
    return new Response(f.bytes as BodyInit, { headers });
  }

  if (get && path === '/api/config') return json({ ...(await siteOf(db)), topups: await topupsOf(db), accounts: deps.verifyAccount && deps.accounts ? deps.accounts : null, devLogin: !!deps.devLogin, aspects: ASPECTS, terms: deps.terms ?? null, hd: !!deps.adapters.video.hd, steps: STEPS.filter((s) => s !== 'sound' || !deps.absent?.includes('sound')), chat: !!deps.planner, retake: !!deps.retake });

  // Stripe reports payments and refunds here. It carries no session; its signature is what is checked.
  if (post && path === '/api/stripe/hook') return deps.stripe ? stripeHook(deps.stripe, db, req, now) : json({ error: 'not_found' }, 404);

  if (post && path === '/api/session') {
    // Many tries from one address in a short time are turned away, right or wrong.
    const from = req.headers.get('cf-connecting-ip');
    if (from && !(await allow(db, 'signin', from, now))) throw new Problem('slow_down', 429);
    const b = await body();
    if (deps.devLogin && typeof b.email === 'string' && /^[^@\s]+@[^@\s]+$/.test(b.email)) {
      const email = b.email.toLowerCase();
      if ((await levelOf(deps, email)) && !fromOffice) throw new Problem('admin_place', 403);
      const old = await db.get<{ id: string }>('select id from video_users where email = ?', email);
      return signIn(db, { id: old?.id ?? 'dev-' + crypto.randomUUID(), email, name: email.split('@')[0] }, 'dev', now, req.url.startsWith('https:'));
    }
    if (typeof b.token === 'string' && b.token.length <= 4096) {
      if (!deps.verifyAccount) throw new Problem('no_accounts', 501);
      const who = await deps.verifyAccount(b.token);
      if (!who) throw new Problem('bad_token', 401);
      if ((await levelOf(deps, who.email)) && !fromOffice) throw new Problem('admin_place', 403);
      return signIn(db, { id: who.id, email: who.email, name: who.name }, who.by ?? '', now, req.url.startsWith('https:'));
    }
    throw new Problem('bad_request');
  }
  if (req.method === 'DELETE' && path === '/api/session') {
    await db.run('delete from video_sessions where token = ?', cookieOf(req));
    return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` });
  }

  const signed = await userOf(db, req, now);
  const level = signed ? await levelOf(deps, signed.email) : null;
  // A person who runs the service is only that person at the office: from anywhere else the session counts for nothing.
  const user = level && !fromOffice ? null : signed;
  if (get && path === '/api/me') {
    if (!user) return json({ user: null, balance: null, away: !!signed });
    const agreed = !deps.terms || !!level || !!(await db.get('select 1 x from video_agreed where user_id = ? and version = ?', user.id, deps.terms));
    return json({ user, balance: level ? null : await balanceOf(db, user.id), admin: !!level, level, sees: level ? sees(level) : [], pay: !!deps.stripe, terms: deps.terms ?? null, agreed, suspended: !level && (await isSuspended(db, user.id)) });
  }
  if (!user) throw new Problem('sign_in', 401);

  // Nobody uses the service before agreeing to its terms, which includes stating to be 18 or older.
  if (deps.terms && !level) {
    if (post && path === '/api/agree') {
      const b = await body();
      if (b.version !== deps.terms || b.terms !== true || b.adult !== true) throw new Problem('bad_request');
      await db.run('insert into video_agreed (user_id, version, at) values (?, ?, ?) on conflict(user_id, version) do nothing', user.id, deps.terms, now.toISOString());
      return json({ ok: true });
    }
    if (!(await db.get('select 1 x from video_agreed where user_id = ? and version = ?', user.id, deps.terms))) throw new Problem('agree_first', 403);
  }
  // An account stopped by the content check can still look at what it has, and nothing else.
  if (!get && !level && (await isSuspended(db, user.id))) throw new Problem('suspended', 403);
  if (get && path === '/api/credits') return json(await credits(db, user.id));
  if (get && path === '/api/library') return json({ items: await library(db, user.id) });

  // Changing anything needs a request made by our own pages, not by a form on another site.
  if (!get) {
    const origin = req.headers.get('origin');
    if (origin && new URL(origin).host !== url.host) throw new Problem('bad_origin', 403);
  }

  // What a person shows and tells about themselves here. It is this service's own: the shared account is not touched.
  // A person deletes their account: only with their own address typed out, and never for the people who run the service.
  if (post && path === '/api/leave') {
    if (level) throw new Problem('admin_manages', 403);
    const b = await body();
    if (typeof b.confirm !== 'string' || b.confirm.trim().toLowerCase() !== user.email.toLowerCase()) throw new Problem('bad_confirm');
    await leave(deps, user.id);
    return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` });
  }

  if (post && path === '/api/profile') {
    const b = await body();
    const old = await db.get<Record<string, string | null>>('select name, avatar, bio, country, city, role, use, level from video_profiles where user_id = ?', user.id);
    const next: Record<string, string | null> = { name: '', avatar: null, bio: '', country: '', city: '', role: '', use: '', level: '', ...old };
    if (b.name !== undefined) {
      if (typeof b.name !== 'string' || b.name.trim().length > 40) throw new Problem('bad_name');
      next.name = b.name.trim();
    }
    // What a person shows of themselves is checked like anything else they write or bring.
    if (!level) await checkText(deps, user.id, null, [b.name, b.bio].filter((x) => typeof x === 'string' && x.trim()).join('\n'));
    for (const [field, fits] of Object.entries(ABOUT)) {
      if (b[field] === undefined) continue;
      const v = typeof b[field] === 'string' ? (b[field] as string).trim() : null;
      if (v === null || (v !== '' && !fits(v))) throw new Problem('bad_profile');
      next[field] = v;
    }
    if (b.avatar === null || b.face === null) next.avatar = null;
    if (b.face !== undefined && b.face !== null) {
      const f = b.face as Record<string, unknown>;
      const keys = typeof f === 'object' && !Array.isArray(f) ? Object.keys(f) : [];
      if (!keys.length || keys.length > 20 || !keys.every((k) => /^[A-Za-z]{1,20}$/.test(k) && (typeof f[k] === 'boolean' || (typeof f[k] === 'string' && /^[\w#(),.% -]{1,60}$/.test(f[k] as string))))) throw new Problem('bad_picture');
      next.avatar = JSON.stringify(f);
    }
    if (b.avatar !== undefined && b.avatar !== null) {
      const a = b.avatar as { mime?: unknown; data?: unknown };
      if (typeof a.mime !== 'string' || !AVATARS.includes(a.mime) || typeof a.data !== 'string' || !a.data || a.data.length > AVATAR_MOST || !/^[A-Za-z0-9+/]+=*$/.test(a.data)) throw new Problem('bad_picture');
      if (!level) await checkUpload(deps, user.id, null, { mime: a.mime, bytes: Uint8Array.from(atob(a.data), (c) => c.charCodeAt(0)) });
      next.avatar = await deps.files.put({ mime: a.mime, encoding: 'base64', body: a.data });
    }
    await db.run(`insert into video_profiles (user_id, name, avatar, bio, country, city, role, use, level, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(user_id) do update set name = excluded.name, avatar = excluded.avatar, bio = excluded.bio, country = excluded.country, city = excluded.city, role = excluded.role, use = excluded.use, level = excluded.level, updated_at = excluded.updated_at`,
      user.id, next.name, next.avatar, next.bio, next.country, next.city, next.role, next.use, next.level, now.toISOString());
    return json({ user: await userOf(db, req, now) });
  }

  if (post && path === '/api/dev/topup') {
    if (!deps.devLogin) throw new Problem('not_found', 404);
    const amount = Number((await body()).amount);
    if (!Number.isInteger(amount) || amount < 1 || amount > 1_000_000_000) throw new Problem('bad_amount');
    await topUp(db, user.id, amount, 'test money', now.toISOString());
    return json({ balance: await balanceOf(db, user.id) });
  }

  if (post && (path === '/api/topup' || path === '/api/topup/confirm')) {
    if (!deps.stripe) throw new Problem('not_found', 404);
    const b = await body();
    try {
      if (path === '/api/topup') {
        const dollars = Number(b.dollars);
        if (!Number.isInteger(dollars) || dollars < TOPUP_MIN || dollars > TOPUP_MAX) throw new Problem('bad_amount');
        return json(await startTopUp(deps.stripe, user, dollars, url.origin));
      }
      const paid = await confirmTopUp(deps.stripe, db, user.id, String(b.session ?? ''), now.toISOString());
      return json({ paid, balance: await balanceOf(db, user.id) });
    } catch (e) {
      if (!(e instanceof StripeProblem)) throw e;
      console.error(e.message);
      throw new Problem('pay_failed', 502);
    }
  }

  if (path.startsWith('/api/admin/')) {
    if (!level) throw new Problem('not_found', 404);
    return json(await admin(deps, { email: user.email.toLowerCase(), level }, req.method, path.slice('/api/admin/'.length), url.searchParams, post ? await body() : {}));
  }
  // The people who run the service do not make films with that account: it manages, nothing else.
  if (level) throw new Problem('admin_manages', 403);

  // While the service is paused for maintenance, people can look at what they have; nothing new is started.
  if (!get && (await siteOf(db)).maintenance) throw new Problem('maintenance', 503);

  // One person starts only so much in a stretch of time: a script gone wild, or an account used by a program, is slowed down.
  if (post) {
    const what = path === '/api/projects' ? 'projects' : /\/(run|run-step|refresh|auto|chat|retakes)$/.test(path) ? 'runs' : /\/(own|give)$/.test(path) ? 'uploads' : null;
    if (what && !(await allow(db, what, user.id, now))) throw new Problem('slow_down', 429);
  }

  // Whatever a user writes for a film is checked before anything is done with it.
  if (post && deps.guard && (m = path.match(/^\/api\/(projects|nodes)(?:\/([0-9a-f-]{36}))?/))) {
    const words = wordsOf(await body());
    if (words) {
      const project = !m[2] ? null : m[1] === 'projects' ? m[2] : (await db.get<{ project_id: string }>('select project_id from video_nodes where id = ?', m[2]))?.project_id ?? null;
      await checkText(deps, user.id, project, words);
    }
  }

  if (get && path === '/api/projects') return json({ projects: await listProjects(deps, user.id) });
  if (get && path === '/api/estimate') return json({ cost: await estimate(deps, Number(url.searchParams.get('seconds')), url.searchParams.get('quality')) });
  if (post && path === '/api/projects') {
    const b = await body();
    // "The same kind" as a shown film: how that one was made goes along under the new idea.
    const like = typeof b.like === 'string' && /^[0-9a-f-]{36}$/.test(b.like) ? await blueprint(db, user.id, b.like) : '';
    return json({ id: await createProject(deps, user.id, b, like) });
  }

  if ((m = path.match(/^\/api\/projects\/([0-9a-f-]{36})(?:\/(run-step|confirm-step))?$/))) {
    if (get && !m[2]) return json(await view(deps, user.id, m[1]));
    if (post && m[2]) {
      const step = String((await body()).step ?? '');
      if (!(STEPS as readonly string[]).includes(step)) throw new Problem('bad_step');
      return json(m[2] === 'run-step' ? await runStep(deps, user.id, m[1], step) : await confirmStep(deps, user.id, m[1], step));
    }
  }

  if (post && (m = path.match(/^\/api\/projects\/([0-9a-f-]{36})\/refresh$/))) {
    return json(await refresh(deps, user.id, m[1], (await body()).stop === true));
  }
  if (post && (m = path.match(/^\/api\/projects\/([0-9a-f-]{36})\/auto$/))) {
    return json(await autopilot(deps, user.id, m[1], (await body()).stop === true));
  }
  if (post && (m = path.match(/^\/api\/projects\/([0-9a-f-]{36})\/subtitles$/))) {
    return json(await subtitles(deps, user.id, m[1], (await body()).on !== false));
  }
  if (post && (m = path.match(/^\/api\/projects\/([0-9a-f-]{36})\/copy$/))) {
    return json(await copyProject(deps, user.id, m[1], await body()));
  }
  if (post && (m = path.match(/^\/api\/projects\/([0-9a-f-]{36})\/chat$/))) {
    await chat(deps, user.id, m[1], String((await body()).text ?? ''));
    return json({ ok: true });
  }
  if (post && (m = path.match(/^\/api\/projects\/([0-9a-f-]{36})\/plans\/(\d+)\/(apply|dismiss)$/))) {
    return json(await settlePlan(deps, user.id, m[1], Number(m[2]), m[3] === 'apply'));
  }

  if (post && (m = path.match(/^\/api\/projects\/([0-9a-f-]{36})\/layout$/))) {
    const places = (await body()).places;
    if (!Array.isArray(places)) throw new Problem('bad_place');
    await placeNodes(deps, user.id, m[1], places.map((p) => ({ id: String(p?.id ?? ''), x: Number(p?.x), y: Number(p?.y) })));
    return json({ ok: true });
  }

  if (post && (m = path.match(/^\/api\/projects\/([0-9a-f-]{36})\/(free|script-edit)$/))) {
    if (m[2] === 'free') return json(await addFree(deps, user.id, m[1], await body()));
    await editScript(deps, user.id, m[1], (await body()) as never);
    return json({ ok: true });
  }

  if (post && (m = path.match(/^\/api\/nodes\/([0-9a-f-]{36})\/(free|refs|extra|give|copy|remove)$/))) {
    const [, node, what] = m;
    const b = await body();
    if (what === 'copy') return json(await copyNode(deps, user.id, node, b));
    if (what === 'free') await editFree(deps, user.id, node, b);
    if (what === 'refs') await linkRef(deps, user.id, node, b);
    if (what === 'extra') await placeExtra(deps, user.id, node, b);
    if (what === 'give') await givePicture(deps, user.id, node, b);
    if (what === 'remove') await removeNode(deps, user.id, node);
    return json({ ok: true });
  }

  if (post && (m = path.match(/^\/api\/nodes\/([0-9a-f-]{36})\/retakes$/))) return json(await retakes(deps, user.id, m[1]));
  if ((m = path.match(/^\/api\/nodes\/([0-9a-f-]{36})\/(run|confirm|use|script|versions|own)$/))) {
    const [, node, what] = m;
    if (get && what === 'versions') return json({ versions: await versionsOf(deps, user.id, node) });
    if (post) {
      const b = await body();
      if (what === 'run') return json(await runNode(deps, user.id, node, typeof b.note === 'string' ? b.note : ''));
      if (what === 'own') return json(await ownPicture(deps, user.id, node, b));
      if (what === 'confirm') { await confirmNode(deps, user.id, node); return json({ ok: true }); }
      if (what === 'use') { await useVersion(deps, user.id, node, String(b.version ?? '')); return json({ ok: true }); }
      if (what === 'script') { await writeScript(deps, user.id, node, b.script, b.confirm === true); return json({ ok: true }); }
    }
  }

  return json({ error: 'not_found' }, 404);
}
