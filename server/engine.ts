// A project is a graph of nodes. A node can be made once everything it needs is confirmed; making it
// again adds a version and marks what was built on the old one as out of date. Nothing here decides the
// content of a node: that comes from a model through an adapter.
// This file has no Node imports.

import type { Adapters, Ask, Made, MadeFile } from './adapters.ts';
import type { Db } from './db.ts';
import { balanceOf, charge, hold, release, type Balance } from './ledger.ts';
import { CAPABILITY, SCRIPT_KEY, STEPS, buildAsk, checkScript, expand, type Project, type Script, type Step, type Upstream } from './steps.ts';

export interface Files {
  put(file: MadeFile): Promise<string>;
  /** The stored file behind an address put() returned. Models that take reference pictures read them through this. */
  get(file: string): Promise<{ mime: string; bytes: Uint8Array } | null>;
}

export interface Env {
  db: Db;
  adapters: Adapters;
  files: Files;
  /** Turns a sentence of the user into a list of nodes to make again. Without it the project page has no chat box. */
  planner?: Planner;
  now?: () => Date;
  /** How often one job may be handed to a model before it counts as failed. */
  maxTries?: number;
  /** How many jobs of one user may be with a model at the same time. */
  perUser?: number;
}

export interface PlanInput {
  text: string;
  project: Project & { title: string };
  script: Script | null;
  nodes: { key: string; kind: string; title: string; status: Status; made: boolean }[];
}
/** What the planner proposes. `note` is the change in words the picture or text model will be given. */
export interface Plan { reply: string; actions: { key: string; note: string }[] }
export type Planner = (input: PlanInput) => Promise<Plan>;

/** Something the caller did wrong or cannot do now. `code` is what the website turns into words. */
export class Problem extends Error {
  code: string;
  status: number;
  constructor(code: string, status = 400) { super(code); this.code = code; this.status = status; }
}

export type Status = 'waiting' | 'ready' | 'queued' | 'running' | 'review' | 'confirmed' | 'failed' | 'stale';

interface NodeRow { id: string; project_id: string; step: Step; kind: string; key: string; title: string; status: Status; version_id: string | null; sort: number; error: string | null }
interface ProjectRow extends Project { id: string; user_id: string; title: string; created_at: string }
interface VersionRow { id: string; node_id: string; n: number; data: string; file: string | null; mime: string | null; uses: string; model: string; cost: number; note: string; created_at: string }
interface JobRow { id: string; node_id: string; user_id: string; adapter: string; request: string; uses: string; external_id: string | null; status: string; tries: number; held: number; note: string; error: string | null }

export const ASPECTS = ['16:9', '9:16', '1:1'];
const at = (env: Env) => (env.now?.() ?? new Date()).toISOString();
const id = () => crypto.randomUUID();

async function say(env: Env, project: string, role: 'system' | 'user', code: string, detail: unknown = {}) {
  await env.db.run('insert into video_messages (project_id, role, code, detail, created_at) values (?, ?, ?, ?, ?)', project, role, code, JSON.stringify(detail), at(env));
}

async function projectOf(env: Env, user: string, project: string): Promise<ProjectRow> {
  const p = await env.db.get<ProjectRow>('select * from video_projects where id = ?', project);
  if (!p || p.user_id !== user) throw new Problem('not_found', 404);
  return p;
}

async function nodeOf(env: Env, user: string, node: string): Promise<{ node: NodeRow; project: ProjectRow }> {
  const n = await env.db.get<NodeRow>('select * from video_nodes where id = ?', node);
  if (!n) throw new Problem('not_found', 404);
  return { node: n, project: await projectOf(env, user, n.project_id) };
}

const nodesOf = (env: Env, project: string) => env.db.all<NodeRow>('select * from video_nodes where project_id = ? order by sort, key', project);
const needsOf = (env: Env, node: string) => env.db.all<NodeRow>('select n.* from video_deps d join video_nodes n on n.id = d.on_id where d.node_id = ?', node);
const usersOf = (env: Env, node: string) => env.db.all<NodeRow>('select n.* from video_deps d join video_nodes n on n.id = d.node_id where d.on_id = ?', node);

