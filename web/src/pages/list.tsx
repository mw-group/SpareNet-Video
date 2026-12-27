// The start page: the box that starts a new film, and the user's projects as a wall of cover cards.

import { ArrowRight, Check, Clapperboard, Search, Sparkles, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DEFAULTS } from '../account';
import { api, money, type Config, type ProjectLine } from '../api';
import { useT, type Key, type Lang } from '../i18n';
import { errorText } from '../main';
import { Link, navigate } from '../router';
import { STYLES, STYLE_GROUPS, type StyleGroup } from '../styles';
import { FILM_TECHNIQUES } from '../techniques';
import { TEMPLATES } from '../templates';
import { Button, Leaving, cx, inputClass } from '../ui';
import { BriefModal, GuideSwitch, useGuide } from './coach';
import { CopyModal } from './copy';
import { taken, useWorks } from './works';

/** Style cards. `words` is what the models are told; the label shown comes from the text table. */
const LENGTHS = [10, 15, 30, 60];
const EXAMPLES: Key[] = ['new.try1', 'new.try2', 'new.try3', 'new.try4'];
/** Width and height of the little outline drawn on an aspect button. */
const SHAPE: Record<string, [number, number]> = { '16:9': [18, 10], '9:16': [9, 16], '1:1': [13, 13] };

/** "3 hours ago" in the interface language. */
function ago(iso: string, lang: Lang): string {
  const s = (Date.parse(iso) - Date.now()) / 1000;
  const f = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  const a = Math.abs(s);
  if (a < 3600) return f.format(Math.round(s / 60), 'minute');
  if (a < 86400) return f.format(Math.round(s / 3600), 'hour');
  return f.format(Math.round(s / 86400), 'day');
}

