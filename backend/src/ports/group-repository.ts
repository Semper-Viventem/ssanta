import type {
  ArchiveGroupResponse,
  GroupDetail,
  GroupMember,
  GroupStatus,
  GroupSummary,
  InvitePreview,
  JoinGroupResponse,
  RemoveMemberResponse,
  RevokeInviteResponse,
  UnarchiveGroupResponse,
  UpdateAdminParticipationResponse,
} from '@ssanta/shared';

export interface MemberSnapshotInput {
  readonly uid: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
}

export class InviteCodeCollisionError extends Error {
  public constructor() {
    super('Invite code collision');
    this.name = 'InviteCodeCollisionError';
  }
}

export interface GeneratedInviteToken {
  readonly tokenHash: string;
  readonly tokenCiphertext: string;
}

export interface InviteCodeCredentialBundle {
  readonly codeHash: string;
  readonly codeCiphertext: string;
}

export interface GeneratedInviteCredentials
  extends GeneratedInviteToken, InviteCodeCredentialBundle {}

export interface CreateGroupRecordInput {
  readonly groupId: string;
  readonly name: string;
  readonly description: string | null;
  readonly budgetAmount: number | null;
  readonly budgetCurrency: string | null;
  readonly exchangeDate: string | null;
  readonly admin: MemberSnapshotInput;
  readonly isParticipating: boolean;
  readonly generateInvite: () => GeneratedInviteCredentials;
  readonly now: Date;
}

export interface UpdateGroupRecordPatch {
  readonly name?: string;
  readonly description?: string | null;
  readonly budgetAmount?: number | null;
  readonly budgetCurrency?: string | null;
  readonly exchangeDate?: string | null;
}

export type FindGroupDetailResult =
  | { readonly kind: 'ok'; readonly detail: GroupDetail }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'forbidden' };

export interface StoredGroupInviteRecord {
  readonly groupId: string;
  readonly inviteEnabled: boolean;
  readonly inviteTokenCiphertext: string | null;
  readonly inviteCodeCiphertext: string | null;
  readonly inviteEmailCount: number;
  readonly inviteEmailCap: number;
}

export interface RotateInviteResult {
  readonly inviteEnabled: boolean;
  readonly rotatedAt: string;
}

export interface UpdateInviteEnabledInput {
  readonly inviteEnabled: boolean;
  readonly confirmRedrawRequired: boolean;
}

export interface UpdateInviteEnabledResult {
  readonly groupId: string;
  readonly status: GroupStatus;
  readonly inviteEnabled: boolean;
  readonly hasActiveToken: boolean;
  readonly generatedFreshToken: boolean;
}

export interface UpdateMemberLabelRepoInput {
  readonly groupId: string;
  readonly actorUid: string;
  readonly targetUid: string;
  readonly adminLabel: string | null;
  readonly now: Date;
}

export interface GroupRepository {
  listUserGroups(uid: string): Promise<readonly GroupSummary[]>;
  findGroupDetail(groupId: string, callerUid: string, now?: Date): Promise<FindGroupDetailResult>;
  createGroup(input: CreateGroupRecordInput): Promise<GroupDetail>;
  updateGroup(
    groupId: string,
    actorUid: string,
    patch: UpdateGroupRecordPatch,
    now: Date,
  ): Promise<GroupDetail>;
  archiveGroup(groupId: string, actorUid: string, now: Date): Promise<ArchiveGroupResponse>;
  unarchiveGroup(groupId: string, actorUid: string, now: Date): Promise<UnarchiveGroupResponse>;
  deleteGroup(groupId: string, actorUid: string): Promise<void>;
  findInvitePreviewByTokenHash(tokenHash: string, callerUid: string): Promise<InvitePreview | null>;
  joinGroupByTokenHash(
    tokenHash: string,
    member: MemberSnapshotInput,
    now: Date,
  ): Promise<JoinGroupResponse>;
  findInvitePreviewByCodeHash(codeHash: string, callerUid: string): Promise<InvitePreview | null>;
  joinGroupByCodeHash(
    codeHash: string,
    member: MemberSnapshotInput,
    now: Date,
  ): Promise<JoinGroupResponse>;
  getGroupInviteRecord(groupId: string, actorUid: string): Promise<StoredGroupInviteRecord>;
  rotateGroupInvite(
    groupId: string,
    actorUid: string,
    generateNextInvite: () => GeneratedInviteCredentials,
    now: Date,
  ): Promise<RotateInviteResult>;
  revokeGroupInvite(groupId: string, actorUid: string, now: Date): Promise<RevokeInviteResponse>;
  updateGroupInviteEnabled(
    groupId: string,
    actorUid: string,
    input: UpdateInviteEnabledInput,
    generateFreshInvite: () => GeneratedInviteCredentials,
    now: Date,
  ): Promise<UpdateInviteEnabledResult>;
  leaveGroup(groupId: string, memberUid: string, now: Date): Promise<void>;
  removeMember(
    groupId: string,
    actorUid: string,
    targetUid: string,
    confirmRedrawRequired: boolean,
    now: Date,
  ): Promise<RemoveMemberResponse>;
  updateAdminParticipation(
    groupId: string,
    actorUid: string,
    isParticipating: boolean,
    confirmRedrawRequired: boolean,
    now: Date,
  ): Promise<UpdateAdminParticipationResponse>;
  updateMemberLabel(input: UpdateMemberLabelRepoInput): Promise<GroupMember>;
}
