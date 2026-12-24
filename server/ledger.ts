// The money a user has with us, in US dollars. Nothing is ever changed or deleted here: every top-up, every
// amount set aside, every charge and every release is one more line, and a balance is always the sum of the
// lines. Amounts are whole millionths of a dollar, because one step of the work can cost less than a cent.
// This file has no Node imports.

import type { Db } from './db.ts';

/** One US dollar in the unit every amount is kept in. */
export const MICRO = 1_000_000;

export interface Balance { balance: number; held: number; free: number }

export async function balanceOf(db: Db, user: string): Promise<Balance> {
  const r = await db.get<{ a: number | null; h: number | null }>('select sum(amount) a, sum(held) h from video_ledger where user_id = ?', user);
  const balance = r?.a ?? 0;
  const held = r?.h ?? 0;
  return { balance, held, free: balance - held };
}

async function line(db: Db, user: string, kind: string, amount: number, held: number, job: string | null, note: string, at: string) {
  if (!Number.isInteger(amount) || !Number.isInteger(held)) throw new Error('amounts are whole numbers');
  await db.run('insert into video_ledger (user_id, kind, amount, held, job_id, note, created_at) values (?, ?, ?, ?, ?, ?, ?)', user, kind, amount, held, job, note, at);
}

export async function topUp(db: Db, user: string, amount: number, note: string, at: string) {
  if (amount <= 0) throw new Error('bad amount');
  await line(db, user, 'topup', amount, 0, null, note, at);
}

/** Sets money aside for a job that is about to start. False when the user does not have them free. */
export async function hold(db: Db, user: string, amount: number, job: string, at: string): Promise<boolean> {
  if (amount < 0) throw new Error('bad amount');
  if ((await balanceOf(db, user)).free < amount) return false;
  await line(db, user, 'hold', 0, amount, job, '', at);
  return true;
}

/** The job worked: what was set aside is taken. */
export async function charge(db: Db, user: string, amount: number, job: string, at: string) {
  await line(db, user, 'charge', -amount, -amount, job, '', at);
}

/** The job never went to a model (taken out of the queue, or its node was removed): what was set aside is free again. */
export async function release(db: Db, user: string, amount: number, job: string, at: string) {
  await line(db, user, 'release', 0, -amount, job, '', at);
}

/** A correction by the people who run the service, up or down. False when it would take more than the user has free. */
export async function adjust(db: Db, user: string, amount: number, note: string, at: string): Promise<boolean> {
  if (!amount) throw new Error('bad amount');
  if (amount < 0 && (await balanceOf(db, user)).free + amount < 0) return false;
  await line(db, user, 'adjust', amount, 0, null, note, at);
  return true;
}

/** Money paid back to the user outside (a refund at the payment company) leaves the balance. */
export async function refundOut(db: Db, user: string, amount: number, note: string, at: string) {
  await line(db, user, 'refund', -amount, 0, null, note, at);
}

/**
 * Balances used to be counted in credits. One credit became one US cent: every stored amount and every
 * set price is multiplied once, and a mark in the settings says that it was done.
 */
export async function toDollars(db: Db): Promise<void> {
  if (await db.get('select 1 from video_settings where key = ?', 'money')) return;
  // One cent in millionths of a dollar, written into the statements: a bound number would arrive as a fraction.
  await db.run('update video_ledger set amount = amount * 10000, held = held * 10000');
  await db.run('update video_jobs set held = held * 10000');
  await db.run('update video_versions set cost = cost * 10000');
  await db.run(`update video_settings set value = cast(cast(value as integer) * 10000 as text) where key like 'price.%'`);
  await db.run('insert into video_settings (key, value) values (?, ?)', 'money', 'usd-micro');
}
