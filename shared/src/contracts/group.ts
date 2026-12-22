import { z } from 'zod';
import { MAX_GROUP_MEMBERS } from '../domain/constants.js';
import {
  GroupStatusSchema,
  MemberRoleSchema,
  PreArchiveGroupStatusSchema,
} from '../domain/enums.js';
import * as V from './group-validation.js';
import { InviteCodeSchema } from './invite-code.js';
import { GroupMemberSchema } from './member.js';

const GROUP_OPTIONAL_MUTABLE_FIELDS = {
  description: V.NullableGroupDescriptionSchema.optional(),
  budgetAmount: V.BudgetAmountSchema.nullable().optional(),
  budgetCurrency: V.BudgetCurrencySchema.nullable().optional(),
  exchangeDate: V.IsoCalendarDateSchema.nullable().optional(),
};
const ARCHIVE_BASE = { id: V.NonEmptyId, updatedAt: V.IsoTimestamp };

export const GroupIdParamsSchema = z.object({ groupId: V.FirestoreDocIdSchema }).strict();
export const ActiveDrawRoundSchema = z
  .object({ drawId: V.NonEmptyId, roundNumber: V.PositiveInt, drawnAt: V.IsoTimestamp })
  .strict();
export const GroupSummarySchema = z
  .object({
    id: V.NonEmptyId,
    name: V.GroupNameSchema,
    status: GroupStatusSchema,
    role: MemberRoleSchema,
    isParticipating: z.boolean(),
    memberCount: V.PositiveInt.max(MAX_GROUP_MEMBERS),
    ...V.GROUP_NULLABLE_SCHEDULE_FIELDS,
    hasActiveAssignment: z.boolean(),
  })
  .strict();
export const ListGroupsResponseSchema = z.object({ groups: z.array(GroupSummarySchema) }).strict();
export const GroupCurrentUserSchema = z
  .object({ uid: V.NonEmptyId, role: MemberRoleSchema, isParticipating: z.boolean() })
  .strict();
export const GroupAdminMetaSchema = z
  .object({
    inviteEnabled: z.boolean(),
    hasActiveToken: z.boolean(),
    inviteEmailCount: V.NonNegativeInt,
    inviteEmailCap: V.PositiveInt,
  })
  .strict();
export const GroupWishlistReminderMetaSchema = z
  .object({
    lastSentAt: V.IsoTimestamp.nullable(),
    nextAvailableAt: V.IsoTimestamp.nullable(),
  })
  .strict();
export const GroupDetailSchema = z
  .object({
    id: V.NonEmptyId,
    name: V.GroupNameSchema,
    description: z.string().nullable(),
    status: GroupStatusSchema,
    preArchiveStatus: PreArchiveGroupStatusSchema.nullable(),
    ...V.GROUP_NULLABLE_SCHEDULE_FIELDS,
    createdAt: V.IsoTimestamp,
    updatedAt: V.IsoTimestamp,
    currentUser: GroupCurrentUserSchema,
    members: z.array(GroupMemberSchema),
    participatingCount: V.NonNegativeInt,
    activeDrawRound: ActiveDrawRoundSchema.nullable(),
    invite: GroupAdminMetaSchema.nullable(),
    wishlistReminder: GroupWishlistReminderMetaSchema.nullable(),
  })
  .strict();
export const CreateGroupRequestSchema = z
  .object({
    name: V.GroupNameSchema,
    ...GROUP_OPTIONAL_MUTABLE_FIELDS,
    isParticipating: z.boolean().default(true),
  })
  .strict()
  .refine((i) => V.validateBudgetPair(i.budgetAmount ?? null, i.budgetCurrency ?? null), {
    message: 'errors.budgetPairInvalid',
    path: ['budgetAmount'],
  });
export const CreateGroupResponseSchema = z
  .object({
    group: GroupDetailSchema,
    inviteToken: V.NonEmptyId,
    inviteUrl: z.string().url(),
    inviteCode: InviteCodeSchema,
  })
  .strict();
export const UpdateGroupRequestSchema = z
  .object({ name: V.GroupNameSchema.optional(), ...GROUP_OPTIONAL_MUTABLE_FIELDS })
  .strict()
  .superRefine((i, ctx) => {
    if (Object.values(i).every((v) => v === undefined)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'errors.validationFailed' });
    }
    if (
      i.budgetAmount !== undefined &&
      i.budgetCurrency !== undefined &&
      !V.validateBudgetPair(i.budgetAmount, i.budgetCurrency)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'errors.budgetPairInvalid',
        path: ['budgetAmount'],
      });
    }
  });
export const ArchiveGroupResponseSchema = z
  .object({
    ...ARCHIVE_BASE,
    status: z.literal('ARCHIVED'),
    preArchiveStatus: PreArchiveGroupStatusSchema,
  })
  .strict();
export const UnarchiveGroupResponseSchema = z
  .object({ ...ARCHIVE_BASE, status: PreArchiveGroupStatusSchema, preArchiveStatus: z.null() })
  .strict();
export const DeleteGroupRequestSchema = z
  .object({
    confirmDelete: z.literal(true, {
      errorMap: () => ({ message: 'errors.confirmDeleteRequired' }),
    }),
  })
  .strict();

export type GroupIdParams = z.output<typeof GroupIdParamsSchema>;
export type ActiveDrawRound = z.infer<typeof ActiveDrawRoundSchema>;
export type GroupSummary = z.infer<typeof GroupSummarySchema>;
export type ListGroupsResponse = z.infer<typeof ListGroupsResponseSchema>;
export type GroupCurrentUser = z.infer<typeof GroupCurrentUserSchema>;
export type GroupAdminMeta = z.infer<typeof GroupAdminMetaSchema>;
export type GroupWishlistReminderMeta = z.infer<typeof GroupWishlistReminderMetaSchema>;
export type GroupDetail = z.infer<typeof GroupDetailSchema>;
export type CreateGroupRequestInput = z.input<typeof CreateGroupRequestSchema>;
export type CreateGroupRequest = z.output<typeof CreateGroupRequestSchema>;
export type CreateGroupResponse = z.infer<typeof CreateGroupResponseSchema>;
export type UpdateGroupRequest = z.output<typeof UpdateGroupRequestSchema>;
export type ArchiveGroupResponse = z.infer<typeof ArchiveGroupResponseSchema>;
export type UnarchiveGroupResponse = z.infer<typeof UnarchiveGroupResponseSchema>;
export type DeleteGroupRequest = z.infer<typeof DeleteGroupRequestSchema>;
