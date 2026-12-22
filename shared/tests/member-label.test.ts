import { describe, expect, it } from 'vitest';
import * as S from '../src/index.js';

const TS = '2026-12-10T20:00:00.000Z';
const GROUP_URL = 'https://santa.kulikov.software/groups/grp_123';
const LABEL_ERR = 'errors.memberAdminLabelInvalid';

describe('Feature 009 constants, audit enum, and i18n keys', () => {
  it('exports MAX_MEMBER_ADMIN_LABEL_LENGTH, MEMBER_LABEL_UPDATED, and all 12 i18n keys', () => {
    expect(S.MAX_MEMBER_ADMIN_LABEL_LENGTH).toBe(60);
    expect(S.AUDIT_EVENT_TYPES).toContain('MEMBER_LABEL_UPDATED');
    const keys: readonly S.I18nMessageKey[] = [
      'members.editLabelButton',
      'members.editLabelAriaLabel',
      'members.labelInputLabel',
      'members.labelInputPlaceholder',
      'members.labelInputHint',
      'members.labelCharCount',
      'members.labelSaveButton',
      'members.labelSavingButton',
      'members.labelClearButton',
      'members.labelSavedNotice',
      'members.labelClearedNotice',
      'errors.memberAdminLabelInvalid',
    ];
    for (const key of keys) {
      expect(S.I18nMessageKeySchema.safeParse(key).success).toBe(true);
    }
  });
});

describe('resolveMemberNameParts & formatMemberDisplayName', () => {
  it('formats labels, deduplicates case-insensitively, and handles empty or missing values', () => {
    const cases: readonly [string, string | null | undefined, S.MemberNameParts, string][] = [
      ['Alice', null, { primary: 'Alice', secondary: null }, 'Alice'],
      ['Alice', undefined, { primary: 'Alice', secondary: null }, 'Alice'],
      ['  Alice  ', '', { primary: 'Alice', secondary: null }, 'Alice'],
      ['Alice', '   ', { primary: 'Alice', secondary: null }, 'Alice'],
      ['', 'Alexey', { primary: 'Alexey', secondary: null }, 'Alexey'],
      ['   ', '  Alexey  ', { primary: 'Alexey', secondary: null }, 'Alexey'],
      ['alex', 'Alex', { primary: 'Alex', secondary: null }, 'Alex'],
      ['алексей', 'Алексей', { primary: 'Алексей', secondary: null }, 'Алексей'],
      [
        '  Fukidid  ',
        '  Alexey Petrov  ',
        { primary: 'Alexey Petrov', secondary: 'Fukidid' },
        'Alexey Petrov (Fukidid)',
      ],
      [
        'xX_Elf_Xx',
        'Мария (Дизайн)',
        { primary: 'Мария (Дизайн)', secondary: 'xX_Elf_Xx' },
        'Мария (Дизайн) (xX_Elf_Xx)',
      ],
    ];
    for (const [displayName, adminLabel, parts, formatted] of cases) {
      expect(S.resolveMemberNameParts(displayName, adminLabel)).toEqual(parts);
      expect(S.formatMemberDisplayName(displayName, adminLabel)).toBe(formatted);
    }
  });
});

describe('MemberAdminLabelSchema & UpdateMemberLabel contracts', () => {
  it('validates bounds, rejects control chars pre-trim, normalizes blanks, and checks missing keys', () => {
    const max60 = 'A'.repeat(S.MAX_MEMBER_ADMIN_LABEL_LENGTH);
    expect(S.MemberAdminLabelSchema.parse(`  ${max60}  `)).toBe(max60);
    expect(S.UpdateMemberLabelRequestSchema.parse({ adminLabel: null })).toEqual({
      adminLabel: null,
    });
    expect(S.UpdateMemberLabelRequestSchema.parse({ adminLabel: '' })).toEqual({
      adminLabel: null,
    });
    expect(S.UpdateMemberLabelRequestSchema.parse({ adminLabel: '   ' })).toEqual({
      adminLabel: null,
    });
    expect(S.UpdateMemberLabelRequestSchema.parse({ adminLabel: '  Alex (QA)  ' })).toEqual({
      adminLabel: 'Alex (QA)',
    });

    const invalidInputs: readonly unknown[] = [
      {},
      { adminLabel: undefined },
      { adminLabel: 123 },
      { adminLabel: true },
      { adminLabel: {} },
      { adminLabel: 'A'.repeat(S.MAX_MEMBER_ADMIN_LABEL_LENGTH + 1) },
      { adminLabel: '\n' },
      { adminLabel: '\r' },
      { adminLabel: '\t' },
      { adminLabel: '\u0000' },
      { adminLabel: '\u007F' },
      { adminLabel: 'Alex\nPetrov' },
      { adminLabel: 'Alex\u0000' },
    ];
    for (const input of invalidInputs) {
      const res = S.UpdateMemberLabelRequestSchema.safeParse(input);
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.issues[0]?.message).toBe(LABEL_ERR);
      }
    }

    const extraKey = S.UpdateMemberLabelRequestSchema.safeParse({ adminLabel: null, extra: true });
    expect(extraKey.success).toBe(false);
    if (!extraKey.success) {
      expect(extraKey.error.issues[0]?.code).toBe('unrecognized_keys');
    }
  });
});

