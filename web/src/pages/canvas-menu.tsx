// What the right mouse button opens on the canvas, and the small windows its entries lead to: a
// character, place or shot more in the script, a picture, clip or note of the user's own, the pictures
// such a node goes by, its place in the final film.

import { Loader2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, PICTURE_KINDS, api, type Node } from '../api';
import { useT, type Key, type T } from '../i18n';
import { errorText } from '../main';
import { Button, Modal, cx, inputClass, useLeave } from '../ui';

export interface ScriptData {
  title?: string;
  characters?: { id: string; name: string; look: string; voice: string }[];
  scenes?: { id: string; name: string; look: string }[];
  shots?: { id: string; seconds: number; scene: string; characters: string[]; picture: string; camera: string; lines: { who: string; text: string }[]; sound: string; caption: string }[];
}

export const nameOf = (t: T, n: Node) => t(('kind.' + n.kind) as Key, { title: n.title });

export interface Entry { label: string; hint?: string; icon?: ReactNode; danger?: boolean; disabled?: boolean; run: () => void }

/** A menu at the pointer. `null` in the list draws a dividing line. Closes on a choice, a click elsewhere or Escape. */
export function Menu({ x, y, entries, close }: { x: number; y: number; entries: (Entry | null)[]; close: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLeave(box);
  const [at, setAt] = useState({ x, y });
  // Kept inside the window: a menu opened near the right or bottom edge moves in.
  useLayoutEffect(() => {
    const r = box.current?.getBoundingClientRect();
    if (r) setAt({ x: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), y: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) });
    box.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [x, y]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const all = [...(box.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
      const i = all.indexOf(document.activeElement as HTMLButtonElement);
      all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
    };
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as globalThis.Node)) close(); };
    window.addEventListener('keydown', key);
    window.addEventListener('mousedown', down, true);
    window.addEventListener('wheel', close, { passive: true });
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('mousedown', down, true); window.removeEventListener('wheel', close); };
  }, [close]);
  return createPortal(
    <div ref={box} role="menu" style={{ left: at.x, top: at.y }} onContextMenu={(e) => e.preventDefault()}
      className="pop-in fixed z-50 max-h-[80vh] min-w-[220px] overflow-y-auto rounded-xl border border-line bg-card p-1 text-sm shadow-2xl shadow-black/50">
      {entries.map((e, i) => e === null
        ? <div key={i} role="separator" className="my-1 h-px bg-line" />
        : (
          <button key={i} type="button" role="menuitem" disabled={e.disabled} onClick={() => { close(); e.run(); }}
            className={cx('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left outline-none disabled:opacity-40', e.danger ? 'text-err hover:bg-err/10 focus:bg-err/10' : 'text-ink hover:bg-soft focus:bg-soft')}>
            <span className="flex w-4 shrink-0 justify-center text-dim">{e.icon}</span>
            <span className="min-w-0 flex-1 truncate">{e.label}</span>
            {e.hint && <span className="shrink-0 text-xs text-mute">{e.hint}</span>}
          </button>
        ))}
    </div>,
    document.body,
  );
}

/** Runs one request for a small window: shows what went wrong inside the window, and closes it when all went well. */
function useSend(done: () => Promise<void>) {
  const { t, has } = useT();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (path: string, body: unknown, stay = false) => {
    setBusy(true);
    setError('');
    try { await api(path, body); await done(); if (stay) setBusy(false); return true; } catch (e) {
      setError(e instanceof ApiError && has('err.' + e.code) ? t(('err.' + e.code) as Key) : errorText(e, t, has));
      setBusy(false);
      return false;
    }
  };
  return { error, busy, send };
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm"><span className="mb-1 block text-xs text-dim">{label}</span>{children}</label>;
}

function Foot({ error, busy, label, disabled, go }: { error: string; busy: boolean; label: string; disabled?: boolean; go: () => void }) {
  return (
    <>
      {error && <p className="text-sm text-err">{error}</p>}
      <div><Button kind="primary" disabled={busy || disabled} onClick={go}>{busy && <Loader2 size={14} className="animate-spin" />}{label}</Button></div>
    </>
  );
}