export function ListPage({ config }: { config: Config }) {
  const { t, has, lang } = useT();
  const [projects, setProjects] = useState<ProjectLine[] | null>(null);
  // A template picked on its page arrives as ?template=<id> and fills the form once.
  const [from] = useState(() => TEMPLATES.find((p) => p.id === new URLSearchParams(location.search).get('template')));
  // What a visitor typed or picked on the page for visitors, or a film picked to make the same kind of.
  const [kept] = useState(() => { const k = taken(); return { idea: k.idea, like: new URLSearchParams(location.search).get('like') ?? k.like }; });
  const works = useWorks();
  const [like, setLike] = useState(kept.like);
  const model = works?.find((x) => x.id === like);
  const [idea, setIdea] = useState(from ? from.idea[lang] : kept.idea);
  const [picked, setPicked] = useState(from?.style ?? '');
  const [style, setStyle] = useState('');
  const [group, setGroup] = useState<StyleGroup>(STYLES.find((s) => s.id === from?.style)?.group ?? 'anime');
  const chosen = STYLES.find((s) => s.id === picked);
  const [seconds, setSeconds] = useState(from?.seconds ?? (DEFAULTS.seconds || 30));
  const [aspect, setAspect] = useState(from && config.aspects.includes(from.aspect) ? from.aspect : config.aspects.includes(DEFAULTS.aspect) ? DEFAULTS.aspect : config.aspects[0]);
  const [credits, setCredits] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void api<{ projects: ProjectLine[] }>('/projects').then((r) => setProjects(r.projects)); }, []);
  // The same kind starts with the look, length and shape of the film it follows; all three can still be changed.
  useEffect(() => {
    if (!model) return;
    const known = STYLES.find((x) => x.words === model.style);
    if (known) { setPicked(known.id); setGroup(known.group); setStyle(''); } else { setPicked(''); setStyle(model.style); }
    setSeconds(model.seconds);
    if (config.aspects.includes(model.aspect)) setAspect(model.aspect);
  }, [model?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The larger picture, where the video model in use has one. Chosen anew for every film.
  const [quality, setQuality] = useState<'sd' | 'hd'>('sd');
  // The estimate follows the length and the picture size, a moment after the user stops changing it.
  useEffect(() => {
    setCredits(null);
    if (!Number.isInteger(seconds) || seconds < 5 || seconds > 180) return;
    const timer = setTimeout(() => { void api<{ cost: number }>('/estimate?seconds=' + seconds + (quality === 'hd' ? '&quality=hd' : '')).then((r) => setCredits(r.cost), () => setCredits(null)); }, 250);
    return () => clearTimeout(timer);
  }, [seconds, quality]);

  const [tell, setTell] = useState<string[]>([]);
  const [auto, setAuto] = useState(false);
  const guide = useGuide();
  const [asking, setAsking] = useState(false);
  // With the guide on, a few questions come first; their answers go along with the idea.
  const create = async (notes?: string) => {
    if (guide && notes === undefined) { setAsking(true); return; }
    setAsking(false);
    setBusy(true);
    setError('');
    try {
      const words = style.trim() || STYLES.find((s) => s.id === picked)?.words || '';
      const r = await api<{ id: string }>('/projects', { idea: [idea.trim(), [notes, ...FILM_TECHNIQUES.filter((k) => tell.includes(k.id)).map((k) => 'Storytelling: ' + k.words)].filter(Boolean).join('\n')].filter(Boolean).join('\n\n'), style: words, seconds, aspect, quality, auto, like: model ? model.id : undefined });
      navigate('/p/' + r.id);
    } catch (e) { setError(errorText(e, t, has)); setBusy(false); }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="relative">
        {/* A soft glow behind the top of the page, so that it is not flat black. */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[560px] bg-[radial-gradient(60%_70%_at_50%_0%,var(--pri-s),transparent_70%)]" />
        <div className="relative mx-auto max-w-7xl px-6 pt-12 pb-16 max-md:px-3 max-md:pt-6">
          <header className="mx-auto max-w-3xl text-center">
            <h1 className="text-4xl font-semibold tracking-tight text-balance max-md:text-2xl">{t('new.headline')}</h1>
            <p className="mt-3 text-dim">{t('new.sub')}</p>
            <ol className="mt-5 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-mute">
              {config.steps.map((s, i) => (
                <li key={s} className="flex items-center gap-2">
                  {i > 0 && <ArrowRight size={12} aria-hidden />}
                  <span className="rounded-full border border-line bg-card/60 px-2.5 py-1 text-dim">{t(('step.' + s) as Key)}</span>
                </li>
              ))}
            </ol>
          </header>

          {asking && <BriefModal close={() => setAsking(false)} go={(notes) => void create(notes)} />}
          <form onSubmit={(e) => { e.preventDefault(); void create(); }} className="mt-8 rounded-3xl border border-line bg-card/90 p-5 shadow-2xl shadow-black/30 backdrop-blur">
            {model && (
              <div className="mb-3 flex items-center gap-3 rounded-xl border border-pri/40 bg-pri-s p-2 pr-3">
                <video src={model.film} poster={model.cover ?? undefined} muted loop autoPlay playsInline className="h-14 w-24 shrink-0 rounded-lg bg-black object-cover" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{t('work.following')}</div>
                  <p className="truncate text-xs text-dim">“{model.idea}” · {t('work.takes', { n: model.shots })}</p>
                </div>
                <button type="button" onClick={() => setLike('')} className="text-xs text-dim hover:text-ink">{t('work.drop')}</button>
              </div>
            )}
            {from && <p className="mb-2 rounded-xl bg-pri-s px-3 py-2 text-xs text-ink">{t('tpl.filled', { name: from.title[lang] })}</p>}
            <textarea className={cx(inputClass, 'h-28 resize-none border-transparent bg-transparent px-1 text-base focus:border-transparent')} aria-label={t('new.idea')} placeholder={t('new.ideaHint')} value={idea} onChange={(e) => setIdea(e.target.value)} maxLength={1000} />
            <div className="flex flex-wrap items-center gap-2 border-b border-line pb-4">
              <span className="inline-flex items-center gap-1 text-xs text-mute"><Sparkles size={13} aria-hidden />{t('new.try')}</span>
              {EXAMPLES.map((k) => (
                <button key={k} type="button" onClick={() => setIdea(t(k))} className="max-w-full truncate rounded-full bg-soft px-3 py-1.5 text-xs text-dim hover:bg-line hover:text-ink">{t(k)}</button>
              ))}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <div className="text-xs font-medium text-dim">{t('new.styleTitle')}</div>
              <div role="tablist" aria-label={t('new.styleTitle')} className="flex rounded-full bg-soft p-0.5">
                {STYLE_GROUPS.map((g) => (
                  <button key={g} type="button" role="tab" aria-selected={group === g} onClick={() => setGroup(g)}
                    className={cx('h-7 rounded-full px-3 text-xs whitespace-nowrap', group === g ? 'bg-pri text-pri-ink' : 'text-dim hover:text-ink')}>
                    {t(('style.group.' + g) as Key)}<span className="ml-1 opacity-60">{STYLES.filter((s) => s.group === g).length}</span>
                  </button>
                ))}
              </div>
              {chosen && !style.trim() && <span className="text-xs text-dim">{t('new.stylePicked', { name: chosen[lang] })}</span>}
            </div>
            <div className="two-rows-box mt-2"><div className="two-rows grid grid-cols-2 gap-3 overflow-y-auto p-0.5 [--cols:2] sm:grid-cols-3 sm:[--cols:3] lg:grid-cols-6 lg:[--cols:6]">
              {STYLES.filter((s) => s.group === group).map((s) => {
                const on = picked === s.id && !style.trim();
                return (
                  <button key={s.id} type="button" aria-pressed={on} onClick={() => { setPicked(on ? '' : s.id); setStyle(''); }}
                    className={cx('group relative overflow-hidden rounded-xl border text-left transition', on ? 'border-pri ring-2 ring-pri' : 'border-line hover:border-dim')}>
                    <img src={`/styles/${s.id}.jpg`} alt="" loading="lazy" className="aspect-video w-full bg-soft object-cover transition group-hover:scale-105" />
                    <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2 pt-5 pb-1.5 text-xs font-medium text-white">{s[lang]}</span>
                    {on && <span className="absolute top-1.5 right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-pri text-pri-ink"><Check size={13} aria-hidden /></span>}
                  </button>
                );
              })}
            </div></div>
            <input className={cx(inputClass, 'mt-3')} aria-label={t('new.style')} placeholder={t('new.style')} value={style} onChange={(e) => setStyle(e.target.value)} maxLength={200} />

            <div className="mt-5 flex flex-wrap items-baseline gap-3">
              <div className="text-xs font-medium text-dim">{t('tech.tell')}</div>
              <div className="text-xs text-mute">{t('tech.tellHint')}</div>
            </div>
            {/* All of them in view, chosen in place like the styles: nothing here leads away from the page. */}
            <div className="two-rows-box mt-2"><div className="two-rows grid grid-cols-2 gap-3 overflow-y-auto p-0.5 [--cols:2] sm:grid-cols-3 sm:[--cols:3] lg:grid-cols-6 lg:[--cols:6]">
              {FILM_TECHNIQUES.map((k) => {
                const on = tell.includes(k.id);
                return (
                  <button key={k.id} type="button" aria-pressed={on} title={k.does[lang]} onClick={() => setTell((old) => (on ? old.filter((x) => x !== k.id) : [...old, k.id].slice(-2)))}
                    className={cx('group relative overflow-hidden rounded-xl border text-left transition', on ? 'border-pri ring-2 ring-pri' : 'border-line hover:border-dim')}>
                    <img src={`/techniques/${k.id}.jpg`} alt="" loading="lazy" className="aspect-video w-full bg-soft object-cover transition group-hover:scale-105" />
                    <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2 pt-5 pb-1.5 text-xs font-medium text-white">{k.name[lang]}</span>
                    {on && <span className="absolute top-1.5 right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-pri text-pri-ink"><Check size={13} aria-hidden /></span>}
                  </button>
                );
              })}
            </div></div>
            {FILM_TECHNIQUES.filter((k) => tell.includes(k.id)).map((k) => (
              <p key={k.id} className="mt-1 text-xs leading-snug text-dim"><span className="text-ink">{k.name[lang]}：</span>{k.does[lang]} <span className="text-mute">{t('tech.when')}{k.when[lang]}</span></p>
            ))}

            <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm text-dim">
              <div className="flex items-center gap-2 whitespace-nowrap">{t('new.seconds')}
                <div className="flex rounded-full bg-soft p-0.5">
                  {LENGTHS.map((n) => (
                    <button key={n} type="button" aria-pressed={seconds === n} onClick={() => setSeconds(n)} className={cx('h-8 rounded-full px-3 text-xs', seconds === n ? 'bg-pri text-pri-ink' : 'text-dim hover:text-ink')}>{n}</button>
                  ))}
                </div>
                <input className={cx(inputClass, 'h-9 w-20 py-1')} aria-label={t('new.seconds')} type="number" min={5} max={180} value={Number.isFinite(seconds) ? seconds : ''} onChange={(e) => setSeconds(Number(e.target.value))} />
              </div>
              <div className="flex items-center gap-2 whitespace-nowrap">{t('new.aspect')}
                <div className="flex rounded-full bg-soft p-0.5">
                  {config.aspects.map((a) => (
                    <button key={a} type="button" aria-pressed={aspect === a} onClick={() => setAspect(a)} className={cx('inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs', aspect === a ? 'bg-pri text-pri-ink' : 'text-dim hover:text-ink')}>
                      {SHAPE[a] && <span aria-hidden className="inline-block rounded-[2px] border-[1.5px] border-current" style={{ width: SHAPE[a][0], height: SHAPE[a][1] }} />}{a}
                    </button>
                  ))}
                </div>
              </div>
              {config.hd && (
                <div className="flex items-center gap-2 whitespace-nowrap" title={t('new.qualityHint')}>{t('new.quality')}
                  <div className="flex rounded-full bg-soft p-0.5">
                    {(['sd', 'hd'] as const).map((q) => (
                      <button key={q} type="button" aria-pressed={quality === q} onClick={() => setQuality(q)} className={cx('h-8 rounded-full px-3 text-xs', quality === q ? 'bg-pri text-pri-ink' : 'text-dim hover:text-ink')}>{t(('new.quality.' + q) as Key)}</button>
                    ))}
                  </div>
                </div>
              )}
              <div className="flex-1" />
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-dim" title={t('auto.newHint')}>
                <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="accent-[var(--pri)]" />{t('auto.new')}
              </label>
              <GuideSwitch />
              {credits !== null && <span className="text-xs text-mute">{t('new.about', { n: money(credits) })}</span>}
              <Button kind="primary" type="submit" disabled={busy} className="px-6"><Clapperboard size={16} aria-hidden />{t('new.start')}</Button>
            </div>
            {error && <p className="mt-3 text-sm text-err">{error}</p>}
          </form>

          <div className="mt-14 mb-4 flex items-baseline gap-3">
            <h2 className="text-lg font-semibold">{t('list.recent')}</h2>
            <div className="flex-1" />
            {!!projects?.length && <Link to="/projects" className="inline-flex items-center gap-1 text-sm text-dim hover:text-ink">{t('list.all', { n: projects.length })}<ArrowRight size={13} aria-hidden /></Link>}
          </div>
          {projects && !projects.length && <p className="rounded-2xl border border-dashed border-line px-6 py-12 text-center text-sm text-mute">{t('list.empty')}</p>}
          <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {projects?.slice(0, RECENT).map((p) => <li key={p.id}><ProjectCard p={p} /></li>)}
          </ul>
        </div>
      </div>
    </div>
  );
}

/** How many projects the start page shows; the rest are on the page of all projects. */
const RECENT = 8;

/** Every project of the user, to look through and search by title. */
export function ProjectsPage() {
  const { t } = useT();
  const [projects, setProjects] = useState<ProjectLine[] | null>(null);
  const [find, setFind] = useState('');
  useEffect(() => { void api<{ projects: ProjectLine[] }>('/projects').then((r) => setProjects(r.projects)); }, []);
  const words = find.trim().toLowerCase();
  const shown = projects?.filter((p) => !words || p.title.toLowerCase().includes(words));
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-7xl px-6 py-8 max-md:px-3 max-md:py-5">
        <div className="mb-6 flex flex-wrap items-center gap-4">
          <h1 className="text-2xl font-semibold">{t('nav.projects')}</h1>
          {!!projects?.length && <span className="text-sm text-mute">{projects.length}</span>}
          <div className="flex-1" />
          <label className="relative w-72 max-w-full">
            <Search size={15} aria-hidden className="absolute top-1/2 left-3 -translate-y-1/2 text-mute" />
            <input className={cx(inputClass, 'pl-9')} type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={t('list.search')} aria-label={t('list.search')} />
          </label>
          <Link to="/new" className="inline-flex h-10 items-center gap-2 rounded-full bg-pri px-4 text-sm font-medium text-pri-ink hover:brightness-110"><Clapperboard size={16} aria-hidden />{t('nav.new')}</Link>
        </div>
        {projects && !projects.length && <p className="rounded-2xl border border-dashed border-line px-6 py-12 text-center text-sm text-mute">{t('list.empty')}</p>}
        {!!projects?.length && shown && !shown.length && <p className="py-12 text-center text-sm text-mute">{t('list.noMatch')}</p>}
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown?.map((p) => <li key={p.id}><ProjectCard p={p} /></li>)}
        </ul>
      </div>
    </div>
  );
}

