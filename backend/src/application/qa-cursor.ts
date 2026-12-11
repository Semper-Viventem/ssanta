import * as S from '@ssanta/shared';
import { z } from 'zod';
import { invalidPaginationCursorError } from './app-error.js';

const QaCursorPayloadSchema = z.object({ id: S.FirestoreDocIdSchema }).strict();

export function encodeQaCursor(messageId: string): string {
  const validId = S.FirestoreDocIdSchema.parse(messageId);
  return Buffer.from(JSON.stringify({ id: validId }), 'utf8').toString('base64url');
}

export function decodeQaCursor(rawCursor: string): string {
  if (
    rawCursor.length === 0 ||
    rawCursor.length > S.MAX_QA_CURSOR_LENGTH ||
    !S.QA_CURSOR_PATTERN.test(rawCursor)
  ) {
    throw invalidPaginationCursorError();
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8'));
  } catch {
    throw invalidPaginationCursorError();
  }
  const parsed = QaCursorPayloadSchema.safeParse(decoded);
  if (!parsed.success) {
    throw invalidPaginationCursorError();
  }
  return parsed.data.id;
}
