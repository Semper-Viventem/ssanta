import {
  SUPPORTED_LOCALES,
  resolveSupportedLocale,
  type I18nMessageKey,
  type Locale,
  type UserProfile,
} from '@ssanta/shared';
import type { FormEvent, ReactElement } from 'react';
import type { ProfileEditorState } from '../state/use-profile-editor';
import { EmailVerificationBanner } from './EmailVerificationBanner';
import { ProfileAvatarPreview } from './ProfileAvatarPreview';
import { ProfileNotificationSection } from './ProfileNotificationSection';
import type { TranslateFn } from './types';

const LOCALE_LABELS: Readonly<Record<Locale, I18nMessageKey>> = {
  en: 'language.en',
  ru: 'language.ru',
};
const OK_CLS = 'ui-msg border-emerald-200 bg-emerald-50 text-emerald-900';
const ERR_CLS = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';

export interface ProfilePageProps {
  readonly profile: UserProfile;
  readonly editor: ProfileEditorState;
  readonly onSignOut: () => void;
  readonly t: TranslateFn;
}

function ProfileFields({
  editor,
  t,
}: {
  readonly editor: ProfileEditorState;
  readonly t: TranslateFn;
}): ReactElement {
  const { draft, fieldErrors: fe, saving, setField } = editor;
  const err = (id: string, key: I18nMessageKey | null) =>
    key && (
      <p id={id} role="alert" className="text-xs text-rose-700">
        {t(key)}
      </p>
    );
  const field = (
    id: string,
    labelKey: I18nMessageKey,
    input: ReactElement,
    extra?: ReactElement,
  ) => (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold">
        {t(labelKey)}
      </label>
      {input}
      {extra}
    </div>
  );
  return (
    <>
      {field(
        'profile-name',
        'profile.displayNameLabel',
        <input
          id="profile-name"
          type="text"
          value={draft.displayName}
          disabled={saving}
          onChange={(e) => setField('displayName', e.target.value)}
          aria-invalid={Boolean(fe.displayName)}
          aria-describedby={fe.displayName ? 'name-err' : undefined}
          className="ui-in"
        />,
        err('name-err', fe.displayName) || undefined,
      )}
      {field(
        'profile-avatar',
        'profile.avatarUrlLabel',
        <input
          id="profile-avatar"
          type="url"
          value={draft.avatarUrl}
          disabled={saving}
          onChange={(e) => setField('avatarUrl', e.target.value)}
          aria-invalid={Boolean(fe.avatarUrl)}
          aria-describedby={fe.avatarUrl ? 'avatar-hint avatar-err' : 'avatar-hint'}
          className="ui-in"
        />,
        <>
          <p id="avatar-hint" className="text-xs text-slate-600">
            {t('profile.avatarUrlHint')}
          </p>
          {err('avatar-err', fe.avatarUrl)}
        </>,
      )}
      {field(
        'profile-locale',
        'profile.localeLabel',
        <select
          id="profile-locale"
          value={draft.locale}
          disabled={saving}
          onChange={(e) => setField('locale', resolveSupportedLocale(e.target.value))}
          className="ui-in"
        >
          {SUPPORTED_LOCALES.map((loc) => (
            <option key={loc} value={loc}>
              {t(LOCALE_LABELS[loc])}
            </option>
          ))}
        </select>,
      )}
    </>
  );
}

export function ProfilePage({ profile, editor, onSignOut, t }: ProfilePageProps): ReactElement {
  const { draft, isDirty, saving, savedNotice, errorMessageKey, setField } = editor;
  const onSubmit = (e: FormEvent<HTMLFormElement>): void => (
    e.preventDefault(),
    void editor.submit()
  );
  const badge = profile.emailVerified
    ? 'bg-emerald-100 text-emerald-900'
    : 'bg-amber-100 text-amber-950';

  return (
    <div className="space-y-6">
      {!profile.emailVerified && <EmailVerificationBanner t={t} />}
      <section className="ui-card space-y-5">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold">{t('profile.heading')}</h2>
          <p className="text-sm text-slate-600">{t('profile.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-4 border-b border-slate-200 pb-5">
          <ProfileAvatarPreview
            displayName={draft.displayName.trim() || profile.displayName}
            avatarUrl={draft.avatarUrl}
            t={t}
          />
          <div className="min-w-0 space-y-1">
            <p className="truncate text-base font-semibold text-slate-900">{profile.displayName}</p>
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
              <span className="break-all">{profile.email}</span>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge}`}>
                {t(profile.emailVerified ? 'profile.verifiedBadge' : 'profile.unverifiedBadge')}
              </span>
            </div>
          </div>
        </div>
        <form noValidate onSubmit={onSubmit} className="space-y-5">
          <ProfileFields editor={editor} t={t} />
          <ProfileNotificationSection
            wishlistUpdates={draft.wishlistUpdates}
            anonymousQa={draft.anonymousQa}
            disabled={saving}
            onWishlistUpdatesChange={(v) => setField('wishlistUpdates', v)}
            onAnonymousQaChange={(v) => setField('anonymousQa', v)}
            t={t}
          />
          {savedNotice && (
            <p role="status" aria-live="polite" className={OK_CLS}>
              {t('profile.savedNotice')}
            </p>
          )}
          {errorMessageKey && (
            <p role="alert" className={ERR_CLS}>
              {t(errorMessageKey)}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button type="submit" disabled={!isDirty || saving} className="ui-b1">
              {t(saving ? 'profile.savingButton' : 'profile.saveButton')}
            </button>
            <button type="button" onClick={onSignOut} className="ui-b2">
              {t('nav.signOut')}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
