import {
  UpdateProfileRequestSchema,
  UserProfileSchema,
  type UpdateProfileRequest,
  type UserProfile,
} from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import type {
  StoredUserProfile,
  UpdateUserProfilePatch,
  UserProfileRepository,
} from '../ports/user-profile-repository.js';
import { notFoundError } from './app-error.js';
import { getOrBootstrapUserProfile } from './get-or-bootstrap-user-profile.js';

export interface UpdateUserProfileParams {
  readonly authUser: VerifiedAuthUser;
  readonly acceptLanguageHeader?: string | null;
  readonly input: unknown;
  readonly userProfileRepository: UserProfileRepository;
  readonly clock: Clock;
}

function buildUpdatePatch(
  existing: Pick<StoredUserProfile, 'email' | 'displayName' | 'avatarUrl' | 'notificationPrefs'>,
  parsed: UpdateProfileRequest,
  authUser: VerifiedAuthUser,
  updatedAt: string,
): UpdateUserProfilePatch {
  const nextDisplayName = parsed.displayName ?? existing.displayName;
  const nextAvatarUrl = parsed.avatarUrl !== undefined ? parsed.avatarUrl : existing.avatarUrl;
  const nextPrefs = parsed.notificationPrefs
    ? {
        wishlistUpdates:
          parsed.notificationPrefs.wishlistUpdates ?? existing.notificationPrefs.wishlistUpdates,
        anonymousQa: parsed.notificationPrefs.anonymousQa ?? existing.notificationPrefs.anonymousQa,
      }
    : undefined;
  return {
    ...(existing.email !== authUser.email ? { email: authUser.email } : {}),
    ...(parsed.displayName !== undefined ? { displayName: nextDisplayName } : {}),
    ...(parsed.avatarUrl !== undefined ? { avatarUrl: nextAvatarUrl } : {}),
    ...(parsed.locale !== undefined ? { locale: parsed.locale } : {}),
    ...(nextPrefs !== undefined ? { notificationPrefs: nextPrefs } : {}),
    updatedAt,
    syncMemberSnapshots:
      nextDisplayName !== existing.displayName || nextAvatarUrl !== existing.avatarUrl,
  };
}

export async function updateUserProfile(params: UpdateUserProfileParams): Promise<UserProfile> {
  const { authUser, acceptLanguageHeader, input, userProfileRepository, clock } = params;
  const parsed = UpdateProfileRequestSchema.parse(input);
  const existing =
    (await userProfileRepository.findByUid(authUser.uid)) ??
    (await getOrBootstrapUserProfile({
      authUser,
      ...(acceptLanguageHeader !== undefined ? { acceptLanguageHeader } : {}),
      userProfileRepository,
      clock,
    }));

  const patch = buildUpdatePatch(existing, parsed, authUser, clock.now().toISOString());
  const updated = await userProfileRepository.updateWithMemberSnapshotFanout(authUser.uid, patch);
  if (updated === null) throw notFoundError();
  const response = UserProfileSchema.safeParse({
    ...updated,
    emailVerified: authUser.emailVerified,
  });
  if (!response.success) throw new Error('Invalid user profile response payload');
  return response.data;
}
