// A project is a graph of nodes. A node can be made once everything it needs is confirmed; making it
// again adds a version and marks what was built on the old one as out of date. Nothing here decides the
// content of a node: that comes from a model through an adapter.
// This file has no Node imports.

import type { Adapters, Ask, Capability, Made, MadeFile, Ref } from './adapters.ts';
import type { Db } from './db.ts';
import { adjust, balanceOf, charge, hold, release, type Balance } from './ledger.ts';
import { CAPABILITY, SCRIPT_KEY, STEPS, buildAsk, checkScript, expand, type Project, type Script, type Step, type Upstream } from './steps.ts';
import { craftOk, review } from './craft.ts';
import { Unreachable } from './background.ts';
import { CHECKABLE, isSuspended, recordBlock, type Guard, type Picture, type Verdict } from './guard.ts';

/** The error a job carries when the content check stopped what a model made. The pages show their own words for it. */
export const BLOCKED = 'blocked';

export interface Files {
  put(file: MadeFile): Promise<string>;
  /** The stored file behind an address put() returned. Models that take reference pictures read them through this. */
  get(file: string): Promise<{ mime: string; bytes: Uint8Array } | null>;
  /** Takes a stored file away for good. A name this store did not give out is left alone. */
  remove?(file: string): Promise<void>;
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
  /** Proposes other ways to film one shot. Without it the pages do not offer them. */
  retake?: Retake;
  /** The content check. Without it nothing is checked (tests, or a machine with no model connected at all). */
  guard?: Guard;
  now?: () => Date;
  /** Kinds of work no model is connected for. What needs them is left out of a film instead of being faked. */
  absent?: Capability[];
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
/** Another way to film a shot: the director's choices, further camera words, and the reason in plain words. */
export interface Take { size: string; angle: string; move: string; camera: string; why: string }
export type Retake = (input: { project: Project & { title: string }; script: Script; shot: string }) => Promise<Take[]>;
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
/** A project with the quality it is made in: 'hd' when it has a row in video_quality, else nothing. */
const PROJECT_ROW = 'select p.*, (select q.quality from video_quality q where q.project_id = p.id) as quality, (select 1 from video_no_subtitles s where s.project_id = p.id) as plain from video_projects p where p.id = ?';
/** How many times the standard price a second of video in the larger picture costs, unless the admin pages say otherwise. */
export const HD_TIMES = 2;
const at = (env: Env) => (env.now?.() ?? new Date()).toISOString();
const id = () => crypto.randomUUID();

async function say(env: Env, project: string, role: 'system' | 'user', code: string, detail: unknown = {}) {
  await env.db.run('insert into video_messages (project_id, role, code, detail, created_at) values (?, ?, ?, ?, ?)', project, role, code, JSON.stringify(detail), at(env));
}

async function projectOf(env: Env, user: string, project: string): Promise<ProjectRow> {
  const p = await env.db.get<ProjectRow>(PROJECT_ROW, project);
  if (!p || p.user_id !== user) throw new Problem('not_found', 404);
  return p;
}

async function nodeOf(env: Env, user: string, node: string): Promise<{ node: NodeRow; project: ProjectRow }> {
  const n = await env.db.get<NodeRow>('select * from video_nodes where id = ?', node);
  if (!n) throw new Problem('not_found', 404);
  return { node: n, project: await projectOf(env, user, n.project_id) };
}

const nodesOf = (env: Env, project: string) => env.db.all<NodeRow>('select * from video_nodes where project_id = ? order by sort, key', project);
// In the order the links were made: for a node of the user's own that is the order of its reference pictures.
const needsOf = (env: Env, node: string) => env.db.all<NodeRow>('select n.* from video_deps d join video_nodes n on n.id = d.on_id where d.node_id = ? order by d.rowid', node);
const usersOf = (env: Env, node: string) => env.db.all<NodeRow>('select n.* from video_deps d join video_nodes n on n.id = d.node_id where d.on_id = ?', node);

/** The words of a user pass the content check, or the request ends here. Nothing is checked without a guard. */
export async function checkText(env: Env, user: string, project: string | null, text: string): Promise<void> {
  if (!env.guard || text.trim().length < 2) return;
  let verdict: Verdict;
  // A check that cannot be made is not a pass: the request is turned down and can be sent again.
  try { verdict = await env.guard.text(text); } catch (e) { console.error(e); throw new Problem('check_down', 503); }
  if (verdict.ok) return;
  await recordBlock(env.db, { user, project, gate: 'text', verdict, excerpt: text, at: at(env) });
  throw new Problem('blocked', 422);
}

/** The same for a picture the user brings. */
export async function checkUpload(env: Env, user: string, project: string | null, picture: Picture): Promise<void> {
  if (!env.guard) return;
  let verdict: Verdict;
  try { verdict = await env.guard.pictures([picture], 'upload'); } catch (e) { console.error(e); throw new Problem('check_down', 503); }
  if (verdict.ok) return;
  await recordBlock(env.db, { user, project, gate: 'upload', verdict, excerpt: '', at: at(env) });
  throw new Problem('blocked', 422);
}

const bytesOf = (f: MadeFile): Uint8Array => f.encoding === 'base64' ? Uint8Array.from(atob(f.body), (c) => c.charCodeAt(0)) : new TextEncoder().encode(f.body);

/** `more` is added under the idea as it is: lines the service itself writes for the script model, not counted against the idea's length. */
export async function createProject(env: Env, user: string, input: { idea?: unknown; style?: unknown; aspect?: unknown; seconds?: unknown; quality?: unknown }, more = ''): Promise<string> {
  const idea = typeof input.idea === 'string' ? input.idea.trim() : '';
  const style = typeof input.style === 'string' ? input.style.trim().slice(0, 200) : '';
  const aspect = typeof input.aspect === 'string' && ASPECTS.includes(input.aspect) ? input.aspect : '16:9';
  const seconds = Number(input.seconds ?? 30);
  if (idea.length < 2 || idea.length > 2000) throw new Problem('bad_idea');
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 180) throw new Problem('bad_seconds');
  const project = id();
  await env.db.run('insert into video_projects (id, user_id, title, idea, style, aspect, seconds, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)', project, user, idea.slice(0, 40), more ? `${idea}${idea.includes('\n\n') ? '\n' : '\n\n'}${more}` : idea, style || 'animation', aspect, seconds, at(env));
  // The larger picture only where the video model in use can make it.
  if (input.quality === 'hd' && env.adapters.video.hd) await env.db.run(`insert into video_quality (project_id, quality) values (?, 'hd')`, project);
  await env.db.run(`insert into video_nodes (id, project_id, step, kind, key, title, status, sort) values (?, ?, 'script', 'script', ?, '', 'ready', 0)`, id(), project, SCRIPT_KEY);
  await say(env, project, 'system', 'created');
  if ((input as { auto?: unknown }).auto === true) await autopilot(env, user, project);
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
  if (!CAPABILITY[node.kind]) throw new Problem('not_makeable');
  const adapter = env.adapters[CAPABILITY[node.kind]];
  const free = isFree(node) ? await env.db.get<FreeRow>('select prompt, seconds from video_free where node_id = ?', node.id) : undefined;
  const ask = free
    ? freeAsk(node, project, free, needs, up, adapter.limits, note)
    : buildAsk(node.key, node.kind, project, node.kind === 'script' ? null : await scriptOf(env, project.id), up, adapter.limits, note);
  if (node.kind === 'final') await addExtras(env, node, ask, up);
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
const PRICE_AS: Record<string, string> = { free_image: 'board', free_video: 'shot' };

/** What one request costs the user: what the people who run the service set for this kind of node, else the model's own price. */
export async function priceOf(env: Env, kind: string, ask: Ask): Promise<number> {
  // A picture or clip of the user's own costs what a storyboard picture or a shot costs.
  const as = PRICE_AS[kind] ?? kind;
  const set = await env.db.get<{ value: string }>('select value from video_settings where key = ?', 'price.' + as);
  const unit = set ? Number(set.value) : NaN;
  const plain = !Number.isInteger(unit) || unit < 0 ? env.adapters[ask.capability].price(ask) : PER_SECOND.includes(as) ? unit * (ask.seconds ?? 1) : unit;
  // The larger picture keeps the video server busy longer, so a second of it costs a multiple of the standard second.
  return ask.capability === 'video' && ask.quality === 'hd' ? Math.round(plain * (await hdTimes(env))) : plain;
}

export async function hdTimes(env: Pick<Env, 'db'>): Promise<number> {
  const set = await env.db.get<{ value: string }>('select value from video_settings where key = ?', 'price.hd_times');
  const n = set ? Number(set.value) : NaN;
  return Number.isFinite(n) && n >= 1 && n <= 20 ? n : HD_TIMES;
}

const RUNNABLE: Status[] = ['ready', 'review', 'confirmed', 'failed', 'stale'];
/** Under this name a version keeps, next to the versions it used, the print of the request it was made from. */
const PRINT = '_ask';
/** Under this name a version keeps the user's own picture it was made from. */
const OWN = '_own';
/** The print of a version that is the user's own picture as it came: no change of words makes it out of date. */
const AS_IT_IS = '*';

/** Whether the people who run the service are about to put out a new version: no new work is started then. */
export async function draining(db: Db): Promise<boolean> {
  return (await db.get<{ value: string }>('select value from video_settings where key = ?', 'site.drain'))?.value === '1';
}

/** Jobs that are waiting or with a model right now. A new version can go out when this is 0. */
export async function openJobs(db: Db): Promise<number> {
  return (await db.get<{ n: number }>(`select count(*) n from video_jobs where status in ('queued', 'running')`))?.n ?? 0;
}

/** Make a node, or make it again. `note` is what the user wants different this time. */
export async function runNode(env: Env, user: string, nodeId: string, note = '', quiet = false): Promise<{ cost: number }> {
  const { node, project } = await nodeOf(env, user, nodeId);
  // Before a new version of the service goes out nothing new is taken on: what is running finishes, the rest waits for the new version.
  if (await draining(env.db)) throw new Problem('draining', 503);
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
  const specs = expand(script, !env.absent?.includes('sound'));
  const have = new Map((await nodesOf(env, project)).map((n) => [n.key, n]));
  const wanted = new Set([SCRIPT_KEY, ...specs.map((s) => s.key)]);
  for (const [key, n] of have) {
    // What the user put on the canvas by hand is not the script's to take away.
    if (wanted.has(key) || isFree(n)) continue;
    await drop(env, n);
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
  await linkExtras(env, project);
}

/** Takes a node away with everything kept about it. Credits set aside for work still open go back. */
/**
 * A person deletes their account here. Everything they made goes, with its files: films, pictures, words,
 * the profile. A film the people who run the service show on the public pages stays, as the terms say.
 * The books stay too (what was paid and spent is a record the law asks for), under an address that names nobody,
 * and what was left of the balance is taken out: it is not paid back.
 */
export async function leave(env: Env, user: string): Promise<void> {
  const open = await env.db.get(`select 1 x from video_jobs where user_id = ? and status in ('queued', 'running')`, user);
  if (open) throw new Problem('busy', 409);
  const shown = new Set((await env.db.all<{ id: string }>(`select p.id from video_projects p join video_works w on w.project_id = p.id where p.user_id = ? and w.state = 'shown'`, user)).map((r) => r.id));
  const projects = (await env.db.all<{ id: string }>('select id from video_projects where user_id = ?', user)).map((r) => r.id).filter((p) => !shown.has(p));
  // A file is only taken away when nothing that stays points to it.
  const kept = new Set<string>();
  for (const p of shown) {
    for (const r of await env.db.all<{ file: string | null }>('select v.file from video_versions v join video_nodes n on n.id = v.node_id where n.project_id = ?', p)) if (r.file) kept.add(r.file);
    for (const r of await env.db.all<{ file: string }>('select o.file from video_own o join video_nodes n on n.id = o.node_id where n.project_id = ?', p)) kept.add(r.file);
  }
  const files = new Set<string>();
  for (const p of projects) {
    for (const r of await env.db.all<{ file: string | null }>('select v.file from video_versions v join video_nodes n on n.id = v.node_id where n.project_id = ?', p)) if (r.file) files.add(r.file);
    for (const r of await env.db.all<{ file: string }>('select o.file from video_own o join video_nodes n on n.id = o.node_id where n.project_id = ?', p)) files.add(r.file);
    await dropProject(env, p);
  }
  const avatar = (await env.db.get<{ avatar: string | null }>('select avatar from video_profiles where user_id = ?', user))?.avatar;
  if (avatar?.startsWith('/api/files/')) files.add(avatar);
  for (const f of files) if (!kept.has(f)) await env.files.remove?.(f);
  await env.db.run('delete from video_profiles where user_id = ?', user);
  await env.db.run('delete from video_sessions where user_id = ?', user);
  await env.db.run('delete from video_agreed where user_id = ?', user);
  // Why an account was stopped stays on record; the words that were stopped do not.
  await env.db.run(`update video_blocks set excerpt = '', project_id = null where user_id = ?`, user);
  const left = (await balanceOf(env.db, user)).free;
  if (left > 0) await adjust(env.db, user, -left, 'account deleted', at(env));
  await env.db.run(`update video_users set email = ?, name = '' where id = ?`, 'left:' + user, user);
  await env.db.run('insert into video_left (user_id, at) values (?, ?) on conflict(user_id) do update set at = excluded.at', user, at(env));
}

/** Whether the film of a project carries its lines and captions as subtitles. It counts from the next time the film is made. */
export async function subtitles(env: Env, user: string, projectId: string, on: boolean): Promise<{ subtitles: boolean }> {
  await projectOf(env, user, projectId);
  if (on) await env.db.run('delete from video_no_subtitles where project_id = ?', projectId);
  else await env.db.run('insert into video_no_subtitles (project_id) values (?) on conflict(project_id) do nothing', projectId);
  return { subtitles: on };
}

/** Takes a whole project away. Only for a copy that could not be finished. */
async function dropProject(env: Env, project: string) {
  for (const n of await nodesOf(env, project)) await drop(env, n);
  for (const table of ['video_messages', 'video_pilot', 'video_works', 'video_quality', 'video_no_subtitles']) await env.db.run(`delete from ${table} where project_id = ?`, project);
  await env.db.run('delete from video_projects where id = ?', project);
}

async function drop(env: Env, n: NodeRow) {
  for (const j of await env.db.all<JobRow>(`select * from video_jobs where node_id = ? and status in ('queued', 'running')`, n.id)) await release(env.db, j.user_id, j.held, j.id, at(env));
  await env.db.run('delete from video_deps where node_id = ? or on_id = ?', n.id, n.id);
  for (const table of ['video_jobs', 'video_versions', 'video_layout', 'video_auto', 'video_was', 'video_own', 'video_free', 'video_extra']) await env.db.run(`delete from ${table} where node_id = ?`, n.id);
  await env.db.run('delete from video_nodes where id = ?', n.id);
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
  const project = await env.db.get<ProjectRow>(PROJECT_ROW, projectId);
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
  const project = await env.db.get<ProjectRow>(PROJECT_ROW, node.project_id);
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
export async function writeScript(env: Env, user: string, nodeId: string, data: unknown, settled = false) {
  const { node } = await nodeOf(env, user, nodeId);
  if (node.kind !== 'script') throw new Problem('not_script');
  if (node.status === 'queued' || node.status === 'running') throw new Problem('busy', 409);
  const bad = checkScript(data);
  if (bad) throw new Problem('bad_script');
  await addVersion(env, node, { data }, {}, 'user', 0, '');
  await env.db.run(`update video_nodes set status = 'review', error = null where id = ?`, node.id);
  await markStale(env, node.id);
  // Written by hand in the editor: the user has seen every word of it, so it counts as agreed to at once,
  // and what the changes do not touch stays as it was.
  if (settled) { await confirm(env, { ...node, status: 'review' }); await say(env, node.project_id, 'user', 'script_written'); }
  await settle(env, node.project_id);
}

/** `kept` is a file that is stored already (a picture handed over from another node): it is used as it is, not stored twice. */
async function addVersion(env: Env, node: NodeRow, made: Made, uses: Record<string, string>, model: string, cost: number, note: string, kept?: { file: string; mime: string | null }): Promise<string> {
  const file = kept ? kept.file : made.file ? await env.files.put(made.file) : null;
  const last = await env.db.get<{ n: number | null }>('select max(n) n from video_versions where node_id = ?', node.id);
  const version = id();
  await env.db.run('insert into video_versions (id, node_id, n, data, file, mime, uses, model, cost, note, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    version, node.id, (last?.n ?? 0) + 1, JSON.stringify(made.data ?? {}), file, kept ? kept.mime : made.file?.mime ?? null, JSON.stringify(uses), model, cost, note, at(env));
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
  // A job that failed after all its tries is paid for like one that worked: the rule of the service.
  await charge(env.db, job.user_id, job.held, job.id, at(env));
  await env.db.run(`update video_jobs set status = 'failed', error = ?, done_at = ? where id = ?`, error, at(env), job.id);
  // An earlier version, when there is one, stays in place and can still be confirmed.
  await env.db.run('update video_nodes set status = ?, error = ? where id = ?', node.version_id ? 'review' : 'failed', error, node.id);
  await say(env, node.project_id, 'system', 'node_failed', { node: node.key, kind: node.kind, title: node.title, error });
  await stopRefresh(env, node.project_id, 'failed');
  await stopPilot(env, node.project_id, 'failed');
}

/** How long a server that could not be reached is left alone before it is tried again. */
const DOWN_PAUSE_MS = 30_000;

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
  const down = new Map((await env.db.all<{ key: string; value: string }>(`select key, value from video_settings where key like 'down.%'`)).map((r) => [r.key.slice(5), r.value]));

  for (const job of jobs) {
    const node = await env.db.get<NodeRow>('select * from video_nodes where id = ?', job.node_id);
    if (!node) continue;
    const ask = JSON.parse(job.request) as Ask;
    const adapter = env.adapters[ask.capability];

    if (job.status === 'queued') {
      // An account that was stopped starts nothing more: what waited is given back, not charged.
      if (env.guard && (await isSuspended(env.db, job.user_id))) { await cancelJob(env, job.id); continue; }
      open += 1;
      if ((running.get(job.user_id) ?? 0) >= perUser) continue;
      // A server that could not be reached a moment ago is left alone for a while; its jobs wait.
      const since = down.get(ask.capability);
      if (since && Date.parse(at(env)) - Date.parse(since) < DOWN_PAUSE_MS) continue;
      let ticket: string;
      try {
        ticket = await adapter.submit(ask);
        if (since) { down.delete(ask.capability); await env.db.run('delete from video_settings where key = ?', 'down.' + ask.capability); }
      } catch (e) {
        if (e instanceof Unreachable) {
          // Nobody's fault and nothing made: the job stays in the queue, costs no try, and goes out once the server is back.
          down.set(ask.capability, at(env));
          await env.db.run('insert into video_settings (key, value) values (?, ?) on conflict(key) do update set value = excluded.value', 'down.' + ask.capability, at(env));
          continue;
        }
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
    // What a model made is looked at before anyone sees it: a picture as it is, a clip by a few of its frames.
    if (progress.state === 'done' && env.guard && (ask.capability === 'image' || ask.capability === 'video')) {
      const shown = ask.capability === 'image' ? (progress.made.file ? [progress.made.file] : []) : progress.made.peek ?? [];
      const pictures = shown.filter((f) => CHECKABLE.test(f.mime)).map((f) => ({ mime: f.mime, bytes: bytesOf(f) }));
      try {
        const verdict = pictures.length ? await env.guard.pictures(pictures, 'made') : null;
        if (verdict && !verdict.ok) {
          await recordBlock(env.db, { user: job.user_id, project: node.project_id, gate: 'made', verdict, excerpt: ask.prompt.slice(0, 300), at: at(env) });
          progress = { state: 'failed', error: BLOCKED, refused: true };
        }
      } catch (e) {
        // Not checked is not shown: the job counts as a failed try and is made again.
        console.error(e);
        progress = { state: 'failed', error: 'the content check could not be made' };
      }
    }
    touched.add(node.project_id + '\n' + node.step);
    if (progress.state === 'done') {
      await finish(env, job, node, progress.made);
    } else if (!progress.refused && job.tries < maxTries) {
      open += 1;
      await env.db.run(`update video_jobs set status = 'queued', external_id = null where id = ?`, job.id);
      await env.db.run(`update video_nodes set status = 'queued' where id = ?`, node.id);
    } else {
      await fail(env, job, node, progress.error === BLOCKED ? BLOCKED : progress.refused ? 'refused: ' + progress.error : progress.error);
    }
    await settle(env, node.project_id);
  }

  // One line in the side column when a step has nothing left with a model.
  for (const t of touched) {
    const [project, step] = t.split('\n');
    const busy = await env.db.get<{ n: number }>(`select count(*) n from video_nodes where project_id = ? and step = ? and status in ('queued', 'running')`, project, step);
    if (!busy?.n) await say(env, project, 'system', 'step_idle', { step });
  }
  return open + (await advance(env)) + (await pilot(env));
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
export async function ownPicture(env: Env, user: string, nodeId: string, input: { mime?: unknown; data?: unknown; from?: unknown; prompt?: unknown; exact?: unknown; remove?: unknown }): Promise<{ cost: number }> {
  const { node, project } = await nodeOf(env, user, nodeId);
  if (CAPABILITY[node.kind] !== 'image') throw new Problem('not_picture');
  if (!RUNNABLE.includes(node.status)) throw new Problem(node.status === 'waiting' ? 'not_ready' : 'busy', 409);
  if (input.remove === true) { await env.db.run('delete from video_own where node_id = ?', node.id); return { cost: 0 }; }
  let mime = String(input.mime ?? '');
  let data = typeof input.data === 'string' ? input.data : '';
  if (typeof input.from === 'string') {
    // A picture from the user's library: a version of a picture node in any project of the same user.
    const v = await env.db.get<{ file: string | null }>(`select v.file from video_versions v join video_nodes n on n.id = v.node_id join video_projects p on p.id = n.project_id where v.id = ? and p.user_id = ? and v.mime like 'image/%'`, input.from, user);
    const f = v?.file ? await env.files.get(v.file) : null;
    if (!f) throw new Problem('not_found', 404);
    mime = f.mime;
    let text = '';
    for (let i = 0; i < f.bytes.length; i += 0x8000) text += String.fromCharCode(...f.bytes.subarray(i, i + 0x8000));
    data = btoa(text);
  }
  if (!PICTURES[mime] || !data) throw new Problem('bad_picture');
  if (data.length > (OWN_LIMIT * 4) / 3 + 4) throw new Problem('picture_too_big', 413);
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)); } catch { throw new Problem('bad_picture'); }
  // The file must be what it says it is: nothing but a real picture is stored and served.
  if (bytes.length < 16 || !PICTURES[mime](bytes)) throw new Problem('bad_picture');
  // A picture taken from the user's own library was checked when it came in or when it was made.
  if (typeof input.from !== 'string') await checkUpload(env, user, project.id, { mime, bytes });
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
/**
 * A failed job is made again for its user by the people who run the service. What the failed try cost is
 * given back first, so that the user pays for the piece once.
 */
export async function retryJob(env: Env, jobId: string): Promise<void> {
  const job = await env.db.get<JobRow>('select * from video_jobs where id = ?', jobId);
  if (!job) throw new Problem('not_found', 404);
  if (job.status !== 'failed' || job.error === 'cancelled') throw new Problem('not_failed', 409);
  const node = await env.db.get<NodeRow>('select * from video_nodes where id = ?', job.node_id);
  if (!node) throw new Problem('not_found', 404);
  if (!RUNNABLE.includes(node.status)) throw new Problem(node.status === 'waiting' ? 'not_ready' : 'busy', 409);
  // Only the newest job of a node can be taken up again; an older failure was already followed by something else.
  const last = await env.db.get<{ id: string }>('select id from video_jobs where node_id = ? order by created_at desc, rowid desc limit 1', node.id);
  if (last?.id !== job.id) throw new Problem('not_failed', 409);
  if (job.held > 0) await adjust(env.db, job.user_id, job.held, 'retry of a failed job', at(env));
  await runNode(env, job.user_id, node.id, job.note ?? '', true);
}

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
      (select count(*) from video_nodes n where n.project_id = p.id and n.step != 'free') nodes,
      (select count(*) from video_nodes n where n.project_id = p.id and n.step != 'free' and n.status = 'confirmed') confirmed,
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

/** About what a whole film of this length costs, before there is a script to count from. */
export async function estimate(env: Env, seconds: number, quality?: string | null): Promise<number> {
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 180) throw new Problem('bad_seconds');
  const shots = Math.max(1, Math.round(seconds / TYPICAL.shotSeconds));
  const hd = quality === 'hd' && env.adapters.video.hd ? { quality: 'hd' as const } : {};
  const one = (kind: string, secs?: number) => priceOf(env, kind, { capability: CAPABILITY[kind], task: kind, prompt: '', refs: [], seconds: secs, ...hd });
  let sum = await one('script') + (env.absent?.includes('sound') ? 0 : await one('music', seconds)) + await one('final');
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
  const frees = new Map((await env.db.all<FreeRow & { node_id: string }>('select f.* from video_free f join video_nodes n on n.id = f.node_id where n.project_id = ?', projectId)).map((f) => [f.node_id, { prompt: f.prompt, seconds: f.seconds }]));
  const extras = new Map((await env.db.all<{ node_id: string; after: string }>('select e.* from video_extra e join video_nodes n on n.id = e.node_id where n.project_id = ?', projectId)).map((e) => [e.node_id, { after: e.after }]));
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
      free: frees.get(n.id) ?? null,
      extra: extras.get(n.id) ?? null,
      version: v ? { id: v.id, n: v.n, data: JSON.parse(v.data), file: v.file, mime: v.mime, model: v.model, cost: v.cost, note: v.note, created_at: v.created_at } : null,
    });
  }

