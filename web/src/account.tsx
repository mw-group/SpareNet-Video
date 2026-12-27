// The person signed in, at the foot of the menu: a face, the name and the balance. Pressing it opens a short
// list (profile, settings, balance, language, the admin pages, the way out), and profile and settings open
// in one window with two tabs. The name and the face are this service's own and are kept by the server;
// the settings are kept on this device.

import { Camera, Coins, LogOut, RefreshCw, RotateCcw, Settings, UserRound } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import Avatar, { genConfig, type AvatarFullConfig } from 'react-nice-avatar';
import { ApiError, api, money, type Config, type Me } from './api';
import { LANGS, setLang, useT, type Key } from './i18n';
import { LangMenu } from './lang-menu';
import { setGuide, useGuide } from './pages/coach';
import { Link } from './router';
import { Button, Leaving, Modal, cx, inputClass } from './ui';

type User = NonNullable<Me['user']>;

/** What the new-film page starts with when nothing else decides it. */
export const DEFAULTS = {
  get aspect() { return localStorage.getItem('video.aspect') ?? ''; },
  get seconds() { const n = Number(localStorage.getItem('video.seconds')); return [10, 15, 30, 60].includes(n) ? n : 0; },
};

/**
 * A person's face: the picture they uploaded, else the drawn face they chose, else a drawn face made from
 * their e-mail, which is the same every time. Drawn faces are made in the page from a few choices.
 */
export function Face({ user, size = 32 }: { user: Pick<User, 'email'> & Partial<Pick<User, 'avatar' | 'face'>>; size?: number }) {
  const drawn = useMemo(() => (user.face && Object.keys(user.face).length ? user.face as AvatarFullConfig : genConfig(user.email || '?')), [user.face, user.email]);
  return user.avatar
    ? <img src={user.avatar} alt="" style={{ width: size, height: size }} className="shrink-0 rounded-full bg-soft object-cover" />
    : <Avatar aria-hidden className="shrink-0" style={{ width: size, height: size }} {...drawn} />;
}

export function Account({ me, config, small, reload }: { me: Me; config: Config; small: boolean; reload: () => void }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'profile' | 'settings' | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('mousedown', away); window.removeEventListener('keydown', key); };
  }, [open]);
  const user = me.user;
  if (!user) return null;
  const row = 'flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm text-dim hover:bg-soft hover:text-ink';
  const show = (which: 'profile' | 'settings') => { setOpen(false); setTab(which); };
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label={t('acct.open', { name: user.name })} title={small ? user.name : undefined}
        className={cx('flex items-center rounded-xl text-left hover:bg-soft', small ? 'h-10 w-10 justify-center' : 'w-full gap-2.5 px-2 py-2', open && 'bg-soft')}>
        <Face user={user} size={small ? 30 : 34} />
        {!small && (
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{user.name}</span>
            {me.level ? <span className="block truncate text-xs text-dim">{t(('admin.level.' + me.level) as Key)}</span> : me.balance && <span className="block truncate text-xs text-dim tabular-nums">{money(me.balance.free)}</span>}
          </span>
        )}
      </button>
      {open && <Leaving>{(leave) => (
        <div ref={leave} role="menu" className="pop-in absolute bottom-full left-0 z-50 mb-2 w-60 origin-bottom-left rounded-xl border border-line bg-card p-1 shadow-2xl">
          <div className="flex items-center gap-3 px-3 py-2.5">
            <Face user={user} size={38} />
            <div className="min-w-0"><div className="truncate text-sm font-medium">{user.name}</div><div className="truncate text-xs text-mute">{user.email}</div></div>
          </div>
          <div className="my-1 border-t border-line" />
          <button type="button" role="menuitem" className={row} onClick={() => show('profile')}><UserRound size={16} />{t('acct.profile')}</button>
          {!me.level && <button type="button" role="menuitem" className={row} onClick={() => show('settings')}><Settings size={16} />{t('acct.settings')}</button>}
          {!me.level && <Link to="/credits" className={row} onClick={() => setOpen(false)}><Coins size={16} /><span className="flex-1">{t('acct.balance')}</span>{me.balance && <span className="text-xs text-ink tabular-nums">{money(me.balance.free)}</span>}</Link>}
          <LangMenu up label />
          <div className="my-1 border-t border-line" />
          <button type="button" role="menuitem" className={row} onClick={() => void api('/session', undefined, 'DELETE').then(reload)}><LogOut size={16} />{t('app.signOut')}</button>
        </div>
      )}</Leaving>}
      {tab && <AccountWindow user={user} config={config} tab={tab} close={() => setTab(null)} reload={reload} />}
    </div>
  );
}

