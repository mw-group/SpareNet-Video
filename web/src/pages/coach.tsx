// The teaching side of the pages: a shot's choices in plain words, what a director's assistant would
// point out, other ways to film a shot, and a short guide for each step. All of it can be switched off.

import { Check, Clapperboard, GraduationCap, Lightbulb, Loader2, Shuffle, X } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { ApiError, api, type Finding, type Node } from '../api';
import { ADVICE, AFTER, BRIEF, CRAFT, CRAFT_FIELDS, FIELD_NAME, STEP_GUIDE, type CraftField } from '../coach-words';
import { useT } from '../i18n';
import { SHOT_TECHNIQUES } from '../techniques';
import { Button, Modal, cx, inputClass } from '../ui';

// Whether the guiding texts are shown. On until the user switches them off; remembered on this device.
const listeners = new Set<() => void>();
let guiding = localStorage.getItem('video.guide') !== 'off';
export function setGuide(on: boolean) { guiding = on; localStorage.setItem('video.guide', on ? 'on' : 'off'); listeners.forEach((f) => f()); }
export function useGuide(): boolean { return useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => guiding); }

export function GuideSwitch({ className }: { className?: string }) {
  const { t } = useT();
  const on = useGuide();
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => setGuide(!on)} title={t('guide.switchHint')}
      className={cx('inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs whitespace-nowrap', on ? 'bg-pri-s text-ink' : 'bg-soft text-dim hover:text-ink', className)}>
      <GraduationCap size={14} aria-hidden />{t(on ? 'guide.on' : 'guide.off')}
    </button>
  );
}

type Shot = Record<string, any>;

/** A shot's choices as a line of small labels, for a card. */
export function CraftLine({ shot }: { shot: Shot }) {
  const { lang } = useT();
  const parts = (['size', 'angle', 'move'] as CraftField[]).map((f) => CRAFT[f][shot[f]]?.name[lang]).filter(Boolean);
  if (!parts.length) return null;
  return <div className="flex flex-wrap gap-1">{parts.map((p) => <span key={p} className="rounded-full bg-soft px-2 py-0.5 text-[11px] text-dim">{p}</span>)}</div>;
}

/** The choices of one shot, each as a row of buttons in plain words, with what the chosen one does. */
export function CraftPicker({ shot, change, fields = CRAFT_FIELDS }: { shot: Shot; change: (field: CraftField, value: string) => void; fields?: CraftField[] }) {
  const { lang } = useT();
  return (
    <div className="space-y-2">
      {fields.map((f) => {
        const now = CRAFT[f][shot[f]];
        return (
          <div key={f}>
            <div className="mb-1 text-xs text-dim">{FIELD_NAME[f][lang]}</div>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(CRAFT[f]).map(([value, words]) => (
                <button key={value} type="button" aria-pressed={shot[f] === value} title={words.does[lang] || undefined} onClick={() => change(f, shot[f] === value ? '' : value)}
                  className={cx('rounded-full border px-2.5 py-1 text-xs', shot[f] === value ? 'border-pri bg-pri-s text-ink' : 'border-line text-dim hover:text-ink')}>{words.name[lang]}</button>
              ))}
            </div>
            {now?.does[lang] && <p className="mt-1 text-[11px] leading-snug text-mute">{now.does[lang]}</p>}
          </div>
        );
      })}
    </div>
  );
}

const describe = (take: Shot, lang: 'ja' | 'zh' | 'en') => (['size', 'angle', 'move'] as CraftField[]).map((f) => CRAFT[f][take[f]]?.name[lang]).filter(Boolean).join(' · ');

/**
 * For a shot in the detail panel: why it is filmed this way, what the check found, and other ways to film it.
 * Every change goes through the script, like an edit by hand.
 */
