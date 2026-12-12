import {
  AVATARS_ENDPOINT_PATH,
  AvatarIdParamSchema,
  AvatarMutationResponseSchema,
  type AvatarMutationResponse,
} from '@ssanta/shared';
import type { AvatarImageProcessor } from '../ports/avatar-image-processor.js';
import type { AvatarStorage } from '../ports/avatar-storage.js';
import type { Clock } from '../ports/clock.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import type { StoredUserProfile, UserProfileRepository } from '../ports/user-profile-repository.js';
import {
  avatarInvalidImageError,
  avatarStorageNotConfiguredError,
  notFoundError,
} from './app-error.js';
import {
  deleteAvatarObjectBestEffort,
  type AvatarCleanupLogger,
} from './avatar-storage-cleanup.js';
import { getOrBootstrapStoredUserProfile } from './get-or-bootstrap-user-profile.js';
import { toUserProfileDto } from './user-profile-dto.js';

const AVATAR_STORAGE_PREFIX = 'avatars/';
const AVATAR_STORAGE_EXTENSION = '.webp';
const AVATAR_OUTPUT_CONTENT_TYPE = 'image/webp';

export interface UploadUserAvatarParams {
  readonly authUser: VerifiedAuthUser;
  readonly acceptLanguageHeader?: string | null;
  readonly rawImage: Buffer;
  readonly userProfileRepository: UserProfileRepository;
  readonly avatarImageProcessor: AvatarImageProcessor;
  readonly avatarStorage?: AvatarStorage;
  readonly clock: Clock;
  readonly generateAvatarId: () => string;
  readonly logger?: AvatarCleanupLogger;
}

export interface DeleteUserAvatarParams {
  readonly authUser: VerifiedAuthUser;
  readonly acceptLanguageHeader?: string | null;
  readonly userProfileRepository: UserProfileRepository;
  readonly avatarStorage?: AvatarStorage;
  readonly clock: Clock;
  readonly logger?: AvatarCleanupLogger;
}

export interface GetUploadedAvatarParams {
  readonly avatarId: string;
  readonly avatarStorage?: AvatarStorage;
}

function buildAvatarStoragePath(avatarId: string): string {
  return `${AVATAR_STORAGE_PREFIX}${avatarId}${AVATAR_STORAGE_EXTENSION}`;
}

function buildUploadedAvatarUrl(avatarId: string): string {
  return `${AVATARS_ENDPOINT_PATH}/${avatarId}`;
}

function toAvatarMutationResponse(
  stored: StoredUserProfile,
  emailVerified: boolean,
): AvatarMutationResponse {
  const profile = toUserProfileDto(stored, emailVerified);
  const parsed = AvatarMutationResponseSchema.safeParse({ profile });
  if (!parsed.success) throw new Error('Invalid avatar mutation response payload');
  return parsed.data;
}

async function resolveExistingStoredProfile(params: {
  readonly authUser: VerifiedAuthUser;
  readonly acceptLanguageHeader?: string | null;
  readonly userProfileRepository: UserProfileRepository;
  readonly clock: Clock;
}): Promise<StoredUserProfile> {
  const existing = await params.userProfileRepository.findByUid(params.authUser.uid);
  if (existing !== null) return existing;
  return getOrBootstrapStoredUserProfile(params);
}

export async function uploadUserAvatar(
  params: UploadUserAvatarParams,
): Promise<AvatarMutationResponse> {
  const {
    authUser,
    acceptLanguageHeader,
    rawImage,
    userProfileRepository,
    avatarImageProcessor,
    avatarStorage,
    clock,
    generateAvatarId,
    logger,
  } = params;
  if (avatarStorage === undefined) throw avatarStorageNotConfiguredError();
  if (rawImage.length === 0) throw avatarInvalidImageError();

  const webpBytes = await avatarImageProcessor.normalizeAvatar(rawImage);
  const existing = await resolveExistingStoredProfile({
    authUser,
    ...(acceptLanguageHeader !== undefined ? { acceptLanguageHeader } : {}),
    userProfileRepository,
    clock,
  });

  const avatarId = generateAvatarId();
  const newStoragePath = buildAvatarStoragePath(avatarId);
  const newAvatarUrl = buildUploadedAvatarUrl(avatarId);
  await avatarStorage.putObject(newStoragePath, webpBytes, AVATAR_OUTPUT_CONTENT_TYPE);

  let updated: StoredUserProfile | null;
  try {
    updated = await userProfileRepository.updateWithMemberSnapshotFanout(authUser.uid, {
      ...(existing.email !== authUser.email ? { email: authUser.email } : {}),
      avatarUrl: newAvatarUrl,
      avatarStoragePath: newStoragePath,
      updatedAt: clock.now().toISOString(),
      syncMemberSnapshots: true,
    });
    if (updated === null) throw notFoundError();
  } catch (error: unknown) {
    await deleteAvatarObjectBestEffort(avatarStorage, newStoragePath, logger);
    throw error;
  }

  if (existing.avatarStoragePath !== null && existing.avatarStoragePath !== newStoragePath) {
    await deleteAvatarObjectBestEffort(avatarStorage, existing.avatarStoragePath, logger);
  }
  return toAvatarMutationResponse(updated, authUser.emailVerified);
}

export async function deleteUserAvatar(
  params: DeleteUserAvatarParams,
): Promise<AvatarMutationResponse> {
  const { authUser, acceptLanguageHeader, userProfileRepository, avatarStorage, clock, logger } =
    params;
  const existing = await resolveExistingStoredProfile({
    authUser,
    ...(acceptLanguageHeader !== undefined ? { acceptLanguageHeader } : {}),
    userProfileRepository,
    clock,
  });

  const needsUpdate =
    existing.avatarUrl !== null ||
    existing.avatarStoragePath !== null ||
    existing.email !== authUser.email;
  let finalStored = existing;
  if (needsUpdate) {
    const updated = await userProfileRepository.updateWithMemberSnapshotFanout(authUser.uid, {
      ...(existing.email !== authUser.email ? { email: authUser.email } : {}),
      avatarUrl: null,
      avatarStoragePath: null,
      updatedAt: clock.now().toISOString(),
      syncMemberSnapshots: existing.avatarUrl !== null,
    });
    if (updated === null) throw notFoundError();
    finalStored = updated;
  }

  await deleteAvatarObjectBestEffort(avatarStorage, existing.avatarStoragePath, logger);
  return toAvatarMutationResponse(finalStored, authUser.emailVerified);
}

export async function getUploadedAvatar(params: GetUploadedAvatarParams): Promise<Buffer> {
  const parsedId = AvatarIdParamSchema.safeParse(params.avatarId);
  if (!parsedId.success) throw notFoundError();
  if (params.avatarStorage === undefined) throw notFoundError();
  const bytes = await params.avatarStorage.getObject(buildAvatarStoragePath(parsedId.data));
  if (bytes === null) throw notFoundError();
  return bytes;
}
