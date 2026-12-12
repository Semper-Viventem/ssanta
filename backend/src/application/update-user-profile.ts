import {
  UpdateProfileRequestSchema,
  type UpdateProfileRequest,
  type UserProfile,
} from '@ssanta/shared';
import type { AvatarStorage } from '../ports/avatar-storage.js';
import type { Clock } from '../ports/clock.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import type {
  StoredUserProfile,
  UpdateUserProfilePatch,
  UserProfileRepository,
} from '../ports/user-profile-repository.js';
import { notFoundError } from './app-error.js';
import {
  deleteAvatarObjectBestEffort,
  type AvatarCleanupLogger,
} from './avatar-storage-cleanup.js';
import { getOrBootstrapStoredUserProfile } from './get-or-bootstrap-user-profile.js';
import { toUserProfileDto } from './user-profile-dto.js';

export interface UpdateUserProfileParams {
  readonly authUser: VerifiedAuthUser;
  readonly acceptLanguageHeader?: string | null;
  readonly input: unknown;
  readonly userProfileRepository: UserProfileRepository;
  readonly avatarStorage?: AvatarStorage;
  readonly clock: Clock;
  readonly logger?: AvatarCleanupLogger;
}

function buildUpdatePatch(
  existing: Pick<
    StoredUserProfile,
    'email' | 'displayName' | 'avatarUrl' | 'avatarStoragePath' | 'notificationPrefs'
  >,
  parsed: UpdateProfileRequest,
  authUser: VerifiedAuthUser,
  updatedAt: string,
): UpdateUserProfilePatch {
  const nextDisplayName = parsed.displayName ?? existing.displayName;
  const nextAvatarUrl = parsed.avatarUrl !== undefined ? parsed.avatarUrl : existing.avatarUrl;
  const clearsStoredAvatar = parsed.avatarUrl !== undefined && existing.avatarStoragePath !== null;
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
    ...(clearsStoredAvatar ? { avatarStoragePath: null } : {}),
    ...(parsed.locale !== undefined ? { locale: parsed.locale } : {}),
    ...(nextPrefs !== undefined ? { notificationPrefs: nextPrefs } : {}),
    updatedAt,
    syncMemberSnapshots:
      nextDisplayName !== existing.displayName || nextAvatarUrl !== existing.avatarUrl,
  };
}

export async function updateUserProfile(params: UpdateUserProfileParams): Promise<UserProfile> {
  const {
    authUser,
    acceptLanguageHeader,
    input,
    userProfileRepository,
    avatarStorage,
    clock,
    logger,
  } = params;
  const parsed = UpdateProfileRequestSchema.parse(input);
  const existing =
    (await userProfileRepository.findByUid(authUser.uid)) ??
    (await getOrBootstrapStoredUserProfile({
      authUser,
      ...(acceptLanguageHeader !== undefined ? { acceptLanguageHeader } : {}),
      userProfileRepository,
      clock,
    }));

  const previousStoragePath = parsed.avatarUrl !== undefined ? existing.avatarStoragePath : null;
  const patch = buildUpdatePatch(existing, parsed, authUser, clock.now().toISOString());
  const updated = await userProfileRepository.updateWithMemberSnapshotFanout(authUser.uid, patch);
  if (updated === null) throw notFoundError();

  await deleteAvatarObjectBestEffort(avatarStorage, previousStoragePath, logger);
  return toUserProfileDto(updated, authUser.emailVerified);
}
