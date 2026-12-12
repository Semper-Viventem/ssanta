import { z } from 'zod';
import { MAX_DISPLAY_NAME_LENGTH } from '../domain/constants.js';
import { GroupStatusSchema, MemberRoleSchema } from '../domain/enums.js';
import * as V from './group-validation.js';
import { AvatarUrlSchema } from './profile.js';

const MemberMutationBase = {
  groupId: V.NonEmptyId,
  status: GroupStatusSchema,
  participatingCount: V.NonNegativeInt,
  removedExclusionsCount: V.NonNegativeInt,
};

export const GroupMemberParamsSchema = z
  .object({ groupId: V.FirestoreDocIdSchema, memberUid: V.FirestoreDocIdSchema })
  .strict();
export const GroupMemberSchema = z
  .object({
    uid: V.NonEmptyId,
    displayName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH),
    avatarUrl: AvatarUrlSchema.nullable(),
    role: MemberRoleSchema,
    isParticipating: z.boolean(),
    joinedAt: V.IsoTimestamp,
  })
  .strict();
export const RemoveMemberRequestSchema = z
  .object({ confirmRedrawRequired: z.boolean().optional() })
  .strict();
export const RemoveMemberResponseSchema = z
  .object({ ...MemberMutationBase, removedUid: V.NonEmptyId })
  .strict();
export const UpdateAdminParticipationRequestSchema = z
  .object({ isParticipating: z.boolean(), confirmRedrawRequired: z.boolean().optional() })
  .strict();
export const UpdateAdminParticipationResponseSchema = z
  .object({ ...MemberMutationBase, isParticipating: z.boolean() })
  .strict();

export type GroupMemberParams = z.output<typeof GroupMemberParamsSchema>;
export type GroupMember = z.infer<typeof GroupMemberSchema>;
export type RemoveMemberRequest = z.output<typeof RemoveMemberRequestSchema>;
export type RemoveMemberResponse = z.infer<typeof RemoveMemberResponseSchema>;
export type UpdateAdminParticipationRequest = z.output<
  typeof UpdateAdminParticipationRequestSchema
>;
export type UpdateAdminParticipationResponse = z.infer<
  typeof UpdateAdminParticipationResponseSchema
>;
