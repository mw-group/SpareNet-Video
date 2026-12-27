// Run with: node --test server/test.ts
// Everything runs against a throwaway database and the stand-in models: no network, no cost.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { supabaseAccounts } from './accounts.ts';
import { fakeAdapters, type Ask, type FakeOptions } from './adapters.ts';
import { background, Declined } from './background.ts';
import { comfyVideo, framesFor, graphFor, sizeFor } from './comfy.ts';
import { pictureSize } from './openai.ts';
import { OverLimit, spendGuard } from './spend.ts';
import { handle, type Deps } from './app.ts';
import { tick } from './engine.ts';
import { wordsOf } from './app.ts';
import type { Guard, Verdict } from './guard.ts';
import { localFiles } from './files.ts';
import { openLocal } from './local.ts';
import { STEPS, buildAsk, checkScript, expand, type Script } from './steps.ts';

function setup(options: FakeOptions = {}, more: Partial<Deps> = {}) {
  const db = openLocal(':memory:');
  const deps: Deps = { db, adapters: fakeAdapters(options), files: localFiles(db), devLogin: true, ...more };
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await handle(new Request('http://x' + path, { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: (await res.json()) as any };
  };
  /** Rounds of the worker until nothing is left with a model. */
  const work = async () => { for (let i = 0; i < 200; i++) if (!(await tick(deps))) return; throw new Error('worker never finished'); };
  const signIn = async (email = 'a@dev.local', credits = 0) => {
    await call('POST', '/api/session', { email });
    if (credits) await call('POST', '/api/dev/topup', { amount: credits });
  };
  return { db, deps, call, work, signIn };
}

/** Runs a project from the idea to the last step given, confirming everything on the way. */
async function drive(s: ReturnType<typeof setup>, until: string = 'final', project?: string) {
  const id = project ?? (await s.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20 })).data.id;
  for (let round = 0; round < 60; round++) {
    const v = (await s.call('GET', '/api/projects/' + id)).data;
    const { step, state } = v.stage;
    // A step can take several rounds (a character's three views wait for the confirmed design), so stop only once the project has moved past it.
    if (state === 'done' || STEPS.indexOf(step) > STEPS.indexOf(until as never)) break;
    if (state === 'ready') { const r = (await s.call('POST', `/api/projects/${id}/run-step`, { step })).data; assert.ok(r.started > 0, 'nothing started in ' + step); await s.work(); }
    else if (state === 'review') await s.call('POST', `/api/projects/${id}/confirm-step`, { step });
    else assert.fail(`stuck in ${step}: ${state}`);
  }
  return id as string;
}

const SCRIPT: Script = {
  title: 't',
  characters: [{ id: 'a', name: 'A', look: 'x', voice: '' }, { id: 'b', name: 'B', look: 'x', voice: '' }, { id: 'c', name: 'C', look: 'x', voice: '' }],
  scenes: [{ id: 'p', name: 'P', look: 'x' }],
  shots: [
    { id: 'k1', seconds: 5, scene: 'p', characters: ['a', 'b', 'c'], picture: 'x', camera: 'x', lines: [{ who: 'b', text: '1' }, { who: 'b', text: '2' }, { who: 'a', text: '3' }], sound: '', caption: '' },
  ],
};

test('nothing works without signing in', async () => {
  const s = setup();
  assert.equal((await s.call('GET', '/api/projects')).status, 401);
  assert.equal((await s.call('GET', '/api/me')).data.user, null);
});

test('a whole film: every step in order, every credit accounted for', async () => {
  const s = setup({ polls: 2 });
  await s.signIn('a@dev.local', 5000);
  const id = await drive(s);
  const v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.equal(v.stage.state, 'done');
  assert.ok(v.nodes.every((n: any) => n.status === 'confirmed' && n.version));
  assert.deepEqual([...new Set(v.nodes.map((n: any) => n.step))], [...STEPS]);
  const spent = v.nodes.reduce((sum: number, n: any) => sum + n.version.cost, 0);
  assert.ok(spent > 0);
  assert.deepEqual(v.balance, { balance: 5000 - spent, held: 0, free: 5000 - spent });
  // The final cut lists every shot's clip in order.
  const final = v.nodes.find((n: any) => n.kind === 'final');
  assert.equal(final.version.data.cuts.length, 4);
  assert.ok(final.version.data.cuts.every((c: any) => c.file) && final.version.data.music);
  // A generated file can be fetched and cannot run script.
  const res = await handle(new Request('http://x' + final.version.file), s.deps);
  assert.equal(res.headers.get('content-type'), 'image/svg+xml');
  assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'none'/);
});

test('a step starts only what the one before has confirmed', async () => {
  const s = setup();
  await s.signIn('a@dev.local', 5000);
  const id = (await s.call('POST', '/api/projects', { idea: 'two friends', seconds: 10 })).data.id;
  let v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.equal(v.nodes.length, 1);
  assert.deepEqual([v.stage.step, v.stage.state, v.stage.cost], ['script', 'ready', 2]);
  await s.call('POST', `/api/projects/${id}/run-step`, { step: 'script' });
  await s.work();
  v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.equal(v.nodes.length, 1, 'no further nodes before the script is confirmed');
  assert.equal(v.stage.state, 'review');
  await s.call('POST', `/api/projects/${id}/confirm-step`, { step: 'script' });
  v = (await s.call('GET', '/api/projects/' + id)).data;
  const of = (kind: string) => v.nodes.filter((n: any) => n.kind === kind).map((n: any) => n.status);
  assert.deepEqual(of('character_design'), ['ready', 'ready']);
  assert.deepEqual(of('character_turn'), ['waiting', 'waiting']);
  assert.deepEqual(of('board'), ['waiting', 'waiting']);
  const board = v.nodes.find((n: any) => n.kind === 'board');
  assert.equal((await s.call('POST', `/api/nodes/${board.id}/run`, {})).data.error, 'not_ready');
});

test('too few credits: the job does not start and nothing is taken', async () => {
  const s = setup();
  await s.signIn('a@dev.local', 2 + 4);
  const id = await drive(s, 'script');
  // Two character designs at 4 each, credits for one.
  const r = (await s.call('POST', `/api/projects/${id}/run-step`, { step: 'characters' })).data;
  assert.deepEqual([r.started, r.short], [1, true]);
  await s.work();
  const v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.deepEqual(v.balance, { balance: 0, held: 0, free: 0 });
  assert.deepEqual(v.nodes.filter((n: any) => n.kind === 'character_design').map((n: any) => n.status).sort(), ['ready', 'review']);
});

test('money is set aside while a job runs and is taken even when it fails', async () => {
  const s = setup({ polls: 1, fail: (ask: Ask) => (ask.task === 'script' ? { error: 'model down' } : null) });
  await s.signIn('a@dev.local', 100);
  const id = (await s.call('POST', '/api/projects', { idea: 'rain', seconds: 10 })).data.id;
  await s.call('POST', `/api/projects/${id}/run-step`, { step: 'script' });
  await tick(s.deps);
  assert.deepEqual((await s.call('GET', '/api/me')).data.balance, { balance: 100, held: 2, free: 98 });
  await s.work();
  const v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.deepEqual(v.balance, { balance: 98, held: 0, free: 98 });
  assert.equal(v.nodes[0].status, 'failed');
  assert.equal(v.nodes[0].error, 'model down');
  const job = await s.db.get<{ tries: number }>('select tries from video_jobs');
  assert.equal(job?.tries, 3, 'tried three times before giving up');
});

test('content a model refuses is not tried again', async () => {
  const s = setup({ fail: () => ({ error: 'policy', refused: true }) });
  await s.signIn('a@dev.local', 100);
  const id = (await s.call('POST', '/api/projects', { idea: 'rain', seconds: 10 })).data.id;
  await s.call('POST', `/api/projects/${id}/run-step`, { step: 'script' });
  await s.work();
  assert.equal((await s.db.get<{ tries: number }>('select tries from video_jobs'))?.tries, 1);
  assert.equal((await s.call('GET', '/api/projects/' + id)).data.nodes[0].error, 'refused: policy');
});

test('making a node again keeps the old version and marks what was built on it', async () => {
  const s = setup();
  await s.signIn('a@dev.local', 5000);
  const id = await drive(s, 'storyboard');
  let v = (await s.call('GET', '/api/projects/' + id)).data;
  const design = v.nodes.find((n: any) => n.key === 'char:c1:design');
  const first = design.version.id;
  await s.call('POST', `/api/nodes/${design.id}/run`, { note: 'red scarf' });
  await s.work();
  v = (await s.call('GET', '/api/projects/' + id)).data;
  const now = (key: string) => v.nodes.find((n: any) => n.key === key);
  assert.equal(now('char:c1:design').status, 'review');
  assert.equal(now('char:c1:design').version.n, 2);
  assert.equal(now('char:c1:design').version.note, 'red scarf');
  assert.equal(now('char:c1:turn').status, 'stale');
  assert.equal(now('shot:k1:board').status, 'stale');
  assert.equal(now('char:c2:design').status, 'confirmed', 'the other character is untouched');
  assert.equal(now('scene:s1:main').status, 'confirmed');
  assert.equal(now('shot:k1:video').status, 'waiting');
  // Nothing was made again by itself: that would spend credits without being asked.
  assert.equal(now('char:c1:turn').version.n, 1);
  // Back to the first version.
  const versions = (await s.call('GET', `/api/nodes/${design.id}/versions`)).data.versions;
  assert.deepEqual(versions.map((x: any) => [x.n, x.current]), [[2, true], [1, false]]);
  await s.call('POST', `/api/nodes/${design.id}/use`, { version: first });
  assert.equal((await s.call('GET', '/api/projects/' + id)).data.nodes.find((n: any) => n.key === 'char:c1:design').version.n, 1);
});

test('a new script keeps what still fits and drops what is gone', async () => {
  const s = setup();
  await s.signIn('a@dev.local', 5000);
  const id = await drive(s, 'scenes');
  let v = (await s.call('GET', '/api/projects/' + id)).data;
  const script = v.nodes.find((n: any) => n.kind === 'script');
  const next = structuredClone(script.version.data) as Script;
  next.characters = next.characters.filter((c) => c.id !== 'c2');
  next.shots = next.shots.slice(0, 2).map((k) => ({ ...k, characters: ['c1'], lines: k.lines.filter((l) => l.who === 'c1') }));
  assert.equal((await s.call('POST', `/api/nodes/${script.id}/script`, { script: { title: 1 } })).data.error, 'bad_script');
  await s.call('POST', `/api/nodes/${script.id}/script`, { script: next });
  await s.call('POST', `/api/nodes/${script.id}/confirm`, {});
  v = (await s.call('GET', '/api/projects/' + id)).data;
  const keys = v.nodes.map((n: any) => n.key);
  assert.ok(!keys.some((k: string) => k.startsWith('char:c2')));
  assert.equal(keys.filter((k: string) => k.endsWith(':board')).length, 2);
  const status = (key: string) => v.nodes.find((n: any) => n.key === key).status;
  // Nothing about the hero or the places changed in the new script, so their pictures stay settled.
  assert.equal(status('char:c1:design'), 'confirmed');
  assert.equal(status('char:c1:turn'), 'confirmed');
  assert.equal(status('scene:s1:main'), 'confirmed');
  assert.equal(v.nodes.find((n: any) => n.key === 'char:c1:design').version.n, 1);

  // The same holds for pictures from before the service kept the words they were made from.
  for (const r of await s.db.all<{ id: string; uses: string }>('select id, uses from video_versions')) {
    const { _ask, ...rest } = JSON.parse(r.uses);
    await s.db.run('update video_versions set uses = ? where id = ?', JSON.stringify(rest), r.id);
  }
  await s.call('POST', `/api/nodes/${script.id}/script`, { script: { ...next, title: 'renamed' } });
  await s.call('POST', `/api/nodes/${script.id}/confirm`, {});
  v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.equal(status('char:c1:turn'), 'confirmed');
  assert.equal(status('scene:s1:views'), 'confirmed');

  // A new look for the hero puts the hero's pictures out of date, and only those.
  const third = structuredClone(next);
  third.characters[0].look = 'now with a hat';
  await s.call('POST', `/api/nodes/${script.id}/script`, { script: third });
  v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.equal(status('scene:s1:main'), 'stale', 'until the new script is confirmed nothing is settled');
  await s.call('POST', `/api/nodes/${script.id}/confirm`, {});
  v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.equal(status('char:c1:design'), 'stale');
  assert.equal(status('char:c1:turn'), 'stale');
  assert.equal(status('scene:s1:main'), 'confirmed');
  assert.equal(status('scene:s1:views'), 'confirmed');
});

test('everything out of date is brought up to date in one go, in order, once the changed picture is confirmed', async () => {
  const s = setup();
  await s.signIn('a@dev.local', 5000);
  const id = await drive(s, 'storyboard');
  const look = async () => (await s.call('GET', '/api/projects/' + id)).data;
  let v = await look();
  const design = v.nodes.find((n: any) => n.key === 'char:c1:design');
  assert.equal((await s.call('POST', `/api/projects/${id}/refresh`, {})).data.error, 'nothing_stale');
  await s.call('POST', `/api/nodes/${design.id}/run`, { note: 'red scarf' });
  await s.work();
  v = await look();
  const stale = v.nodes.filter((n: any) => n.status === 'stale');
  assert.ok(stale.length >= 4, 'three views, faces and the frames');
  assert.deepEqual([v.refresh.count, v.refresh.cost, v.refresh.running], [stale.length, stale.reduce((n: number, x: any) => n + x.price, 0), 0]);
  const before = v.balance.balance;

  assert.equal((await s.call('POST', `/api/projects/${id}/refresh`, {})).data.count, stale.length);
  await s.work();
  v = await look();
  assert.equal(v.nodes.filter((n: any) => n.status === 'stale').length, stale.length, 'held back: the new design is not confirmed yet');
  assert.equal(v.refresh.running, stale.length);

  await s.call('POST', `/api/nodes/${design.id}/confirm`, {});
  await s.work();
  v = await look();
  assert.deepEqual(v.nodes.filter((n: any) => n.step !== 'videos' && n.step !== 'final' && n.step !== 'sound').map((n: any) => n.status).filter((x: string) => x !== 'confirmed'), []);
  assert.equal(v.refresh.running, 0);
  assert.equal(before - v.balance.balance, stale.reduce((n: number, x: any) => n + x.price, 0));
  assert.equal(v.messages.filter((m: any) => m.code === 'refresh_done').length, 1);
  for (const n of stale) assert.equal(v.nodes.find((x: any) => x.id === n.id).version.n, 2);

  // Without the credits for it the run stops and says so.
  const poor = setup();
  await poor.signIn('p@dev.local', 5000);
  const pid = await drive(poor, 'characters');
  let pv = (await poor.call('GET', '/api/projects/' + pid)).data;
  const d = pv.nodes.find((n: any) => n.key === 'char:c1:design');
  await poor.call('POST', `/api/nodes/${d.id}/run`, { note: 'x' });
  await poor.work();
  await poor.call('POST', `/api/nodes/${d.id}/confirm`, {});
  pv = (await poor.call('GET', '/api/projects/' + pid)).data;
  await poor.db.run(`insert into video_ledger (user_id, kind, amount, held, note, created_at) select id, 'adjust', ?, 0, 'test', '2026' from video_users`, 4 - pv.balance.free);
  await poor.call('POST', `/api/projects/${pid}/refresh`, {});
  await poor.work();
  pv = (await poor.call('GET', '/api/projects/' + pid)).data;
  assert.equal(pv.refresh.running, 0);
  assert.deepEqual(pv.messages.filter((m: any) => m.code === 'refresh_stopped').map((m: any) => m.detail.reason), ['no_credit']);
  assert.equal(pv.nodes.filter((n: any) => n.status === 'stale').length, 1, 'one was paid for, the other waits');
});

