// The local database: Node's built-in SQLite behind the Db interface.

import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Db } from './db.ts';

/** Open (and create when missing) a local database file. ':memory:' gives a throwaway one. */
export function openLocal(file: string): Db {
  const db = new DatabaseSync(file);
  db.exec('pragma foreign_keys = on');
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  return {
    all: async (sql, ...p) => db.prepare(sql).all(...p).map((r) => ({ ...r })) as never,
    get: async (sql, ...p) => { const r = db.prepare(sql).get(...p); return (r ? { ...r } : undefined) as never; },
    run: async (sql, ...p) => Number(db.prepare(sql).run(...p).changes),
  };
}
