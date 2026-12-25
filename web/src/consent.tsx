// The two things a person says before using the service: that they agree to the terms and the privacy
// policy, and that they are 18 or older. One box for both; the two documents open in a new tab.

import { useT } from './i18n';

/** Where the browser keeps, for a moment, that the box was ticked while making an account: the version of the terms agreed to. */
export const AGREED = 'video.agreed';

export function Consent({ checked, set }: { checked: boolean; set: (v: boolean) => void }) {
  const { t } = useT();
  const link = 'text-pri underline-offset-2 hover:underline';
  return (
    <div className="rounded-xl border border-line bg-soft/40 p-3 text-sm">
      <label className="flex cursor-pointer items-start gap-2.5">
        <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => set(e.target.checked)} />
        <span>{t('agree.check')}</span>
      </label>
      <p className="mt-2 flex gap-4 pl-6 text-xs">
        <a href="/terms" target="_blank" rel="noreferrer" className={link}>{t('legal.terms')}</a>
        <a href="/privacy" target="_blank" rel="noreferrer" className={link}>{t('legal.privacy')}</a>
      </p>
    </div>
  );
}
