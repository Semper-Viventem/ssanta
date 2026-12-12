import * as S from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';
import type { GroupRepository } from '../ports/group-repository.js';
import {
  InviteCiphertextDecryptionError,
  type InviteTokenCipher,
} from '../ports/invite-token-cipher.js';
import type { RateLimiter } from '../ports/rate-limiter.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import type { UserProfileRepository } from '../ports/user-profile-repository.js';
import { notFoundError, rateLimitedError, validationError } from './app-error.js';
import { getOrBootstrapUserProfile } from './get-or-bootstrap-user-profile.js';
import {
  assertResponseSchema,
  buildInviteUrl,
  createInviteCredentialsMinter,
  type GroupItemParams,
} from './group-lifecycle-use-cases.js';

const PREVIEW_BUCKET = 'invite-preview:';
const JOIN_BUCKET = 'invite-join:';
const CODE_PREVIEW_BUCKET = 'invite-code-preview:';
const CODE_JOIN_BUCKET = 'invite-code-join:';

interface InviteRateLimitedParams {
  readonly authUser: VerifiedAuthUser;
  readonly groupRepository: GroupRepository;
  readonly inviteTokenCipher: InviteTokenCipher;
  readonly rateLimiter: RateLimiter;
}
export interface InviteTokenLookupParams extends InviteRateLimitedParams {
  readonly rawToken: string;
}
export interface InviteCodeLookupParams extends InviteRateLimitedParams {
  readonly input: unknown;
}
interface MemberBootstrapParams {
  readonly authUser: VerifiedAuthUser;
  readonly acceptLanguageHeader?: string | null;
  readonly clock: Clock;
  readonly userProfileRepository: UserProfileRepository;
}
export type JoinGroupByInviteParams = InviteTokenLookupParams & MemberBootstrapParams;
export type JoinGroupByInviteCodeParams = InviteCodeLookupParams & MemberBootstrapParams;
export type GroupInviteParams = GroupItemParams & {
  readonly appBaseUrl: string;
  readonly inviteTokenCipher: InviteTokenCipher;
};
export type GroupInviteMutationParams = GroupInviteParams & { readonly clock: Clock };

const checkLimit = (p: InviteRateLimitedParams, prefix: string, max: number, winMs: number) => {
  const res = p.rateLimiter.consume(`${prefix}${p.authUser.uid}`, max, winMs);
  if (!res.allowed) throw rateLimitedError(res.retryAfterSeconds);
};
const linkOf = (base: string, inviteToken: string | null) => ({
  inviteToken,
  inviteUrl: inviteToken ? buildInviteUrl(base, inviteToken) : null,
});

async function bootstrapMemberSnapshot(p: MemberBootstrapParams) {
  const lang = p.acceptLanguageHeader;
  const { uid, displayName, avatarUrl } = await getOrBootstrapUserProfile({
    authUser: p.authUser,
    ...(lang !== undefined ? { acceptLanguageHeader: lang } : {}),
    userProfileRepository: p.userProfileRepository,
    clock: p.clock,
  });
  return { uid, displayName, avatarUrl };
}

export function parseInviteCodeRequest(input: unknown): string {
  const parsed = S.InviteCodeRequestSchema.safeParse(input);
  if (parsed.success) return parsed.data.code;
  const hasCodeIssue = parsed.error.issues.some((issue) => issue.path[0] === 'code');
  if (hasCodeIssue) {
    throw validationError('errors.invalidInviteCode', {
      fields: [{ path: 'code', messageKey: 'errors.invalidInviteCode' }],
    });
  }
  throw parsed.error;
}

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
  const snap = await bootstrapMemberSnapshot(p);
  const res = await p.groupRepository.joinGroupByTokenHash(hash, snap, p.clock.now());
  return assertResponseSchema(S.JoinGroupResponseSchema, res, 'join group');
}

