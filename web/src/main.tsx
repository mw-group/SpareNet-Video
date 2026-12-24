import { BadgeCheck, Clapperboard, Coins, FolderOpen, Images, LayoutTemplate, LogOut, PanelLeftClose, PanelLeftOpen, Plus, ShieldCheck } from 'lucide-react';
import { StrictMode, useCallback, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';
import { ApiError, DOLLAR, api, money, type Config, type Me } from './api';
import { useT, type Key, type T } from './i18n';
import { AdminPage } from './pages/admin';
import { Landing } from './pages/landing';
import { ListPage, ProjectsPage } from './pages/list';
import { CreditsPage, LibraryPage, TechniquesPage, TemplatesPage } from './pages/more';
import { ProjectPage } from './pages/project';
import { LangMenu } from './lang-menu';
import { Link, Router, match, navigate, useLocationKey, usePath } from './router';
import { Button, Modal, cx, inputClass } from './ui';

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
  // One box serves both: signing in and making a new account.
  const [fresh, setFresh] = useState(false);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');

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

  // A new account is made in the account system itself. When it wants the address confirmed first, no token
  // comes back, and the person is told to open the mail.
  const withNew = () => run(async () => {
    if (!accounts) return;
    if (!email.trim() || !password) return t('app.enterBoth');
    if (password.length < 8) return t('app.shortPassword');
    const res = await fetch(`${accounts.url}/auth/v1/signup?redirect_to=${encodeURIComponent(location.origin + '/signin')}`, {
      method: 'POST', headers: { apikey: accounts.key, 'content-type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), password, data: { display_name: name.trim() || email.trim().split('@')[0], account_type: 'customer' } }),
    }).catch(() => null);
    if (!res) return t('app.noAccountService');
    if (!res.ok) return t('app.signUpFailed');
    const { access_token } = (await res.json()) as { access_token?: string };
    if (access_token) { await api('/session', { token: access_token }); return; }
    setNote(t('app.checkMail'));
    setFresh(false);
    setPassword('');
    return ' ';
  });

  // The other two ways go out to the account system's own page and come back with a token after the "#".
  const leave = (provider: string) => {
    if (!accounts) return;
    location.href = `${accounts.url}/auth/v1/authorize?provider=${encodeURIComponent(provider)}&redirect_to=${encodeURIComponent(location.origin + '/signin')}`;
  };
  const other = 'flex h-10 w-full items-center justify-center gap-2.5 rounded-full border border-line bg-card text-sm text-ink transition hover:bg-soft';

  return (
    <div className="mx-auto w-full max-w-sm py-2">
      {accounts && (
        <div className="mb-4 space-y-2">
          <button type="button" className={other} onClick={() => leave('google')}>
            <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" aria-hidden>
              <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.300-2.100 3.500-5.200 3.500-8.700z" />
              <path fill="#34A853" d="M12 24c3.200 0 6-1.100 8-2.900l-3.900-3c-1.100.700-2.500 1.200-4.100 1.200-3.100 0-5.800-2.100-6.700-5H1.300v3.100A12 12 0 0 0 12 24z" />
              <path fill="#FBBC05" d="M5.300 14.300a7.200 7.200 0 0 1 0-4.600V6.600H1.300a12 12 0 0 0 0 10.800l4-3.100z" />
              <path fill="#EA4335" d="M12 4.800c1.800 0 3.300.600 4.600 1.800l3.400-3.400A12 12 0 0 0 1.300 6.600l4 3.100c.900-2.800 3.600-4.900 6.700-4.900z" />
            </svg>
            {t('app.with', { name: 'Google' })}
          </button>
          <button type="button" className={other} onClick={() => leave('custom:line')}>
            <span aria-hidden className="flex h-[18px] w-[18px] items-center justify-center rounded-[5px] bg-[#06C755] text-[7px] font-bold leading-none text-white">LINE</span>
            {t('app.with', { name: 'LINE' })}
          </button>
          <div className="flex items-center gap-3 pt-2 text-xs text-mute"><span className="h-px flex-1 bg-line" />{t('app.or')}<span className="h-px flex-1 bg-line" /></div>
        </div>
      )}
      {accounts ? (
        <form onSubmit={(e) => { e.preventDefault(); setNote(''); void (fresh ? withNew() : withPassword()); }} className="space-y-3">
          {note && <p className="rounded-xl bg-pri-s px-3 py-2 text-sm text-ink">{note}</p>}
          {fresh && <input className={inputClass} autoComplete="nickname" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('app.name2')} aria-label={t('app.name2')} />}
          <input className={inputClass} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('app.email')} aria-label={t('app.email')} />
          <input className={inputClass} type="password" autoComplete={fresh ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t('app.password')} aria-label={t('app.password')} />
          <Button kind="primary" type="submit" className="w-full" disabled={busy}>{t(fresh ? 'app.signUp' : 'app.signIn')}</Button>
          <button type="button" onClick={() => { setFresh(!fresh); setError(''); setNote(''); }} className="block w-full text-center text-sm text-pri hover:underline">{t(fresh ? 'app.toSignIn' : 'app.toSignUp')}</button>
        </form>
      ) : !config.devLogin && <p className="text-sm text-dim">{t('err.no_accounts')}</p>}
      {error.trim() && <p className="mt-3 text-sm text-err">{error}</p>}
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
  const { t } = useT();
  const path = usePath();
  const place = useLocationKey();
  const [me, setMe] = useState<Me | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  // Signing in happens in a box over the page for visitors, not on a page of its own.
  const [signing, setSigning] = useState(false);
  const load = useCallback(() => { void api<Me>('/me').then(setMe, () => setMe({ user: null, balance: null })); }, []);
  useEffect(() => {
    // Coming back from Google, LINE or a confirmation mail, the account system leaves its token after the "#".
    // It is taken off the address at once and exchanged for our own session; nothing of it is kept here.
    const back = new URLSearchParams(location.hash.slice(1));
    const token = back.get('access_token');
    if (token || back.has('error')) history.replaceState(null, '', location.pathname + location.search);
    const enter = token ? api('/session', { token }).then(() => navigate('/new'), () => navigate('/signin')) : Promise.resolve();
    void enter.then(load);
    void api<Config>('/config').then(setConfig);
  }, [load]);
  if (!me || !config) return null;

  const project = match('/p/:id', path);
  const langs = <LangMenu />;
  // The front page is the site's first address for everyone; signed in, it leads on to the workspace.
  if (path === '/' && me.user) return <Landing name={t('app.name')} langs={langs} signed enter={() => navigate('/new')} />;
  if (!me.user) {
    // A visitor gets the page that explains the service. /signin is the same page with the box open.
    const open = signing || path === '/signin';
    const close = () => { setSigning(false); if (path === '/signin') navigate('/'); };
    return (
      <>
        <Landing name={t('app.name')} langs={langs} enter={() => setSigning(true)} />
        {open && (
          <Modal title={t('app.signIn')} close={close} closeLabel={t('node.close')}>
            <SignIn config={config} done={() => { setSigning(false); navigate('/new'); load(); }} />
          </Modal>
        )}
      </>
    );
  }
  return (
    <div className="flex h-full">
      {/* A project's page is all canvas: no menu there. */}
      {!project && <Side me={me} config={config} path={path} reload={load} />}
      <main className="min-h-0 min-w-0 flex-1">
        {/* One wrapper per place, so that arriving somewhere plays the small arrival animation. */}
        <div key={project ? 'p:' + project.id : path.startsWith('/admin') ? 'admin' : path} className={cx('h-full', project ? 'fade-in' : 'page-in')}>
        {me.admin && path.startsWith('/admin') ? <AdminPage />
          : project ? <ProjectPage key={project.id} id={project.id} onBalance={load} chat={config.chat} retake={!!config.retake} />
          : path === '/projects' ? <ProjectsPage />
          : path === '/library' ? <LibraryPage />
          : path === '/templates' ? <TemplatesPage />
          : path === '/techniques' ? <TechniquesPage />
          : path === '/credits' ? <CreditsPage devLogin={config.devLogin} pay={!!me.pay} reload={load} />
          : <ListPage key={place} config={config} />}
        </div>
      </main>
    </div>
  );
}

