import { describe, expect, it } from 'vitest';
import type { ZodTypeAny } from 'zod';
import * as S from '../src/index.js';

const TS = '2026-12-10T20:00:00.000Z';
const URL_1 = 'https://ssanta.app/invite/tok_1';
const CODE_1 = 'K9M4-X7P2';
const BUDGET = { budgetAmount: 50, budgetCurrency: 'USD', exchangeDate: '2026-12-24' };
const INV_ON = { inviteEnabled: true, hasActiveToken: true };
const INV_OFF = { inviteEnabled: false, hasActiveToken: false };
const INV_META = { ...INV_ON, inviteEmailCount: 0, inviteEmailCap: 100 };
const CUR = { uid: 'u1', role: 'ADMIN' as const, isParticipating: true };
const MEMBER = {
  ...CUR,
  displayName: 'Alice',
  adminLabel: null,
  avatarUrl: null,
  hasWishlist: true,
  joinedAt: TS,
};
const REMINDER_META = { lastSentAt: null, nextAvailableAt: null };
const BASE = { id: 'g1', name: 'Winter', status: 'OPEN' as const, ...BUDGET };
const DETAIL = {
  ...BASE,
  description: 'Rules',
  preArchiveStatus: null,
  createdAt: TS,
  updatedAt: TS,
  currentUser: CUR,
  members: [MEMBER],
  participatingCount: 1,
  activeDrawRound: null,
  invite: INV_META,
  wishlistReminder: REMINDER_META,
};

const ok = (s: ZodTypeAny, v: unknown) => expect(s.safeParse(v).success).toBe(true);
const fail = (s: ZodTypeAny, v: unknown) => expect(s.safeParse(v).success).toBe(false);
const strictOk = (s: ZodTypeAny, v: Record<string, unknown>) => {
  ok(s, v);
  fail(s, { ...v, extra: true });
};

describe('Feature 003 constants, enums, and validators', () => {
  it('exports limits, paths, pre-archive statuses, and all 16 audit event types', () => {
    expect(S.MAX_GROUP_NAME_LENGTH).toBe(100);
    expect(S.MAX_GROUP_DESCRIPTION_LENGTH).toBe(2000);
    expect(S.ISO_CURRENCY_CODE_LENGTH).toBe(3);
    expect([S.MAX_FIRESTORE_DOC_ID_LENGTH, S.MAX_INVITE_TOKEN_PARAM_LENGTH]).toEqual([128, 256]);
    expect([S.INVITE_PREVIEW_RATE_LIMIT_MAX, S.INVITE_JOIN_RATE_LIMIT_MAX]).toEqual([30, 20]);
    expect(S.GROUPS_ENDPOINT_PATH).toBe('/api/v1/groups');
    expect(S.INVITES_ENDPOINT_PATH).toBe('/api/v1/invites');
    expect(S.PRE_ARCHIVE_GROUP_STATUSES).toEqual(['OPEN', 'DRAWN', 'REDRAW_REQUIRED']);
    expect(S.AUDIT_EVENT_TYPES).toHaveLength(16);
    expect(S.AUDIT_EVENT_TYPES).toContain('WISHLIST_REMINDER_SENT');
    S.AUDIT_EVENT_TYPES.forEach((t) => ok(S.AuditEventTypeSchema, t));
    fail(S.AuditEventTypeSchema, 'UNKNOWN_EVENT');
  });

  it('validates calendar dates, budgets, and description normalization', () => {
    ['2026-12-25', '2024-02-29', '2028-02-29', '0050-06-15', '0000-02-29'].forEach((d) =>
      ok(S.IsoCalendarDateSchema, d),
    );
    const badDates = [
      '2026-02-30',
      '2025-02-29',
      '2026-02-29',
      '2026-13-01',
      '2026-00-01',
      '0001-02-29',
    ];
    badDates.forEach((d) => fail(S.IsoCalendarDateSchema, d));
    [0.01, S.MAX_BUDGET_AMOUNT].forEach((n) => expect(S.isValidBudgetAmount(n)).toBe(true));
    const badAmts = [0, -5, 10.123, S.MAX_BUDGET_AMOUNT + 0.01, Number.NaN, Infinity];
    badAmts.forEach((n) => expect(S.isValidBudgetAmount(n)).toBe(false));
    expect(S.validateBudgetPair(null, null) && S.validateBudgetPair(50, 'USD')).toBe(true);
    expect(S.validateBudgetPair(50, null) || S.validateBudgetPair(null, 'USD')).toBe(false);
    expect(S.NullableGroupDescriptionSchema.parse('   ')).toBeNull();
    expect(S.NullableGroupDescriptionSchema.parse('  Rules  ')).toBe('Rules');
    fail(S.NullableGroupDescriptionSchema, 'a'.repeat(S.MAX_GROUP_DESCRIPTION_LENGTH + 1));
  });

  it('validates strict path parameters and rejects traversal, whitespace, and control chars', () => {
    expect(S.GroupIdParamsSchema.parse({ groupId: ' g1 ' })).toEqual({ groupId: 'g1' });
    const mp = { groupId: 'g1', memberUid: 'u2' };
    expect(S.GroupMemberParamsSchema.parse(mp)).toEqual(mp);
    expect(S.InviteTokenParamsSchema.parse({ token: ' abc_1-Z ' })).toEqual({ token: 'abc_1-Z' });
    const badIds = ['', ' ', 'foo/bar', '.', '..', '__reserved__', 'a'.repeat(129)];
    [...badIds, 'a\u0000b', 'a\n', 'a\u007F'].forEach((b) => fail(S.FirestoreDocIdSchema, b));
    const badToks = ['', '  ', 'tok en', 'tok\ten', 'tok\n', 'tok\u0000en', 'a'.repeat(257)];
    badToks.forEach((b) => fail(S.InviteTokenParamsSchema, { token: b }));
    fail(S.GroupIdParamsSchema, { groupId: 'g1', extra: true });
    fail(S.InviteTokenParamsSchema, { token: 'validTok', extra: 1 });
  });
});