test('a look changed in words is written into the script when the picture is confirmed', async () => {
  const asked: any[] = [];
  const s = setup({}, { relook: async (input) => { asked.push(input); return input.look + ', wearing ' + input.change; } });
  await s.signIn('a@dev.local', 5000);
  const id = await drive(s, 'storyboard');
  const look = async () => (await s.call('GET', '/api/projects/' + id)).data;
  let v = await look();
  const design = v.nodes.find((n: any) => n.key === 'char:c1:design');
  const scriptNode = v.nodes.find((n: any) => n.kind === 'script');
  assert.equal(asked.length, 0, 'a picture made without a change needs no rewriting');
  await s.call('POST', `/api/nodes/${design.id}/run`, { note: 'a red scarf' });
  await s.work();
  await s.call('POST', `/api/nodes/${design.id}/confirm`, {});
  v = await look();
  assert.deepEqual(asked, [{ what: 'character', name: 'Hero', look: 'placeholder lead character', change: 'a red scarf' }]);
  const script = v.nodes.find((n: any) => n.kind === 'script');
  assert.equal(script.version.data.characters[0].look, 'placeholder lead character, wearing a red scarf');
  assert.equal(script.status, 'confirmed');
  assert.equal(script.version.n, scriptNode.version.n, 'no new version of the script');
  assert.ok(v.messages.some((m: any) => m.code === 'look_updated'));
  // Confirming again does not ask again.
  await s.call('POST', `/api/projects/${id}/refresh`, {});
  await s.work();
  assert.equal(asked.length, 1);

  // A later script that keeps the new words leaves the changed picture settled.
  const next = structuredClone(script.version.data) as Script;
  next.shots = next.shots.slice(0, 3);
  await s.call('POST', `/api/nodes/${script.id}/script`, { script: next });
  await s.call('POST', `/api/nodes/${script.id}/confirm`, {});
  v = await look();
  assert.equal(v.nodes.find((n: any) => n.key === 'char:c1:design').status, 'confirmed');
  assert.equal(v.nodes.find((n: any) => n.key === 'shot:k1:board').status, 'confirmed');
  assert.equal(asked.length, 1);

  // When the rewriting fails the picture is confirmed all the same and the side column says so.
  const bad = setup({}, { relook: async () => { throw new Error('down'); } });
  await bad.signIn('b@dev.local', 5000);
  const bid = await drive(bad, 'characters');
  const b = (await bad.call('GET', '/api/projects/' + bid)).data.nodes.find((n: any) => n.key === 'char:c1:design');
  await bad.call('POST', `/api/nodes/${b.id}/run`, { note: 'taller' });
  await bad.work();
  assert.equal((await bad.call('POST', `/api/nodes/${b.id}/confirm`, {})).status, 200);
  const bv = (await bad.call('GET', '/api/projects/' + bid)).data;
  assert.equal(bv.nodes.find((n: any) => n.id === b.id).status, 'confirmed');
  assert.equal(bv.messages.at(-1).code, 'look_failed');
});

test('a sentence that could not be worked out says why and keeps the sentence', async () => {
  let fail = 'spend_limit';
  const s = setup({}, { planner: async () => { throw new Error(fail); } });
  await s.signIn('a@dev.local', 100);
  const id = (await s.call('POST', '/api/projects', { idea: 'a cat', seconds: 10 })).data.id;
  await s.call('POST', `/api/projects/${id}/chat`, { text: 'make it blue' });
  fail = 'connection refused';
  await s.call('POST', `/api/projects/${id}/chat`, { text: 'make it green' });
  const failed = (await s.call('GET', '/api/projects/' + id)).data.messages.filter((m: any) => m.code === 'chat_failed');
  assert.deepEqual(failed.map((m: any) => [m.detail.text, m.detail.reason]), [['make it blue', 'limit'], ['make it green', 'service']]);
});

test('the admin pages are for the admin list only and show users, work, prices and spending', async () => {
  const other = fakeAdapters();
  other.image = { ...other.image, name: 'second-image', price: () => 9 };
  const s = setup({ polls: 1 }, { admins: ['boss@dev.local'], spend: { limit: 3_000_000, spent: async () => 500_000 } });
  s.deps.choices = { image: { first: s.deps.adapters.image, second: other.image } };
  await s.signIn('a@dev.local', 1000);
  assert.equal((await s.call('GET', '/api/me')).data.admin, false);
  assert.equal((await s.call('GET', '/api/admin/overview')).status, 404);
  const id = await drive(s, 'script');
  await s.call('POST', `/api/projects/${id}/run-step`, { step: 'characters' });

  await s.signIn('boss@dev.local');
  assert.equal((await s.call('GET', '/api/me')).data.admin, true);
  const over = (await s.call('GET', '/api/admin/overview')).data;
  assert.deepEqual([over.users, over.projects, over.open.queued, over.day.made.text, over.spend.spent], [2, 1, 2, 1, 500_000]);
  assert.equal(over.credits.held, 8);

  // Users: balance, ledger, a correction up and one down that may not take more than is free.
  const users = (await s.call('GET', '/api/admin/users')).data.users;
  const a = users.find((u: any) => u.email === 'a@dev.local');
  assert.deepEqual([a.projects, a.balance, a.held], [1, 998, 8]);
  assert.equal((await s.call('POST', `/api/admin/users/${a.id}/credits`, { amount: 50, note: '' })).data.error, 'bad_note');
  assert.equal((await s.call('POST', `/api/admin/users/${a.id}/credits`, { amount: 50, note: 'thanks' })).data.balance.balance, 1048);
  assert.equal((await s.call('POST', `/api/admin/users/${a.id}/credits`, { amount: -2000, note: 'too much' })).data.error, 'more_than_free');
  assert.equal((await s.call('POST', `/api/admin/users/${a.id}/credits`, { amount: -40, note: 'back' })).data.balance.balance, 1008);
  const detail = (await s.call('GET', `/api/admin/users/${a.id}`)).data;
  assert.deepEqual(detail.ledger.slice(0, 2).map((l: any) => [l.kind, l.amount, l.note]), [['adjust', -40, 'back'], ['adjust', 50, 'thanks']]);
  assert.ok(detail.ledger.some((l: any) => l.kind === 'charge' && l.node_kind === 'script'));

  // Work: every project and job; a waiting job can be taken out and its credits come back.
  assert.deepEqual((await s.call('GET', '/api/admin/projects')).data.projects.map((p: any) => [p.email, p.working]), [['a@dev.local', 2]]);
  assert.equal((await s.call('GET', `/api/admin/projects/${id}`)).data.nodes.length, (await s.db.all('select id from video_nodes')).length);
  const jobs = (await s.call('GET', '/api/admin/jobs')).data.jobs;
  assert.equal(jobs.length, 2);
  assert.equal((await s.call('POST', `/api/admin/jobs/${jobs[0].id}/cancel`, {})).status, 200);
  assert.equal((await s.call('POST', `/api/admin/jobs/${jobs[0].id}/cancel`, {})).data.error, 'not_queued');
  assert.equal((await s.call('GET', `/api/admin/users/${a.id}`)).data.balance.held, 4);
  assert.equal((await s.call('GET', '/api/admin/jobs?status=failed')).data.jobs[0].error, 'cancelled');
  await s.work();

  // Prices: a set price replaces the model's own, per second for clips; clearing it brings the model's own back.
  let set = (await s.call('GET', '/api/admin/settings')).data;
  assert.deepEqual(set.prices.find((p: any) => p.kind === 'shot'), { kind: 'shot', capability: 'video', perSecond: true, own: 14, set: null });
  await s.call('POST', '/api/admin/prices', { kind: 'character_design', value: 6 });
  await s.call('POST', '/api/admin/prices', { kind: 'shot', value: 20 });
  assert.equal((await s.call('POST', '/api/admin/prices', { kind: 'shot', value: -1 })).data.error, 'bad_amount');
  let v = (await s.call('GET', `/api/admin/projects/${id}`)).data;
  assert.equal(v.nodes.find((n: any) => n.kind === 'character_design').price, 6);
  assert.equal(v.nodes.find((n: any) => n.kind === 'scene_main').price, 4);
  await s.call('POST', '/api/admin/prices', { kind: 'character_design', value: null });
  v = (await s.call('GET', `/api/admin/projects/${id}`)).data;
  assert.equal(v.nodes.find((n: any) => n.kind === 'character_design').price, 4);

  // Models: the work goes to the one chosen, and the choice is kept.
  assert.deepEqual(set.models.find((m: any) => m.capability === 'image'), { capability: 'image', absent: false, current: 'fake-image', choices: ['first', 'second'], chosen: 'first' });
  assert.equal((await s.call('POST', '/api/admin/models', { capability: 'image', name: 'nope' })).data.error, 'bad_model');
  await s.call('POST', '/api/admin/models', { capability: 'image', name: 'second' });
  set = (await s.call('GET', '/api/admin/settings')).data;
  assert.equal(set.models.find((m: any) => m.capability === 'image').current, 'second-image');
  assert.equal(set.prices.find((p: any) => p.kind === 'board').own, 9);
  assert.equal(s.deps.adapters.image.name, 'second-image');

  assert.deepEqual((await s.call('GET', '/api/admin/spend')).data.rows, []);
});

test('another user cannot see or touch a project', async () => {
  const s = setup();
  await s.signIn('a@dev.local', 100);
  const id = (await s.call('POST', '/api/projects', { idea: 'mine', seconds: 10 })).data.id;
  const node = (await s.call('GET', '/api/projects/' + id)).data.nodes[0].id;
  await s.signIn('b@dev.local', 100);
  assert.equal((await s.call('GET', '/api/projects/' + id)).status, 404);
  assert.equal((await s.call('POST', `/api/nodes/${node}/run`, {})).status, 404);
  assert.equal((await s.call('GET', '/api/projects')).data.projects.length, 0);
});

test('test credits exist in development only', async () => {
  const s = setup({}, { devLogin: false, verifyAccount: async (t) => (t === 'good' ? { id: 'u1', email: 'u@x.jp', name: 'U' } : null) });
  assert.equal((await s.call('POST', '/api/session', { email: 'a@dev.local' })).status, 400);
  assert.equal((await s.call('POST', '/api/session', { token: 'bad' })).status, 401);
  assert.equal((await s.call('POST', '/api/session', { token: 'good' })).status, 200);
  assert.equal((await s.call('GET', '/api/me')).data.user.email, 'u@x.jp');
  assert.equal((await s.call('POST', '/api/dev/topup', { amount: 100 })).status, 404);
});

test('script check turns down what the rest could not be built on', () => {
  assert.equal(checkScript(SCRIPT), null);
  assert.equal(checkScript({ ...SCRIPT, shots: [{ ...SCRIPT.shots[0], scene: 'nowhere' }] }), 'shot in unknown scene');
  assert.equal(checkScript({ ...SCRIPT, shots: [{ ...SCRIPT.shots[0], characters: ['z'] }] }), 'shot with unknown character');
  assert.equal(checkScript({ ...SCRIPT, shots: [] }), 'no scenes or no shots');
  assert.equal(checkScript('text'), 'not an object');
});

test('a frame carries the settled pictures as references, the most important first', () => {
  const up = new Map(expand(SCRIPT).map((n) => [n.key, { file: '/f/' + n.key }]));
  const project = { idea: 'i', style: 'ink', aspect: '16:9', seconds: 5 };
  const all = buildAsk('shot:k1:board', 'board', project, SCRIPT, up, { refs: 9, seconds: 10 });
  // The place, then the characters by how much they say (b twice, a once, c never), then the lead from three sides.
  assert.deepEqual(all.refs.map((r) => r.file), ['/f/scene:p:main', '/f/char:b:design', '/f/char:a:design', '/f/char:c:design', '/f/char:b:turn']);
  assert.match(all.prompt, /^Style: ink\. Picture 1 is the place "P"\. Picture 2 is the character "B"\./);
  // A model that takes two pictures gets the place and the lead.
  const two = buildAsk('shot:k1:board', 'board', project, SCRIPT, up, { refs: 2, seconds: 10 });
  assert.deepEqual(two.refs.map((r) => r.file), ['/f/scene:p:main', '/f/char:b:design']);
  assert.ok(!two.prompt.includes('Picture 3'));
  // A clip starts from its frame and is cut to what the model can make.
  const clip = buildAsk('shot:k1:video', 'shot', { ...project }, { ...SCRIPT, shots: [{ ...SCRIPT.shots[0], seconds: 30 }] }, up, { refs: 4, seconds: 10 });
  assert.deepEqual([clip.refs[0].file, clip.seconds], ['/f/shot:k1:board', 10]);
});

test('no more than the allowed number of jobs of one user are with a model at once', async () => {
  const s = setup({ polls: 5 }, { perUser: 2 });
  await s.signIn('a@dev.local', 5000);
  const id = await drive(s, 'scenes');
  await s.call('POST', `/api/projects/${id}/run-step`, { step: 'storyboard' });
  await tick(s.deps);
  const count = async (status: string) => (await s.db.get<{ n: number }>('select count(*) n from video_jobs where status = ?', status))?.n;
  assert.deepEqual([await count('running'), await count('queued')], [2, 2]);
  await s.work();
  assert.equal(await count('done'), 1 + 6 + 4 + 4);
});

test('a shared account signs in with its token; a wrong token does not', async () => {
  const who = { id: '11111111-1111-4111-8111-111111111111', email: 'a@dev.local', name: 'Aki' };
  const s = setup({}, { accounts: { url: 'https://accounts.example', key: 'k' }, verifyAccount: async (token) => (token === 'good' ? who : null) });
  assert.deepEqual((await s.call('GET', '/api/config')).data.accounts, { url: 'https://accounts.example', key: 'k' });
  // The same address was used by a development sign-in before: that row must not block the real account.
  await s.signIn('a@dev.local');
  await s.call('DELETE', '/api/session');

  assert.equal((await s.call('POST', '/api/session', { token: 'bad' })).status, 401);
  assert.equal((await s.call('GET', '/api/me')).data.user, null);
  assert.equal((await s.call('POST', '/api/session', { token: 'good' })).status, 200);
  assert.deepEqual(bare((await s.call('GET', '/api/me')).data.user), { ...who, avatar: null, face: null });
  // Signing in again keeps the same user and takes a changed name over.
  who.name = 'Aki K';
  await s.call('POST', '/api/session', { token: 'good' });
  assert.equal((await s.call('GET', '/api/me')).data.user.name, 'Aki K');
  assert.equal((await s.db.get<{ n: number }>("select count(*) n from video_users where id = ?", who.id))!.n, 1);

  const none = setup();
  assert.equal((await none.call('GET', '/api/config')).data.accounts, null);
  assert.equal((await none.call('POST', '/api/session', { token: 'good' })).status, 501);
});

test('the account check reads the name from the profile and turns a suspended account away', async () => {
  const seen: string[] = [];
  const service = (profile: object[], ok = true) => (async (input: any, init?: any) => {
    const url = String(input);
    seen.push(url + ' ' + init.headers.authorization);
    if (url.endsWith('/auth/v1/user')) return ok ? Response.json({ id: 'u1', email: 'a@x.jp', user_metadata: { name: 'Meta' }, app_metadata: { provider: 'custom:line' } }) : new Response('{}', { status: 401 });
    return Response.json(profile);
  }) as typeof fetch;
  assert.deepEqual(await supabaseAccounts('https://acc', 'k', service([{ display_name: 'Shown', banned_at: null }]))('t1'), { id: 'u1', email: 'a@x.jp', name: 'Shown', by: 'line' });
  assert.equal(seen[0], 'https://acc/auth/v1/user Bearer t1');
  assert.deepEqual(await supabaseAccounts('https://acc', 'k', service([]))('t1'), { id: 'u1', email: 'a@x.jp', name: 'Meta', by: 'line' });
  assert.equal(await supabaseAccounts('https://acc', 'k', service([{ display_name: 'X', banned_at: '2026-01-01' }]))('t1'), null);
  assert.equal(await supabaseAccounts('https://acc', 'k', service([], false))('t1'), null);
  assert.equal(await supabaseAccounts('https://acc', 'k', service([]))(''), null);
});

test('a model that cannot take the job counts as a try, and the job is paid for once however many tries it took', async () => {
  const s = setup();
  await s.signIn('a@dev.local', 100);
  s.deps.adapters.text = { ...s.deps.adapters.text, submit: async () => { throw new Error('server is off'); } };
  const id = (await s.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20 })).data.id;
  await s.call('POST', `/api/projects/${id}/run-step`, { step: 'script' });
  await s.work();
  const v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.equal(v.nodes[0].status, 'failed');
  assert.match(v.nodes[0].error, /server is off/);
  assert.deepEqual(v.balance, { balance: 98, held: 0, free: 98 });
});

test('a stored clip can be fetched in parts', async () => {
  const s = setup();
  const url = await s.deps.files.put({ mime: 'video/mp4', encoding: 'base64', body: btoa('0123456789') });
  const part = await handle(new Request('http://x' + url, { headers: { range: 'bytes=2-5' } }), s.deps);
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(await part.text(), '2345');
  assert.equal(await (await handle(new Request('http://x' + url, { headers: { range: 'bytes=-3' } }), s.deps)).text(), '789');
  assert.equal((await handle(new Request('http://x' + url, { headers: { range: 'bytes=20-' } }), s.deps)).status, 416);
  assert.equal(await (await handle(new Request('http://x' + url), s.deps)).text(), '0123456789');
});

test('our own spending stops at the limit, also for calls made at the same time', async () => {
  const s = setup();
  const spend = spendGuard(s.db, 1000);
  const a = await spend.reserve('script', 'm', 600);
  await assert.rejects(spend.reserve('script', 'm', 600), OverLimit);
  await a(100);
  assert.equal(await spend.spent(), 100);
  const b = await spend.reserve('board', 'm', 600);
  await b(600);
  await assert.rejects(spend.reserve('board', 'm', 400), OverLimit);
  assert.equal(await spend.spent(), 700);
});

