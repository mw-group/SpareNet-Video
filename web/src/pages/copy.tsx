import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api';
import { useT } from '../i18n';
import { errorText } from '../main';
import { navigate } from '../router';
import { Button, Modal, cx, inputClass } from '../ui';

/** Asks what a copy of a project should take along and under which name, makes it and opens it. */
export function CopyModal({ id, title, close }: { id: string; title: string; close: () => void }) {
  const { t, has } = useT();
  const [name, setName] = useState(t('copy.name', { title }).slice(0, 60));
  const [only, setOnly] = useState<'all' | 'setting'>('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ id: string }>(`/projects/${id}/copy`, { title: name, only: only === 'setting' ? 'setting' : undefined });
      close();
      navigate('/p/' + r.id);
    } catch (e) { setError(errorText(e, t, has)); setBusy(false); }
  };
  return (
    <Modal title={t('copy.title')} close={close} closeLabel={t('node.close')}>
      <label className="block text-xs font-medium text-dim">{t('copy.nameLabel')}
        <input className={cx(inputClass, 'mt-1')} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="mt-4 space-y-2">
        {(['all', 'setting'] as const).map((k) => (
          <button key={k} type="button" aria-pressed={only === k} onClick={() => setOnly(k)} className={cx('block w-full rounded-xl border px-4 py-3 text-left transition', only === k ? 'border-pri ring-1 ring-pri' : 'border-line hover:border-dim')}>
            <div className="text-sm font-medium">{t(`copy.${k}`)}</div>
            <div className="mt-0.5 text-xs leading-snug text-dim">{t(`copy.${k}Hint`)}</div>
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs text-mute">{t('copy.free')}</p>
      {error && <p className="mt-2 text-sm text-err">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button kind="ghost" onClick={close}>{t('copy.cancel')}</Button>
        <Button kind="primary" disabled={busy || !name.trim()} onClick={() => void go()}>{busy && <Loader2 size={14} className="animate-spin" />}{t('copy.go')}</Button>
      </div>
    </Modal>
  );
}