export async function createProject(env: Env, user: string, input: { idea?: unknown; style?: unknown; aspect?: unknown; seconds?: unknown }): Promise<string> {
  const idea = typeof input.idea === 'string' ? input.idea.trim() : '';
  const style = typeof input.style === 'string' ? input.style.trim().slice(0, 200) : '';
  const aspect = typeof input.aspect === 'string' && ASPECTS.includes(input.aspect) ? input.aspect : '16:9';
  const seconds = Number(input.seconds ?? 30);
  if (idea.length < 2 || idea.length > 1000) throw new Problem('bad_idea');
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 180) throw new Problem('bad_seconds');
  const project = id();
  await env.db.run('insert into video_projects (id, user_id, title, idea, style, aspect, seconds, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)', project, user, idea.slice(0, 40), idea, style || 'animation', aspect, seconds, at(env));
  await env.db.run(`insert into video_nodes (id, project_id, step, kind, key, title, status, sort) values (?, ?, 'script', 'script', ?, '', 'ready', 0)`, id(), project, SCRIPT_KEY);
  await say(env, project, 'system', 'created');
  return project;
}

/** waiting <-> ready, by whether everything a node needs is confirmed. */
async function settle(env: Env, project: string) {
  const rows = await env.db.all<{ id: string; status: Status; open: number }>(
    `select n.id, n.status, (select count(*) from video_deps d join video_nodes o on o.id = d.on_id where d.node_id = n.id and o.status != 'confirmed') open
     from video_nodes n where n.project_id = ? and n.status in ('waiting', 'ready')`, project);
  for (const r of rows) {
    const want: Status = r.open ? 'waiting' : 'ready';
    if (want !== r.status) await env.db.run('update video_nodes set status = ? where id = ?', want, r.id);
  }
}

/** Everything built on this node, directly or further down, is out of date if it has been made already. */
async function markStale(env: Env, node: string, seen = new Set<string>()) {
  for (const d of await usersOf(env, node)) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    if (d.status === 'review' || d.status === 'confirmed') await env.db.run(`update video_nodes set status = 'stale' where id = ?`, d.id);
    await markStale(env, d.id, seen);
  }
}

async function scriptOf(env: Env, project: string): Promise<Script | null> {
  const v = await env.db.get<{ data: string }>(`select v.data from video_nodes n join video_versions v on v.id = n.version_id where n.project_id = ? and n.key = ?`, project, SCRIPT_KEY);
  return v ? (JSON.parse(v.data) as Script) : null;
}

/** The request for a node as it would go out now, and which version of each needed node it uses. */
async function prepare(env: Env, node: NodeRow, project: ProjectRow, note: string): Promise<{ ask: Ask; uses: Record<string, string>; ready: boolean; cost: number }> {
  const needs = await needsOf(env, node.id);
  const up: Upstream = new Map();
  const uses: Record<string, string> = {};
  for (const n of needs) {
    const v = n.version_id ? await env.db.get<{ file: string | null }>('select file from video_versions where id = ?', n.version_id) : undefined;
    up.set(n.key, { file: v?.file ?? null });
    if (n.version_id) uses[n.id] = n.version_id;
  }
  const adapter = env.adapters[CAPABILITY[node.kind]];
  const ask = buildAsk(node.key, node.kind, project, node.kind === 'script' ? null : await scriptOf(env, project.id), up, adapter.limits, note);
  // A picture made again with a change starts from the picture as it is, so that only the change differs.
  if (note && ask.capability === 'image' && node.version_id && ask.refs.length < adapter.limits.refs) {
    const now = await env.db.get<{ file: string | null }>('select file from video_versions where id = ?', node.version_id);
    if (now?.file) {
      ask.refs.push({ file: now.file, label: 'the current version of this picture' });
      ask.prompt += ` Picture ${ask.refs.length} is the current version of this picture: change only what is asked for and keep everything else as it is.`;
    }
  }
  // A script made again with a change keeps what was not asked to change: the model gets the script as it is now.
  if (node.kind === 'script' && note) (ask.input as { previous?: Script | null }).previous = await scriptOf(env, project.id);
  return { ask, uses, ready: needs.every((n) => n.status === 'confirmed'), cost: adapter.price(ask) };
}

