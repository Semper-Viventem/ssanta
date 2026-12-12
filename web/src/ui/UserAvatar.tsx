import { AvatarUrlSchema } from '@ssanta/shared';
import { useState, type ReactElement } from 'react';

const MAX_INITIALS_LENGTH = 2;

export type UserAvatarSize = 'sm' | 'md' | 'lg';
export type UserAvatarAccent = 'default' | 'giftee';

const SIZE_DIMENSIONS: Readonly<Record<UserAvatarSize, string>> = {
  sm: 'h-10 w-10',
  md: 'h-14 w-14',
  lg: 'h-16 w-16',
};

const SIZE_TEXT: Readonly<Record<UserAvatarSize, string>> = {
  sm: 'text-sm',
  md: 'text-lg',
  lg: 'text-lg',
};

const IMAGE_ACCENT: Readonly<Record<UserAvatarAccent, string>> = {
  default: 'border border-slate-200',
  giftee: 'border-2 border-amber-200 shadow-xs',
};

const INITIALS_ACCENT: Readonly<Record<UserAvatarAccent, string>> = {
  default: '',
  giftee: 'ring-2 ring-amber-200',
};

export function deriveInitials(displayName: string): string {
  const words = displayName.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  return words
    .slice(0, MAX_INITIALS_LENGTH)
    .map((word) => Array.from(word)[0] ?? '')
    .join('')
    .toLocaleUpperCase();
}

export interface UserAvatarProps {
  readonly displayName: string;
  readonly avatarUrl: string | null | undefined;
  readonly size?: UserAvatarSize | undefined;
  readonly accent?: UserAvatarAccent | undefined;
  readonly ariaLabel?: string | undefined;
  readonly fallbackLabel?: string | undefined;
}

export function UserAvatar({
  displayName,
  avatarUrl,
  size = 'md',
  accent = 'default',
  ariaLabel,
  fallbackLabel,
}: UserAvatarProps): ReactElement {
  const url = avatarUrl?.trim() ?? '';
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const imageFailed = failedUrl === url;
  const accessibleLabel = ariaLabel?.trim() || displayName.trim() || fallbackLabel?.trim() || '?';

  if (url.length > 0 && AvatarUrlSchema.safeParse(url).success && !imageFailed) {
    const imageClass = `${SIZE_DIMENSIONS[size]} shrink-0 rounded-full ${IMAGE_ACCENT[accent]} object-cover`;
    return (
      <img
        src={url}
        alt={accessibleLabel}
        referrerPolicy="no-referrer"
        onError={() => setFailedUrl(url)}
        className={imageClass}
      />
    );
  }

  const accentClass = INITIALS_ACCENT[accent];
  const initialsClass = [
    'flex shrink-0 items-center justify-center rounded-full bg-emerald-800 font-bold text-white select-none',
    SIZE_DIMENSIONS[size],
    SIZE_TEXT[size],
    accentClass,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div role="img" aria-label={accessibleLabel} className={initialsClass}>
      {deriveInitials(displayName)}
    </div>
  );
}