/** One character, place or shot more. It is written into the script, and its nodes appear by themselves. */
export function AddToScript({ what, projectId, script, close, done }: { what: 'character' | 'scene' | 'shot'; projectId: string; script: ScriptData; close: () => void; done: () => Promise<void> }) {
  const { t } = useT();
  const { error, busy, send } = useSend(async () => { await done(); close(); });
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [seconds, setSeconds] = useState(5);
  const [scene, setScene] = useState(script.scenes?.[0]?.id ?? '');
  const [cast, setCast] = useState<string[]>([]);
  const [after, setAfter] = useState(script.shots?.at(-1)?.id ?? '');
  const go = () => void send(`/projects/${projectId}/script-edit`, what === 'shot'
    ? { add: 'shot', picture: text, seconds, scene, characters: cast, after }
    : { add: what, name, look: text });
  return (
    <Modal title={t(('menu.add.' + what) as Key)} close={close} closeLabel={t('node.close')}>
      <div className="space-y-4">
        <p className="text-xs text-mute">{t('add.scriptHint')}</p>
        {what !== 'shot' && <Field label={t('add.name')}><input className={inputClass} value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} /></Field>}
        <Field label={t(what === 'shot' ? 'add.picture' : 'add.look')}>
          <textarea className={cx(inputClass, 'resize-none')} rows={4} maxLength={1000} value={text} autoFocus={what === 'shot'} onChange={(e) => setText(e.target.value)} />
        </Field>
        {what === 'shot' && (
          <>
            <div className="grid grid-cols-3 gap-3">
              <Field label={t('add.seconds')}><input className={inputClass} type="number" min={1} max={60} value={Number.isFinite(seconds) ? seconds : ''} onChange={(e) => setSeconds(Number(e.target.value))} /></Field>
              <Field label={t('add.scene')}>
                <select className={inputClass} value={scene} onChange={(e) => setScene(e.target.value)}>{script.scenes?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
              </Field>
              <Field label={t('add.where')}>
                <select className={inputClass} value={after} onChange={(e) => setAfter(e.target.value)}>
                  <option value="">{t('add.first')}</option>
                  {script.shots?.map((k, i) => <option key={k.id} value={k.id}>{t('add.after', { n: i + 1 })}</option>)}
                </select>
              </Field>
            </div>
            {!!script.characters?.length && (
              <fieldset className="text-sm">
                <legend className="mb-1 text-xs text-dim">{t('add.cast')}</legend>
                <div className="flex flex-wrap gap-2">
                  {script.characters.map((c) => {
                    const on = cast.includes(c.id);
                    return <button key={c.id} type="button" aria-pressed={on} onClick={() => setCast(on ? cast.filter((x) => x !== c.id) : [...cast, c.id])} className={cx('rounded-full border px-3 py-1 text-xs', on ? 'border-pri bg-pri-s text-ink' : 'border-line text-dim hover:text-ink')}>{c.name}</button>;
                  })}
                </div>
              </fieldset>
            )}
          </>
        )}
        <Foot error={error} busy={busy} label={t('add.go')} disabled={text.trim().length < 2 || (what !== 'shot' && !name.trim())} go={go} />
      </div>
    </Modal>
  );
}

/** A picture, clip or note of the user's own: new at the place the menu was opened, or the words of one that exists. */
export function FreeForm({ kind, node, projectId, at, close, done }: { kind: string; node?: Node; projectId: string; at?: { x: number; y: number }; close: () => void; done: () => Promise<void> }) {
  const { t } = useT();
  const { error, busy, send } = useSend(async () => { await done(); close(); });
  const [text, setText] = useState(node?.free?.prompt ?? '');
  const [seconds, setSeconds] = useState(node?.free?.seconds || 5);
  const body = { kind, prompt: text, seconds, ...at };
  return (
    <Modal title={t((node ? 'free.edit.' : 'menu.add.') + kind as Key)} close={close} closeLabel={t('node.close')}>
      <div className="space-y-4">
        <p className="text-xs text-mute">{t(('free.hint.' + kind) as Key)}</p>
        <Field label={t(kind === 'note' ? 'free.note' : 'free.prompt')}>
          <textarea className={cx(inputClass, 'resize-none')} rows={5} maxLength={2000} value={text} autoFocus onChange={(e) => setText(e.target.value)} />
        </Field>
        {kind === 'free_video' && <Field label={t('add.seconds')}><input className={cx(inputClass, 'w-28')} type="number" min={1} max={30} value={Number.isFinite(seconds) ? seconds : ''} onChange={(e) => setSeconds(Number(e.target.value))} /></Field>}
        {node && node.version && kind !== 'note' && <p className="text-xs text-warn">{t('free.editHint')}</p>}
        <Foot error={error} busy={busy} label={t(node ? 'free.save' : 'add.go')} disabled={text.trim().length < (kind === 'note' ? 1 : 2)} go={() => void send(node ? `/nodes/${node.id}/free` : `/projects/${projectId}/free`, body)} />
      </div>
    </Modal>
  );
}

/** A grid of the pictures there are, to choose from. */
function Pictures({ list, on, pick, busy }: { list: Node[]; on: (n: Node) => boolean; pick: (n: Node) => void; busy: boolean }) {
  const { t } = useT();
  if (!list.length) return <p className="text-sm text-mute">{t('refs.none')}</p>;
  return (
    <div className="grid grid-cols-3 gap-3">
      {list.map((n) => (
        <button key={n.id} type="button" disabled={busy} aria-pressed={on(n)} onClick={() => pick(n)}
          className={cx('overflow-hidden rounded-xl border text-left disabled:opacity-60', on(n) ? 'border-pri ring-2 ring-pri' : 'border-line hover:border-dim')}>
          {n.version?.file ? <img src={n.version.file} alt="" loading="lazy" className="aspect-video w-full bg-black/30 object-contain" /> : <div className="flex aspect-video w-full items-center justify-center bg-soft text-xs text-mute">{t(('status.' + n.status) as Key)}</div>}
          <div className="truncate px-2 py-1.5 text-xs">{nameOf(t, n)}</div>
        </button>
      ))}
    </div>
  );
}

