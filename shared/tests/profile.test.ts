import { describe, expect, it } from 'vitest';
import {
  AvatarIdParamSchema,
  AvatarMutationResponseSchema,
  AvatarUrlSchema,
  DEFAULT_LOCALE,
  DEFAULT_NOTIFICATION_PREFS,
  GifteeSummarySchema,
  GroupMemberSchema,
  HttpsUrlSchema,
  MAX_AVATAR_URL_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  NotificationPrefsSchema,
  UpdateProfileRequestSchema,
  UserProfileSchema,
  WishlistOwnerSummarySchema,
  isValidAvatarUrl,
  isValidHttpsUrl,
  isValidUploadedAvatarPath,
  resolveAcceptLanguageLocale,
} from '../src/index.js';

const VALID_AVATAR_UUID = '550e8400-e29b-41d4-a716-446655440000';
const VALID_UPLOADED_AVATAR_PATH = `/api/v1/avatars/${VALID_AVATAR_UUID}`;

const BASE_PROFILE = {
  uid: 'user-123',
  email: 'alice@example.com',
  emailVerified: true,
  displayName: 'Alice',
  avatarUrl: 'https://cdn.example.com/avatar.png',
  locale: 'en' as const,
  notificationPrefs: { wishlistUpdates: true, anonymousQa: false },
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:05:00.000Z',
};

describe('NotificationPrefsSchema and UserProfileSchema', () => {
  it('validates default notification preferences and rejects unknown keys', () => {
    expect(NotificationPrefsSchema.parse(DEFAULT_NOTIFICATION_PREFS)).toEqual({
      wishlistUpdates: true,
      anonymousQa: true,
    });
    expect(
      NotificationPrefsSchema.safeParse({
        wishlistUpdates: true,
        anonymousQa: true,
        drawAlerts: false,
      }).success,
    ).toBe(false);
  });

  it('validates UserProfileSchema with https, uploaded avatar path, or null and rejects invalid fields', () => {
    expect(UserProfileSchema.parse(BASE_PROFILE)).toEqual(BASE_PROFILE);
    expect(
      UserProfileSchema.parse({ ...BASE_PROFILE, avatarUrl: VALID_UPLOADED_AVATAR_PATH }).avatarUrl,
    ).toBe(VALID_UPLOADED_AVATAR_PATH);
    expect(UserProfileSchema.parse({ ...BASE_PROFILE, avatarUrl: null }).avatarUrl).toBeNull();
    expect(UserProfileSchema.safeParse({ ...BASE_PROFILE, email: 'not-an-email' }).success).toBe(
      false,
    );
    expect(
      UserProfileSchema.safeParse({ ...BASE_PROFILE, avatarUrl: 'http://cdn.example.com/a.png' })
        .success,
    ).toBe(false);
    expect(UserProfileSchema.safeParse({ ...BASE_PROFILE, extraField: true }).success).toBe(false);
  });

  it('validates AvatarMutationResponseSchema and rejects unknown fields', () => {
    const uploadedProfile = { ...BASE_PROFILE, avatarUrl: VALID_UPLOADED_AVATAR_PATH };
    expect(AvatarMutationResponseSchema.parse({ profile: uploadedProfile })).toEqual({
      profile: uploadedProfile,
    });
    expect(
      AvatarMutationResponseSchema.safeParse({
        profile: uploadedProfile,
        avatarStoragePath: `avatars/${VALID_AVATAR_UUID}.webp`,
      }).success,
    ).toBe(false);
  });

  it('accepts both https and uploaded avatar paths in GroupMember, GifteeSummary, and WishlistOwnerSummary', () => {
    for (const avatarUrl of [
      'https://cdn.example.com/avatar.png',
      VALID_UPLOADED_AVATAR_PATH,
      null,
    ]) {
      expect(
        GroupMemberSchema.parse({
          uid: 'user-123',
          displayName: 'Alice',
          adminLabel: null,
          avatarUrl,
          role: 'MEMBER',
          isParticipating: true,
          hasWishlist: null,
          joinedAt: '2026-12-10T10:00:00.000Z',
        }).avatarUrl,
      ).toBe(avatarUrl);
      expect(
        GifteeSummarySchema.parse({
          uid: 'user-123',
          displayName: 'Alice',
          adminLabel: null,
          avatarUrl,
        }).avatarUrl,
      ).toBe(avatarUrl);
      expect(
        WishlistOwnerSummarySchema.parse({
          uid: 'user-123',
          displayName: 'Alice',
          adminLabel: null,
          avatarUrl,
        }).avatarUrl,
      ).toBe(avatarUrl);
    }
  });
});

