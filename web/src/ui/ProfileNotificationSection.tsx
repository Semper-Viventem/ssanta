import type { ReactElement } from 'react';
import type { TranslateFn } from './types';

export interface ProfileNotificationSectionProps {
  readonly wishlistUpdates: boolean;
  readonly anonymousQa: boolean;
  readonly disabled: boolean;
  readonly onWishlistUpdatesChange: (checked: boolean) => void;
  readonly onAnonymousQaChange: (checked: boolean) => void;
  readonly t: TranslateFn;
}

const ROW =
  'flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white p-3.5 hover:bg-slate-50 has-[:disabled]:opacity-60';
const NOTICE =
  'rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-700';

export function ProfileNotificationSection(p: ProfileNotificationSectionProps): ReactElement {
  const items = [
    [
      'profile-wishlist-updates',
      p.wishlistUpdates,
      'profile.wishlistUpdatesLabel',
      'profile.wishlistUpdatesHint',
      p.onWishlistUpdatesChange,
    ],
    [
      'profile-anonymous-qa',
      p.anonymousQa,
      'profile.anonymousQaLabel',
      'profile.anonymousQaHint',
      p.onAnonymousQaChange,
    ],
  ] as const;

  return (
    <fieldset className="space-y-3 border-t border-slate-200 pt-5">
      <legend className="text-base font-semibold text-slate-900">
        {p.t('profile.notificationsHeading')}
      </legend>
      {items.map(([id, checked, labelKey, hintKey, onChange]) => (
        <label key={id} htmlFor={id} className={ROW}>
          <input
            id={id}
            type="checkbox"
            checked={checked}
            disabled={p.disabled}
            onChange={(e) => onChange(e.target.checked)}
            className="mt-1 h-5 w-5 shrink-0 accent-emerald-700"
          />
          <span className="space-y-0.5">
            <span className="block text-sm font-semibold text-slate-900">{p.t(labelKey)}</span>
            <span className="block text-xs text-slate-600">{p.t(hintKey)}</span>
          </span>
        </label>
      ))}
      <p className={NOTICE}>{p.t('profile.mandatoryDrawNotice')}</p>
    </fieldset>
  );
}
