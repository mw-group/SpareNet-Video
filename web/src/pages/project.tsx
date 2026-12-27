// One project: on the left everything that has been made, step by step; on the right what happened and
// what the project is waiting for now. The page asks again every second while something is being made.

import { Check, Coins, Copy, History, ImageUp, Images, LayoutGrid, Loader2, Pencil, RefreshCw, Send, Share2, Workflow, X, Zap } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, PICTURE_KINDS, api, money, type Finding, type Message, type Node, type ProjectView, type Status, type Version } from '../api';
import { useT, type Key } from '../i18n';
import { errorText } from '../main';
import { Link } from '../router';
import { Button, Leaving, Modal, Pill, cx, inputClass, usePhone, type Tone } from '../ui';
import { Canvas } from './canvas';
import { CopyModal } from './copy';
import { AfterFilm, FilmAdvice, GuideSwitch, ShotCoach, StepGuide } from './coach';
import { LibraryGrid } from './more';
import { EntryEditor, ScriptEditor, hasEntry } from './script-editor';

export const TONE: Record<Status, Tone> = { waiting: 'neutral', ready: 'pri', queued: 'warn', running: 'warn', review: 'pri', confirmed: 'ok', failed: 'err', stale: 'warn' };

export function ProjectPage({ id, onBalance, chat, retake }: { id: string; onBalance: () => void; chat: boolean; retake: boolean }) {
  const { t, has } = useT();
  const [view, setView] = useState<ProjectView | null>(null);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<Node | null>(null);
  // Canvas or list: the same nodes and the same actions, shown two ways. The choice is remembered on this device.
  // The canvas needs a wide screen and a pointer: a phone gets the list of steps, where everything can be looked at, played and confirmed.
  const phone = usePhone();
  const [chosen, setMode] = useState<'canvas' | 'list'>(() => (localStorage.getItem('video.view') === 'list' ? 'list' : 'canvas'));
  const mode = phone ? 'list' : chosen;
  const [picked, setPicked] = useState<string | null>(null);
  const [own, setOwn] = useState<Node | null>(null);
  const [editing, setEditing] = useState(false);
  const choose = (m: 'canvas' | 'list') => { setMode(m); localStorage.setItem('video.view', m); };
  const balance = useRef('');

  const [asking, setAsking] = useState(false);
  const [copying, setCopying] = useState(false);
  const load = useCallback(async () => {
    try {
      const v = await api<ProjectView>('/projects/' + id);
      setView(v);
      // The number in the page header follows whenever credits moved.
      const now = JSON.stringify(v.balance);
      if (balance.current && balance.current !== now) onBalance();
      balance.current = now;
    } catch (e) { setError(errorText(e, t, has)); }
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void load(); }, [load]);
  const working = !!view?.nodes.some((n) => n.status === 'queued' || n.status === 'running') || !!view?.refresh.running || !!view?.auto.on;
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void load(), 1000);
    return () => clearInterval(timer);
  }, [working, load]);

  const act = async (path: string, body: unknown = {}) => {
    setError('');
    try { await api(path, body); } catch (e) { setError(errorText(e, t, has)); }
    await load();
  };

  if (!view) return error ? <p className="p-8 text-sm text-err">{error}</p> : null;
  const steps = [...new Set(view.nodes.map((n) => n.step))];
  const stepName = (s: string | null) => (s && has('step.' + s) ? t(('step.' + s) as Key) : '');
  const { stage } = view;
  const pickedNode = view.nodes.find((n) => n.id === picked) ?? null;
  const busyNow = view.nodes.filter((n) => n.status === 'queued' || n.status === 'running').length;

  return (
    <div className="flex h-full max-md:flex-col max-md:overflow-y-auto">
      <div className="flex min-w-0 flex-1 flex-col max-md:flex-none">
        <div className="flex shrink-0 items-center gap-4 border-b border-line px-6 py-3 max-md:flex-wrap max-md:gap-2 max-md:px-3">
          <div className="min-w-0 flex-1 max-md:basis-full">
            <Link to="/projects" className="text-xs text-mute hover:text-ink">← {t('app.back')}</Link>
            <h1 className="truncate text-lg font-semibold">{view.project.title}</h1>
            <p className="truncate text-xs text-mute">{view.project.style} · {view.project.aspect}{view.project.quality === 'hd' ? ' · 720p' : ''} · {view.project.seconds}s · {view.project.idea}</p>
          </div>
          <Link to="/credits" title={t('app.credits')} className="flex items-center gap-1.5 rounded-full bg-soft px-3 py-1.5 text-xs text-dim hover:text-ink">
            <Coins size={14} aria-hidden /><span className="font-semibold text-ink tabular-nums">{money(view.balance.free)}</span>
            {view.balance.held > 0 && <span className="text-mute">{t('app.held', { n: money(view.balance.held) })}</span>}
          </Link>
          {view.auto.on ? (
            <span className="flex h-8 items-center gap-2 rounded-full bg-pri-s pr-1 pl-3 text-xs text-ink">
              <Loader2 size={14} className="animate-spin text-pri" />{t('auto.running', { n: view.auto.left })}
              <button type="button" onClick={() => void act(`/projects/${id}/auto`, { stop: true })} className="h-6 rounded-full bg-card px-2.5 text-xs text-dim hover:text-ink">{t('auto.stop')}</button>
            </span>
          ) : view.auto.left > 0 && (
            <Button size="sm" kind="primary" onClick={() => setAsking(true)}><Zap size={14} />{t('auto.run')}</Button>
          )}
          {view.work === 'shown' && <span className="flex h-8 items-center gap-1.5 rounded-full bg-ok/15 px-3 text-xs text-ok"><Share2 size={13} />{t('pub.state.shown')}</span>}
          <button type="button" title={t('copy.title')} aria-label={t('copy.title')} onClick={() => setCopying(true)} className="flex h-8 w-8 items-center justify-center rounded-full bg-soft text-dim hover:text-ink"><Copy size={14} /></button>
          <GuideSwitch />
          <div className="flex rounded-full bg-soft p-0.5 max-md:hidden">
            {(['canvas', 'list'] as const).map((m) => (
              <button key={m} type="button" onClick={() => choose(m)} className={cx('flex h-8 items-center gap-1.5 rounded-full px-3 text-xs', mode === m ? 'bg-pri text-pri-ink' : 'text-dim hover:text-ink')}>
                {m === 'canvas' ? <Workflow size={14} /> : <LayoutGrid size={14} />}{t(('view.' + m) as Key)}
              </button>
            ))}
          </div>
        </div>

        {mode === 'canvas' ? (
          <div className="relative min-h-0 flex-1">
            <Canvas projectId={id} nodes={view.nodes} picked={picked} pick={setPicked} act={act} own={setOwn} history={setHistory} reload={load} edit={() => setEditing(true)} />
            {pickedNode && <Leaving>{(leave) => (
              <div ref={leave} className="side-in absolute top-3 right-3 bottom-3 w-[340px] overflow-y-auto rounded-xl shadow-2xl">
                <NodeCard node={pickedNode} act={act} openHistory={() => setHistory(pickedNode)} close={() => setPicked(null)} own={() => setOwn(pickedNode)} edit={() => setEditing(true)} script={view.nodes[0]?.kind === 'script' ? view.nodes[0] : undefined} reload={load} advice={view.advice} retake={retake} subs={{ on: view.project.subtitles !== false, set: (on) => void act(`/projects/${id}/subtitles`, { on }) }} />
              </div>
            )}</Leaving>}
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-5 max-md:flex-none max-md:overflow-visible max-md:px-3">
            {steps.map((step) => (
              <section key={step} className="mt-6">
                <h2 className="mb-3 text-sm font-semibold text-dim">{stepName(step)}</h2>
                <div className={cx('grid gap-3', step === 'script' || step === 'final' ? 'grid-cols-1' : 'grid-cols-[repeat(auto-fill,minmax(230px,1fr))]')}>
                  {view.nodes.filter((n) => n.step === step).map((n) => (
                    <NodeCard key={n.id} node={n} act={act} openHistory={() => setHistory(n)} own={() => setOwn(n)} edit={() => setEditing(true)} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      <aside className="flex w-[340px] shrink-0 flex-col border-l border-line bg-panel max-md:order-first max-md:max-h-[55vh] max-md:w-full max-md:border-b max-md:border-l-0">
        <Log messages={view.messages} stepName={stepName} settle={(m, what) => act(`/projects/${id}/plans/${m}/${what}`)} retry={chat ? (text) => act(`/projects/${id}/chat`, { text }) : undefined} />
        {!!view.down?.length && <p role="status" className="border-t border-line bg-warn/10 px-3 py-2 text-xs text-ink">{t('down.waiting')}</p>}
        {view.auto.on && !busyNow && <p className="border-t border-line bg-pri-s px-3 py-2 text-xs text-dim">{t('auto.next')}</p>}
        {(view.refresh.count > 0 || view.refresh.running > 0) && !view.auto.on && (
          <div className="border-t border-line bg-warn/5 p-3 text-sm">
            {view.refresh.running > 0 ? (
              <>
                <p className="flex items-center gap-2"><Loader2 size={14} className="animate-spin text-warn" />{t('refresh.running', { n: view.refresh.running })}</p>
                {!view.nodes.some((n) => n.status === 'queued' || n.status === 'running') && <p className="mt-1 text-xs text-warn">{t('refresh.blocked')}</p>}
                <Button size="sm" kind="ghost" className="mt-2" onClick={() => void act(`/projects/${id}/refresh`, { stop: true })}>{t('refresh.stop')}</Button>
              </>
            ) : (
              <>
                <p>{t('refresh.offer', { count: view.refresh.count })}</p>
                <p className="mt-1 text-xs text-mute">{t('refresh.hint')}</p>
                <Button size="sm" kind="primary" className="mt-2" onClick={() => void act(`/projects/${id}/refresh`)}><RefreshCw size={13} />{t('refresh.run', { cost: money(view.refresh.cost) })}</Button>
              </>
            )}
          </div>
        )}
        {chat && view.nodes.some((n) => n.kind === 'final' && n.version) && <AfterFilm send={(text) => act(`/projects/${id}/chat`, { text })} />}
        {chat && <ChatBox send={(text) => act(`/projects/${id}/chat`, { text })} />}
        <StepGuide step={stage.step ?? (stage.state === 'done' ? 'final' : null)} name={stepName(stage.step ?? 'final')} />
        <div className="border-t border-line p-4">
          {error && <p className="mb-2 text-sm text-err">{error}</p>}
          <p className="text-sm">
            {stage.state === 'done' ? t('stage.done') : t(('stage.' + stage.state) as Key, { step: stepName(stage.step), count: stage.count, cost: money(stage.cost) })}
          </p>
          <div className="mt-3 flex gap-2">
            {stage.state === 'ready' && <Button kind="primary" onClick={() => void act(`/projects/${id}/run-step`, { step: stage.step })}>{t('stage.run')}</Button>}
            {stage.state === 'review' && <Button kind="primary" onClick={() => void act(`/projects/${id}/confirm-step`, { step: stage.step })}><Check size={16} />{t('stage.confirm')}</Button>}
            {stage.state === 'working' && <Loader2 size={20} className="animate-spin text-pri" />}
          </div>
        </div>
      </aside>

      {editing && view.nodes[0]?.kind === 'script' && view.nodes[0].version && <ScriptEditor node={view.nodes[0]} close={() => setEditing(false)} done={load} />}
      {copying && <CopyModal id={id} title={view.project.title} close={() => setCopying(false)} />}
      {asking && (
        <Modal title={t('auto.title')} close={() => setAsking(false)} closeLabel={t('node.close')}>
          <p className="text-sm leading-relaxed text-dim">{t('auto.what')}</p>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl bg-soft px-4 py-3"><dt className="text-xs text-mute">{t('auto.cost')}</dt><dd className="mt-0.5 text-lg font-semibold tabular-nums">{money(view.auto.cost)}</dd></div>
            <div className="rounded-xl bg-soft px-4 py-3"><dt className="text-xs text-mute">{t('auto.have')}</dt><dd className={cx('mt-0.5 text-lg font-semibold tabular-nums', view.balance.free < view.auto.cost && 'text-err')}>{money(view.balance.free)}</dd></div>
          </dl>
          {view.balance.free < view.auto.cost && <p className="mt-2 text-xs text-err">{t('auto.short')}</p>}
          <p className="mt-3 text-xs leading-snug text-mute">{t('auto.note')}</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button kind="ghost" onClick={() => setAsking(false)}>{t('copy.cancel')}</Button>
            <Button kind="primary" disabled={view.balance.free < view.auto.cost} onClick={() => { setAsking(false); void act(`/projects/${id}/auto`); }}><Zap size={14} />{t('auto.go')}</Button>
          </div>
        </Modal>
      )}
      {own && <OwnModal node={view.nodes.find((n) => n.id === own.id) ?? own} close={() => setOwn(null)} done={async () => { setOwn(null); await load(); }} />}
      {history && <HistoryModal node={history} close={() => setHistory(null)} use={async (v) => { await act(`/nodes/${history.id}/use`, { version: v }); setHistory(null); }} />}
    </div>
  );
}

function Log({ messages, stepName, settle, retry }: { messages: Message[]; stepName: (s: string | null) => string; settle: (message: number, what: 'apply' | 'dismiss') => Promise<void>; retry?: (text: string) => Promise<void> }) {
  const { t, has } = useT();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [messages.length]);
  return (
    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
      {messages.map((m0) => {
        let m = m0;
        if (m.code === 'plan') return <PlanCard key={m.id} message={m} settle={settle} />;
        // A change to the script made on the canvas names what was added or taken away.
        if (m.code === 'copied' && m.detail.setting) m = { ...m, code: 'copied_setting' };
        const key = m.code === 'script_edited' ? `msg.script_edited.${m.detail.add ? 'add' : 'remove'}.${m.detail.add ?? m.detail.remove}` : 'msg.' + m.code;
        // The name of the thing a line is about, and the reason a run stopped, in the reader's language.
        const kind = 'kind.' + m.detail.kind;
        const why = 'refresh.why.' + m.detail.reason;
        if (m.code === 'node_failed' && m.detail.error === 'blocked') m = { ...m, detail: { ...m.detail, error: t('node.blockedShort') } };
        const vars = { ...m.detail, ...(typeof m.detail.cost === 'number' ? { cost: money(m.detail.cost) } : {}), step: stepName(m.detail.step ?? null), name: has(kind) ? t(kind, { title: m.detail.title ?? '' }) : '', why: has(why) ? t(why) : '' };
        const failedChat = m.code === 'chat_failed' && has('chat.failed.' + m.detail.reason) ? t(('chat.failed.' + m.detail.reason) as Key, vars) : null;
        const text = failedChat ?? (has(key) ? t(key, vars) : m.code);
        const failed = m.code === 'node_failed' || m.code === 'chat_failed' || m.code === 'look_failed' || m.code === 'refresh_stopped' || m.code === 'pilot_stopped';
        // Only the newest failed sentence offers to be sent again.
        const again = m.code === 'chat_failed' && retry && typeof m.detail.text === 'string' && m.id === messages.at(-1)?.id;
        return (
          <div key={m.id} className={cx('max-w-[90%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap', m.role === 'user' ? 'ml-auto bg-pri-s text-ink' : failed ? 'bg-err/10 text-err' : 'bg-soft text-dim')}>
            {text}
            {again && <div className="mt-2"><Button size="sm" onClick={() => void retry(m.detail.text)}><RefreshCw size={13} />{t('chat.retry')}</Button></div>}
          </div>
        );
      })}
      <div ref={end} />
    </div>
  );
}

/** What the planner proposes for one sentence: its answer, the nodes it would make again, and the two choices. */
function PlanCard({ message, settle }: { message: Message; settle: (message: number, what: 'apply' | 'dismiss') => Promise<void> }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const d = message.detail as { reply: string; state: 'open' | 'applied' | 'dismissed' | 'none'; actions: { key: string; kind: string; title: string; note: string; price: number | null; done?: string }[] };
  const cost = d.actions.reduce((s, a) => s + (a.price ?? 0), 0);
  const go = async (what: 'apply' | 'dismiss') => { setBusy(true); try { await settle(message.id, what); } finally { setBusy(false); } };
  return (
    <div className="max-w-[95%] space-y-2 rounded-2xl bg-soft px-3 py-2 text-sm">
      <p className="whitespace-pre-wrap text-ink">{d.reply}</p>
      {d.actions.length > 0 && (
        <ul className="space-y-1.5">
          {d.actions.map((a) => (
            <li key={a.key} className="rounded-lg bg-card px-2.5 py-1.5">
              <div className="flex items-center gap-2 text-[13px] font-medium">
                <span className="min-w-0 flex-1 truncate">{t(('kind.' + a.kind) as Key, { title: a.title })}</span>
                {a.price === null ? <span className="text-xs text-warn">{t('chat.cannot')}</span> : <span className="text-xs text-mute">{money(a.price)}</span>}
              </div>
              <div className="text-xs text-dim">{a.note}</div>
            </li>
          ))}
        </ul>
      )}
      {d.state === 'open' && (
        <div className="flex flex-wrap gap-2 pt-1">
          <Button size="sm" kind="primary" disabled={busy} onClick={() => void go('apply')}><Check size={13} />{t('chat.apply', { cost: money(cost) })}</Button>
          <Button size="sm" kind="ghost" disabled={busy} onClick={() => void go('dismiss')}>{t('chat.dismiss')}</Button>
        </div>
      )}
      {(d.state === 'applied' || d.state === 'dismissed') && <div className="text-xs text-mute">{t(('chat.' + d.state) as Key)}</div>}
    </div>
  );
}

function ChatBox({ send }: { send: (text: string) => Promise<void> }) {
  const { t } = useT();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    const said = text.trim();
    if (said.length < 2 || busy) return;
    setBusy(true);
    setText('');
    try { await send(said); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void go(); }} className="border-t border-line p-3">
      {busy && <p className="mb-2 flex items-center gap-2 text-xs text-mute"><Loader2 size={13} className="animate-spin" />{t('chat.thinking')}</p>}
      <div className="flex items-end gap-2">
        <textarea className={cx(inputClass, 'h-auto min-h-10 flex-1 resize-none py-2')} rows={2} maxLength={1000} value={text} placeholder={t('chat.placeholder')} disabled={busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go(); } }} />
        <Button kind="primary" type="submit" disabled={busy || text.trim().length < 2} aria-label={t('chat.send')}><Send size={15} /></Button>
      </div>
    </form>
  );
}

export function Picture({ version, wide }: { version: Version; wide?: boolean }) {
  if (!version.file) return null;
  const cls = cx('w-full rounded-lg bg-black/30 object-contain', wide ? 'max-h-80' : 'aspect-video');
  // Real clips and sound arrive as video/* and audio/*; the stand-in models draw a labelled picture for everything.
  if (version.mime?.startsWith('video/')) return <video className={cls} src={version.file} controls playsInline />;
  if (version.mime?.startsWith('audio/')) return <audio className="w-full" src={version.file} controls />;
  return <img className={cls} src={version.file} alt="" loading="lazy" />;
}

export function ScriptText({ data }: { data: any }) {
  const { t } = useT();
  const name = (id: string, list: any[]) => list?.find((x) => x.id === id)?.name ?? id;
  return (
    <ol className="space-y-2 text-sm">
      {(data.shots ?? []).map((k: any, i: number) => (
        <li key={k.id} className="rounded-lg bg-soft/60 px-3 py-2">
          <div className="text-xs text-mute">{t('node.shotLine', { n: i + 1, seconds: k.seconds, scene: name(k.scene, data.scenes) })}</div>
          <div className="mt-0.5">{k.picture}</div>
          {(k.lines ?? []).map((l: any, j: number) => <div key={j} className="text-dim">{name(l.who, data.characters)}：{l.text}</div>)}
        </li>
      ))}
    </ol>
  );
}

function NodeCard({ node, act, openHistory, close, own, edit, script, reload, advice, retake, subs }: { node: Node; act: (path: string, body?: unknown) => Promise<void>; openHistory: () => void; close?: () => void; own: () => void; edit: () => void; script?: Node; reload?: () => Promise<void>; advice?: Finding[]; retake?: boolean; subs?: { on: boolean; set: (on: boolean) => void } }) {
  const { t } = useT();
  const [note, setNote] = useState('');
  const busy = node.status === 'queued' || node.status === 'running';
  const made = !!node.version;
  const run = async () => { await act(`/nodes/${node.id}/run`, { note }); setNote(''); };
  return (
    <div className={cx('flex flex-col gap-2 rounded-xl border bg-card p-3', node.status === 'stale' ? 'border-warn/50' : node.status === 'failed' ? 'border-err/50' : 'border-line')}>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{t(('kind.' + node.kind) as Key, { title: node.title })}</span>
        <Pill tone={TONE[node.status]}>{busy && <Loader2 size={12} className="mr-1 animate-spin" />}{t(('status.' + node.status) as Key)}</Pill>
        {close && <button type="button" onClick={close} aria-label={t('node.close')} className="text-mute hover:text-ink"><X size={16} /></button>}
      </div>
      {node.version && (node.kind === 'script' ? <ScriptText data={node.version.data} /> : <Picture version={node.version} wide={node.kind === 'final'} />)}
      {node.version && <div className="text-xs text-mute">{t('node.version', { n: node.version.n, cost: money(node.version.cost) })}</div>}
      {node.free && <p className="text-sm whitespace-pre-wrap text-dim">{node.free.prompt}</p>}
      {/* Only in the detail panel of the film: whether the lines and captions are put into the picture. */}
      {subs && node.kind === 'final' && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={subs.on} onChange={(e) => subs.set(e.target.checked)} />
          <span>{t('film.subtitles')}<span className="block text-xs text-mute">{t('film.subtitlesHint')}</span></span>
        </label>
      )}
      {node.kind === 'script' && advice && <FilmAdvice advice={advice} />}
      {script && reload && advice && (node.kind === 'board' || node.kind === 'shot') && <ShotCoach key={'coach:' + node.id + ':' + script.version?.id} node={node} script={script} advice={advice} retake={!!retake} done={reload} />}
      {/* In the detail panel the words of the script behind this node can be changed in place, once the script is settled. */}
      {script && reload && hasEntry(node) && script.status === 'confirmed' && <EntryEditor key={node.id + ':' + script.version?.id} node={node} script={script} done={reload} />}
      {node.own && <p className="text-xs text-pri">{t('own.inUse')}{node.own.prompt ? '：' + node.own.prompt : ''}</p>}
      {node.status === 'stale' && <p className="text-xs text-warn">{t('node.staleHint')}</p>}
      {node.error && <p className="text-xs text-err">{node.error === 'blocked' ? t('node.blocked') : node.error}</p>}
      {!busy && node.status !== 'waiting' && (
        <div className="mt-auto space-y-2">
          {made && <input className={cx(inputClass, 'h-8 py-1 text-xs')} placeholder={t('node.note')} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />}
          <div className="flex flex-wrap gap-2">
            {node.price !== null && (
              <Button size="sm" kind={made ? 'soft' : 'primary'} onClick={() => void run()}>
                {made && <RefreshCw size={13} />}{t(made ? 'node.again' : 'node.make', { n: money(node.price) })}
              </Button>
            )}
            {(node.status === 'review' || node.status === 'stale') && made && (
              <Button size="sm" kind="primary" onClick={() => void act(`/nodes/${node.id}/confirm`)}><Check size={13} />{t(node.status === 'stale' ? 'node.keep' : 'node.confirm')}</Button>
            )}
            {node.kind === 'script' && made && <Button size="sm" kind="ghost" onClick={edit}><Pencil size={13} />{t('edit.button')}</Button>}
            {PICTURE_KINDS.includes(node.kind) && <Button size="sm" kind="ghost" onClick={own}><ImageUp size={13} />{t('own.button')}</Button>}
            {node.versions > 1 && <Button size="sm" kind="ghost" onClick={openHistory}><History size={13} />{t('node.history', { n: node.versions })}</Button>}
          </div>
        </div>
      )}
    </div>
  );
}

const OWN_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** A picture of the user's own for one node: used as it is, or as the model for a new picture made with a prompt. */
function OwnModal({ node, close, done }: { node: Node; close: () => void; done: () => Promise<void> }) {
  const { t, has } = useT();
  // Either a file from this device (mime + data) or a picture of the library (from).
  const [file, setFile] = useState<{ mime?: string; data?: string; from?: string; url: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [prompt, setPrompt] = useState(node.own?.prompt ?? '');
  const [exact, setExact] = useState(node.own?.exact ?? false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const name = t(('kind.' + node.kind) as Key, { title: node.title });

  const choose = (f: File | undefined) => {
    setError('');
    if (!f) return;
    if (!OWN_TYPES.includes(f.type)) { setError(t('own.wrongType')); return; }
    if (f.size > 10 * 1024 * 1024) { setError(t('own.tooBig')); return; }
    const reader = new FileReader();
    reader.onload = () => { const url = String(reader.result); setFile({ mime: f.type, data: url.slice(url.indexOf(',') + 1), url }); };
    reader.readAsDataURL(f);
  };
  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError('');
    try { await api(`/nodes/${node.id}/own`, body); await done(); } catch (e) { setError(e instanceof ApiError && has('err.' + e.code) ? t(('err.' + e.code) as Key) : errorText(e, t, has)); setBusy(false); }
  };
  const words = prompt.trim();
  return (
    <Modal title={t('own.title', { name })} close={close} closeLabel={t('node.close')}>
      <div className="space-y-4">
        {node.own && (
          <div className="flex items-center gap-3 rounded-xl border border-line p-3">
            <img src={node.own.file} alt="" className="h-16 w-16 rounded-lg bg-black/30 object-contain" />
            <div className="min-w-0 flex-1 text-sm"><div>{t('own.inUse')}</div><div className="truncate text-xs text-dim">{node.own.prompt}</div></div>
            <Button size="sm" disabled={busy} onClick={() => void send({ remove: true })}>{t('own.remove')}</Button>
          </div>
        )}
        <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-soft/40 p-4 text-sm text-dim hover:border-pri"
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); choose(e.dataTransfer.files[0]); }}>
          {file ? <img src={file.url} alt="" className="max-h-64 rounded-lg object-contain" /> : <ImageUp size={28} />}
          <span>{t('own.pick')}</span>
          <input type="file" accept={OWN_TYPES.join(',')} className="hidden" onChange={(e) => choose(e.target.files?.[0])} />
        </label>
        <Button size="sm" onClick={() => setPicking(true)}><Images size={14} aria-hidden />{t('lib.pick')}</Button>
        {picking && (
          <Modal title={t('lib.pick')} close={() => setPicking(false)} closeLabel={t('node.close')} wide>
            <LibraryGrid small pick={(i) => { setFile({ from: i.id, url: i.file }); setError(''); setPicking(false); }} />
          </Modal>
        )}
        <textarea className={cx(inputClass, 'resize-none')} rows={3} maxLength={1000} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={t('own.prompt')} aria-label={t('own.prompt')} />
        <label className={cx('flex items-center gap-2 text-sm', words ? 'text-dim' : 'text-mute')}>
          <input type="checkbox" checked={exact} disabled={!words} onChange={(e) => setExact(e.target.checked)} />{t('own.exact')}
        </label>
        <p className="text-xs text-mute">{t(words ? 'own.hintMake' : 'own.hintAsIs')}</p>
        <p className="text-xs text-mute">{t('own.people')}</p>
        {error && <p className="text-sm text-err">{error}</p>}
        <div className="flex flex-wrap gap-2">
          {words
            ? <Button kind="primary" disabled={!file || busy || node.price === null} onClick={() => file && void send({ mime: file.mime, data: file.data, from: file.from, prompt: words, exact })}>{busy && <Loader2 size={14} className="animate-spin" />}{t('own.make', { n: money(node.price ?? 0) })}</Button>
            : <Button kind="primary" disabled={!file || busy} onClick={() => file && void send({ mime: file.mime, data: file.data, from: file.from })}>{busy && <Loader2 size={14} className="animate-spin" />}{t('own.asIs')}</Button>}
        </div>
      </div>
    </Modal>
  );
}

function HistoryModal({ node, close, use }: { node: Node; close: () => void; use: (version: string) => Promise<void> }) {
  const { t } = useT();
  const [versions, setVersions] = useState<Version[]>([]);
  useEffect(() => { void api<{ versions: Version[] }>(`/nodes/${node.id}/versions`).then((r) => setVersions(r.versions)); }, [node.id]);
  return (
    <Modal title={t(('kind.' + node.kind) as Key, { title: node.title })} close={close} closeLabel={t('node.close')}>
      <ul className="space-y-4">
        {versions.map((v) => (
          <li key={v.id} className="rounded-xl border border-line p-3">
            <div className="mb-2 flex items-center gap-2 text-sm">
              <span className="flex-1">{t('node.version', { n: v.n, cost: money(v.cost) })}</span>
              {v.current ? <Pill tone="ok">{t('node.current')}</Pill> : <Button size="sm" onClick={() => void use(v.id)}>{t('node.use')}</Button>}
            </div>
            {v.note && <p className="mb-2 text-xs text-dim">{v.note}</p>}
            {node.kind === 'script' ? <ScriptText data={v.data} /> : <Picture version={v} wide />}
          </li>
        ))}
      </ul>
    </Modal>
  );
}
