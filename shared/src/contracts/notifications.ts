import { z } from 'zod';
import * as C from '../domain/constants.js';
import { IsoTimestamp, NonNegativeInt } from './group-validation.js';

const EMAIL_ERR = 'errors.inviteEmailInvalid';
const EMPTY_ERR = 'errors.inviteEmailsEmpty';
const TOO_MANY_ERR = 'errors.inviteEmailsTooMany';

export const NOTIFICATION_KINDS = [
  'GROUP_INVITE',
  'DRAW_READY',
  'REDRAW_READY',
  'WISHLIST_UPDATED',
  'WISHLIST_REMINDER',
  'ANONYMOUS_QA_MESSAGE',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
export const NotificationKindSchema = z.enum(NOTIFICATION_KINDS);

export function deduplicateEmails(emails: readonly string[]): string[] {
  return [...new Set(emails)];
}

export const NormalizedEmailAddressSchema = z
  .string({ required_error: EMAIL_ERR, invalid_type_error: EMAIL_ERR })
  .refine((value) => !C.ASCII_CONTROL_CHAR_PATTERN.test(value), EMAIL_ERR)
  .pipe(
    z
      .string()
      .trim()
      .toLowerCase()
      .min(1, EMAIL_ERR)
      .max(C.MAX_EMAIL_LENGTH, EMAIL_ERR)
      .email(EMAIL_ERR),
  );

export const SendInviteEmailsRequestSchema = z
  .object({
    emails: z
      .array(NormalizedEmailAddressSchema, {
        required_error: EMPTY_ERR,
        invalid_type_error: 'errors.validationFailed',
      })
      .min(1, EMPTY_ERR)
      .max(C.MAX_INVITE_EMAILS_PER_REQUEST, TOO_MANY_ERR)
      .transform(deduplicateEmails),
  })
  .strict();

export const SendInviteEmailsResponseSchema = z
  .object({
    sentCount: z.number().int().min(1).max(C.MAX_INVITE_EMAILS_PER_REQUEST),
    inviteEmailCount: z.number().int().min(0).max(C.MAX_INVITE_EMAILS_PER_GROUP),
    inviteEmailCap: z.number().int().min(1),
  })
  .strict();

export const FlushWishlistDigestsResponseSchema = z
  .object({
    scannedCount: NonNegativeInt,
    sentCount: NonNegativeInt,
    cancelledCount: NonNegativeInt,
    skippedCount: NonNegativeInt,
    failedCount: NonNegativeInt,
  })
  .strict();

export const SendWishlistRemindersResponseSchema = z
  .object({
    attemptedCount: NonNegativeInt,
    sentCount: NonNegativeInt,
    failedCount: NonNegativeInt,
    lastSentAt: IsoTimestamp.nullable(),
    nextAvailableAt: IsoTimestamp.nullable(),
  })
  .strict();

export type SendInviteEmailsRequestInput = z.input<typeof SendInviteEmailsRequestSchema>;
export type SendInviteEmailsRequest = z.output<typeof SendInviteEmailsRequestSchema>;
export type SendInviteEmailsResponse = z.infer<typeof SendInviteEmailsResponseSchema>;
export type FlushWishlistDigestsResponse = z.infer<typeof FlushWishlistDigestsResponseSchema>;
export type SendWishlistRemindersResponse = z.infer<typeof SendWishlistRemindersResponseSchema>;
