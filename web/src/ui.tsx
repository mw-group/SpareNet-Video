// Shared interface parts. No browser-native confirm or alert is used anywhere.

import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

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

/** `sticky` is for windows with a lot typed into them: only the close button shuts those, not Escape or a click beside them. */
export function Modal({ title, close, closeLabel, children, wide, sticky }: { title: string; close: () => void; closeLabel: string; children: ReactNode; wide?: boolean; sticky?: boolean }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape' && !sticky) close(); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [close, sticky]);
  return createPortal(
    <div className="sheet-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !sticky) close(); }}>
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
