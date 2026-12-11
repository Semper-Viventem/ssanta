import * as S from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';
import { assertResponseSchema, type GroupItemParams } from './group-lifecycle-use-cases.js';

type MemberMutationParams = GroupItemParams & { readonly input: unknown; readonly clock: Clock };

export async function leaveGroup(p: GroupItemParams & { readonly clock: Clock }): Promise<void> {
  await p.groupRepository.leaveGroup(p.groupId, p.authUser.uid, p.clock.now());
}

export async function removeGroupMember(
  p: MemberMutationParams & { readonly memberUid: string },
): Promise<S.RemoveMemberResponse> {
  const { confirmRedrawRequired = false } = S.RemoveMemberRequestSchema.parse(p.input);
  const res = await p.groupRepository.removeMember(
    p.groupId,
    p.authUser.uid,
    p.memberUid,
    confirmRedrawRequired,
    p.clock.now(),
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