test('a one-call model behind the ask-again shape: done, refused, and lost after a restart', async () => {
  const b = background('t', async (ask) => { if (ask.prompt === 'no') throw new Declined('not allowed'); if (ask.prompt === 'over') throw new OverLimit(); return { data: 1 }; });
  const ask = (prompt: string): Ask => ({ capability: 'text', task: 'script', prompt, refs: [] });
  const ok = await b.submit(ask('yes'));
  const no = await b.submit(ask('no'));
  const over = await b.submit(ask('over'));
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(await b.poll(ok), { state: 'done', made: { data: 1 } });
  assert.deepEqual(await b.poll(no), { state: 'failed', error: 'not allowed', refused: true });
  assert.equal((await b.poll(over) as any).refused, true);
  assert.deepEqual(await b.poll(ok), { state: 'failed', error: 'lost' });
});

test('the video server gets pictures, a graph on the 17k+5 frame grid, and gives the clip back', async () => {
  assert.equal(framesFor(5), 124);
  assert.equal(framesFor(10), 243);
  assert.equal((framesFor(7.3) - 5) % 17, 0);
  assert.deepEqual(sizeFor('16:9', 0.4), { width: 832, height: 480 });
  assert.deepEqual(sizeFor('9:16', 0.4), { width: 480, height: 832 });
  assert.equal(pictureSize('16:9'), '1280x720');

  const calls: string[] = [];
  const history: Record<string, unknown> = {};
  const fetcher = (async (input: any, init?: any) => {
    const url = String(input);
    calls.push(`${init?.method ?? 'GET'} ${url.replace('http://v', '')}`);
    if (url.endsWith('/upload/image')) return Response.json({ name: 'up.png', subfolder: '' });
    if (url.endsWith('/prompt')) {
      const g = JSON.parse(init.body).prompt;
      assert.deepEqual(g.cond.inputs['ref_images.ref_image_0'], ['ref0', 0]);
      assert.equal(g.cond.inputs['ref_images.ref_image_1'], undefined);
      assert.equal(g.cond.inputs.length, 124);
      assert.equal(g.ref0.inputs.image, 'up.png');
      return Response.json({ prompt_id: 'p1' });
    }
    if (url.endsWith('/history/p1')) return Response.json(history);
    if (url.endsWith('/queue')) return Response.json({ queue_running: [[0, 'p1']], queue_pending: [] });
    if (url.includes('/view?')) return new Response(new Uint8Array([1, 2, 3]));
    return new Response('', { status: 404 });
  }) as typeof fetch;
  const load = async (f: string) => (f === 'svg' ? { mime: 'image/svg+xml', bytes: new Uint8Array([60]) } : { mime: 'image/png', bytes: new Uint8Array([1]) });
  const a = comfyVideo({ url: 'http://v/', load, fetcher });
  const ask: Ask = { capability: 'video', task: 'shot', prompt: 'go', seconds: 5, aspect: '16:9', refs: [{ file: 'svg', label: 'a stand-in' }, { file: 'png', label: 'the first frame' }] };
  assert.equal(a.price(ask), 700_000);
  const ticket = await a.submit(ask);
  assert.deepEqual(await a.poll(ticket), { state: 'running' });
  // A clip that comes without the frames for the content check is not handed on.
  history.p1 = { status: { status_str: 'success', completed: true }, outputs: { save: { images: [{ filename: 'x.mp4', subfolder: 'video', type: 'output' }], animated: [true] } } };
  assert.deepEqual(await a.poll(ticket), { state: 'failed', error: 'the clip came without frames to check' });
  history.p1 = { status: { status_str: 'success', completed: true }, outputs: { save: { images: [{ filename: 'x.mp4', subfolder: 'video', type: 'output' }], animated: [true] }, look0: { images: [{ filename: 'f.png', subfolder: 'video', type: 'output' }] } } };
  const frame = { mime: 'image/png', encoding: 'base64', body: btoa('\x01\x02\x03') };
  assert.deepEqual(await a.poll(ticket), { state: 'done', made: { file: { mime: 'video/mp4', encoding: 'base64', body: btoa('\x01\x02\x03') }, peek: [frame] } });
  history.p1 = { status: { status_str: 'error', messages: [['execution_error', { exception_message: 'out of memory' }]] }, outputs: {} };
  assert.deepEqual(await a.poll(ticket), { state: 'failed', error: 'out of memory' });
  assert.equal(calls.filter((c) => c.startsWith('POST /upload/image')).length, 1);
  assert.equal(graphFor({ ...ask, seconds: 12 }, [], { megapixels: 0.4, steps: 20, models: {} as any, seed: 1 }).cond.inputs.length, 294);
  const g = graphFor(ask, [], { megapixels: 0.4, steps: 20, models: {} as any, seed: 1 }) as Record<string, any>;
  assert.deepEqual([0, 1, 2, 3].map((i) => g['peek' + i].inputs.batch_index), [15, 46, 77, 108]);
  assert.equal(g.look3.class_type, 'SaveImage');
});

test('the canvas remembers where nodes were put, per project and only for its owner', async () => {
  const s = setup();
  await s.signIn('a@dev.local', 1000);
  const id = (await s.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20 })).data.id;
  const node = (await s.call('GET', '/api/projects/' + id)).data.nodes[0];
  assert.equal(node.at, null);
  assert.equal((await s.call('POST', `/api/projects/${id}/layout`, { places: [{ id: node.id, x: 12.4, y: -30 }] })).status, 200);
  assert.deepEqual((await s.call('GET', '/api/projects/' + id)).data.nodes[0].at, { x: 12, y: -30 });
  assert.equal((await s.call('POST', `/api/projects/${id}/layout`, { places: [{ id: 'nope', x: 1, y: 1 }] })).status, 400);
  await s.signIn('b@dev.local');
  assert.equal((await s.call('POST', `/api/projects/${id}/layout`, { places: [{ id: node.id, x: 0, y: 0 }] })).status, 404);
  await s.signIn('a@dev.local');
  await s.call('POST', `/api/projects/${id}/layout`, { places: [] });
  assert.equal((await s.call('GET', '/api/projects/' + id)).data.nodes[0].at, null);
});

test('a sentence in the chat box becomes a proposal; nothing is made until it is applied', async () => {
  const asked: any[] = [];
  const s = setup({}, { planner: async (input) => { asked.push(input); return { reply: 'I will redo the hero.', actions: [{ key: 'char:c1:design', note: 'red scarf' }, { key: 'char:c1:design', note: 'twice' }, { key: 'nope', note: 'x' }] }; } });
  await s.signIn('a@dev.local', 3000);
  const id = await drive(s, 'characters');
  assert.equal((await s.call('GET', '/api/config')).data.chat, true);
  const before = (await s.call('GET', '/api/projects/' + id)).data;
  assert.equal((await s.call('POST', `/api/projects/${id}/chat`, { text: 'give the hero a red scarf' })).status, 200);
  assert.equal(asked[0].text, 'give the hero a red scarf');
  assert.equal(asked[0].script.characters[0].id, 'c1');
  let v = (await s.call('GET', '/api/projects/' + id)).data;
  const plan = v.messages.at(-1);
  assert.equal(v.messages.at(-2).code, 'chat');
  assert.equal(plan.code, 'plan');
  assert.equal(plan.detail.state, 'open');
  assert.deepEqual(plan.detail.actions.map((a: any) => [a.key, a.note, a.price]), [['char:c1:design', 'red scarf', 4]]);
  // Proposing costs the user nothing and starts nothing.
  assert.deepEqual(v.balance, before.balance);
  assert.equal(v.nodes.find((n: any) => n.key === 'char:c1:design').status, 'confirmed');

  assert.deepEqual((await s.call('POST', `/api/projects/${id}/plans/${plan.id}/apply`, {})).data, { started: 1, skipped: 0 });
  await s.work();
  v = (await s.call('GET', '/api/projects/' + id)).data;
  const design = v.nodes.find((n: any) => n.key === 'char:c1:design');
  assert.equal(design.status, 'review');
  assert.equal(design.version.note, 'red scarf');
  assert.equal(v.nodes.find((n: any) => n.key === 'char:c1:turn').status, 'stale');
  assert.equal(v.messages.find((m: any) => m.id === plan.id).detail.state, 'applied');
  assert.equal((await s.call('POST', `/api/projects/${id}/plans/${plan.id}/apply`, {})).status, 409);

  // Putting a proposal aside closes it; another user cannot touch it; without a planner there is no chat.
  await s.call('POST', `/api/projects/${id}/chat`, { text: 'once more please' });
  const second = (await s.call('GET', '/api/projects/' + id)).data.messages.at(-1);
  await s.signIn('b@dev.local');
  assert.equal((await s.call('POST', `/api/projects/${id}/plans/${second.id}/apply`, {})).status, 404);
  await s.signIn('a@dev.local');
  assert.deepEqual((await s.call('POST', `/api/projects/${id}/plans/${second.id}/dismiss`, {})).data, { started: 0, skipped: 0 });
  const none = setup();
  await none.signIn('a@dev.local', 100);
  const other = (await none.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20 })).data.id;
  assert.equal((await none.call('POST', `/api/projects/${other}/chat`, { text: 'hello there' })).status, 501);
});

test('a script or picture made again with a change is handed what there is now', async () => {
  const seen: Ask[] = [];
  const drawn: Ask[] = [];
  const s = setup();
  const submit = s.deps.adapters.text.submit;
  s.deps.adapters.text = { ...s.deps.adapters.text, submit: async (ask) => { seen.push(ask); return submit(ask); } };
  const draw = s.deps.adapters.image.submit;
  s.deps.adapters.image = { ...s.deps.adapters.image, submit: async (ask) => { drawn.push(ask); return draw(ask); } };
  await s.signIn('a@dev.local', 3000);
  const id = await drive(s, 'script');
  const script = (await s.call('GET', '/api/projects/' + id)).data.nodes[0];
  await s.call('POST', `/api/nodes/${script.id}/run`, { note: 'make it rain' });
  await s.work();
  assert.equal((seen[0].input as any).previous, undefined);
  assert.equal((seen[1].input as any).previous.shots.length, script.version.data.shots.length);

  await drive(s, 'characters', id);
  const design = (await s.call('GET', '/api/projects/' + id)).data.nodes.find((n: any) => n.key === 'char:c1:design');
  await s.call('POST', `/api/nodes/${design.id}/run`, { note: 'red scarf' });
  await s.work();
  const again = drawn.at(-1)!;
  assert.deepEqual(again.refs, [{ file: design.version.file, label: 'the current version of this picture' }]);
  assert.match(again.prompt, /Picture 1 is the current version of this picture/);
  // Made again without a change, a picture starts fresh.
  await s.call('POST', `/api/nodes/${design.id}/run`, {});
  await s.work();
  assert.deepEqual(drawn.at(-1)!.refs, []);
});

test('a picture of the user\'s own becomes a version as it is, or the model a new version is made from', async () => {
  const drawn: Ask[] = [];
  const seen: any[] = [];
  const s = setup({}, { see: async (input) => { seen.push([input.what, input.name, input.picture.mime, input.picture.bytes.length]); return 'as in the picture'; } });
  const draw = s.deps.adapters.image.submit;
  // The stand-in answers with a real PNG here, so that reading the picture can be tried.
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1]).toString('base64');
  const poll = s.deps.adapters.image.poll;
  s.deps.adapters.image = { ...s.deps.adapters.image, submit: async (ask) => { drawn.push(ask); return draw(ask); }, poll: async (t) => { const p = await poll(t); return p.state === 'done' ? { state: 'done', made: { data: {}, file: { mime: 'image/png', encoding: 'base64', body: png } } } : p; } };
  await s.signIn('a@dev.local', 5000);
  const id = await drive(s, 'storyboard');
  const look = async () => (await s.call('GET', '/api/projects/' + id)).data;
  let v = await look();
  const node = (key: string) => v.nodes.find((n: any) => n.key === key);
  const design = node('char:c1:design');
  const before = v.balance.balance;

  // What is not a picture is turned away, and so is a file that only claims to be one.
  assert.equal((await s.call('POST', `/api/nodes/${node('script').id}/own`, { mime: 'image/png', data: png })).data.error, 'not_picture');
  assert.equal((await s.call('POST', `/api/nodes/${design.id}/own`, { mime: 'image/svg+xml', data: png })).data.error, 'bad_picture');
  assert.equal((await s.call('POST', `/api/nodes/${design.id}/own`, { mime: 'image/jpeg', data: png })).data.error, 'bad_picture');

  // As it is: a new version at no cost, to confirm; what was built on the old one is out of date.
  assert.deepEqual((await s.call('POST', `/api/nodes/${design.id}/own`, { mime: 'image/png', data: png })).data, { cost: 0 });
  v = await look();
  assert.deepEqual([node('char:c1:design').status, node('char:c1:design').version.model, node('char:c1:design').version.cost, node('char:c1:turn').status, v.balance.balance], ['review', 'own', 0, 'stale', before]);
  assert.equal((await s.deps.files.get(node('char:c1:design').version.file))?.mime, 'image/png');

  // Confirmed: the script's words are written from the picture.
  await s.call('POST', `/api/nodes/${design.id}/confirm`, {});
  v = await look();
  assert.deepEqual(seen, [['character', 'Hero', 'image/png', 20]]);
  assert.equal(node('script').version.data.characters[0].look, 'as in the picture');
  // The three views are made again from the user's picture.
  await s.call('POST', `/api/projects/${id}/refresh`, {});
  await s.work();
  v = await look();
  assert.equal(drawn.at(-1)!.refs[0].file.length > 0, true);
  assert.ok(drawn.filter((a) => a.task === 'character_turn').at(-1)!.refs.some((r) => r.file === node('char:c1:design').version.file));

  // A later script leaves the user's picture alone even though its words changed.
  const next = structuredClone(node('script').version.data) as Script;
  next.characters[0].look = 'rewritten by hand';
  await s.call('POST', `/api/nodes/${node('script').id}/script`, { script: next });
  await s.call('POST', `/api/nodes/${node('script').id}/confirm`, {});
  v = await look();
  assert.equal(node('char:c1:design').status, 'confirmed');

  // With words: the picture is the model, the words are added to the usual request, and it costs one picture.
  const place = node('scene:s1:main');
  const count = drawn.length;
  assert.deepEqual((await s.call('POST', `/api/nodes/${place.id}/own`, { mime: 'image/png', data: png, prompt: 'at night, with lanterns' })).data, { cost: 4 });
  await s.work();
  v = await look();
  const asked = drawn[count];
  assert.equal(asked.refs.length, 1);
  assert.equal(asked.refs[0].label, 'a picture supplied by the user');
  assert.match(asked.prompt, /^Style: .*The place "First place".*Picture 1 is supplied by the user as the model.*The user asks: at night, with lanterns$/);
  assert.deepEqual([node('scene:s1:main').status, node('scene:s1:main').version.n, node('scene:s1:main').own.prompt, node('scene:s1:main').own.exact], ['review', 2, 'at night, with lanterns', false]);
  // Made again later, it still starts from the user's picture.
  await s.call('POST', `/api/nodes/${place.id}/run`, { note: 'more fog' });
  await s.work();
  assert.equal(drawn.at(-1)!.refs[0].label, 'a picture supplied by the user');
  assert.match(drawn.at(-1)!.prompt, /more fog/);

  // "Exactly my words": nothing of the usual request is added.
  await s.call('POST', `/api/nodes/${place.id}/own`, { mime: 'image/png', data: png, prompt: 'A harbour at dawn.', exact: true });
  await s.work();
  assert.equal(drawn.at(-1)!.prompt, 'A harbour at dawn. Picture 1 is the picture supplied by the user.');

  // Taken away again: the next version is made from the script's words alone.
  assert.equal((await s.call('POST', `/api/nodes/${place.id}/own`, { remove: true })).status, 200);
  await s.call('POST', `/api/nodes/${place.id}/run`, {});
  await s.work();
  assert.deepEqual(drawn.at(-1)!.refs, []);

  // Without the credits nothing is kept.
  const poor = setup();
  await poor.signIn('p@dev.local', 2 + 4 * 6 + 4 * 2);
  const pid = await drive(poor, 'characters');
  const pn = (await poor.call('GET', '/api/projects/' + pid)).data.nodes.find((n: any) => n.key === 'char:c1:design');
  const left = (await poor.call('GET', '/api/projects/' + pid)).data.balance.free;
  await poor.db.run(`insert into video_ledger (user_id, kind, amount, held, note, created_at) select id, 'adjust', ?, 0, 'test', '2026' from video_users`, 1 - left);
  assert.equal((await poor.call('POST', `/api/nodes/${pn.id}/own`, { mime: 'image/png', data: png, prompt: 'x y' })).data.error, 'no_credit');
  assert.equal((await poor.call('GET', '/api/projects/' + pid)).data.nodes.find((n: any) => n.id === pn.id).own, null);
});

