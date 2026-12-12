import type { ReactElement } from 'react';
import { UserAvatar, deriveInitials } from './UserAvatar';
import type { TranslateFn } from './types';

export { deriveInitials };

export interface ProfileAvatarPreviewProps {
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly t: TranslateFn;
}

export function ProfileAvatarPreview({
  displayName,
  avatarUrl,
  t,
}: ProfileAvatarPreviewProps): ReactElement {
  return (
    <UserAvatar
      displayName={displayName}
      avatarUrl={avatarUrl}
      size="lg"
      fallbackLabel={t('profile.displayNameLabel')}
    />
  );
}
