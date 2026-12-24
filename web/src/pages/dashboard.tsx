// The first admin page: what happened day by day, drawn as charts, and what is going on now.
// Operations see the people and the work, finance the money, a super admin both (the server decides).

import { useEffect, useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, money } from '../api';
import { useT, type Key } from '../i18n';
import { Link } from '../router';
import { cx } from '../ui';

// Series colours in a fixed order, checked for colour-blind separation on the dark surface. Red is kept for failures.
const C = { blue: '#338ced', orange: '#e76624', aqua: '#00a888', yellow: '#d28e05', magenta: '#e24d8b', bad: '#dc3c3d' };
const GRID = '#303030';
const INK = '#9a9aa8';

interface Day { day: string; joined?: number; active?: number; income?: number; used?: number; cost?: number; [k: string]: number | string | undefined }
interface Data {
  days: number; people: boolean; money: boolean; rows: Day[];
  users?: number; usersBefore?: number; week?: { now: number; before: number }; open?: { queued: number; running: number };
  failed?: { id: string; error: string | null; done_at: string | null; kind: string; project_id: string; project: string; email: string }[];
  byModel?: { model: string; calls: number; micro: number }[];
  top?: { id: string; email: string; used: number }[];
  spend?: { limit: number; spent: number } | null;
}

const usd = (micro: number) => '$' + (micro / 1_000_000).toFixed(2);
const short = (day: string) => day.slice(5).replace('-', '/');
/** Growth against what there was before, as a signed percentage; a dash when there was nothing to compare with. */
const rate = (more: number, base: number) => (base > 0 ? `${more >= 0 ? '+' : ''}${((more / base) * 100).toFixed(1)}%` : '—');

