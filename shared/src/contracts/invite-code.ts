import { z } from 'zod';
import * as C from '../domain/constants.js';

const INVITE_CODE_CHAR_SET: ReadonlySet<string> = new Set(C.INVITE_CODE_ALPHABET);
const INVITE_CODE_STRIP_PATTERN = /[\s-]+/g;
const ASCII_LOWERCASE_PATTERN = /[a-z]/g;
const FORMATTED_INVITE_CODE_LENGTH = C.INVITE_CODE_LENGTH + C.INVITE_CODE_SEPARATOR.length;

function uppercaseAsciiOnly(value: string): string {
  return value.replace(ASCII_LOWERCASE_PATTERN, (char) => char.toUpperCase());
}

export function normalizeInviteCode(raw: string): string | null {
  if (C.ASCII_CONTROL_CHAR_PATTERN.test(raw)) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > C.MAX_INVITE_CODE_INPUT_LENGTH) {
    return null;
  }
  const cleaned = uppercaseAsciiOnly(trimmed.replace(INVITE_CODE_STRIP_PATTERN, ''));
  if (cleaned.length !== C.INVITE_CODE_LENGTH) {
    return null;
  }
  for (const char of cleaned) {
    if (!INVITE_CODE_CHAR_SET.has(char)) {
      return null;
    }
  }
  return cleaned;
}

export function formatInviteCode(canonical: string): string {
  const normalized = normalizeInviteCode(canonical);
  if (normalized === null) {
    throw new RangeError('Invalid invite code');
  }
  const head = normalized.slice(0, C.INVITE_CODE_SEGMENT_LENGTH);
  const tail = normalized.slice(C.INVITE_CODE_SEGMENT_LENGTH);
  return `${head}${C.INVITE_CODE_SEPARATOR}${tail}`;
}

function isFormattedInviteCode(value: string): boolean {
  if (
    value.length !== FORMATTED_INVITE_CODE_LENGTH ||
    value[C.INVITE_CODE_SEGMENT_LENGTH] !== C.INVITE_CODE_SEPARATOR
  ) {
    return false;
  }
  for (let index = 0; index < value.length; index += 1) {
    if (index === C.INVITE_CODE_SEGMENT_LENGTH) {
      continue;
    }
    const char = value[index];
    if (char === undefined || !INVITE_CODE_CHAR_SET.has(char)) {
      return false;
    }
  }
  return true;
}

export const InviteCodeSchema = z
  .string({
    required_error: 'errors.invalidInviteCode',
    invalid_type_error: 'errors.invalidInviteCode',
  })
  .refine(isFormattedInviteCode, 'errors.invalidInviteCode');

const InviteCodeInputValue = z
  .string({
    required_error: 'errors.invalidInviteCode',
    invalid_type_error: 'errors.invalidInviteCode',
  })
  .refine((v) => !C.ASCII_CONTROL_CHAR_PATTERN.test(v), 'errors.invalidInviteCode')
  .pipe(
    z
      .string()
      .trim()
      .min(1, 'errors.invalidInviteCode')
      .max(C.MAX_INVITE_CODE_INPUT_LENGTH, 'errors.invalidInviteCode'),
  )
  .transform((value, ctx) => {
    const normalized = normalizeInviteCode(value);
    if (normalized === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'errors.invalidInviteCode',
      });
      return z.NEVER;
    }
    return normalized;
  });

export const InviteCodeRequestSchema = z.object({ code: InviteCodeInputValue }).strict();

export type InviteCode = z.infer<typeof InviteCodeSchema>;
export type InviteCodeRequest = z.output<typeof InviteCodeRequestSchema>;
export type InviteCodeRequestInput = z.input<typeof InviteCodeRequestSchema>;