test('the list of projects carries a cover, the step each one is at, and an estimate exists before a script does', async () => {
  const s = setup();
  await s.signIn('a@dev.local', 5000);
  const fresh = (await s.call('POST', '/api/projects', { idea: 'a fox finds a lantern', seconds: 12 })).data.id;
  const done = await drive(s);
  const list = (await s.call('GET', '/api/projects')).data.projects;
  const a = list.find((p: any) => p.id === fresh), b = list.find((p: any) => p.id === done);
  assert.equal(a.step, 'script');
  assert.equal(a.cover, null);
  assert.equal(b.step, null);
  assert.ok(b.cover, 'a finished project shows one of its pictures');
  // The stand-in models draw pictures only, so there is no clip to play.
  assert.equal(b.film, null);
  assert.ok(b.changed_at >= b.created_at);
  // 12 seconds = 2 shots of 6: script 2 + music 7 + 6 character and 4 place pictures + 2 boards at 4 each + 12 seconds at 14.
  assert.equal((await s.call('GET', '/api/estimate?seconds=12')).data.cost, 2 + 7 + 12 * 4 + 12 * 14);
  assert.equal((await s.call('GET', '/api/estimate?seconds=999')).status, 400);
});

test('a character, a place or a shot is added or taken away on the canvas, and what it does not touch stays settled', async () => {
  const s = setup();
  await s.signIn('a@dev.local', 9000);
  const early = (await s.call('POST', '/api/projects', { idea: 'not yet', seconds: 10 })).data.id;
  assert.equal((await s.call('POST', `/api/projects/${early}/script-edit`, { add: 'character', name: 'X', look: 'a fox' })).data.error, 'script_first');

  const id = await drive(s);
  const look = async () => (await s.call('GET', '/api/projects/' + id)).data;
  const status = (v: any, key: string) => v.nodes.find((n: any) => n.key === key)?.status;
  const edit = (b: unknown) => s.call('POST', `/api/projects/${id}/script-edit`, b);

  // One character more: three new nodes, and nothing that was settled moves.
  assert.equal((await edit({ add: 'character', name: 'Owl', look: 'a grey owl with round glasses' })).status, 200);
  let v = await look();
  const owl = v.nodes.find((n: any) => n.kind === 'character_design' && n.title === 'Owl');
  assert.equal(owl.status, 'ready');
  assert.equal(v.nodes.filter((n: any) => n.key.startsWith(owl.key.replace(':design', ''))).length, 3);
  assert.deepEqual([status(v, 'script'), status(v, 'char:c1:design'), status(v, 'shot:k1:video'), status(v, 'final')], ['confirmed', 'confirmed', 'confirmed', 'confirmed']);

  // One shot more, after the first: its two nodes appear, the film is out of date, the other shots are not.
  assert.equal((await edit({ add: 'shot', picture: 'The owl lands on the roof.', seconds: 4, scene: 's1', characters: ['c1'], after: 'k1' })).status, 200);
  v = await look();
  const script = v.nodes.find((n: any) => n.key === 'script').version.data;
  assert.equal(script.shots[1].picture, 'The owl lands on the roof.');
  const added = script.shots[1].id;
  assert.deepEqual([status(v, `shot:${added}:board`), status(v, `shot:${added}:video`), status(v, 'shot:k2:video'), status(v, 'final')], ['ready', 'waiting', 'confirmed', 'stale']);
  assert.equal((await edit({ add: 'shot', picture: 'x', seconds: 4, scene: 'nowhere' })).data.error, 'bad_text');
  assert.equal((await edit({ add: 'shot', picture: 'Something happens.', seconds: 4, scene: 'nowhere' })).data.error, 'bad_script');

  // Taking away goes through the node: the shot leaves the script with both its nodes.
  const board = v.nodes.find((n: any) => n.key === `shot:${added}:board`);
  assert.equal((await s.call('POST', `/api/nodes/${board.id}/remove`, {})).status, 200);
  v = await look();
  assert.equal(status(v, `shot:${added}:video`), undefined);
  assert.equal(v.nodes.find((n: any) => n.key === 'script').version.data.shots.length, script.shots.length - 1);
  // The film is made from the same shots as before the detour, so it is settled again.
  assert.equal(status(v, 'final'), 'confirmed');

  // A place with shots in it stays; a character leaves the shots it was in; the script itself cannot be removed.
  const place = v.nodes.find((n: any) => n.key === 'scene:s1:main');
  assert.equal((await s.call('POST', `/api/nodes/${place.id}/remove`, {})).data.error, 'in_use');
  assert.equal((await s.call('POST', `/api/nodes/${v.nodes.find((n: any) => n.key === 'final').id}/remove`, {})).data.error, 'cannot_remove');
  assert.equal((await s.call('POST', `/api/nodes/${v.nodes.find((n: any) => n.key === 'char:c2:turn').id}/remove`, {})).status, 200);
  v = await look();
  assert.equal(status(v, 'char:c2:design'), undefined);
  assert.ok(v.nodes.find((n: any) => n.key === 'script').version.data.shots.every((k: any) => !k.characters.includes('c2') && k.lines.every((l: any) => l.who !== 'c2')));
  assert.equal(status(v, 'shot:k1:board'), 'stale');
});

test('nodes of the user\'s own: made from words and linked pictures, kept through a new script, put into the film on request', async () => {
  const drawn: Ask[] = [];
  const cut: Ask[] = [];
  const s = setup();
  const draw = s.deps.adapters.image.submit;
  s.deps.adapters.image = { ...s.deps.adapters.image, submit: async (ask) => { drawn.push(ask); return draw(ask); } };
  const join = s.deps.adapters.compose.submit;
  s.deps.adapters.compose = { ...s.deps.adapters.compose, submit: async (ask) => { cut.push(ask); return join(ask); } };
  await s.signIn('a@dev.local', 9000);
  const id = await drive(s);
  const look = async () => (await s.call('GET', '/api/projects/' + id)).data;
  const add = async (b: unknown) => (await s.call('POST', `/api/projects/${id}/free`, b)).data.id as string;
  let v = await look();
  const flow = (key: string) => v.nodes.find((n: any) => n.key === key);
  const mine = (nid: string) => v.nodes.find((n: any) => n.id === nid);

  // A note is only words: nothing to make, nothing to pay.
  const note = await add({ kind: 'note', prompt: 'ask about the ending', x: 10, y: 20 });
  v = await look();
  assert.deepEqual([mine(note).status, mine(note).price, mine(note).at, mine(note).free.prompt], ['confirmed', null, { x: 10, y: 20 }, 'ask about the ending']);
  assert.equal((await s.call('POST', `/api/nodes/${note}/run`, {})).data.error, 'not_makeable');
  assert.equal((await s.call('POST', `/api/projects/${id}/free`, { kind: 'film', prompt: 'x' })).data.error, 'bad_kind');

  // A picture from words and a linked picture; the price is a storyboard picture's.
  const pic = await add({ kind: 'free_image', prompt: 'The hero waves from a balloon.' });
  assert.equal((await s.call('POST', `/api/nodes/${pic}/refs`, { from: flow('char:c1:design').id })).status, 200);
  assert.equal((await s.call('POST', `/api/nodes/${pic}/refs`, { from: flow('shot:k1:video').id })).data.error, 'bad_ref');
  v = await look();
  assert.deepEqual([mine(pic).status, mine(pic).price, mine(pic).needs], ['ready', 4, ['char:c1:design']]);
  await s.call('POST', `/api/nodes/${pic}/run`, {});
  await s.work();
  assert.equal(drawn.at(-1)!.prompt, 'Picture 1 is the character "Hero". The hero waves from a balloon.');
  assert.deepEqual(drawn.at(-1)!.refs, [{ file: flow('char:c1:design').version.file, label: 'the character "Hero"' }]);
  await s.call('POST', `/api/nodes/${pic}/confirm`, {});

  // No circles, and new words put what was made out of date.
  const second = await add({ kind: 'free_image', prompt: 'The same balloon at night.' });
  await s.call('POST', `/api/nodes/${second}/refs`, { from: pic });
  assert.equal((await s.call('POST', `/api/nodes/${pic}/refs`, { from: second })).data.error, 'bad_ref');
  await s.call('POST', `/api/nodes/${pic}/free`, { prompt: 'The hero waves from a red balloon.' });
  v = await look();
  assert.deepEqual([mine(pic).status, mine(pic).free.prompt, mine(second).status], ['stale', 'The hero waves from a red balloon.', 'waiting']);
  await s.call('POST', `/api/nodes/${pic}/confirm`, {});

  // The picture is handed to a character: a free new version there, to be confirmed.
  assert.equal((await s.call('POST', `/api/nodes/${pic}/give`, { to: flow('char:c2:design').id })).status, 200);
  v = await look();
  assert.deepEqual([flow('char:c2:design').status, flow('char:c2:design').version.model, flow('char:c2:design').version.file], ['review', 'own', mine(pic).version.file]);
  await s.call('POST', `/api/nodes/${flow('char:c2:design').id}/confirm`, {});
  await s.call('POST', `/api/projects/${id}/refresh`, {});
  await s.work();

  // A clip of the user's own, priced by the second, goes into the film after the first shot.
  const clip = await add({ kind: 'free_video', prompt: 'The balloon drifts over the town.', seconds: 6 });
  v = await look();
  assert.equal(mine(clip).price, 14 * 6);
  assert.equal((await s.call('POST', `/api/nodes/${pic}/extra`, { after: 'k1' })).data.error, 'not_clip');
  assert.equal((await s.call('POST', `/api/nodes/${clip}/extra`, { after: 'k1' })).status, 200);
  v = await look();
  assert.deepEqual([flow('final').status, mine(clip).extra, flow('final').needs.includes(mine(clip).key)], ['stale', { after: 'k1' }, true]);
  // The film waits for the clip.
  assert.equal((await s.call('POST', `/api/nodes/${flow('final').id}/run`, {})).data.error, 'not_ready');
  await s.call('POST', `/api/nodes/${clip}/run`, {});
  await s.work();
  await s.call('POST', `/api/nodes/${clip}/confirm`, {});
  await s.call('POST', `/api/nodes/${flow('final').id}/run`, {});
  await s.work();
  const cuts = (cut.at(-1)!.input as any).cuts;
  assert.deepEqual(cuts.slice(0, 3).map((c: any) => c.shot), ['k1', mine(clip).key, 'k2']);
  assert.equal(cuts[1].seconds, 6);

  // A copy of a storyboard picture: same words, same linked pictures, the picture as it is, nothing paid.
  const before = (await look()).balance.balance;
  const copy = (await s.call('POST', `/api/nodes/${flow('shot:k1:board').id}/copy`, { x: 0, y: 0 })).data.id;
  v = await look();
  assert.deepEqual([mine(copy).kind, mine(copy).status, mine(copy).version.file, v.balance.balance], ['free_image', 'review', flow('shot:k1:board').version.file, before]);
  assert.ok(mine(copy).needs.includes('scene:s1:main') && mine(copy).free.prompt.includes('Shot 1 of'));

  // A new script leaves the user's own nodes where they are, with the clip still in the film.
  const script = flow('script');
  await s.call('POST', `/api/nodes/${script.id}/script`, { script: { ...script.version.data, title: 'again' } });
  await s.call('POST', `/api/nodes/${script.id}/confirm`, {});
  v = await look();
  assert.ok(mine(note) && mine(pic) && mine(clip) && flow('final').needs.includes(mine(clip).key));

  // Taken off the canvas, the clip is out of the film as well.
  assert.equal((await s.call('POST', `/api/nodes/${clip}/remove`, {})).status, 200);
  v = await look();
  assert.deepEqual([mine(clip), flow('final').needs.some((k: string) => k.startsWith('free:'))], [undefined, false]);
  // The list of projects counts the script's nodes only.
  const line = (await s.call('GET', '/api/projects')).data.projects[0];
  assert.equal(line.nodes, v.nodes.filter((n: any) => n.step !== 'free').length);
});

test('a script edited by hand takes effect at once, and only what the edit touches goes out of date', async () => {
  const s = setup();
  await s.signIn('a@dev.local', 9000);
  const id = await drive(s);
  let v = (await s.call('GET', '/api/projects/' + id)).data;
  const status = (key: string) => v.nodes.find((n: any) => n.key === key)?.status;
  const node = v.nodes.find((n: any) => n.key === 'script');
  const script = structuredClone(node.version.data);
  script.shots[0].picture = 'The hero opens the window instead.';
  const before = v.balance.balance;
  assert.equal((await s.call('POST', `/api/nodes/${node.id}/script`, { script, confirm: true })).status, 200);
  v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.deepEqual([status('script'), status('char:c1:design'), status('scene:s1:main'), status('shot:k1:board'), status('shot:k1:video'), status('shot:k2:board'), status('shot:k2:video'), status('final')],
    ['confirmed', 'confirmed', 'confirmed', 'stale', 'stale', 'confirmed', 'confirmed', 'stale']);
  assert.equal(v.balance.balance, before);
  assert.equal(v.messages.at(-1).code, 'script_written');
  // A script that does not hold together is turned away and nothing changes.
  script.shots[0].scene = 'nowhere';
  assert.equal((await s.call('POST', `/api/nodes/${node.id}/script`, { script, confirm: true })).data.error, 'bad_script');
  // The order of the shots is part of the film: moving one puts only the film out of date.
  const moved = structuredClone(v.nodes.find((n: any) => n.key === 'script').version.data);
  moved.shots.push(moved.shots.splice(1, 1)[0]);
  await s.call('POST', `/api/nodes/${node.id}/script`, { script: moved, confirm: true });
  v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.deepEqual([status('shot:k2:board'), status('shot:k2:video'), v.nodes.find((n: any) => n.key === 'shot:k2:board').title], ['confirmed', 'confirmed', String(moved.shots.length)]);
});

test('the credits page shows where credits went, and a settled picture can be used again in another project', async () => {
  const s = setup();
  await s.signIn('a@dev.local', 5000);
  const first = await drive(s, 'characters');
  const c = (await s.call('GET', '/api/credits')).data;
  assert.equal(c.lines.at(-1).kind, 'topup');
  assert.equal(c.lines.at(-1).amount, 5000);
  const charges = c.lines.filter((l: any) => l.kind === 'charge');
  assert.ok(charges.length > 0 && charges.every((l: any) => l.amount < 0 && l.project.id === first && l.node.kind));
  assert.equal(c.spent, -charges.reduce((a: number, l: any) => a + l.amount, 0));
  assert.deepEqual(c.projects.map((p: any) => [p.id, p.spent]), [[first, c.spent]]);
  assert.equal(c.balance.balance, 5000 - c.spent);

  const items = (await s.call('GET', '/api/library')).data.items;
  assert.ok(items.some((i: any) => i.kind === 'character_design' && !i.own && i.project.id === first && i.file.startsWith('/api/files/')));
  // The stand-in models draw SVG, which is never taken as a user's picture; a real PNG is brought in to pass on.
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1]).toString('base64');
  const source = (await s.call('GET', '/api/projects/' + first)).data.nodes.find((n: any) => n.kind === 'character_design');
  assert.equal((await s.call('POST', `/api/nodes/${source.id}/own`, { mime: 'image/png', data: PNG })).status, 200);
  const design = (await s.call('GET', '/api/library')).data.items.find((i: any) => i.own);
  assert.ok(design && design.project.id === first);

  // The same picture becomes a character's design in a second project, as it is and at no cost.
  const second = await drive(s, 'script');
  const view = (await s.call('GET', '/api/projects/' + second)).data;
  const target = view.nodes.find((n: any) => n.kind === 'character_design');
  const before = (await s.call('GET', '/api/credits')).data.balance.balance;
  const used = await s.call('POST', `/api/nodes/${target.id}/own`, { from: design.id });
  assert.equal(used.status, 200);
  const after = (await s.call('GET', '/api/projects/' + second)).data.nodes.find((n: any) => n.id === target.id);
  assert.equal(after.status, 'review');
  assert.equal((await s.call('GET', '/api/credits')).data.balance.balance, before);
  assert.ok((await s.call('GET', '/api/library')).data.items.some((i: any) => i.own && i.project.id === second));

  // Somebody else sees none of it and cannot take it.
  await s.signIn('b@dev.local', 100);
  assert.deepEqual((await s.call('GET', '/api/library')).data.items, []);
  const mine = await drive(s, 'script');
  const node = (await s.call('GET', '/api/projects/' + mine)).data.nodes.find((n: any) => n.kind === 'character_design');
  assert.equal((await s.call('POST', `/api/nodes/${node.id}/own`, { from: design.id })).status, 404);
});