describe('Group DTO adminLabel round-trips & GifteeQaThreadSummarySchema secrecy', () => {
  it('round-trips non-null adminLabel across group DTOs and rejects Santa labels in GifteeQaThreadSummarySchema', () => {
    const member: S.GroupMember = {
      uid: 'u1',
      displayName: 'Fukidid',
      adminLabel: 'Alexey Petrov',
      avatarUrl: null,
      role: 'MEMBER',
      isParticipating: true,
      hasWishlist: null,
      joinedAt: TS,
    };
    expect(S.UpdateMemberLabelResponseSchema.parse({ member })).toEqual({ member });
    expect(
      S.GifteeSummarySchema.parse({
        uid: 'u2',
        displayName: 'Bob',
        adminLabel: 'Robert (Ops)',
        avatarUrl: null,
      }).adminLabel,
    ).toBe('Robert (Ops)');
    expect(
      S.MatchGraphMemberSchema.parse({
        uid: 'u2',
        displayName: 'Bob',
        adminLabel: 'Robert (Ops)',
      }).adminLabel,
    ).toBe('Robert (Ops)');
    expect(
      S.WishlistOwnerSummarySchema.parse({
        uid: 'u2',
        displayName: 'Bob',
        adminLabel: 'Robert (Ops)',
        avatarUrl: null,
      }).adminLabel,
    ).toBe('Robert (Ops)');
    expect(
      S.SantaQaThreadSummarySchema.parse({
        threadId: 'thr_1',
        role: 'SANTA',
        giftee: { uid: 'u2', displayName: 'Bob', adminLabel: 'Robert', avatarUrl: null },
        status: 'ACTIVE',
        lastMessageAt: null,
      }).giftee.adminLabel,
    ).toBe('Robert');
    expect(
      S.GifteeQaThreadSummarySchema.safeParse({
        threadId: 'thr_2',
        role: 'GIFTEE',
        counterpartAliasKey: 'qa.yourSecretSanta',
        status: 'ACTIVE',
        lastMessageAt: null,
        adminLabel: 'Secret Label',
      }).success,
    ).toBe(false);
  });
});

describe('Santa-only email template gifteeAdminLabel formatting', () => {
  it('formats and sanitizes gifteeAdminLabel in wishlist & Santa Q&A emails while keeping Giftee Q&A anonymous', () => {
    const wl = S.renderWishlistUpdatedEmail({
      locale: 'en',
      groupName: 'Office',
      gifteeDisplayName: 'Fukidid',
      gifteeAdminLabel: 'Alexey <Petrov>\r\n',
      changeCount: 2,
      groupUrl: GROUP_URL,
    });
    expect(wl.text).toContain('Alexey <Petrov> (Fukidid)');
    expect(wl.html).toContain('Alexey &lt;Petrov&gt; (Fukidid)');
    expect(wl.html).not.toContain('<Petrov>');

    const ctrlOnlyLabel = S.renderWishlistUpdatedEmail({
      locale: 'en',
      groupName: 'Office',
      gifteeDisplayName: 'Fukidid',
      gifteeAdminLabel: '\r\n\t\u0000',
      changeCount: 1,
      groupUrl: GROUP_URL,
    });
    expect(ctrlOnlyLabel.text).toContain('Fukidid');
    expect(ctrlOnlyLabel.text).not.toContain('(Fukidid)');

    const dupLabel = S.renderAnonymousQaMessageEmail({
      recipientRole: 'SANTA',
      locale: 'ru',
      groupName: 'Офис',
      gifteeDisplayName: 'алексей',
      gifteeAdminLabel: 'Алексей',
      groupUrl: GROUP_URL,
    });
    expect(dupLabel.text).toContain('Алексей');
    expect(dupLabel.text).not.toContain('(алексей)');

    const qaSanta = S.renderAnonymousQaMessageEmail({
      recipientRole: 'SANTA',
      locale: 'en',
      groupName: 'Office',
      gifteeDisplayName: 'Fukidid',
      gifteeAdminLabel: 'Alexey Petrov',
      groupUrl: GROUP_URL,
    });
    expect(qaSanta.text).toContain('Alexey Petrov (Fukidid)');
    expect(qaSanta.html).toContain('Alexey Petrov (Fukidid)');

    const qaGifteeInput: S.AnonymousQaEmailInput = {
      recipientRole: 'GIFTEE',
      locale: 'en',
      groupName: 'Office',
      groupUrl: GROUP_URL,
    };
    const qaGiftee = S.renderAnonymousQaMessageEmail({
      ...qaGifteeInput,
      ...({ gifteeAdminLabel: 'Leaked Santa Label', gifteeDisplayName: 'Leaked Santa' } as object),
    });
    expect(qaGiftee.subject).not.toContain('Leaked');
    expect(qaGiftee.text).not.toContain('Leaked');
    expect(qaGiftee.html).not.toContain('Leaked');
  });
});
