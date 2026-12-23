import * as S from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';
import type { ObjectStorage } from '../ports/object-storage.js';
import * as Errors from './app-error.js';
import { assertResponseSchema, type GroupItemParams } from './group-lifecycle-use-cases.js';
import {
  buildMemberWishlistPhotoPrefix,
  deleteStoragePrefixBestEffort,
  type StorageCleanupLogger,
} from './storage-cleanup.js';

type MemberMutationParams = GroupItemParams & { readonly input: unknown; readonly clock: Clock };
type StorageCleanupDeps = {
  readonly objectStorage?: ObjectStorage;
  readonly logger?: StorageCleanupLogger;
};

export async function leaveGroup(
  p: GroupItemParams & StorageCleanupDeps & { readonly clock: Clock },
): Promise<void> {
  await p.groupRepository.leaveGroup(p.groupId, p.authUser.uid, p.clock.now());
  await deleteStoragePrefixBestEffort(
    p.objectStorage,
    buildMemberWishlistPhotoPrefix(p.groupId, p.authUser.uid),
    p.logger,
  );
}

export async function removeGroupMember(
  p: MemberMutationParams & StorageCleanupDeps & { readonly memberUid: string },
): Promise<S.RemoveMemberResponse> {
  const { confirmRedrawRequired = false } = S.RemoveMemberRequestSchema.parse(p.input);
  const res = await p.groupRepository.removeMember(
    p.groupId,
    p.authUser.uid,
    p.memberUid,
    confirmRedrawRequired,
    p.clock.now(),
  );
  await deleteStoragePrefixBestEffort(
    p.objectStorage,
    buildMemberWishlistPhotoPrefix(p.groupId, p.memberUid),
    p.logger,
  );
  return assertResponseSchema(S.RemoveMemberResponseSchema, res, 'remove member');
}

export async function updateAdminParticipation(
  p: MemberMutationParams,
): Promise<S.UpdateAdminParticipationResponse> {
  const { isParticipating, confirmRedrawRequired = false } =
    S.UpdateAdminParticipationRequestSchema.parse(p.input);
  const res = await p.groupRepository.updateAdminParticipation(
    p.groupId,
    p.authUser.uid,
    isParticipating,
    confirmRedrawRequired,
    p.clock.now(),
  );
  return assertResponseSchema(S.UpdateAdminParticipationResponseSchema, res, 'admin participation');
}

export async function updateGroupMemberLabel(
  p: MemberMutationParams & { readonly memberUid: string },
): Promise<S.UpdateMemberLabelResponse> {
  const parsed = S.UpdateMemberLabelRequestSchema.safeParse(p.input);
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === 'adminLabel')) {
      throw Errors.validationError('errors.memberAdminLabelInvalid', {
        fields: [{ path: 'adminLabel', messageKey: 'errors.memberAdminLabelInvalid' }],
      });
    }
    throw parsed.error;
  }
  const member = await p.groupRepository.updateMemberLabel({
    groupId: p.groupId,
    actorUid: p.authUser.uid,
    targetUid: p.memberUid,
    adminLabel: parsed.data.adminLabel,
    now: p.clock.now(),
  });
  return assertResponseSchema(S.UpdateMemberLabelResponseSchema, { member }, 'update member label');
}