describe('AvatarUrlSchema, AvatarIdParamSchema, and uploaded avatar validators', () => {
  it('accepts valid https URLs and canonical lowercase UUIDv4 uploaded avatar paths', () => {
    expect(isValidUploadedAvatarPath(VALID_UPLOADED_AVATAR_PATH)).toBe(true);
    expect(isValidAvatarUrl(VALID_UPLOADED_AVATAR_PATH)).toBe(true);
    expect(isValidAvatarUrl('https://cdn.example.com/photo.jpg')).toBe(true);
    expect(AvatarUrlSchema.parse(VALID_UPLOADED_AVATAR_PATH)).toBe(VALID_UPLOADED_AVATAR_PATH);
    expect(AvatarUrlSchema.parse(`  ${VALID_UPLOADED_AVATAR_PATH}  `)).toBe(
      VALID_UPLOADED_AVATAR_PATH,
    );
    expect(AvatarUrlSchema.parse('https://cdn.example.com/photo.jpg')).toBe(
      'https://cdn.example.com/photo.jpg',
    );
    expect(AvatarIdParamSchema.parse(VALID_AVATAR_UUID)).toBe(VALID_AVATAR_UUID);
  });

  it('rejects unsafe schemes, uppercase or non-v4 UUIDs, path traversal, suffixes, and overlong URLs', () => {
    const overlongUrl = `https://cdn.example.com/${'a'.repeat(MAX_AVATAR_URL_LENGTH)}`;
    const invalidAvatarUrls = [
      '',
      '   ',
      'http://cdn.example.com/a.png',
      'javascript:alert(1)',
      'data:image/webp;base64,AAAA',
      `/api/v1/avatars/${VALID_AVATAR_UUID.toUpperCase()}`,
      '/api/v1/avatars/550e8400-e29b-11d4-a716-446655440000',
      '/api/v1/avatars/550e8400-e29b-41d4-c716-446655440000',
      `/api/v1/avatars/${VALID_AVATAR_UUID}.webp`,
      `/api/v1/avatars/${VALID_AVATAR_UUID}?v=1`,
      `/api/v1/avatars/${VALID_AVATAR_UUID}#hash`,
      `/api/v1/avatars/../${VALID_AVATAR_UUID}`,
      `/api/v2/avatars/${VALID_AVATAR_UUID}`,
      overlongUrl,
    ];
    for (const candidate of invalidAvatarUrls) {
      expect(isValidUploadedAvatarPath(candidate)).toBe(false);
      expect(isValidAvatarUrl(candidate)).toBe(false);
      expect(AvatarUrlSchema.safeParse(candidate).success).toBe(false);
    }

    const invalidAvatarIds = [
      '',
      ` ${VALID_AVATAR_UUID}`,
      `${VALID_AVATAR_UUID} `,
      VALID_AVATAR_UUID.toUpperCase(),
      '550e8400-e29b-11d4-a716-446655440000',
      '550e8400-e29b-41d4-0716-446655440000',
      `${VALID_AVATAR_UUID}.webp`,
      `../${VALID_AVATAR_UUID}`,
      'not-a-uuid',
    ];
    for (const candidate of invalidAvatarIds) {
      expect(AvatarIdParamSchema.safeParse(candidate).success).toBe(false);
    }
  });
});

describe('isValidHttpsUrl and HttpsUrlSchema', () => {
  it('accepts valid https URLs up to MAX_AVATAR_URL_LENGTH', () => {
    const exactPrefix = 'https://cdn.example.com/';
    const maxLenUrl = `${exactPrefix}${'a'.repeat(MAX_AVATAR_URL_LENGTH - exactPrefix.length)}`;
    expect(isValidHttpsUrl('https://cdn.example.com/photo.jpg?size=large')).toBe(true);
    expect(HttpsUrlSchema.parse('  https://cdn.example.com/a.png  ')).toBe(
      'https://cdn.example.com/a.png',
    );
    expect(HttpsUrlSchema.safeParse(maxLenUrl).success).toBe(true);
  });

  it('rejects non-https schemes, empty strings, and overlong URLs', () => {
    const overlongUrl = `https://cdn.example.com/${'a'.repeat(MAX_AVATAR_URL_LENGTH)}`;
    const invalidUrls = [
      '',
      '   ',
      'http://cdn.example.com/a.png',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      'blob:https://cdn.example.com/123',
      'https://',
      overlongUrl,
    ];
    for (const candidate of invalidUrls) {
      expect(isValidHttpsUrl(candidate)).toBe(false);
      expect(HttpsUrlSchema.safeParse(candidate).success).toBe(false);
    }
  });
});

