import { Clapperboard, Coins, Film, FolderOpen, Images, LayoutDashboard, LayoutTemplate, ListChecks, PanelLeftClose, PanelLeftOpen, Plus, Receipt, ScrollText, Megaphone, Cpu, CreditCard, ShieldAlert, ShieldCheck, SlidersHorizontal, Users } from 'lucide-react';
import { StrictMode, useCallback, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';
import { Account } from './account';
import { ApiError, api, type Config, type Me } from './api';
import { AGREED, Consent } from './consent';
import { useT, type Key, type T } from './i18n';
import { AdminPage } from './pages/admin';
import { Landing } from './pages/landing';
import { LEGAL_KINDS, LegalPage, type LegalKind } from './pages/legal';
import { ListPage, ProjectsPage } from './pages/list';
import { CreditsPage, LibraryPage, TechniquesPage, TemplatesPage } from './pages/more';
import { ProjectPage } from './pages/project';
import { LangMenu } from './lang-menu';
import { Link, Router, match, navigate, useLocationKey, usePath } from './router';
import { Button, Modal, cx, inputClass, usePhone } from './ui';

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
  // A new account is made only by someone who agreed to the terms and said they are an adult.
  const [agreed, setAgreed] = useState(false);
  const held = fresh && !agreed;
  const remember = () => { if (config.terms) localStorage.setItem(AGREED, config.terms); };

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
    if (!agreed) return t('agree.need');
    remember();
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
    if (!accounts || held) return;
    if (fresh) remember();
    location.href = `${accounts.url}/auth/v1/authorize?provider=${encodeURIComponent(provider)}&redirect_to=${encodeURIComponent(location.origin + '/signin')}`;
  };
  const other = 'flex h-10 w-full items-center justify-center gap-2.5 rounded-full border border-line bg-card text-sm text-ink transition hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50';

  return (
    <div className="mx-auto w-full max-w-sm py-2">
      {accounts && (
        <div className="mb-4 space-y-2">
          {held && <p className="text-xs text-dim">{t('agree.need')}</p>}
          <button type="button" className={other} disabled={held} onClick={() => leave('google')}>
            <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" aria-hidden>
              <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.300-2.100 3.500-5.200 3.500-8.700z" />
              <path fill="#34A853" d="M12 24c3.200 0 6-1.100 8-2.900l-3.900-3c-1.100.700-2.500 1.200-4.100 1.200-3.100 0-5.800-2.100-6.700-5H1.300v3.100A12 12 0 0 0 12 24z" />
              <path fill="#FBBC05" d="M5.300 14.300a7.200 7.200 0 0 1 0-4.600V6.600H1.300a12 12 0 0 0 0 10.800l4-3.100z" />
              <path fill="#EA4335" d="M12 4.800c1.800 0 3.300.600 4.600 1.800l3.400-3.400A12 12 0 0 0 1.300 6.600l4 3.100c.900-2.800 3.600-4.900 6.700-4.900z" />
            </svg>
            {t('app.with', { name: 'Google' })}
          </button>
          <button type="button" className={other} disabled={held} onClick={() => leave('custom:line')}>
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
          {fresh && <Consent checked={agreed} set={setAgreed} />}
          <Button kind="primary" type="submit" className="w-full" disabled={busy || held}>{t(fresh ? 'app.signUp' : 'app.signIn')}</Button>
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
  const { t, lang } = useT();
  const path = usePath();
  const place = useLocationKey();
  const [me, setMe] = useState<Me | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  // Signing in happens in a box over the page for visitors, not on a page of its own.
  const [signing, setSigning] = useState(false);
  // An admin account was used away from the office: said once, on top of the page.
  const [refused, setRefused] = useState(false);
  const load = useCallback(() => { void api<Me>('/me').then(setMe, () => setMe({ user: null, balance: null })); }, []);
  useEffect(() => {
    // Coming back from Google, LINE or a confirmation mail, the account system leaves its token after the "#".
    // It is taken off the address at once and exchanged for our own session; nothing of it is kept here.
    const back = new URLSearchParams(location.hash.slice(1));
    const token = back.get('access_token');
    if (token || back.has('error')) history.replaceState(null, '', location.pathname + location.search);
    const enter = token ? api('/session', { token }).then(() => navigate('/new'), (e) => { if (e instanceof ApiError && e.code === 'admin_place') setRefused(true); navigate('/signin'); }) : Promise.resolve();
    void enter.then(load);
    void api<Config>('/config').then(setConfig);
  }, [load]);
  if (!me || !config) return null;

  const project = match('/p/:id', path);
  const langs = <LangMenu />;
  // The terms, the privacy policy and the seller's notice are open to everyone, signed in or not.
  if ((LEGAL_KINDS as string[]).includes(path.slice(1))) return <LegalPage kind={path.slice(1) as LegalKind} name={t('app.name')} langs={langs} />;
  // The front page is the site's first address for everyone; signed in, it leads on to the workspace.
  if (path === '/' && me.user) return <Landing name={t('app.name')} langs={langs} signed enter={() => navigate(me.level ? '/admin' : '/new')} />;
  // The people who run the service have no workspace: wherever they land, they are taken to the admin pages.
  if (me.user && me.level && !path.startsWith('/admin')) { queueMicrotask(() => navigate('/admin')); return null; }
  if (!me.user) {
    // A visitor gets the page that explains the service. /signin is the same page with the box open.
    const open = signing || path === '/signin';
    const close = () => { setSigning(false); if (path === '/signin') navigate('/'); };
    return (
      <>
        {(refused || me.away) && <p role="alert" className="fixed inset-x-0 top-0 z-[60] bg-err px-4 py-2 text-center text-sm text-white">{t('err.admin_place')}</p>}
        <Landing name={t('app.name')} langs={langs} enter={() => setSigning(true)} />
        {open && (
          <Modal title={t('app.signIn')} close={close} closeLabel={t('node.close')}>
            <SignIn config={config} done={() => { setSigning(false); navigate('/new'); load(); }} />
          </Modal>
        )}
      </>
    );
  }
  // Nobody gets further before agreeing to the terms in force.
  if (me.terms && me.agreed === false) return <AgreeFirst terms={me.terms} done={load} name={t('app.name')} langs={langs} />;
  const notice = (config.notice?.[lang] ?? '').trim();
  return (
    <div className="flex h-full flex-col">
      {/* What the people who run the service tell everyone, and the pause for maintenance. */}
      {!me.level && config.maintenance && <p role="status" className="shrink-0 bg-warn/15 px-4 py-2 text-center text-sm text-ink">{t('site.maintenance')}</p>}
      {!me.level && !config.maintenance && config.drain && <p role="status" className="shrink-0 bg-warn/15 px-4 py-2 text-center text-sm text-ink">{t('site.drain')}</p>}
      {!me.level && notice && <p role="status" className="shrink-0 border-b border-line bg-pri-s px-4 py-2 text-center text-sm whitespace-pre-line text-ink">{notice}</p>}
    <div className="flex min-h-0 flex-1">
      {me.suspended && <p role="alert" className="fixed inset-x-0 top-0 z-[60] bg-err px-4 py-2 text-center text-sm text-white">{t('err.suspended')}</p>}
      {/* A project's page is all canvas: no menu there. */}
      {!project && <Side me={me} config={config} path={path} reload={load} />}
      <main className="min-h-0 min-w-0 flex-1">
        {/* One wrapper per place, so that arriving somewhere plays the small arrival animation. */}
        <div key={project ? 'p:' + project.id : path.startsWith('/admin') ? 'admin' : path} className={cx('h-full', project ? 'fade-in' : 'page-in')}>
        {me.level && path.startsWith('/admin') ? <AdminPage level={me.level} sees={me.sees ?? []} />
          : project ? <ProjectPage key={project.id} id={project.id} onBalance={load} chat={config.chat} retake={!!config.retake} />
          : path === '/projects' ? <ProjectsPage />
          : path === '/library' ? <LibraryPage />
          : path === '/templates' ? <TemplatesPage />
          : path === '/techniques' ? <TechniquesPage />
          : path === '/credits' ? <CreditsPage pay={!!me.pay} reload={load} topups={config.topups} />
          : <ListPage key={place} config={config} />}
        </div>
      </main>
    </div>
    </div>
  );
}

/**
 * Shown in place of the workspace to a signed-in person who has not agreed to the terms in force. Someone who
 * ticked the box while making the account a moment ago is not asked twice: that is sent on by itself.
 */
function AgreeFirst({ terms, done, name, langs }: { terms: string; done: () => void; name: string; langs: ReactNode }) {
  const { t, has } = useT();
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const already = localStorage.getItem(AGREED) === terms;
  const send = useCallback(() => {
    setBusy(true);
    void api('/agree', { version: terms, terms: true, adult: true }).then(() => { localStorage.removeItem(AGREED); done(); }, (e) => { setError(errorText(e, t, has)); setBusy(false); });
  }, [terms, done]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (already) send(); }, [already, send]);
  if (already && !error) return null;
  return (
    <>
      <Landing name={name} langs={langs} signed enter={() => undefined} />
      <Modal title={t('agree.title')} close={() => void api('/session', undefined, 'DELETE').then(done)} closeLabel={t('app.signOut')} sticky>
        <div className="mx-auto w-full max-w-sm space-y-4 py-2">
          <p className="text-sm text-dim">{t('agree.lead')}</p>
          <Consent checked={agreed} set={setAgreed} />
          {error && <p className="text-sm text-err">{error}</p>}
          <Button kind="primary" className="w-full" disabled={!agreed || busy} onClick={send}>{t('agree.go')}</Button>
        </div>
      </Modal>
    </>
  );
}

/**
 * The menu down the left side: where one can go, and at the foot the credits, the language and the way out.
 * It can be folded to a strip of icons.
 */
/** The admin pages, in the order of the menu; each is shown to the levels that may read what it needs. */
const ADMIN_MENU: { tab: string; icon: ReactNode; needs: string[] }[] = [
  { tab: 'overview', icon: <LayoutDashboard size={17} />, needs: ['overview'] },
  { tab: 'users', icon: <Users size={17} />, needs: ['users'] },
  { tab: 'work', icon: <ListChecks size={17} />, needs: ['jobs', 'projects'] },
  { tab: 'works', icon: <Film size={17} />, needs: ['works'] },
  { tab: 'blocks', icon: <ShieldAlert size={17} />, needs: ['blocks'] },
  { tab: 'payments', icon: <CreditCard size={17} />, needs: ['payments'] },
  { tab: 'spend', icon: <Receipt size={17} />, needs: ['spend'] },
  { tab: 'models', icon: <Cpu size={17} />, needs: ['models'] },
  { tab: 'settings', icon: <SlidersHorizontal size={17} />, needs: ['settings'] },
  { tab: 'site', icon: <Megaphone size={17} />, needs: ['site'] },
  { tab: 'admins', icon: <ShieldCheck size={17} />, needs: ['admins'] },
  { tab: 'log', icon: <ScrollText size={17} />, needs: ['log'] },
];

function Side({ me, config, path, reload }: { me: Me; config: Config; path: string; reload: () => void }) {
  const { t } = useT();
  const place = useLocationKey();
  const [folded, setFolded] = useState(() => localStorage.getItem('video.menu') === 'folded');
  // A phone has no room for the wide menu: it always gets the narrow rail, with the logo where the fold button is.
  const phone = usePhone();
  const small = folded || phone;
  const fold = () => setFolded((f) => { localStorage.setItem('video.menu', f ? 'open' : 'folded'); return !f; });
  const row = 'flex h-10 items-center gap-3 rounded-xl text-sm ' + (small ? 'w-10 justify-center' : 'px-3');
  const item = (to: string, icon: ReactNode, label: string, on = false) => (
    <Link key={label} to={to} title={small ? label : undefined} className={cx(row, on ? 'bg-pri-s text-ink' : 'text-dim hover:bg-soft hover:text-ink')}><span className={on ? 'text-pri' : ''}>{icon}</span>{!small && <span className="truncate">{label}</span>}</Link>
  );
  return (
    <nav aria-label={t('nav.menu')} className={cx('flex shrink-0 flex-col gap-1 border-r border-line bg-panel py-3 transition-[width]', small ? 'w-[60px] items-center px-2.5 max-md:w-[52px] max-md:px-1.5' : 'w-56 px-3')}>
      <div className={cx('mb-2 flex h-10 items-center', small ? 'justify-center' : 'gap-2 px-1')}>
        {!small && <Link to="/" className="flex min-w-0 flex-1 items-center gap-2 text-base font-semibold"><img src="/logo.webp" alt="" className="h-7 w-7" />{t('app.name')}{me.level && <span className="rounded-full bg-pri-s px-2 py-0.5 text-[10px] font-medium text-pri">{t('app.admin')}</span>}</Link>}
        {phone && <Link to="/" aria-label={t('app.name')}><img src="/logo.webp" alt="" className="h-7 w-7" /></Link>}
        {!phone && <button type="button" onClick={fold} title={t(folded ? 'nav.open' : 'nav.fold')} aria-label={t(folded ? 'nav.open' : 'nav.fold')} aria-expanded={!folded} className="inline-flex h-9 w-9 items-center justify-center rounded-full text-dim hover:bg-soft hover:text-ink">{folded ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button>}
      </div>
      {me.level ? ADMIN_MENU.filter((x) => x.needs.every((n) => me.sees?.includes(n))).map((x) => item('/admin?tab=' + x.tab, x.icon, t(('admin.' + x.tab) as Key), path === '/admin' && (new URLSearchParams(place.split('?')[1] ?? '').get('tab') ?? 'overview') === x.tab)) : <>
      {item('/new', <Plus size={17} />, t('nav.new'), path === '/new')}
      {item('/projects', <FolderOpen size={17} />, t('nav.projects'), path === '/projects')}
      {item('/library', <Images size={17} />, t('nav.assets'), path === '/library')}
      {item('/templates', <LayoutTemplate size={17} />, t('nav.templates'), path === '/templates')}
      {item('/techniques', <Clapperboard size={17} />, t('nav.techniques'), path === '/techniques')}
      {item('/credits', <Coins size={17} />, t('nav.credits'), path === '/credits')}
      </>}
      <div className="flex-1" />
      <Account me={me} config={config} small={small} reload={reload} />
    </nav>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Router><App /></Router></StrictMode>);
