// What the people who run the service see and set: who uses it, what was made, what failed, what it
// cost, and the prices. Every route here is reached only by an address on the admin list (app.ts checks).
// This file has no Node imports.

import { CAPABILITIES, type Ask, type Capability } from './adapters.ts';
import type { Deps } from './app.ts';
import { HD_TIMES, PER_SECOND, Problem, cancelJob, hdTimes, viewAny } from './engine.ts';
import { adjust, balanceOf } from './ledger.ts';
import { CAPABILITY } from './steps.ts';
import { setWorkState, works } from './works.ts';
import { STRIKES, restore, suspend } from './guard.ts';


/** The model's own price for one piece of a kind (one second for the kinds priced by the second). */
function ownPrice(deps: Deps, kind: string): number {
  const ask: Ask = { capability: CAPABILITY[kind], task: kind, prompt: '', refs: [], seconds: 1 };
  return deps.adapters[ask.capability].price(ask);
}

/** Puts the models chosen in the admin pages in place. Called once at start and after every change. */
export async function applyModels(deps: Deps): Promise<void> {
  for (const c of CAPABILITIES) {
    const named = deps.choices?.[c];
    if (!named) continue;
    const set = await deps.db.get<{ value: string }>('select value from video_settings where key = ?', 'model.' + c);
    const pick = set && named[set.value] ? set.value : Object.keys(named)[0];
    if (pick) deps.adapters[c] = named[pick];
  }
}

/** The three kinds of people who run the service. `super` is named in the configuration; the others are added by a super. */
export type Level = 'super' | 'ops' | 'finance';
export const LEVELS: Level[] = ['super', 'ops', 'finance'];

/** Which level a signed-in address has, if any. */
export async function levelOf(deps: Deps, email: string): Promise<Level | null> {
  const e = email.toLowerCase();
  if (deps.admins?.includes(e)) return 'super';
  const row = await deps.db.get<{ level: string }>('select level from video_admins where email = ?', e);
  return row && (row.level === 'ops' || row.level === 'finance') ? row.level : null;
}

/**
 * Who may do what, by the first word of the path. Reading and changing are separate: operations look after
 * people, work and shown films; finance looks after money; only a super touches prices, models and the staff.
 */
const MAY: Record<string, { read: Level[]; write: Level[] }> = {
  overview: { read: LEVELS, write: [] },
  dashboard: { read: LEVELS, write: [] },
  users: { read: LEVELS, write: ['super', 'finance'] },
  projects: { read: ['super', 'ops'], write: [] },
  jobs: { read: ['super', 'ops'], write: ['super', 'ops'] },
  works: { read: ['super', 'ops'], write: ['super', 'ops'] },
  blocks: { read: ['super', 'ops'], write: ['super', 'ops'] },
  spend: { read: ['super', 'finance'], write: [] },
  settings: { read: ['super'], write: [] },
  prices: { read: [], write: ['super'] },
  models: { read: [], write: ['super'] },
  admins: { read: ['super'], write: ['super'] },
  log: { read: ['super'], write: [] },
};
/** The parts of the admin pages a level can open. */
export const sees = (level: Level) => Object.keys(MAY).filter((k) => MAY[k]!.read.includes(level));