describe('UpdateProfileRequestSchema', () => {
  it('trims displayName, normalizes blank avatarUrl to null, and accepts partial prefs', () => {
    expect(UpdateProfileRequestSchema.parse({ displayName: '  Santa  ' })).toEqual({
      displayName: 'Santa',
    });
    expect(UpdateProfileRequestSchema.parse({ avatarUrl: '' })).toEqual({ avatarUrl: null });
    expect(UpdateProfileRequestSchema.parse({ avatarUrl: '   ' })).toEqual({ avatarUrl: null });
    expect(UpdateProfileRequestSchema.parse({ avatarUrl: null })).toEqual({ avatarUrl: null });
    expect(
      UpdateProfileRequestSchema.parse({ locale: 'ru', notificationPrefs: { anonymousQa: false } }),
    ).toEqual({
      locale: 'ru',
      notificationPrefs: { anonymousQa: false },
    });
  });

  it('rejects empty payloads, overlong displayName, invalid avatarUrl, and immutable fields', () => {
    const tooLongName = 'a'.repeat(MAX_DISPLAY_NAME_LENGTH + 1);
    const invalidPayloads: unknown[] = [
      {},
      { displayName: undefined },
      { notificationPrefs: {} },
      { displayName: '   ' },
      { displayName: tooLongName },
      { avatarUrl: 'http://insecure.example.com/pic.png' },
      { avatarUrl: VALID_UPLOADED_AVATAR_PATH },
      { uid: 'other-uid', displayName: 'Bob' },
      { email: 'bob@example.com', displayName: 'Bob' },
      { emailVerified: true, displayName: 'Bob' },
      { createdAt: '2026-12-10T10:00:00.000Z', displayName: 'Bob' },
    ];
    for (const payload of invalidPayloads) {
      expect(UpdateProfileRequestSchema.safeParse(payload).success).toBe(false);
    }
  });
});

describe('resolveAcceptLanguageLocale', () => {
  it('selects the highest quality supported locale and breaks ties by header order', () => {
    expect(resolveAcceptLanguageLocale('fr-FR,ru;q=0.8,en;q=0.5')).toBe('ru');
    expect(resolveAcceptLanguageLocale('fr-FR,en-US;q=0.9,ru-RU;q=0.8')).toBe('en');
    expect(resolveAcceptLanguageLocale('ru-RU;q=0.8,en-US;q=0.8')).toBe('ru');
    expect(resolveAcceptLanguageLocale('en-GB;q=0.8,ru-RU;q=0.8')).toBe('en');
    expect(resolveAcceptLanguageLocale('RU-ru')).toBe('ru');
  });

  it('ignores q=0 entries and falls back to en for empty, unsupported, or malformed headers', () => {
    expect(resolveAcceptLanguageLocale('ru;q=0,en;q=0.5')).toBe('en');
    expect(resolveAcceptLanguageLocale('en;q=0,ru;q=0.2')).toBe('ru');
    expect(resolveAcceptLanguageLocale('ru;q=0')).toBe(DEFAULT_LOCALE);
    expect(resolveAcceptLanguageLocale('de-DE,fr-FR;q=0.9')).toBe(DEFAULT_LOCALE);
    expect(resolveAcceptLanguageLocale('ru;q=invalid,ru;q=2.0,ru;q=-0.5')).toBe(DEFAULT_LOCALE);
    expect(resolveAcceptLanguageLocale(';;;,,,')).toBe(DEFAULT_LOCALE);
    expect(resolveAcceptLanguageLocale('')).toBe(DEFAULT_LOCALE);
    expect(resolveAcceptLanguageLocale(null)).toBe(DEFAULT_LOCALE);
    expect(resolveAcceptLanguageLocale(undefined)).toBe(DEFAULT_LOCALE);
  });
});
