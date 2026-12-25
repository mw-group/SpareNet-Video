// The hosted entry run under Node with stand-ins for the platform: SQLite for D1, a Map for R2, a fake alarm.
// Run with `node --test worker/test.ts`.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import worker, { Runner } from './index.ts';

function platform(more: Record<string, string> = {}) {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8'));
  let statements = 0;
  const DB = {
    prepare: (text: string) => ({
      bind: (...p: (string | number | null)[]) => ({
        all: async () => { statements += 1; return { results: sql.prepare(text).all(...p).map((r) => ({ ...r })) }; },
        first: async () => { statements += 1; const r = sql.prepare(text).get(...p); return r ? { ...r } : null; },
        run: async () => { statements += 1; return { meta: { changes: Number(sql.prepare(text).run(...p).changes) } }; },
      }),
    }),
  };
  const kept = new Map<string, { bytes: Uint8Array; type?: string }>();
  const FILES = {
    put: async (key: string, value: Uint8Array, o?: { httpMetadata?: { contentType?: string } }) => { kept.set(key, { bytes: value, type: o?.httpMetadata?.contentType }); },
    get: async (key: string) => { const f = kept.get(key); return f ? { arrayBuffer: async () => f.bytes.buffer.slice(f.bytes.byteOffset, f.bytes.byteOffset + f.bytes.byteLength) as ArrayBuffer, httpMetadata: { contentType: f.type } } : null; },
  };
  let alarm: number | null = null;
  const state = { storage: { getAlarm: async () => alarm, setAlarm: async (at: number) => { alarm = at; } } };
  const env: Record<string, unknown> = { DB, FILES, ASSETS: { fetch: async () => new Response('<html>page</html>', { headers: { 'content-type': 'text/html' } }) }, ...more };
  const runner = new Runner(state as never, env as never);
  env.RUNNER = { idFromName: (n: string) => n, get: () => ({ fetch: () => runner.fetch() }) };
  const waits: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => { waits.push(p); } };
  // A person who is signed in: the sign-in itself goes through the account system, which a test does not call.
  sql.prepare('insert into video_users (id, email, name, created_at) values (?, ?, ?, ?)').run('u1', 'a@example.com', 'A', new Date().toISOString());
  sql.prepare('insert into video_sessions (token, user_id, expires_at) values (?, ?, ?)').run('tok', 'u1', new Date(Date.now() + 86400_000).toISOString());
  sql.prepare("insert into video_ledger (user_id, kind, amount, held, note, created_at) values ('u1', 'topup', 5000, 0, 'test', ?)").run(new Date().toISOString());
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await worker.fetch(new Request('https://video.example' + path, { method, headers: { cookie: 'vd_session=tok', origin: 'https://video.example', 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined }), env as never, ctx);
    await Promise.all(waits.splice(0));
    return res;
  };
  return { call, runner, kept, alarmAt: () => alarm, clearAlarm: () => { alarm = null; }, statements: () => statements };
}

test('hosted: a film goes through every step on D1 and R2, and the queue wakes only when there is work', async () => {
  const p = platform();
  assert.equal((await (await p.call('GET', '/')).text()), '<html>page</html>');
  assert.equal(p.alarmAt(), null);
  const me = await (await p.call('GET', '/api/me')).json() as { user: { email: string } };
  assert.equal(me.user.email, 'a@example.com');

  // Online nobody starts before agreeing to the terms.
  const terms = (await (await p.call('GET', '/api/me')).json() as { terms: string }).terms;
  assert.equal((await p.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 10 })).status, 403);
  assert.equal((await p.call('POST', '/api/agree', { version: terms, terms: true, adult: true })).status, 200);
  const made = await (await p.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 10 })).json() as { id: string };
  assert.ok(made.id);
  assert.notEqual(p.alarmAt(), null, 'creating a project wakes the queue');

  for (let round = 0; round < 80; round++) {
    const v = await (await p.call('GET', '/api/projects/' + made.id)).json() as { stage: { step: string; state: string }; nodes: { status: string; error?: string }[] };
    if (v.stage.state === 'done') break;
    assert.ok(!v.nodes.some((n) => n.status === 'failed'), 'no node fails');
    if (v.stage.state === 'ready') await p.call('POST', `/api/projects/${made.id}/run-step`, { step: v.stage.step });
    else if (v.stage.state === 'review') await p.call('POST', `/api/projects/${made.id}/confirm-step`, { step: v.stage.step });
    // What the platform would do at the alarm's time.
    if (p.alarmAt() !== null) { p.clearAlarm(); await p.runner.alarm(); }
  }
  const v = await (await p.call('GET', '/api/projects/' + made.id)).json() as { stage: { state: string }; nodes: { kind: string; version?: { file?: string } }[] };
  assert.equal(v.stage.state, 'done');
  assert.equal(p.alarmAt(), null, 'with nothing left the queue sleeps');
  assert.ok(p.kept.size > 3, 'the files are in the bucket');
  const film = v.nodes.find((n) => n.kind === 'final')!.version!.file!;
  const got = await p.call('GET', film);
  assert.equal(got.status, 200);
  assert.ok((await got.arrayBuffer()).byteLength > 0);
});

test('hosted: before the opening everything asks for the gate password', async () => {
  const p = platform({ GATE_USER: 'look', GATE_PASSWORD: 'see' });
  assert.equal((await p.call('GET', '/')).status, 401);
  assert.equal((await p.call('GET', '/api/works')).status, 401);
  assert.equal((await p.call('GET', '/api/works', undefined, { authorization: 'Basic ' + btoa('look:wrong') })).status, 401);
  assert.equal((await p.call('GET', '/api/works', undefined, { authorization: 'Basic ' + btoa('look:see') })).status, 200);
  assert.equal((await p.call('GET', '/', undefined, { authorization: 'Basic ' + btoa('look:see') })).status, 200);
});