export function ShotCoach({ node, script, advice, retake, done }: { node: Node; script: Node; advice: Finding[]; retake: boolean; done: () => Promise<void> }) {
  const { t, lang } = useT();
  const guide = useGuide();
  const [takes, setTakes] = useState<Shot[] | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const data = script.version?.data as { shots?: Shot[] } | undefined;
  const id = node.key.split(':')[1];
  const index = data?.shots?.findIndex((k) => k.id === id) ?? -1;
  const shot = data?.shots?.[index];
  if (!data || !shot || script.status !== 'confirmed') return null;
  const mine = advice.filter((a) => a.shot === id);

  const write = async (what: string, patch: Shot) => {
    setBusy(what);
    setError('');
    try {
      const next = structuredClone(data) as { shots: Shot[] };
      next.shots[index] = { ...next.shots[index], ...patch };
      await api(`/nodes/${script.id}/script`, { script: next, confirm: true });
      setTakes(null);
      setChoosing(false);
      await done();
    } catch (e) { setError(e instanceof ApiError ? e.code : String(e)); }
    setBusy('');
  };
  const ask = async () => {
    setBusy('ask');
    setError('');
    try { setTakes((await api<{ takes: Shot[] }>(`/nodes/${node.id}/retakes`, {})).takes); } catch { setError(t('coach.retakeFailed')); }
    setBusy('');
  };

  if (!guide && !mine.length) return null;
  return (
    <div className="space-y-2 rounded-lg border border-pri/30 bg-pri-s/40 p-2.5 text-[13px]">
      {guide && shot.why && (
        <div>
          <div className="mb-0.5 flex items-center gap-1.5 text-xs font-medium text-ink"><Lightbulb size={13} aria-hidden />{t('coach.why')}</div>
          <p className="leading-snug text-dim">{shot.why}</p>
          {describe(shot, lang) && <p className="mt-1 text-[11px] text-mute">{describe(shot, lang)}</p>}
        </div>
      )}
      {mine.map((a, i) => (
        <div key={i} className="rounded-lg bg-warn/10 px-2.5 py-2">
          <p className="leading-snug text-ink">{ADVICE[a.code]?.[lang] ?? a.code}</p>
          {a.fix && (
            <Button size="sm" className="mt-1.5" disabled={!!busy} onClick={() => void write('fix' + i, { [a.fix!.field]: a.fix!.value })}>
              {busy === 'fix' + i ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}{t('coach.fix', { value: CRAFT[a.fix.field][a.fix.value]?.name[lang] ?? a.fix.value })}
            </Button>
          )}
        </div>
      ))}
      {guide && <Button size="sm" kind="ghost" disabled={!!busy} onClick={() => setChoosing(true)}><Clapperboard size={13} />{t('tech.apply')}</Button>}
      {choosing && (
        <Modal title={t('tech.pick')} close={() => setChoosing(false)} closeLabel={t('node.close')} wide>
          <p className="mb-3 text-sm text-dim">{t('tech.pickHint')}</p>
          <ul className="grid max-h-[62vh] grid-cols-2 gap-3 overflow-y-auto p-0.5 sm:grid-cols-3">
            {SHOT_TECHNIQUES.map((k) => (
              <li key={k.id} className="flex flex-col overflow-hidden rounded-xl border border-line bg-card">
                <img src={`/techniques/${k.id}.jpg`} alt="" loading="lazy" className="aspect-video w-full bg-soft object-cover" />
                <div className="flex flex-1 flex-col p-2.5">
                  <div className="text-sm font-medium">{k.name[lang]}</div>
                  <p className="mt-0.5 text-xs leading-snug text-dim">{k.does[lang]}</p>
                  <p className="mt-0.5 flex-1 text-[11px] leading-snug text-mute">{t('tech.when')}{k.when[lang]}</p>
                  <Button size="sm" kind="primary" className="mt-2 self-start" disabled={!!busy} onClick={() => void write('tech' + k.id, { size: k.size, angle: k.angle, move: k.move, camera: k.camera, why: k.does[lang] })}>
                    {busy === 'tech' + k.id && <Loader2 size={13} className="animate-spin" />}{t('tech.use')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Modal>
      )}
      {retake && guide && !takes && (
        <Button size="sm" kind="ghost" disabled={!!busy} onClick={() => void ask()}>{busy === 'ask' ? <Loader2 size={13} className="animate-spin" /> : <Shuffle size={13} />}{t('coach.retake')}</Button>
      )}
      {takes && (
        <div className="space-y-1.5">
          <div className="flex items-center text-xs font-medium text-ink"><span className="flex-1">{t('coach.takes')}</span><button type="button" aria-label={t('node.close')} onClick={() => setTakes(null)} className="text-mute hover:text-ink"><X size={14} /></button></div>
          {!takes.length && <p className="text-xs text-mute">{t('coach.retakeFailed')}</p>}
          {takes.map((k, i) => (
            <div key={i} className="rounded-lg bg-card px-2.5 py-2">
              <div className="text-xs font-medium">{describe(k, lang)}</div>
              <p className="mt-0.5 leading-snug text-dim">{k.why}</p>
              <Button size="sm" kind="primary" className="mt-1.5" disabled={!!busy} onClick={() => void write('take' + i, { size: k.size, angle: k.angle, move: k.move, camera: k.camera, why: k.why })}>
                {busy === 'take' + i && <Loader2 size={13} className="animate-spin" />}{t('coach.useTake')}
              </Button>
            </div>
          ))}
          <p className="text-[11px] text-mute">{t('coach.takeHint')}</p>
        </div>
      )}
      {error && <p className="text-xs text-err">{error}</p>}
    </div>
  );
}

/** What the check says about the film as a whole (not about one shot), under the script. */
export function FilmAdvice({ advice }: { advice: Finding[] }) {
  const { t, lang } = useT();
  const whole = advice.filter((a) => !a.shot);
  if (!whole.length) return null;
  return (
    <div className="space-y-1.5 rounded-lg bg-warn/10 p-2.5 text-[13px]">
      <div className="flex items-center gap-1.5 text-xs font-medium"><Lightbulb size={13} aria-hidden />{t('coach.film')}</div>
      {whole.map((a, i) => <p key={i} className="leading-snug text-ink">{ADVICE[a.code]?.[lang] ?? a.code}</p>)}
    </div>
  );
}

/** A short guide for the step the film is at: what is made, what to look at, when to say yes. */
export function StepGuide({ step, name }: { step: string | null; name: string }) {
  const { t, lang } = useT();
  const guide = useGuide();
  const words = step ? STEP_GUIDE[step] : undefined;
  if (!guide || !words) return null;
  return (
    <div className="border-t border-line bg-pri-s/40 px-4 py-3 text-[13px]">
      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-ink"><GraduationCap size={14} aria-hidden /><span className="flex-1">{t('guide.step', { step: name })}</span>
        <button type="button" onClick={() => setGuide(false)} aria-label={t('guide.hide')} title={t('guide.hide')} className="text-mute hover:text-ink"><X size={14} /></button>
      </div>
      <p className="leading-snug text-dim">{words.what[lang]}</p>
      <p className="mt-1 leading-snug text-dim"><span className="text-ink">{t('guide.look')}</span>{words.look[lang]}</p>
      <p className="mt-1 leading-snug text-dim"><span className="text-ink">{t('guide.ok')}</span>{words.ok[lang]}</p>
    </div>
  );
}

/** After the film is joined: one press says what a viewer might feel, and the chat turns it into a change. */
export function AfterFilm({ send }: { send: (text: string) => Promise<void> }) {
  const { t, lang } = useT();
  const guide = useGuide();
  const [busy, setBusy] = useState(false);
  if (!guide) return null;
  return (
    <div className="border-t border-line px-3 pt-3 text-xs">
      <div className="mb-1.5 text-dim">{t('guide.after')}</div>
      <div className="flex flex-wrap gap-1.5">
        {AFTER.map((a) => (
          <button key={a.en} type="button" disabled={busy} onClick={() => { setBusy(true); void send(a[lang]).finally(() => setBusy(false)); }} className="rounded-full bg-soft px-2.5 py-1 text-dim hover:bg-line hover:text-ink disabled:opacity-50">{a[lang]}</button>
        ))}
      </div>
    </div>
  );
}

/**
 * The questions before a script is written. Answers are optional; what is answered goes along with the
 * idea as the maker's wishes.
 */
export function BriefModal({ close, go }: { close: () => void; go: (notes: string) => void }) {
  const { t, lang } = useT();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const set = (id: string, value: string) => setAnswers((a) => ({ ...a, [id]: value }));
  const notes = () => BRIEF.map((q) => [q.label, (answers[q.id] ?? '').trim()] as const).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n');
  return (
    <Modal title={t('brief.title')} close={close} closeLabel={t('node.close')} wide>
      <p className="mb-4 text-sm text-dim">{t('brief.about')}</p>
      <div className="space-y-4">
        {BRIEF.map((q, i) => (
          <div key={q.id}>
            <div className="mb-1.5 text-sm font-medium">{i + 1}. {q.ask[lang]}</div>
            {q.picks.length > 0 && (
              <div className="mb-1.5 flex flex-wrap gap-1.5">
                {q.picks.map((p) => <button key={p.en} type="button" aria-pressed={answers[q.id] === p[lang]} onClick={() => set(q.id, answers[q.id] === p[lang] ? '' : p[lang])} className={cx('rounded-full border px-3 py-1 text-xs', answers[q.id] === p[lang] ? 'border-pri bg-pri-s text-ink' : 'border-line text-dim hover:text-ink')}>{p[lang]}</button>)}
              </div>
            )}
            <input className={inputClass} value={answers[q.id] ?? ''} maxLength={150} placeholder={t('brief.own')} aria-label={q.ask[lang]} onChange={(e) => set(q.id, e.target.value)} />
          </div>
        ))}
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Button kind="primary" onClick={() => go(notes())}>{t('brief.go')}</Button>
        <Button kind="ghost" onClick={() => go('')}>{t('brief.skip')}</Button>
        <span className="min-w-0 flex-1 text-xs text-mute">{t('brief.hint')}</span>
      </div>
    </Modal>
  );
}
