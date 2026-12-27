// The hosted service on Cloudflare: one Worker for the pages and the API, one Durable Object that keeps the
// job queue moving. The API code is the same handle() development runs; only the database (D1), the file
// store (R2) and the settings (variables and secrets) are different.
//
// Why a Durable Object: a job with a model can take minutes, and the answer is held in memory until the
// queue's next round picks it up. A plain Worker request ends when its response is sent; a Durable Object
// stays while it has calls on their way, and wakes itself with an alarm for every further round.

import { applyModels } from '../server/admin.ts';
import { handle, type Deps } from '../server/app.ts';
import { backup, type Shelf } from '../server/backup.ts';
import { openD1, type D1Like } from '../server/d1.ts';
import { tick } from '../server/engine.ts';
import { hosted, type Settings } from '../server/hosted.ts';
import { toDollars } from '../server/ledger.ts';
import { sweepLimits } from '../server/limits.ts';
import { migrate } from '../server/migrate.ts';
import { r2Files, type R2Like } from '../server/r2.ts';

interface Stub { fetch(url: string): Promise<Response> }
/** The bucket calls the daily copies need on top of the ones the file store uses. */
interface Bucket extends R2Like {
  list(options: { prefix: string; cursor?: string }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
  delete(keys: string[]): Promise<void>;
}
interface Bindings extends Settings {
  DB: D1Like;
  FILES: Bucket;
  ASSETS: { fetch(req: Request): Promise<Response> };
  RUNNER: { idFromName(name: string): unknown; get(id: unknown): Stub };
  /** While both are set, every page and call asks for this name and password first (before the public opening). */
  GATE_USER?: string;
  GATE_PASSWORD?: string;
}
interface Context { waitUntil(p: Promise<unknown>): void }
interface ObjectState { storage: { getAlarm(): Promise<number | null>; setAlarm(at: number): Promise<void> } }

/** How long one waking of the queue works before it hands over to the next, and the pause between rounds. */
const WAKE_MS = 25_000;
const ROUND_MS = 1_000;
/** One waking may only make so many database statements; it stops well before that. */
const MOST_STATEMENTS = 700;

// Changes to existing tables are made once per running copy, before anything else reads the database.
let moved: Promise<unknown> | null = null;
const upToDate = (env: Bindings) => (moved ??= migrate(openD1(env.DB)).catch((e) => { moved = null; throw e; }));

/** The daily copies of the database live in the same bucket as the files, under backups/. No address serves them. */
function shelf(bucket: Bucket): Shelf {
  return {
    put: async (key, text) => { await bucket.put(key, new TextEncoder().encode(text), { httpMetadata: { contentType: 'application/json' } }); },
    list: async (prefix) => {
      const keys: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await bucket.list({ prefix, ...(cursor ? { cursor } : {}) });
        keys.push(...page.objects.map((o) => o.key));
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return keys;
    },
    remove: async (keys) => { for (let i = 0; i < keys.length; i += 500) await bucket.delete(keys.slice(i, i + 500)); },
  };
}

const same = (a: string, b: string) => {
  // Compared in full whatever the content, so that the time taken tells nothing about where they differ.
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
};

function gateOpen(req: Request, env: Bindings): boolean {
  if (!env.GATE_USER || !env.GATE_PASSWORD) return true;
  const m = (req.headers.get('authorization') ?? '').match(/^Basic\s+(.+)$/i);
  if (!m) return false;
  let given = '';
  try { given = atob(m[1]!); } catch { return false; }
  return same(given, `${env.GATE_USER}:${env.GATE_PASSWORD}`);
}

// One set of parts per running copy of the Worker: building them costs nothing, but the model choices are read once.
let ready: Promise<Deps> | null = null;
function parts(env: Bindings): Promise<Deps> {
  ready ??= (async () => {
    await upToDate(env);
    const db = openD1(env.DB);
    const deps = hosted(db, r2Files(env.FILES), env);
    await toDollars(db);
    await applyModels(deps);
    return deps;
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

const wake = (env: Bindings) => env.RUNNER.get(env.RUNNER.idFromName('queue')).fetch('https://runner/wake');

export default {
  async fetch(req: Request, env: Bindings, ctx: Context): Promise<Response> {
    const path = new URL(req.url).pathname;
    // Stripe cannot type the password; what it sends is checked by its signature instead.
    if (path !== '/api/stripe/hook' && !gateOpen(req, env)) return new Response('Sign in to continue.', { status: 401, headers: { 'www-authenticate': 'Basic realm="video", charset="UTF-8"', 'cache-control': 'no-store' } });
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(req);
    const deps = await parts(env);
    // An admin may have switched a model since this copy started.
    if (path.startsWith('/api/admin/') && req.method !== 'GET') ready = null;
    const out = await handle(req, deps);
    // Anything that may have put a job in the queue wakes the queue.
    if (req.method !== 'GET' && req.method !== 'HEAD') ctx.waitUntil(wake(env).catch(() => undefined));
    return out;
  },

  /** Once a day (see the cron line in wrangler.jsonc): a copy of every table goes into the bucket. */
  async scheduled(_event: unknown, env: Bindings): Promise<void> {
    await upToDate(env);
    const done = await backup(openD1(env.DB), shelf(env.FILES));
    await sweepLimits(openD1(env.DB), new Date());
    console.log(`backup ${done.day}: ${done.tables} tables, ${done.rows} rows`);
  },
};

export class Runner {
  private state: ObjectState;
  private env: Bindings;
  private statements = 0;
  private deps: Deps | null = null;

  constructor(state: ObjectState, env: Bindings) {
    this.state = state;
    this.env = env;
  }

  /** The parts are built once and kept: the answers of jobs on their way live inside the adapters. */
  private parts(): Deps {
    this.deps ??= hosted(openD1(this.env.DB, () => { this.statements += 1; }), r2Files(this.env.FILES), this.env);
    return this.deps;
  }

  async fetch(): Promise<Response> {
    if ((await this.state.storage.getAlarm()) === null) await this.state.storage.setAlarm(Date.now());
    return new Response('ok');
  }

  async alarm(): Promise<void> {
    const started = Date.now();
    this.statements = 0;
    let open = 1;
    let pause = 200;
    try {
      await upToDate(this.env);
      const deps = this.parts();
      await applyModels(deps);
      while (Date.now() - started < WAKE_MS && this.statements < MOST_STATEMENTS) {
        open = await tick(deps);
        if (!open) break;
        await new Promise((r) => setTimeout(r, ROUND_MS));
      }
    } catch (e) {
      // A round that failed is tried again a little later; the queue itself is in the database and loses nothing.
      console.error('queue round failed:', e instanceof Error ? e.message : String(e));
      pause = 5_000;
    } finally {
      if (open) await this.state.storage.setAlarm(Date.now() + pause);
    }
  }
}
