// The pages for the people who run the service: who uses it, what is being made, what failed, what it
// cost, and the prices. The server answers these calls only for an address on its admin list.

import { ArrowDown, ArrowUp } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { DOLLAR, api, money, type ProjectView, type Work as ShownWork } from '../api';
import { useT, type Key, type T } from '../i18n';
import { errorText } from '../main';
import { Link, match, useLocationKey, usePath } from '../router';
import { Button, Pill, cx, inputClass, type Tone } from '../ui';
import { Dashboard } from './dashboard';
import { Table } from './table';
import { Picture, ScriptText, TONE } from './project';

const TABS = ['overview', 'users', 'work', 'works', 'blocks', 'payments', 'spend', 'models', 'settings', 'site', 'admins', 'log'] as const;
const usd = (micro: number) => (micro / 1_000_000).toFixed(micro < 10_000_000 ? 3 : 2);
/** The name of a kind of node without the place for a title. */
const bare = (name: string) => name.replace(/^[\s・·]+|[\s・·]+$/g, '');
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '');

/** Loads one admin address, again whenever `again()` is called. */
function useLoad<R>(path: string): { data: R | null; error: string; again: () => void } {
  const { t, has } = useT();
  const [data, setData] = useState<R | null>(null);
  const [error, setError] = useState('');
  const again = useCallback(() => { void api<R>('/admin/' + path).then((d) => { setData(d); setError(''); }, (e) => setError(errorText(e, t, has))); }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); again(); }, [again]);
  return { data, error, again };
}

function Tile({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-card p-4">
      <div className="text-xs text-dim">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
      {sub && <div className="mt-1 text-xs text-mute">{sub}</div>}
    </div>
  );
}

const H = ({ children }: { children: ReactNode }) => <h2 className="mt-8 mb-3 text-sm font-semibold text-dim first:mt-0">{children}</h2>;

interface SpendNow { limit: number; spent: number }
function SpendLine({ spend, t }: { spend: SpendNow | null; t: T }) {
  if (!spend) return <>{t('admin.noSpend')}</>;
  return <>{t('admin.limit', { limit: usd(spend.limit), left: usd(Math.max(0, spend.limit - spend.spent)) })}</>;
}