/** A picture file as a small square JPEG, so that a face costs little to keep and to show. */
async function squared(file: File, side = 256): Promise<{ mime: string; data: string }> {
  const picture = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const cut = Math.min(picture.width, picture.height);
  canvas.getContext('2d')!.drawImage(picture, (picture.width - cut) / 2, (picture.height - cut) / 2, cut, cut, 0, 0, side, side);
  return { mime: 'image/jpeg', data: canvas.toDataURL('image/jpeg', 0.86).split(',')[1]! };
}

// Every country and region code; the names come from the browser, in the language of the page.
const COUNTRIES = ('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW').split(' ');
const TAG = { ja: 'ja-JP', zh: 'zh-CN', en: 'en-US' } as const;
const ROLES = ['person', 'student', 'creator', 'company'] as const;
const USES = ['short', 'ad', 'teach', 'story', 'other'] as const;
const LEVELS = ['new', 'some', 'pro'] as const;

/** A face not saved yet: a drawn one, an uploaded picture, or `null` for going back to the default one. */
type Draft = { face: AvatarFullConfig } | { avatar: { mime: string; data: string } } | null;

function AccountWindow({ user, config, tab, close, reload }: { user: User; config: Config; tab: 'profile' | 'settings'; close: () => void; reload: () => void }) {
  return tab === 'profile' ? <ProfileWindow user={user} close={close} reload={reload} /> : <SettingsWindow config={config} close={close} />;
}

function ProfileWindow({ user, close, reload }: { user: User; close: () => void; reload: () => void }) {
  const { t, lang } = useT();
  const about = user.about;
  const [form, setForm] = useState({ name: user.name, bio: about?.bio ?? '', country: about?.country ?? '', city: about?.city ?? '', role: about?.role ?? '', use: about?.use ?? '', level: about?.level ?? '' });
  const [draft, setDraft] = useState<Draft | undefined>(undefined);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const set = (k: keyof typeof form, v: string) => { setForm((f) => ({ ...f, [k]: v })); setSaved(false); };
  const countries = useMemo(() => {
    const names = new Intl.DisplayNames([TAG[lang]], { type: 'region' });
    return COUNTRIES.map((id) => ({ id, name: names.of(id) ?? id })).sort((x, y) => x.name.localeCompare(y.name, TAG[lang]));
  }, [lang]);
  const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(TAG[lang], { dateStyle: 'medium', timeStyle: 'short' }) : t('acct.none'));
  // What the window shows as the face: the choice not saved yet, else the saved one.
  const shown: Pick<User, 'email' | 'avatar' | 'face'> = draft === undefined ? user
    : draft === null ? { email: user.email }
    : 'face' in draft ? { email: user.email, face: draft.face as Record<string, string | boolean> }
    : { email: user.email, avatar: `data:${draft.avatar.mime};base64,${draft.avatar.data}` };
  const same = draft === undefined && form.name.trim() === user.name && (['bio', 'country', 'city', 'role', 'use', 'level'] as const).every((k) => form[k].trim() === (about?.[k] ?? ''));
  const save = async () => {
    setBusy(true); setProblem(''); setSaved(false);
    try {
      await api('/profile', { ...form, ...(draft === undefined ? {} : draft === null ? { avatar: null } : draft) });
      setDraft(undefined); setSaved(true); reload();
    } catch { setProblem(t('acct.failed')); }
    setBusy(false);
  };
  const label = 'block text-xs text-dim';
  const select = (k: 'role' | 'use' | 'level', values: readonly string[]) => (
    <select className={cx(inputClass, 'mt-1')} value={form[k]} onChange={(e) => set(k, e.target.value)}>
      <option value="">{t('acct.unset')}</option>
      {values.map((v) => <option key={v} value={v}>{t(`acct.${k}.${v}` as Key)}</option>)}
    </select>
  );
  return (
    <Modal title={t('acct.profile')} close={close} closeLabel={t('node.close')} sticky={picking}>
      <div className="flex items-center gap-4">
        <button type="button" onClick={() => setPicking(true)} aria-label={t('acct.changeFace')} title={t('acct.changeFace')} className="group relative shrink-0 rounded-full">
          <Face user={shown} size={84} />
          <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100"><Camera size={20} /></span>
        </button>
        <div className="min-w-0 text-sm">
          <div className="truncate text-base font-semibold">{form.name.trim() || user.name}</div>
          <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-dim">
            <dt>{t('acct.joined')}</dt><dd className="text-ink">{when(about?.joined)}</dd>
            <dt>{t('acct.seen')}</dt><dd className="text-ink">{when(about?.seen)}</dd>
            <dt>{t('acct.by')}</dt><dd className="text-ink">{about?.by ? (BY[about.by] ?? about.by) : t('acct.none')}</dd>
          </dl>
        </div>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4">
        <label className={label}>{t('acct.name')}<input className={cx(inputClass, 'mt-1')} value={form.name} maxLength={40} onChange={(e) => set('name', e.target.value)} /></label>
        <label className={label}>{t('acct.email')}<input className={cx(inputClass, 'mt-1 text-mute')} value={user.email} readOnly title={t('acct.emailHint')} /></label>
        <label className={cx(label, 'col-span-2')}>{t('acct.bio')}<input className={cx(inputClass, 'mt-1')} value={form.bio} maxLength={160} placeholder={t('acct.bioHint')} onChange={(e) => set('bio', e.target.value)} /></label>
        <label className={label}>{t('acct.country')}
          <select className={cx(inputClass, 'mt-1')} value={form.country} onChange={(e) => set('country', e.target.value)}>
            <option value="">{t('acct.unset')}</option>
            {countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className={label}>{t('acct.city')}<input className={cx(inputClass, 'mt-1')} value={form.city} maxLength={60} onChange={(e) => set('city', e.target.value)} /></label>
        <label className={label}>{t('acct.role')}{select('role', ROLES)}</label>
        <label className={label}>{t('acct.use')}{select('use', USES)}</label>
        <label className={label}>{t('acct.level')}{select('level', LEVELS)}</label>
      </div>
      <div className="mt-5 flex items-center justify-end gap-3">
        {problem && <span className="text-sm text-err">{problem}</span>}
        {saved && <span className="text-sm text-ok">{t('acct.saved')}</span>}
        {draft !== undefined && !saved && <span className="text-xs text-mute">{t('acct.notYet')}</span>}
        <Button onClick={close}>{t('node.close')}</Button>
        <Button kind="primary" disabled={busy || same} onClick={() => void save()}>{t('acct.save')}</Button>
      </div>
      <div className="mt-6 border-t border-line pt-4 text-right">
        <button type="button" className="text-xs text-mute underline-offset-2 hover:text-err hover:underline" onClick={() => setLeaving(true)}>{t('acct.leave')}</button>
      </div>
      {leaving && <LeaveWindow email={user.email} close={() => setLeaving(false)} done={() => { close(); reload(); }} />}
      {picking && <FaceWindow email={user.email} choose={(d) => { setDraft(d); setSaved(false); setPicking(false); }} close={() => setPicking(false)} />}
    </Modal>
  );
}