describe('Group, invite, and member contracts', () => {
  it('validates CreateGroup, UpdateGroup, and DeleteGroup requests', () => {
    const created = S.CreateGroupRequestSchema.parse({ name: ' Office ', description: '  ' });
    expect(created).toEqual({ name: 'Office', description: null, isParticipating: true });
    [
      { name: 'T', budgetAmount: 50 },
      { name: 'T', budgetAmount: 50, budgetCurrency: 'usd' },
      { name: 'T', budgetAmount: 50, budgetCurrency: 'US' },
      { name: 'T', extra: 1 },
    ].forEach((b) => fail(S.CreateGroupRequestSchema, b));
    expect(S.UpdateGroupRequestSchema.parse({ budgetAmount: 75 })).toEqual({ budgetAmount: 75 });
    const clear = { budgetAmount: null, budgetCurrency: null };
    expect(S.UpdateGroupRequestSchema.parse(clear)).toEqual(clear);
    [{}, { budgetAmount: 50, budgetCurrency: null }].forEach((b) =>
      fail(S.UpdateGroupRequestSchema, b),
    );
    ok(S.DeleteGroupRequestSchema, { confirmDelete: true });
    fail(S.DeleteGroupRequestSchema, { confirmDelete: false });
  });

  it('validates group, invite, and member DTOs with .strict()', () => {
    const sum = {
      ...BASE,
      role: 'ADMIN',
      isParticipating: true,
      memberCount: 1,
      hasActiveAssignment: false,
    };
    const prevBase = {
      ...BUDGET,
      groupId: 'g1',
      name: 'W',
      organizerDisplayName: 'A',
      description: null,
    };
    const prev = {
      ...prevBase,
      status: 'OPEN',
      inviteEnabled: true,
      alreadyMember: false,
      canJoin: true,
    };
    const tokNull = { inviteToken: null, inviteUrl: null, inviteCode: null };
    const arch = { id: 'g1', status: 'ARCHIVED', preArchiveStatus: 'OPEN', updatedAt: TS };
    const cnt = { groupId: 'g1', status: 'OPEN', participatingCount: 3, removedExclusionsCount: 0 };
    const createRes = { group: DETAIL, inviteToken: 't1', inviteUrl: URL_1, inviteCode: CODE_1 };
    const rot = {
      inviteToken: 't2',
      inviteUrl: URL_1,
      inviteCode: CODE_1,
      inviteEnabled: false,
      rotatedAt: TS,
    };
    const updInv = { groupId: 'g1', status: 'REDRAW_REQUIRED', ...INV_ON, ...tokNull };
    strictOk(S.ListGroupsResponseSchema, { groups: [sum] });
    strictOk(S.GroupDetailSchema, DETAIL);
    strictOk(S.CreateGroupResponseSchema, createRes);
    fail(S.CreateGroupResponseSchema, { ...createRes, inviteCode: null });
    fail(S.CreateGroupResponseSchema, { ...createRes, inviteCode: 'K9M4X7P2' });
    strictOk(S.ArchiveGroupResponseSchema, arch);
    strictOk(S.UnarchiveGroupResponseSchema, { ...arch, status: 'OPEN', preArchiveStatus: null });
    strictOk(S.InviteCredentialsSchema, { ...INV_META, ...tokNull });
    strictOk(S.InviteCredentialsSchema, {
      ...INV_META,
      inviteToken: 't1',
      inviteUrl: URL_1,
      inviteCode: CODE_1,
    });
    fail(S.InviteCredentialsSchema, { ...INV_META, ...tokNull, inviteCode: '0000-0000' });
    strictOk(S.InvitePreviewSchema, prev);
    strictOk(S.JoinGroupResponseSchema, { groupId: 'g1', joined: true, alreadyMember: false });
    strictOk(S.RotateInviteResponseSchema, rot);
    fail(S.RotateInviteResponseSchema, { ...rot, inviteCode: null });
    fail(S.RotateInviteResponseSchema, { ...rot, inviteCode: 'BAD' });
    strictOk(S.RevokeInviteResponseSchema, { groupId: 'g1', ...INV_OFF });
    strictOk(S.UpdateInviteSettingsRequestSchema, {
      inviteEnabled: true,
      confirmRedrawRequired: true,
    });
    strictOk(S.UpdateInviteSettingsResponseSchema, updInv);
    strictOk(S.UpdateInviteSettingsResponseSchema, {
      ...updInv,
      inviteToken: 't2',
      inviteUrl: URL_1,
      inviteCode: CODE_1,
    });
    fail(S.UpdateInviteSettingsResponseSchema, { ...updInv, inviteCode: 'BAD' });
    strictOk(S.GroupMemberSchema, MEMBER);
    strictOk(S.RemoveMemberRequestSchema, { confirmRedrawRequired: true });
    strictOk(S.RemoveMemberResponseSchema, { ...cnt, removedUid: 'u2' });
    strictOk(S.UpdateAdminParticipationRequestSchema, { isParticipating: false });
    strictOk(S.UpdateAdminParticipationResponseSchema, { ...cnt, isParticipating: false });
  });
});