function ProjectCard({ p }: { p: ProjectLine }) {
  const { t, lang } = useT();
  const [over, setOver] = useState(false);
  const done = p.step === null && p.nodes > 1;
  const part = p.nodes ? Math.round((p.confirmed / p.nodes) * 100) : 0;
  // Right-click on a card: what else can be done with the project, kept off the card itself.
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [copying, setCopying] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const off = () => setMenu(null);
    window.addEventListener('click', off);
    window.addEventListener('scroll', off, true);
    return () => { window.removeEventListener('click', off); window.removeEventListener('scroll', off, true); };
  }, [menu]);
  return (
    <>
    {menu && <Leaving>{(leave) => (
      <div ref={leave} role="menu" className="pop-in fixed z-50 min-w-36 rounded-xl border border-line bg-card p-1 text-sm shadow-2xl" style={{ left: menu.x, top: menu.y }}>
        <button type="button" role="menuitem" onClick={() => setCopying(true)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-soft"><Copy size={14} aria-hidden />{t('copy.title')}</button>
      </div>
    )}</Leaving>}
    {copying && <CopyModal id={p.id} title={p.title} close={() => setCopying(false)} />}
    <div onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}>
    <Link to={'/p/' + p.id} className="group block overflow-hidden rounded-2xl border border-line bg-card transition hover:-translate-y-0.5 hover:border-pri hover:shadow-xl hover:shadow-black/30">
      <div className="relative aspect-video bg-soft" onMouseEnter={() => setOver(true)} onMouseLeave={() => setOver(false)}>
        {p.cover
          ? <img src={p.cover} alt="" loading="lazy" className="h-full w-full object-cover" />
          : <div className="flex h-full w-full items-center justify-center bg-[linear-gradient(135deg,var(--soft),var(--panel))] text-mute"><Clapperboard size={28} aria-hidden /></div>}
        {/* The film plays, without sound, only while the pointer is on the card. */}
        {over && p.film && <video src={p.film} muted autoPlay loop playsInline className="absolute inset-0 h-full w-full bg-black object-cover" />}
        <span className={cx('absolute top-2 left-2 inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-xs font-medium backdrop-blur', done ? 'bg-ok/25 text-ok' : 'bg-black/55 text-white')}>
          {done ? <><Check size={12} aria-hidden />{t('list.done')}</> : t(('step.' + (p.step ?? 'script')) as Key)}
        </span>
        {!done && (
          <span className="absolute right-2 bottom-2 inline-flex h-7 items-center gap-1 rounded-full bg-black/60 px-3 text-xs font-medium text-white opacity-0 backdrop-blur transition group-hover:opacity-100">
            {t('list.continue')}<ArrowRight size={12} aria-hidden />
          </span>
        )}
        <div className="absolute inset-x-0 bottom-0 h-1 bg-black/40"><div className={cx('h-full', done ? 'bg-ok' : 'bg-pri')} style={{ width: part + '%' }} /></div>
      </div>
      <div className="px-4 py-3">
        <div className="truncate font-medium">{p.title}</div>
        <div className="mt-1 flex items-center gap-2 text-xs text-mute">
          <span>{p.aspect} · {p.seconds}s</span>
          <span className="text-dim">{t('list.progress', { done: p.confirmed, all: p.nodes })}</span>
          <span className="ml-auto whitespace-nowrap">{ago(p.changed_at, lang)}</span>
        </div>
      </div>
    </Link>
    </div>
    </>
  );
}
