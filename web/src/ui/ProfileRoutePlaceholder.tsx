import type { UserProfile } from '@ssanta/shared';
import type { ReactElement } from 'react';
import { EmailVerificationBanner } from './EmailVerificationBanner';
import type { TranslateFn } from './types';

export function ProfileRoutePlaceholder(p: {
  readonly profile: UserProfile;
  readonly t: TranslateFn;
}): ReactElement {
  const { profile: u, t } = p;
  const badge = t(u.emailVerified ? 'profile.verifiedBadge' : 'profile.unverifiedBadge');
  return (
    <div className="space-y-6">
      {!u.emailVerified && <EmailVerificationBanner t={t} />}
      <section className="ui-card space-y-4">
        <h2 className="text-xl font-semibold">{t('profile.heading')}</h2>
        <p className="text-sm text-slate-600">{t('profile.subtitle')}</p>
        <dl className="grid gap-3 border-t border-slate-200 pt-4 text-sm medium:grid-cols-2">
          <div>
            <dt className="font-semibold text-slate-600">{t('profile.displayNameLabel')}</dt>
            <dd className="mt-1 font-medium">{u.displayName}</dd>
          </div>
          <div>
            <dt className="font-semibold text-slate-600">{t('auth.emailLabel')}</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2">
              <span>{u.email}</span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold">
                {badge}
              </span>
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
