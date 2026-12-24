// The pages beside the films themselves: the user's pictures to use again, ready starting points, and the credits.

import { ArrowRight, Download, Search } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { DOLLAR, api, money, type Balance } from '../api';
import { useT, type Key } from '../i18n';
import { Link, navigate } from '../router';
import { STYLES } from '../styles';
import { FILM_TECHNIQUES, JOINS, SHOT_TECHNIQUES } from '../techniques';
import { TEMPLATES } from '../templates';
import { WorkCard, useWorks } from './works';
import { Button, Modal, cx, inputClass } from '../ui';

function Page({ title, count, children, side }: { title: string; count?: number; children: ReactNode; side?: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-7xl px-6 py-8">
        <div className="mb-6 flex flex-wrap items-center gap-4">
          <h1 className="text-2xl font-semibold">{title}</h1>
          {count !== undefined && count > 0 && <span className="text-sm text-mute">{count}</span>}
          <div className="flex-1" />
          {side}
        </div>
        {children}
      </div>
    </div>
  );
}

const Empty = ({ text }: { text: string }) => <p className="rounded-2xl border border-dashed border-line px-6 py-12 text-center text-sm text-mute">{text}</p>;

export interface LibraryItem { id: string; file: string; kind: string; title: string; own: boolean; at: string; project: { id: string; title: string } }
type Sort = 'all' | 'character' | 'scene' | 'own';
const SORTS: Sort[] = ['all', 'character', 'scene', 'own'];
const inSort = (i: LibraryItem, s: Sort) => s === 'all' || (s === 'own' ? i.own || i.kind === 'free_image' : !i.own && i.kind === (s === 'character' ? 'character_design' : 'scene_main'));

