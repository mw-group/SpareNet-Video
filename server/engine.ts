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
  /** Rewrites the written look of a character or place after its picture was changed by a request in words. */
  relook?: Relook;
  /** Writes the look of a character or place from a picture the user supplied. */
  see?: See;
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
export type See = (input: { what: 'character' | 'place'; name: string; look: string; picture: { mime: string; bytes: Uint8Array } }) => Promise<string>;
export type Relook = (input: { what: 'character' | 'place'; name: string; look: string; change: string }) => Promise<string>;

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
    if (d.status === 'review' || d.status === 'confirmed') {
      await env.db.run('insert or ignore into video_was (node_id, status) values (?, ?)', d.id, d.status);
      await env.db.run(`update video_nodes set status = 'stale' where id = ?`, d.id);
    }
    await markStale(env, d.id, seen);
  }
}

async function scriptOf(env: Env, project: string): Promise<Script | null> {
  const v = await env.db.get<{ data: string }>(`select v.data from video_nodes n join video_versions v on v.id = n.version_id where n.project_id = ? and n.key = ?`, project, SCRIPT_KEY);
  return v ? (JSON.parse(v.data) as Script) : null;
}

/** The request for a node as it would go out now, and which version of each needed node it uses. */
async function prepare(env: Env, node: NodeRow, project: ProjectRow, note: string): Promise<{ ask: Ask; uses: Record<string, string>; ready: boolean; cost: number; print: string }> {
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
  // A picture of the user's own, when the node has one: the model is shown it and told to follow it.
  const own = ask.capability === 'image' ? await env.db.get<{ file: string; prompt: string; exact: number }>('select file, prompt, exact from video_own where node_id = ?', node.id) : undefined;
  if (own && ask.refs.length >= adapter.limits.refs && adapter.limits.refs > 0) ask.refs.pop();
  if (own && ask.refs.length < adapter.limits.refs) {
    ask.refs.push({ file: own.file, label: 'a picture supplied by the user' });
    const n = ask.refs.length;
    ask.prompt = own.exact && own.prompt
      ? `${own.prompt} Picture ${n} is the picture supplied by the user.${note ? ` Change asked for: ${note}` : ''}`
      : `${ask.prompt} Picture ${n} is supplied by the user as the model for this picture: keep who or what it shows and how it looks, and draw it the way described here.${own.prompt ? ` The user asks: ${own.prompt}` : ''}`;
    uses[OWN] = own.file;
  }
  // What the node is made from, in words. Two requests with the same print and the same reference versions give the same thing.
  const print = JSON.stringify(own ? [ask.prompt, ask.input ?? null, own.file] : [ask.prompt, ask.input ?? null]);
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
  return { ask, uses, ready: needs.every((n) => n.status === 'confirmed'), cost: await priceOf(env, node.kind, ask), print };
}

/** Kinds whose price is set per second of what is made; every other kind is priced per piece. */
export const PER_SECOND = ['shot'];

/** Credits for one request: what the people who run the service set for this kind of node, else the model's own price. */
export async function priceOf(env: Env, kind: string, ask: Ask): Promise<number> {
  const set = await env.db.get<{ value: string }>('select value from video_settings where key = ?', 'price.' + kind);
  const unit = set ? Number(set.value) : NaN;
  if (!Number.isInteger(unit) || unit < 0) return env.adapters[ask.capability].price(ask);
  return PER_SECOND.includes(kind) ? unit * (ask.seconds ?? 1) : unit;
}

const RUNNABLE: Status[] = ['ready', 'review', 'confirmed', 'failed', 'stale'];
/** Under this name a version keeps, next to the versions it used, the print of the request it was made from. */
const PRINT = '_ask';
/** Under this name a version keeps the user's own picture it was made from. */
const OWN = '_own';
/** The print of a version that is the user's own picture as it came: no change of words makes it out of date. */
const AS_IT_IS = '*';