  // Where the project stands: the first step that is not fully confirmed, and what it is waiting for.
  let stage: Stage = { step: null, state: 'done', cost: 0, count: 0 };
  for (const step of STEPS) {
    const mine = out.filter((n) => n.step === step);
    // A step with nothing in it (music, when no model makes it) is not a step of this project.
    if (!mine.length || mine.every((n) => n.status === 'confirmed')) continue;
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
  // What a director's assistant would point out in the script as it stands.
  const script = await scriptOf(env, projectId);
  const advice = script ? review(script, project.seconds) : [];
  const auto = { on: !!(await env.db.get('select 1 from video_pilot where project_id = ?', projectId)), cost: await pilotCost(env, project, nodes), left: (await pilotNodes(env, nodes)).filter((n) => n.status !== 'confirmed').length };
  // Whether the people who run the service show this film on the public pages.
  const work = (await env.db.get<{ state: string }>('select state from video_works where project_id = ?', projectId))?.state === 'shown' ? 'shown' : null;
  // Kinds of work whose server cannot be reached right now: their jobs wait in the queue.
  const down = (await env.db.all<{ key: string }>(`select key from video_settings where key like 'down.%'`)).map((r) => r.key.slice(5));
  return { down, work, auto, refresh, project: { id: project.id, title: project.title, idea: project.idea, style: project.style, aspect: project.aspect, seconds: project.seconds, quality: project.quality === 'hd' ? 'hd' : 'sd', subtitles: !project.plain }, nodes: out, stage, messages, balance, advice };
}

export async function versionsOf(env: Env, user: string, nodeId: string) {
  const { node } = await nodeOf(env, user, nodeId);
  const rows = await env.db.all<VersionRow>('select * from video_versions where node_id = ? order by n desc', node.id);
  return rows.map((v) => ({ id: v.id, n: v.n, data: JSON.parse(v.data), file: v.file, mime: v.mime, model: v.model, cost: v.cost, note: v.note, created_at: v.created_at, current: v.id === node.version_id }));
}

// ---------------------------------------------------------------------------------------------------
// The canvas by hand: changes to the script made node by node, and nodes of the user's own.
// A node of the user's own ("free") is not in the script and no new script takes it away. It is made from
// the user's words and from the pictures it is linked to, and it enters the film only when the user says so.

interface FreeRow { prompt: string; seconds: number }
export const FREE_KINDS = ['free_image', 'free_video', 'note'];
const isFree = (n: { key: string }) => n.key.startsWith('free:');
const short = () => crypto.randomUUID().slice(0, 8);
const words = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** What a linked picture is called in a request. */
function refLabel(n: NodeRow): string {
  if (n.kind.startsWith('character_')) return `the character "${n.title}"`;
  if (n.kind.startsWith('scene_')) return `the place "${n.title}"`;
  if (n.kind === 'board') return `the opening frame of shot ${n.title}`;
  return 'a reference picture';
}

function freeAsk(node: NodeRow, project: Project, free: FreeRow, needs: NodeRow[], up: Upstream, limits: { refs: number; seconds: number }, note: string): Ask {
  const refs: Ref[] = [];
  for (const n of needs) {
    const file = up.get(n.key)?.file;
    if (file && refs.length < limits.refs) refs.push({ file, label: refLabel(n) });
  }
  const named = refs.map((r, i) => `Picture ${i + 1} is ${r.label}.`).join(' ');
  const extra = note ? ` Change asked for: ${note}` : '';
  const base = { task: node.kind, aspect: project.aspect, refs, ...(project.quality === 'hd' ? { quality: 'hd' as const } : {}) };
  if (node.kind === 'free_video') {
    const seconds = Math.max(1, limits.seconds ? Math.min(free.seconds, limits.seconds) : free.seconds);
    return { ...base, capability: 'video', seconds, prompt: `${named} ${free.prompt} No subtitles, captions or other text on screen.${extra}`.trim() };
  }
  return { ...base, capability: 'image', prompt: `${named} ${free.prompt}${extra}`.trim() };
}

/** The user's own clips that were put into the film take their places among the shots. */
async function addExtras(env: Env, final: NodeRow, ask: Ask, up: Upstream) {
  const rows = await env.db.all<{ key: string; after: string; seconds: number }>(
    `select n.key, e.after, f.seconds from video_extra e join video_nodes n on n.id = e.node_id join video_free f on f.node_id = n.id where n.project_id = ? order by e.rowid`, final.project_id);
  if (!rows.length) return;
  const input = ask.input as { cuts: { shot: string; seconds: number; file: string | null; caption: string }[] };
  const cut = (r: (typeof rows)[number]) => ({ shot: r.key, seconds: r.seconds, file: up.get(r.key)?.file ?? null, caption: '' });
  const known = new Set(input.cuts.map((c) => c.shot));
  const out = rows.filter((r) => r.after === '').map(cut);
  for (const c of input.cuts) out.push(c, ...rows.filter((r) => r.after === c.shot).map(cut));
  // A clip whose shot is gone from the script goes to the end.
  out.push(...rows.filter((r) => r.after !== '' && !known.has(r.after)).map(cut));
  input.cuts = out;
}

/** The final film needs every clip that was put into it. */
async function linkExtras(env: Env, project: string) {
  const final = await env.db.get<NodeRow>(`select * from video_nodes where project_id = ? and key = 'final'`, project);
  if (!final) return;
  await env.db.run(`delete from video_deps where node_id = ? and on_id in (select id from video_nodes where project_id = ? and step = 'free')`, final.id, project);
  for (const e of await env.db.all<{ node_id: string }>('select e.node_id from video_extra e join video_nodes n on n.id = e.node_id where n.project_id = ? order by e.rowid', project)) {
    await env.db.run('insert or ignore into video_deps (node_id, on_id) values (?, ?)', final.id, e.node_id);
  }
}

/** What a node is made from has changed: what there is of it, and everything built on it, is out of date. */
async function touch(env: Env, node: NodeRow) {
  const now = await env.db.get<NodeRow>('select * from video_nodes where id = ?', node.id);
  if (!now) return;
  if (now.version_id && (now.status === 'review' || now.status === 'confirmed')) await env.db.run(`update video_nodes set status = 'stale' where id = ?`, now.id);
  await markStale(env, now.id);
}

const idle = (n: NodeRow) => { if (n.status === 'queued' || n.status === 'running') throw new Problem('busy', 409); };

/** A node of the user's own: a picture, a clip or a note, put where the user clicked. */
export async function addFree(env: Env, user: string, projectId: string, input: { kind?: unknown; prompt?: unknown; seconds?: unknown; x?: unknown; y?: unknown }): Promise<{ id: string }> {
  await projectOf(env, user, projectId);
  const kind = String(input.kind ?? '');
  if (!FREE_KINDS.includes(kind)) throw new Problem('bad_kind');
  const prompt = words(input.prompt, 2000);
  if (prompt.length < (kind === 'note' ? 1 : 2)) throw new Problem('bad_text');
  const seconds = kind === 'free_video' ? Number(input.seconds ?? 5) : 0;
  if (kind === 'free_video' && (!Number.isInteger(seconds) || seconds < 1 || seconds > 30)) throw new Problem('bad_length');
  const count = (await env.db.get<{ n: number }>(`select count(*) n from video_nodes where project_id = ? and step = 'free'`, projectId))?.n ?? 0;
  if (count >= 100) throw new Problem('too_many', 409);
  const node = id();
  // A note is never made, so there is nothing to wait for or to confirm.
  await env.db.run(`insert into video_nodes (id, project_id, step, kind, key, title, status, sort) values (?, ?, 'free', ?, ?, '', ?, ?)`, node, projectId, kind, 'free:' + short(), kind === 'note' ? 'confirmed' : 'ready', 1000 + count);
  await env.db.run('insert into video_free (node_id, prompt, seconds) values (?, ?, ?)', node, prompt, seconds);
  const x = Number(input.x), y = Number(input.y);
  if (Number.isFinite(x) && Number.isFinite(y)) await env.db.run('insert into video_layout (node_id, x, y) values (?, ?, ?)', node, Math.round(x), Math.round(y));
  return { id: node };
}

/** New words, or a new length, for a node of the user's own. */
export async function editFree(env: Env, user: string, nodeId: string, input: { prompt?: unknown; seconds?: unknown }): Promise<void> {
  const { node } = await nodeOf(env, user, nodeId);
  if (!isFree(node)) throw new Problem('not_free');
  idle(node);
  const prompt = words(input.prompt, 2000);
  if (prompt.length < (node.kind === 'note' ? 1 : 2)) throw new Problem('bad_text');
  const seconds = node.kind === 'free_video' ? Number(input.seconds ?? 5) : 0;
  if (node.kind === 'free_video' && (!Number.isInteger(seconds) || seconds < 1 || seconds > 30)) throw new Problem('bad_length');
  await env.db.run('update video_free set prompt = ?, seconds = ? where node_id = ?', prompt, seconds, node.id);
  if (node.kind !== 'note') await touch(env, node);
  await settle(env, node.project_id);
}

/** Links a picture to a node of the user's own as something to go by, or takes the link away. */
export async function linkRef(env: Env, user: string, nodeId: string, input: { from?: unknown; remove?: unknown }): Promise<void> {
  const { node } = await nodeOf(env, user, nodeId);
  if (!isFree(node) || node.kind === 'note') throw new Problem('not_free');
  idle(node);
  const from = await env.db.get<NodeRow>('select * from video_nodes where id = ? and project_id = ?', String(input.from ?? ''), node.project_id);
  if (!from || from.id === node.id || CAPABILITY[from.kind] !== 'image') throw new Problem('bad_ref');
  if (input.remove === true) {
    await env.db.run('delete from video_deps where node_id = ? and on_id = ?', node.id, from.id);
  } else {
    // No circles: the picture must not itself be made, however far up, from this node.
    const seen = new Set<string>();
    const walk = async (n: string): Promise<boolean> => {
      if (n === node.id) return true;
      if (seen.has(n)) return false;
      seen.add(n);
      for (const d of await needsOf(env, n)) if (await walk(d.id)) return true;
      return false;
    };
    if (await walk(from.id)) throw new Problem('bad_ref');
    if ((await needsOf(env, node.id)).length >= 8) throw new Problem('too_many', 409);
    await env.db.run('insert or ignore into video_deps (node_id, on_id) values (?, ?)', node.id, from.id);
  }
  await touch(env, node);
  // With a link to something not settled yet the node has to wait; settle() only looks at nodes not made so far.
  await settle(env, node.project_id);
}

/** Puts a clip of the user's own into the final film after a shot (empty = at the very start), or takes it out. */
export async function placeExtra(env: Env, user: string, nodeId: string, input: { after?: unknown; remove?: unknown }): Promise<void> {
  const { node } = await nodeOf(env, user, nodeId);
  if (node.kind !== 'free_video') throw new Problem('not_clip');
  if (input.remove === true) await env.db.run('delete from video_extra where node_id = ?', node.id);
  else {
    const after = String(input.after ?? '');
    const script = await scriptOf(env, node.project_id);
    if (after && !script?.shots.some((k) => k.id === after)) throw new Problem('bad_place');
    await env.db.run('insert into video_extra (node_id, after) values (?, ?) on conflict(node_id) do update set after = excluded.after', node.id, after);
  }
  await linkExtras(env, node.project_id);
  const final = await env.db.get<NodeRow>(`select * from video_nodes where project_id = ? and key = 'final'`, node.project_id);
  if (final) {
    await touch(env, final);
    // The film cannot be cut while one of its clips is not settled.
    if (final.status === 'ready' && node.status !== 'confirmed') await env.db.run(`update video_nodes set status = 'waiting' where id = ?`, final.id);
  }
  await settle(env, node.project_id);
}

/** Hands the picture of one node to another node of the same project as its next version. Costs nothing. */
export async function givePicture(env: Env, user: string, nodeId: string, input: { to?: unknown }): Promise<void> {
  const { node, project } = await nodeOf(env, user, nodeId);
  const to = await env.db.get<NodeRow>('select * from video_nodes where id = ? and project_id = ?', String(input.to ?? ''), project.id);
  if (!to || to.id === node.id || isFree(to) || CAPABILITY[to.kind] !== 'image' || CAPABILITY[node.kind] !== 'image') throw new Problem('bad_ref');
  if (!RUNNABLE.includes(to.status)) throw new Problem(to.status === 'waiting' ? 'not_ready' : 'busy', 409);
  const v = node.version_id ? await env.db.get<VersionRow>('select * from video_versions where id = ?', node.version_id) : undefined;
  if (!v?.file) throw new Problem('nothing_made', 409);
  await env.db.run('delete from video_own where node_id = ?', to.id);
  await addVersion(env, to, { data: { own: true } }, { [PRINT]: AS_IT_IS }, 'own', 0, '', { file: v.file, mime: v.mime });
  await env.db.run(`update video_nodes set status = 'review', error = null where id = ?`, to.id);
  await markStale(env, to.id);
  await settle(env, project.id);
  await say(env, project.id, 'user', 'own_used', { kind: to.kind, title: to.title });
}

/** A copy of a picture or clip as a node of the user's own: same words, same linked pictures, same result so far. */
export async function copyNode(env: Env, user: string, nodeId: string, input: { x?: unknown; y?: unknown }): Promise<{ id: string }> {
  const { node, project } = await nodeOf(env, user, nodeId);
  const capability = CAPABILITY[node.kind];
  if (capability !== 'image' && capability !== 'video') throw new Problem('cannot_copy');
  const needs = (await needsOf(env, node.id)).filter((n) => CAPABILITY[n.kind] === 'image');
  let prompt: string, seconds = 0;
  const own = await env.db.get<FreeRow>('select prompt, seconds from video_free where node_id = ?', node.id);
  if (own) ({ prompt, seconds } = own);
  else {
    // The request in words alone: the linked pictures are named again when the copy is made.
    const ask = buildAsk(node.key, node.kind, project, await scriptOf(env, project.id), new Map(), env.adapters[capability].limits);
    prompt = ask.prompt.replace(/\s+/g, ' ').trim();
    seconds = ask.seconds ?? 0;
  }
  const kind = capability === 'video' ? 'free_video' : 'free_image';
  const made = await addFree(env, user, project.id, { kind, prompt, seconds: kind === 'free_video' ? Math.min(30, Math.max(1, Math.round(seconds) || 5)) : 0, x: input.x, y: input.y });
  for (const n of needs.slice(0, 8)) await env.db.run('insert or ignore into video_deps (node_id, on_id) values (?, ?)', made.id, n.id);
  const v = node.version_id ? await env.db.get<VersionRow>('select * from video_versions where id = ?', node.version_id) : undefined;
  const copy = (await env.db.get<NodeRow>('select * from video_nodes where id = ?', made.id))!;
  if (v?.file) {
    const uses: Record<string, string> = {};
    for (const n of needs) if (n.version_id) uses[n.id] = n.version_id;
    await addVersion(env, copy, { data: { copy: true } }, uses, v.model, 0, '', { file: v.file, mime: v.mime });
    await env.db.run(`update video_nodes set status = 'review' where id = ?`, copy.id);
  }
  await settle(env, project.id);
  return made;
}

export type ScriptEdit =
  | { add: 'character' | 'scene'; name?: unknown; look?: unknown }
  | { add: 'shot'; picture?: unknown; camera?: unknown; seconds?: unknown; scene?: unknown; characters?: unknown; after?: unknown }
  | { remove: 'character' | 'scene' | 'shot'; id?: unknown };

/**
 * One change to the script made on the canvas: a character, a place or a shot more or less. The script
 * stays settled, the nodes the change calls for appear, and what the change does not touch stays as it is.
 */
export async function editScript(env: Env, user: string, projectId: string, edit: ScriptEdit): Promise<void> {
  const project = await projectOf(env, user, projectId);
  const node = await env.db.get<NodeRow>('select * from video_nodes where project_id = ? and key = ?', projectId, SCRIPT_KEY);
  const before = await scriptOf(env, projectId);
  // A script the user has not agreed to yet is not built on.
  if (!node || !before || node.status !== 'confirmed') throw new Problem('script_first', 409);
  const script = structuredClone(before);
  const fresh = (prefix: string, list: { id: string }[]) => { for (;;) { const v = prefix + short().slice(0, 5); if (!list.some((x) => x.id === v)) return v; } };
  let said: Record<string, unknown>;
  if ('add' in edit && (edit.add === 'character' || edit.add === 'scene')) {
    const name = words(edit.name, 60), look = words(edit.look, 1000);
    if (!name || look.length < 2) throw new Problem('bad_text');
    if (edit.add === 'character') script.characters.push({ id: fresh('c', script.characters), name, look, voice: '' });
    else script.scenes.push({ id: fresh('s', script.scenes), name, look });
    said = { add: edit.add, name };
  } else if ('add' in edit && edit.add === 'shot') {
    const picture = words(edit.picture, 1000);
    const seconds = Number(edit.seconds ?? 5);
    if (picture.length < 2) throw new Problem('bad_text');
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 60) throw new Problem('bad_length');
    const shot = { id: fresh('k', script.shots), seconds, scene: String(edit.scene ?? ''), characters: Array.isArray(edit.characters) ? [...new Set(edit.characters.map(String))] : [], picture, camera: words(edit.camera, 300) || 'steady medium shot', lines: [], sound: '', caption: '' };
    const at = edit.after === '' ? 0 : script.shots.findIndex((k) => k.id === edit.after) + 1 || script.shots.length;
    script.shots.splice(at, 0, shot);
    said = { add: 'shot', name: String(at + 1) };
  } else if ('remove' in edit) {
    const which = String(edit.id ?? '');
    if (edit.remove === 'shot') {
      const i = script.shots.findIndex((k) => k.id === which);
      if (i < 0) throw new Problem('not_found', 404);
      if (script.shots.length < 2) throw new Problem('last_one', 409);
      script.shots.splice(i, 1);
      said = { remove: 'shot', name: String(i + 1) };
    } else if (edit.remove === 'scene') {
      const s = script.scenes.find((x) => x.id === which);
      if (!s) throw new Problem('not_found', 404);
      // A place shots are set in cannot go before they do.
      if (script.shots.some((k) => k.scene === which)) throw new Problem('in_use', 409);
      script.scenes = script.scenes.filter((x) => x.id !== which);
      said = { remove: 'scene', name: s.name };
    } else if (edit.remove === 'character') {
      const c = script.characters.find((x) => x.id === which);
      if (!c) throw new Problem('not_found', 404);
      script.characters = script.characters.filter((x) => x.id !== which);
      // The shots go on without the character and without what the character said.
      for (const k of script.shots) { k.characters = k.characters.filter((x) => x !== which); k.lines = k.lines.filter((l) => l.who !== which); }
      said = { remove: 'character', name: c.name };
    } else throw new Problem('bad_edit');
  } else throw new Problem('bad_edit');
  if (checkScript(script)) throw new Problem('bad_script');
  await addVersion(env, node, { data: script }, {}, 'user', 0, '');
  await markStale(env, node.id);
  await confirm(env, node);
  await settle(env, project.id);
  await say(env, project.id, 'user', 'script_edited', said);
}

