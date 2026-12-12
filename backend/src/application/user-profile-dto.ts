import { UserProfileSchema, type UserProfile } from '@ssanta/shared';
import type { StoredUserProfile } from '../ports/user-profile-repository.js';

export function toUserProfileDto(stored: StoredUserProfile, emailVerified: boolean): UserProfile {
  const parsed = UserProfileSchema.safeParse({
    uid: stored.uid,
    email: stored.email,
    emailVerified,
    displayName: stored.displayName,
    avatarUrl: stored.avatarUrl,
    locale: stored.locale,
    notificationPrefs: stored.notificationPrefs,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
  });
  if (!parsed.success) throw new Error('Invalid user profile response payload');
  return parsed.data;
}