export async function getInvitePreviewByCode(p: InviteCodeLookupParams): Promise<S.InvitePreview> {
  checkLimit(
    p,
    CODE_PREVIEW_BUCKET,
    S.INVITE_CODE_PREVIEW_RATE_LIMIT_MAX,
    S.INVITE_CODE_PREVIEW_RATE_LIMIT_WINDOW_MS,
  );
  const canonicalCode = parseInviteCodeRequest(p.input);
  const hash = p.inviteTokenCipher.hashToken(canonicalCode);
  const preview = await p.groupRepository.findInvitePreviewByCodeHash(hash, p.authUser.uid);
  if (!preview) throw notFoundError('errors.invalidInvite');
  return assertResponseSchema(S.InvitePreviewSchema, preview, 'invite preview');
}

export async function joinGroupByInviteCode(
  p: JoinGroupByInviteCodeParams,
): Promise<S.JoinGroupResponse> {
  checkLimit(
    p,
    CODE_JOIN_BUCKET,
    S.INVITE_CODE_JOIN_RATE_LIMIT_MAX,
    S.INVITE_CODE_JOIN_RATE_LIMIT_WINDOW_MS,
  );
  const canonicalCode = parseInviteCodeRequest(p.input);
  const hash = p.inviteTokenCipher.hashToken(canonicalCode);
  const snap = await bootstrapMemberSnapshot(p);
  const res = await p.groupRepository.joinGroupByCodeHash(hash, snap, p.clock.now());
  return assertResponseSchema(S.JoinGroupResponseSchema, res, 'join group');
}

interface DecryptedInviteCredentials {
  readonly token: string | null;
  readonly inviteCode: string | null;
}

function tryDecryptInviteCredentials(
  cipher: InviteTokenCipher,
  groupId: string,
  tokenCiphertext: string | null,
  codeCiphertext: string | null,
): DecryptedInviteCredentials {
  if (tokenCiphertext === null) {
    return { token: null, inviteCode: null };
  }
  let token: string;
  try {
    token = cipher.decryptToken(tokenCiphertext, groupId);
  } catch (error) {
    if (error instanceof InviteCiphertextDecryptionError) {
      return { token: null, inviteCode: null };
    }
    throw error;
  }
  if (codeCiphertext === null) {
    return { token, inviteCode: null };
  }
  let rawCode: string;
  try {
    rawCode = cipher.decryptInviteCode(codeCiphertext, groupId);
  } catch (error) {
    if (error instanceof InviteCiphertextDecryptionError) {
      return { token, inviteCode: null };
    }
    throw error;
  }
  return { token, inviteCode: S.formatInviteCode(rawCode) };
}

export async function getGroupInviteCredentials(p: GroupInviteParams) {
  const rec = await p.groupRepository.getGroupInviteRecord(p.groupId, p.authUser.uid);
  const {
    groupId,
    inviteEnabled,
    inviteTokenCiphertext,
    inviteCodeCiphertext,
    inviteEmailCount,
    inviteEmailCap,
  } = rec;
  const { token, inviteCode } = tryDecryptInviteCredentials(
    p.inviteTokenCipher,
    groupId,
    inviteTokenCiphertext,
    inviteCodeCiphertext,
  );
  const dto = {
    inviteEnabled,
    inviteEmailCount,
    inviteEmailCap,
    hasActiveToken: token !== null,
    ...linkOf(p.appBaseUrl, token),
    inviteCode,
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
  const dto = {
    ...linkOf(p.appBaseUrl, minted.rawToken),
    inviteCode: S.formatInviteCode(minted.rawCode),
    ...res,
  };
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
  const fresh = generatedFreshToken && minted !== null;
  const tok = fresh ? minted.rawToken : null;
  const inviteCode = fresh ? S.formatInviteCode(minted.rawCode) : null;
  const dto = { ...rest, ...linkOf(p.appBaseUrl, tok), inviteCode };
  return assertResponseSchema(S.UpdateInviteSettingsResponseSchema, dto, 'invite settings');
}
