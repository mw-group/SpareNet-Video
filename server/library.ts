// Two things a user looks at across all projects: where the money went, and the pictures that can be used again.
// This file has no Node imports.

import type { Db } from './db.ts';
import { balanceOf, type Balance } from './ledger.ts';

/** Lines that change the balance. What is only set aside and freed again is not shown: it cancels out. */
const SHOWN = ['topup', 'charge', 'adjust', 'refund'];

export interface CreditLine { id: number; kind: string; amount: number; note: string; at: string; project: { id: string; title: string } | null; node: { kind: string; title: string } | null }

export async function credits(db: Db, user: string, limit = 200): Promise<{ balance: Balance; spent: number; lines: CreditLine[]; projects: { id: string; title: string; spent: number }[] }> {
  const marks = SHOWN.map(() => '?').join(', ');
  const rows = await db.all<{ id: number; kind: string; amount: number; note: string; created_at: string; pid: string | null; ptitle: string | null; nkind: string | null; ntitle: string | null }>(
    `select l.id, l.kind, l.amount, l.note, l.created_at, p.id pid, p.title ptitle, n.kind nkind, n.title ntitle
       from video_ledger l left join video_jobs j on j.id = l.job_id left join video_nodes n on n.id = j.node_id left join video_projects p on p.id = n.project_id
      where l.user_id = ? and l.kind in (${marks}) and l.amount <> 0 order by l.id desc limit ?`, user, ...SHOWN, limit);
  const projects = await db.all<{ id: string; title: string; spent: number }>(
    `select p.id, p.title, -sum(l.amount) spent
       from video_ledger l join video_jobs j on j.id = l.job_id join video_nodes n on n.id = j.node_id join video_projects p on p.id = n.project_id
      where l.user_id = ? and l.kind = 'charge' group by p.id, p.title having -sum(l.amount) > 0 order by max(l.id) desc`, user);
  const all = await db.get<{ s: number | null }>(`select -sum(amount) s from video_ledger where user_id = ? and kind = 'charge'`, user);
  return {
    balance: await balanceOf(db, user),
    spent: all?.s ?? 0,
    lines: rows.map((r) => ({ id: r.id, kind: r.kind, amount: r.amount, note: r.note, at: r.created_at, project: r.pid ? { id: r.pid, title: r.ptitle ?? '' } : null, node: r.nkind ? { kind: r.nkind, title: r.ntitle ?? '' } : null })),
    projects,
  };
}

/** Kinds of node whose settled picture is worth using again elsewhere. */
export const LIBRARY_KINDS = ['character_design', 'scene_main', 'free_image'];

export interface LibraryItem { id: string; file: string; kind: string; title: string; own: boolean; at: string; project: { id: string; title: string } }

/**
 * The user's pictures from every project: the confirmed design of each character, each confirmed place,
 * confirmed pictures of the user's own making, and every picture the user brought in.
 */
export async function library(db: Db, user: string): Promise<LibraryItem[]> {
  const marks = LIBRARY_KINDS.map(() => '?').join(', ');
  const rows = await db.all<{ id: string; file: string; kind: string; title: string; model: string; created_at: string; pid: string; ptitle: string }>(
    `select v.id, v.file, n.kind, n.title, v.model, v.created_at, p.id pid, p.title ptitle
       from video_versions v join video_nodes n on n.id = v.node_id join video_projects p on p.id = n.project_id
      where p.user_id = ? and v.file is not null and v.mime like 'image/%'
        and ((n.version_id = v.id and n.status = 'confirmed' and n.kind in (${marks})) or v.model = 'own')
      order by v.created_at desc, v.id limit 500`, user, ...LIBRARY_KINDS);
  return rows.map((r) => ({ id: r.id, file: r.file, kind: r.kind, title: r.title, own: r.model === 'own', at: r.created_at, project: { id: r.pid, title: r.ptitle } }));
}
