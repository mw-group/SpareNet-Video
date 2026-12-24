// The hosted database: Cloudflare D1 behind the Db interface. D1 speaks SQLite, the same as the local
// database, so every statement of the service runs unchanged. This file has no Node imports.

import type { Db, Value } from './db.ts';

/** The part of a D1 binding this file uses. */
export interface D1Like {
  prepare(sql: string): {
    bind(...params: Value[]): {
      all<T>(): Promise<{ results: T[] }>;
      first<T>(): Promise<T | null>;
      run(): Promise<{ meta: { changes?: number } }>;
    };
  };
}

/** `count`, when given, is called once per statement: the platform allows only so many in one invocation. */
export function openD1(d1: D1Like, count?: () => void): Db {
  return {
    all: async (sql, ...p) => { count?.(); return (await d1.prepare(sql).bind(...p).all()).results as never; },
    get: async (sql, ...p) => { count?.(); return ((await d1.prepare(sql).bind(...p).first()) ?? undefined) as never; },
    run: async (sql, ...p) => { count?.(); return Number((await d1.prepare(sql).bind(...p).run()).meta.changes ?? 0); },
  };
}