/** Make a node, or make it again. `note` is what the user wants different this time. */
export async function runNode(env: Env, user: string, nodeId: string, note = '', quiet = false): Promise<{ cost: number }> {
  const { node, project } = await nodeOf(env, user, nodeId);
  if (!RUNNABLE.includes(node.status)) throw new Problem(node.status === 'waiting' ? 'not_ready' : 'busy', 409);
  const { ask, uses, ready, cost, print } = await prepare(env, node, project, note.slice(0, 500));
  uses[PRINT] = print;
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
    await env.db.run('delete from video_auto where node_id = ?', n.id);
    await env.db.run('delete from video_was where node_id = ?', n.id);
    await env.db.run('delete from video_own where node_id = ?', n.id);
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
  await env.db.run('delete from video_was where node_id = ?', node.id);
  if (node.kind === 'script') {
    const script = await scriptOf(env, node.project_id);
    if (script) await reconcile(env, node.project_id, script);
    await restore(env, node.project_id);
  }
  if (node.kind === 'character_design' || node.kind === 'scene_main') await absorb(env, node);
}

/**
 * After a new script is confirmed: whatever went out of date but would be made from exactly the same words
 * and the same reference pictures as before is put back to what it was. A script that only adds a shot
 * leaves the characters, the places and the other shots alone.
 */
async function restore(env: Env, projectId: string) {
  const project = await env.db.get<ProjectRow>('select * from video_projects where id = ?', projectId);
  if (!project) return;
  // In the order things are made, so that a node is looked at after everything it needs.
  for (const row of await nodesOf(env, projectId)) {
    if (row.status !== 'stale' || !row.version_id) continue;
    const was = await env.db.get<{ status: Status }>('select status from video_was where node_id = ?', row.id);
    const v = await env.db.get<VersionRow>('select * from video_versions where id = ?', row.version_id);
    if (!was || !v) continue;
    const uses = JSON.parse(v.uses) as Record<string, string>;
    const made = uses[PRINT] ?? (await oldPrint(env, v));
    if (!made) continue;
    const needs = await needsOf(env, row.id);
    if (!needs.every((n) => n.status === 'confirmed' && (n.kind === 'script' || uses[n.id] === n.version_id))) continue;
    if (made !== AS_IT_IS) {
      let print: string;
      try { print = (await prepare(env, row, project, written(v) ? '' : v.note)).print; } catch { continue; }
      if (print !== made) continue;
    }
    await env.db.run('update video_nodes set status = ? where id = ?', was.status, row.id);
    await env.db.run('delete from video_was where node_id = ?', row.id);
  }
}

/** For a version from before prints were kept: the print of the request of the job that made it, when that can still be told. */
async function oldPrint(env: Env, v: VersionRow): Promise<string | null> {
  // A version made with a change carries more in its request than the print holds, so it is left alone.
  if (v.note) return null;
  const job = await env.db.get<{ request: string }>(`select request from video_jobs where node_id = ? and status = 'done' and done_at >= ? order by done_at limit 1`, v.node_id, v.created_at);
  if (!job) return null;
  const ask = JSON.parse(job.request) as Ask;
  return JSON.stringify([ask.prompt, ask.input ?? null]);
}

/** True when the change a version was made with has been written into the script since. */
function written(v: VersionRow): boolean {
  try { return !!(JSON.parse(v.data) as { written?: boolean } | null)?.written; } catch { return false; }
}

/**
 * A character or place whose picture was changed by a request in words ("a red scarf") is confirmed: the
 * script's description of it is brought in step, so that the words and the picture say the same. Nothing
 * goes out of date by this: later pictures follow the settled picture, not the words.
 */