/**
 * The menu down the left side: where one can go, and at the foot the credits, the language and the way out.
 * It can be folded to a strip of icons.
 */
function Side({ me, config, path, reload }: { me: Me; config: Config; path: string; reload: () => void }) {
  const { t } = useT();
  const [folded, setFolded] = useState(() => localStorage.getItem('video.menu') === 'folded');
  const small = folded;
  const fold = () => setFolded((f) => { localStorage.setItem('video.menu', f ? 'open' : 'folded'); return !f; });
  const row = 'flex h-10 items-center gap-3 rounded-xl text-sm ' + (small ? 'w-10 justify-center' : 'px-3');
  const item = (to: string, icon: ReactNode, label: string, on = false) => (
    <Link key={label} to={to} title={small ? label : undefined} className={cx(row, on ? 'bg-pri-s text-ink' : 'text-dim hover:bg-soft hover:text-ink')}><span className={on ? 'text-pri' : ''}>{icon}</span>{!small && <span className="truncate">{label}</span>}</Link>
  );
  return (
    <nav aria-label={t('nav.menu')} className={cx('flex shrink-0 flex-col gap-1 border-r border-line bg-panel py-3 transition-[width]', small ? 'w-[60px] items-center px-2.5' : 'w-56 px-3')}>
      <div className={cx('mb-2 flex h-10 items-center', small ? 'justify-center' : 'gap-2 px-1')}>
        {!small && <Link to="/" className="flex min-w-0 flex-1 items-center gap-2 text-base font-semibold"><img src="/logo.webp" alt="" className="h-7 w-7" />{t('app.name')}</Link>}
        <button type="button" onClick={fold} title={t(folded ? 'nav.open' : 'nav.fold')} aria-label={t(folded ? 'nav.open' : 'nav.fold')} aria-expanded={!folded} className="inline-flex h-9 w-9 items-center justify-center rounded-full text-dim hover:bg-soft hover:text-ink">{folded ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button>
      </div>
      {item('/new', <Plus size={17} />, t('nav.new'), path === '/new')}
      {item('/projects', <FolderOpen size={17} />, t('nav.projects'), path === '/projects')}
      {item('/library', <Images size={17} />, t('nav.assets'), path === '/library')}
      {item('/templates', <LayoutTemplate size={17} />, t('nav.templates'), path === '/templates')}
      {item('/techniques', <Clapperboard size={17} />, t('nav.techniques'), path === '/techniques')}
      {item('/credits', <Coins size={17} />, t('nav.credits'), path === '/credits')}
      <div className="flex-1" />
      {me.balance && (small
        ? <div title={`${t('app.credits')} ${money(me.balance.free)}`} className="flex w-10 flex-col items-center text-[10px] leading-tight text-dim"><BadgeCheck size={15} className="text-pri" /><span className="font-semibold text-ink">{me.balance.free >= 10000 ? Math.floor(me.balance.free / 1000) + 'k' : me.balance.free}</span></div>
        : (
          <div className="rounded-xl bg-soft/60 px-3 py-2 text-sm">
            <div className="text-xs text-dim">{t('app.credits')}</div>
            <div className="text-lg font-semibold">{money(me.balance.free)}</div>
            {me.balance.held > 0 && <div className="text-xs text-mute">{t('app.held', { n: money(me.balance.held) })}</div>}
            {config.devLogin && <Button size="sm" className="mt-2 w-full" onClick={() => void api('/dev/topup', { amount: 10 * DOLLAR }).then(reload)}>{t('app.testCredits')}</Button>}
          </div>
        ))}
      <div className={small ? 'flex h-10 items-center justify-center' : ''}><LangMenu up label={!small} /></div>
      {me.admin && item('/admin', <ShieldCheck size={17} />, t('app.admin'), path.startsWith('/admin'))}
      <button type="button" onClick={() => void api('/session', undefined, 'DELETE').then(reload)} title={small ? t('app.signOut') : undefined} aria-label={t('app.signOut')} className={cx(row, 'text-dim hover:bg-soft hover:text-ink')}><LogOut size={17} />{!small && <span className="min-w-0 flex-1 truncate text-left">{t('app.signOut')}</span>}</button>
      {!small && <div className="truncate px-3 text-[11px] text-mute">{me.user?.email}</div>}
    </nav>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Router><App /></Router></StrictMode>);
