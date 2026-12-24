// The script as a form: every word of it can be changed by hand. Saving costs nothing and takes effect
// at once; only what a change touches goes out of date.

import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { ApiError, api, type Node } from '../api';
import { useT, type Key } from '../i18n';
import { errorText } from '../main';
import { Button, Modal, cx, inputClass } from '../ui';
import type { ScriptData } from './canvas-menu';
import { CraftPicker } from './coach';

type Script = Required<ScriptData>;
type Shot = Script['shots'][number];

const small = cx(inputClass, 'py-1.5');
/** A short id no other entry of the list has. Ids never show; they only tie shots to places and characters. */
const fresh = (prefix: string, list: { id: string }[]) => { for (;;) { const v = prefix + Math.random().toString(36).slice(2, 7); if (!list.some((x) => x.id === v)) return v; } };

function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <label className={cx('block', className)}><span className="mb-1 block text-xs text-dim">{label}</span>{children}</label>;
}

function Block({ title, count, add, addLabel, children }: { title: string; count: number; add: () => void; addLabel: string; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-center gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-xs text-mute">{count}</span>
        <div className="flex-1" />
        <Button size="sm" onClick={add}><Plus size={13} />{addLabel}</Button>
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function IconButton({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: ReactNode }) {
  return <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick} className={cx('inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full disabled:opacity-30', danger ? 'text-err hover:bg-err/10' : 'text-dim hover:bg-soft hover:text-ink')}>{children}</button>;
}

export function ScriptEditor({ node, close, done }: { node: Node; close: () => void; done: () => Promise<void> }) {
  const { t, has } = useT();
  const [script, setScript] = useState<Script>(() => {
    const d = structuredClone((node.version?.data ?? {}) as ScriptData);
    return { title: d.title ?? '', characters: d.characters ?? [], scenes: d.scenes ?? [], shots: d.shots ?? [] };
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const change = (f: (s: Script) => void) => setScript((old) => { const next = structuredClone(old); f(next); return next; });
  const shot = (i: number, f: (k: Shot) => void) => change((s) => f(s.shots[i]));

  const used = (scene: string) => script.shots.some((k) => k.scene === scene);
  const seconds = script.shots.reduce((n, k) => n + (Number(k.seconds) || 0), 0);
  // What would be turned away is named here, before anything is sent.
  const problem =
    !script.shots.length ? t('edit.needShot')
    : !script.scenes.length ? t('edit.needScene')
    : script.characters.some((c) => !c.name.trim() || c.look.trim().length < 2) || script.scenes.some((c) => !c.name.trim() || c.look.trim().length < 2) ? t('edit.needWords')
    : script.shots.some((k) => k.picture.trim().length < 2) ? t('edit.needPicture')
    : script.shots.some((k) => !Number.isFinite(k.seconds) || k.seconds < 1 || k.seconds > 60) ? t('edit.badSeconds')
    : '';

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      // Lines without words are dropped, and a line keeps its speaker only while that character is in the shot's script.
      const clean: Script = { ...script, shots: script.shots.map((k) => ({ ...k, seconds: Math.round(k.seconds), lines: k.lines.filter((l) => l.text.trim()) })) };
      await api(`/nodes/${node.id}/script`, { script: clean, confirm: true });
      await done();
      close();
    } catch (e) {
      setError(e instanceof ApiError && has('err.' + e.code) ? t(('err.' + e.code) as Key) : errorText(e, t, has));
      setBusy(false);
    }
  };

  return (
    <Modal title={t('edit.title')} close={close} closeLabel={t('node.close')} wide sticky>
      <div className="space-y-7">
        <p className="text-xs text-mute">{t('edit.hint')}</p>
        <Field label={t('edit.filmTitle')}><input className={inputClass} value={script.title} maxLength={120} onChange={(e) => change((s) => { s.title = e.target.value; })} /></Field>

        <Block title={t('step.characters')} count={script.characters.length} addLabel={t('menu.add.character')}
          add={() => change((s) => { s.characters.push({ id: fresh('c', s.characters), name: '', look: '', voice: '' }); })}>
          {script.characters.map((c, i) => (
            <div key={c.id} className="rounded-xl border border-line p-3">
              <div className="flex items-end gap-3">
                <Field label={t('add.name')} className="w-52"><input className={small} value={c.name} maxLength={60} onChange={(e) => change((s) => { s.characters[i].name = e.target.value; })} /></Field>
                <Field label={t('canvas.voice')} className="flex-1"><input className={small} value={c.voice ?? ''} maxLength={200} onChange={(e) => change((s) => { s.characters[i].voice = e.target.value; })} /></Field>
                <IconButton label={t('edit.remove')} danger onClick={() => change((s) => {
                  s.characters.splice(i, 1);
                  // The shots go on without the character and without what the character said.
                  for (const k of s.shots) { k.characters = k.characters.filter((x) => x !== c.id); k.lines = k.lines.filter((l) => l.who !== c.id); }
                })}><Trash2 size={15} /></IconButton>
              </div>
              <Field label={t('add.look')} className="mt-2"><textarea className={cx(small, 'resize-y')} rows={2} maxLength={1000} value={c.look} onChange={(e) => change((s) => { s.characters[i].look = e.target.value; })} /></Field>
            </div>
          ))}
        </Block>

        <Block title={t('step.scenes')} count={script.scenes.length} addLabel={t('menu.add.scene')}
          add={() => change((s) => { s.scenes.push({ id: fresh('s', s.scenes), name: '', look: '' }); })}>
          {script.scenes.map((c, i) => (
            <div key={c.id} className="rounded-xl border border-line p-3">
              <div className="flex items-end gap-3">
                <Field label={t('add.name')} className="flex-1"><input className={small} value={c.name} maxLength={60} onChange={(e) => change((s) => { s.scenes[i].name = e.target.value; })} /></Field>
                <IconButton label={used(c.id) ? t('edit.sceneUsed') : t('edit.remove')} danger disabled={used(c.id)} onClick={() => change((s) => { s.scenes.splice(i, 1); })}><Trash2 size={15} /></IconButton>
              </div>
              <Field label={t('add.look')} className="mt-2"><textarea className={cx(small, 'resize-y')} rows={2} maxLength={1000} value={c.look} onChange={(e) => change((s) => { s.scenes[i].look = e.target.value; })} /></Field>
            </div>
          ))}
        </Block>

        <Block title={t('edit.shots')} count={script.shots.length} addLabel={t('menu.add.shot')}
          add={() => change((s) => { s.shots.push({ id: fresh('k', s.shots), seconds: 5, scene: s.scenes[0]?.id ?? '', characters: [], picture: '', camera: '', lines: [], sound: '', caption: '' }); })}>
          {script.shots.map((k, i) => (
            <div key={k.id} className="rounded-xl border border-line p-3">
              <div className="mb-2 flex items-center gap-1">
                <span className="flex-1 text-sm font-medium">{t('kind.shot', { title: String(i + 1) })}</span>
                <IconButton label={t('edit.up')} disabled={i === 0} onClick={() => change((s) => { s.shots.splice(i - 1, 0, s.shots.splice(i, 1)[0]); })}><ArrowUp size={15} /></IconButton>
                <IconButton label={t('edit.down')} disabled={i === script.shots.length - 1} onClick={() => change((s) => { s.shots.splice(i + 1, 0, s.shots.splice(i, 1)[0]); })}><ArrowDown size={15} /></IconButton>
                <IconButton label={t('edit.remove')} danger disabled={script.shots.length < 2} onClick={() => change((s) => { s.shots.splice(i, 1); })}><Trash2 size={15} /></IconButton>
              </div>
              <Field label={t('add.picture')}><textarea className={cx(small, 'resize-y')} rows={3} maxLength={1000} value={k.picture} onChange={(e) => shot(i, (x) => { x.picture = e.target.value; })} /></Field>
              <div className="mt-2 grid grid-cols-[110px_1fr_1fr] gap-3">
                <Field label={t('add.seconds')}><input className={small} type="number" min={1} max={60} value={Number.isFinite(k.seconds) ? k.seconds : ''} onChange={(e) => shot(i, (x) => { x.seconds = Number(e.target.value); })} /></Field>
                <Field label={t('add.scene')}>
                  <select className={small} value={k.scene} onChange={(e) => shot(i, (x) => { x.scene = e.target.value; })}>{script.scenes.map((s) => <option key={s.id} value={s.id}>{s.name || '—'}</option>)}</select>
                </Field>
                <Field label={t('canvas.cameraMore')}><input className={small} value={k.camera ?? ''} maxLength={300} onChange={(e) => shot(i, (x) => { x.camera = e.target.value; })} /></Field>
              </div>
              <div className="mt-2"><CraftPicker shot={k} change={(f, v) => shot(i, (x: any) => { if (v) x[f] = v; else delete x[f]; })} /></div>
              {script.characters.length > 0 && (
                <fieldset className="mt-2">
                  <legend className="mb-1 text-xs text-dim">{t('add.cast')}</legend>
                  <div className="flex flex-wrap gap-2">
                    {script.characters.map((c) => {
                      const on = k.characters.includes(c.id);
                      return <button key={c.id} type="button" aria-pressed={on} onClick={() => shot(i, (x) => { x.characters = on ? x.characters.filter((y) => y !== c.id) : [...x.characters, c.id]; if (on) x.lines = x.lines.filter((l) => l.who !== c.id); })} className={cx('rounded-full border px-3 py-1 text-xs', on ? 'border-pri bg-pri-s text-ink' : 'border-line text-dim hover:text-ink')}>{c.name || '—'}</button>;
                    })}
                  </div>
                </fieldset>
              )}
              <div className="mt-3">
                <div className="mb-1 flex items-center gap-2 text-xs text-dim">{t('edit.lines')}
                  <button type="button" disabled={!k.characters.length} onClick={() => shot(i, (x) => { x.lines.push({ who: x.characters[0], text: '' }); })} className="inline-flex items-center gap-1 rounded-full bg-soft px-2 py-0.5 text-dim hover:text-ink disabled:opacity-40"><Plus size={12} />{t('edit.addLine')}</button>
                  {!k.characters.length && <span className="text-mute">{t('edit.linesNeedCast')}</span>}
                </div>
                <div className="space-y-1.5">
                  {k.lines.map((l, j) => (
                    <div key={j} className="flex items-center gap-2">
                      <select className={cx(small, 'w-36 shrink-0')} aria-label={t('edit.who')} value={l.who} onChange={(e) => shot(i, (x) => { x.lines[j].who = e.target.value; })}>
                        {script.characters.filter((c) => k.characters.includes(c.id) || c.id === l.who).map((c) => <option key={c.id} value={c.id}>{c.name || '—'}</option>)}
                      </select>
                      <input className={small} aria-label={t('edit.said')} value={l.text} maxLength={300} onChange={(e) => shot(i, (x) => { x.lines[j].text = e.target.value; })} />
                      <IconButton label={t('edit.remove')} onClick={() => shot(i, (x) => { x.lines.splice(j, 1); })}><Trash2 size={14} /></IconButton>
                    </div>
                  ))}
                </div>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-3">
                <Field label={t('canvas.sound')}><input className={small} value={k.sound ?? ''} maxLength={300} onChange={(e) => shot(i, (x) => { x.sound = e.target.value; })} /></Field>
                <Field label={t('edit.caption')}><input className={small} value={k.caption ?? ''} maxLength={300} onChange={(e) => shot(i, (x) => { x.caption = e.target.value; })} /></Field>
              </div>
            </div>
          ))}
        </Block>

        <div className="sticky -bottom-5 -mx-5 -mb-5 flex flex-wrap items-center gap-3 border-t border-line bg-card px-5 py-3">
          <span className="text-xs text-mute">{t('canvas.shots', { n: script.shots.length, seconds })}</span>
          <span className="min-w-0 flex-1 truncate text-sm text-err">{error || problem}</span>
          <Button kind="ghost" disabled={busy} onClick={close}>{t('remove.keep')}</Button>
          <Button kind="primary" disabled={busy || !!problem} onClick={() => void save()}>{busy && <Loader2 size={14} className="animate-spin" />}{t('edit.save')}</Button>
        </div>
      </div>
    </Modal>
  );
}

const ENTRY_KINDS = ['character_design', 'scene_main', 'board', 'shot'];
/** True when a node's card shows words of the script that can be changed in place. */
export const hasEntry = (node: Node) => ENTRY_KINDS.includes(node.kind);

/**
 * The words of the script behind one node, to change right where the node is looked at: a character's
 * or place's look, or what happens in a shot. Saving writes them back into the script.
 */
export function EntryEditor({ node, script: holder, done }: { node: Node; script: Node; done: () => Promise<void> }) {
  const { t, has } = useT();
  const data = holder.version?.data as ScriptData | undefined;
  const [, id] = node.key.split(':');
  const list = node.kind === 'character_design' ? data?.characters : node.kind === 'scene_main' ? data?.scenes : data?.shots;
  const original = (list as { id: string }[] | undefined)?.find((x) => x.id === id);
  const [draft, setDraft] = useState<any>(() => structuredClone(original ?? null));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!data || !original || !draft) return null;
  const set = (f: (d: any) => void) => setDraft((old: any) => { const next = structuredClone(old); f(next); return next; });
  const changed = JSON.stringify(draft) !== JSON.stringify(original);
  const isShot = node.kind === 'board' || node.kind === 'shot';
  const bad = isShot
    ? String(draft.picture).trim().length < 2 || !Number.isFinite(draft.seconds) || draft.seconds < 1 || draft.seconds > 60
    : String(draft.look).trim().length < 2;
  const cast = (data.characters ?? []).filter((c) => draft.characters?.includes(c.id));

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const next = structuredClone(data) as any;
      const key = node.kind === 'character_design' ? 'characters' : node.kind === 'scene_main' ? 'scenes' : 'shots';
      const entry = isShot ? { ...draft, seconds: Math.round(draft.seconds), lines: draft.lines.filter((l: any) => l.text.trim()) } : draft;
      next[key] = next[key].map((x: any) => (x.id === id ? entry : x));
      await api(`/nodes/${holder.id}/script`, { script: next, confirm: true });
      await done();
    } catch (e) {
      setError(e instanceof ApiError && has('err.' + e.code) ? t(('err.' + e.code) as Key) : errorText(e, t, has));
    }
    setBusy(false);
  };

  return (
    <div className="space-y-2 rounded-lg bg-soft/40 p-2.5">
      {isShot ? (
        <>
          <Field label={t('add.picture')}><textarea className={cx(small, 'resize-y text-[13px]')} rows={4} maxLength={1000} value={draft.picture} onChange={(e) => set((d) => { d.picture = e.target.value; })} /></Field>
          <CraftPicker shot={draft} change={(f, v) => set((d) => { if (v) d[f] = v; else delete d[f]; })} fields={['size', 'angle', 'move', 'cut']} />
          <div className="grid grid-cols-[84px_1fr] gap-2">
            <Field label={t('add.seconds')}><input className={small} type="number" min={1} max={60} value={Number.isFinite(draft.seconds) ? draft.seconds : ''} onChange={(e) => set((d) => { d.seconds = Number(e.target.value); })} /></Field>
            <Field label={t('canvas.cameraMore')}><input className={small} value={draft.camera ?? ''} maxLength={300} onChange={(e) => set((d) => { d.camera = e.target.value; })} /></Field>
          </div>
          <div>
            <div className="mb-1 flex items-center gap-2 text-xs text-dim">{t('edit.lines')}
              <button type="button" disabled={!cast.length} onClick={() => set((d) => { d.lines.push({ who: cast[0].id, text: '' }); })} className="inline-flex items-center gap-1 rounded-full bg-soft px-2 py-0.5 hover:text-ink disabled:opacity-40"><Plus size={12} />{t('edit.addLine')}</button>
            </div>
            <div className="space-y-1.5">
              {draft.lines.map((l: { who: string; text: string }, j: number) => (
                <div key={j} className="flex items-center gap-1.5">
                  <select className={cx(small, 'w-24 shrink-0 px-2 text-xs')} aria-label={t('edit.who')} value={l.who} onChange={(e) => set((d) => { d.lines[j].who = e.target.value; })}>
                    {(data.characters ?? []).filter((c) => draft.characters.includes(c.id) || c.id === l.who).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <input className={cx(small, 'text-[13px]')} aria-label={t('edit.said')} value={l.text} maxLength={300} onChange={(e) => set((d) => { d.lines[j].text = e.target.value; })} />
                  <IconButton label={t('edit.remove')} onClick={() => set((d) => { d.lines.splice(j, 1); })}><Trash2 size={14} /></IconButton>
                </div>
              ))}
            </div>
          </div>
          <Field label={t('canvas.sound')}><input className={small} value={draft.sound ?? ''} maxLength={300} onChange={(e) => set((d) => { d.sound = e.target.value; })} /></Field>
        </>
      ) : (
        <>
          <Field label={t('canvas.look')}><textarea className={cx(small, 'resize-y text-[13px]')} rows={7} maxLength={1000} value={draft.look} onChange={(e) => set((d) => { d.look = e.target.value; })} /></Field>
          {node.kind === 'character_design' && <Field label={t('canvas.voice')}><input className={small} value={draft.voice ?? ''} maxLength={200} onChange={(e) => set((d) => { d.voice = e.target.value; })} /></Field>}
        </>
      )}
      {error && <p className="text-xs text-err">{error}</p>}
      {changed && (
        <div className="flex items-center gap-2">
          <Button size="sm" kind="primary" disabled={busy || bad} onClick={() => void save()}>{busy && <Loader2 size={13} className="animate-spin" />}{t('edit.saveWords')}</Button>
          <Button size="sm" kind="ghost" disabled={busy} onClick={() => setDraft(structuredClone(original))}>{t('edit.undo')}</Button>
          <span className="min-w-0 flex-1 text-xs text-mute">{t('edit.wordsHint')}</span>
        </div>
      )}
    </div>
  );
}
