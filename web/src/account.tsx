// The person signed in, at the foot of the menu: a face, the name and the balance. Pressing it opens a short
// list (profile, settings, balance, language, the admin pages, the way out), and profile and settings open
// in one window with two tabs. The name and the face are this service's own and are kept by the server;
// the settings are kept on this device.

import { Camera, Coins, LogOut, RefreshCw, RotateCcw, Settings, ShieldCheck, UserRound } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import Avatar, { genConfig, type AvatarFullConfig } from 'react-nice-avatar';
import { api, money, type Config, type Me } from './api';
import { LANGS, setLang, useT } from './i18n';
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
export function Face({ user, size = 32 }: { user: Pick<User, 'email' | 'avatar' | 'face'>; size?: number }) {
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
            {me.balance && <span className="block truncate text-xs text-dim tabular-nums">{money(me.balance.free)}</span>}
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
          <button type="button" role="menuitem" className={row} onClick={() => show('settings')}><Settings size={16} />{t('acct.settings')}</button>
          <Link to="/credits" className={row} onClick={() => setOpen(false)}><Coins size={16} /><span className="flex-1">{t('acct.balance')}</span>{me.balance && <span className="text-xs text-ink tabular-nums">{money(me.balance.free)}</span>}</Link>
          <LangMenu up label />
          {me.admin && <Link to="/admin" className={row} onClick={() => setOpen(false)}><ShieldCheck size={16} />{t('app.admin')}</Link>}
          <div className="my-1 border-t border-line" />
          <button type="button" role="menuitem" className={row} onClick={() => void api('/session', undefined, 'DELETE').then(reload)}><LogOut size={16} />{t('app.signOut')}</button>
        </div>
      )}</Leaving>}
      {tab && <AccountWindow user={user} config={config} tab={tab} setTab={setTab} close={() => setTab(null)} reload={reload} />}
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

function AccountWindow({ user, config, tab, setTab, close, reload }: { user: User; config: Config; tab: 'profile' | 'settings'; setTab: (t: 'profile' | 'settings') => void; close: () => void; reload: () => void }) {
  const { t, lang } = useT();
  const guide = useGuide();
  const [name, setName] = useState(user.name);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(false);
  const [dots, setDots] = useState(() => localStorage.getItem('video.dots') !== 'off');
  const [aspect, setAspect] = useState(DEFAULTS.aspect || config.aspects[0]!);
  const [seconds, setSeconds] = useState(DEFAULTS.seconds || 30);
  const pick = useRef<HTMLInputElement>(null);
  const [faces, setFaces] = useState(() => Array.from({ length: 12 }, () => genConfig()));
  const send = async (body: unknown) => {
    setBusy(true); setProblem(''); setSaved(false);
    try { await api('/profile', body); setSaved(true); reload(); } catch { setProblem(t('acct.failed')); }
    setBusy(false);
  };
  const face = async (file: File | undefined) => {
    if (!file) return;
    try { await send({ avatar: await squared(file) }); } catch { setProblem(t('acct.badPicture')); }
  };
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
    <Modal title={t('acct.title')} close={close} closeLabel={t('node.close')}>
      <div className="flex gap-6">
        <div role="tablist" className="flex w-36 shrink-0 flex-col gap-1">
          {(['profile', 'settings'] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cx('flex h-10 items-center gap-2.5 rounded-xl px-3 text-left text-sm', tab === k ? 'bg-pri-s text-ink' : 'text-dim hover:bg-soft hover:text-ink')}>
              {k === 'profile' ? <UserRound size={16} /> : <Settings size={16} />}{t(k === 'profile' ? 'acct.profile' : 'acct.settings')}
            </button>
          ))}
        </div>
        <div className="min-h-[300px] min-w-0 flex-1">
          {tab === 'profile' ? (
            <div key="p" className="fade-in">
              <div className="flex items-center gap-4">
                <Face user={user} size={72} />
                <div className="flex flex-wrap gap-2">
                  <input ref={pick} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { void face(e.target.files?.[0]); e.target.value = ''; }} />
                  <Button size="sm" disabled={busy} onClick={() => pick.current?.click()}><Camera size={14} />{t('acct.newFace')}</Button>
                  {(user.avatar || user.face) && <Button size="sm" kind="ghost" disabled={busy} onClick={() => void send({ avatar: null })}><RotateCcw size={14} />{t('acct.noFace')}</Button>}
                </div>
              </div>
              <div className="mt-5 flex items-center justify-between text-xs text-dim">
                <span>{t('acct.faces')}</span>
                <button type="button" onClick={() => setFaces(Array.from({ length: 12 }, () => genConfig()))} className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 hover:bg-soft hover:text-ink"><RefreshCw size={13} />{t('acct.moreFaces')}</button>
              </div>
              <div className="mt-2 grid grid-cols-6 gap-2">
                {faces.map((f, i) => (
                  <button key={i} type="button" disabled={busy} aria-label={t('acct.face', { n: i + 1 })} onClick={() => void send({ face: f })} className="flex aspect-square items-center justify-center rounded-xl hover:bg-soft focus-visible:bg-soft">
                    <Avatar aria-hidden style={{ width: 48, height: 48 }} {...f} />
                  </button>
                ))}
              </div>
              <label className="mt-5 block text-xs text-dim">{t('acct.name')}
                <input className={cx(inputClass, 'mt-1')} value={name} maxLength={40} onChange={(e) => { setName(e.target.value); setSaved(false); }} />
              </label>
              <label className="mt-4 block text-xs text-dim">{t('acct.email')}
                <input className={cx(inputClass, 'mt-1 text-mute')} value={user.email} readOnly />
              </label>
              <p className="mt-1 text-xs text-mute">{t('acct.emailHint')}</p>
              <div className="mt-5 flex items-center justify-end gap-3">
                {problem && <span className="text-sm text-err">{problem}</span>}
                {saved && <span className="text-sm text-ok">{t('acct.saved')}</span>}
                <Button kind="primary" disabled={busy || name.trim() === user.name} onClick={() => void send({ name })}>{t('acct.save')}</Button>
              </div>
            </div>
          ) : (
            <div key="s" className="fade-in">
              <div className={line}><span>{t('acct.lang')}</span>{chips(LANGS.map((l) => l.id), lang, setLang, (v) => LANGS.find((l) => l.id === v)!.label)}</div>
              <div className={line}><span><span className="block">{t('acct.guide')}</span><span className="block text-xs text-mute">{t('acct.guideHint')}</span></span>{toggle(guide, setGuide, t('acct.guide'))}</div>
              <div className={line}><span><span className="block">{t('acct.dots')}</span><span className="block text-xs text-mute">{t('acct.dotsHint')}</span></span>{toggle(dots, (v) => { setDots(v); localStorage.setItem('video.dots', v ? 'on' : 'off'); }, t('acct.dots'))}</div>
              <div className={line}><span>{t('acct.aspect')}</span>{chips(config.aspects, aspect, (v) => { setAspect(v); localStorage.setItem('video.aspect', v); }, (v) => v)}</div>
              <div className={line}><span>{t('acct.seconds')}</span>{chips([10, 15, 30, 60] as const, seconds as 10, (v) => { setSeconds(v); localStorage.setItem('video.seconds', String(v)); }, (v) => t('acct.secs', { n: v }))}</div>
              <p className="mt-3 text-xs text-mute">{t('acct.device')}</p>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