/** The grid of pictures, shared by the library page and by the dialog that picks one for a node. */
export function LibraryGrid({ pick, small }: { pick: (item: LibraryItem) => void; small?: boolean }) {
  const { t } = useT();
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [sort, setSort] = useState<Sort>('all');
  const [find, setFind] = useState('');
  useEffect(() => { void api<{ items: LibraryItem[] }>('/library').then((r) => setItems(r.items), () => setItems([])); }, []);
  const words = find.trim().toLowerCase();
  const shown = items?.filter((i) => inSort(i, sort) && (!words || (i.title + ' ' + i.project.title).toLowerCase().includes(words)));
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="tablist" className="flex rounded-full bg-soft p-0.5">
          {SORTS.map((s) => (
            <button key={s} type="button" role="tab" aria-selected={sort === s} onClick={() => setSort(s)} className={cx('h-8 rounded-full px-3 text-xs whitespace-nowrap', sort === s ? 'bg-pri text-pri-ink' : 'text-dim hover:text-ink')}>
              {t(('lib.' + s) as Key)}{items && <span className="ml-1 opacity-60">{items.filter((i) => inSort(i, s)).length}</span>}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <label className="relative w-64 max-w-full">
          <Search size={15} aria-hidden className="absolute top-1/2 left-3 -translate-y-1/2 text-mute" />
          <input className={cx(inputClass, 'pl-9')} type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={t('lib.search')} aria-label={t('lib.search')} />
        </label>
      </div>
      {items && !items.length && <Empty text={t('lib.empty')} />}
      {!!items?.length && shown && !shown.length && <p className="py-12 text-center text-sm text-mute">{t('list.noMatch')}</p>}
      <ul className={cx('grid gap-4', small ? 'max-h-[50vh] grid-cols-3 overflow-y-auto p-0.5 sm:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5')}>
        {shown?.map((i) => (
          <li key={i.id}>
            <button type="button" onClick={() => pick(i)} className="group block w-full overflow-hidden rounded-xl border border-line bg-card text-left transition hover:border-pri">
              <img src={i.file} alt="" loading="lazy" className="aspect-square w-full bg-black/30 object-contain" />
              <div className="px-3 py-2">
                <div className="truncate text-sm">{i.kind === 'free_image' ? t('kind.free_image') : i.title}</div>
                <div className="truncate text-xs text-mute">{t(i.own ? 'lib.tagOwn' : i.kind === 'character_design' ? 'lib.tagCharacter' : i.kind === 'scene_main' ? 'lib.tagScene' : 'lib.tagFree')} · {i.project.title}</div>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LibraryPage() {
  const { t } = useT();
  const [open, setOpen] = useState<LibraryItem | null>(null);
  return (
    <Page title={t('nav.assets')}>
      <p className="-mt-3 mb-5 text-sm text-dim">{t('lib.about')}</p>
      <LibraryGrid pick={setOpen} />
      {open && (
        <Modal title={open.kind === 'free_image' ? t('kind.free_image') : open.title} close={() => setOpen(null)} closeLabel={t('node.close')} wide>
          <img src={open.file} alt="" className="max-h-[60vh] w-full rounded-xl bg-black/30 object-contain" />
          <p className="mt-3 text-sm text-dim">{t('lib.from', { title: open.project.title })} · {new Date(open.at).toLocaleString()}</p>
          <p className="mt-1 text-xs text-mute">{t('lib.how')}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button kind="primary" onClick={() => navigate('/p/' + open.project.id)}>{t('lib.openProject')}<ArrowRight size={14} aria-hidden /></Button>
            <a href={open.file} download className="inline-flex h-10 items-center gap-2 rounded-full border border-line px-4 text-sm hover:bg-soft"><Download size={14} aria-hidden />{t('lib.download')}</a>
          </div>
        </Modal>
      )}
    </Page>
  );
}

export function TemplatesPage() {
  const { t, lang } = useT();
  const works = useWorks();
  return (
    <Page title={t('nav.templates')} count={TEMPLATES.length + (works?.length ?? 0)}>
      {!!works?.length && (
        <>
          <h2 className="mb-1 text-lg font-semibold">{t('work.title')}</h2>
          <p className="mb-4 text-sm text-dim">{t('work.about')}</p>
          <ul className="mb-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {works.map((k) => <li key={k.id}><WorkCard work={k} same={(id) => navigate('/new?like=' + id)} /></li>)}
          </ul>
          <h2 className="mb-1 text-lg font-semibold">{t('tpl.ready')}</h2>
        </>
      )}
      <p className="-mt-3 mb-5 text-sm text-dim">{t('tpl.about')}</p>
      <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {TEMPLATES.map((p) => {
          const style = STYLES.find((s) => s.id === p.style);
          return (
            <li key={p.id}>
              <Link to={'/new?template=' + p.id} className="group flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-card transition hover:border-pri">
                <div className="relative overflow-hidden">
                  <img src={`/styles/${p.style}.jpg`} alt="" loading="lazy" className="aspect-video w-full bg-soft object-cover transition group-hover:scale-105" />
                  <span className="absolute top-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white">{style?.[lang]}</span>
                  <span className="absolute top-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white">{p.seconds}s · {p.aspect}</span>
                </div>
                <div className="flex flex-1 flex-col p-4">
                  <div className="font-medium">{p.title[lang]}</div>
                  <p className="mt-1 line-clamp-3 flex-1 text-xs text-dim">{p.idea[lang]}</p>
                  <span className="mt-3 inline-flex items-center gap-1 text-xs text-pri">{t('tpl.use')}<ArrowRight size={13} aria-hidden /></span>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </Page>
  );
}

interface CreditLine { id: number; kind: string; amount: number; note: string; at: string; project: { id: string; title: string } | null; node: { kind: string; title: string } | null }
interface Credits { balance: Balance; spent: number; lines: CreditLine[]; projects: { id: string; title: string; spent: number }[] }

/** Amounts offered for a top-up, and the range a typed amount may be in, in whole US dollars. */
const TOPUPS = [5, 10, 20, 50];
const TOPUP_MIN = 5;
const TOPUP_MAX = 500;

export function CreditsPage({ devLogin, pay, reload }: { devLogin: boolean; pay: boolean; reload: () => void }) {
  const { t, has } = useT();
  const [data, setData] = useState<Credits | null>(null);
  const [buying, setBuying] = useState(false);
  const [dollars, setDollars] = useState('10');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [paid, setPaid] = useState<boolean | null>(null);
  const load = () => { void api<Credits>('/credits').then(setData); };
  useEffect(() => {
    // Back from the payment page: the address carries which payment it was. It is put in, then the address is tidied.
    const session = new URLSearchParams(location.search).get('paid');
    if (!session) { load(); return; }
    history.replaceState(null, '', '/credits');
    void api<{ paid: boolean }>('/topup/confirm', { session }).then((r) => setPaid(r.paid), () => setPaid(false)).finally(() => { load(); reload(); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const amount = Number(dollars);
  const fits = Number.isInteger(amount) && amount >= TOPUP_MIN && amount <= TOPUP_MAX;
  const go = async () => {
    setBusy(true);
    setProblem('');
    try { location.href = (await api<{ url: string }>('/topup', { dollars: amount })).url; } catch { setProblem(t('err.pay_failed')); setBusy(false); }
  };
  const n = money;
  const tile = (label: string, value: number, strong = false) => (
    <div className="rounded-2xl border border-line bg-card px-5 py-4">
      <div className="text-xs text-dim">{label}</div>
      <div className={cx('mt-1 font-semibold', strong ? 'text-3xl' : 'text-2xl')}>{n(value)}</div>
    </div>
  );
  const top = data ? Math.max(1, ...data.projects.map((p) => p.spent)) : 1;
  return (
    <Page title={t('nav.credits')} side={<>
      {devLogin && <Button onClick={() => void api('/dev/topup', { amount: 10 * DOLLAR }).then(() => { load(); reload(); })}>{t('app.testCredits')}</Button>}
      <Button kind="primary" onClick={() => setBuying(true)}>{t('cr.buy')}</Button>
    </>}>
      {paid !== null && <p className={cx('mb-4 rounded-xl px-4 py-3 text-sm', paid ? 'bg-ok/10 text-ok' : 'bg-soft text-dim')}>{t(paid ? 'cr.paid' : 'cr.notPaid')}</p>}
      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            {tile(t('cr.free'), data.balance.free, true)}
            {tile(t('cr.held'), data.balance.held)}
            {tile(t('cr.spent'), data.spent)}
          </div>
          <p className="mt-2 text-xs text-mute">{t('cr.heldAbout')}</p>

          <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_340px]">
            <section>
              <h2 className="mb-3 text-lg font-semibold">{t('cr.lines')}</h2>
              {!data.lines.length ? <Empty text={t('cr.none')} /> : (
                <div className="overflow-hidden rounded-2xl border border-line">
                  <table className="w-full text-sm">
                    <thead className="bg-soft/60 text-left text-xs text-dim">
                      <tr><th className="px-4 py-2 font-medium">{t('cr.when')}</th><th className="px-4 py-2 font-medium">{t('cr.what')}</th><th className="px-4 py-2 font-medium">{t('cr.project')}</th><th className="px-4 py-2 text-right font-medium">{t('cr.amount')}</th></tr>
                    </thead>
                    <tbody>
                      {data.lines.map((l) => (
                        <tr key={l.id} className="border-t border-line">
                          <td className="px-4 py-2 text-xs whitespace-nowrap text-mute">{new Date(l.at).toLocaleString()}</td>
                          <td className="px-4 py-2">{l.node && has('kind.' + l.node.kind) ? t(('kind.' + l.node.kind) as Key, { title: l.node.title }) : t(('cr.kind.' + (l.kind === 'topup' || l.kind === 'adjust' || l.kind === 'refund' ? l.kind : 'charge')) as Key)}</td>
                          <td className="max-w-[220px] truncate px-4 py-2 text-dim">{l.project ? <Link to={'/p/' + l.project.id} className="hover:text-ink">{l.project.title}</Link> : ''}</td>
                          <td className={cx('px-4 py-2 text-right font-medium whitespace-nowrap tabular-nums', l.amount > 0 ? 'text-ok' : '')}>{l.amount > 0 ? '+' : ''}{n(l.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {data.lines.length >= 200 && <p className="mt-2 text-xs text-mute">{t('cr.latest')}</p>}
            </section>
            <section>
              <h2 className="mb-3 text-lg font-semibold">{t('cr.byProject')}</h2>
              {!data.projects.length ? <Empty text={t('cr.none')} /> : (
                <ul className="space-y-3">
                  {data.projects.map((p) => (
                    <li key={p.id}>
                      <Link to={'/p/' + p.id} className="block rounded-xl border border-line bg-card px-4 py-3 hover:border-pri">
                        <div className="flex items-baseline gap-3"><span className="min-w-0 flex-1 truncate text-sm">{p.title}</span><span className="text-sm font-medium tabular-nums">{n(p.spent)}</span></div>
                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-soft"><div className="h-full rounded-full bg-pri" style={{ width: (p.spent / top) * 100 + '%' }} /></div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
      {buying && (
        <Modal title={t('cr.buy')} close={() => setBuying(false)} closeLabel={t('node.close')}>
          {!pay ? <p className="text-sm text-dim">{t('cr.buySoon')}</p> : (
            <>
              <p className="text-sm text-dim">{t('cr.pick')}</p>
              <div className="mt-4 grid grid-cols-4 gap-2">
                {TOPUPS.map((d) => <button key={d} type="button" onClick={() => setDollars(String(d))} className={cx('h-12 rounded-xl text-base font-semibold tabular-nums', amount === d ? 'bg-pri text-pri-ink' : 'bg-soft text-dim hover:text-ink')}>${d}</button>)}
              </div>
              <label className="mt-4 block text-xs text-mute">{t('cr.other', { min: TOPUP_MIN, max: TOPUP_MAX })}
                <input className={cx(inputClass, 'mt-1')} inputMode="numeric" value={dollars} onChange={(e) => setDollars(e.target.value.replace(/[^\d]/g, '').slice(0, 3))} />
              </label>
              {problem && <p className="mt-2 text-sm text-err">{problem}</p>}
              <div className="mt-5 flex justify-end">
                <Button kind="primary" disabled={!fits || busy} onClick={() => void go()}>{t('cr.pay', { n: fits ? '$' + amount : '' })}</Button>
              </div>
            </>
          )}
        </Modal>
      )}
    </Page>
  );
}

/** Every technique with its picture and its explanation: a small school of film-making to read through. */
export function TechniquesPage() {
  const { t, lang } = useT();
  const card = (k: { id: string; name: Record<string, string>; does: Record<string, string>; when: Record<string, string> }, folder = '') => (
    <li key={k.id} className="flex flex-col overflow-hidden rounded-2xl border border-line bg-card">
      <img src={`/techniques/${folder}${k.id}.jpg`} alt="" loading="lazy" className="aspect-video w-full bg-soft object-cover" />
      <div className="p-4">
        <div className="font-medium">{k.name[lang]}</div>
        <p className="mt-1 text-sm leading-snug text-dim">{k.does[lang]}</p>
        <p className="mt-1.5 text-xs leading-snug text-mute">{t('tech.when')}{k.when[lang]}</p>
      </div>
    </li>
  );
  return (
    <Page title={t('nav.techniques')} count={SHOT_TECHNIQUES.length + FILM_TECHNIQUES.length + JOINS.length}>
      <p className="-mt-3 mb-6 text-sm text-dim">{t('tech.about')}</p>
      <h2 className="mb-1 text-lg font-semibold">{t('tech.tell')}</h2>
      <p className="mb-3 text-sm text-mute">{t('tech.tellWhere')}</p>
      <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{FILM_TECHNIQUES.map((k) => card(k))}</ul>
      <h2 className="mt-10 mb-1 text-lg font-semibold">{t('tech.shots')}</h2>
      <p className="mb-3 text-sm text-mute">{t('tech.shotsWhere')}</p>
      <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{SHOT_TECHNIQUES.map((k) => card(k))}</ul>
      <h2 className="mt-10 mb-1 text-lg font-semibold">{t('tech.joins')}</h2>
      <p className="mb-3 text-sm text-mute">{t('tech.joinsWhere')}</p>
      <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{JOINS.map((k) => card(k, 'join_'))}</ul>
    </Page>
  );
}
