// Shared interface parts. No browser-native confirm or alert is used anywhere.

import { X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

/** Narrower than this is a phone held upright: the same line as the `md` step of the styles. */
const PHONE = '(max-width: 767px)';

/** True on a screen as narrow as a phone; follows the window when it is resized or turned. */
export function usePhone(): boolean {
  return useSyncExternalStore(
    (changed) => { const m = window.matchMedia(PHONE); m.addEventListener('change', changed); return () => m.removeEventListener('change', changed); },
    () => window.matchMedia(PHONE).matches,
  );
}

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

type ButtonKind = 'primary' | 'soft' | 'ghost';
const BUTTON: Record<ButtonKind, string> = {
  primary: 'bg-pri text-pri-ink hover:brightness-110',
  soft: 'bg-soft text-ink hover:bg-line',
  ghost: 'text-dim hover:text-ink hover:bg-soft',
};

export function Button({ kind = 'soft', size = 'md', className, children, ...rest }: {
  kind?: ButtonKind; size?: 'sm' | 'md'; className?: string; children: ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const pad = size === 'sm' ? 'h-8 px-3 text-[13px]' : 'h-10 px-4 text-sm';
  return (
    <button type="button" {...rest}
      className={cx('inline-flex items-center justify-center gap-2 rounded-full font-medium whitespace-nowrap transition disabled:opacity-50 disabled:cursor-not-allowed', pad, BUTTON[kind], className)}>
      {children}
    </button>
  );
}

export type Tone = 'neutral' | 'pri' | 'ok' | 'warn' | 'err';
const TONE: Record<Tone, string> = {
  neutral: 'bg-soft text-dim',
  pri: 'bg-pri-s text-pri',
  ok: 'bg-ok/15 text-ok',
  warn: 'bg-warn/15 text-warn',
  err: 'bg-err/15 text-err',
};

export function Pill({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx('inline-flex h-6 items-center rounded-full px-2.5 text-xs font-medium whitespace-nowrap', TONE[tone])}>{children}</span>;
}

export const inputClass = 'w-full rounded-xl border border-line bg-panel px-3 py-2 text-sm text-ink placeholder:text-mute outline-none focus:border-pri';

/** What each way of coming in turns into when the thing goes away; the other entrances are simply dropped. */
const LEAVE: Record<string, string> = { 'sheet-in': 'sheet-out', 'box-in': 'box-out', 'pop-in': 'pop-out', 'side-in': 'side-out' };
const ENTER = [...Object.keys(LEAVE), 'fade-in', 'page-in'];

/**
 * Lets a window, menu or panel leave with a short animation however it was closed. Put the returned ref on
 * its outer element. When that element is taken out of the page, a lifeless copy takes its place for the
 * length of the animation and then goes too. Nothing is shown when the surrounding page went with it, or
 * when the person asked for less motion.
 */
export function useLeave<T extends HTMLElement>(own?: RefObject<T | null>) {
  const mine = useRef<T>(null);
  const ref = own ?? mine;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    return () => {
      const parent = el.parentNode, next = el.nextSibling;
      if (!parent || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const all = (root: Element) => [root, ...root.querySelectorAll('*')];
      const live = all(el);
      const scrolled = live.map((e) => e.scrollTop);
      const typed = live.map((e) => (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement ? e.value : null));
      // Decided a moment later: an element still in the page was not really closed (React's development double run).
      queueMicrotask(() => {
        if (el.isConnected || !parent.isConnected) return;
        const ghost = el.cloneNode(true) as HTMLElement;
        const copy = all(ghost);
        copy.forEach((e, i) => {
          for (const name of ENTER) if (e.classList.contains(name)) { e.classList.remove(name); if (LEAVE[name]) e.classList.add(LEAVE[name]!); }
          if (e instanceof HTMLMediaElement) { e.removeAttribute('autoplay'); e.muted = true; e.preload = 'none'; }
          if (typed[i] !== null && typed[i] !== undefined) (e as HTMLInputElement).value = typed[i]!;
        });
        ghost.setAttribute('aria-hidden', 'true');
        ghost.inert = true;
        ghost.style.pointerEvents = 'none';
        parent.insertBefore(ghost, next && next.parentNode === parent ? next : null);
        copy.forEach((e, i) => { if (scrolled[i]) e.scrollTop = scrolled[i]!; });
        setTimeout(() => ghost.remove(), 170);
      });
    };
  }, []);
  return ref;
}

/** For something shown only now and then inside a larger part: gives its outer element the ref of useLeave. */
export function Leaving<T extends HTMLElement = HTMLDivElement>({ children }: { children: (ref: RefObject<T | null>) => ReactNode }) {
  return <>{children(useLeave<T>())}</>;
}

/** `sticky` is for windows with a lot typed into them: only the close button shuts those, not Escape or a click beside them. */
export function Modal({ title, close, closeLabel, children, wide, sticky }: { title: string; close: () => void; closeLabel: string; children: ReactNode; wide?: boolean; sticky?: boolean }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape' && !sticky) close(); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [close, sticky]);
  const leave = useLeave<HTMLDivElement>();
  return createPortal(
    <div ref={leave} className="sheet-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !sticky) close(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className={cx('box-in flex max-h-[85vh] w-full flex-col rounded-2xl border border-line bg-card', wide ? 'max-w-4xl' : 'max-w-2xl')}>
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="text-base font-semibold">{title}</h2>
          <button type="button" aria-label={closeLabel} title={closeLabel} onClick={close} className="inline-flex h-9 w-9 items-center justify-center rounded-full text-dim hover:bg-soft hover:text-ink"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
