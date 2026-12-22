import { z } from 'zod';
import {
  ASCII_CONTROL_CHAR_PATTERN,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_MEMBER_ADMIN_LABEL_LENGTH,
} from '../domain/constants.js';
import { GroupStatusSchema, MemberRoleSchema } from '../domain/enums.js';
import * as V from './group-validation.js';
import { AvatarUrlSchema } from './profile.js';

const LABEL_ERR = 'errors.memberAdminLabelInvalid';

const normalizeAdminLabelInput = (v: unknown): unknown => {
  if (v === null) return null;
  if (typeof v !== 'string') return v;
  if (ASCII_CONTROL_CHAR_PATTERN.test(v)) return v;
  const trimmed = v.trim();
  return trimmed === '' ? null : trimmed;
};

export const MemberAdminLabelSchema = z
  .string({ required_error: LABEL_ERR, invalid_type_error: LABEL_ERR })
  .refine((v) => !ASCII_CONTROL_CHAR_PATTERN.test(v), LABEL_ERR)
  .pipe(z.string().trim().min(1, LABEL_ERR).max(MAX_MEMBER_ADMIN_LABEL_LENGTH, LABEL_ERR));

export const NullableMemberAdminLabelInputSchema = z.preprocess(
  normalizeAdminLabelInput,
  MemberAdminLabelSchema.nullable(),
);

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
    adminLabel: MemberAdminLabelSchema.nullable(),
    avatarUrl: AvatarUrlSchema.nullable(),
    role: MemberRoleSchema,
    isParticipating: z.boolean(),
    hasWishlist: z.boolean().nullable(),
    joinedAt: V.IsoTimestamp,
  })
  .strict();
export const UpdateMemberLabelRequestSchema = z
  .object({ adminLabel: NullableMemberAdminLabelInputSchema })
  .strict();
export const UpdateMemberLabelResponseSchema = z.object({ member: GroupMemberSchema }).strict();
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
export type UpdateMemberLabelRequestInput = { readonly adminLabel: string | null };
export type UpdateMemberLabelRequest = z.output<typeof UpdateMemberLabelRequestSchema>;
export type UpdateMemberLabelResponse = z.output<typeof UpdateMemberLabelResponseSchema>;
export type RemoveMemberRequest = z.output<typeof RemoveMemberRequestSchema>;
export type RemoveMemberResponse = z.infer<typeof RemoveMemberResponseSchema>;
export type UpdateAdminParticipationRequest = z.output<
  typeof UpdateAdminParticipationRequestSchema
>;
export type UpdateAdminParticipationResponse = z.infer<
  typeof UpdateAdminParticipationResponseSchema
>;
