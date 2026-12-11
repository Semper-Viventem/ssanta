import { describe, expect, it } from 'vitest';
import * as shared from '../src/index.js';

describe('HealthResponseSchema', () => {
  it('accepts a valid health response payload', () => {
    const payload = {
      status: 'ok',
      service: shared.BACKEND_SERVICE_NAME,
      timestamp: '2026-12-10T20:54:36.000Z',
    };
    expect(shared.HealthResponseSchema.safeParse(payload).success).toBe(true);
  });

  it('rejects extra fields such as version, missing fields, or invalid timestamps', () => {
    const validBase = {
      status: 'ok',
      service: shared.BACKEND_SERVICE_NAME,
      timestamp: '2026-12-10T20:54:36.000Z',
    };
    expect(shared.HealthResponseSchema.safeParse({ ...validBase, version: '0.1.0' }).success).toBe(
      false,
    );
    expect(
      shared.HealthResponseSchema.safeParse({ ...validBase, timestamp: 'not-a-timestamp' }).success,
    ).toBe(false);
    expect(shared.HealthResponseSchema.safeParse({ status: 'ok' }).success).toBe(false);
  });
});

describe('ApiErrorEnvelopeSchema and ApiErrorCodeSchema', () => {
  it('accepts all 14 canonical error codes and valid i18n message keys', () => {
    expect(shared.API_ERROR_CODES).toHaveLength(14);
    for (const code of shared.API_ERROR_CODES) {
      expect(shared.ApiErrorCodeSchema.safeParse(code).success).toBe(true);
    }

    const envelope = {
      error: {
        code: 'VALIDATION_ERROR',
        messageKey: 'errors.validationFailed',
        details: { field: 'budgetAmount' },
      },
    };
    expect(shared.ApiErrorEnvelopeSchema.safeParse(envelope).success).toBe(true);
  });

  it('rejects unknown message keys and forbidden prose or requestId fields', () => {
    expect(
      shared.ApiErrorEnvelopeSchema.safeParse({
        error: { code: 'NOT_FOUND', messageKey: 'errors.doesNotExist' },
      }).success,
    ).toBe(false);
    expect(
      shared.ApiErrorEnvelopeSchema.safeParse({
        error: { code: 'NOT_FOUND', messageKey: 'errors.notFound', message: 'Not found' },
      }).success,
    ).toBe(false);
    expect(
      shared.ApiErrorEnvelopeSchema.safeParse({
        error: { code: 'INTERNAL_ERROR', messageKey: 'errors.internalError', requestId: 'req-1' },
      }).success,
    ).toBe(false);
  });
});

describe('Domain constants, enums, and Firestore collections', () => {
  it('exposes all canonical domain limits and API constants', () => {
    expect({
      MIN_PARTICIPANTS_FOR_DRAW: shared.MIN_PARTICIPANTS_FOR_DRAW,
      MAX_GROUP_MEMBERS: shared.MAX_GROUP_MEMBERS,
      MAX_EXCLUSIONS_PER_GROUP: shared.MAX_EXCLUSIONS_PER_GROUP,
      MAX_WISHLIST_ITEMS: shared.MAX_WISHLIST_ITEMS,
      MAX_WISHLIST_ITEM_NOTES_LENGTH: shared.MAX_WISHLIST_ITEM_NOTES_LENGTH,
      MAX_QA_MESSAGE_LENGTH: shared.MAX_QA_MESSAGE_LENGTH,
      DEFAULT_QA_PAGE_SIZE: shared.DEFAULT_QA_PAGE_SIZE,
      MAX_QA_PAGE_SIZE: shared.MAX_QA_PAGE_SIZE,
      INVITE_TOKEN_BYTES: shared.INVITE_TOKEN_BYTES,
      MAX_INVITE_EMAILS_PER_GROUP: shared.MAX_INVITE_EMAILS_PER_GROUP,
      MAX_INVITE_EMAILS_PER_REQUEST: shared.MAX_INVITE_EMAILS_PER_REQUEST,
      WISHLIST_DIGEST_DEBOUNCE_MINUTES: shared.WISHLIST_DIGEST_DEBOUNCE_MINUTES,
      MAX_BUDGET_AMOUNT: shared.MAX_BUDGET_AMOUNT,
      MAX_DISPLAY_NAME_LENGTH: shared.MAX_DISPLAY_NAME_LENGTH,
      MAX_AVATAR_URL_LENGTH: shared.MAX_AVATAR_URL_LENGTH,
      FIRESTORE_BATCH_LIMIT: shared.FIRESTORE_BATCH_LIMIT,
      API_VERSION_PREFIX: shared.API_VERSION_PREFIX,
      HEALTH_ENDPOINT_PATH: shared.HEALTH_ENDPOINT_PATH,
      ME_ENDPOINT_PATH: shared.ME_ENDPOINT_PATH,
    }).toEqual({
      MIN_PARTICIPANTS_FOR_DRAW: 3,
      MAX_GROUP_MEMBERS: 100,
      MAX_EXCLUSIONS_PER_GROUP: 250,
      MAX_WISHLIST_ITEMS: 50,
      MAX_WISHLIST_ITEM_NOTES_LENGTH: 1000,
      MAX_QA_MESSAGE_LENGTH: 2000,
      DEFAULT_QA_PAGE_SIZE: 50,
      MAX_QA_PAGE_SIZE: 100,
      INVITE_TOKEN_BYTES: 32,
      MAX_INVITE_EMAILS_PER_GROUP: 100,
      MAX_INVITE_EMAILS_PER_REQUEST: 20,
      WISHLIST_DIGEST_DEBOUNCE_MINUTES: 15,
      MAX_BUDGET_AMOUNT: 1_000_000_000,
      MAX_DISPLAY_NAME_LENGTH: 80,
      MAX_AVATAR_URL_LENGTH: 2048,
      FIRESTORE_BATCH_LIMIT: 500,
      API_VERSION_PREFIX: '/api/v1',
      HEALTH_ENDPOINT_PATH: '/api/v1/health',
      ME_ENDPOINT_PATH: '/api/v1/me',
    });
  });

  it('exposes canonical domain enums and all 13 Firestore collection names', () => {
    expect(shared.GROUP_STATUSES).toEqual(['OPEN', 'DRAWN', 'REDRAW_REQUIRED', 'ARCHIVED']);
    expect(shared.WISHLIST_VISIBILITIES).toEqual(['SANTA_ONLY', 'EVERYONE']);
    expect(shared.EXCLUSION_DIRECTIONS).toEqual(['BIDIRECTIONAL', 'ONE_WAY']);
    expect(shared.MEMBER_ROLES).toEqual(['ADMIN', 'MEMBER']);
    expect(shared.SUPPORTED_LOCALES).toEqual(['en', 'ru']);
    expect(shared.DEFAULT_LOCALE).toBe('en');
    expect(shared.LocaleSchema.safeParse('en').success).toBe(true);
    expect(shared.LocaleSchema.safeParse('ru').success).toBe(true);
    expect(shared.LocaleSchema.safeParse('de').success).toBe(false);
    expect(Object.values(shared.FIRESTORE_COLLECTIONS)).toEqual([
      'users',
      'groups',
      'inviteTokens',
      'inviteCodes',
      'members',
      'exclusions',
      'wishlists',
      'draws',
      'assignments',
      'qaThreads',
      'messages',
      'wishlistDigests',
      'auditEvents',
    ]);
  });
});
