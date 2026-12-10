import { HttpsUrlSchema } from '@ssanta/shared';
import { useEffect, useState, type ReactElement } from 'react';
import type { TranslateFn } from './types';

const MAX_INITIALS_LENGTH = 2;

export function deriveInitials(displayName: string): string {
  const words = displayName.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  return words
    .slice(0, MAX_INITIALS_LENGTH)
    .map((w) => Array.from(w)[0] ?? '')
    .join('')
    .toLocaleUpperCase();
}

export interface ProfileAvatarPreviewProps {
  readonly displayName: string;
  readonly avatarUrl: string;
  readonly t: TranslateFn;
}

export function ProfileAvatarPreview({
  displayName,
  avatarUrl,
  t,
}: ProfileAvatarPreviewProps): ReactElement {
  const url = avatarUrl.trim();
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => setImgFailed(false), [url]);
  const label = displayName.trim() || t('profile.displayNameLabel');

  if (url.length > 0 && HttpsUrlSchema.safeParse(url).success && !imgFailed) {
    return (
      <img
        src={url}
        alt={label}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="h-16 w-16 shrink-0 rounded-full border border-slate-200 object-cover"
      />
    );
  }
  return (
    <div
      role="img"
      aria-label={label}
      className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-emerald-800 text-lg font-bold text-white select-none"
    >
      {deriveInitials(displayName)}
    </div>
  );
}
