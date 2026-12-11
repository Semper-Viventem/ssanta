import { describe, expect, it } from 'vitest';
import * as S from '../src/index.js';

describe('Invite code constants and i18n keys', () => {
  it('exports all 12 named invite-code constants and inviteCodes collection', () => {
    expect({
      INVITE_CODE_ALPHABET: S.INVITE_CODE_ALPHABET,
      INVITE_CODE_LENGTH: S.INVITE_CODE_LENGTH,
      INVITE_CODE_SEGMENT_LENGTH: S.INVITE_CODE_SEGMENT_LENGTH,
      INVITE_CODE_SEPARATOR: S.INVITE_CODE_SEPARATOR,
      MAX_INVITE_CODE_INPUT_LENGTH: S.MAX_INVITE_CODE_INPUT_LENGTH,
      MAX_INVITE_CODE_GENERATION_ATTEMPTS: S.MAX_INVITE_CODE_GENERATION_ATTEMPTS,
      INVITE_CODE_PREVIEW_RATE_LIMIT_MAX: S.INVITE_CODE_PREVIEW_RATE_LIMIT_MAX,
      INVITE_CODE_PREVIEW_RATE_LIMIT_WINDOW_MS: S.INVITE_CODE_PREVIEW_RATE_LIMIT_WINDOW_MS,
      INVITE_CODE_JOIN_RATE_LIMIT_MAX: S.INVITE_CODE_JOIN_RATE_LIMIT_MAX,
      INVITE_CODE_JOIN_RATE_LIMIT_WINDOW_MS: S.INVITE_CODE_JOIN_RATE_LIMIT_WINDOW_MS,
      INVITES_CODE_PREVIEW_ENDPOINT_PATH: S.INVITES_CODE_PREVIEW_ENDPOINT_PATH,
      INVITES_CODE_JOIN_ENDPOINT_PATH: S.INVITES_CODE_JOIN_ENDPOINT_PATH,
      inviteCodesCollection: S.FIRESTORE_COLLECTIONS.inviteCodes,
    }).toEqual({
      INVITE_CODE_ALPHABET: '23456789ABCDEFGHJKMNPQRSTVWXYZ',
      INVITE_CODE_LENGTH: 8,
      INVITE_CODE_SEGMENT_LENGTH: 4,
      INVITE_CODE_SEPARATOR: '-',
      MAX_INVITE_CODE_INPUT_LENGTH: 32,
      MAX_INVITE_CODE_GENERATION_ATTEMPTS: 5,
      INVITE_CODE_PREVIEW_RATE_LIMIT_MAX: 10,
      INVITE_CODE_PREVIEW_RATE_LIMIT_WINDOW_MS: 600_000,
      INVITE_CODE_JOIN_RATE_LIMIT_MAX: 5,
      INVITE_CODE_JOIN_RATE_LIMIT_WINDOW_MS: 600_000,
      INVITES_CODE_PREVIEW_ENDPOINT_PATH: '/api/v1/invites/code/preview',
      INVITES_CODE_JOIN_ENDPOINT_PATH: '/api/v1/invites/code/join',
      inviteCodesCollection: 'inviteCodes',
    });
    expect(new Set(S.INVITE_CODE_ALPHABET).size).toBe(30);
    for (const excluded of ['0', 'O', '1', 'I', 'L', 'U']) {
      expect(S.INVITE_CODE_ALPHABET).not.toContain(excluded);
    }
  });

  it('registers all Feature 004 i18n keys in both locales', () => {
    const expectedKeys = [
      'dashboard.joinWithCodeAction',
      'invites.codeLabel',
      'invites.copyCode',
      'invites.codeCopiedNotice',
      'invites.copyCodeFallbackNotice',
      'invites.legacyCodeHint',
      'invites.invalidOrRevokedCode',
      'joinByCode.heading',
      'joinByCode.subtitle',
      'joinByCode.inputLabel',
      'joinByCode.inputPlaceholder',
      'joinByCode.inputHint',
      'joinByCode.submitAction',
      'joinByCode.submittingAction',
      'joinByCode.tryAnotherCodeAction',
      'errors.invalidInviteCode',
      'errors.invalidInvite',
    ] as const;

    for (const key of expectedKeys) {
      expect(S.I18N_MESSAGE_KEYS).toContain(key);
    }
  });
});