test('a script is planned like a director would, checked against the rules of the trade, and a shot can be filmed another way', async () => {
  const { review, cameraWords, craftOk } = await import('./craft.ts');
  const shot = (id: string, more: Record<string, unknown> = {}) => ({ id, seconds: 5, scene: 's1', characters: ['c1'], lines: [], size: 'medium', angle: 'eye', move: 'still', cut: 'cut', ...more }) as any;
  // A place is opened wide; three of a size in a row and a repeat of the same frame are named, each with a way out.
  assert.deepEqual(review({ shots: [shot('k1')] }).map((f) => [f.code, f.fix?.value]), [['no_place', 'wide']]);
  const flat = review({ shots: [shot('k1', { size: 'wide' }), shot('k2'), shot('k3'), shot('k4'), shot('k5', { size: 'close', move: 'push' })] });
  assert.deepEqual(flat.map((f) => [f.code, f.shot]), [['jump', 'k3'], ['same_size', 'k4']]);
  assert.deepEqual(flat[1].fix, { shot: 'k4', field: 'size', value: 'close' });
  assert.deepEqual(review({ shots: [shot('k1', { size: 'wide' }), shot('k2', { cut: 'fade', size: 'close' })] }).map((f) => f.code), ['fade_inside']);
  assert.ok(review({ shots: [shot('k1', { size: 'wide' }), shot('k2'), shot('k3', { size: 'full' }), shot('k4')] }).some((f) => f.code === 'all_still'));
  assert.ok(review({ shots: [shot('k1', { size: 'wide', lines: [{ text: 'あ'.repeat(30) }] })] }).some((f) => f.code === 'talk_long'));
  assert.ok(review({ shots: [shot('k1', { size: 'wide' })] }, 60).some((f) => f.code === 'length_off'));
  // A script from before the fields existed is not judged on them.
  assert.deepEqual(review({ shots: [{ id: 'k1', seconds: 5, scene: 's1', characters: [], lines: [] }, { id: 'k2', seconds: 5, scene: 's1', characters: [], lines: [] }] }), []);
  assert.equal(cameraWords({ size: 'close', angle: 'low', move: 'push', camera: 'rain on the lens' }), 'close-up of the face, from a low angle looking up, the camera slowly pushes in, rain on the lens');
  assert.equal(cameraWords({ camera: 'wide, still' }), 'wide, still');
  assert.equal(craftOk({ size: 'huge' }), false);

  const asked: string[] = [];
  const s = setup({}, { retake: async (input) => { asked.push(input.shot); return [{ size: 'close', angle: 'low', move: 'push', camera: 'x', why: 'nearer' }, { size: 'nonsense', angle: 'eye', move: 'still', camera: '', why: '' } as any]; } });
  await s.signIn('a@dev.local', 5000);
  const id = await drive(s, 'characters');
  const v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.ok(Array.isArray(v.advice));
  const script = v.nodes.find((n: any) => n.key === 'script');
  assert.ok(script.version.data.shots.every((k: any) => k.size && k.why));
  // The choices reach the picture model in words.
  const board = v.nodes.find((n: any) => n.key === 'shot:k1:board');
  const out = await s.call('POST', `/api/nodes/${board.id}/retakes`);
  assert.deepEqual(out.data.takes, [{ size: 'close', angle: 'low', move: 'push', camera: 'x', why: 'nearer' }]);
  assert.deepEqual(asked, ['k1']);
  assert.equal((await s.call('POST', `/api/nodes/${script.id}/retakes`)).status, 404);
  // A value the program does not know never gets into a script.
  const bad = structuredClone(script.version.data);
  bad.shots[0].size = 'gigantic';
  assert.equal((await s.call('POST', `/api/nodes/${script.id}/script`, { script: bad, confirm: true })).status, 400);
  // A fade goes on to the cut of the film.
  const { buildAsk } = await import('./steps.ts');
  const final = buildAsk('final', 'final', { idea: '', style: '', aspect: '16:9', seconds: 10 }, script.version.data, new Map(), { refs: 0, seconds: 0 });
  assert.deepEqual((final.input as any).cuts.map((c: any) => !!c.fade), script.version.data.shots.map((_: any, i: number) => i === 0));
});

test('a project handed over is finished without a single confirmation, and stops when the credits run out', async () => {
  const s = setup();
  await s.signIn('a@dev.local', 5000);
  const id = (await s.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20 })).data.id;
  const look = async (p = id) => (await s.call('GET', '/api/projects/' + p)).data;
  let v = await look();
  assert.equal(v.auto.on, false);
  assert.ok(v.auto.cost > 0, 'a rough figure before there is a script');
  assert.equal((await s.call('POST', `/api/projects/${id}/auto`, {})).data.on, true);
  assert.equal((await look()).auto.on, true);
  await s.work();
  v = await look();
  assert.deepEqual(v.nodes.map((n: any) => n.status).filter((x: string) => x !== 'confirmed'), []);
  assert.ok(v.nodes.find((n: any) => n.kind === 'final').version.file);
  assert.deepEqual([v.auto.on, v.auto.cost, v.auto.left], [false, 0, 0]);
  assert.deepEqual(v.messages.filter((m: any) => m.code.startsWith('pilot_')).map((m: any) => m.code), ['pilot_started', 'pilot_done']);
  assert.equal((await s.call('POST', `/api/projects/${id}/auto`, {})).data.error, 'nothing_left');

  // Started with the project, stopped by hand: what is with a model comes back and waits.
  const two = (await s.call('POST', '/api/projects', { idea: 'a dog learns to swim', seconds: 10, auto: true })).data.id;
  assert.equal((await look(two)).auto.on, true);
  await s.call('POST', `/api/projects/${two}/auto`, { stop: true });
  await s.work();
  v = await look(two);
  assert.equal(v.auto.on, false);
  assert.equal(v.nodes[0].status, 'review');

  const poor = setup();
  await poor.signIn('p@dev.local', 60);
  const pid = (await poor.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20, auto: true })).data.id;
  await poor.work();
  const pv = (await poor.call('GET', '/api/projects/' + pid)).data;
  assert.equal(pv.auto.on, false);
  assert.deepEqual(pv.messages.filter((m: any) => m.code === 'pilot_stopped').map((m: any) => m.detail.reason), ['no_credit']);
  assert.ok(pv.balance.balance >= 0);
});

test('a project is copied whole or with its setting only, at no charge, and the two go their own ways', async () => {
  const s = setup();
  await s.signIn('a@dev.local', 5000);
  const id = await drive(s, 'final');
  const look = async (p: string) => (await s.call('GET', '/api/projects/' + p)).data;
  const before = await look(id);
  const copy = (await s.call('POST', `/api/projects/${id}/copy`, { title: 'second' })).data.id;
  let c = await look(copy);
  assert.equal(c.project.title, 'second');
  assert.equal(c.balance.balance, before.balance.balance);
  const shape = (v: any) => v.nodes.map((n: any) => [n.key, n.status, n.version?.file ?? null, [...n.needs].sort()]);
  assert.deepEqual(shape(c), shape(before));
  assert.ok(c.nodes.every((n: any) => n.versions === 1 && !before.nodes.some((b: any) => b.id === n.id)));
  assert.equal(c.stage.state, 'done');

  // A change in the copy leaves the original alone, and only what is built on the change goes out of date.
  const design = c.nodes.find((n: any) => n.key === 'char:c1:design');
  await s.call('POST', `/api/nodes/${design.id}/run`, { note: 'red scarf' });
  await s.work();
  c = await look(copy);
  assert.ok(c.nodes.some((n: any) => n.status === 'stale'));
  assert.ok(c.nodes.some((n: any) => n.status === 'confirmed' && n.kind === 'scene_main'));
  assert.deepEqual((await look(id)).nodes.map((n: any) => n.status).filter((x: string) => x !== 'confirmed'), []);

  const set = (await s.call('POST', `/api/projects/${id}/copy`, { only: 'setting' })).data.id;
  const v = await look(set);
  assert.deepEqual(v.nodes.filter((n: any) => ['script', 'characters', 'scenes'].includes(n.step)).map((n: any) => n.status).filter((x: string) => x !== 'confirmed'), []);
  assert.deepEqual([...new Set(v.nodes.filter((n: any) => n.step === 'storyboard').map((n: any) => n.status))], ['ready']);
  assert.ok(v.nodes.filter((n: any) => n.step === 'videos').every((n: any) => n.status === 'waiting' && !n.version));
  assert.equal(v.nodes.length, before.nodes.length);

  const other = setup();
  await other.signIn('b@dev.local');
  assert.equal((await s.call('POST', '/api/projects/00000000-0000-0000-0000-000000000000/copy', {})).status, 404);
});

test('a finished film is put on the public pages by the people who run the service only, and another maker starts the same kind from it', async () => {
  const s = setup({}, { admins: ['boss@dev.local'] });
  await s.signIn('a@dev.local', 5000);
  const open = (await s.call('POST', '/api/projects', { idea: 'a dog learns to swim\n\nStorytelling: End quietly.', seconds: 20 })).data.id;
  const boss = setup();
  Object.assign(boss.deps, s.deps);
  await boss.call('POST', '/api/session', { email: 'boss@dev.local' });
  // Nothing finished: nothing to choose from, and an unfinished project cannot be shown.
  assert.deepEqual((await boss.call('GET', '/api/admin/works')).data.works, []);
  assert.equal((await boss.call('POST', '/api/admin/works/' + open, { state: 'shown' })).data.error, 'no_film');

  const id = await drive(s, 'final', open);
  assert.equal((await s.call('GET', '/api/projects/' + id)).data.work, null);
  // The maker has no way to show it.
  assert.equal((await s.call('POST', `/api/projects/${id}/publish`, {})).status, 404);
  assert.deepEqual((await s.call('GET', '/api/works')).data.works, []);
  assert.equal((await s.call('GET', '/api/admin/works')).status, 404);

  // Not shown: nobody else can build on it.
  const other = setup();
  Object.assign(other.deps, s.deps);
  await other.call('POST', '/api/session', { email: 'b@dev.local' });
  assert.equal((await other.call('POST', '/api/projects', { idea: 'a bird builds a nest', seconds: 20, like: id })).status, 404);

  // Every finished film is there to choose from, whoever made it.
  const all = (await boss.call('GET', '/api/admin/works')).data.works;
  assert.deepEqual(all.map((w: any) => [w.id, w.state, w.by]), [[id, 'none', 'a@dev.local']]);
  assert.equal((await boss.call('POST', '/api/admin/works/' + id, { state: 'pending' })).data.error, 'bad_request');
  await boss.call('POST', '/api/admin/works/' + id, { state: 'shown' });
  assert.equal((await boss.call('GET', '/api/admin/works')).data.works[0].state, 'shown');
  assert.equal((await s.call('GET', '/api/projects/' + id)).data.work, 'shown');

  // Anyone, signed in or not, sees it: the idea as typed, the film, no notes.
  const anyone = setup();
  Object.assign(anyone.deps, s.deps);
  const shown = (await anyone.call('GET', '/api/works')).data.works;
  assert.equal(shown.length, 1);
  assert.equal(shown[0].idea, 'a dog learns to swim');
  assert.ok(shown[0].film && shown[0].shots > 0);
  assert.equal(shown[0].by, undefined);

  const mine = (await other.call('POST', '/api/projects', { idea: 'a bird builds a nest', seconds: 20, like: id })).data.id;
  const idea = (await other.call('GET', '/api/projects/' + mine)).data.project.idea as string;
  assert.ok(idea.startsWith('a bird builds a nest\n\nStorytelling: End quietly.\nBlueprint: 1) '));
  assert.ok(!idea.includes('dog'));
  assert.equal((await other.call('GET', '/api/projects/' + mine)).data.project.title, 'a bird builds a nest');

  await boss.call('POST', '/api/admin/works/' + id, { state: 'none' });
  assert.deepEqual((await anyone.call('GET', '/api/works')).data.works, []);
  assert.equal((await s.call('GET', '/api/projects/' + id)).data.work, null);
});

test('the final cut on the video server: clips in order, a fade unpacks only its own clip, music goes under', async () => {
  const { composeGraph, comfyCompose } = await import('./comfy-compose.ts');
  const plain = composeGraph([{ name: 'a.mp4' }, { name: 'b.mp4' }], null, 10);
  assert.deepEqual(plain.join!.inputs, { 'videos.video0': ['in0', 0], 'videos.video1': ['in1', 0], codec: 'h264' });
  assert.deepEqual(plain.save!.inputs.video, ['join', 0]);
  assert.equal(Object.keys(plain).length, 4);

  const rich = composeGraph([{ name: 'a.mp4' }, { name: 'b.mp4', fade: true }], 'm.mp3', 10);
  assert.deepEqual(rich.join!.inputs['videos.video1'], ['v1', 0]);
  assert.equal(rich.p0, undefined);
  assert.equal(rich.d1_0!.inputs.blend_factor, 0.95);
  assert.equal(rich.d1_9!.inputs.blend_factor, 0.05);
  assert.deepEqual(rich.film!.inputs.complete_audio, ['mix', 0]);
  assert.deepEqual(rich.save!.inputs.video, ['film', 0]);

  // A pretend video server: takes uploads, queues, and lists a read file before the film it saved.
  const calls: string[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push(u.replace('http://c', ''));
    if (u.endsWith('/upload/image')) return Response.json({ name: `up${calls.length}.mp4` });
    if (u.endsWith('/prompt')) { assert.ok(String(init?.body).includes('ConcatenateVideo')); return Response.json({ prompt_id: 't1' }); }
    if (u.includes('/history/')) return Response.json({ t1: { status: { status_str: 'success', completed: true }, outputs: {
      in0: { images: [{ filename: 'up1.mp4', subfolder: '', type: 'input' }] },
      save: { images: [{ filename: 'film.mp4', subfolder: 'video', type: 'output', metadata: { duration: 9.5 } }] },
    } } });
    if (u.includes('/view?')) { assert.ok(u.includes('filename=film.mp4')); return new Response(new Uint8Array([1, 2, 3])); }
    return new Response('', { status: 404 });
  }) as typeof fetch;
  const cut = comfyCompose({ url: 'http://c', fetcher, load: async (f) => (f === 'none' ? null : { mime: 'video/mp4', bytes: new Uint8Array([9]) }) });
  const ask = { prompt: '', refs: [], input: { cuts: [{ shot: 'k1', seconds: 5, file: 'x' }, { shot: 'k2', seconds: 5, file: 'y', fade: true }], music: null } } as never;
  const ticket = await cut.submit(ask);
  const done = await cut.poll(ticket);
  assert.equal(done.state, 'done');
  if (done.state === 'done') assert.deepEqual(done.made.data, { seconds: 9.5, shots: 2, music: false });
  await assert.rejects(cut.submit({ prompt: '', refs: [], input: { cuts: [{ shot: 'k1', seconds: 5, file: 'none' }], music: null } } as never), /no clip/);

  // The service's own node gets the whole plan as text, with the picture size for the film's shape.
  const { ffmpegGraph } = await import('./comfy-compose.ts');
  const own = ffmpegGraph([{ name: 'a.mp4' }, { name: 'b.mp4', fade: true }], null, { width: 832, height: 480 });
  assert.deepEqual(JSON.parse(String(own.save!.inputs.plan)), { cuts: [{ file: 'a.mp4', fade: false }, { file: 'b.mp4', fade: true }], music: null, width: 832, height: 480 });
});

test('a video server behind a gate gets the token headers on every request, and none without a token', async () => {
  const { withHeaders } = await import('./comfy.ts');
  const seen: (string | null)[] = [];
  const base = (async (_u: unknown, init?: RequestInit) => { seen.push(new Headers(init?.headers).get('cf-access-client-id')); return new Response('{}'); }) as typeof fetch;
  await withHeaders({ 'CF-Access-Client-Id': 'abc' }, base)('http://c/x', { method: 'POST', headers: { 'content-type': 'application/json' } });
  await withHeaders({ 'CF-Access-Client-Id': 'abc' }, base)('http://c/y');
  await withHeaders(undefined, base)('http://c/z');
  assert.deepEqual(seen, ['abc', 'abc', null]);
});