describe('Feature 010 hasWishlist and wishlistReminder contracts', () => {
  it('validates nullable boolean hasWishlist and GroupWishlistReminderMetaSchema strictly', () => {
    strictOk(S.GroupMemberSchema, MEMBER);
    strictOk(S.GroupMemberSchema, { ...MEMBER, hasWishlist: false });
    strictOk(S.GroupMemberSchema, { ...MEMBER, hasWishlist: null });
    fail(S.GroupMemberSchema, { ...MEMBER, hasWishlist: undefined });
    fail(S.GroupMemberSchema, { ...MEMBER, hasWishlist: 'yes' });
    strictOk(S.GroupWishlistReminderMetaSchema, REMINDER_META);
    strictOk(S.GroupWishlistReminderMetaSchema, { lastSentAt: TS, nextAvailableAt: TS });
    fail(S.GroupWishlistReminderMetaSchema, { lastSentAt: 'bad', nextAvailableAt: null });
    strictOk(S.GroupDetailSchema, { ...DETAIL, wishlistReminder: null });
    strictOk(S.GroupDetailSchema, {
      ...DETAIL,
      wishlistReminder: { lastSentAt: TS, nextAvailableAt: TS },
    });
    fail(S.GroupDetailSchema, { ...DETAIL, wishlistReminder: undefined });
  });
});
