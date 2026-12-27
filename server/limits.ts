// How often one person or one address may do something in a stretch of time. A count per name and window is
// kept in the database; when the window is over the count starts again. This file has no Node imports.

import type { Db } from './db.ts';

export interface Limit { max: number; seconds: number }

/** What is counted, and how much of it is let through unless the admin pages say otherwise. */
export const LIMITS: Record<string, Limit> = {
  // Tries to sign in from one address.
  signin: { max: 20, seconds: 600 },
  // New films by one user.
  projects: { max: 20, seconds: 3600 },
  // Pieces of work started by one user (a click on "make", a step, a sentence in the chat box).
  runs: { max: 120, seconds: 600 },
  // Pictures of their own one user brings.
  uploads: { max: 60, seconds: 600 },
};
/** The most an admin can set for any of them, so that a slip of the finger does not switch a limit off. */
export const LIMIT_MOST = 100_000;

export async function limitOf(db: Db, name: string): Promise<Limit> {
  const own = LIMITS[name];
  if (!own) throw new Error('no such limit: ' + name);
  const set = Number((await db.get<{ value: string }>('select value from video_settings where key = ?', 'limit.' + name))?.value);
  return { max: Number.isInteger(set) && set > 0 ? set : own.max, seconds: own.seconds };
}

/**
 * Counts one more for `who` under `name`. False when that is over the limit; the try is still counted,
 * so that hammering does not get through as soon as the window turns.
 */
export async function allow(db: Db, name: string, who: string, now: Date): Promise<boolean> {
  const { max, seconds } = await limitOf(db, name);
  const window = Math.floor(now.getTime() / 1000 / seconds);
  const key = `${name}:${who}`;
  await db.run(
    `insert into video_rate (key, window, n) values (?, ?, 1)
     on conflict(key) do update set n = case when video_rate.window = excluded.window then video_rate.n + 1 else 1 end, window = excluded.window`, key, window);
  const row = await db.get<{ n: number }>('select n from video_rate where key = ?', key);
  return (row?.n ?? 1) <= max;
}

/** Counts of windows long over are of no use to anyone. Called from the daily round. */
export async function sweepLimits(db: Db, now: Date): Promise<void> {
  // The longest window is an hour; a day is far on the safe side for every one of them.
  for (const [name, l] of Object.entries(LIMITS)) await db.run('delete from video_rate where key like ? and window < ?', name + ':%', Math.floor(now.getTime() / 1000 / l.seconds) - Math.ceil(86400 / l.seconds));
}