/** Takes a node off the canvas. One of the user's own simply goes; a character, place or shot goes out of the script. */
export async function removeNode(env: Env, user: string, nodeId: string): Promise<void> {
  const { node, project } = await nodeOf(env, user, nodeId);
  if (!isFree(node)) {
    const [what, which] = node.key.split(':');
    const remove = ({ char: 'character', scene: 'scene', shot: 'shot' } as const)[what as 'char' | 'scene' | 'shot'];
    if (!remove || !which) throw new Problem('cannot_remove', 409);
    return editScript(env, user, project.id, { remove, id: which });
  }
  const users = await usersOf(env, node.id);
  await drop(env, node);
  await linkExtras(env, project.id);
  // Whatever was made from it is now made from less.
  for (const u of users) await touch(env, u);
  await settle(env, project.id);
}

/**
 * Other ways to film one shot, for the user to choose from. Nothing changes until one is written into the
 * script by the user. Only choices the program knows are passed on.
 */
export async function retakes(env: Env, user: string, nodeId: string): Promise<{ takes: Take[] }> {
  if (!env.retake) throw new Problem('no_planner', 501);
  const { node, project } = await nodeOf(env, user, nodeId);
  const script = await scriptOf(env, project.id);
  const id = node.key.split(':')[1];
  if (!script || (node.kind !== 'board' && node.kind !== 'shot') || !script.shots.some((k) => k.id === id)) throw new Problem('not_found', 404);
  let takes: Take[];
  try {
    takes = await env.retake({ project: { title: project.title, idea: project.idea, style: project.style, aspect: project.aspect, seconds: project.seconds }, script, shot: id });
  } catch (e) {
    throw new Problem((e instanceof Error ? e.message : '') === 'spend_limit' ? 'spend_limit' : 'retake_failed', 502);
  }
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  return { takes: (Array.isArray(takes) ? takes : []).filter((t) => t && craftOk(t) && t.size && t.angle && t.move).slice(0, 3).map((t) => ({ size: t.size, angle: t.angle, move: t.move, camera: text(t.camera, 300), why: text(t.why, 300) })) };
}

