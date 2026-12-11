import * as S from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';
import type { GroupRepository } from '../ports/group-repository.js';
import type { InviteTokenCipher } from '../ports/invite-token-cipher.js';
import type { RateLimiter } from '../ports/rate-limiter.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import type { UserProfileRepository } from '../ports/user-profile-repository.js';
import { notFoundError, rateLimitedError } from './app-error.js';
import { getOrBootstrapUserProfile } from './get-or-bootstrap-user-profile.js';
import {
  assertResponseSchema,
  buildInviteUrl,
  createInviteCredentialsMinter,
  type GroupItemParams,
} from './group-lifecycle-use-cases.js';

const PREVIEW_BUCKET = 'invite-preview:';
const JOIN_BUCKET = 'invite-join:';

export interface InviteTokenLookupParams {
  readonly authUser: VerifiedAuthUser;
  readonly rawToken: string;
  readonly groupRepository: GroupRepository;
  readonly inviteTokenCipher: InviteTokenCipher;
  readonly rateLimiter: RateLimiter;
}
export type JoinGroupByInviteParams = InviteTokenLookupParams & {
  readonly acceptLanguageHeader?: string | null;
  readonly clock: Clock;
  readonly userProfileRepository: UserProfileRepository;
};
export type GroupInviteParams = GroupItemParams & {
  readonly appBaseUrl: string;
  readonly inviteTokenCipher: InviteTokenCipher;
};
export type GroupInviteMutationParams = GroupInviteParams & { readonly clock: Clock };

const checkLimit = (p: InviteTokenLookupParams, prefix: string, max: number, winMs: number) => {
  const res = p.rateLimiter.consume(`${prefix}${p.authUser.uid}`, max, winMs);
  if (!res.allowed) throw rateLimitedError(res.retryAfterSeconds);
};
const linkOf = (base: string, inviteToken: string | null) => ({
  inviteToken,
  inviteUrl: inviteToken ? buildInviteUrl(base, inviteToken) : null,
});

export async function getInvitePreview(p: InviteTokenLookupParams): Promise<S.InvitePreview> {
  checkLimit(
    p,
    PREVIEW_BUCKET,
    S.INVITE_PREVIEW_RATE_LIMIT_MAX,
    S.INVITE_PREVIEW_RATE_LIMIT_WINDOW_MS,
  );
  const hash = p.inviteTokenCipher.hashToken(p.rawToken);
  const preview = await p.groupRepository.findInvitePreviewByTokenHash(hash, p.authUser.uid);
  if (!preview) throw notFoundError();
  return assertResponseSchema(S.InvitePreviewSchema, preview, 'invite preview');
}

export async function joinGroupByInvite(p: JoinGroupByInviteParams): Promise<S.JoinGroupResponse> {
  checkLimit(p, JOIN_BUCKET, S.INVITE_JOIN_RATE_LIMIT_MAX, S.INVITE_JOIN_RATE_LIMIT_WINDOW_MS);
  const hash = p.inviteTokenCipher.hashToken(p.rawToken);
  const lang = p.acceptLanguageHeader;
  const { uid, displayName, avatarUrl } = await getOrBootstrapUserProfile({
    authUser: p.authUser,
    ...(lang !== undefined ? { acceptLanguageHeader: lang } : {}),
    userProfileRepository: p.userProfileRepository,
    clock: p.clock,
  });
  const snap = { uid, displayName, avatarUrl };
  const res = await p.groupRepository.joinGroupByTokenHash(hash, snap, p.clock.now());
  return assertResponseSchema(S.JoinGroupResponseSchema, res, 'join group');
}

export async function getGroupInviteCredentials(p: GroupInviteParams) {
  const rec = await p.groupRepository.getGroupInviteRecord(p.groupId, p.authUser.uid);
  const {
    groupId,
    inviteEnabled,
    inviteTokenCiphertext: ct,
    inviteEmailCount,
    inviteEmailCap,
  } = rec;
  const tok = ct ? p.inviteTokenCipher.decryptToken(ct, groupId) : null;
  const dto = {
    inviteEnabled,
    inviteEmailCount,
    inviteEmailCap,
    hasActiveToken: tok !== null,
    ...linkOf(p.appBaseUrl, tok),
  };
  return assertResponseSchema(S.InviteCredentialsSchema, dto, 'invite credentials');
}

export async function rotateGroupInvite(p: GroupInviteMutationParams) {
  const minter = createInviteCredentialsMinter(p.inviteTokenCipher, p.groupId);
  const now = p.clock.now();
  const res = await p.groupRepository.rotateGroupInvite(
    p.groupId,
    p.authUser.uid,
    minter.generate,
    now,
  );
  const minted = minter.getLatest();
  if (minted === null) throw new Error('Expected minted invite credentials');
  const dto = { ...linkOf(p.appBaseUrl, minted.rawToken), ...res };
  return assertResponseSchema(S.RotateInviteResponseSchema, dto, 'rotate invite');
}

export async function revokeGroupInvite(p: GroupItemParams & { readonly clock: Clock }) {
  const res = await p.groupRepository.revokeGroupInvite(p.groupId, p.authUser.uid, p.clock.now());
  return assertResponseSchema(S.RevokeInviteResponseSchema, res, 'revoke invite');
}

export async function updateGroupInviteSettings(
  p: GroupInviteMutationParams & { readonly input: unknown },
) {
  const { inviteEnabled, confirmRedrawRequired = false } =
    S.UpdateInviteSettingsRequestSchema.parse(p.input);
  const minter = createInviteCredentialsMinter(p.inviteTokenCipher, p.groupId);
  const opt = { inviteEnabled, confirmRedrawRequired };
  const r = await p.groupRepository.updateGroupInviteEnabled(
    p.groupId,
    p.authUser.uid,
    opt,
    minter.generate,
    p.clock.now(),
  );
  const minted = minter.getLatest();
  if (r.generatedFreshToken && minted === null) throw new Error('Expected fresh token');
  const { generatedFreshToken, ...rest } = r;
  const tok = generatedFreshToken && minted !== null ? minted.rawToken : null;
  const dto = { ...rest, ...linkOf(p.appBaseUrl, tok) };
  return assertResponseSchema(S.UpdateInviteSettingsResponseSchema, dto, 'invite settings');
}
