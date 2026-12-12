import type { Locale, NotificationPrefs } from '@ssanta/shared';

export interface StoredUserProfile {
  readonly uid: string;
  readonly email: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly avatarStoragePath: string | null;
  readonly locale: Locale;
  readonly notificationPrefs: NotificationPrefs;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface UpdateUserProfilePatch {
  readonly email?: string;
  readonly displayName?: string;
  readonly avatarUrl?: string | null;
  readonly avatarStoragePath?: string | null;
  readonly locale?: Locale;
  readonly notificationPrefs?: NotificationPrefs;
  readonly updatedAt: string;
  readonly syncMemberSnapshots: boolean;
}

export interface UserProfileRepository {
  findByUid(uid: string): Promise<StoredUserProfile | null>;
  createIfAbsent(profile: StoredUserProfile): Promise<StoredUserProfile>;
  updateWithMemberSnapshotFanout(
    uid: string,
    patch: UpdateUserProfilePatch,
  ): Promise<StoredUserProfile | null>;
}