interface UserLine { id: string; email: string; name: string; created_at: string; projects: number; balance: number; held: number }
/** Every finished film: which of them everyone gets to see on the public pages. */
function Works() {
  const { t, has } = useT();
  const { data, error, again } = useLoad<{ works: ShownWork[] }>('works');
  const [fault, setFault] = useState('');
  if (!data) return <p className="text-sm text-err">{error}</p>;
  const set = async (id: string, state: string) => { try { await api('/admin/works/' + id, { state }); setFault(''); } catch (e) { setFault(errorText(e, t, has)); } again(); };
  // The shown films in the order of the public pages; moving one swaps it with its neighbour.
  const shown = data.works.filter((k) => k.state === 'shown').map((k) => k.id);
  const move = async (id: string, by: number) => {
    const at = shown.indexOf(id), to = at + by;
    if (at < 0 || to < 0 || to >= shown.length) return;
    const ids = [...shown];
    [ids[at], ids[to]] = [ids[to]!, ids[at]!];
    try { await api('/admin/works/order', { ids }); setFault(''); } catch (e) { setFault(errorText(e, t, has)); }
    again();
  };
  return (
    <>
      <p className="mb-4 text-sm text-dim">{t('admin.worksAbout')}</p>
      {fault && <p className="mb-3 text-sm text-err">{fault}</p>}
      {!data.works.length && <p className="py-6 text-sm text-mute">{t('admin.worksNone')}</p>}
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {data.works.map((k) => (
          <li key={k.id} className="overflow-hidden rounded-xl border border-line bg-card">
            <video src={k.film} poster={k.cover ?? undefined} controls preload="none" className="aspect-video w-full bg-black" />
            <div className="p-3">
              <div className="flex items-center gap-2"><Pill tone={k.state === 'shown' ? 'ok' : 'neutral'}>{t(k.state === 'shown' ? 'pub.state.shown' : 'pub.state.none')}</Pill><span className="truncate text-xs text-mute">{k.by} · {when(k.at)}</span></div>
              <p className="mt-2 line-clamp-2 text-sm">{k.idea}</p>
              <p className="mt-1 truncate text-xs text-mute">{k.seconds}s · {k.aspect} · {k.style}</p>
              <div className="mt-3 flex gap-2">
                {k.state === 'shown'
                  ? <>
                      <Button size="sm" onClick={() => void set(k.id, 'none')}>{t('admin.worksHide')}</Button>
                      <Button size="sm" disabled={shown.indexOf(k.id) === 0} onClick={() => void move(k.id, -1)} aria-label={t('admin.worksEarlier')} title={t('admin.worksEarlier')}><ArrowUp size={14} /></Button>
                      <Button size="sm" disabled={shown.indexOf(k.id) === shown.length - 1} onClick={() => void move(k.id, 1)} aria-label={t('admin.worksLater')} title={t('admin.worksLater')}><ArrowDown size={14} /></Button>
                    </>
                  : <Button size="sm" kind="primary" onClick={() => void set(k.id, 'shown')}>{t('admin.worksShow')}</Button>}
                <Link to={'/admin/projects/' + k.id} className="ml-auto self-center text-xs text-dim hover:text-ink">{t('admin.worksOpen')}</Link>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function Users() {
  const { t } = useT();
  const { data, error } = useLoad<{ users: UserLine[] }>('users');
  if (!data) return <p className="text-sm text-err">{error}</p>;
  return (
    <Table empty={t('admin.none')} head={[t('admin.email'), t('admin.joined'), t('admin.projects'), t('admin.balance'), t('admin.held'), '']}
      rows={data.users.map((u) => [u.email, when(u.created_at), u.projects, money(u.balance), money(u.held), <Link key="o" to={'/admin/users/' + encodeURIComponent(u.id)} className="text-pri hover:underline">{t('admin.open')}</Link>])} />
  );
}

interface LedgerLine { id: number; kind: string; amount: number; held: number; note: string; created_at: string; node_kind: string | null; node_title: string | null; project: string | null }
function User({ id, pays, guards }: { id: string; pays: boolean; guards: boolean }) {
  const { t, has } = useT();
  const { data, error, again } = useLoad<{ user: UserLine; balance: { balance: number; held: number; free: number }; suspended: { reason: string; by: string; at: string } | null; ledger: LedgerLine[] }>('users/' + encodeURIComponent(id));
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const [why, setWhy] = useState('');
  if (!data) return <p className="text-sm text-err">{error}</p>;
  const apply = async () => {
    setProblem('');
    try { await api(`/admin/users/${encodeURIComponent(id)}/credits`, { amount: Math.round(Number(amount) * DOLLAR), note }); setAmount(''); setNote(''); again(); } catch (e) { setProblem(errorText(e, t, has)); }
  };
  const signed = (n: number) => (n > 0 ? '+' : '') + money(n);
  const stop = async (on: boolean) => {
    setProblem('');
    try { await api(`/admin/blocks/${encodeURIComponent(id)}/${on ? 'suspend' : 'restore'}`, on ? { note: why } : {}); setWhy(''); } catch (e) { setProblem(errorText(e, t, has)); }
    again();
  };
  const reason = (r: string) => (has('admin.stopped.' + r) ? t(('admin.stopped.' + r) as Key) : r);
  return (
    <>
      <Link to="/admin?tab=users" className="text-xs text-mute hover:text-ink">← {t('admin.users')}</Link>
      <h1 className="mt-1 text-lg font-semibold">{data.user.email}</h1>
      <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3">
        <Tile label={t('admin.balance')} value={money(data.balance.balance)} />
        <Tile label={t('admin.held')} value={money(data.balance.held)} />
        <Tile label={t('admin.free')} value={money(data.balance.free)} />
      </div>
      <H>{t('admin.account')}</H>
      {data.suspended ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Pill tone="err">{t('admin.stoppedNow')}</Pill>
          <span className="text-dim">{reason(data.suspended.reason)} · {data.suspended.by} · {when(data.suspended.at)}</span>
          {guards && <Button size="sm" onClick={() => void stop(false)}>{t('admin.restore')}</Button>}
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void stop(true); }} className="flex flex-wrap items-center gap-2 text-sm">
          <Pill tone="ok">{t('admin.activeNow')}</Pill>
          {guards && <>
            <input className={cx(inputClass, 'w-72')} value={why} onChange={(e) => setWhy(e.target.value)} maxLength={200} placeholder={t('admin.stopWhy')} aria-label={t('admin.stopWhy')} />
            <Button type="submit" disabled={why.trim().length < 2}>{t('admin.stop')}</Button>
          </>}
        </form>
      )}
      {!pays && problem && <p className="mt-2 text-sm text-err">{problem}</p>}
      {pays && <>
      <H>{t('admin.adjust')}</H>
      <form onSubmit={(e) => { e.preventDefault(); void apply(); }} className="flex flex-wrap items-center gap-2">
        <input className={cx(inputClass, 'w-56')} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={t('admin.amount')} aria-label={t('admin.amount')} />
        <input className={cx(inputClass, 'w-72')} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder={t('admin.note')} aria-label={t('admin.note')} />
        <Button kind="primary" type="submit" disabled={!Number(amount) || note.trim().length < 2}>{t('admin.apply')}</Button>
        {problem && <span className="text-sm text-err">{problem}</span>}
      </form>
      </>}
      <H>{t('admin.ledger')}</H>
      <Table empty={t('admin.none')} head={[t('admin.when'), t('admin.what'), t('admin.change'), t('admin.heldChange'), '']}
        rows={data.ledger.map((l) => [
          when(l.created_at), has('ledger.' + l.kind) ? t(('ledger.' + l.kind) as Key) : l.kind,
          l.amount ? <span className={l.amount > 0 ? 'text-ok' : ''}>{signed(l.amount)}</span> : '', l.held ? signed(l.held) : '',
          <span key="n" className="text-dim">{l.note || (l.node_kind ? `${l.project ?? ''} · ${t(('kind.' + l.node_kind) as Key, { title: l.node_title ?? '' })}` : '')}</span>,
        ])} />
    </>
  );
}

interface ProjectRow { id: string; title: string; aspect: string; seconds: number; created_at: string; email: string; nodes: number; confirmed: number; working: number; failed: number; credits: number }
interface JobRow { id: string; status: string; adapter: string; tries: number; held: number; error: string | null; note: string; created_at: string; done_at: string | null; kind: string; title: string; project_id: string; project: string; email: string }
const JOB_TONE: Record<string, Tone> = { queued: 'warn', running: 'warn', done: 'ok', failed: 'err' };

function Work() {
  const { t, has } = useT();
  const [which, setWhich] = useState<'open' | 'failed' | 'all'>('open');
  const projects = useLoad<{ projects: ProjectRow[] }>('projects');
  const jobs = useLoad<{ jobs: JobRow[] }>('jobs?status=' + which);
  const [problem, setProblem] = useState('');
  // Jobs move by themselves, so the list is asked for again every few seconds.
  useEffect(() => { const timer = setInterval(jobs.again, 3000); return () => clearInterval(timer); }, [jobs.again]);
  const cancel = async (id: string) => { setProblem(''); try { await api(`/admin/jobs/${id}/cancel`, {}); } catch (e) { setProblem(errorText(e, t, has)); } jobs.again(); };
  const retry = async (id: string) => { setProblem(''); try { await api(`/admin/jobs/${id}/retry`, {}); } catch (e) { setProblem(errorText(e, t, has)); } jobs.again(); };
  return (
    <>
      <H>{t('admin.jobs')}</H>
      <div className="mb-3 flex items-center gap-3">
        <div className="flex rounded-full bg-soft p-0.5">
          {(['open', 'failed', 'all'] as const).map((w) => <button key={w} type="button" onClick={() => setWhich(w)} className={cx('h-8 rounded-full px-3 text-xs', which === w ? 'bg-pri text-pri-ink' : 'text-dim hover:text-ink')}>{t(('admin.jobs.' + w) as Key)}</button>)}
        </div>
        {problem && <span className="text-sm text-err">{problem}</span>}
      </div>
      <Table empty={t('admin.none')} head={[t('admin.when'), t('admin.owner'), t('admin.title'), t('admin.what'), t('admin.model'), t('admin.state'), t('admin.tries'), t('admin.credits'), t('admin.error'), '']}
        rows={(jobs.data?.jobs ?? []).map((j) => [
          when(j.created_at), j.email, <Link key="p" to={'/admin/projects/' + j.project_id} className="text-pri hover:underline">{j.project}</Link>,
          t(('kind.' + j.kind) as Key, { title: j.title }), j.adapter,
          <Pill key="s" tone={JOB_TONE[j.status] ?? 'neutral'}>{has('job.' + j.status) ? t(('job.' + j.status) as Key) : j.status}</Pill>,
          j.tries, money(j.held), <span key="e" className="text-err">{j.error ?? ''}</span>,
          j.status === 'queued' ? <Button key="c" size="sm" onClick={() => void cancel(j.id)}>{t('admin.cancel')}</Button>
            : j.status === 'failed' && j.error !== 'cancelled' ? <Button key="r" size="sm" onClick={() => void retry(j.id)} title={t('admin.retryHint')}>{t('admin.retry')}</Button> : '',
        ])} />
      <H>{t('admin.projects')}</H>
      <Table empty={t('admin.none')} head={[t('admin.when'), t('admin.owner'), t('admin.title'), t('admin.progress'), t('admin.running'), t('admin.failed'), t('admin.credits')]}
        rows={(projects.data?.projects ?? []).map((p) => [
          when(p.created_at), p.email, <Link key="p" to={'/admin/projects/' + p.id} className="text-pri hover:underline">{p.title}</Link>,
          `${p.confirmed} / ${p.nodes}`, p.working || '', p.failed ? <span className="text-err">{p.failed}</span> : '', money(p.credits),
        ])} />
      {(projects.error || jobs.error) && <p className="mt-3 text-sm text-err">{projects.error || jobs.error}</p>}
    </>
  );
}

/** One project as its owner sees it: every node with its current version. Nothing can be changed from here. */
function Project({ id }: { id: string }) {
  const { t, has } = useT();
  const { data, error } = useLoad<ProjectView>('projects/' + id);
  if (!data) return <p className="text-sm text-err">{error}</p>;
  const steps = [...new Set(data.nodes.map((n) => n.step))];
  return (
    <>
      <Link to="/admin?tab=work" className="text-xs text-mute hover:text-ink">← {t('admin.work')}</Link>
      <h1 className="mt-1 text-lg font-semibold">{data.project.title}</h1>
      <p className="text-xs text-mute">{data.project.style} · {data.project.aspect} · {data.project.seconds}s · {data.project.idea}</p>
      <p className="mt-2 text-xs text-dim">{t('admin.readOnly')}</p>
      {steps.map((step) => (
        <section key={step}>
          <H>{has('step.' + step) ? t(('step.' + step) as Key) : step}</H>
          <div className={cx('grid gap-3', step === 'script' || step === 'final' ? 'grid-cols-1' : 'grid-cols-[repeat(auto-fill,minmax(230px,1fr))]')}>
            {data.nodes.filter((n) => n.step === step).map((n) => (
              <div key={n.id} className="flex flex-col gap-2 rounded-xl border border-line bg-card p-3">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{t(('kind.' + n.kind) as Key, { title: n.title })}</span>
                  <Pill tone={TONE[n.status]}>{t(('status.' + n.status) as Key)}</Pill>
                </div>
                {n.version && (n.kind === 'script' ? <ScriptText data={n.version.data} /> : <Picture version={n.version} wide={n.kind === 'final'} />)}
                {n.version && <div className="text-xs text-mute">{t('node.version', { n: n.version.n, cost: money(n.version.cost) })} · {n.version.model}</div>}
                {n.version?.note && <div className="text-xs text-dim">{n.version.note}</div>}
                {n.error && <p className="text-xs text-err">{n.error}</p>}
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

interface Settings {
  prices: { kind: string; capability: string; perSecond: boolean; own: number; set: number | null }[];
  hd?: { offered: boolean; times: number; own: number; set: boolean };
  topups: { amounts: number[]; own: number[]; min: number; max: number };
  backup: { at: string; tables: number; rows: number } | null;
  limits?: { name: string; own: number; seconds: number; max: number; set: boolean }[];
  spend: SpendNow | null;
}
function SettingsTab() {
  const { t, has } = useT();
  const { data, error, again } = useLoad<Settings>('settings');
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  // What is typed for the HD price and not saved yet; null = nothing typed.
  const [hd, setHd] = useState<string | null>(null);
  const [tops, setTops] = useState<string | null>(null);
  const [caps, setCaps] = useState<Record<string, string>>({});
  if (!data) return <p className="text-sm text-err">{error}</p>;
  const topList = (tops ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
  const topsOk = tops === '' || (topList.length > 0 && topList.length <= 8 && new Set(topList).size === topList.length && topList.every((n) => Number.isInteger(n) && n >= data.topups.min && n <= data.topups.max));
  const send = async (path: string, body: unknown) => { setProblem(''); try { await api('/admin/' + path, body); } catch (e) { setProblem(errorText(e, t, has)); } again(); };
  const dollars = (micro: number) => String(micro / DOLLAR);
  const shown = (p: Settings['prices'][number]) => typed[p.kind] ?? (p.set === null ? '' : dollars(p.set));
  return (
    <>
      <H>{t('admin.prices')}</H>
      <p className="mb-3 text-xs text-mute">{t('admin.pricesHint')}</p>
      {problem && <p className="mb-2 text-sm text-err">{problem}</p>}
      <Table empty={t('admin.none')} head={[t('admin.kind'), '', t('admin.own'), t('admin.set'), '']}
        rows={data.prices.map((p) => [
          bare(t(('kind.' + p.kind) as Key, { title: '' })), <span key="u" className="text-xs text-mute">{t(p.perSecond ? 'admin.perSecond' : 'admin.perPiece')}</span>, money(p.own),
          <input key="i" className={cx(inputClass, 'h-8 w-24 py-1')} inputMode="decimal" value={shown(p)} placeholder={dollars(p.own)} aria-label={t('admin.set')} onChange={(e) => setTyped({ ...typed, [p.kind]: e.target.value.replace(/[^\d.]/g, '') })} />,
          <Button key="s" size="sm" disabled={shown(p) === (p.set === null ? '' : dollars(p.set)) || (shown(p) !== '' && !Number.isFinite(Number(shown(p))))} onClick={() => { const v = shown(p); setTyped(({ [p.kind]: _, ...rest }) => rest); void send('prices', { kind: p.kind, value: v === '' ? null : Math.round(Number(v) * DOLLAR) }); }}>{t('admin.save')}</Button>,
        ])} />
      {data.hd?.offered && (
        <>
          <H>{t('admin.hd')}</H>
          <p className="mb-3 text-xs text-mute">{t('admin.hdHint', { n: data.hd.own })}</p>
          <div className="flex items-center gap-2 text-sm">
            <input className={cx(inputClass, 'h-8 w-24 py-1')} inputMode="decimal" value={hd ?? (data.hd.set ? String(data.hd.times) : '')} placeholder={String(data.hd.own)} aria-label={t('admin.hd')} onChange={(e) => setHd(e.target.value.replace(/[^\d.]/g, ''))} />
            <span className="text-dim">{t('admin.hdTimes')}</span>
            <Button size="sm" disabled={hd === null || (hd !== '' && !(Number(hd) >= 1 && Number(hd) <= 20))} onClick={() => { const v = hd; setHd(null); void send('prices/hd', { times: v === '' ? null : Number(v) }); }}>{t('admin.save')}</Button>
          </div>
        </>
      )}
      <H>{t('admin.topups')}</H>
      <p className="mb-3 text-xs text-mute">{t('admin.topupsHint', { own: data.topups.own.join(', '), min: data.topups.min, max: data.topups.max })}</p>
      <div className="flex items-center gap-2 text-sm">
        <input className={cx(inputClass, 'h-8 w-56 py-1')} value={tops ?? data.topups.amounts.join(', ')} aria-label={t('admin.topups')} onChange={(e) => setTops(e.target.value.replace(/[^\d\s,]/g, ''))} />
        <span className="text-dim">USD</span>
        <Button size="sm" disabled={tops === null || !topsOk} onClick={() => { const v = tops; setTops(null); void send('prices/topups', { amounts: v === '' ? null : topList }); }}>{t('admin.save')}</Button>
      </div>
      {data.limits && (
        <>
          <H>{t('admin.limits')}</H>
          <p className="mb-3 text-xs text-mute">{t('admin.limitsHint')}</p>
          <Table empty={t('admin.none')} head={[t('admin.kind'), '', t('admin.set'), '']}
            rows={data.limits.map((l) => {
              const now = caps[l.name] ?? (l.set ? String(l.max) : '');
              return [
                t(('admin.limit.' + l.name) as Key), <span key="u" className="text-xs text-mute">{t('admin.limitPer', { n: Math.round(l.seconds / 60) })} · {t('admin.limitStd', { n: l.own })}</span>,
                <input key="i" className={cx(inputClass, 'h-8 w-24 py-1')} inputMode="numeric" value={now} placeholder={String(l.own)} aria-label={t('admin.set')} onChange={(e) => setCaps({ ...caps, [l.name]: e.target.value.replace(/\D/g, '') })} />,
                <Button key="s" size="sm" disabled={caps[l.name] === undefined || (now !== '' && !(Number(now) >= 1))} onClick={() => { setCaps(({ [l.name]: _, ...rest }) => rest); void send('prices/limits', { name: l.name, max: now === '' ? null : Number(now) }); }}>{t('admin.save')}</Button>,
              ];
            })} />
        </>
      )}
      <H>{t('admin.backup')}</H>
      <p className="text-sm">{data.backup ? t('admin.backupLast', { at: when(data.backup.at), tables: data.backup.tables, rows: data.backup.rows }) : t('admin.backupNone')}</p>
      <H>{t('admin.spent')}</H>
      <p className="text-sm">{data.spend ? usd(data.spend.spent) + ' · ' : ''}<SpendLine spend={data.spend} t={t} /></p>
      <p className="mt-1 text-xs text-mute">{t('admin.limitHint')}</p>
    </>
  );
}

function Spend() {
  const { t, has } = useT();
  const { data, error } = useLoad<{ rows: { id: number; at: string; what: string; model: string; micro: number }[]; byModel: { model: string; calls: number; micro: number }[]; spend: SpendNow | null }>('spend');
  if (!data) return <p className="text-sm text-err">{error}</p>;
  return (
    <>
      <p className="text-sm">{t('admin.spent')}：<span className="font-semibold">{data.spend ? usd(data.spend.spent) : '0'}</span> · <SpendLine spend={data.spend} t={t} /></p>
      <p className="mt-1 text-xs text-mute">{t('admin.limitHint')}</p>
      <H>{t('admin.model')}</H>
      <Table empty={t('admin.none')} head={[t('admin.model'), t('admin.calls'), t('admin.usd')]} rows={data.byModel.map((m) => [m.model, m.calls, usd(m.micro)])} />
      <H>{t('admin.spend')}</H>
      <Table empty={t('admin.none')} head={[t('admin.when'), t('admin.what'), t('admin.model'), t('admin.usd')]}
        rows={data.rows.map((r) => [when(r.at), has('spend.' + r.what) ? t(('spend.' + r.what) as Key) : has('kind.' + r.what) ? bare(t(('kind.' + r.what) as Key, { title: '' })) : r.what, r.model, usd(r.micro)])} />
    </>
  );
}

interface StaffLine { email: string; level: 'ops' | 'finance'; added_by: string; added_at: string }
/** The people who run the service. The highest level comes from the configuration; the others are named here. */
function Admins() {
  const { t, has } = useT();
  const { data, error, again } = useLoad<{ supers: string[]; others: StaffLine[]; ips: string[] }>('admins');
  const [email, setEmail] = useState('');
  const [level, setLevel] = useState<'ops' | 'finance'>('ops');
  const [problem, setProblem] = useState('');
  if (!data) return <p className="text-sm text-err">{error}</p>;
  const send = async (body: unknown) => {
    setProblem('');
    try { await api('/admin/admins', body); setEmail(''); again(); } catch (e) { setProblem(errorText(e, t, has)); }
  };
  return (
    <>
      <H>{t('admin.admins')}</H>
      <p className="mb-3 text-xs text-mute">{t('admin.levelsHint')}</p>
      <Table empty={t('admin.none')} head={[t('admin.email'), t('admin.level'), t('admin.addedBy'), t('admin.when'), '']}
        rows={[
          ...data.supers.map((e) => [e, t('admin.level.super'), t('admin.fromConfig'), '', '']),
          ...data.others.map((o) => [o.email, t(('admin.level.' + o.level) as Key), o.added_by, when(o.added_at), <Button key="r" size="sm" onClick={() => void send({ email: o.email, remove: true })}>{t('admin.remove')}</Button>]),
        ]} />
      <form className="mt-4 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void send({ email, level }); }}>
        <input className={cx(inputClass, 'w-72')} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('admin.email')} aria-label={t('admin.email')} />
        <select className={cx(inputClass, 'w-44')} value={level} onChange={(e) => setLevel(e.target.value as 'ops' | 'finance')} aria-label={t('admin.level')}>
          <option value="ops">{t('admin.level.ops')}</option>
          <option value="finance">{t('admin.level.finance')}</option>
        </select>
        <Button kind="primary" type="submit" disabled={!email.includes('@')}>{t('admin.add')}</Button>
        {problem && <span className="text-sm text-err">{problem}</span>}
      </form>
      <H>{t('admin.ips')}</H>
      <p className="text-sm">{data.ips.length ? data.ips.join(', ') : <span className="text-err">{t('admin.noIps')}</span>}</p>
      <p className="mt-1 text-xs text-mute">{t('admin.ipsHint')}</p>
    </>
  );
}

function Log() {
  const { t } = useT();
  const { data, error } = useLoad<{ rows: { id: number; at: string; email: string; level: string; action: string; detail: string }[] }>('log');
  if (!data) return <p className="text-sm text-err">{error}</p>;
  return (
    <>
      <H>{t('admin.log')}</H>
      <Table empty={t('admin.none')} head={[t('admin.when'), t('admin.email'), t('admin.level'), t('admin.what'), t('admin.detail')]}
        rows={data.rows.map((r) => [when(r.at), r.email, t(('admin.level.' + r.level) as Key), r.action, <span key="d" className="break-all text-xs text-dim">{r.detail}</span>])} />
    </>
  );
}

interface BlockLine { id: number; user_id: string; email: string | null; project_id: string | null; project: string | null; gate: string; kind: string; note: string; excerpt: string; counts: number; at: string }
interface StoppedLine { user_id: string; email: string | null; reason: string; by: string; at: string; blocks: number }
/** What the content check stopped, and the accounts that were stopped because of it. */
interface ModelKind { capability: string; absent: boolean; models: { name: string; on: boolean; chosen: boolean }[] }
/** Every model the server found a key or an address for. Keys are never shown or changed here: only on, off, and which one is used. */
function Models() {
  const { t, has } = useT();
  const { data, error, again } = useLoad<{ kinds: ModelKind[] }>('models');
  const [fault, setFault] = useState('');
  if (!data) return <p className="text-sm text-err">{error}</p>;
  const send = async (path: string, body: unknown) => { try { await api('/admin/' + path, body); setFault(''); } catch (e) { setFault(errorText(e, t, has)); } again(); };
  const rows: { k: ModelKind; m: ModelKind['models'][number] | null }[] = data.kinds.flatMap((k) => (k.models.length ? k.models.map((m) => ({ k, m: m as ModelKind['models'][number] | null })) : [{ k, m: null }]));
  return (
    <>
      <p className="mb-4 text-sm text-dim">{t('admin.modelsAbout')}</p>
      {fault && <p role="alert" className="mb-3 text-sm text-err">{fault}</p>}
      <Table empty={t('admin.none')} head={[t('admin.kind'), t('admin.model'), t('admin.state'), '', '']}
        rows={rows.map(({ k, m }) => [
          t(('cap.' + k.capability) as Key),
          m ? m.name : <span key="a" className="text-mute">{t('admin.absent')}</span>,
          m ? <span key="s" className="flex items-center gap-2"><Pill tone={m.on ? 'ok' : 'neutral'}>{t(m.on ? 'admin.modelOn' : 'admin.modelOff')}</Pill>{m.chosen && <Pill tone="warn">{t('admin.modelUsed')}</Pill>}</span> : '',
          m && m.on && !m.chosen ? <Button key="u" size="sm" onClick={() => void send('models', { capability: k.capability, name: m.name })}>{t('admin.modelUse')}</Button> : '',
          m ? <Button key="o" size="sm" onClick={() => void send('models/switch', { capability: k.capability, name: m.name, on: !m.on })}>{t(m.on ? 'admin.modelTurnOff' : 'admin.modelTurnOn')}</Button> : '',
        ])} />
      <p className="mt-3 text-xs text-mute">{t('admin.modelsHint')}</p>
    </>
  );
}

interface PaymentLine { id: string; user_id: string; email: string | null; amount: number; refunded: number; created_at: string }
function Payments() {
  const { t } = useT();
  const { data, error } = useLoad<{ payments: PaymentLine[] }>('payments');
  if (!data) return <p className="text-sm text-err">{error}</p>;
  const sum = (f: (p: PaymentLine) => number) => data.payments.reduce((s, p) => s + f(p), 0);
  return (
    <>
      <div className="mb-5 grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3">
        <Tile label={t('admin.payIn')} value={money(sum((p) => p.amount))} />
        <Tile label={t('admin.payBack')} value={money(sum((p) => p.refunded))} />
        <Tile label={t('admin.payCount')} value={data.payments.length} />
      </div>
      <p className="mb-3 text-xs text-mute">{t('admin.payAbout')}</p>
      <Table empty={t('admin.none')} head={[t('admin.when'), t('admin.email'), t('admin.payAmount'), t('admin.payRefunded'), t('admin.payId')]}
        rows={data.payments.map((p) => [when(p.created_at), <Link key="u" to={'/admin/users/' + encodeURIComponent(p.user_id)} className="hover:underline">{p.email ?? p.user_id}</Link>, money(p.amount),
          p.refunded ? <span key="r" className="text-err">{money(p.refunded)}</span> : '', <span key="i" className="text-xs text-mute">{p.id}</span>])} />
    </>
  );
}

const SITE_LANGS = ['ja', 'zh', 'en'] as const;
/** The notice everyone sees at the top of the pages, and the pause for maintenance. Nothing changes before "save". */
function Site({ writes }: { writes: boolean }) {
  const { t, has } = useT();
  const { data, error, again } = useLoad<{ notice: Record<string, string>; maintenance: boolean; drain?: boolean; open?: number }>('site');
  const [typed, setTyped] = useState<{ notice: Record<string, string>; maintenance: boolean; drain?: boolean } | null>(null);
  const [fault, setFault] = useState('');
  const [saved, setSaved] = useState(false);
  if (!data) return <p className="text-sm text-err">{error}</p>;
  const now = typed ?? data;
  const change = (next: Partial<typeof now>) => { setSaved(false); setTyped({ ...now, ...next }); };
  const save = async () => {
    try { await api('/admin/site', { notice: now.notice, maintenance: now.maintenance, drain: !!now.drain }); setFault(''); setTyped(null); setSaved(true); } catch (e) { setFault(errorText(e, t, has)); }
    again();
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="max-w-2xl">
      <H>{t('admin.notice')}</H>
      <p className="mb-3 text-xs text-mute">{t('admin.noticeHint')}</p>
      {SITE_LANGS.map((l) => (
        <label key={l} className="mb-3 block text-xs text-dim">{l.toUpperCase()}
          <textarea className={cx(inputClass, 'mt-1 h-20 py-2')} maxLength={300} disabled={!writes} value={now.notice[l] ?? ''} onChange={(e) => change({ notice: { ...now.notice, [l]: e.target.value } })} />
        </label>
      ))}
      <H>{t('admin.maintenance')}</H>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" disabled={!writes} checked={now.maintenance} onChange={(e) => change({ maintenance: e.target.checked })} />
        <span>{t('admin.maintenanceOn')}<span className="mt-1 block text-xs text-mute">{t('admin.maintenanceHint')}</span></span>
      </label>
      <H>{t('admin.drain')}</H>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" disabled={!writes} checked={!!now.drain} onChange={(e) => change({ drain: e.target.checked })} />
        <span>{t('admin.drainOn')}<span className="mt-1 block text-xs text-mute">{t('admin.drainHint')}</span></span>
      </label>
      <p className="mt-3 flex items-center gap-3 text-sm">{t('admin.drainOpen', { n: data.open ?? 0 })}<Button size="sm" type="button" onClick={again}>{t('admin.again')}</Button></p>
      {writes && (
        <div className="mt-6 flex items-center gap-3">
          <Button kind="primary" type="submit" disabled={!typed}>{t('admin.save')}</Button>
          {saved && <span className="text-sm text-ok">{t('admin.saved')}</span>}
          {fault && <span role="alert" className="text-sm text-err">{fault}</span>}
        </div>
      )}
    </form>
  );
}

function Blocks() {
  const { t, has } = useT();
  const { data, error, again } = useLoad<{ strikes: number; blocks: BlockLine[]; suspended: StoppedLine[] }>('blocks');
  const [fault, setFault] = useState('');
  if (!data) return <p className="text-sm text-err">{error}</p>;
  const restore = async (id: string) => { try { await api(`/admin/blocks/${id}/restore`, {}); setFault(''); } catch (e) { setFault(errorText(e, t, has)); } again(); };
  const reason = (r: string) => (has('admin.stopped.' + r) ? t(('admin.stopped.' + r) as Key) : r);
  return (
    <>
      <p className="mb-4 text-sm text-dim">{t('admin.blocksAbout', { n: data.strikes })}</p>
      {fault && <p className="mb-3 text-sm text-err">{fault}</p>}
      <H>{t('admin.stoppedTitle')}</H>
      <Table empty={t('admin.none')} head={[t('admin.when'), t('admin.email'), t('admin.reason'), t('admin.blockCount'), '']}
        rows={data.suspended.map((s) => [when(s.at), <Link key="u" to={'/admin/users/' + s.user_id} className="hover:underline">{s.email ?? s.user_id}</Link>, reason(s.reason), s.blocks,
          <Button key="r" size="sm" onClick={() => void restore(s.user_id)}>{t('admin.restore')}</Button>])} />
      <H>{t('admin.blocks')}</H>
      <Table empty={t('admin.none')} head={[t('admin.when'), t('admin.email'), t('admin.gate'), t('admin.rule'), t('admin.detail'), t('admin.counts')]}
        rows={data.blocks.map((b) => [when(b.at), <Link key="u" to={'/admin/users/' + b.user_id} className="hover:underline">{b.email ?? b.user_id}</Link>, t(('admin.gate.' + b.gate) as Key),
          <Pill key="k" tone={b.kind === 'minor' ? 'err' : 'warn'}>{t(('admin.rule.' + b.kind) as Key)}</Pill>,
          <span key="d" className="block max-w-xl text-xs text-dim"><span className="block">{b.note}</span>{b.excerpt && <span className="mt-1 block break-all text-mute">{b.excerpt}</span>}</span>,
          b.counts ? t('admin.countsYes') : t('admin.countsNo')])} />
    </>
  );
}

export function AdminPage({ level, sees }: { level: 'super' | 'ops' | 'finance'; sees: string[] }) {
  const path = usePath();
  const place = useLocationKey();
  const user = match('/admin/users/:id', path);
  const project = match('/admin/projects/:id', path);
  // The part shown comes from the address, which the menu on the left sets.
  const asked = new URLSearchParams(place.split('?')[1] ?? '').get('tab') ?? 'overview';
  const tab = (TABS as readonly string[]).includes(asked) ? asked : 'overview';
  const can = (...needs: string[]) => needs.every((n) => sees.includes(n));
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6">
        {user ? <User id={user.id} pays={level !== 'ops'} guards={level !== 'finance'} /> : project && can('projects') ? <Project id={project.id} /> : (
          <div key={tab} className="fade-in">
            {tab === 'overview' && <Dashboard />}
            {tab === 'users' && <Users />}
            {tab === 'work' && can('jobs', 'projects') && <Work />}
            {tab === 'works' && can('works') && <Works />}
            {tab === 'blocks' && can('blocks') && <Blocks />}
            {tab === 'payments' && can('payments') && <Payments />}
            {tab === 'models' && can('models') && <Models />}
            {tab === 'site' && can('site') && <Site writes={level !== 'finance'} />}
            {tab === 'settings' && can('settings') && <SettingsTab />}
            {tab === 'spend' && can('spend') && <Spend />}
            {tab === 'admins' && can('admins') && <Admins />}
            {tab === 'log' && can('log') && <Log />}
          </div>
        )}
      </div>
    </div>
  );
}