/** Which pictures a node of the user's own goes by. A press links a picture or takes the link away. */
export function Refs({ node, nodes, close, done }: { node: Node; nodes: Node[]; close: () => void; done: () => Promise<void> }) {
  const { t } = useT();
  const { error, busy, send } = useSend(done);
  const list = nodes.filter((n) => n.id !== node.id && PICTURE_KINDS.includes(n.kind));
  return (
    <Modal title={t('refs.title', { name: nameOf(t, node) })} close={close} closeLabel={t('node.close')}>
      <div className="space-y-4">
        <p className="text-xs text-mute">{t('refs.hint')}</p>
        <Pictures list={list} busy={busy} on={(n) => node.needs.includes(n.key)} pick={(n) => void send(`/nodes/${node.id}/refs`, { from: n.id, remove: node.needs.includes(n.key) }, true)} />
        {error && <p className="text-sm text-err">{error}</p>}
      </div>
    </Modal>
  );
}

/** Hands the picture of a node of the user's own to a character, a place or a storyboard frame. */
export function Give({ node, nodes, close, done }: { node: Node; nodes: Node[]; close: () => void; done: () => Promise<void> }) {
  const { t } = useT();
  const { error, busy, send } = useSend(async () => { await done(); close(); });
  const list = nodes.filter((n) => PICTURE_KINDS.includes(n.kind) && n.kind !== 'free_image' && n.status !== 'waiting' && n.status !== 'queued' && n.status !== 'running');
  return (
    <Modal title={t('give.title')} close={close} closeLabel={t('node.close')}>
      <div className="space-y-4">
        <p className="text-xs text-mute">{t('give.hint')}</p>
        <Pictures list={list} busy={busy} on={() => false} pick={(n) => void send(`/nodes/${node.id}/give`, { to: n.id })} />
        {error && <p className="text-sm text-err">{error}</p>}
      </div>
    </Modal>
  );
}

/** Where in the final film a clip of the user's own goes. */
export function Place({ node, script, close, done }: { node: Node; script: ScriptData | null; close: () => void; done: () => Promise<void> }) {
  const { t } = useT();
  const { error, busy, send } = useSend(async () => { await done(); close(); });
  const [after, setAfter] = useState(node.extra?.after ?? script?.shots?.at(-1)?.id ?? '');
  return (
    <Modal title={t('place.title')} close={close} closeLabel={t('node.close')}>
      <div className="space-y-4">
        <p className="text-xs text-mute">{t('place.hint')}</p>
        <Field label={t('add.where')}>
          <select className={inputClass} value={after} onChange={(e) => setAfter(e.target.value)}>
            <option value="">{t('add.first')}</option>
            {script?.shots?.map((k, i) => <option key={k.id} value={k.id}>{t('add.after', { n: i + 1 })}</option>)}
          </select>
        </Field>
        {error && <p className="text-sm text-err">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button kind="primary" disabled={busy} onClick={() => void send(`/nodes/${node.id}/extra`, { after })}>{busy && <Loader2 size={14} className="animate-spin" />}{t('place.go')}</Button>
          {node.extra && <Button disabled={busy} onClick={() => void send(`/nodes/${node.id}/extra`, { remove: true })}>{t('place.out')}</Button>}
        </div>
      </div>
    </Modal>
  );
}

/** Asks before a node is taken away, and says what goes with it. */
export function Remove({ node, nodes, close, done }: { node: Node; nodes: Node[]; close: () => void; done: () => Promise<void> }) {
  const { t } = useT();
  const { error, busy, send } = useSend(async () => { await done(); close(); });
  const [what, which] = node.key.split(':');
  // A character, place or shot leaves the script with all its nodes.
  const group = what === 'free' ? [node] : nodes.filter((n) => n.key.startsWith(`${what}:${which}:`));
  return (
    <Modal title={t('remove.title')} close={close} closeLabel={t('node.close')}>
      <div className="space-y-4">
        <p className="text-sm">{t(('remove.' + (what === 'free' ? 'free' : what)) as Key, { name: what === 'free' ? nameOf(t, node) : node.title })}</p>
        {group.length > 1 && <ul className="list-disc pl-5 text-xs text-dim">{group.map((n) => <li key={n.id}>{nameOf(t, n)}</li>)}</ul>}
        {error && <p className="text-sm text-err">{error}</p>}
        <div className="flex gap-2">
          <Button disabled={busy} className="bg-err/15 text-err hover:bg-err/25" onClick={() => void send(`/nodes/${node.id}/remove`, {})}>{busy && <Loader2 size={14} className="animate-spin" />}{t('remove.go')}</Button>
          <Button kind="ghost" disabled={busy} onClick={close}>{t('remove.keep')}</Button>
        </div>
      </div>
    </Modal>
  );
}