test('paying with Stripe adds to the balance once, and a refund there takes it back out', async () => {
  const { signed } = await import('./stripe.ts');
  const { toDollars } = await import('./ledger.ts');
  const asked: { url: string; body: string }[] = [];
  let session: any = null;
  const go = (async (url: string | URL | Request, init?: RequestInit) => {
    asked.push({ url: String(url), body: String(init?.body ?? '') });
    assert.equal((init?.headers as Record<string, string>).authorization, 'Bearer sk_test_x');
    if (String(url).endsWith('/checkout/sessions')) return new Response(JSON.stringify({ id: 'cs_test_abcdefghij', url: 'https://pay.example/1' }));
    return new Response(JSON.stringify(session));
  }) as typeof fetch;
  const s = setup({}, { stripe: { key: () => 'sk_test_x', hook: () => 'whsec_x', go } });
  await s.signIn();
  assert.equal((await s.call('GET', '/api/me')).data.pay, true);
  assert.equal((await s.call('POST', '/api/topup', { dollars: 4 })).data.error, 'bad_amount');
  assert.equal((await s.call('POST', '/api/topup', { dollars: 10 })).data.url, 'https://pay.example/1');
  const user = (await s.call('GET', '/api/me')).data.user.id;
  const fields = new URLSearchParams(asked[0]!.body);
  assert.deepEqual([fields.get('line_items[0][price_data][unit_amount]'), fields.get('line_items[0][price_data][currency]'), fields.get('metadata[kind]'), fields.get('metadata[user]')], ['1000', 'usd', 'video_topup', user]);
  assert.equal(fields.get('success_url'), 'http://x/credits?paid={CHECKOUT_SESSION_ID}');

  // Back from the payment page before Stripe says it is paid: nothing yet. Then paid: in, and only once.
  session = { id: 'cs_test_abcdefghij', mode: 'payment', payment_status: 'unpaid', currency: 'usd', amount_total: 1000, payment_intent: 'pi_1', metadata: { kind: 'video_topup', user } };
  assert.equal((await s.call('POST', '/api/topup/confirm', { session: 'cs_test_abcdefghij' })).data.paid, false);
  session.payment_status = 'paid';
  assert.deepEqual((await s.call('POST', '/api/topup/confirm', { session: 'cs_test_abcdefghij' })).data, { paid: true, balance: { balance: 10_000_000, held: 0, free: 10_000_000 } });
  await s.call('POST', '/api/topup/confirm', { session: 'cs_test_abcdefghij' });

  const now = new Date();
  const hook = async (event: unknown, secret = 'whsec_x', t = Math.floor(now.getTime() / 1000)) => {
    const body = JSON.stringify(event);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const v1 = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`)))].map((x) => x.toString(16).padStart(2, '0')).join('');
    assert.equal(await signed(secret, body, `t=${t},v1=${v1}`, now), t !== 1000);
    return handle(new Request('http://x/api/stripe/hook', { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${v1}` }, body }), s.deps);
  };
  // The same payment reported by Stripe as well: still once. A wrong secret, an old message and someone else's payment change nothing.
  assert.equal((await hook({ type: 'checkout.session.completed', data: { object: session } })).status, 200);
  assert.equal((await hook({ type: 'checkout.session.completed', data: { object: { ...session, payment_intent: 'pi_2' } } }, 'whsec_other')).status, 400);
  assert.equal((await hook({ type: 'checkout.session.completed', data: { object: { ...session, payment_intent: 'pi_3' } } }, 'whsec_x', 1000)).status, 400);
  assert.equal((await hook({ type: 'checkout.session.completed', data: { object: { ...session, payment_intent: 'pi_4', metadata: { kind: 'router_topup', user } } } })).status, 200);
  assert.equal((await s.call('GET', '/api/me')).data.balance.balance, 10_000_000);

  // Six dollars are spent; a full refund can only take the four that are left, and says so. Reported twice: taken once.
  await s.db.run(`insert into video_ledger (user_id, kind, amount, held, note, created_at) values (?, 'adjust', -6000000, 0, 'spent', '2026')`, user);
  await hook({ type: 'charge.refunded', data: { object: { payment_intent: 'pi_1', amount_refunded: 300 } } });
  assert.equal((await s.call('GET', '/api/me')).data.balance.balance, 1_000_000);
  await hook({ type: 'charge.refunded', data: { object: { payment_intent: 'pi_1', amount_refunded: 1000 } } });
  await hook({ type: 'charge.refunded', data: { object: { payment_intent: 'pi_1', amount_refunded: 1000 } } });
  await hook({ type: 'charge.refunded', data: { object: { payment_intent: 'pi_unknown', amount_refunded: 1000 } } });
  assert.equal((await s.call('GET', '/api/me')).data.balance.balance, 0);
  const last = await s.db.get<{ note: string; amount: number }>(`select note, amount from video_ledger where kind = 'refund' order by id desc`);
  assert.deepEqual([last?.amount, last?.note], [-1_000_000, 'stripe:pi_1 (6000000 already spent)']);
  assert.equal((await s.call('GET', '/api/credits')).data.lines.filter((l: any) => l.kind === 'refund').length, 2);

  // Without Stripe set up there is no top-up at all.
  const bare = setup();
  await bare.signIn();
  assert.equal((await bare.call('GET', '/api/me')).data.pay, false);
  assert.equal((await bare.call('POST', '/api/topup', { dollars: 10 })).status, 404);
  assert.equal((await handle(new Request('http://x/api/stripe/hook', { method: 'POST', body: '{}' }), bare.deps)).status, 404);

  // Old balances counted in credits become cents, once.
  const old = setup();
  await old.signIn('a@dev.local', 150);
  await old.db.run(`insert into video_settings (key, value) values ('price.board', '6')`);
  await toDollars(old.db);
  await toDollars(old.db);
  assert.equal((await old.call('GET', '/api/me')).data.balance.balance, 1_500_000);
  assert.equal((await old.db.get<{ value: string }>(`select value from video_settings where key = 'price.board'`))?.value, '60000');
});

test('a join made in the cut goes into the plan of the film, and a filmed join into the words for both shots', async () => {
  const { joinWords } = await import('./craft.ts');
  const { ffmpegGraph } = await import('./comfy-compose.ts');
  const plan = JSON.parse(String(ffmpegGraph([{ name: 'a.mp4' }, { name: 'b.mp4', how: 'dissolve' }, { name: 'c.mp4', fade: true }], null, { width: 832, height: 480 }).save!.inputs.plan));
  assert.deepEqual(plan.cuts, [{ file: 'a.mp4', fade: false }, { file: 'b.mp4', fade: false, how: 'dissolve' }, { file: 'c.mp4', fade: true }]);
  assert.equal(joinWords({ cut: 'cut' }, { cut: 'dissolve' }), '');
  assert.match(joinWords({ cut: 'cover' }, { cut: 'cut' }), /^The shot begins with the lens fully covered/);
  assert.match(joinWords({ cut: 'cut' }, { cut: 'cover' }), /^At the very end something passes/);
  const script: Script = { ...SCRIPT, shots: [{ ...SCRIPT.shots[0]!, id: 'k1' }, { ...SCRIPT.shots[0]!, id: 'k2', cut: 'wipe' }, { ...SCRIPT.shots[0]!, id: 'k3', cut: 'action' }] } as Script;
  assert.equal(checkScript(script), null);
  const limits = { refs: 4, seconds: 10 };
  const project = { style: '', aspect: '16:9' } as never;
  const final = buildAsk('final', 'final', project, script, new Map(), limits);
  assert.deepEqual((final.input as any).cuts.map((c: any) => c.how ?? ''), ['', 'wipe', '']);
  assert.match(buildAsk('shot:k2:video', 'shot', project, script, new Map(), limits).prompt, /ends while a movement is still going on/);
  assert.match(buildAsk('shot:k3:video', 'shot', project, script, new Map(), limits).prompt, /begins in the middle of a movement/);
});

test('a user chooses the name and the face shown here, and signing in again does not undo it', async () => {
  const s = setup();
  await s.signIn('mika@dev.local');
  assert.deepEqual([(await s.call('GET', '/api/me')).data.user.name, (await s.call('GET', '/api/me')).data.user.avatar], ['mika', null]);
  assert.equal((await s.call('GET', '/api/me')).data.user.face, null);
  assert.equal((await s.call('POST', '/api/profile', { name: 'x'.repeat(41) })).data.error, 'bad_name');
  assert.equal((await s.call('POST', '/api/profile', { avatar: { mime: 'image/svg+xml', data: 'AAAA' } })).data.error, 'bad_picture');
  assert.equal((await s.call('POST', '/api/profile', { avatar: { mime: 'image/png', data: '<script>' } })).data.error, 'bad_picture');
  const saved = (await s.call('POST', '/api/profile', { name: '  Mika K  ', avatar: { mime: 'image/png', data: 'iVBORw0KGgo=' } })).data.user;
  assert.equal(saved.name, 'Mika K');
  assert.match(saved.avatar, /^\/api\/files\/[0-9a-f-]{36}$/);
  await s.signIn('mika@dev.local');
  assert.deepEqual(bare((await s.call('GET', '/api/me')).data.user), { id: saved.id, email: 'mika@dev.local', name: 'Mika K', avatar: saved.avatar, face: null });
  // Only the name changes; then the face goes; an empty name falls back to the account's own.
  assert.equal((await s.call('POST', '/api/profile', { name: 'M' })).data.user.avatar, saved.avatar);
  assert.deepEqual(bare((await s.call('POST', '/api/profile', { name: '', avatar: null })).data.user), { id: saved.id, email: 'mika@dev.local', name: 'mika', avatar: null, face: null });
  // A drawn face is kept as its choices; it takes the place of a picture, and odd fields are refused.
  const face = { sex: 'woman', hairStyle: 'womanLong', bgColor: 'linear-gradient(45deg, #1729ff 0%, #ff56f7 100%)', isGradient: true };
  assert.deepEqual((await s.call('POST', '/api/profile', { face })).data.user.face, face);
  assert.deepEqual([(await s.call('GET', '/api/me')).data.user.face, (await s.call('GET', '/api/me')).data.user.avatar], [face, null]);
  for (const bad of [{}, { sex: '<b>' }, { 'a-b': 'x' }, { n: 3 }, { deep: { a: 'b' } }, [1]]) assert.equal((await s.call('POST', '/api/profile', { face: bad })).data.error, 'bad_picture');
  assert.equal((await s.call('POST', '/api/profile', { face: null })).data.user.face, null);
  const out = setup();
  assert.equal((await out.call('POST', '/api/profile', { name: 'x' })).status, 401);
});

/** A user as /api/me gives it, without what they tell about themselves. */
function bare(user: Record<string, unknown>) { const { about: _about, ...rest } = user; return rest; }

test('a person tells a little about themselves; the page also learns when they joined and last signed in', async () => {
  const s = setup({}, { accounts: { url: 'https://accounts.example', key: 'k' }, verifyAccount: async (token) => (token === 'good' ? { id: 'u9', email: 'n@x.jp', name: 'Nao', by: 'google' } : null) });
  assert.equal((await s.call('POST', '/api/session', { token: 'good' })).status, 200);
  const first = (await s.call('GET', '/api/me')).data.user.about;
  assert.deepEqual([first.bio, first.country, first.role, first.by], ['', '', '', 'google']);
  assert.match(first.joined, /^\d{4}-\d\d-\d\dT/);
  assert.equal(first.seen, first.joined);
  const told = { bio: ' Short films about cats ', country: 'JP', city: 'Saitama', role: 'creator', use: 'story', level: 'new' };
  const about = (await s.call('POST', '/api/profile', told)).data.user.about;
  assert.deepEqual([about.bio, about.country, about.city, about.role, about.use, about.level, about.by], ['Short films about cats', 'JP', 'Saitama', 'creator', 'story', 'new', 'google']);
  for (const bad of [{ country: 'Japan' }, { role: 'king' }, { use: 3 }, { level: 'x' }, { bio: 'x'.repeat(161) }, { city: 'x'.repeat(61) }]) assert.equal((await s.call('POST', '/api/profile', bad)).data.error, 'bad_profile');
  // Saving one thing keeps the rest; an empty answer takes one back; signing in again keeps all of it.
  assert.equal((await s.call('POST', '/api/profile', { city: '' })).data.user.about.country, 'JP');
  await s.call('POST', '/api/session', { token: 'good' });
  const again = (await s.call('GET', '/api/me')).data.user;
  assert.deepEqual([again.about.city, again.about.role, again.about.joined, again.name], ['', 'creator', first.joined, 'Nao']);
});

test('the people who run the service come in three levels, only manage, and only from the office', async () => {
  const s = setup({}, { admins: ['boss@dev.local'] });
  await s.signIn('boss@dev.local');
  const me = (await s.call('GET', '/api/me')).data;
  assert.deepEqual([me.admin, me.level, me.balance], [true, 'super', null]);
  // That account manages and does nothing else.
  assert.deepEqual([(await s.call('POST', '/api/projects', { idea: 'a cat' })).data.error, (await s.call('GET', '/api/projects')).status], ['admin_manages', 403]);
  // A super names the others; nobody can be given the highest level from the page, and the list refuses nonsense.
  assert.equal((await s.call('POST', '/api/admin/admins', { email: 'Ops@dev.local', level: 'ops' })).status, 200);
  assert.equal((await s.call('POST', '/api/admin/admins', { email: 'money@dev.local', level: 'finance' })).status, 200);
  assert.equal((await s.call('POST', '/api/admin/admins', { email: 'x@dev.local', level: 'super' })).data.error, 'bad_level');
  assert.equal((await s.call('POST', '/api/admin/admins', { email: 'boss@dev.local', level: 'ops' })).data.error, 'bad_email');
  assert.deepEqual((await s.call('GET', '/api/admin/admins')).data.others.map((o: any) => [o.email, o.level, o.added_by]), [['ops@dev.local', 'ops', 'boss@dev.local'], ['money@dev.local', 'finance', 'boss@dev.local']]);
  await s.signIn('maker@dev.local', 1_000_000);
  const maker = (await s.call('GET', '/api/me')).data.user.id;
  assert.equal((await s.call('GET', '/api/admin/overview')).status, 404);

  await s.signIn('ops@dev.local');
  assert.deepEqual([(await s.call('GET', '/api/me')).data.level, (await s.call('GET', '/api/admin/users')).status, (await s.call('GET', '/api/admin/jobs')).status], ['ops', 200, 200]);
  for (const [method, path] of [['POST', `/api/admin/users/${maker}/credits`], ['GET', '/api/admin/settings'], ['POST', '/api/admin/prices'], ['GET', '/api/admin/spend'], ['GET', '/api/admin/admins'], ['POST', '/api/admin/admins'], ['GET', '/api/admin/log']] as const)
    assert.deepEqual([path, (await s.call(method, path, method === 'POST' ? { amount: 5, note: 'gift', email: 'z@dev.local', level: 'ops' } : undefined)).data.error], [path, 'not_allowed']);

  await s.signIn('money@dev.local');
  assert.equal((await s.call('POST', `/api/admin/users/${maker}/credits`, { amount: 500_000, note: 'refund of a test' })).status, 200);
  assert.deepEqual([(await s.call('GET', '/api/admin/spend')).status, (await s.call('GET', '/api/admin/jobs')).data.error, (await s.call('POST', '/api/admin/models', {})).data.error], [200, 'not_allowed', 'not_allowed']);

  // What was changed is written down with who did it; refused tries are not.
  await s.signIn('boss@dev.local');
  const log = (await s.call('GET', '/api/admin/log')).data.rows.map((r: any) => [r.email, r.level, r.action]);
  assert.deepEqual(log[0], ['money@dev.local', 'finance', `users/${maker}/credits`]);
  assert.equal(log.filter((r: string[]) => r[0] === 'ops@dev.local').length, 0);
  // Taken off the list, a person is an ordinary user again.
  await s.call('POST', '/api/admin/admins', { email: 'ops@dev.local', remove: true });
  await s.signIn('ops@dev.local');
  assert.deepEqual([(await s.call('GET', '/api/me')).data.level, (await s.call('GET', '/api/admin/users')).status], [null, 404]);
});