/** The nodes a hands-off run takes care of: everything but notes and pictures or clips of the user's own that nothing is built on. */
async function pilotNodes(env: Env, nodes: NodeRow[]): Promise<NodeRow[]> {
  if (!nodes.length) return [];
  const used = new Set((await env.db.all<{ on_id: string }>('select d.on_id from video_deps d join video_nodes n on n.id = d.node_id where n.project_id = ?', nodes[0].project_id)).map((d) => d.on_id));
  return nodes.filter((n) => n.kind !== 'note' && (!isFree(n) || used.has(n.id)));
}

/** About what finishing the project from where it stands costs: exact once the script has set the nodes, a rough figure before. */
async function pilotCost(env: Env, project: ProjectRow, nodes: NodeRow[]): Promise<number> {
  const script = nodes.find((n) => n.key === SCRIPT_KEY);
  if (script && script.status !== 'confirmed' && nodes.filter((n) => !isFree(n)).length === 1) {
    const whole = await estimate(env, project.seconds, project.quality);
    const made = script.status === 'review' || script.status === 'queued' || script.status === 'running';
    return made ? whole - (await priceOf(env, 'script', { capability: CAPABILITY.script, task: 'script', prompt: '', refs: [] })) : whole;
  }
  let sum = 0;
  for (const n of await pilotNodes(env, nodes)) {
    if (!['ready', 'waiting', 'failed', 'stale'].includes(n.status)) continue;
    try { sum += (await prepare(env, n, project, '')).cost; } catch { /* priced when it starts */ }
  }
  return sum;
}

