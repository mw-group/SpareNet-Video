// The user's projects and the form that starts a new one.

import { useEffect, useState } from 'react';
import { api, type Config, type ProjectLine } from '../api';
import { useT } from '../i18n';
import { errorText } from '../main';
import { Link, navigate } from '../router';
import { Button, cx, inputClass } from '../ui';

export function ListPage({ config }: { config: Config }) {
  const { t, has } = useT();
  const [projects, setProjects] = useState<ProjectLine[] | null>(null);
  const [idea, setIdea] = useState('');
  const [style, setStyle] = useState('');
  const [seconds, setSeconds] = useState(30);
  const [aspect, setAspect] = useState(config.aspects[0]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void api<{ projects: ProjectLine[] }>('/projects').then((r) => setProjects(r.projects)); }, []);

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ id: string }>('/projects', { idea, style, seconds, aspect });
      navigate('/p/' + r.id);
    } catch (e) { setError(errorText(e, t, has)); setBusy(false); }
  };

  return (
    <div className="mx-auto h-full max-w-3xl overflow-y-auto px-4 py-8">
      <section className="rounded-2xl border border-line bg-card p-5">
        <h1 className="mb-3 text-lg font-semibold">{t('new.title')}</h1>
        <form onSubmit={(e) => { e.preventDefault(); void create(); }} className="space-y-3">
          <textarea className={cx(inputClass, 'h-24 resize-none')} placeholder={t('new.idea')} value={idea} onChange={(e) => setIdea(e.target.value)} maxLength={1000} />
          <input className={inputClass} placeholder={t('new.style')} value={style} onChange={(e) => setStyle(e.target.value)} maxLength={200} />
          <div className="flex flex-wrap items-center gap-4 text-sm text-dim">
            <label className="flex items-center gap-2">{t('new.seconds')}
              <input className={cx(inputClass, 'w-24')} type="number" min={5} max={180} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} />
            </label>
            <div className="flex items-center gap-2">{t('new.aspect')}
              <div className="flex rounded-full bg-soft p-0.5">
                {config.aspects.map((a) => (
                  <button key={a} type="button" onClick={() => setAspect(a)} className={cx('h-8 rounded-full px-3 text-xs', aspect === a ? 'bg-pri text-pri-ink' : 'text-dim hover:text-ink')}>{a}</button>
                ))}
              </div>
            </div>
            <div className="flex-1" />
            <Button kind="primary" type="submit" disabled={busy}>{t('new.start')}</Button>
          </div>
          {error && <p className="text-sm text-err">{error}</p>}
        </form>
      </section>

      <h2 className="mt-8 mb-3 text-sm font-semibold text-dim">{t('list.title')}</h2>
      {projects && !projects.length && <p className="text-sm text-mute">{t('list.empty')}</p>}
      <ul className="space-y-2">
        {projects?.map((p) => (
          <li key={p.id}>
            <Link to={'/p/' + p.id} className="flex items-center gap-3 rounded-xl border border-line bg-card px-4 py-3 hover:border-pri">
              <span className="min-w-0 flex-1 truncate font-medium">{p.title}</span>
              <span className="text-xs text-mute">{p.aspect} · {p.seconds}s</span>
              <span className="text-xs text-dim">{t('list.progress', { done: p.confirmed, all: p.nodes })}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
