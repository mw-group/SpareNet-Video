// Run with: node --test server/test.ts
// Everything runs against a throwaway database and the stand-in models: no network, no cost.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { supabaseAccounts } from './accounts.ts';
import { fakeAdapters, type Ask, type FakeOptions } from './adapters.ts';
import { handle, type Deps } from './app.ts';
import { tick } from './engine.ts';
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

test('credits are set aside while a job runs and freed when it fails', async () => {
  const s = setup({ polls: 1, fail: (ask: Ask) => (ask.task === 'script' ? { error: 'model down' } : null) });
  await s.signIn('a@dev.local', 100);
  const id = (await s.call('POST', '/api/projects', { idea: 'rain', seconds: 10 })).data.id;
  await s.call('POST', `/api/projects/${id}/run-step`, { step: 'script' });
  await tick(s.deps);
  assert.deepEqual((await s.call('GET', '/api/me')).data.balance, { balance: 100, held: 2, free: 98 });
  await s.work();
  const v = (await s.call('GET', '/api/projects/' + id)).data;
  assert.deepEqual(v.balance, { balance: 100, held: 0, free: 100 });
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
  assert.equal(v.nodes.find((n: any) => n.key === 'char:c1:design').status, 'stale', 'made from the old script');
  assert.equal(v.nodes.find((n: any) => n.key === 'char:c1:design').version.n, 1, 'and kept');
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
  assert.deepEqual((await s.call('GET', '/api/me')).data.user, who);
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
    if (url.endsWith('/auth/v1/user')) return ok ? Response.json({ id: 'u1', email: 'a@x.jp', user_metadata: { name: 'Meta' } }) : new Response('{}', { status: 401 });
    return Response.json(profile);
  }) as typeof fetch;
  assert.deepEqual(await supabaseAccounts('https://acc', 'k', service([{ display_name: 'Shown', banned_at: null }]))('t1'), { id: 'u1', email: 'a@x.jp', name: 'Shown' });
  assert.equal(seen[0], 'https://acc/auth/v1/user Bearer t1');
  assert.deepEqual(await supabaseAccounts('https://acc', 'k', service([]))('t1'), { id: 'u1', email: 'a@x.jp', name: 'Meta' });
  assert.equal(await supabaseAccounts('https://acc', 'k', service([{ display_name: 'X', banned_at: '2026-01-01' }]))('t1'), null);
  assert.equal(await supabaseAccounts('https://acc', 'k', service([], false))('t1'), null);
  assert.equal(await supabaseAccounts('https://acc', 'k', service([]))(''), null);
});