const RUNNABLE: Status[] = ['ready', 'review', 'confirmed', 'failed', 'stale'];

/** Make a node, or make it again. `note` is what the user wants different this time. */
export async function runNode(env: Env, user: string, nodeId: string, note = '', quiet = false): Promise<{ cost: number }> {
  const { node, project } = await nodeOf(env, user, nodeId);
  if (!RUNNABLE.includes(node.status)) throw new Problem(node.status === 'waiting' ? 'not_ready' : 'busy', 409);
  const { ask, uses, ready, cost } = await prepare(env, node, project, note.slice(0, 500));
  if (!ready) throw new Problem('not_ready', 409);
  const job = id();
  if (!(await hold(env.db, user, cost, job, at(env)))) throw new Problem('no_credit', 402);
  await env.db.run(`insert into video_jobs (id, node_id, user_id, adapter, request, uses, status, held, note, created_at) values (?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
    job, node.id, user, env.adapters[ask.capability].name, JSON.stringify(ask), JSON.stringify(uses), cost, note.slice(0, 500), at(env));
  await env.db.run(`update video_nodes set status = 'queued', error = null where id = ?`, node.id);
  // A change that comes from an applied proposal is already written in the side column.
  if (note && !quiet) await say(env, project.id, 'user', 'note', { node: node.key, note: note.slice(0, 500) });
  // What needs this node can no longer start: it is not confirmed any more.
  await settle(env, project.id);
  return { cost };
}

/** Start everything in a step that can start. Stops at the first node the user cannot pay for. */
export async function runStep(env: Env, user: string, projectId: string, step: string): Promise<{ started: number; cost: number; short: boolean }> {
  await projectOf(env, user, projectId);
  const nodes = (await nodesOf(env, projectId)).filter((n) => n.step === step && (n.status === 'ready' || n.status === 'failed'));
  let started = 0;
  let cost = 0;
  for (const n of nodes) {
    try {
      cost += (await runNode(env, user, n.id)).cost;
      started += 1;
    } catch (e) {
      if (e instanceof Problem && e.code === 'no_credit') return { started, cost, short: true };
      if (e instanceof Problem && e.code === 'not_ready') continue;
      throw e;
    }
  }
  if (started) await say(env, projectId, 'system', 'step_started', { step, count: started, cost });
  return { started, cost, short: false };
}

/** After a script is confirmed: add the nodes it calls for, drop the ones it no longer has, set what needs what. */
async function reconcile(env: Env, project: string, script: Script) {
  const specs = expand(script);
  const have = new Map((await nodesOf(env, project)).map((n) => [n.key, n]));
  const wanted = new Set([SCRIPT_KEY, ...specs.map((s) => s.key)]);
  for (const [key, n] of have) {
    if (wanted.has(key)) continue;
    for (const j of await env.db.all<JobRow>(`select * from video_jobs where node_id = ? and status in ('queued', 'running')`, n.id)) await release(env.db, j.user_id, j.held, j.id, at(env));
    await env.db.run('delete from video_deps where node_id = ? or on_id = ?', n.id, n.id);
    await env.db.run('delete from video_jobs where node_id = ?', n.id);
    await env.db.run('delete from video_versions where node_id = ?', n.id);
    await env.db.run('delete from video_layout where node_id = ?', n.id);
    await env.db.run('delete from video_nodes where id = ?', n.id);
    have.delete(key);
  }
  for (const [i, s] of specs.entries()) {
    const old = have.get(s.key);
    if (old) {
      await env.db.run('update video_nodes set title = ?, sort = ? where id = ?', s.title, i + 1, old.id);
    } else {
      const node = { id: id(), key: s.key } as NodeRow;
      await env.db.run(`insert into video_nodes (id, project_id, step, kind, key, title, status, sort) values (?, ?, ?, ?, ?, ?, 'waiting', ?)`, node.id, project, s.step, s.kind, s.key, s.title, i + 1);
      have.set(s.key, node);
    }
  }
  for (const s of specs) {
    const node = have.get(s.key)!;
    await env.db.run('delete from video_deps where node_id = ?', node.id);
    for (const k of s.needs) await env.db.run('insert or ignore into video_deps (node_id, on_id) values (?, ?)', node.id, have.get(k)!.id);
  }
}

async function confirm(env: Env, node: NodeRow) {
  await env.db.run(`update video_nodes set status = 'confirmed', error = null where id = ?`, node.id);
  if (node.kind === 'script') {
    const script = await scriptOf(env, node.project_id);
    if (script) await reconcile(env, node.project_id, script);
  }
}

export async function confirmNode(env: Env, user: string, nodeId: string) {
  const { node } = await nodeOf(env, user, nodeId);
  if (node.status !== 'review' && node.status !== 'stale') throw new Problem('nothing_to_confirm', 409);
  if (!node.version_id) throw new Problem('nothing_to_confirm', 409);
  await confirm(env, node);
  await settle(env, node.project_id);
}

export async function confirmStep(env: Env, user: string, projectId: string, step: string): Promise<{ confirmed: number }> {
  await projectOf(env, user, projectId);
  const nodes = (await nodesOf(env, projectId)).filter((n) => n.step === step && n.status === 'review' && n.version_id);
  for (const n of nodes) await confirm(env, n);
  await settle(env, projectId);
  if (nodes.length) await say(env, projectId, 'user', 'step_confirmed', { step, count: nodes.length });
  return { confirmed: nodes.length };
}

/** Go back to an earlier version of a node. */
export async function useVersion(env: Env, user: string, nodeId: string, versionId: string) {
  const { node } = await nodeOf(env, user, nodeId);
  if (node.status === 'queued' || node.status === 'running') throw new Problem('busy', 409);
  const v = await env.db.get<VersionRow>('select * from video_versions where id = ? and node_id = ?', versionId, node.id);
  if (!v) throw new Problem('not_found', 404);
  if (v.id === node.version_id) return;
  await env.db.run(`update video_nodes set version_id = ?, status = 'review', error = null where id = ?`, v.id, node.id);
  await markStale(env, node.id);
  await settle(env, node.project_id);
}

/** The user's own script in place of the model's. Costs nothing. */
export async function writeScript(env: Env, user: string, nodeId: string, data: unknown) {
  const { node } = await nodeOf(env, user, nodeId);
  if (node.kind !== 'script') throw new Problem('not_script');
  if (node.status === 'queued' || node.status === 'running') throw new Problem('busy', 409);
  const bad = checkScript(data);
  if (bad) throw new Problem('bad_script');
  await addVersion(env, node, { data }, {}, 'user', 0, '');
  await env.db.run(`update video_nodes set status = 'review', error = null where id = ?`, node.id);
  await markStale(env, node.id);
  await settle(env, node.project_id);
}

async function addVersion(env: Env, node: NodeRow, made: Made, uses: Record<string, string>, model: string, cost: number, note: string): Promise<string> {
  const file = made.file ? await env.files.put(made.file) : null;
  const last = await env.db.get<{ n: number | null }>('select max(n) n from video_versions where node_id = ?', node.id);
  const version = id();
  await env.db.run('insert into video_versions (id, node_id, n, data, file, mime, uses, model, cost, note, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    version, node.id, (last?.n ?? 0) + 1, JSON.stringify(made.data ?? {}), file, made.file?.mime ?? null, JSON.stringify(uses), model, cost, note, at(env));
  await env.db.run('update video_nodes set version_id = ? where id = ?', version, node.id);
  return version;
}

async function finish(env: Env, job: JobRow, node: NodeRow, made: Made) {
  const uses = JSON.parse(job.uses) as Record<string, string>;
  await addVersion(env, node, made, uses, job.adapter, job.held, job.note);
  await charge(env.db, job.user_id, job.held, job.id, at(env));
  await env.db.run(`update video_jobs set status = 'done', done_at = ? where id = ?`, at(env), job.id);
  // If something it was made from changed while the model was working, the result is out of date already.
  const needs = await needsOf(env, node.id);
  const fresh = needs.every((n) => n.status === 'confirmed' && uses[n.id] === n.version_id);
  await env.db.run(`update video_nodes set status = ?, error = null where id = ?`, fresh ? 'review' : 'stale', node.id);
  await markStale(env, node.id);
}

async function fail(env: Env, job: JobRow, node: NodeRow, error: string) {
  await release(env.db, job.user_id, job.held, job.id, at(env));
  await env.db.run(`update video_jobs set status = 'failed', error = ?, done_at = ? where id = ?`, error, at(env), job.id);
  // An earlier version, when there is one, stays in place and can still be confirmed.
  await env.db.run('update video_nodes set status = ?, error = ? where id = ?', node.version_id ? 'review' : 'failed', error, node.id);
  await say(env, node.project_id, 'system', 'node_failed', { node: node.key, error });
}

/**
 * One round of work: hand waiting jobs to their model, ask about the running ones, and book what came back.
 * Called on a timer. Returns how many jobs are still open.
 */
export async function tick(env: Env): Promise<number> {
  const maxTries = env.maxTries ?? 3;
  const perUser = env.perUser ?? 4;
  const jobs = await env.db.all<JobRow>(`select * from video_jobs where status in ('queued', 'running') order by created_at, id`);
  const running = new Map<string, number>();
  for (const j of jobs) if (j.status === 'running') running.set(j.user_id, (running.get(j.user_id) ?? 0) + 1);
  const touched = new Set<string>();
  let open = 0;

  for (const job of jobs) {
    const node = await env.db.get<NodeRow>('select * from video_nodes where id = ?', job.node_id);
    if (!node) continue;
    const ask = JSON.parse(job.request) as Ask;
    const adapter = env.adapters[ask.capability];

    if (job.status === 'queued') {
      open += 1;
      if ((running.get(job.user_id) ?? 0) >= perUser) continue;
      let ticket: string;
      try {
        ticket = await adapter.submit(ask);
      } catch (e) {
        // The model could not even take the job (its server is off, a picture would not upload). That counts as a try.
        await env.db.run(`update video_jobs set tries = tries + 1 where id = ?`, job.id);
        if (job.tries + 1 >= maxTries) {
          touched.add(node.project_id + '\n' + node.step);
          await fail(env, job, node, (e instanceof Error ? e.message : String(e)).slice(0, 300));
          await settle(env, node.project_id);
          open -= 1;
        }
        continue;
      }
      running.set(job.user_id, (running.get(job.user_id) ?? 0) + 1);
      await env.db.run(`update video_jobs set status = 'running', external_id = ?, tries = tries + 1 where id = ?`, ticket, job.id);
      await env.db.run(`update video_nodes set status = 'running' where id = ?`, node.id);
      continue;
    }

    let progress = await adapter.poll(job.external_id ?? '');
    if (progress.state === 'running') { open += 1; continue; }
    if (progress.state === 'done' && node.kind === 'script') {
      const bad = checkScript(progress.made.data);
      if (bad) progress = { state: 'failed', error: 'bad_script: ' + bad };
    }
    touched.add(node.project_id + '\n' + node.step);
    if (progress.state === 'done') {
      await finish(env, job, node, progress.made);
    } else if (!progress.refused && job.tries < maxTries) {
      open += 1;
      await env.db.run(`update video_jobs set status = 'queued', external_id = null where id = ?`, job.id);
      await env.db.run(`update video_nodes set status = 'queued' where id = ?`, node.id);
    } else {
      await fail(env, job, node, progress.refused ? 'refused: ' + progress.error : progress.error);
    }
    await settle(env, node.project_id);
  }

  // One line in the side column when a step has nothing left with a model.
  for (const t of touched) {
    const [project, step] = t.split('\n');
    const busy = await env.db.get<{ n: number }>(`select count(*) n from video_nodes where project_id = ? and step = ? and status in ('queued', 'running')`, project, step);
    if (!busy?.n) await say(env, project, 'system', 'step_idle', { step });
  }
  return open;
}

/**
 * A sentence from the user in the side column. The planner only proposes: which nodes to make again and with
 * what change. Nothing is made and no credits move until the user applies the proposal.
 */
export async function chat(env: Env, user: string, projectId: string, text: string): Promise<void> {
  if (!env.planner) throw new Problem('no_planner', 501);
  const project = await projectOf(env, user, projectId);
  const said = text.trim().slice(0, 1000);
  if (said.length < 2) throw new Problem('bad_text');
  const nodes = await nodesOf(env, projectId);
  await say(env, projectId, 'user', 'chat', { text: said });
  let plan: Plan;
  try {
    plan = await env.planner({
      text: said,
      project: { title: project.title, idea: project.idea, style: project.style, aspect: project.aspect, seconds: project.seconds },
      script: await scriptOf(env, projectId),
      nodes: nodes.map((n) => ({ key: n.key, kind: n.kind, title: n.title, status: n.status, made: !!n.version_id })),
    });
  } catch (e) {
    await say(env, projectId, 'system', 'chat_failed', { error: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
    return;
  }
  // Only nodes of this project, each once, and never more than a handful at a time.
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const seen = new Set<string>();
  const actions = [];
  for (const a of (Array.isArray(plan.actions) ? plan.actions : []).slice(0, 12)) {
    const n = byKey.get(String(a?.key));
    if (!n || seen.has(n.key)) continue;
    seen.add(n.key);
    let price: number | null = null;
    if (RUNNABLE.includes(n.status)) { try { price = (await prepare(env, n, project, String(a.note ?? ''))).cost; } catch { price = null; } }
    actions.push({ node: n.id, key: n.key, kind: n.kind, title: n.title, note: String(a.note ?? '').slice(0, 500), price });
  }
  await say(env, projectId, 'system', 'plan', { reply: String(plan.reply ?? '').slice(0, 1000), actions, state: actions.length ? 'open' : 'none' });
}

/** Carries out a proposal, or puts it aside. Each node is started as if the user had pressed "make again" on it. */
export async function settlePlan(env: Env, user: string, projectId: string, message: number, apply: boolean): Promise<{ started: number; skipped: number }> {
  await projectOf(env, user, projectId);
  const row = await env.db.get<{ id: number; detail: string }>(`select id, detail from video_messages where id = ? and project_id = ? and code = 'plan'`, message, projectId);
  if (!row) throw new Problem('not_found', 404);
  const detail = JSON.parse(row.detail) as { reply: string; state: string; actions: { node: string; note: string; done?: string }[] };
  if (detail.state !== 'open') throw new Problem('plan_closed', 409);
  let started = 0;
  let skipped = 0;
  if (apply) {
    for (const a of detail.actions) {
      try { await runNode(env, user, a.node, a.note, true); a.done = 'started'; started += 1; } catch (e) {
        // One node that cannot start now (too few credits, still being made, what it needs is not settled) does not stop the others.
        a.done = e instanceof Problem ? e.code : 'failed';
        skipped += 1;
        if (!(e instanceof Problem)) throw e;
      }
    }
  }
  detail.state = apply ? 'applied' : 'dismissed';
  await env.db.run('update video_messages set detail = ? where id = ?', JSON.stringify(detail), row.id);
  return { started, skipped };
}

/** Remembers where the user put nodes on the canvas. An empty list puts the whole project back to the automatic layout. */
export async function placeNodes(env: Env, user: string, projectId: string, places: { id: string; x: number; y: number }[]): Promise<void> {
  await projectOf(env, user, projectId);
  if (!places.length) {
    await env.db.run('delete from video_layout where node_id in (select id from video_nodes where project_id = ?)', projectId);
    return;
  }
  const mine = new Set((await nodesOf(env, projectId)).map((n) => n.id));
  for (const p of places.slice(0, 500)) {
    if (!mine.has(p.id) || !Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new Problem('bad_place');
    await env.db.run('insert into video_layout (node_id, x, y) values (?, ?, ?) on conflict(node_id) do update set x = excluded.x, y = excluded.y', p.id, Math.round(p.x), Math.round(p.y));
  }
}

// ---------------------------------------------------------------------------------------------------
// What the website shows.

export interface Stage { step: Step | null; state: 'ready' | 'working' | 'review' | 'waiting' | 'done'; cost: number; count: number }

export async function listProjects(env: Env, user: string) {
  return env.db.all(`select p.id, p.title, p.aspect, p.seconds, p.created_at,
      (select count(*) from video_nodes n where n.project_id = p.id) nodes,
      (select count(*) from video_nodes n where n.project_id = p.id and n.status = 'confirmed') confirmed
    from video_projects p where p.user_id = ? order by p.created_at desc`, user);
}

export async function view(env: Env, user: string, projectId: string) {
  const project = await projectOf(env, user, projectId);
  const nodes = await nodesOf(env, projectId);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const deps = await env.db.all<{ node_id: string; on_id: string }>('select d.node_id, d.on_id from video_deps d join video_nodes n on n.id = d.node_id where n.project_id = ?', projectId);
  const placed = new Map((await env.db.all<{ node_id: string; x: number; y: number }>('select l.node_id, l.x, l.y from video_layout l join video_nodes n on n.id = l.node_id where n.project_id = ?', projectId)).map((l) => [l.node_id, { x: l.x, y: l.y }]));
  const out = [];
  for (const n of nodes) {
    const v = n.version_id ? await env.db.get<VersionRow>('select * from video_versions where id = ?', n.version_id) : undefined;
    const count = await env.db.get<{ n: number }>('select count(*) n from video_versions where node_id = ?', n.id);
    let price: number | null = null;
    if (RUNNABLE.includes(n.status)) {
      try { price = (await prepare(env, n, project, '')).cost; } catch { price = null; }
    }
    out.push({
      id: n.id, step: n.step, kind: n.kind, key: n.key, title: n.title, status: n.status, error: n.error, price,
      needs: deps.filter((d) => d.node_id === n.id).map((d) => byId.get(d.on_id)?.key ?? ''),
      versions: count?.n ?? 0,
      at: placed.get(n.id) ?? null,
      version: v ? { id: v.id, n: v.n, data: JSON.parse(v.data), file: v.file, mime: v.mime, model: v.model, cost: v.cost, note: v.note, created_at: v.created_at } : null,
    });
  }

  // Where the project stands: the first step that is not fully confirmed, and what it is waiting for.
  let stage: Stage = { step: null, state: 'done', cost: 0, count: 0 };
  for (const step of STEPS) {
    const mine = out.filter((n) => n.step === step);
    if (mine.length && mine.every((n) => n.status === 'confirmed')) continue;
    const some = (...s: Status[]) => mine.filter((n) => s.includes(n.status));
    const startable = some('ready', 'failed');
    if (some('queued', 'running').length) stage = { step, state: 'working', cost: 0, count: some('queued', 'running').length };
    else if (some('review', 'stale').length) stage = { step, state: 'review', cost: 0, count: some('review', 'stale').length };
    else if (startable.length) stage = { step, state: 'ready', cost: startable.reduce((s, n) => s + (n.price ?? 0), 0), count: startable.length };
    else stage = { step, state: 'waiting', cost: 0, count: 0 };
    break;
  }

  const messages = (await env.db.all<{ id: number; role: string; code: string; detail: string; created_at: string }>('select * from video_messages where project_id = ? order by id', projectId))
    .map((m) => ({ id: m.id, role: m.role, code: m.code, detail: JSON.parse(m.detail), created_at: m.created_at }));
  const balance: Balance = await balanceOf(env.db, user);
  return { project: { id: project.id, title: project.title, idea: project.idea, style: project.style, aspect: project.aspect, seconds: project.seconds }, nodes: out, stage, messages, balance };
}

export async function versionsOf(env: Env, user: string, nodeId: string) {
  const { node } = await nodeOf(env, user, nodeId);
  const rows = await env.db.all<VersionRow>('select * from video_versions where node_id = ? order by n desc', node.id);
  return rows.map((v) => ({ id: v.id, n: v.n, data: JSON.parse(v.data), file: v.file, mime: v.mime, model: v.model, cost: v.cost, note: v.note, created_at: v.created_at, current: v.id === node.version_id }));
}