/** Over the profile: what deleting the account takes away, and the person's own e-mail typed once more before it happens. */
function LeaveWindow({ email, close, done }: { email: string; close: () => void; done: () => void }) {
  const { t, has } = useT();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const go = async () => {
    setBusy(true); setProblem('');
    try { await api('/leave', { confirm: typed.trim() }); done(); }
    catch (e) { const key = 'err.' + (e instanceof ApiError ? e.code : 'unknown'); setProblem(has(key) ? t(key) : t('err.other', { code: key.slice(4) })); setBusy(false); }
  };
  return (
    <Modal title={t('acct.leave')} close={close} closeLabel={t('node.close')}>
      <p className="text-sm text-dim">{t('acct.leaveText')}</p>
      <label className="mt-4 block text-xs text-dim">{t('acct.leaveType', { email })}
        <input className={cx(inputClass, 'mt-1')} type="email" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
      </label>
      <div className="mt-5 flex items-center justify-end gap-3">
        {problem && <span role="alert" className="text-sm text-err">{problem}</span>}
        <Button onClick={close}>{t('node.close')}</Button>
        <Button kind="primary" className="bg-err hover:bg-err" disabled={busy || typed.trim().toLowerCase() !== email.toLowerCase()} onClick={() => void go()}>{t('acct.leaveDo')}</Button>
      </div>
    </Modal>
  );
}

/** The ways in, by the word the account system uses for each. */
const BY: Record<string, string> = { email: 'E-mail', google: 'Google', line: 'LINE', dev: 'Dev' };

