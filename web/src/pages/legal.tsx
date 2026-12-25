// The terms of use and the privacy policy: public pages anyone can read, signed in or not.

import { type ReactNode } from 'react';
import { useT, type Key } from '../i18n';
import { PRIVACY } from '../legal/privacy';
import { TERMS } from '../legal/terms';
import { TOKUSHOHO } from '../legal/tokushoho';
import { Link } from '../router';
import { cx } from '../ui';

export type LegalKind = 'terms' | 'privacy' | 'tokushoho';
export const LEGAL_KINDS: LegalKind[] = ['terms', 'privacy', 'tokushoho'];
const DOCS = { terms: TERMS, privacy: PRIVACY, tokushoho: TOKUSHOHO };

export function LegalPage({ kind, name, langs }: { kind: LegalKind; name: string; langs: ReactNode }) {
  const { t, lang } = useT();
  const doc = DOCS[kind][lang];
  const named = (s: string) => s.replaceAll('{name}', name);
  const tab = (k: LegalKind) => <Link to={'/' + k} className={cx('rounded-full px-3 py-1.5 text-sm', k === kind ? 'bg-pri-s text-ink' : 'text-dim hover:text-ink')}>{t(('legal.' + k) as Key)}</Link>;
  return (
    <div className="h-full overflow-y-auto">
      <header className="sticky top-0 z-10 border-b border-line/60 bg-bg/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-4xl items-center gap-2 px-5">
          <Link to="/" className="mr-2 flex items-center gap-2 text-base font-semibold"><img src="/logo.webp" alt="" className="h-7 w-7" />{name}</Link>
          {LEGAL_KINDS.map((k) => <span key={k}>{tab(k)}</span>)}
          <div className="flex-1" />
          {langs}
        </div>
      </header>
      <article className="mx-auto max-w-3xl px-5 py-10 text-[15px] leading-7">
        <h1 className="text-2xl font-semibold">{doc.title}</h1>
        {doc.intro.map((p, i) => <p key={i} className={cx('mt-4', i ? 'text-sm text-dim' : '')}>{named(p)}</p>)}
        {doc.sections.map((s) => (
          <section key={s.h}>
            <h2 className="mt-9 mb-2 text-base font-semibold">{s.h}</h2>
            {s.p.map((p, i) => <p key={i} className="mt-2 text-dim">{named(p)}</p>)}
          </section>
        ))}
        <footer className="mt-10 border-t border-line pt-4 text-sm text-mute">{doc.foot.map((p) => <p key={p}>{p}</p>)}</footer>
      </article>
    </div>
  );
}
