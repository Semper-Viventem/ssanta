import { z } from 'zod';
import * as C from '../domain/constants.js';
import { GroupStatusSchema } from '../domain/enums.js';
import { GroupAdminMetaSchema } from './group.js';
import * as V from './group-validation.js';
import { InviteCodeSchema } from './invite-code.js';

const InviteTokenParamValue = z
  .string()
  .refine((v) => !C.ASCII_CONTROL_CHAR_PATTERN.test(v), 'errors.validationFailed')
  .pipe(
    z
      .string()
      .trim()
      .min(1, 'errors.validationFailed')
      .max(C.MAX_INVITE_TOKEN_PARAM_LENGTH, 'errors.validationFailed')
      .refine((v) => !C.WHITESPACE_CHAR_PATTERN.test(v), 'errors.validationFailed'),
  );

export const InviteTokenParamsSchema = z.object({ token: InviteTokenParamValue }).strict();
export const InviteCredentialsSchema = GroupAdminMetaSchema.extend({
  inviteToken: V.NonEmptyId.nullable(),
  inviteUrl: z.string().url().nullable(),
  inviteCode: InviteCodeSchema.nullable(),
}).strict();
export const InvitePreviewSchema = z
  .object({
    groupId: V.NonEmptyId,
    name: V.GroupNameSchema,
    organizerDisplayName: z.string().trim().min(1).max(C.MAX_DISPLAY_NAME_LENGTH),
    ...V.GROUP_NULLABLE_SCHEDULE_FIELDS,
    description: z.string().nullable(),
    status: GroupStatusSchema,
    inviteEnabled: z.boolean(),
    alreadyMember: z.boolean(),
    canJoin: z.boolean(),
  })
  .strict();
export const JoinGroupResponseSchema = z
  .object({ groupId: V.NonEmptyId, joined: z.boolean(), alreadyMember: z.boolean() })
  .strict();
export const RotateInviteResponseSchema = z
  .object({
    inviteToken: V.NonEmptyId,
    inviteUrl: z.string().url(),
    inviteCode: InviteCodeSchema,
    inviteEnabled: z.boolean(),
    rotatedAt: V.IsoTimestamp,
  })
  .strict();
export const RevokeInviteResponseSchema = z
  .object({
    groupId: V.NonEmptyId,
    inviteEnabled: z.literal(false),
    hasActiveToken: z.literal(false),
  })
  .strict();
export const UpdateInviteSettingsRequestSchema = z
  .object({ inviteEnabled: z.boolean(), confirmRedrawRequired: z.boolean().optional() })
  .strict();
export const UpdateInviteSettingsResponseSchema = z
  .object({
    groupId: V.NonEmptyId,
    status: GroupStatusSchema,
    inviteEnabled: z.boolean(),
    hasActiveToken: z.boolean(),
    inviteToken: V.NonEmptyId.nullable(),
    inviteUrl: z.string().url().nullable(),
    inviteCode: InviteCodeSchema.nullable(),
  })
  .strict();

export type InviteTokenParams = z.output<typeof InviteTokenParamsSchema>;
export type InviteCredentials = z.infer<typeof InviteCredentialsSchema>;
export type InvitePreview = z.infer<typeof InvitePreviewSchema>;
export type JoinGroupResponse = z.infer<typeof JoinGroupResponseSchema>;
export type RotateInviteResponse = z.infer<typeof RotateInviteResponseSchema>;
export type RevokeInviteResponse = z.infer<typeof RevokeInviteResponseSchema>;
export type UpdateInviteSettingsRequest = z.output<typeof UpdateInviteSettingsRequestSchema>;
export type UpdateInviteSettingsResponse = z.infer<typeof UpdateInviteSettingsResponseSchema>;
