import {
  DEFAULT_NOTIFICATION_PREFS,
  HttpsUrlSchema,
  MAX_DISPLAY_NAME_LENGTH,
  resolveAcceptLanguageLocale,
  type UserProfile,
} from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import type { StoredUserProfile, UserProfileRepository } from '../ports/user-profile-repository.js';
import { notFoundError } from './app-error.js';
import { toUserProfileDto } from './user-profile-dto.js';

const FALLBACK_DISPLAY_NAME = 'Secret Santa';

export interface GetOrBootstrapUserProfileParams {
  readonly authUser: VerifiedAuthUser;
  readonly acceptLanguageHeader?: string | null;
  readonly userProfileRepository: UserProfileRepository;
  readonly clock: Clock;
}

export function deriveInitialDisplayName(authUser: VerifiedAuthUser): string {
  const fromToken = authUser.displayName?.trim().slice(0, MAX_DISPLAY_NAME_LENGTH).trim() ?? '';
  if (fromToken.length > 0) return fromToken;
  const atIndex = authUser.email.indexOf('@');
  const rawLocal = atIndex > 0 ? authUser.email.slice(0, atIndex) : authUser.email;
  const fromEmail = rawLocal.trim().slice(0, MAX_DISPLAY_NAME_LENGTH).trim();
  return fromEmail.length > 0 ? fromEmail : FALLBACK_DISPLAY_NAME;
}

export function sanitizeInitialAvatarUrl(url: string | null): string | null {
  if (url === null) return null;
  const parsed = HttpsUrlSchema.safeParse(url);
  return parsed.success ? parsed.data : null;
}

export async function getOrBootstrapStoredUserProfile(
  params: GetOrBootstrapUserProfileParams,
): Promise<StoredUserProfile> {
  const { authUser, acceptLanguageHeader, userProfileRepository, clock } = params;
  const nowIso = clock.now().toISOString();

  let stored = await userProfileRepository.findByUid(authUser.uid);
  if (stored === null) {
    stored = await userProfileRepository.createIfAbsent({
      uid: authUser.uid,
      email: authUser.email,
      displayName: deriveInitialDisplayName(authUser),
      avatarUrl: sanitizeInitialAvatarUrl(authUser.avatarUrl),
      avatarStoragePath: null,
      locale: resolveAcceptLanguageLocale(acceptLanguageHeader),
      notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFS },
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  if (stored.email !== authUser.email) {
    const synced = await userProfileRepository.updateWithMemberSnapshotFanout(authUser.uid, {
      email: authUser.email,
      updatedAt: nowIso,
      syncMemberSnapshots: false,
    });
    if (synced === null) throw notFoundError();
    stored = synced;
  }

  return stored;
}

export async function getOrBootstrapUserProfile(
  params: GetOrBootstrapUserProfileParams,
): Promise<UserProfile> {
  const stored = await getOrBootstrapStoredUserProfile(params);
  return toUserProfileDto(stored, params.authUser.emailVerified);
}