test('away from the office an admin account does not sign in and a kept session counts for nothing', async () => {
  const db = openLocal(':memory:');
  const deps: Deps = { db, adapters: fakeAdapters({}), files: localFiles(db), devLogin: true, admins: ['boss@dev.local'], adminIps: ['203.0.113.7'] };
  let cookie = '';
  const call = async (ip: string, method: string, path: string, body?: unknown) => {
    const res = await handle(new Request('http://x' + path, { method, headers: { cookie, 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0]!;
    return { status: res.status, data: (await res.json()) as any };
  };
  assert.deepEqual([(await call('198.51.100.9', 'POST', '/api/session', { email: 'boss@dev.local' })).data.error, cookie], ['admin_place', '']);
  assert.equal((await call('203.0.113.7', 'POST', '/api/session', { email: 'boss@dev.local' })).status, 200);
  assert.equal((await call('203.0.113.7', 'GET', '/api/admin/overview')).status, 200);
  // The same session from somewhere else: nobody is signed in, and the page is told why.
  assert.deepEqual((await call('198.51.100.9', 'GET', '/api/me')).data, { user: null, balance: null, away: true });
  assert.deepEqual([(await call('198.51.100.9', 'GET', '/api/admin/overview')).status, (await call('198.51.100.9', 'GET', '/api/credits')).status], [401, 401]);
  // Ordinary people are not asked where they are.
  cookie = '';
  assert.equal((await call('198.51.100.9', 'POST', '/api/session', { email: 'maker@dev.local' })).status, 200);
  assert.equal((await call('198.51.100.9', 'GET', '/api/projects')).status, 200);
});

test('the dashboard counts each day once, and shows each level its own half', async () => {
  const s = setup({ polls: 1 }, { admins: ['boss@dev.local'] });
  await s.signIn('maker@dev.local', 5_000_000);
  await drive(s, 'script');
  await s.db.run("insert into video_payments (id, session, user_id, amount, refunded, created_at) select 'pi_1', 'cs_1', id, 10000000, 2000000, ? from video_users where email = 'maker@dev.local'", new Date().toISOString());
  await s.db.run("insert into video_spend (at, what, model, micro) values (?, 'script', 'm-one', 30000)", new Date().toISOString());
  await s.signIn('boss@dev.local');
  await s.call('POST', '/api/admin/admins', { email: 'ops@dev.local', level: 'ops' });
  await s.call('POST', '/api/admin/admins', { email: 'money@dev.local', level: 'finance' });
  const all = (await s.call('GET', '/api/admin/dashboard?days=7')).data;
  assert.equal(all.rows.length, 7);
  const today = all.rows.at(-1);
  assert.deepEqual([today.joined, today.active, today['jobs.text'], today.income, today.cost, today.used > 0], [2, 1, 1, 8_000_000, 30_000, true]);
  assert.deepEqual(all.rows[0], { day: all.rows[0].day });
  assert.deepEqual([all.byModel[0].model, all.top[0].email, all.open.queued], ['m-one', 'maker@dev.local', 0]);
  assert.equal((await s.call('GET', '/api/admin/dashboard?days=5')).data.rows.length, 30);
  // Growth: three people today, none before the week shown; one more who joined ten days ago counts as "before".
  await s.db.run("insert into video_users (id, email, name, created_at) values ('old', 'old@dev.local', 'old', ?)", new Date(Date.now() - 10 * 86400_000).toISOString());
  const grown = (await s.call('GET', '/api/admin/dashboard?days=7')).data;
  assert.deepEqual([grown.users, grown.usersBefore, grown.week], [3, 1, { now: 2, before: 1 }]);
  await s.signIn('ops@dev.local');
  const ops = (await s.call('GET', '/api/admin/dashboard')).data;
  assert.deepEqual([ops.people, ops.money, ops.rows.at(-1).income, ops.byModel, ops.rows.at(-1).active], [true, false, undefined, undefined, 1]);
  await s.signIn('money@dev.local');
  const fin = (await s.call('GET', '/api/admin/dashboard')).data;
  assert.deepEqual([fin.people, fin.money, fin.rows.at(-1).income, fin.rows.at(-1).joined, fin.failed], [false, true, 8_000_000, undefined, undefined]);
});

test('with no model for music a film is planned, priced and cut without it, and no stand-in is offered', async () => {
  const plain = setup({ polls: 1 });
  const s = setup({ polls: 1 }, { absent: ['sound'], admins: ['boss@dev.local'] });
  await plain.signIn('m@dev.local', 50_000_000);
  await s.signIn('m@dev.local', 50_000_000);
  assert.equal((await s.call('GET', '/api/estimate?seconds=20')).data.cost < (await plain.call('GET', '/api/estimate?seconds=20')).data.cost, true);
  assert.deepEqual([(await s.call('GET', '/api/config')).data.steps.includes('sound'), (await plain.call('GET', '/api/config')).data.steps.includes('sound')], [false, true]);
  const id = await drive(s);
  const view = (await s.call('GET', `/api/projects/${id}`)).data;
  assert.equal(view.nodes.some((n: any) => n.kind === 'music'), false);
  assert.equal(view.nodes.find((n: any) => n.kind === 'final').status, 'confirmed');
  await s.signIn('boss@dev.local');
  const sound = (await s.call('GET', '/api/admin/settings')).data.models.find((m: any) => m.capability === 'sound');
  assert.deepEqual([sound.absent, sound.choices], [true, []]);
});

test('a project in the larger picture asks the video model for it, costs a multiple per second of video, and only where the model can', async () => {
  const s = setup({ polls: 1 }, { admins: ['boss@dev.local'] });
  await s.signIn('m@dev.local', 500_000_000);
  // The stand-in video model has no larger picture: the wish is dropped and nothing costs more.
  assert.equal((await s.call('GET', '/api/config')).data.hd, false);
  const plain = (await s.call('GET', '/api/estimate?seconds=20')).data.cost;
  assert.equal((await s.call('GET', '/api/estimate?seconds=20&quality=hd')).data.cost, plain);
  const no = (await s.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20, quality: 'hd' })).data.id;
  assert.equal((await s.call('GET', '/api/projects/' + no)).data.project.quality, 'sd');

  const asked: (string | undefined)[] = [];
  const video = s.deps.adapters.video;
  s.deps.adapters.video = { ...video, hd: true, submit: (ask) => { asked.push(ask.quality); return video.submit(ask); } };
  assert.equal((await s.call('GET', '/api/config')).data.hd, true);
  const big = (await s.call('GET', '/api/estimate?seconds=20&quality=hd')).data.cost;
  const clips = 3 * video.price({ capability: 'video', task: 'shot', prompt: '', refs: [], seconds: 7 });
  assert.equal(big - plain, clips);
  const id = (await s.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20, quality: 'hd' })).data.id;
  await drive(s, 'final', id);
  const view = (await s.call('GET', '/api/projects/' + id)).data;
  assert.equal(view.project.quality, 'hd');
  assert.ok(asked.length > 0 && asked.every((q) => q === 'hd'));
  const shot = view.nodes.find((n: any) => n.kind === 'shot');
  assert.equal(shot.version.cost, 2 * video.price({ capability: 'video', task: 'shot', prompt: '', refs: [], seconds: shot.version.data.seconds }));
  // A copy stays in the larger picture.
  const copy = (await s.call('POST', `/api/projects/${id}/copy`, {})).data.id;
  assert.equal((await s.call('GET', '/api/projects/' + copy)).data.project.quality, 'hd');

  // The people who run the service set how many times the standard second it costs.
  await s.signIn('boss@dev.local');
  assert.deepEqual((await s.call('GET', '/api/admin/settings')).data.hd, { offered: true, times: 2, own: 2, set: false });
  assert.equal((await s.call('POST', '/api/admin/prices/hd', { times: 0.5 })).data.error, 'bad_amount');
  await s.call('POST', '/api/admin/prices/hd', { times: 1.5 });
  assert.equal((await s.call('GET', '/api/admin/settings')).data.hd.times, 1.5);
  await s.signIn('m@dev.local');
  assert.equal((await s.call('GET', '/api/estimate?seconds=20&quality=hd')).data.cost - plain, clips / 2);
});

// ---------------------------------------------------------------------------------------------------
// The terms and the content check.

const PNG_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1];
const PNG64 = Buffer.from(PNG_BYTES).toString('base64');

/** A stand-in check: text is stopped by a word in it, pictures by what `pictures` says at the time. */
function fakeGuard() {
  const state = { texts: [] as string[], looked: [] as [number, string][], pictures: null as Verdict | null, down: false };
  const ok: Verdict = { ok: true, kind: 'none', note: '' };
  const guard: Guard = {
    async text(t) {
      if (state.down) throw new Error('no answer');
      state.texts.push(t);
      return /minor-word/.test(t) ? { ok: false, kind: 'minor', note: 'm' } : /bad-word/.test(t) ? { ok: false, kind: 'adult', note: 'a' } : ok;
    },
    async pictures(p, from) {
      if (state.down) throw new Error('no answer');
      state.looked.push([p.length, from]);
      return state.pictures ?? ok;
    },
  };
  return { guard, state };
}

test('nobody uses the service before agreeing to the terms and stating to be an adult', async () => {
  const s = setup({}, { terms: 'v1', admins: ['boss@dev.local'] });
  await s.signIn();
  let me = (await s.call('GET', '/api/me')).data;
  assert.deepEqual([me.terms, me.agreed], ['v1', false]);
  assert.deepEqual([(await s.call('GET', '/api/projects')).status, (await s.call('GET', '/api/projects')).data.error], [403, 'agree_first']);
  assert.equal((await s.call('POST', '/api/projects', { idea: 'a cat learns to fly' })).status, 403);
  // Each part has to be said: the right version, the terms, being 18 or older.
  for (const b of [{ version: 'v0', terms: true, adult: true }, { version: 'v1', terms: true }, { version: 'v1', adult: true }, {}]) assert.equal((await s.call('POST', '/api/agree', b)).status, 400);
  assert.equal((await s.call('POST', '/api/agree', { version: 'v1', terms: true, adult: true })).status, 200);
  me = (await s.call('GET', '/api/me')).data;
  assert.equal(me.agreed, true);
  assert.equal((await s.call('GET', '/api/projects')).status, 200);
  assert.equal((await s.db.get<{ n: number }>('select count(*) n from video_agreed'))!.n, 1);
  // Changed terms ask again.
  s.deps.terms = 'v2';
  assert.equal((await s.call('GET', '/api/projects')).status, 403);
  // The people who run the service are not asked.
  await s.signIn('boss@dev.local');
  assert.equal((await s.call('GET', '/api/me')).data.agreed, true);
  assert.equal((await s.call('GET', '/api/admin/users')).status, 200);
});

test('what a person wrote is told apart from ids, choices and file contents', () => {
  assert.equal(wordsOf({ idea: ' a cat ', style: 'ink', seconds: 20, aspect: '16:9', auto: true }), 'a cat\nink');
  assert.equal(wordsOf({ step: 'script' }), '');
  assert.equal(wordsOf({ places: [{ id: '0a0a0a0a-0a0a-0a0a-0a0a-0a0a0a0a0a0a', x: 1, y: 2 }] }), '');
  assert.equal(wordsOf({ mime: 'image/png', data: 'AAAA', prompt: 'older' }), 'older');
  assert.equal(wordsOf({ script: { title: 't', shots: [{ id: 'k1', size: 'wide', picture: 'p', lines: [{ who: 'c1', text: 'hello' }] }] } }), 't\np\nhello');
});

test('the content check stops words, uploads and results, and the third time stops the account', async () => {
  const { guard, state } = fakeGuard();
  const s = setup({}, { guard, admins: ['boss@dev.local'] });
  await s.signIn('a@dev.local', 5000);

  // Words: the idea of a new film.
  let r = await s.call('POST', '/api/projects', { idea: 'a bad-word film' });
  assert.deepEqual([r.status, r.data.error], [422, 'blocked']);
  assert.equal((await s.call('GET', '/api/projects')).data.projects.length, 0);
  // Without an answer from the check nothing goes through, and nothing is held against the user.
  state.down = true;
  r = await s.call('POST', '/api/projects', { idea: 'a cat learns to fly' });
  assert.deepEqual([r.status, r.data.error], [503, 'check_down']);
  state.down = false;

  const id = await drive(s, 'characters');
  const before = (await s.call('GET', '/api/me')).data.balance.balance;
  let v = (await s.call('GET', '/api/projects/' + id)).data;
  const design = v.nodes.find((n: any) => n.kind === 'character_design');
  // Words on the way to a node: the change asked for.
  r = await s.call('POST', `/api/nodes/${design.id}/run`, { note: 'now with a bad-word' });
  assert.equal(r.status, 422);
  assert.ok(state.texts.includes('now with a bad-word'));
  let rows = await s.db.all<any>('select user_id, project_id, gate, kind, excerpt from video_blocks order by id');
  assert.deepEqual(rows.map((b) => [b.project_id, b.gate, b.kind]), [[null, 'text', 'adult'], [id, 'text', 'adult']]);
  assert.equal(rows[1].excerpt, 'now with a bad-word');
  assert.equal((await s.call('GET', '/api/me')).data.suspended, false);

  // A picture the user brings.
  state.pictures = { ok: false, kind: 'adult', note: 'p' };
  r = await s.call('POST', `/api/nodes/${design.id}/own`, { mime: 'image/png', data: PNG64 });
  assert.deepEqual([r.status, r.data.error], [422, 'blocked']);
  assert.deepEqual(state.looked.at(-1), [1, 'upload']);
  // That was the third: the account is stopped. It can look, and nothing else.
  let me = (await s.call('GET', '/api/me')).data;
  assert.equal(me.suspended, true);
  assert.equal((await s.call('GET', '/api/projects/' + id)).status, 200);
  r = await s.call('POST', `/api/nodes/${design.id}/run`, {});
  assert.deepEqual([r.status, r.data.error], [403, 'suspended']);
  assert.equal((await s.call('POST', '/api/projects', { idea: 'a cat learns to fly' })).status, 403);

  // The people who run the service see it and can let the account work again.
  const user = rows[0].user_id;
  await s.signIn('boss@dev.local');
  const seen = (await s.call('GET', '/api/admin/blocks')).data;
  assert.deepEqual([seen.strikes, seen.blocks.length, seen.blocks[0].gate, seen.blocks[0].email], [3, 3, 'upload', 'a@dev.local']);
  assert.deepEqual(seen.suspended.map((x: any) => [x.email, x.reason, x.by, x.blocks]), [['a@dev.local', 'strikes', 'system', 3]]);
  assert.equal((await s.call('GET', '/api/admin/users')).data.users.find((u: any) => u.email === 'a@dev.local').suspended, 1);
  assert.equal((await s.call('POST', `/api/admin/blocks/${user}/restore`, {})).status, 200);
  assert.equal((await s.call('GET', '/api/admin/blocks')).data.suspended.length, 0);

  // Back at work: a result that the check stops is not kept, is paid for, and counts anew from one.
  await s.signIn('a@dev.local');
  assert.equal((await s.call('GET', '/api/me')).data.suspended, false);
  state.pictures = null;
  const poll = s.deps.adapters.image.poll;
  s.deps.adapters.image = { ...s.deps.adapters.image, poll: async (t) => { const p = await poll(t); return p.state === 'done' ? { state: 'done', made: { data: {}, file: { mime: 'image/png', encoding: 'base64', body: PNG64 } } } : p; } };
  assert.equal((await s.call('POST', `/api/nodes/${design.id}/run`, { note: 'older' })).status, 200);
  await s.work();
  v = (await s.call('GET', '/api/projects/' + id)).data;
  let node = v.nodes.find((n: any) => n.id === design.id);
  assert.equal(node.status, 'review');
  assert.deepEqual(state.looked.at(-1), [1, 'made']);
  const versions = (await s.call('GET', `/api/nodes/${design.id}/versions`)).data.versions.length;
  state.pictures = { ok: false, kind: 'gore', note: 'g' };
  const paid = (await s.call('GET', '/api/me')).data.balance.balance;
  assert.equal((await s.call('POST', `/api/nodes/${design.id}/run`, { note: 'once more' })).status, 200);
  await s.work();
  v = (await s.call('GET', '/api/projects/' + id)).data;
  node = v.nodes.find((n: any) => n.id === design.id);
  assert.equal(node.error, 'blocked');
  assert.equal((await s.call('GET', `/api/nodes/${design.id}/versions`)).data.versions.length, versions);
  assert.ok((await s.call('GET', '/api/me')).data.balance.balance < paid, 'a stopped result is paid for');
  assert.ok(before > paid);
  rows = await s.db.all<any>('select gate, kind, counts from video_blocks order by id');
  assert.deepEqual(rows.map((b) => [b.gate, b.kind, b.counts]), [['text', 'adult', 0], ['text', 'adult', 0], ['upload', 'adult', 0], ['made', 'gore', 1]]);
  assert.equal((await s.call('GET', '/api/me')).data.suspended, false);
});

test('sexual content with minors stops the account at once, and what waited is given back', async () => {
  const { guard } = fakeGuard();
  const s = setup({}, { guard });
  await s.signIn('a@dev.local', 5000);
  const id = await drive(s, 'script');
  const v = (await s.call('GET', '/api/projects/' + id)).data;
  const designs = v.nodes.filter((n: any) => n.kind === 'character_design');
  const start = (await s.call('GET', '/api/me')).data.balance;
  assert.equal((await s.call('POST', `/api/nodes/${designs[0].id}/run`, {})).status, 200);
  assert.ok((await s.call('GET', '/api/me')).data.balance.held > start.held);
  const r = await s.call('POST', `/api/projects/${id}/chat`, { text: 'a minor-word scene' });
  assert.equal(r.status, 422);
  assert.equal((await s.call('GET', '/api/me')).data.suspended, true);
  assert.deepEqual(await s.db.all('select reason, by from video_suspended'), [{ reason: 'minor', by: 'system' }]);
  await s.work();
  const after = (await s.call('GET', '/api/me')).data.balance;
  assert.deepEqual([after.balance, after.held], [start.balance, start.held]);
  assert.equal((await s.db.get<any>(`select error from video_jobs order by created_at desc limit 1`)).error, 'cancelled');
});

test('models are switched on and off by the highest level only, and a kind of work keeps at least one', async () => {
  const s = setup({}, { admins: ['boss@dev.local'] });
  const one = s.deps.adapters.image;
  s.deps.choices = { image: { first: { ...one, name: 'first' }, second: { ...one, name: 'second' } } } as never;
  await s.signIn('boss@dev.local');
  const kind = async () => (await s.call('GET', '/api/admin/models')).data.kinds.find((k: any) => k.capability === 'image');
  assert.deepEqual((await kind()).models, [{ name: 'first', on: true, chosen: true }, { name: 'second', on: true, chosen: false }]);
  // A model that is off cannot be the one in use, and the one in use moves on when it is switched off.
  assert.equal((await s.call('POST', '/api/admin/models/switch', { capability: 'image', name: 'first', on: false })).status, 200);
  assert.deepEqual((await kind()).models.map((m: any) => [m.on, m.chosen]), [[false, false], [true, true]]);
  assert.equal(s.deps.adapters.image.name, 'second');
  assert.equal((await s.call('POST', '/api/admin/models', { capability: 'image', name: 'first' })).data.error, 'model_off');
  const last = await s.call('POST', '/api/admin/models/switch', { capability: 'image', name: 'second', on: false });
  assert.deepEqual([last.status, last.data.error], [409, 'last_model']);
  assert.equal((await s.call('POST', '/api/admin/models/switch', { capability: 'image', name: 'nothing', on: false })).data.error, 'bad_model');
  await s.call('POST', '/api/admin/models/switch', { capability: 'image', name: 'first', on: true });
  assert.equal((await s.call('POST', '/api/admin/models', { capability: 'image', name: 'first' })).status, 200);
  assert.equal(s.deps.adapters.image.name, 'first');
  // Who switched what is in the record.
  assert.ok((await s.call('GET', '/api/admin/log')).data.rows.some((r: any) => r.action === 'models/switch'));
  // The other levels do not get to this page.
  await s.call('POST', '/api/admin/admins', { email: 'ops@dev.local', level: 'ops' });
  const ops = setup();
  Object.assign(ops.deps, s.deps);
  await ops.call('POST', '/api/session', { email: 'ops@dev.local' });
  assert.equal((await ops.call('GET', '/api/admin/models')).status, 403);
});

