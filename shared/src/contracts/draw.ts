import { z } from 'zod';
import { MAX_DISPLAY_NAME_LENGTH } from '../domain/constants.js';
import * as E from '../domain/enums.js';
import * as V from './group-validation.js';
import { MemberAdminLabelSchema } from './member.js';
import { AvatarUrlSchema } from './profile.js';

const Id = V.NonEmptyId;
const DocId = V.FirestoreDocIdSchema;
const Name = z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH);
const Round = { drawId: Id, roundNumber: V.PositiveInt };
const strict = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();
const confirmTrue = (message: string) => z.literal(true, { errorMap: () => ({ message }) });

export const GroupExclusionParamsSchema = strict({ groupId: DocId, exclusionId: DocId });
export const DrawFeasibilityDiagnosticSchema = strict({
  kind: E.FeasibilityDiagnosticKindSchema,
  affectedMemberUids: z.array(Id),
});
export const FeasibilitySummarySchema = strict({
  feasible: z.boolean(),
  participatingCount: V.NonNegativeInt,
  minRequired: V.PositiveInt,
  reasonCode: E.FeasibilityReasonCodeSchema.nullable(),
  diagnostic: DrawFeasibilityDiagnosticSchema.nullable().optional(),
});
export const ExclusionRuleSchema = strict({
  id: Id,
  sourceUid: Id,
  targetUid: Id,
  direction: E.ExclusionDirectionSchema,
  createdAt: V.IsoTimestamp,
});
export const ListExclusionsResponseSchema = strict({
  exclusions: z.array(ExclusionRuleSchema),
  feasibility: FeasibilitySummarySchema,
});
export const CreateExclusionRequestSchema = strict({
  sourceUid: DocId,
  targetUid: DocId,
  direction: E.ExclusionDirectionSchema.default('BIDIRECTIONAL'),
}).refine((v) => v.sourceUid !== v.targetUid, {
  message: 'errors.selfExclusionNotAllowed',
  path: ['targetUid'],
});
export const CreateExclusionResponseSchema = strict({
  exclusion: ExclusionRuleSchema,
  feasibility: FeasibilitySummarySchema,
});
export const DeleteExclusionResponseSchema = strict({
  deletedId: Id,
  feasibility: FeasibilitySummarySchema,
});
export const ExecuteRedrawRequestSchema = strict({
  confirmRedraw: confirmTrue('errors.confirmRedrawRequired'),
});
export const DrawRoundSummarySchema = strict({
  ...Round,
  status: z.literal('DRAWN'),
  participatingCount: V.PositiveInt,
  inviteEnabled: z.literal(false),
  drawnAt: V.IsoTimestamp,
});
export const GifteeSummarySchema = strict({
  uid: Id,
  displayName: Name,
  adminLabel: MemberAdminLabelSchema.nullable(),
  avatarUrl: AvatarUrlSchema.nullable(),
});
export const GifteeWishlistSummarySchema = strict({
  itemCount: V.NonNegativeInt,
  visibility: E.WishlistVisibilitySchema,
  updatedAt: V.IsoTimestamp,
});
export const MyAssignmentResponseSchema = strict({
  ...Round,
  giftee: GifteeSummarySchema,
  gifteeWishlistSummary: GifteeWishlistSummarySchema.nullable(),
  qaThreadId: Id,
});
export const DiscloseMatchGraphRequestSchema = strict({
  confirmSpoilSurprise: confirmTrue('errors.spoilerConfirmationRequired'),
});
export const MatchGraphMemberSchema = strict({
  uid: Id,
  displayName: Name,
  adminLabel: MemberAdminLabelSchema.nullable(),
});
export const MatchGraphPairSchema = strict({
  giver: MatchGraphMemberSchema,
  receiver: MatchGraphMemberSchema,
});
export const DiscloseMatchGraphResponseSchema = strict({
  ...Round,
  pairs: z.array(MatchGraphPairSchema),
});

export type GroupExclusionParams = z.output<typeof GroupExclusionParamsSchema>;
export type DrawFeasibilityDiagnostic = z.infer<typeof DrawFeasibilityDiagnosticSchema>;
export type FeasibilitySummary = z.infer<typeof FeasibilitySummarySchema>;
export type ExclusionRule = z.infer<typeof ExclusionRuleSchema>;
export type ListExclusionsResponse = z.infer<typeof ListExclusionsResponseSchema>;
export type CreateExclusionRequestInput = z.input<typeof CreateExclusionRequestSchema>;
export type CreateExclusionRequest = z.output<typeof CreateExclusionRequestSchema>;
export type CreateExclusionResponse = z.infer<typeof CreateExclusionResponseSchema>;
export type DeleteExclusionResponse = z.infer<typeof DeleteExclusionResponseSchema>;
export type ExecuteRedrawRequest = z.infer<typeof ExecuteRedrawRequestSchema>;
export type DrawRoundSummary = z.infer<typeof DrawRoundSummarySchema>;
export type GifteeSummary = z.infer<typeof GifteeSummarySchema>;
export type GifteeWishlistSummary = z.infer<typeof GifteeWishlistSummarySchema>;
export type MyAssignmentResponse = z.infer<typeof MyAssignmentResponseSchema>;
export type DiscloseMatchGraphRequest = z.infer<typeof DiscloseMatchGraphRequestSchema>;
export type MatchGraphMember = z.infer<typeof MatchGraphMemberSchema>;
export type MatchGraphPair = z.infer<typeof MatchGraphPairSchema>;
export type DiscloseMatchGraphResponse = z.infer<typeof DiscloseMatchGraphResponseSchema>;
