// The local database: Node's built-in SQLite behind the Db interface.

import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Db } from './db.ts';
import { MIGRATIONS, MIGRATIONS_TABLE } from './migrate.ts';

/** Open (and create when missing) a local database file. ':memory:' gives a throwaway one. */
export function openLocal(file: string): Db {
  const db = new DatabaseSync(file);
  db.exec('pragma foreign_keys = on');
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  // The same steps migrate() runs on a hosted database, done here before anything else can use the file.
  db.exec(MIGRATIONS_TABLE);
  for (const m of MIGRATIONS) {
    if (db.prepare('select 1 from video_migrations where id = ?').get(m.id)) continue;
    for (const sql of m.sql) db.exec(sql);
    db.prepare('insert into video_migrations (id, at) values (?, ?)').run(m.id, new Date().toISOString());
  }
  return {
    all: async (sql, ...p) => db.prepare(sql).all(...p).map((r) => ({ ...r })) as never,
    get: async (sql, ...p) => { const r = db.prepare(sql).get(...p); return (r ? { ...r } : undefined) as never; },
    run: async (sql, ...p) => Number(db.prepare(sql).run(...p).changes),
  };
}