/** Over the profile: pick a drawn face or bring a picture. Nothing is saved here; the choice goes back to the profile. */
function FaceWindow({ email, choose, close }: { email: string; choose: (d: Draft) => void; close: () => void }) {
  const { t } = useT();
  const [faces, setFaces] = useState(() => Array.from({ length: 12 }, () => genConfig()));
  const [problem, setProblem] = useState('');
  const pick = useRef<HTMLInputElement>(null);
  const bring = async (file: File | undefined) => {
    if (!file) return;
    try { choose({ avatar: await squared(file) }); } catch { setProblem(t('acct.badPicture')); }
  };
  return (
    <Modal title={t('acct.changeFace')} close={close} closeLabel={t('node.close')}>
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium">{t('acct.faces')}</span>
        <button type="button" onClick={() => setFaces(Array.from({ length: 12 }, () => genConfig()))} className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs text-dim hover:bg-soft hover:text-ink"><RefreshCw size={13} />{t('acct.moreFaces')}</button>
      </div>
      <div className="mt-3 grid grid-cols-6 gap-2">
        {faces.map((f, i) => (
          <button key={i} type="button" aria-label={t('acct.face', { n: i + 1 })} onClick={() => choose({ face: f })} className="flex aspect-square items-center justify-center rounded-2xl hover:bg-soft focus-visible:bg-soft">
            <Avatar aria-hidden style={{ width: 64, height: 64 }} {...f} />
          </button>
        ))}
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <input ref={pick} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { void bring(e.target.files?.[0]); e.target.value = ''; }} />
        <Button onClick={() => pick.current?.click()}><Camera size={15} />{t('acct.newFace')}</Button>
        <button type="button" onClick={() => choose(null)} className="inline-flex h-9 items-center gap-2 rounded-full px-3 text-sm text-dim hover:bg-soft hover:text-ink"><Face user={{ email }} size={22} /><RotateCcw size={14} />{t('acct.noFace')}</button>
        {problem && <span className="text-sm text-err">{problem}</span>}
      </div>
    </Modal>
  );
}

function SettingsWindow({ config, close }: { config: Config; close: () => void }) {
  const { t, lang } = useT();
  const guide = useGuide();
  const [dots, setDots] = useState(() => localStorage.getItem('video.dots') !== 'off');
  const [aspect, setAspect] = useState(DEFAULTS.aspect || config.aspects[0]!);
  const [seconds, setSeconds] = useState(DEFAULTS.seconds || 30);
  const line = 'flex items-center justify-between gap-4 border-b border-line py-3 text-sm last:border-b-0';
  const toggle = (on: boolean, set: (v: boolean) => void, label: string) => (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => set(!on)} className={cx('relative h-6 w-11 shrink-0 rounded-full transition', on ? 'bg-pri' : 'bg-line')}>
      <span className={cx('absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all', on ? 'left-[22px]' : 'left-0.5')} />
    </button>
  );
  const chips = <V extends string | number>(values: readonly V[], now: V, set: (v: V) => void, text: (v: V) => string) => (
    <div className="flex rounded-full bg-soft p-0.5">
      {values.map((v) => <button key={v} type="button" aria-pressed={v === now} onClick={() => set(v)} className={cx('h-7 rounded-full px-3 text-xs whitespace-nowrap', v === now ? 'bg-pri text-pri-ink' : 'text-dim hover:text-ink')}>{text(v)}</button>)}
    </div>
  );
  return (
    <Modal title={t('acct.settings')} close={close} closeLabel={t('node.close')}>
      <div className={line}><span>{t('acct.lang')}</span>{chips(LANGS.map((l) => l.id), lang, setLang, (v) => LANGS.find((l) => l.id === v)!.label)}</div>
      <div className={line}><span><span className="block">{t('acct.guide')}</span><span className="block text-xs text-mute">{t('acct.guideHint')}</span></span>{toggle(guide, setGuide, t('acct.guide'))}</div>
      <div className={line}><span><span className="block">{t('acct.dots')}</span><span className="block text-xs text-mute">{t('acct.dotsHint')}</span></span>{toggle(dots, (v) => { setDots(v); localStorage.setItem('video.dots', v ? 'on' : 'off'); }, t('acct.dots'))}</div>
      <div className={line}><span>{t('acct.aspect')}</span>{chips(config.aspects, aspect, (v) => { setAspect(v); localStorage.setItem('video.aspect', v); }, (v) => v)}</div>
      <div className={line}><span>{t('acct.seconds')}</span>{chips([10, 15, 30, 60] as const, seconds as 10, (v) => { setSeconds(v); localStorage.setItem('video.seconds', String(v)); }, (v) => t('acct.secs', { n: v }))}</div>
      <p className="mt-3 text-xs text-mute">{t('acct.device')}</p>
    </Modal>
  );
}
