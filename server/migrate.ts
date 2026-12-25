// Changes to tables that already exist. schema.sql only creates what is missing, so a new column, a renamed
// one or a changed index needs a step here. Each step has a name and runs once per database; which ones ran
// is kept in video_migrations. Steps are only ever added at the end, never edited or removed.
// This file has no Node imports.

import type { Db } from './db.ts';

export const MIGRATIONS: { id: string; sql: string[] }[] = [
  // The order in which the chosen films are shown on the public pages: lower first.
  { id: '001_works_sort', sql: ['alter table video_works add column sort integer not null default 0'] },
];

export const MIGRATIONS_TABLE = 'create table if not exists video_migrations (id text primary key, at text not null)';

/** Runs the steps this database has not had yet, in order, and returns their names. */
export async function migrate(db: Db, at: string = new Date().toISOString()): Promise<string[]> {
  await db.run(MIGRATIONS_TABLE);
  const had = new Set((await db.all<{ id: string }>('select id from video_migrations')).map((r) => r.id));
  const ran: string[] = [];
  for (const m of MIGRATIONS) {
    if (had.has(m.id)) continue;
    for (const sql of m.sql) await db.run(sql);
    await db.run('insert into video_migrations (id, at) values (?, ?)', m.id, at);
    ran.push(m.id);
  }
  return ran;
}