export async function admin(deps: Deps, who: { email: string; level: Level }, method: string, path: string, query: URLSearchParams, body: Record<string, unknown>): Promise<unknown> {
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  const get = method === 'GET';
  const post = method === 'POST';
  let m: RegExpMatchArray | null;
  const may = MAY[path.split('/')[0] ?? ''];
  if (!may || !(get ? may.read : post ? may.write : []).includes(who.level)) throw new Problem('not_allowed', 403);
  // Every change is written down before it is made: who, at which level, what, and with which values.
  if (post) await db.run('insert into video_admin_log (at, email, level, action, detail) values (?, ?, ?, ?, ?)', now.toISOString(), who.email, who.level, path, JSON.stringify(body).slice(0, 500));

  // The dashboard: one row per day (days as they are in Japan), plus what is going on now. Operations get the
  // people and the work, finance the money, a super both.
  if (get && path === 'dashboard') {
    const days = [7, 30, 90].includes(Number(query.get('days'))) ? Number(query.get('days')) : 30;
    const DAY = `substr(datetime(%, '+9 hours'), 1, 10)`;
    const day = (col: string) => DAY.replace('%', col);
    const today = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
    const first = new Date(Date.parse(today) - (days - 1) * 86400_000).toISOString().slice(0, 10);
    const since = new Date(Date.parse(first) - 9 * 3600_000).toISOString();
    const people = who.level !== 'finance';
    const money = who.level !== 'ops';
    const rows: Record<string, Record<string, number>> = {};
    for (let i = 0; i < days; i++) rows[new Date(Date.parse(first) + i * 86400_000).toISOString().slice(0, 10)] = {};
    const put = (list: { day: string; n: number; k?: string }[], name: string) => { for (const r of list) if (rows[r.day]) rows[r.day]![r.k ? name + '.' + r.k : name] = (rows[r.day]![r.k ? name + '.' + r.k : name] ?? 0) + Number(r.n); };
    const out: Record<string, unknown> = { days, people, money };
    if (people) {
      put(await db.all(`select ${day('created_at')} day, count(*) n from video_users where created_at >= ? group by 1`, since), 'joined');
      put(await db.all(`select ${day('created_at')} day, count(distinct user_id) n from video_jobs where created_at >= ? group by 1`, since), 'active');
      const jobs = await db.all<{ day: string; kind: string; status: string; n: number }>(`select ${day('j.created_at')} day, n.kind, j.status, count(*) n from video_jobs j join video_nodes n on n.id = j.node_id where j.created_at >= ? group by 1, 2, 3`, since);
      put(jobs.map((j) => ({ day: j.day, n: j.n, k: j.status === 'failed' ? 'failed' : (CAPABILITY[j.kind] ?? 'other') })), 'jobs');
      out.open = { queued: (await db.get<{ n: number }>(`select count(*) n from video_jobs where status = 'queued'`))?.n ?? 0, running: (await db.get<{ n: number }>(`select count(*) n from video_jobs where status = 'running'`))?.n ?? 0 };
      out.users = (await db.get<{ n: number }>('select count(*) n from video_users'))?.n ?? 0;
      // For growth: how many there were before the first day shown, and the newcomers of the last seven days against the seven before.
      const week = (back: number) => new Date(Date.parse(today) - 9 * 3600_000 - back * 86400_000).toISOString();
      const joinedIn = async (from: string, to: string) => (await db.get<{ n: number }>('select count(*) n from video_users where created_at >= ? and created_at < ?', from, to))?.n ?? 0;
      out.usersBefore = (await db.get<{ n: number }>('select count(*) n from video_users where created_at < ?', since))?.n ?? 0;
      out.week = { now: await joinedIn(week(6), week(-1)), before: await joinedIn(week(13), week(6)) };
      out.failed = await db.all(`select j.id, j.error, j.done_at, n.kind, p.id project_id, p.title project, u.email from video_jobs j join video_nodes n on n.id = j.node_id join video_projects p on p.id = n.project_id join video_users u on u.id = j.user_id
        where j.status = 'failed' order by j.done_at desc limit 10`);
    }
    if (money) {
      put(await db.all(`select ${day('created_at')} day, sum(amount - refunded) n from video_payments where created_at >= ? group by 1`, since), 'income');
      put(await db.all(`select ${day('created_at')} day, -sum(amount) n from video_ledger where kind = 'charge' and created_at >= ? group by 1`, since), 'used');
      put(await db.all(`select ${day('at')} day, sum(micro) n from video_spend where at >= ? group by 1`, since), 'cost');
      out.byModel = await db.all('select model, count(*) calls, sum(micro) micro from video_spend where at >= ? group by model order by micro desc', since);
      out.top = await db.all(`select u.id, u.email, -sum(l.amount) used from video_ledger l join video_users u on u.id = l.user_id where l.kind = 'charge' and l.created_at >= ? group by u.id, u.email order by used desc limit 10`, since);
      out.spend = deps.spend ? { limit: deps.spend.limit, spent: await deps.spend.spent() } : null;
    }
    out.rows = Object.entries(rows).map(([d, v]) => ({ day: d, ...v }));
    return out;
  }

  if (get && path === 'admins') {
    return { supers: deps.admins ?? [], others: await db.all('select email, level, added_by, added_at from video_admins order by added_at'), ips: deps.adminIps ?? [] };
  }
  if (post && path === 'admins') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 120 || deps.admins?.includes(email)) throw new Problem('bad_email');
    if (body.remove === true) { await db.run('delete from video_admins where email = ?', email); return { ok: true }; }
    if (body.level !== 'ops' && body.level !== 'finance') throw new Problem('bad_level');
    await db.run('insert into video_admins (email, level, added_by, added_at) values (?, ?, ?, ?) on conflict(email) do update set level = excluded.level, added_by = excluded.added_by, added_at = excluded.added_at', email, body.level, who.email, now.toISOString());
    return { ok: true };
  }
  if (get && path === 'log') return { rows: await db.all('select id, at, email, level, action, detail from video_admin_log order by id desc limit 500') };

  if (get && path === 'overview') {
    const since = new Date(now.getTime() - 86400_000).toISOString();
    const one = async (sql: string, ...p: string[]) => (await db.get<{ n: number }>(sql, ...p))?.n ?? 0;
    const made = await db.all<{ kind: string; n: number }>('select n.kind, count(*) n from video_versions v join video_nodes n on n.id = v.node_id where v.created_at >= ? group by n.kind', since);
    const by: Record<string, number> = {};
    for (const r of made) by[CAPABILITY[r.kind] ?? 'other'] = (by[CAPABILITY[r.kind] ?? 'other'] ?? 0) + r.n;
    return {
      users: await one('select count(*) n from video_users'),
      projects: await one('select count(*) n from video_projects'),
      day: { made: by, failed: await one(`select count(*) n from video_jobs where status = 'failed' and done_at >= ?`, since), projects: await one('select count(*) n from video_projects where created_at >= ?', since) },
      open: { queued: await one(`select count(*) n from video_jobs where status = 'queued'`), running: await one(`select count(*) n from video_jobs where status = 'running'`) },
      credits: {
        given: await one(`select coalesce(sum(amount), 0) n from video_ledger where amount > 0`),
        used: await one(`select coalesce(-sum(amount), 0) n from video_ledger where kind = 'charge'`),
        held: await one('select coalesce(sum(held), 0) n from video_ledger'),
      },
      spend: deps.spend ? { limit: deps.spend.limit, spent: await deps.spend.spent() } : null,
    };
  }

  if (get && path === 'works') return { works: await works(db, true) };
  if (post && (m = path.match(/^works\/([0-9a-f-]{36})$/))) { await setWorkState(db, m[1], body.state, now.toISOString()); return { ok: true }; }

  // What the content check stopped, and the accounts stopped because of it.
  if (get && path === 'blocks') {
    return {
      strikes: STRIKES,
      blocks: await db.all(`select b.id, b.user_id, u.email, b.project_id, p.title project, b.gate, b.kind, b.note, b.excerpt, b.counts, b.at
        from video_blocks b left join video_users u on u.id = b.user_id left join video_projects p on p.id = b.project_id order by b.id desc limit 500`),
      suspended: await db.all(`select s.user_id, u.email, s.reason, s.by, s.at, (select count(*) from video_blocks b where b.user_id = s.user_id) blocks
        from video_suspended s left join video_users u on u.id = s.user_id order by s.at desc`),
    };
  }
  if (post && (m = path.match(/^blocks\/([\w.:@-]{1,80})\/(restore|suspend)$/))) {
    if (!(await db.get('select 1 x from video_users where id = ?', m[1]))) throw new Problem('not_found', 404);
    if (m[2] === 'restore') await restore(db, m[1]);
    else {
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';
      if (note.length < 2) throw new Problem('bad_note');
      await suspend(db, m[1], note, who.email, now.toISOString());
    }
    return { ok: true };
  }

  if (get && path === 'users') {
    return { users: await db.all(`select u.id, u.email, u.name, u.created_at,
        (select count(*) from video_projects p where p.user_id = u.id) projects,
        (select coalesce(sum(amount), 0) from video_ledger l where l.user_id = u.id) balance,
        (select coalesce(sum(held), 0) from video_ledger l where l.user_id = u.id) held,
        (select count(*) from video_suspended s where s.user_id = u.id) suspended
      from video_users u order by u.created_at desc limit 500`) };
  }
  if ((m = path.match(/^users\/([\w.:@-]{1,80})(\/credits)?$/))) {
    const user = await db.get<{ id: string; email: string; name: string; created_at: string }>('select id, email, name, created_at from video_users where id = ?', m[1]);
    if (!user) throw new Problem('not_found', 404);
    if (post && m[2]) {
      const amount = Number(body.amount);
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';
      if (!Number.isInteger(amount) || !amount || Math.abs(amount) > 1_000_000_000) throw new Problem('bad_amount');
      if (note.length < 2) throw new Problem('bad_note');
      if (!(await adjust(db, user.id, amount, note, now.toISOString()))) throw new Problem('more_than_free', 409);
      return { balance: await balanceOf(db, user.id) };
    }
    if (get && !m[2]) {
      return {
        user, balance: await balanceOf(db, user.id),
        // A line of the ledger that belongs to a job also says what the job made.
        ledger: await db.all(`select l.id, l.kind, l.amount, l.held, l.note, l.created_at, n.kind node_kind, n.title node_title, p.title project
          from video_ledger l left join video_jobs j on j.id = l.job_id left join video_nodes n on n.id = j.node_id left join video_projects p on p.id = n.project_id
          where l.user_id = ? order by l.id desc limit 300`, user.id),
      };
    }
  }

  if (get && path === 'projects') {
    return { projects: await db.all(`select p.id, p.title, p.aspect, p.seconds, p.created_at, u.email,
        (select count(*) from video_nodes n where n.project_id = p.id) nodes,
        (select count(*) from video_nodes n where n.project_id = p.id and n.status = 'confirmed') confirmed,
        (select count(*) from video_nodes n where n.project_id = p.id and n.status in ('queued', 'running')) working,
        (select count(*) from video_nodes n where n.project_id = p.id and n.status = 'failed') failed,
        (select coalesce(sum(v.cost), 0) from video_versions v join video_nodes n on n.id = v.node_id where n.project_id = p.id) credits
      from video_projects p join video_users u on u.id = p.user_id order by p.created_at desc limit 500`) };
  }
  if (get && (m = path.match(/^projects\/([0-9a-f-]{36})$/))) return viewAny(deps, m[1]);

  if (get && path === 'jobs') {
    const which = query.get('status') ?? 'open';
    const where = which === 'open' ? `j.status in ('queued', 'running')` : which === 'failed' ? `j.status = 'failed'` : '1 = 1';
    return { jobs: await db.all(`select j.id, j.status, j.adapter, j.tries, j.held, j.error, j.note, j.created_at, j.done_at, n.kind, n.title, p.id project_id, p.title project, u.email
      from video_jobs j join video_nodes n on n.id = j.node_id join video_projects p on p.id = n.project_id join video_users u on u.id = j.user_id
      where ${where} order by j.created_at desc limit 300`) };
  }
  if (post && (m = path.match(/^jobs\/([0-9a-f-]{36})\/cancel$/))) { await cancelJob(deps, m[1]); return { ok: true }; }

  if (get && path === 'settings') {
    const rows = await db.all<{ key: string; value: string }>('select key, value from video_settings');
    const set = new Map(rows.map((r) => [r.key, r.value]));
    return {
      prices: Object.keys(CAPABILITY).map((kind) => ({ kind, capability: CAPABILITY[kind], perSecond: PER_SECOND.includes(kind), own: ownPrice(deps, kind), set: set.has('price.' + kind) ? Number(set.get('price.' + kind)) : null })),
      models: CAPABILITIES.map((c) => ({ capability: c, absent: !!deps.absent?.includes(c), current: deps.adapters[c].name, choices: Object.keys(deps.choices?.[c] ?? {}), chosen: Object.entries(deps.choices?.[c] ?? {}).find(([, a]) => a === deps.adapters[c])?.[0] ?? null })),
      hd: { offered: !!deps.adapters.video.hd, times: await hdTimes(deps), own: HD_TIMES, set: set.has('price.hd_times') },
      spend: deps.spend ? { limit: deps.spend.limit, spent: await deps.spend.spent() } : null,
    };
  }
  if (post && path === 'prices/hd') {
    if (body.times === null || body.times === '') { await db.run('delete from video_settings where key = ?', 'price.hd_times'); return { ok: true }; }
    const times = Number(body.times);
    if (!Number.isFinite(times) || times < 1 || times > 20) throw new Problem('bad_amount');
    await db.run('insert into video_settings (key, value) values (?, ?) on conflict(key) do update set value = excluded.value', 'price.hd_times', String(Math.round(times * 100) / 100));
    return { ok: true };
  }
  if (post && path === 'prices') {
    const kind = String(body.kind ?? '');
    if (!(kind in CAPABILITY)) throw new Problem('bad_kind');
    if (body.value === null || body.value === '') {
      await db.run('delete from video_settings where key = ?', 'price.' + kind);
    } else {
      const value = Number(body.value);
      if (!Number.isInteger(value) || value < 0 || value > 100_000_000) throw new Problem('bad_amount');
      await db.run('insert into video_settings (key, value) values (?, ?) on conflict(key) do update set value = excluded.value', 'price.' + kind, String(value));
    }
    return { ok: true };
  }
  if (post && path === 'models') {
    const c = String(body.capability ?? '') as Capability;
    const name = String(body.name ?? '');
    if (!deps.choices?.[c]?.[name]) throw new Problem('bad_model');
    // Work that is with the old model right now is asked about at the new one, is not known there, and is handed out again.
    await db.run('insert into video_settings (key, value) values (?, ?) on conflict(key) do update set value = excluded.value', 'model.' + c, name);
    await applyModels(deps);
    return { ok: true };
  }

  if (get && path === 'spend') {
    return {
      rows: await db.all('select id, at, what, model, micro from video_spend order by id desc limit 500'),
      byModel: await db.all('select model, count(*) calls, sum(micro) micro from video_spend group by model order by micro desc'),
      spend: deps.spend ? { limit: deps.spend.limit, spent: await deps.spend.spent() } : null,
    };
  }

  throw new Problem('not_found', 404);
}