async function stopPilot(env: Env, project: string, reason: string) {
  if (!(await env.db.run('delete from video_pilot where project_id = ?', project))) return;
  await say(env, project, 'system', 'pilot_stopped', { reason });
}

/**
 * Hand the project over: from where it stands, every step is made and confirmed without asking, down to the
 * finished film. What is confirmed already stays. Work that is with a model when the run is stopped still
 * comes back, and then waits for the user like anything else.
 */
export async function autopilot(env: Env, user: string, projectId: string, stop = false): Promise<{ on: boolean; cost: number }> {
  const project = await projectOf(env, user, projectId);
  if (stop) { await stopPilot(env, projectId, 'user'); return { on: false, cost: 0 }; }
  const nodes = await nodesOf(env, projectId);
  if ((await pilotNodes(env, nodes)).every((n) => n.status === 'confirmed')) throw new Problem('nothing_left', 409);
  const cost = await pilotCost(env, project, nodes);
  if (await env.db.get('select 1 from video_pilot where project_id = ?', projectId)) return { on: true, cost };
  await env.db.run('insert into video_pilot (project_id) values (?)', projectId);
  await say(env, projectId, 'user', 'pilot_started', { cost });
  await pilot(env);
  return { on: true, cost };
}

/** One round for every project that is being finished hands-off. Returns how many such runs are still going. */
async function pilot(env: Env): Promise<number> {
  const runs = await env.db.all<{ project_id: string; user_id: string }>('select a.project_id, p.user_id from video_pilot a join video_projects p on p.id = a.project_id');
  let going = 0;
  for (const r of runs) {
    // Whatever came back is taken as it is. A confirmed script brings new nodes, so the list is read again each time.
    for (let guard = 0; guard < 1000; guard++) {
      const back = (await pilotNodes(env, await nodesOf(env, r.project_id))).find((n) => n.status === 'review' && n.version_id);
      if (!back) break;
      await confirm(env, back);
      await settle(env, r.project_id);
    }
    const mine = await pilotNodes(env, await nodesOf(env, r.project_id));
    const open = mine.filter((n) => n.status !== 'confirmed');
    if (!open.length) {
      await env.db.run('delete from video_pilot where project_id = ?', r.project_id);
      await say(env, r.project_id, 'system', 'pilot_done');
      continue;
    }
    let stopped = false;
    for (const n of open) {
      if (n.status !== 'ready' && n.status !== 'stale' && n.status !== 'failed') continue;
      if (!(await needsOf(env, n.id)).every((d) => d.status === 'confirmed')) continue;
      try {
        await runNode(env, r.user_id, n.id, '', true);
      } catch (e) {
        if (!(e instanceof Problem)) throw e;
        if (e.code === 'no_credit') { await stopPilot(env, r.project_id, 'no_credit'); stopped = true; break; }
      }
    }
    if (!stopped) going += 1;
  }
  return going;
}

