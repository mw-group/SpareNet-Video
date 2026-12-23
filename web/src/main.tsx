import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';
import { ApiError, api, type Config, type Me } from './api';
import { LANGS, setLang, useT, type Key, type T } from './i18n';
import { ListPage } from './pages/list';
import { ProjectPage } from './pages/project';
import { Link, Router, match, usePath } from './router';
import { Button, inputClass } from './ui';

/** What to show a person when a call fails. */
export function errorText(e: unknown, t: T, has: (k: string) => k is Key): string {
  const code = e instanceof ApiError ? e.code : 'unknown';
  const key = 'err.' + code;
  return has(key) ? t(key) : t('err.other', { code });
}

function SignIn({ config, done }: { config: Config; done: () => void }) {
  const { t, has } = useT();
  const [email, setEmail] = useState('me@dev.local');
  const [error, setError] = useState('');
  const go = async () => {
    try { await api('/session', { email }); done(); } catch (e) { setError(errorText(e, t, has)); }
  };
  return (
    <div className="mx-auto mt-24 w-full max-w-sm rounded-2xl border border-line bg-card p-6">
      <h1 className="mb-4 text-lg font-semibold">{t('app.signIn')}</h1>
      {config.devLogin ? (
        <form onSubmit={(e) => { e.preventDefault(); void go(); }} className="space-y-3">
          <p className="text-sm text-dim">{t('app.devOnly')}</p>
          <input className={inputClass} type="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-label={t('app.email')} />
          {error && <p className="text-sm text-err">{error}</p>}
          <Button kind="primary" type="submit" className="w-full">{t('app.signIn')}</Button>
        </form>
      ) : (
        // The shared account sign-in form goes here once it is connected (docs/开发清单.md, A3).
        <p className="text-sm text-dim">{t('err.sign_in')}</p>
      )}
    </div>
  );
}

function App() {
  const { t, lang } = useT();
  const path = usePath();
  const [me, setMe] = useState<Me | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const load = useCallback(() => { void api<Me>('/me').then(setMe, () => setMe({ user: null, balance: null })); }, []);
  useEffect(() => { load(); void api<Config>('/config').then(setConfig); }, [load]);
  if (!me || !config) return null;

  const project = match('/p/:id', path);
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-4 border-b border-line bg-panel px-4">
        <Link to="/" className="text-base font-semibold">{t('app.name')}</Link>
        <div className="flex-1" />
        {me.user && me.balance && (
          <div className="text-sm text-dim">
            {t('app.credits')} <span className="font-semibold text-ink">{me.balance.free.toLocaleString()}</span>
            {me.balance.held > 0 && <span className="ml-2 text-mute">{t('app.held', { n: me.balance.held })}</span>}
          </div>
        )}
        {me.user && config.devLogin && <Button size="sm" onClick={() => void api('/dev/topup', { amount: 1000 }).then(load)}>{t('app.testCredits')}</Button>}
        <div className="flex rounded-full bg-soft p-0.5">
          {LANGS.map((l) => (
            <button key={l.id} type="button" onClick={() => setLang(l.id)} className={'h-7 rounded-full px-2.5 text-xs ' + (lang === l.id ? 'bg-pri text-pri-ink' : 'text-dim hover:text-ink')}>{l.label}</button>
          ))}
        </div>
        {me.user && <Button size="sm" kind="ghost" onClick={() => void api('/session', undefined, 'DELETE').then(load)}>{t('app.signOut')}</Button>}
      </header>
      <main className="min-h-0 flex-1">
        {!me.user ? <SignIn config={config} done={load} />
          : project ? <ProjectPage key={project.id} id={project.id} onBalance={load} />
          : <ListPage config={config} />}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Router><App /></Router></StrictMode>);
