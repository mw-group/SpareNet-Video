// Credits. Nothing is ever changed or deleted here: every top-up, every amount set aside, every charge
// and every release is one more line, and a balance is always the sum of the lines.
// This file has no Node imports.

import type { Db } from './db.ts';

export interface Balance { balance: number; held: number; free: number }

export async function balanceOf(db: Db, user: string): Promise<Balance> {
  const r = await db.get<{ a: number | null; h: number | null }>('select sum(amount) a, sum(held) h from video_ledger where user_id = ?', user);
  const balance = r?.a ?? 0;
  const held = r?.h ?? 0;
  return { balance, held, free: balance - held };
}

async function line(db: Db, user: string, kind: string, amount: number, held: number, job: string | null, note: string, at: string) {
  if (!Number.isInteger(amount) || !Number.isInteger(held)) throw new Error('credits are whole numbers');
  await db.run('insert into video_ledger (user_id, kind, amount, held, job_id, note, created_at) values (?, ?, ?, ?, ?, ?, ?)', user, kind, amount, held, job, note, at);
}

export async function topUp(db: Db, user: string, amount: number, note: string, at: string) {
  if (amount <= 0) throw new Error('bad amount');
  await line(db, user, 'topup', amount, 0, null, note, at);
}

/** Sets credits aside for a job that is about to start. False when the user does not have them free. */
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

/** The job did not work: what was set aside is free again. */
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