/** Kinds that make up a project's cast and places: what "the setting only" takes along, next to the script. */
const SETTING_STEPS: Step[] = ['script', 'characters', 'scenes'];

/**
 * A second project that starts as this one stands: same script, pictures, clips and film, each node with the
 * version it shows now. Nothing is made again, so nothing is charged. With only = 'setting' the copy takes the
 * script, the characters and the places; the shots are there to be made anew.
 */
export async function copyProject(env: Env, user: string, projectId: string, input: { title?: unknown; only?: unknown }): Promise<{ id: string }> {
  const from = await projectOf(env, user, projectId);
  const setting = input.only === 'setting';
  const title = (typeof input.title === 'string' && input.title.trim() ? input.title.trim() : from.title + ' 2').slice(0, 60);
  const project = id();
  await env.db.run('insert into video_projects (id, user_id, title, idea, style, aspect, seconds, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)', project, user, title, from.idea, from.style, from.aspect, from.seconds, at(env));
  if (from.quality === 'hd') await env.db.run(`insert into video_quality (project_id, quality) values (?, 'hd')`, project);
  if (from.plain) await env.db.run('insert into video_no_subtitles (project_id) values (?)', project);
  try {
    const nodes = (await nodesOf(env, projectId)).filter((n) => !setting || (!isFree(n) && SETTING_STEPS.includes(n.step)));
    const nodeId = new Map(nodes.map((n) => [n.id, id()]));
    const versions = new Map<string, VersionRow>();
    for (const n of nodes) {
      const v = n.version_id ? await env.db.get<VersionRow>('select * from video_versions where id = ?', n.version_id) : undefined;
      if (v) versions.set(n.id, v);
    }
    const versionId = new Map([...versions.values()].map((v) => [v.id, id()]));
    for (const n of nodes) {
      const v = versions.get(n.id);
      // Work that is with a model stays with the original; the copy has what was there before it.
      const status: Status = n.status === 'queued' || n.status === 'running' ? (v ? 'review' : 'ready') : n.status;
      await env.db.run('insert into video_nodes (id, project_id, step, kind, key, title, status, version_id, sort, error) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        nodeId.get(n.id)!, project, n.step, n.kind, n.key, n.title, status, null, n.sort, status === n.status ? n.error : null);
    }
    for (const n of nodes) {
      const v = versions.get(n.id);
      if (!v) continue;
      // Which version of what it was made from: the same, under the copy's own names. Other entries are kept as they are.
      const uses: Record<string, string> = {};
      for (const [k, x] of Object.entries(JSON.parse(v.uses) as Record<string, string>)) {
        if (nodeId.has(k)) uses[nodeId.get(k)!] = versionId.get(x) ?? x;
        else if (k.startsWith('_')) uses[k] = x;
      }
      await env.db.run('insert into video_versions (id, node_id, n, data, file, mime, uses, model, cost, note, created_at) values (?, ?, 1, ?, ?, ?, ?, ?, 0, ?, ?)',
        versionId.get(v.id)!, nodeId.get(n.id)!, v.data, v.file, v.mime, JSON.stringify(uses), v.model, v.note, v.created_at);
      await env.db.run('update video_nodes set version_id = ? where id = ?', versionId.get(v.id)!, nodeId.get(n.id)!);
    }
    const inCopy = nodes.map((n) => n.id);
    const each = async <T extends { node_id: string }>(table: string, write: (row: T, to: string) => Promise<unknown>) => {
      for (const old of inCopy) for (const row of await env.db.all<T>(`select * from ${table} where node_id = ? order by rowid`, old)) await write(row, nodeId.get(old)!);
    };
    await each<{ node_id: string; on_id: string }>('video_deps', async (d, to) => { if (nodeId.has(d.on_id)) await env.db.run('insert or ignore into video_deps (node_id, on_id) values (?, ?)', to, nodeId.get(d.on_id)!); });
    await each<{ node_id: string; x: number; y: number }>('video_layout', (l, to) => env.db.run('insert into video_layout (node_id, x, y) values (?, ?, ?)', to, l.x, l.y));
    await each<{ node_id: string; status: string }>('video_was', (w, to) => env.db.run('insert into video_was (node_id, status) values (?, ?)', to, w.status));
    await each<{ node_id: string; file: string; prompt: string; exact: number }>('video_own', (o, to) => env.db.run('insert into video_own (node_id, file, prompt, exact) values (?, ?, ?, ?)', to, o.file, o.prompt, o.exact));
    await each<{ node_id: string; prompt: string; seconds: number }>('video_free', (f, to) => env.db.run('insert into video_free (node_id, prompt, seconds) values (?, ?, ?)', to, f.prompt, f.seconds));
    await each<{ node_id: string; after: string }>('video_extra', (e, to) => env.db.run('insert into video_extra (node_id, after) values (?, ?)', to, e.after));
    if (setting) {
      // The shots and what follows them come back as nodes still to be made.
      const script = nodes.find((n) => n.key === SCRIPT_KEY);
      const now = script?.status === 'confirmed' ? await scriptOf(env, project) : null;
      if (now) await reconcile(env, project, now);
    }
    await settle(env, project);
    await say(env, project, 'system', 'copied', { from: from.title, setting });
  } catch (e) {
    await dropProject(env, project);
    throw e;
  }
  return { id: project };
}