describe('normalizeInviteCode', () => {
  it('accepts formatted, lowercase, spaced, and multi-hyphen inputs up to max length', () => {
    expect(S.normalizeInviteCode('K9M4X7P2')).toBe('K9M4X7P2');
    expect(S.normalizeInviteCode('K9M4-X7P2')).toBe('K9M4X7P2');
    expect(S.normalizeInviteCode('k9m4x7p2')).toBe('K9M4X7P2');
    expect(S.normalizeInviteCode('k9m4-x7p2')).toBe('K9M4X7P2');
    expect(S.normalizeInviteCode('  k9m4 - x7p2  ')).toBe('K9M4X7P2');
    expect(S.normalizeInviteCode('k9-m4-x7-p2')).toBe('K9M4X7P2');
    expect(S.normalizeInviteCode('2345-VWXY')).toBe('2345VWXY');
    const maxLenInput = `K9M4${'-'.repeat(24)}X7P2`;
    expect(maxLenInput.length).toBe(S.MAX_INVITE_CODE_INPUT_LENGTH);
    expect(S.normalizeInviteCode(maxLenInput)).toBe('K9M4X7P2');
  });

  it('rejects excluded ambiguous characters, wrong lengths, symbols, control chars, and oversized input', () => {
    const invalidInputs = [
      '',
      '   ',
      '--------',
      'K9M4X7P',
      'K9M4X7P23',
      '09M4-X7P2',
      'O9M4-X7P2',
      'o9m4-x7p2',
      '19M4-X7P2',
      'I9M4-X7P2',
      'i9m4-x7p2',
      'L9M4-X7P2',
      'l9m4-x7p2',
      'U9M4-X7P2',
      'u9m4-x7p2',
      'K9M4_X7P2',
      'K9M4.X7P2',
      '\u017f9M4-X7P2',
      '\u212a9M4-X7P2',
      'K9M4\nX7P2',
      'K9M4\rX7P2',
      'K9M4\tX7P2',
      'K9M4\u0000X7P2',
      'K9M4\u007fX7P2',
      `K9M4${'-'.repeat(25)}X7P2`,
    ];

    for (const raw of invalidInputs) {
      expect(S.normalizeInviteCode(raw)).toBeNull();
    }
  });
});

describe('formatInviteCode', () => {
  it('formats canonical or normalizable 8-character codes as XXXX-XXXX', () => {
    expect(S.formatInviteCode('K9M4X7P2')).toBe('K9M4-X7P2');
    expect(S.formatInviteCode('k9m4 x7p2')).toBe('K9M4-X7P2');
    expect(S.formatInviteCode('23456789')).toBe('2345-6789');
  });

  it('throws RangeError for invalid codes', () => {
    for (const invalid of ['', 'SHORT', '09M4X7P2', 'K9M4\nX7P2', 'K9M4X7P23']) {
      expect(() => S.formatInviteCode(invalid)).toThrow(RangeError);
    }
  });
});

describe('InviteCodeSchema', () => {
  it('accepts strictly formatted uppercase XXXX-XXXX codes', () => {
    expect(S.InviteCodeSchema.safeParse('K9M4-X7P2').success).toBe(true);
    expect(S.InviteCodeSchema.safeParse('2345-VWXY').success).toBe(true);
  });

  it('rejects unformatted, lowercase, wrong-separator, ambiguous, or non-string values', () => {
    const invalidValues: unknown[] = [
      'K9M4X7P2',
      'k9m4-x7p2',
      'K9M4 X7P2',
      'K9M-4X7P2',
      'K9M4--7P2',
      '09M4-X7P2',
      'K9M4-X7P2 ',
      ' K9M4-X7P2',
      'K9M4-X7P2\n',
      '',
      12345678,
    ];

    for (const value of invalidValues) {
      const parsed = S.InviteCodeSchema.safeParse(value);
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues[0]?.message).toBe('errors.invalidInviteCode');
      }
    }
  });
});

describe('InviteCodeRequestSchema', () => {
  it('normalizes valid invite codes to canonical 8-char uppercase strings', () => {
    const parsed = S.InviteCodeRequestSchema.safeParse({ code: '  k9m4 - x7p2  ' });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({ code: 'K9M4X7P2' });
    }
  });

  it('rejects invalid or missing code with errors.invalidInviteCode on path code', () => {
    const invalidPayloads: unknown[] = [
      {},
      { code: '' },
      { code: '   ' },
      { code: '01IO-LU23' },
      { code: 'K9M4\nX7P2' },
      { code: 'A'.repeat(S.MAX_INVITE_CODE_INPUT_LENGTH + 1) },
      { code: 12345678 },
    ];

    for (const payload of invalidPayloads) {
      const parsed = S.InviteCodeRequestSchema.safeParse(payload);
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues[0]?.path).toEqual(['code']);
        expect(parsed.error.issues[0]?.message).toBe('errors.invalidInviteCode');
      }
    }
  });

  it('rejects unrecognized extra properties via .strict()', () => {
    const parsed = S.InviteCodeRequestSchema.safeParse({ code: 'K9M4-X7P2', extra: true });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.code).toBe('unrecognized_keys');
    }
  });
});