function Card({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return <section className={cx('rounded-2xl border border-line bg-card p-4', className)}><h2 className="mb-3 text-sm font-medium text-dim">{title}</h2>{children}</section>;
}

/** One number for today, with how it moved against yesterday. `down` marks numbers where less is better. */
function Stat({ label, now, before, show = String, down, more }: { label: string; now: number; before: number; show?: (n: number) => string; down?: boolean; more?: string }) {
  const { t } = useT();
  const diff = now - before;
  const good = down ? diff < 0 : diff > 0;
  return (
    <div className="rounded-2xl border border-line bg-card px-4 py-3">
      <div className="text-xs text-dim">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{show(now)}</div>
      <div className={cx('mt-0.5 text-xs tabular-nums', diff === 0 ? 'text-mute' : good ? 'text-ok' : 'text-err')}>
        {diff === 0 ? t('dash.same') : `${diff > 0 ? '▲' : '▼'} ${show(Math.abs(diff))} ${t('dash.vsYesterday')}`}
      </div>
      {more && <div className="mt-0.5 text-xs text-mute tabular-nums">{more}</div>}
    </div>
  );
}

const tip = { contentStyle: { background: '#1c1c26', border: '1px solid #33334a', borderRadius: 12, fontSize: 12 }, labelStyle: { color: '#e6e6f0', marginBottom: 4 }, itemStyle: { color: '#e6e6f0', padding: 0 }, cursor: { fill: 'rgba(255,255,255,0.05)', stroke: '#55556a' } };
const axis = { tick: { fill: INK, fontSize: 11 }, tickLine: false, axisLine: { stroke: '#474747' } };

export function Dashboard() {
  const { t } = useT();
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { void api<Data>('/admin/dashboard?days=' + days).then((d) => { setData(d); setError(''); }, () => setError(t('err.other', { code: 'dashboard' }))); }, [days, t]);
  if (!data) return <p className="text-sm text-err">{error}</p>;
  const rows = data.rows.map((r) => ({ ...r, label: short(r.day) }));
  const today = data.rows.at(-1) ?? { day: '' };
  const before = data.rows.at(-2) ?? { day: '' };
  const n = (r: Day, k: string) => Number(r[k] ?? 0);
  const KINDS = [['jobs.text', C.blue], ['jobs.image', C.orange], ['jobs.video', C.aqua], ['jobs.sound', C.yellow], ['jobs.compose', C.magenta]] as const;
  const made = (r: Day) => KINDS.reduce((sum, [k]) => sum + n(r, k), 0);
  const most = Math.max(1, ...(data.byModel ?? []).map((m) => m.micro));
  const every = Math.max(0, Math.ceil(rows.length / 10) - 1);
  // People in all at the end of each day: those from before the first day shown plus each day's newcomers.
  const grew = data.rows.reduce((sum, r) => sum + n(r, 'joined'), 0);
  let sofar = data.usersBefore ?? 0;
  const totals = rows.map((r) => ({ label: r.label, total: (sofar += n(r, 'joined')) }));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">{t('admin.overview')}</h1>
        <div className="flex items-center gap-3">
          {data.open && <span className="text-xs text-dim">{t('dash.open', { queued: data.open.queued, running: data.open.running })}</span>}
          <div className="flex rounded-full bg-soft p-0.5" role="group" aria-label={t('dash.range')}>
            {[7, 30, 90].map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} className={cx('h-8 rounded-full px-3 text-xs', days === d ? 'bg-pri text-pri-ink' : 'text-dim hover:text-ink')}>{t('dash.days', { n: d })}</button>)}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
        {data.people && <>
          <div className="rounded-2xl border border-line bg-card px-4 py-3">
            <div className="text-xs text-dim">{t('dash.total')}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{data.users ?? 0}</div>
            <div className={cx('mt-0.5 text-xs tabular-nums', grew > 0 ? 'text-ok' : 'text-mute')}>{t('dash.grew', { days: data.days, n: grew, rate: rate(grew, data.usersBefore ?? 0) })}</div>
          </div>
          <Stat label={t('dash.joined')} now={n(today, 'joined')} before={n(before, 'joined')} more={t('dash.week', { now: data.week?.now ?? 0, rate: rate((data.week?.now ?? 0) - (data.week?.before ?? 0), data.week?.before ?? 0) })} />
          <Stat label={t('dash.active')} now={n(today, 'active')} before={n(before, 'active')} />
          <Stat label={t('dash.made')} now={made(today)} before={made(before)} />
          <Stat label={t('dash.failed')} now={n(today, 'jobs.failed')} before={n(before, 'jobs.failed')} down />
        </>}
        {data.money && <>
          <Stat label={t('dash.income')} now={n(today, 'income')} before={n(before, 'income')} show={usd} />
          <Stat label={t('dash.cost')} now={n(today, 'cost')} before={n(before, 'cost')} show={usd} down />
        </>}
      </div>
      {data.money && (
        <Card title={t('dash.moneyChart')}>
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" interval={every} {...axis} />
              <YAxis width={56} tickFormatter={(v: number) => '$' + (v / 1_000_000).toFixed(v >= 10_000_000 ? 0 : 2)} {...axis} axisLine={false} />
              <Tooltip {...tip} formatter={(v) => usd(Number(v))} />
              <Legend iconType="plainline" wrapperStyle={{ fontSize: 12, color: INK }} />
              <Line type="monotone" dataKey={(r: Day) => n(r, 'income')} name={t('dash.income')} stroke={C.blue} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: '#17171f', strokeWidth: 2 }} />
              <Line type="monotone" dataKey={(r: Day) => n(r, 'used')} name={t('dash.used')} stroke={C.orange} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: '#17171f', strokeWidth: 2 }} />
              <Line type="monotone" dataKey={(r: Day) => n(r, 'cost')} name={t('dash.cost')} stroke={C.aqua} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: '#17171f', strokeWidth: 2 }} />
            </LineChart>
          </ResponsiveContainer>
        </Card>
      )}
      {data.people && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={t('dash.totalChart')} className="lg:col-span-2">
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={totals} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="label" interval={every} {...axis} />
                <YAxis width={40} allowDecimals={false} domain={['auto', 'auto']} {...axis} axisLine={false} />
                <Tooltip {...tip} />
                <Line type="monotone" dataKey="total" name={t('dash.total')} stroke={C.blue} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: '#17171f', strokeWidth: 2 }} />
              </LineChart>
            </ResponsiveContainer>
          </Card>
          <Card title={t('dash.usersChart', { n: data.users ?? 0 })}>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={2}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="label" interval={every} {...axis} />
                <YAxis width={32} allowDecimals={false} {...axis} axisLine={false} />
                <Tooltip {...tip} />
                <Legend iconType="square" wrapperStyle={{ fontSize: 12, color: INK }} />
                <Bar dataKey={(r: Day) => n(r, 'joined')} name={t('dash.joined')} fill={C.blue} radius={[4, 4, 0, 0]} maxBarSize={18} />
                <Bar dataKey={(r: Day) => n(r, 'active')} name={t('dash.active')} fill={C.orange} radius={[4, 4, 0, 0]} maxBarSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </Card>
          <Card title={t('dash.jobsChart')}>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="label" interval={every} {...axis} />
                <YAxis width={32} allowDecimals={false} {...axis} axisLine={false} />
                <Tooltip {...tip} />
                <Legend iconType="square" wrapperStyle={{ fontSize: 12, color: INK }} />
                {KINDS.map(([k, color]) => <Bar key={k} stackId="made" dataKey={(r: Day) => n(r, k)} name={t(('dash.' + k) as Key)} fill={color} stroke="#17171f" strokeWidth={1} maxBarSize={22} />)}
                <Bar stackId="made" dataKey={(r: Day) => n(r, 'jobs.failed')} name={t('dash.failed')} fill={C.bad} stroke="#17171f" strokeWidth={1} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </Card>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {data.money && (
          <Card title={t('dash.byModel')}>
            {data.byModel?.length ? (
              <ul className="space-y-2.5">
                {data.byModel.map((m) => (
                  <li key={m.model} className="text-sm">
                    <div className="flex justify-between gap-3"><span className="truncate">{m.model}</span><span className="shrink-0 tabular-nums">{usd(m.micro)} <span className="text-xs text-mute">· {t('dash.calls', { n: m.calls })}</span></span></div>
                    <div className="mt-1 h-2 rounded-full bg-soft"><div className="h-2 rounded-full" style={{ width: `${Math.max(2, (m.micro / most) * 100)}%`, background: C.blue }} /></div>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-mute">{t('admin.none')}</p>}
            {data.spend && <p className="mt-3 text-xs text-mute">{t('admin.limit', { limit: (data.spend.limit / 1_000_000).toFixed(2), left: (Math.max(0, data.spend.limit - data.spend.spent) / 1_000_000).toFixed(2) })}</p>}
          </Card>
        )}
        {data.money && (
          <Card title={t('dash.top')}>
            {data.top?.length ? (
              <ol className="space-y-1.5 text-sm">
                {data.top.map((u, i) => <li key={u.id} className="flex items-center justify-between gap-3"><span className="flex min-w-0 items-center gap-2"><span className="w-5 text-xs text-mute tabular-nums">{i + 1}</span><Link to={'/admin/users/' + encodeURIComponent(u.id)} className="truncate hover:underline">{u.email}</Link></span><span className="tabular-nums">{money(u.used)}</span></li>)}
              </ol>
            ) : <p className="text-sm text-mute">{t('admin.none')}</p>}
          </Card>
        )}
        {data.people && (
          <Card title={t('dash.lastFailed')} className={data.money ? 'lg:col-span-2' : 'lg:col-span-2'}>
            {data.failed?.length ? (
              <ul className="divide-y divide-line text-sm">
                {data.failed.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
                    <span className="w-36 shrink-0 text-xs text-mute tabular-nums">{f.done_at ? new Date(f.done_at).toLocaleString() : ''}</span>
                    <span className="w-48 shrink-0 truncate">{f.email}</span>
                    <span className="min-w-0 flex-1 truncate text-dim">{f.project} · {f.kind}</span>
                    <span className="w-full truncate text-xs text-err sm:w-auto sm:max-w-[40%]">{f.error}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-mute">{t('admin.none')}</p>}
          </Card>
        )}
      </div>
    </div>
  );
}
