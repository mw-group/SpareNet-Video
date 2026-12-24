// Finished films their makers chose to show, and what another maker takes from one to make "the same kind":
// how it was made (look, length, way of telling, how each shot is filmed), never what it is about.
// This file has no Node imports.

import type { Db } from './db.ts';
import { Problem } from './engine.ts';
import type { Script } from './steps.ts';

/** pending = waits for the people who run the service; shown = on the public pages; hidden = turned down. */
export const WORK_STATES = ['pending', 'shown', 'hidden'];

export interface Work { id: string; title: string; idea: string; style: string; seconds: number; aspect: string; film: string; cover: string | null; shots: number; state: string; at: string; by?: string }

/** The idea as its maker typed it: the notes the pages add under it are left out. */
const plain = (idea: string) => idea.split('\n\n')[0].trim();

export async function works(db: Db, all = false): Promise<Work[]> {
  const rows = await db.all<{ id: string; title: string; idea: string; style: string; seconds: number; aspect: string; state: string; at: string; email: string }>(
    `select p.id, p.title, p.idea, p.style, p.seconds, p.aspect, w.state, w.at, u.email from video_works w join video_projects p on p.id = w.project_id join video_users u on u.id = p.user_id
     ${all ? '' : `where w.state = 'shown'`} order by w.at desc limit 200`);
  const out: Work[] = [];
  for (const r of rows) {
    const made = await db.all<{ kind: string; status: string; file: string | null; mime: string | null; data: string }>(
      `select n.kind, n.status, v.file, v.mime, v.data from video_nodes n join video_versions v on v.id = n.version_id where n.project_id = ? order by n.sort, n.key`, r.id);
    const film = made.find((n) => n.kind === 'final' && n.file);
    if (!film) continue;
    const script = made.find((n) => n.kind === 'script');
    const { email, ...line } = r;
    out.push({
      ...line, idea: plain(r.idea), film: film.file!,
      cover: made.find((n) => n.kind === 'board' && n.file && n.mime?.startsWith('image/'))?.file ?? null,
      shots: script ? (JSON.parse(script.data) as Script).shots?.length ?? 0 : 0,
      ...(all ? { by: email } : {}),
    });
  }
  return out;
}

/** The maker offers a finished film to be shown, or takes the offer back. */
export async function publish(db: Db, user: string, project: string, remove: boolean, at: string): Promise<{ state: string | null }> {
  const p = await db.get<{ user_id: string }>('select user_id from video_projects where id = ?', project);
  if (!p || p.user_id !== user) throw new Problem('not_found', 404);
  if (remove) { await db.run('delete from video_works where project_id = ?', project); return { state: null }; }
  const film = await db.get(`select 1 from video_nodes n join video_versions v on v.id = n.version_id where n.project_id = ? and n.kind = 'final' and n.status = 'confirmed' and v.file is not null`, project);
  if (!film) throw new Problem('no_film', 409);
  await db.run(`insert or ignore into video_works (project_id, state, at) values (?, 'pending', ?)`, project, at);
  return { state: (await workState(db, project))! };
}

export const workState = async (db: Db, project: string) => (await db.get<{ state: string }>('select state from video_works where project_id = ?', project))?.state ?? null;

export async function setWorkState(db: Db, project: string, state: unknown): Promise<void> {
  if (typeof state !== 'string' || !WORK_STATES.includes(state)) throw new Problem('bad_request');
  if (!(await db.run('update video_works set state = ? where project_id = ?', state, project))) throw new Problem('not_found', 404);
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
