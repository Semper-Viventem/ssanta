import { AVATAR_ALLOWED_CONTENT_TYPES, type I18nMessageKey } from '@ssanta/shared';
import { useRef, type ChangeEvent, type ReactElement } from 'react';
import type { AvatarUploadState } from '../state/use-avatar-upload';
import type { TranslateFn } from './types';

const AVATAR_ACCEPT_ATTRIBUTE = AVATAR_ALLOWED_CONTENT_TYPES.join(',');
const REMOVE_BTN_CLS =
  'min-h-12 cursor-pointer rounded-xl border border-rose-200 bg-white px-4 py-2 text-sm font-semibold text-rose-700 shadow-2xs transition-colors hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700';
const STATUS_CLS = 'ui-msg border-emerald-200 bg-emerald-50 text-emerald-900';
const ERROR_CLS = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';

export interface ProfileAvatarControlsProps {
  readonly hasAvatar: boolean;
  readonly avatarUpload: AvatarUploadState;
  readonly t: TranslateFn;
}

export function ProfileAvatarControls({
  hasAvatar,
  avatarUpload,
  t,
}: ProfileAvatarControlsProps): ReactElement {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { busyAction, errorKey, successKey, uploadFile, removeAvatar } = avatarUpload;
  const isBusy = busyAction !== null;

  const uploadLabelKey: I18nMessageKey =
    busyAction === 'upload'
      ? 'profile.avatarUploadingButton'
      : hasAvatar
        ? 'profile.avatarChangeButton'
        : 'profile.avatarUploadButton';
  const removeLabelKey: I18nMessageKey =
    busyAction === 'remove' ? 'profile.avatarRemovingButton' : 'profile.avatarRemoveButton';

  const onFileSelected = (event: ChangeEvent<HTMLInputElement>): void => {
    const selectedFile = event.target.files?.[0];
    event.target.value = '';
    if (selectedFile) {
      void uploadFile(selectedFile);
    }
  };

  return (
    <div className="space-y-3">
      <input
        ref={fileInputRef}
        type="file"
        accept={AVATAR_ACCEPT_ATTRIBUTE}
        data-testid="avatar-file-input"
        aria-label={t(uploadLabelKey)}
        aria-hidden="true"
        tabIndex={-1}
        disabled={isBusy}
        onChange={onFileSelected}
        className="sr-only"
      />
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={isBusy}
          onClick={() => fileInputRef.current?.click()}
          className="ui-b2 min-h-12"
        >
          {t(uploadLabelKey)}
        </button>
        {hasAvatar && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void removeAvatar()}
            className={REMOVE_BTN_CLS}
          >
            {t(removeLabelKey)}
          </button>
        )}
      </div>
      <p className="text-xs text-slate-600">{t('profile.avatarUploadHint')}</p>
      {successKey && (
        <p role="status" aria-live="polite" className={STATUS_CLS}>
          {t(successKey)}
        </p>
      )}
      {errorKey && (
        <p role="alert" className={ERROR_CLS}>
          {t(errorKey)}
        </p>
      )}
    </div>
  );
}
