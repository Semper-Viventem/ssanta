import { z } from 'zod';
import * as C from '../domain/constants.js';
import * as E from '../domain/enums.js';
import { GifteeSummarySchema } from './draw.js';
import * as V from './group-validation.js';

const VALIDATION_ERR = 'errors.validationFailed';
const CURSOR_ERR = 'errors.invalidPaginationCursor';
const BODY_ERR = 'errors.qaMessageBodyInvalid';
const QA_SECRET_SANTA_ALIAS_KEY = 'qa.yourSecretSanta';
const strict = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();

function parseQaPageLimitInput(value: unknown): unknown {
  if (typeof value === 'string') {
    if (!C.POSITIVE_BASE10_INT_PATTERN.test(value)) return Number.NaN;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
  }
  return typeof value === 'number' && !Number.isSafeInteger(value) ? Number.NaN : value;
}

const QaPageLimitSchema = z
  .preprocess(
    parseQaPageLimitInput,
    z
      .number({ invalid_type_error: VALIDATION_ERR })
      .int(VALIDATION_ERR)
      .min(1, VALIDATION_ERR)
      .max(C.MAX_QA_PAGE_SIZE, VALIDATION_ERR)
      .optional(),
  )
  .default(C.DEFAULT_QA_PAGE_SIZE);

const QaCursorSchema = z
  .string({ invalid_type_error: CURSOR_ERR })
  .refine((v) => !C.ASCII_CONTROL_CHAR_PATTERN.test(v), CURSOR_ERR)
  .pipe(
    z
      .string()
      .trim()
      .min(1, CURSOR_ERR)
      .max(C.MAX_QA_CURSOR_LENGTH, CURSOR_ERR)
      .regex(C.QA_CURSOR_PATTERN, CURSOR_ERR),
  );

export const GroupQaThreadParamsSchema = strict({
  groupId: V.FirestoreDocIdSchema,
  threadId: V.FirestoreDocIdSchema,
});
export const ListQaMessagesQuerySchema = strict({
  limit: QaPageLimitSchema,
  cursor: QaCursorSchema.optional(),
});
export const SendQaMessageRequestSchema = strict({
  body: z
    .string({ required_error: BODY_ERR, invalid_type_error: BODY_ERR })
    .trim()
    .min(1, BODY_ERR)
    .max(C.MAX_QA_MESSAGE_LENGTH, BODY_ERR),
});
export const SantaQaThreadSummarySchema = strict({
  threadId: V.NonEmptyId,
  role: z.literal('SANTA'),
  giftee: GifteeSummarySchema,
  status: E.QaThreadStatusSchema,
  lastMessageAt: V.IsoTimestamp.nullable(),
});
export const GifteeQaThreadSummarySchema = strict({
  threadId: V.NonEmptyId,
  role: z.literal('GIFTEE'),
  counterpartAliasKey: z.literal(QA_SECRET_SANTA_ALIAS_KEY),
  status: E.QaThreadStatusSchema,
  lastMessageAt: V.IsoTimestamp.nullable(),
});
export const ListQaThreadsResponseSchema = strict({
  asSanta: SantaQaThreadSummarySchema.nullable(),
  asGiftee: GifteeQaThreadSummarySchema.nullable(),
});
export const QaMessageSchema = strict({
  id: V.NonEmptyId,
  senderRole: E.QaParticipantRoleSchema,
  isOwnMessage: z.boolean(),
  body: z.string().trim().min(1).max(C.MAX_QA_MESSAGE_LENGTH),
  createdAt: V.IsoTimestamp,
});
export const ListQaMessagesResponseSchema = strict({
  threadId: V.NonEmptyId,
  viewerRole: E.QaParticipantRoleSchema,
  status: E.QaThreadStatusSchema,
  messages: z.array(QaMessageSchema),
  nextCursor: z.string().min(1).nullable(),
});
export const SendQaMessageResponseSchema = QaMessageSchema;

export type GroupQaThreadParams = z.output<typeof GroupQaThreadParamsSchema>;
export type ListQaMessagesQueryInput = z.input<typeof ListQaMessagesQuerySchema>;
export type ListQaMessagesQuery = z.output<typeof ListQaMessagesQuerySchema>;
export type SendQaMessageRequest = z.output<typeof SendQaMessageRequestSchema>;
export type SantaQaThreadSummary = z.infer<typeof SantaQaThreadSummarySchema>;
export type GifteeQaThreadSummary = z.infer<typeof GifteeQaThreadSummarySchema>;
export type ListQaThreadsResponse = z.infer<typeof ListQaThreadsResponseSchema>;
export type QaMessage = z.infer<typeof QaMessageSchema>;
export type ListQaMessagesResponse = z.infer<typeof ListQaMessagesResponseSchema>;
export type SendQaMessageResponse = QaMessage;
