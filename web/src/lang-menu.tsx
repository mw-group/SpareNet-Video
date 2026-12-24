import { CN, JP, US } from 'country-flag-icons/react/1x1';
import { useEffect, useRef, useState } from 'react';
import { LANGS, setLang, useT, type Lang } from './i18n';
import { Leaving, cx } from './ui';

// The language is chosen from a round flag that opens a short list, the same way on every page.
// The flags are drawn pictures from the icon package, never emoji, and each gets a size from its class:
// on their own they would fill whatever holds them.

const FLAG: Record<Lang, typeof JP> = { ja: JP, zh: CN, en: US };
/** A thin ring, so that a flag with a white field keeps its edge on a light surface. */
const ROUND = 'block shrink-0 overflow-hidden rounded-full ring-1 ring-ink/15';

/** `up` opens the list above the button (for the foot of a menu); `label` shows the language's name next to the flag. */
export function LangMenu({ up, label }: { up?: boolean; label?: boolean }) {
  const { t, lang } = useT();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('mousedown', away); window.removeEventListener('keydown', key); };
  }, [open]);
  const Now = FLAG[lang];
  const name = LANGS.find((l) => l.id === lang)?.label ?? '';
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-haspopup="listbox" aria-expanded={open} aria-label={`${t('lang.choose')}: ${name}`} title={label ? undefined : name}
        className={cx('flex items-center gap-2.5 rounded-full text-sm text-dim hover:text-ink', label ? 'h-10 w-full px-2.5 hover:bg-soft' : 'h-[30px] w-[30px] justify-center')}>
        <span className={cx(ROUND, label ? 'h-5 w-5' : 'h-[30px] w-[30px]')}><Now aria-hidden className="h-full w-full" /></span>
        {label && <span className="min-w-0 flex-1 truncate text-left">{name}</span>}
      </button>
      {open && <Leaving<HTMLUListElement>>{(leave) => (
        <ul ref={leave} role="listbox" aria-label={t('lang.choose')} className={cx('pop-in absolute z-50 min-w-40 rounded-xl border border-line bg-card p-1 shadow-2xl', up ? 'bottom-full left-0 mb-2' : 'top-full right-0 mt-2')}>
          {LANGS.map((l) => {
            const Flag = FLAG[l.id];
            return (
              <li key={l.id}>
                <button type="button" role="option" aria-selected={l.id === lang} onClick={() => { setLang(l.id); setOpen(false); }}
                  className={cx('flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm hover:bg-soft', l.id === lang ? 'text-ink' : 'text-dim')}>
                  <span className={cx(ROUND, 'h-5 w-5')}><Flag aria-hidden className="h-full w-full" /></span>{l.label}
                </button>
              </li>
            );
          })}
        </ul>
      )}</Leaving>}
    </div>
  );
}
