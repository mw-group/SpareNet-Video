import { BadgeCheck, Clapperboard, Coins, FolderOpen, Globe, Images, LayoutTemplate, LogOut, PanelLeftClose, PanelLeftOpen, Plus, ShieldCheck } from 'lucide-react';
import { StrictMode, useCallback, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';
import { ApiError, api, type Config, type Me } from './api';
import { LANGS, setLang, useT, type Key, type T } from './i18n';
import { AdminPage } from './pages/admin';
import { Landing } from './pages/landing';
import { ListPage, ProjectsPage } from './pages/list';
import { CreditsPage, LibraryPage, TechniquesPage, TemplatesPage } from './pages/more';
import { ProjectPage } from './pages/project';
import { Link, Router, match, navigate, useLocationKey, usePath } from './router';
import { Button, cx, inputClass } from './ui';

/** What to show a person when a call fails. */
export function errorText(e: unknown, t: T, has: (k: string) => k is Key): string {
  const code = e instanceof ApiError ? e.code : 'unknown';
  const key = 'err.' + code;
  return has(key) ? t(key) : t('err.other', { code });
}

function SignIn({ config, done }: { config: Config; done: () => void }) {
  const { t, has } = useT();
  const accounts = config.accounts;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [devEmail, setDevEmail] = useState('me@dev.local');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<string | void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try { const problem = await work(); if (problem) setError(problem); else done(); } catch (e) { setError(errorText(e, t, has)); } finally { setBusy(false); }
  };

  // The password goes straight from this page to the account system. Our own server only ever sees the
  // short-lived token that comes back.
  const withPassword = () => run(async () => {
    if (!accounts) return;
    if (!email.trim() || !password) return t('app.enterBoth');
    const res = await fetch(`${accounts.url}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { apikey: accounts.key, 'content-type': 'application/json' }, body: JSON.stringify({ email: email.trim(), password }),
    }).catch(() => null);
    if (!res) return t('app.noAccountService');
    if (!res.ok) return t('app.wrongSignIn');
    const { access_token } = (await res.json()) as { access_token: string };
    await api('/session', { token: access_token });
  });

  return (
    <div className="mx-auto mt-24 w-full max-w-sm rounded-2xl border border-line bg-card p-6">
      <h1 className="mb-4 text-lg font-semibold">{t('app.signIn')}</h1>
      {accounts ? (
        <form onSubmit={(e) => { e.preventDefault(); void withPassword(); }} className="space-y-3">
          <p className="text-sm text-dim">{t('app.signInHint')}</p>
          <input className={inputClass} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('app.email')} aria-label={t('app.email')} />
          <input className={inputClass} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t('app.password')} aria-label={t('app.password')} />
          <Button kind="primary" type="submit" className="w-full" disabled={busy}>{t('app.signIn')}</Button>
        </form>
      ) : !config.devLogin && <p className="text-sm text-dim">{t('err.no_accounts')}</p>}
      {error && <p className="mt-3 text-sm text-err">{error}</p>}
      {config.devLogin && (
        <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api('/session', { email: devEmail }); }); }} className={'space-y-3 ' + (accounts ? 'mt-6 border-t border-line pt-5' : '')}>
          <p className="text-sm text-dim">{t('app.devOnly')}</p>
          <input className={inputClass} type="email" value={devEmail} onChange={(e) => setDevEmail(e.target.value)} aria-label={t('app.email')} />
          <Button type="submit" className="w-full" disabled={busy}>{t('app.devTitle')}</Button>
        </form>
      )}
    </div>
  );
}

function App() {
  const { t, lang } = useT();
  const path = usePath();
  const place = useLocationKey();
  const [me, setMe] = useState<Me | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const load = useCallback(() => { void api<Me>('/me').then(setMe, () => setMe({ user: null, balance: null })); }, []);
  useEffect(() => { load(); void api<Config>('/config').then(setConfig); }, [load]);
  if (!me || !config) return null;

  const project = match('/p/:id', path);
  const langs = (
    <div className="flex rounded-full bg-soft p-0.5">
      {LANGS.map((l) => (
        <button key={l.id} type="button" onClick={() => setLang(l.id)} className={'h-7 flex-1 rounded-full px-2.5 text-xs ' + (lang === l.id ? 'bg-pri text-pri-ink' : 'text-dim hover:text-ink')}>{l.label}</button>
      ))}
    </div>
  );
  // The page for visitors can be looked at while signed in too, at its own address.
  if (path === '/welcome') return <Landing name={t('app.name')} langs={langs} enter={() => navigate(me.user ? '/' : '/signin')} />;
  if (!me.user) {
    // A visitor gets the page that explains the service; signing in is one click away from anywhere on it.
    if (path !== '/signin') return <Landing name={t('app.name')} langs={langs} enter={() => navigate('/signin')} />;
    return (
      <div className="flex h-full flex-col">
        <header className="flex h-14 shrink-0 items-center gap-4 px-4"><Link to="/" className="flex items-center gap-2 text-base font-semibold"><img src="/logo.webp" alt="" className="h-7 w-7" />{t('app.name')}</Link><div className="flex-1" />{langs}</header>
        <main className="min-h-0 flex-1"><SignIn config={config} done={() => { navigate('/'); load(); }} /></main>
      </div>
    );
  }
  return (
    <div className="flex h-full">
      {/* A project's page is all canvas: no menu there. */}
      {!project && <Side me={me} config={config} path={path} langs={langs} reload={load} />}
      <main className="min-h-0 min-w-0 flex-1">
        {me.admin && path.startsWith('/admin') ? <AdminPage />
          : project ? <ProjectPage key={project.id} id={project.id} onBalance={load} chat={config.chat} retake={!!config.retake} />
          : path === '/projects' ? <ProjectsPage />
          : path === '/library' ? <LibraryPage />
          : path === '/templates' ? <TemplatesPage />
          : path === '/techniques' ? <TechniquesPage />
          : path === '/credits' ? <CreditsPage devLogin={config.devLogin} reload={load} />
          : <ListPage key={place} config={config} />}
      </main>
    </div>
  );
}

/**
 * The menu down the left side: where one can go, and at the foot the credits, the language and the way out.
 * It can be folded to a strip of icons.
 */
function Side({ me, config, path, langs, reload }: { me: Me; config: Config; path: string; langs: ReactNode; reload: () => void }) {
  const { t, lang } = useT();
  const [folded, setFolded] = useState(() => localStorage.getItem('video.menu') === 'folded');
  const small = folded;
  const fold = () => setFolded((f) => { localStorage.setItem('video.menu', f ? 'open' : 'folded'); return !f; });
  const row = 'flex h-10 items-center gap-3 rounded-xl text-sm ' + (small ? 'w-10 justify-center' : 'px-3');
  const item = (to: string, icon: ReactNode, label: string, on = false) => (
    <Link key={label} to={to} title={small ? label : undefined} className={cx(row, on ? 'bg-pri-s text-ink' : 'text-dim hover:bg-soft hover:text-ink')}><span className={on ? 'text-pri' : ''}>{icon}</span>{!small && <span className="truncate">{label}</span>}</Link>
  );
  const next = LANGS[(LANGS.findIndex((l) => l.id === lang) + 1) % LANGS.length];
  return (
    <nav aria-label={t('nav.menu')} className={cx('flex shrink-0 flex-col gap-1 border-r border-line bg-panel py-3 transition-[width]', small ? 'w-[60px] items-center px-2.5' : 'w-56 px-3')}>
      <div className={cx('mb-2 flex h-10 items-center', small ? 'justify-center' : 'gap-2 px-1')}>
        {!small && <Link to="/" className="flex min-w-0 flex-1 items-center gap-2 text-base font-semibold"><img src="/logo.webp" alt="" className="h-7 w-7" />{t('app.name')}</Link>}
        <button type="button" onClick={fold} title={t(folded ? 'nav.open' : 'nav.fold')} aria-label={t(folded ? 'nav.open' : 'nav.fold')} aria-expanded={!folded} className="inline-flex h-9 w-9 items-center justify-center rounded-full text-dim hover:bg-soft hover:text-ink">{folded ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button>
      </div>
      {item('/', <Plus size={17} />, t('nav.new'), path === '/')}
      {item('/projects', <FolderOpen size={17} />, t('nav.projects'), path === '/projects')}
      {item('/library', <Images size={17} />, t('nav.assets'), path === '/library')}
      {item('/templates', <LayoutTemplate size={17} />, t('nav.templates'), path === '/templates')}
      {item('/techniques', <Clapperboard size={17} />, t('nav.techniques'), path === '/techniques')}
      {item('/credits', <Coins size={17} />, t('nav.credits'), path === '/credits')}
      <div className="flex-1" />
      {me.balance && (small
        ? <div title={`${t('app.credits')} ${me.balance.free.toLocaleString()}`} className="flex w-10 flex-col items-center text-[10px] leading-tight text-dim"><BadgeCheck size={15} className="text-pri" /><span className="font-semibold text-ink">{me.balance.free >= 10000 ? Math.floor(me.balance.free / 1000) + 'k' : me.balance.free}</span></div>
        : (
          <div className="rounded-xl bg-soft/60 px-3 py-2 text-sm">
            <div className="text-xs text-dim">{t('app.credits')}</div>
            <div className="text-lg font-semibold">{me.balance.free.toLocaleString()}</div>
            {me.balance.held > 0 && <div className="text-xs text-mute">{t('app.held', { n: me.balance.held })}</div>}
            {config.devLogin && <Button size="sm" className="mt-2 w-full" onClick={() => void api('/dev/topup', { amount: 1000 }).then(reload)}>{t('app.testCredits')}</Button>}
          </div>
        ))}
      {small
        ? <button type="button" onClick={() => setLang(next.id)} title={`${LANGS.find((l) => l.id === lang)?.label} → ${next.label}`} aria-label={`${LANGS.find((l) => l.id === lang)?.label} → ${next.label}`} className={cx(row, 'text-dim hover:bg-soft hover:text-ink')}><Globe size={17} /></button>
        : <div className="mt-2">{langs}</div>}
      {me.admin && item('/admin', <ShieldCheck size={17} />, t('app.admin'), path.startsWith('/admin'))}
      <button type="button" onClick={() => void api('/session', undefined, 'DELETE').then(reload)} title={small ? t('app.signOut') : undefined} aria-label={t('app.signOut')} className={cx(row, 'text-dim hover:bg-soft hover:text-ink')}><LogOut size={17} />{!small && <span className="min-w-0 flex-1 truncate text-left">{t('app.signOut')}</span>}</button>
      {!small && <div className="truncate px-3 text-[11px] text-mute">{me.user?.email}</div>}
    </nav>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Router><App /></Router></StrictMode>);