test('a notice for everyone, a pause for maintenance, and the amounts offered for a top-up are set by the people who run the service', async () => {
  const s = setup({}, { admins: ['boss@dev.local'] });
  await s.signIn('a@dev.local', 100);
  const boss = setup();
  Object.assign(boss.deps, s.deps);
  await boss.call('POST', '/api/session', { email: 'boss@dev.local' });
  let config = (await s.call('GET', '/api/config')).data;
  assert.deepEqual([config.notice, config.maintenance, config.topups], [{ ja: '', zh: '', en: '' }, false, [5, 10, 20, 50]]);

  assert.equal((await boss.call('POST', '/api/admin/site', { notice: { ja: ' 本日 22 時から点検します ', en: 'x'.repeat(301) } })).data.error, 'too_long');
  await boss.call('POST', '/api/admin/site', { notice: { ja: ' 本日 22 時から点検します ', zh: '', en: 'Maintenance from 22:00' }, maintenance: true });
  config = (await s.call('GET', '/api/config')).data;
  assert.deepEqual([config.notice, config.maintenance], [{ ja: '本日 22 時から点検します', zh: '', en: 'Maintenance from 22:00' }, true]);
  // Paused: looking still works, starting does not; the people who run the service keep working.
  const stopped = await s.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20 });
  assert.deepEqual([stopped.status, stopped.data.error], [503, 'maintenance']);
  assert.equal((await s.call('GET', '/api/projects')).status, 200);
  await boss.call('POST', '/api/admin/site', { maintenance: false });
  assert.equal((await s.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20 })).status, 200);
  assert.equal((await s.call('GET', '/api/config')).data.notice.en, 'Maintenance from 22:00');

  for (const bad of [[], [3, 10], [10, 10], [10, 600], [1.5]]) assert.equal((await boss.call('POST', '/api/admin/prices/topups', { amounts: bad })).data.error, 'bad_amount');
  await boss.call('POST', '/api/admin/prices/topups', { amounts: [100, 10, 30] });
  assert.deepEqual((await s.call('GET', '/api/config')).data.topups, [10, 30, 100]);
  assert.deepEqual((await boss.call('GET', '/api/admin/settings')).data.topups, { amounts: [10, 30, 100], own: [5, 10, 20, 50], min: 5, max: 500 });
  await boss.call('POST', '/api/admin/prices/topups', { amounts: null });
  assert.deepEqual((await s.call('GET', '/api/config')).data.topups, [5, 10, 20, 50]);
});

test('a server that cannot be reached keeps its jobs waiting at no cost, and they go out when it is back', async () => {
  const { Unreachable } = await import('./background.ts');
  let clock = Date.parse('2026-12-25T00:00:00Z');
  const s = setup({}, { now: () => new Date(clock) });
  await s.signIn('a@dev.local', 100);
  const real = s.deps.adapters.text;
  let asked = 0;
  s.deps.adapters.text = { ...real, submit: async () => { asked += 1; throw new Unreachable('the video server cannot be reached'); } };
  const id = (await s.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20 })).data.id;
  await s.call('POST', `/api/projects/${id}/run-step`, { step: 'script' });
  for (let i = 0; i < 5; i++) assert.equal(await tick(s.deps), 1);
  // Asked once, then left alone for a while; nothing failed, nothing was taken, and the page can say why it waits.
  assert.equal(asked, 1);
  let v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.deepEqual([v.nodes[0].status, v.down, v.balance], ['queued', ['text'], { balance: 100, held: 2, free: 98 }]);
  assert.equal((await s.db.get<{ tries: number }>('select tries from video_jobs'))?.tries, 0);
  clock += 31_000;
  await tick(s.deps);
  assert.equal(asked, 2);
  // Back again: the job goes out and the note is gone.
  s.deps.adapters.text = real;
  clock += 31_000;
  await s.work();
  v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.deepEqual([v.nodes[0].status, v.down, v.balance.balance], ['review', [], 98]);
});

test('a failed job is made again by the people who run the service, and the user pays for the piece once', async () => {
  let broken = true;
  const s = setup({ fail: () => (broken ? { error: 'the model broke' } : null) }, { admins: ['boss@dev.local'] });
  await s.signIn('a@dev.local', 100);
  const id = (await s.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20 })).data.id;
  await s.call('POST', `/api/projects/${id}/run-step`, { step: 'script' });
  await s.work();
  assert.equal((await s.call('GET', '/api/projects/' + id)).data.balance.balance, 98);
  const boss = setup();
  Object.assign(boss.deps, s.deps);
  await boss.call('POST', '/api/session', { email: 'boss@dev.local' });
  const job = (await s.db.get<{ id: string }>(`select id from video_jobs where status = 'failed'`))!.id;
  broken = false;
  assert.equal((await boss.call('POST', `/api/admin/jobs/${job}/retry`, {})).status, 200);
  await s.work();
  const v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.deepEqual([v.nodes[0].status, v.balance], ['review', { balance: 98, held: 0, free: 98 }]);
  // Once taken up, the same failure cannot be taken up again.
  assert.equal((await boss.call('POST', `/api/admin/jobs/${job}/retry`, {})).data.error, 'not_failed');
});

test('the shown films keep the order the people who run the service give them, and money that came in is listed', async () => {
  const s = setup({}, { admins: ['boss@dev.local'] });
  await s.signIn('a@dev.local', 5000);
  const first = await drive(s);
  const second = await drive(s);
  const boss = setup();
  Object.assign(boss.deps, s.deps);
  await boss.call('POST', '/api/session', { email: 'boss@dev.local' });
  await boss.call('POST', '/api/admin/works/' + first, { state: 'shown' });
  await boss.call('POST', '/api/admin/works/' + second, { state: 'shown' });
  const shown = async () => (await s.call('GET', '/api/works')).data.works.map((w: any) => w.id);
  // A film newly shown comes first.
  assert.deepEqual(await shown(), [second, first]);
  assert.equal((await boss.call('POST', '/api/admin/works/order', { ids: ['x'] })).data.error, 'bad_request');
  await boss.call('POST', '/api/admin/works/order', { ids: [first, second] });
  assert.deepEqual(await shown(), [first, second]);

  const user = (await s.call('GET', '/api/me')).data.user.id;
  await s.db.run('insert into video_payments (id, session, user_id, amount, refunded, created_at) values (?, ?, ?, ?, ?, ?)', 'pi_1', 'cs_1', user, 10_000_000, 0, '2026-12-25T00:00:00Z');
  assert.deepEqual((await boss.call('GET', '/api/admin/payments')).data.payments.map((p: any) => [p.id, p.email, p.amount, p.refunded]), [['pi_1', 'a@dev.local', 10_000_000, 0]]);
  // Stopping and letting an account back in by hand shows on the user's page.
  await boss.call('POST', `/api/admin/blocks/${user}/suspend`, { note: 'asked by the user' });
  assert.equal((await boss.call('GET', '/api/admin/users/' + user)).data.suspended.reason, 'asked by the user');
  await boss.call('POST', `/api/admin/blocks/${user}/restore`, {});
  assert.equal((await boss.call('GET', '/api/admin/users/' + user)).data.suspended, null);
});

test('the name, the words and the face a person shows of themselves pass the content check', async () => {
  const g = fakeGuard();
  const s = setup({}, { guard: g.guard });
  await s.signIn();
  await s.call('POST', '/api/agree', { version: 'test', terms: true, adult: true });
  const ok = await s.call('POST', '/api/profile', { name: 'Mika' });
  assert.equal(ok.status, 200);
  const bad = await s.call('POST', '/api/profile', { name: 'bad-word' });
  assert.deepEqual([bad.status, bad.data.error], [422, 'blocked']);
  assert.equal((await s.call('GET', '/api/me')).data.user.name, 'Mika');
});

test('a person deletes their account: what they made goes with its files, a shown film and the books stay, the balance is not paid back', async () => {
  const s = setup({}, { admins: ['boss@dev.local'] });
  await s.signIn('a@dev.local', 5000);
  const shown = await drive(s);
  const other = await drive(s);
  const boss = setup();
  Object.assign(boss.deps, s.deps);
  await boss.call('POST', '/api/session', { email: 'boss@dev.local' });
  await boss.call('POST', '/api/admin/works/' + shown, { state: 'shown' });
  const user = (await s.call('GET', '/api/me')).data.user.id;
  const filesOf = async (p: string) => (await s.db.all<{ file: string }>('select v.file from video_versions v join video_nodes n on n.id = v.node_id where n.project_id = ? and v.file is not null', p)).map((r) => r.file);
  const gone = await filesOf(other);
  const stay = await filesOf(shown);
  assert.ok(gone.length > 0 && stay.length > 0);

  // Only with the address typed out, and not while something is being made.
  assert.equal((await s.call('POST', '/api/leave', { confirm: 'someone@else' })).data.error, 'bad_confirm');
  assert.equal((await boss.call('POST', '/api/leave', { confirm: 'boss@dev.local' })).data.error, 'admin_manages');
  const before = (await s.call('GET', '/api/me')).data.balance.balance;
  assert.ok(before > 0);
  assert.equal((await s.call('POST', '/api/leave', { confirm: ' A@dev.local ' })).status, 200);

  assert.equal((await s.call('GET', '/api/me')).data.user, null);
  assert.deepEqual((await s.db.all<{ id: string }>('select id from video_projects where user_id = ?', user)).map((r) => r.id), [shown]);
  for (const f of gone) assert.equal(await s.deps.files.get(f), null);
  for (const f of stay) assert.ok(await s.deps.files.get(f));
  assert.equal((await s.db.get<{ n: number }>('select count(*) n from video_profiles where user_id = ?', user))?.n, 0);
  assert.equal((await s.db.get<{ email: string }>('select email from video_users where id = ?', user))?.email, 'left:' + user);
  // The books stay and end at nothing; the film on the public pages is still there.
  assert.deepEqual((await boss.call('GET', '/api/admin/users/' + user)).data.balance, { balance: 0, held: 0, free: 0 });
  assert.ok((await s.db.get<{ n: number }>('select count(*) n from video_ledger where user_id = ?', user))!.n > 2);
  assert.deepEqual((await boss.call('GET', '/api/works')).data.works.map((w: any) => w.id), [shown]);
  // Coming back with the same address is a new start, with nothing of the old account.
  await s.signIn('a@dev.local');
  const again = (await s.call('GET', '/api/me')).data;
  assert.notEqual(again.user.id, user);
  assert.equal(again.balance.balance, 0);
});

test('one address or one person can only do so much in a stretch of time, and the people who run the service set how much', async () => {
  const { allow, LIMITS } = await import('./limits.ts');
  let clock = Date.parse('2026-12-27T00:00:00Z');
  const s = setup({}, { admins: ['boss@dev.local'], now: () => new Date(clock) });
  // The count is per name and per person, and starts again when the stretch is over.
  for (let i = 0; i < LIMITS.signin!.max; i++) assert.equal(await allow(s.db, 'signin', '1.2.3.4', new Date(clock)), true);
  assert.equal(await allow(s.db, 'signin', '1.2.3.4', new Date(clock)), false);
  assert.equal(await allow(s.db, 'signin', '5.6.7.8', new Date(clock)), true);
  assert.equal(await allow(s.db, 'signin', '1.2.3.4', new Date(clock + LIMITS.signin!.seconds * 1000)), true);

  await s.signIn('boss@dev.local');
  assert.equal((await s.call('POST', '/api/admin/prices/limits', { name: 'projects', max: 0 })).data.error, 'bad_amount');
  assert.equal((await s.call('POST', '/api/admin/prices/limits', { name: 'nothing', max: 3 })).data.error, 'bad_request');
  await s.call('POST', '/api/admin/prices/limits', { name: 'projects', max: 2 });
  assert.deepEqual((await s.call('GET', '/api/admin/settings')).data.limits.find((l: any) => l.name === 'projects'), { name: 'projects', own: 20, seconds: 3600, max: 2, set: true });
  const u = setup();
  Object.assign(u.deps, s.deps);
  await u.call('POST', '/api/session', { email: 'a@dev.local' });
  assert.equal((await u.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20 })).status, 200);
  assert.equal((await u.call('POST', '/api/projects', { idea: 'a dog learns to swim', seconds: 20 })).status, 200);
  const third = await u.call('POST', '/api/projects', { idea: 'a bird builds a nest', seconds: 20 });
  assert.deepEqual([third.status, third.data.error], [429, 'slow_down']);
  clock += 3600_000;
  assert.equal((await u.call('POST', '/api/projects', { idea: 'a bird builds a nest', seconds: 20 })).status, 200);
});

test('getting ready for a new version: nothing new starts, what waits and runs is finished, and the count of open jobs says when it is safe', async () => {
  const s = setup({ polls: 2 }, { admins: ['boss@dev.local'] });
  await s.signIn('a@dev.local', 100);
  const boss = setup();
  Object.assign(boss.deps, s.deps);
  await boss.call('POST', '/api/session', { email: 'boss@dev.local' });
  const id = (await s.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20 })).data.id;
  await s.call('POST', `/api/projects/${id}/run-step`, { step: 'script' });
  const on = (await boss.call('POST', '/api/admin/site', { drain: true })).data;
  assert.deepEqual([on.drain, on.open], [true, 1]);
  assert.equal((await s.call('GET', '/api/config')).data.drain, true);
  // What was taken on before is finished.
  await s.work();
  assert.equal((await boss.call('GET', '/api/admin/site')).data.open, 0);
  await s.call('POST', `/api/projects/${id}/confirm-step`, { step: 'script' });
  // Nothing new: the step says so and takes no money.
  const v = (await s.call('GET', '/api/projects/' + id)).data;
  const next = await s.call('POST', `/api/projects/${id}/run-step`, { step: v.stage.step });
  assert.deepEqual([next.status, next.data.error], [503, 'draining']);
  assert.equal((await s.call('GET', '/api/projects/' + id)).data.balance.held, 0);
  await boss.call('POST', '/api/admin/site', { drain: false });
  assert.ok((await s.call('POST', `/api/projects/${id}/run-step`, { step: v.stage.step })).data.started > 0);
});

test('a film carries its lines and captions as subtitles unless the project says no, and the copy of a project keeps that choice', async () => {
  const { ffmpegGraph } = await import('./comfy-compose.ts');
  const clips = [{ name: 'a.mp4', lines: ['Hello.', 'Bye.'], caption: 'Morning' }, { name: 'b.mp4', lines: [], caption: '' }];
  const size = { width: 832, height: 480 };
  const withText = JSON.parse(String(ffmpegGraph(clips, null, size, true).save!.inputs.plan));
  assert.deepEqual(withText.cuts, [{ file: 'a.mp4', fade: false, lines: ['Hello.', 'Bye.'], caption: 'Morning' }, { file: 'b.mp4', fade: false }]);
  assert.equal(withText.subtitles, true);
  const plain = JSON.parse(String(ffmpegGraph(clips, null, size).save!.inputs.plan));
  assert.deepEqual([plain.cuts, plain.subtitles], [[{ file: 'a.mp4', fade: false }, { file: 'b.mp4', fade: false }], undefined]);

  const s = setup();
  await s.signIn('a@dev.local', 100);
  const id = (await s.call('POST', '/api/projects', { idea: 'a cat learns to fly', seconds: 20 })).data.id;
  assert.equal((await s.call('GET', '/api/projects/' + id)).data.project.subtitles, true);
  assert.deepEqual((await s.call('POST', `/api/projects/${id}/subtitles`, { on: false })).data, { subtitles: false });
  assert.equal((await s.call('GET', '/api/projects/' + id)).data.project.subtitles, false);
  const copy = (await s.call('POST', `/api/projects/${id}/copy`, {})).data.id;
  assert.equal((await s.call('GET', '/api/projects/' + copy)).data.project.subtitles, false);
  await s.call('POST', `/api/projects/${id}/subtitles`, { on: true });
  assert.equal((await s.call('GET', '/api/projects/' + id)).data.project.subtitles, true);
});
