import { ArrowRight, Play, Sparkles, Wand2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, type Work } from '../api';
import { useT } from '../i18n';
import { STYLES } from '../styles';
import { Modal, cx } from '../ui';

// Films their makers chose to show, the button that starts "the same kind" from one, and the one-sentence
// box of the visitors' page. What a visitor typed or picked waits in the tab's storage until they are signed in.

const IDEA = 'video.idea';
const LIKE = 'video.like';

/** Keeps what the visitor wants to make until the form for a new film opens. */
export const keep = (what: { idea?: string; like?: string }) => {
  if (what.idea !== undefined) sessionStorage.setItem(IDEA, what.idea);
  if (what.like !== undefined) sessionStorage.setItem(LIKE, what.like);
};
/** Hands over what was kept, once. */
export const taken = (): { idea: string; like: string } => {
  const out = { idea: sessionStorage.getItem(IDEA) ?? '', like: sessionStorage.getItem(LIKE) ?? '' };
  sessionStorage.removeItem(IDEA);
  sessionStorage.removeItem(LIKE);
  return out;
};

export function useWorks(): Work[] | null {
  const [works, setWorks] = useState<Work[] | null>(null);
  useEffect(() => { void api<{ works: Work[] }>('/works').then((r) => setWorks(r.works), () => setWorks([])); }, []);
  return works;
}

/** A film that plays without sound: by itself, or while the pointer is on it. */
export function Film({ film, poster, className, auto }: { film: string; poster?: string | null; className?: string; auto?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [on, setOn] = useState(!!auto);
  return (
    <div className={cx('group relative overflow-hidden bg-black', className)}
      onMouseEnter={() => { if (!auto) { setOn(true); void ref.current?.play().catch(() => undefined); } }}
      onMouseLeave={() => { if (!auto) { setOn(false); ref.current?.pause(); } }}>
      <video ref={ref} src={film} poster={poster ?? undefined} muted loop playsInline autoPlay={auto} preload={auto ? 'auto' : poster ? 'none' : 'metadata'} className="h-full w-full object-cover" />
      {!on && <span className="pointer-events-none absolute inset-0 flex items-center justify-center"><span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur"><Play size={20} /></span></span>}
    </div>
  );
}

export function WorkCard({ work, same }: { work: Work; same: (id: string) => void }) {
  const { t, lang } = useT();
  // A look picked from the cards is shown by its name; one written by hand as it was written.
  const look = STYLES.find((x) => x.words === work.style)?.[lang] ?? work.style;
  const [open, setOpen] = useState(false);
  const facts = `${work.seconds}s · ${work.aspect} · ${t('work.shots', { n: work.shots })} · ${look}`;
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-card">
      <button type="button" onClick={() => setOpen(true)} aria-label={t('work.open')} className="block w-full cursor-pointer text-left"><Film film={work.film} poster={work.cover} className="aspect-video" /></button>
      {open && (
        <Modal title={work.idea} close={() => setOpen(false)} closeLabel={t('node.close')} wide>
          {/* The film with its sound, large; the list around it only plays it silently. */}
          <video src={work.film} poster={work.cover ?? undefined} controls autoPlay playsInline className="max-h-[62vh] w-full rounded-xl bg-black" />
          <div className="mt-4 flex flex-wrap items-center gap-4">
            <div className="min-w-0 flex-1">
              <p className="text-sm text-ink">“{work.idea}”</p>
              <p className="mt-1 text-xs text-mute">{facts}</p>
            </div>
            <button type="button" onClick={() => { setOpen(false); same(work.id); }} className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full bg-pri px-5 text-sm font-medium text-pri-ink transition hover:brightness-110">
              <Wand2 size={15} aria-hidden />{t('work.same')}
            </button>
          </div>
        </Modal>
      )}
      <div className="flex flex-1 flex-col p-4">
        <p className="line-clamp-2 flex-1 text-sm text-ink">“{work.idea}”</p>
        <p className="mt-1.5 truncate text-xs text-mute">{facts}</p>
        <button type="button" onClick={() => same(work.id)} className="mt-3 inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-pri-s text-sm font-medium text-ink transition hover:bg-pri hover:text-pri-ink">
          <Wand2 size={14} aria-hidden />{t('work.same')}
        </button>
      </div>
    </div>
  );
}

/** One sentence in, a film out: the box that says what the service does by letting the visitor do it. */
export function PromptBox({ go, examples, className }: { go: (idea: string) => void; examples: string[]; className?: string }) {
  const { t } = useT();
  const [idea, setIdea] = useState('');
  return (
    <div className={className}>
      <form onSubmit={(e) => { e.preventDefault(); if (idea.trim().length >= 2) go(idea.trim()); }}
        className="flex items-center gap-2 rounded-2xl border border-line bg-card/90 p-2 shadow-xl shadow-black/30 backdrop-blur focus-within:border-pri">
        <Sparkles size={18} aria-hidden className="ml-2 shrink-0 text-pri" />
        <input value={idea} onChange={(e) => setIdea(e.target.value)} maxLength={300} placeholder={t('work.promptHint')} aria-label={t('work.promptHint')}
          className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-mute" />
        <button type="submit" disabled={idea.trim().length < 2} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[linear-gradient(100deg,#38bdf8,#818cf8_55%,#c084fc)] px-5 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-50">
          {t('work.make')}<ArrowRight size={15} aria-hidden />
        </button>
      </form>
      <div className="mt-3 flex flex-wrap gap-2">
        {examples.map((x) => (
          <button key={x} type="button" onClick={() => setIdea(x)} className="max-w-full truncate rounded-full border border-line px-3 py-1 text-xs text-dim hover:border-dim hover:text-ink">{x}</button>
        ))}
      </div>
    </div>
  );
}
