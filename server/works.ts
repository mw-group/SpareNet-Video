// Finished films the people who run the service chose to show, and what another maker takes from one to make
// "the same kind": how it was made (look, length, way of telling, how each shot is filmed), never what it is about.
// A maker cannot put a film on the public pages; the film stays the maker's own.
// This file has no Node imports.

import type { Db } from './db.ts';
import { Problem } from './engine.ts';
import type { Script } from './steps.ts';

/** shown = on the public pages; none = not there. A row of video_works in any other state counts as none. */
export const WORK_STATES = ['shown', 'none'];

export interface Work { id: string; title: string; idea: string; style: string; seconds: number; aspect: string; film: string; cover: string | null; shots: number; state: string; at: string; by?: string }

/** The idea as its maker typed it: the notes the pages add under it are left out. */
const plain = (idea: string) => idea.split('\n\n')[0].trim();

/** The films on the public pages; with `all`, every finished film of every maker, for the people who choose. */
export async function works(db: Db, all = false): Promise<Work[]> {
  const rows = await db.all<{ id: string; title: string; idea: string; style: string; seconds: number; aspect: string; state: string | null; at: string; email: string }>(
    all
      ? `select p.id, p.title, p.idea, p.style, p.seconds, p.aspect, w.state, coalesce(w.at, p.created_at) as at, u.email from video_projects p join video_users u on u.id = p.user_id
         left join video_works w on w.project_id = p.id and w.state = 'shown'
         where exists (select 1 from video_nodes n where n.project_id = p.id and n.kind = 'final' and n.status = 'confirmed' and n.version_id is not null)
         order by w.state is null, w.sort, at desc limit 500`
      : `select p.id, p.title, p.idea, p.style, p.seconds, p.aspect, w.state, w.at, u.email from video_works w join video_projects p on p.id = w.project_id join video_users u on u.id = p.user_id
         where w.state = 'shown' order by w.sort, w.at desc limit 200`);
  const out: Work[] = [];
  for (const r of rows) {
    const made = await db.all<{ kind: string; status: string; file: string | null; mime: string | null; data: string }>(
      `select n.kind, n.status, v.file, v.mime, v.data from video_nodes n join video_versions v on v.id = n.version_id where n.project_id = ? order by n.sort, n.key`, r.id);
    const film = made.find((n) => n.kind === 'final' && n.status === 'confirmed' && n.file);
    if (!film) continue;
    const script = made.find((n) => n.kind === 'script');
    const { email, ...line } = r;
    out.push({
      ...line, state: r.state ?? 'none', idea: plain(r.idea), film: film.file!,
      cover: made.find((n) => n.kind === 'board' && n.file && n.mime?.startsWith('image/'))?.file ?? null,
      shots: script ? (JSON.parse(script.data) as Script).shots?.length ?? 0 : 0,
      ...(all ? { by: email } : {}),
    });
  }
  return out;
}

export const workState = async (db: Db, project: string) => ((await db.get<{ state: string }>('select state from video_works where project_id = ?', project))?.state === 'shown' ? 'shown' : null);

/** The people who run the service put a finished film on the public pages, or take it off again. */
export async function setWorkState(db: Db, project: string, state: unknown, at: string): Promise<void> {
  if (typeof state !== 'string' || !WORK_STATES.includes(state)) throw new Problem('bad_request');
  if (!(await db.get('select 1 from video_projects where id = ?', project))) throw new Problem('not_found', 404);
  await db.run('delete from video_works where project_id = ?', project);
  if (state === 'none') return;
  const film = await db.get(`select 1 from video_nodes n join video_versions v on v.id = n.version_id where n.project_id = ? and n.kind = 'final' and n.status = 'confirmed' and v.file is not null`, project);
  if (!film) throw new Problem('no_film', 409);
  await db.run(`insert into video_works (project_id, state, at, sort) values (?, 'shown', ?, (select coalesce(min(sort), 0) - 1 from video_works))`, project, at);
}

/** The order of the shown films on the public pages: the ids as given, first to last. A shown film not named comes after them. */
export async function orderWorks(db: Db, ids: unknown): Promise<void> {
  if (!Array.isArray(ids) || ids.length > 200 || !ids.every((i) => typeof i === 'string' && /^[0-9a-f-]{36}$/.test(i))) throw new Problem('bad_request');
  await db.run(`update video_works set sort = 1000 where state = 'shown'`);
  for (const [i, id] of (ids as string[]).entries()) await db.run(`update video_works set sort = ? where project_id = ? and state = 'shown'`, i, id);
}

/**
 * What a new film takes over from a shown one, as lines for the script model: the ways of telling its maker
 * chose, and the plan of its shots without a word of what they show.
 */
export async function blueprint(db: Db, user: string, project: string): Promise<string> {
  const p = await db.get<{ user_id: string; idea: string }>('select user_id, idea from video_projects where id = ?', project);
  if (!p || (p.user_id !== user && (await workState(db, project)) !== 'shown')) throw new Problem('not_found', 404);
  const v = await db.get<{ data: string }>(`select v.data from video_nodes n join video_versions v on v.id = n.version_id where n.project_id = ? and n.kind = 'script'`, project);
  const shots = v ? (JSON.parse(v.data) as Script).shots ?? [] : [];
  const telling = p.idea.split('\n').filter((l) => l.startsWith('Storytelling: '));
  const plan = shots.slice(0, 40).map((k, i) => `${i + 1}) ${k.seconds}s ${[k.size, k.angle, k.move, k.cut, k.purpose].map((x) => x ?? '-').join('/')}`).join('; ');
  return [...telling, plan ? `Blueprint: ${plan}` : ''].filter(Boolean).join('\n');
}