async function absorb(env: Env, node: NodeRow) {
  if (!node.version_id) return;
  const v = await env.db.get<VersionRow>('select * from video_versions where id = ?', node.version_id);
  if (!v || written(v)) return;
  // Two ways the picture can have left the words behind: it was changed by a request in words, or it comes from a picture of the user's own.
  const mine = !!(JSON.parse(v.uses) as Record<string, string>)[OWN] || (JSON.parse(v.uses) as Record<string, string>)[PRINT] === AS_IT_IS;
  const seen = mine && env.see && v.file ? await env.files.get(v.file) : null;
  // A picture the text model cannot read (the stand-in draws SVG) is left alone.
  const look0 = seen && /^image\/(png|jpeg|webp)$/.test(seen.mime) ? seen : null;
  if (!look0 && !(v.note && env.relook)) return;
  const holder = await env.db.get<{ id: string; data: string }>('select v.id, v.data from video_nodes n join video_versions v on v.id = n.version_id where n.project_id = ? and n.key = ?', node.project_id, SCRIPT_KEY);
  const project = await env.db.get<ProjectRow>('select * from video_projects where id = ?', node.project_id);
  if (!holder || !project) return;
  const script = JSON.parse(holder.data) as Script;
  const [, which] = node.key.split(':');
  const entry = (node.kind === 'character_design' ? script.characters : script.scenes).find((x) => x.id === which);
  if (!entry) return;
  try {
    const what = node.kind === 'character_design' ? 'character' as const : 'place' as const;
    const look = (look0 ? await env.see!({ what, name: entry.name, look: entry.look, picture: look0 }) : await env.relook!({ what, name: entry.name, look: entry.look, change: v.note })).trim();
    if (look.length < 3 || look.length > 3000) throw new Error('no usable description came back');
    entry.look = look;
    await env.db.run('update video_versions set data = ? where id = ?', JSON.stringify(script), holder.id);
    // From here on this version counts as made from the new words alone.
    const uses = JSON.parse(v.uses) as Record<string, string>;
    let data: Record<string, unknown> = {};
    try { const d = JSON.parse(v.data); if (d && typeof d === 'object') data = d; } catch { /* keep the empty one */ }
    await env.db.run('update video_versions set data = ? where id = ?', JSON.stringify({ ...data, written: true }), v.id);
    if (uses[PRINT] !== AS_IT_IS) uses[PRINT] = (await prepare(env, node, project, '')).print;
    await env.db.run('update video_versions set uses = ? where id = ?', JSON.stringify(uses), v.id);
    await say(env, node.project_id, 'system', 'look_updated', { kind: node.kind, title: node.title });
  } catch (e) {
    await say(env, node.project_id, 'system', 'look_failed', { kind: node.kind, title: node.title, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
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
  await env.db.run('delete from video_was where node_id = ?', node.id);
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
  await env.db.run('delete from video_was where node_id = ?', node.id);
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
  // Part of "bring everything up to date": the user asked for the whole chain, so it is not held for a look.
  if (fresh && (await env.db.run('delete from video_auto where node_id = ?', node.id))) {
    await confirm(env, { ...node, status: 'review' });
    const left = await autoLeft(env, node.project_id);
    if (!left) await say(env, node.project_id, 'system', 'refresh_done');
  }
}

const autoLeft = async (env: Env, project: string) =>
  (await env.db.get<{ n: number }>('select count(*) n from video_auto a join video_nodes n on n.id = a.node_id where n.project_id = ?', project))?.n ?? 0;

async function stopRefresh(env: Env, project: string, reason: string) {
  if (!(await env.db.run('delete from video_auto where node_id in (select id from video_nodes where project_id = ?)', project))) return;
  await say(env, project, 'system', 'refresh_stopped', { reason });
}

/**
 * Bring everything that is out of date up to date in one go. Nothing is skipped ahead: a node is made
 * again only once what it needs is confirmed, so a changed picture the user has not confirmed yet holds
 * back whatever is built on it.
 */
export async function refresh(env: Env, user: string, projectId: string, stop = false): Promise<{ count: number; cost: number }> {
  const project = await projectOf(env, user, projectId);
  if (stop) { await stopRefresh(env, projectId, 'user'); return { count: 0, cost: 0 }; }
  const stale = (await nodesOf(env, projectId)).filter((n) => n.status === 'stale' && n.version_id);
  if (!stale.length) throw new Problem('nothing_stale', 409);
  let cost = 0;
  for (const n of stale) {
    try { cost += (await prepare(env, n, project, '')).cost; } catch { /* priced when it starts */ }
    await env.db.run('insert or ignore into video_auto (node_id) values (?)', n.id);
  }
  await say(env, projectId, 'user', 'refresh_started', { count: stale.length, cost });
  await advance(env);
  return { count: stale.length, cost };
}

/** Starts every node of a running "bring up to date" that can start now. Returns how many were started. */
async function advance(env: Env): Promise<number> {
  const rows = await env.db.all<NodeRow & { owner: string }>(
    `select n.*, p.user_id owner from video_auto a join video_nodes n on n.id = a.node_id join video_projects p on p.id = n.project_id order by n.sort, n.key`);
  const stopped = new Set<string>();
  let started = 0;
  for (const n of rows) {
    if (stopped.has(n.project_id)) continue;
    // Kept as it is, or made again by hand in the meantime: nothing left to do for it.
    if (n.status === 'confirmed' || n.status === 'review') { await env.db.run('delete from video_auto where node_id = ?', n.id); continue; }
    if (n.status !== 'stale') continue;
    if (!(await needsOf(env, n.id)).every((d) => d.status === 'confirmed')) continue;
    try {
      await runNode(env, n.owner, n.id, '', true);
      started += 1;
    } catch (e) {
      if (!(e instanceof Problem)) throw e;
      if (e.code === 'no_credit') { stopped.add(n.project_id); await stopRefresh(env, n.project_id, 'no_credit'); }
    }
  }
  return started;
}

async function fail(env: Env, job: JobRow, node: NodeRow, error: string) {
  await release(env.db, job.user_id, job.held, job.id, at(env));
  await env.db.run(`update video_jobs set status = 'failed', error = ?, done_at = ? where id = ?`, error, at(env), job.id);
  // An earlier version, when there is one, stays in place and can still be confirmed.
  await env.db.run('update video_nodes set status = ?, error = ? where id = ?', node.version_id ? 'review' : 'failed', error, node.id);
  await say(env, node.project_id, 'system', 'node_failed', { node: node.key, kind: node.kind, title: node.title, error });
  await stopRefresh(env, node.project_id, 'failed');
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
  return open + (await advance(env));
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
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 200);
    // The text goes along so that the page can offer to send the same sentence again.
    await say(env, projectId, 'system', 'chat_failed', { text: said, error, reason: error === 'spend_limit' ? 'limit' : /JSON|usable answer/i.test(error) ? 'answer' : 'service' });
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

const PICTURES: Record<string, (b: Uint8Array) => boolean> = {
  'image/png': (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/webp': (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
};
export const OWN_LIMIT = 10 * 1024 * 1024;

/**
 * A picture of the user's own for a node that holds a picture. Without words it becomes the node's next
 * version as it is and costs nothing. With words it is kept as the node's model and a new version is
 * made from it and the words, at the price of one picture; later versions start from it as well.
 * `remove` takes the user's picture away from the node again (versions already made stay).
 */
export async function ownPicture(env: Env, user: string, nodeId: string, input: { mime?: unknown; data?: unknown; prompt?: unknown; exact?: unknown; remove?: unknown }): Promise<{ cost: number }> {
  const { node, project } = await nodeOf(env, user, nodeId);
  if (CAPABILITY[node.kind] !== 'image') throw new Problem('not_picture');
  if (!RUNNABLE.includes(node.status)) throw new Problem(node.status === 'waiting' ? 'not_ready' : 'busy', 409);
  if (input.remove === true) { await env.db.run('delete from video_own where node_id = ?', node.id); return { cost: 0 }; }
  const mime = String(input.mime ?? '');
  const data = typeof input.data === 'string' ? input.data : '';
  if (!PICTURES[mime] || !data) throw new Problem('bad_picture');
  if (data.length > (OWN_LIMIT * 4) / 3 + 4) throw new Problem('picture_too_big', 413);
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)); } catch { throw new Problem('bad_picture'); }
  // The file must be what it says it is: nothing but a real picture is stored and served.
  if (bytes.length < 16 || !PICTURES[mime](bytes)) throw new Problem('bad_picture');
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim().slice(0, 1000) : '';
  const file: MadeFile = { mime, encoding: 'base64', body: data };

  if (!prompt) {
    await env.db.run('delete from video_own where node_id = ?', node.id);
    await addVersion(env, node, { data: { own: true }, file }, { [PRINT]: AS_IT_IS }, 'own', 0, '');
    await env.db.run(`update video_nodes set status = 'review', error = null where id = ?`, node.id);
    await markStale(env, node.id);
    await settle(env, project.id);
    await say(env, project.id, 'user', 'own_used', { kind: node.kind, title: node.title });
    return { cost: 0 };
  }
  const kept = await env.files.put(file);
  const before = await env.db.get<{ file: string; prompt: string; exact: number }>('select file, prompt, exact from video_own where node_id = ?', node.id);
  await env.db.run('insert into video_own (node_id, file, prompt, exact) values (?, ?, ?, ?) on conflict(node_id) do update set file = excluded.file, prompt = excluded.prompt, exact = excluded.exact', node.id, kept, prompt, input.exact === true ? 1 : 0);
  try {
    const out = await runNode(env, user, node.id, '', true);
    await say(env, project.id, 'user', 'own_made', { kind: node.kind, title: node.title, prompt });
    return out;
  } catch (e) {
    // Nothing was started (too few credits, say): the node goes back to what it was made from before.
    if (before) await env.db.run('update video_own set file = ?, prompt = ?, exact = ? where node_id = ?', before.file, before.prompt, before.exact, node.id);
    else await env.db.run('delete from video_own where node_id = ?', node.id);
    throw e;
  }
}

/** Takes a job that is still waiting for its turn out of the queue. One that is with a model already cannot be called back. */
export async function cancelJob(env: Env, jobId: string): Promise<void> {
  const job = await env.db.get<JobRow>('select * from video_jobs where id = ?', jobId);
  if (!job) throw new Problem('not_found', 404);
  if (job.status !== 'queued') throw new Problem('not_queued', 409);
  const node = await env.db.get<NodeRow>('select * from video_nodes where id = ?', job.node_id);
  await release(env.db, job.user_id, job.held, job.id, at(env));
  await env.db.run(`update video_jobs set status = 'failed', error = 'cancelled', done_at = ? where id = ?`, at(env), job.id);
  if (!node) return;
  await env.db.run('update video_nodes set status = ?, error = null where id = ?', node.version_id ? 'review' : 'ready', node.id);
  await say(env, node.project_id, 'system', 'job_cancelled', { kind: node.kind, title: node.title });
  await stopRefresh(env, node.project_id, 'cancelled');
  await settle(env, node.project_id);
}

/** A project as its owner sees it, for the people who run the service. */
export async function viewAny(env: Env, projectId: string) {
  const p = await env.db.get<{ user_id: string }>('select user_id from video_projects where id = ?', projectId);
  if (!p) throw new Problem('not_found', 404);
  return view(env, p.user_id, projectId);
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

/** Kinds whose current picture can stand for the whole project on its card, best first. */
const COVER = ['board', 'scene_main', 'character_design'];

export async function listProjects(env: Env, user: string) {
  const rows = await env.db.all<{ id: string; created_at: string }>(`select p.id, p.title, p.aspect, p.seconds, p.created_at,
      (select count(*) from video_nodes n where n.project_id = p.id) nodes,
      (select count(*) from video_nodes n where n.project_id = p.id and n.status = 'confirmed') confirmed,
      (select max(v.created_at) from video_versions v join video_nodes n on n.id = v.node_id where n.project_id = p.id) made_at
    from video_projects p where p.user_id = ? order by p.created_at desc`, user);
  const out = [];
  for (const r of rows as (typeof rows[number] & { made_at: string | null })[]) {
    const current = await env.db.all<{ kind: string; step: Step; status: Status; file: string | null; mime: string | null }>(
      `select n.kind, n.step, n.status, v.file, v.mime from video_nodes n left join video_versions v on v.id = n.version_id where n.project_id = ? order by n.sort, n.key`, r.id);
    const picture = COVER.map((k) => current.find((n) => n.kind === k && n.file && n.mime?.startsWith('image/'))).find(Boolean);
    // The finished film when there is one, else the first clip: what the card plays under the pointer.
    const film = ['final', 'shot'].map((k) => current.find((n) => n.kind === k && n.file && n.mime?.startsWith('video/'))).find(Boolean);
    const { made_at, ...line } = r;
    out.push({
      ...line,
      changed_at: made_at && made_at > r.created_at ? made_at : r.created_at,
      // The first step that still has something open; null once everything is confirmed.
      step: STEPS.find((s) => current.some((n) => n.step === s && n.status !== 'confirmed')) ?? null,
      cover: picture?.file ?? null,
      film: film?.file ?? null,
    });
  }
  return out;
}

/** Roughly how many shots a film of this length gets, and how many characters and places are assumed, for the estimate. */
const TYPICAL = { shotSeconds: 6, characters: 2, scenes: 2 };

/** About what a whole film of this length costs in credits, before there is a script to count from. */
export async function estimate(env: Env, seconds: number): Promise<number> {
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 180) throw new Problem('bad_seconds');
  const shots = Math.max(1, Math.round(seconds / TYPICAL.shotSeconds));
  const one = (kind: string, secs?: number) => priceOf(env, kind, { capability: CAPABILITY[kind], task: kind, prompt: '', refs: [], seconds: secs });
  let sum = await one('script') + await one('music', seconds) + await one('final');
  sum += TYPICAL.characters * (await one('character_design') + await one('character_turn') + await one('character_faces'));
  sum += TYPICAL.scenes * (await one('scene_main') + await one('scene_views'));
  sum += shots * (await one('board') + await one('shot', Math.ceil(seconds / shots)));
  return sum;
}

export async function view(env: Env, user: string, projectId: string) {
  const project = await projectOf(env, user, projectId);
  const nodes = await nodesOf(env, projectId);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const deps = await env.db.all<{ node_id: string; on_id: string }>('select d.node_id, d.on_id from video_deps d join video_nodes n on n.id = d.node_id where n.project_id = ?', projectId);
  const placed = new Map((await env.db.all<{ node_id: string; x: number; y: number }>('select l.node_id, l.x, l.y from video_layout l join video_nodes n on n.id = l.node_id where n.project_id = ?', projectId)).map((l) => [l.node_id, { x: l.x, y: l.y }]));
  const owns = new Map((await env.db.all<{ node_id: string; file: string; prompt: string; exact: number }>('select o.* from video_own o join video_nodes n on n.id = o.node_id where n.project_id = ?', projectId)).map((o) => [o.node_id, { file: o.file, prompt: o.prompt, exact: !!o.exact }]));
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
      own: owns.get(n.id) ?? null,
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
  const stale = out.filter((n) => n.status === 'stale' && n.version);
  const refresh = { count: stale.length, cost: stale.reduce((s, n) => s + (n.price ?? 0), 0), running: await autoLeft(env, projectId) };
  return { refresh, project: { id: project.id, title: project.title, idea: project.idea, style: project.style, aspect: project.aspect, seconds: project.seconds }, nodes: out, stage, messages, balance };
}

export async function versionsOf(env: Env, user: string, nodeId: string) {
  const { node } = await nodeOf(env, user, nodeId);
  const rows = await env.db.all<VersionRow>('select * from video_versions where node_id = ? order by n desc', node.id);
  return rows.map((v) => ({ id: v.id, n: v.n, data: JSON.parse(v.data), file: v.file, mime: v.mime, model: v.model, cost: v.cost, note: v.note, created_at: v.created_at, current: v.id === node.version_id }));
}
