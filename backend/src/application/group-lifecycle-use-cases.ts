import { randomUUID } from 'node:crypto';
import * as Shared from '@ssanta/shared';
import type { z } from 'zod';
import type { Clock } from '../ports/clock.js';
import type {
  GeneratedInviteCredentials,
  GroupRepository,
  UpdateGroupRecordPatch,
} from '../ports/group-repository.js';
import type { InviteTokenCipher } from '../ports/invite-token-cipher.js';
import type { ObjectStorage } from '../ports/object-storage.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import type { UserProfileRepository } from '../ports/user-profile-repository.js';
import { forbiddenError, notFoundError } from './app-error.js';
import { getOrBootstrapUserProfile } from './get-or-bootstrap-user-profile.js';
import {
  buildGroupWishlistPhotoPrefix,
  deleteStoragePrefixBestEffort,
  type StorageCleanupLogger,
} from './storage-cleanup.js';

const INVITE_WEB_PATH_PREFIX = '/invite/';

export const buildInviteUrl = (appBaseUrl: string, rawToken: string): string =>
  `${appBaseUrl}${INVITE_WEB_PATH_PREFIX}${rawToken}`;

export interface MintedInviteCredentials {
  readonly rawToken: string;
  readonly rawCode: string;
  readonly generated: GeneratedInviteCredentials;
}

export function createInviteCredentialsMinter(cipher: InviteTokenCipher, groupId: string) {
  let latest: MintedInviteCredentials | null = null;
  return {
    generate: (): GeneratedInviteCredentials => {
      const rawToken = cipher.generateToken();
      const rawCode = cipher.generateInviteCode();
      const generated: GeneratedInviteCredentials = {
        tokenHash: cipher.hashToken(rawToken),
        tokenCiphertext: cipher.encryptToken(rawToken, groupId),
        codeHash: cipher.hashToken(rawCode),
        codeCiphertext: cipher.encryptInviteCode(rawCode, groupId),
      };
      latest = { rawToken, rawCode, generated };
      return generated;
    },
    getLatest: (): MintedInviteCredentials | null => latest,
  };
}

export function assertResponseSchema<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(`Invalid ${label} response payload`);
  return parsed.data;
}

export interface GroupReadParams {
  readonly authUser: VerifiedAuthUser;
  readonly groupRepository: GroupRepository;
}
export interface GroupItemParams extends GroupReadParams {
  readonly groupId: string;
}
export interface CreateGroupParams extends GroupReadParams {
  readonly acceptLanguageHeader?: string | null;
  readonly input: unknown;
  readonly appBaseUrl: string;
  readonly clock: Clock;
  readonly userProfileRepository: UserProfileRepository;
  readonly inviteTokenCipher: InviteTokenCipher;
}

export async function listUserGroups(p: GroupReadParams): Promise<Shared.ListGroupsResponse> {
  const groups = await p.groupRepository.listUserGroups(p.authUser.uid);
  return assertResponseSchema(Shared.ListGroupsResponseSchema, { groups }, 'group list');
}

export async function createGroup(p: CreateGroupParams): Promise<Shared.CreateGroupResponse> {
  const i = Shared.CreateGroupRequestSchema.parse(p.input);
  const profile = await getOrBootstrapUserProfile({
    authUser: p.authUser,
    ...(p.acceptLanguageHeader !== undefined
      ? { acceptLanguageHeader: p.acceptLanguageHeader }
      : {}),
    userProfileRepository: p.userProfileRepository,
    clock: p.clock,
  });
  const groupId = randomUUID();
  const minter = createInviteCredentialsMinter(p.inviteTokenCipher, groupId);
  const group = await p.groupRepository.createGroup({
    groupId,
    name: i.name,
    description: i.description ?? null,
    budgetAmount: i.budgetAmount ?? null,
    budgetCurrency: i.budgetCurrency ?? null,
    exchangeDate: i.exchangeDate ?? null,
    admin: { uid: profile.uid, displayName: profile.displayName, avatarUrl: profile.avatarUrl },
    isParticipating: i.isParticipating,
    generateInvite: minter.generate,
    now: p.clock.now(),
  });
  const minted = minter.getLatest();
  if (minted === null) throw new Error('Expected minted invite credentials');
  const inviteToken = minted.rawToken;
  const payload = {
    group,
    inviteToken,
    inviteUrl: buildInviteUrl(p.appBaseUrl, inviteToken),
    inviteCode: Shared.formatInviteCode(minted.rawCode),
  };
  return assertResponseSchema(Shared.CreateGroupResponseSchema, payload, 'create group');
}

export async function getGroupDetail(
  p: GroupItemParams & { readonly clock: Clock },
): Promise<Shared.GroupDetail> {
  const result = await p.groupRepository.findGroupDetail(p.groupId, p.authUser.uid, p.clock.now());
  if (result.kind === 'not-found') throw notFoundError();
  if (result.kind === 'forbidden') throw forbiddenError();
  return assertResponseSchema(Shared.GroupDetailSchema, result.detail, 'group detail');
}

export async function updateGroup(
  p: GroupItemParams & { readonly input: unknown; readonly clock: Clock },
): Promise<Shared.GroupDetail> {
  const d = Shared.UpdateGroupRequestSchema.parse(p.input);
  const patch: UpdateGroupRecordPatch = {
    ...(d.name !== undefined ? { name: d.name } : {}),
    ...(d.description !== undefined ? { description: d.description } : {}),
    ...(d.budgetAmount !== undefined ? { budgetAmount: d.budgetAmount } : {}),
    ...(d.budgetCurrency !== undefined ? { budgetCurrency: d.budgetCurrency } : {}),
    ...(d.exchangeDate !== undefined ? { exchangeDate: d.exchangeDate } : {}),
  };
  const detail = await p.groupRepository.updateGroup(
    p.groupId,
    p.authUser.uid,
    patch,
    p.clock.now(),
  );
  return assertResponseSchema(Shared.GroupDetailSchema, detail, 'group detail');
}

export async function archiveGroup(
  p: GroupItemParams & { readonly clock: Clock },
): Promise<Shared.ArchiveGroupResponse> {
  const res = await p.groupRepository.archiveGroup(p.groupId, p.authUser.uid, p.clock.now());
  return assertResponseSchema(Shared.ArchiveGroupResponseSchema, res, 'archive group');
}

export async function unarchiveGroup(
  p: GroupItemParams & { readonly clock: Clock },
): Promise<Shared.UnarchiveGroupResponse> {
  const res = await p.groupRepository.unarchiveGroup(p.groupId, p.authUser.uid, p.clock.now());
  return assertResponseSchema(Shared.UnarchiveGroupResponseSchema, res, 'unarchive group');
}

export async function deleteGroup(
  p: GroupItemParams & {
    readonly input: unknown;
    readonly objectStorage?: ObjectStorage;
    readonly logger?: StorageCleanupLogger;
  },
): Promise<void> {
  Shared.DeleteGroupRequestSchema.parse(p.input);
  await p.groupRepository.deleteGroup(p.groupId, p.authUser.uid);
  await deleteStoragePrefixBestEffort(
    p.objectStorage,
    buildGroupWishlistPhotoPrefix(p.groupId),
    p.logger,
  );
}
