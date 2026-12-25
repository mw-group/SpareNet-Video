// A copy of every table of the service, taken while it runs, and the way back from such a copy.
// The copy is plain data (table name -> rows), so it can be kept anywhere and read by anything.
// This file has no Node imports.

import type { Db, Row, Value } from './db.ts';

export type Dump = Record<string, Row[]>;
const PAGE = 2000;

/** The service's own tables, in the order they were created (a table is listed after the ones it points to). */
export async function tablesOf(db: Db): Promise<string[]> {
  const rows = await db.all<{ name: string }>(`select name from sqlite_master where type = 'table' and name like 'video\\_%' escape '\\' order by rowid`);
  return rows.map((r) => r.name).filter((n) => /^video_[a-z_]+$/.test(n));
}

/** All rows of one table, read a page at a time. */
export async function rowsOf(db: Db, table: string): Promise<Row[]> {
  if (!/^video_[a-z_]+$/.test(table)) throw new Error('not a table of the service: ' + table);
  const out: Row[] = [];
  for (;;) {
    const page = await db.all<Row>(`select * from ${table} order by rowid limit ${PAGE} offset ${out.length}`);
    out.push(...page);
    if (page.length < PAGE) return out;
  }
}

export async function dump(db: Db): Promise<Dump> {
  const out: Dump = {};
  for (const t of await tablesOf(db)) out[t] = await rowsOf(db, t);
  return out;
}

const quote = (v: Value): string => (v === null || v === undefined ? 'null' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

/** The statements that put one table's rows back, for a database that has the table and no rows in it. */
export function insertsFor(table: string, rows: Row[]): string[] {
  if (!/^video_[a-z_]+$/.test(table)) throw new Error('not a table of the service: ' + table);
  return rows.map((r) => {
    const cols = Object.keys(r).filter((c) => /^[a-z_]+$/i.test(c));
    return `insert into ${table} (${cols.join(', ')}) values (${cols.map((c) => quote(r[c] as Value)).join(', ')});`;
  });
}

/** Puts a copy back into a database whose tables exist and are empty. Returns how many rows went in. */
export async function restore(db: Db, copy: Dump): Promise<number> {
  let n = 0;
  for (const [table, rows] of Object.entries(copy)) {
    for (const sql of insertsFor(table, rows)) { await db.run(sql.replace(/;$/, '')); n += 1; }
  }
  return n;
}

/** What the place the copies are kept in has to offer. */
export interface Shelf {
  put(key: string, text: string): Promise<void>;
  /** The keys under a prefix. */
  list(prefix: string): Promise<string[]>;
  remove(keys: string[]): Promise<void>;
}

export const KEEP_DAYS = 30;

/**
 * One copy per day: backups/<day>/<table>.json, one file per table. Copies older than KEEP_DAYS are removed.
 * When and how much is noted in the settings, for the admin pages.
 */
export async function backup(db: Db, shelf: Shelf, now: Date = new Date()): Promise<{ day: string; tables: number; rows: number }> {
  const day = now.toISOString().slice(0, 10);
  let rows = 0;
  const tables = await tablesOf(db);
  for (const t of tables) {
    const r = await rowsOf(db, t);
    rows += r.length;
    await shelf.put(`backups/${day}/${t}.json`, JSON.stringify(r));
  }
  const oldest = new Date(now.getTime() - KEEP_DAYS * 86400_000).toISOString().slice(0, 10);
  const old = (await shelf.list('backups/')).filter((k) => { const d = k.split('/')[1] ?? ''; return /^\d{4}-\d{2}-\d{2}$/.test(d) && d < oldest; });
  if (old.length) await shelf.remove(old);
  await db.run('insert into video_settings (key, value) values (?, ?) on conflict(key) do update set value = excluded.value', 'backup.last', JSON.stringify({ at: now.toISOString(), tables: tables.length, rows }));
  return { day, tables: tables.length, rows };
}
