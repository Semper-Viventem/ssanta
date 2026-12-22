import { z } from 'zod';
import { I18nMessageKeySchema } from '../i18n/keys.js';

export const API_ERROR_CODES = [
  'UNAUTHENTICATED',
  'EMAIL_NOT_VERIFIED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION_ERROR',
  'CONFLICT',
  'DRAW_INFEASIBLE',
  'MIN_PARTICIPANTS_NOT_MET',
  'SPOILER_CONFIRMATION_REQUIRED',
  'INVITE_DISABLED',
  'INVITE_EMAIL_LIMIT_REACHED',
  'GROUP_ARCHIVED',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'RATE_LIMITED',
  'WISHLIST_REMINDER_COOLDOWN',
  'INTERNAL_ERROR',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];
export const ApiErrorCodeSchema = z.enum(API_ERROR_CODES);

export const ApiErrorEnvelopeSchema = z
  .object({
    error: z
      .object({
        code: ApiErrorCodeSchema,
        messageKey: I18nMessageKeySchema,
        details: z.record(z.unknown()).optional(),
      })
      .strict(),
  })
  .strict();

export type ApiErrorEnvelope = z.infer<typeof ApiErrorEnvelopeSchema>;
