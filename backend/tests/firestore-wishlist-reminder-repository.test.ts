import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { FirestoreWishlistReminderRepository } from '../src/adapters/firestore-wishlist-reminder-repository.js';
import { createFakeFirestore } from './support/fake-firestore.js';

const C = S.FIRESTORE_COLLECTIONS;
const T0 = new Date('2026-12-10T10:00:00.000Z');
const T_BEFORE_COOLDOWN = new Date(T0.getTime() + S.WISHLIST_REMINDER_COOLDOWN_MS - 1000);
const T_AT_COOLDOWN = new Date(T0.getTime() + S.WISHLIST_REMINDER_COOLDOWN_MS);
const T_LATER = new Date(T0.getTime() + S.WISHLIST_REMINDER_COOLDOWN_MS + 60_000);
const TS0 = Timestamp.fromDate(T0);

function seedGroup(
  docs: Map<string, Record<string, unknown>>,
  overrides: Record<string, unknown> = {},
) {
  docs.set(`${C.groups}/grp-1`, {
    id: 'grp-1',
    name: 'Winter Office',
    description: null,
    budgetAmount: 50,
    budgetCurrency: 'USD',
    exchangeDate: '2026-12-25',
    adminUid: 'uid-admin',
    memberCount: 4,
    status: 'OPEN',
    preArchiveStatus: null,
    inviteEnabled: true,
    inviteTokenHash: 'tok',
    inviteTokenCiphertext: 'ct',
    inviteCodeHash: 'code',
    inviteCodeCiphertext: 'code-ct',
    inviteEmailCount: 0,
    activeDrawId: null,
    drawCount: 0,
    wishlistReminderLastSentAt: null,
    createdAt: TS0,
    updatedAt: TS0,
    ...overrides,
  });
  const seedMember = (uid: string, role: S.MemberRole, isParticipating: boolean) => {
    docs.set(`${C.groups}/grp-1/${C.members}/${uid}`, {
      uid,
      groupId: 'grp-1',
      displayNameSnapshot: `User ${uid}`,
      adminLabel: null,
      avatarUrlSnapshot: null,
      role,
      isParticipating,
      joinedAt: TS0,
      updatedAt: TS0,
    });
  };
  seedMember('uid-admin', 'ADMIN', false);
  seedMember('uid-bob', 'MEMBER', true);
  seedMember('uid-carol', 'MEMBER', true);
  seedMember('uid-dave', 'MEMBER', true);
}

function getAuditEvents(docs: Map<string, Record<string, unknown>>, gid = 'grp-1') {
  return [...docs.entries()]
    .filter(([path]) => path.startsWith(`${C.groups}/${gid}/${C.auditEvents}/`))
    .map(([, data]) => data);
}

describe('FirestoreWishlistReminderRepository — claim transaction & check order', () => {
  it('enforces 404 -> 403 -> 409 ARCHIVED -> 429 cooldown check order and works in OPEN/DRAWN/REDRAW_REQUIRED', async () => {
    const fake = createFakeFirestore();
    seedGroup(fake.docs, { status: 'ARCHIVED', preArchiveStatus: 'OPEN' });
    const repo = new FirestoreWishlistReminderRepository(fake.client);

    await expect(repo.claimWishlistReminderBatch('missing', 'uid-admin', T0)).rejects.toMatchObject(
      { statusCode: 404, code: 'NOT_FOUND' },
    );
    await expect(repo.claimWishlistReminderBatch('grp-1', 'uid-bob', T0)).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });
    await expect(
      repo.claimWishlistReminderBatch('grp-1', 'uid-outsider', T0),
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
    await expect(repo.claimWishlistReminderBatch('grp-1', 'uid-admin', T0)).rejects.toMatchObject({
      statusCode: 409,
      code: 'GROUP_ARCHIVED',
    });

    for (const status of ['OPEN', 'DRAWN', 'REDRAW_REQUIRED'] as const) {
      fake.docs.set(`${C.groups}/grp-1`, {
        ...fake.docs.get(`${C.groups}/grp-1`),
        status,
        wishlistReminderLastSentAt: null,
      });
      const res = await repo.claimWishlistReminderBatch('grp-1', 'uid-admin', T0);
      expect(res.outcome).toBe('claimed');
    }
  });

  it('claims only participating members without published wishlists, enforces 24h boundary & logs zero-PII audit', async () => {
    const fake = createFakeFirestore();
    seedGroup(fake.docs);
    fake.docs.set(`${C.groups}/grp-1/${C.wishlists}/uid-bob`, {
      uid: 'uid-bob',
      groupId: 'grp-1',
      visibility: 'SANTA_ONLY',
      items: [{ id: '1', title: 'Book' }],
      updatedAt: TS0,
    });
    fake.docs.set(`${C.groups}/grp-1/${C.wishlists}/uid-carol`, {
      uid: 'uid-carol',
      groupId: 'grp-1',
      visibility: 'EVERYONE',
      items: [],
      updatedAt: TS0,
    });
    const repo = new FirestoreWishlistReminderRepository(fake.client);

    const claimed = await repo.claimWishlistReminderBatch('grp-1', 'uid-admin', T0);
    expect(claimed).toMatchObject({
      outcome: 'claimed',
      groupId: 'grp-1',
      groupName: 'Winter Office',
      previousLastSentAt: null,
      stampedAtIso: T0.toISOString(),
      nextAvailableAt: T_AT_COOLDOWN.toISOString(),
    });
    if (claimed.outcome === 'claimed') {
      expect([...claimed.missingUids].sort()).toEqual(['uid-carol', 'uid-dave']);
    }

    const audits = getAuditEvents(fake.docs);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      type: 'WISHLIST_REMINDER_SENT',
      actorUid: 'uid-admin',
      metadata: { recipientCount: 2 },
    });
    expect(JSON.stringify(audits[0])).not.toContain('uid-carol');
    expect(JSON.stringify(audits[0])).not.toContain('uid-dave');

    await expect(
      repo.claimWishlistReminderBatch('grp-1', 'uid-admin', T_BEFORE_COOLDOWN),
    ).rejects.toMatchObject({
      statusCode: 429,
      code: 'WISHLIST_REMINDER_COOLDOWN',
      messageKey: 'errors.wishlistReminderCooldown',
      retryAfterSeconds: 1,
      details: { nextAvailableAt: T_AT_COOLDOWN.toISOString() },
    });

    const afterCooldown = await repo.claimWishlistReminderBatch(
      'grp-1',
      'uid-admin',
      T_AT_COOLDOWN,
    );
    expect(afterCooldown).toMatchObject({
      outcome: 'claimed',
      previousLastSentAt: T0.toISOString(),
      stampedAtIso: T_AT_COOLDOWN.toISOString(),
    });
  });
});

describe('FirestoreWishlistReminderRepository — participating admin eligibility', () => {
  it('includes a participating admin without a wishlist in missingUids', async () => {
    const fake = createFakeFirestore();
    seedGroup(fake.docs);
    fake.docs.set(`${C.groups}/grp-1/${C.members}/uid-admin`, {
      ...fake.docs.get(`${C.groups}/grp-1/${C.members}/uid-admin`),
      isParticipating: true,
    });
    const repo = new FirestoreWishlistReminderRepository(fake.client);

    const claimed = await repo.claimWishlistReminderBatch('grp-1', 'uid-admin', T0);
    expect(claimed.outcome).toBe('claimed');
    if (claimed.outcome === 'claimed') {
      expect([...claimed.missingUids].sort()).toEqual([
        'uid-admin',
        'uid-bob',
        'uid-carol',
        'uid-dave',
      ]);
    }
  });
});

describe('FirestoreWishlistReminderRepository — zero-missing no-op', () => {
  it('returns no_missing_wishlists with zero writes and zero audit events when all participants are ready', async () => {
    const fake = createFakeFirestore();
    seedGroup(fake.docs);
    for (const uid of ['uid-bob', 'uid-carol', 'uid-dave']) {
      fake.docs.set(`${C.groups}/grp-1/${C.wishlists}/${uid}`, {
        uid,
        groupId: 'grp-1',
        visibility: 'SANTA_ONLY',
        items: [{ id: '1', title: 'Idea' }],
        updatedAt: TS0,
      });
    }
    const repo = new FirestoreWishlistReminderRepository(fake.client);

    const res = await repo.claimWishlistReminderBatch('grp-1', 'uid-admin', T0);
    expect(res).toEqual({
      outcome: 'no_missing_wishlists',
      lastSentAt: null,
      nextAvailableAt: null,
    });
    expect(fake.docs.get(`${C.groups}/grp-1`)?.['wishlistReminderLastSentAt']).toBeNull();
    expect(getAuditEvents(fake.docs)).toHaveLength(0);
  });
});

describe('FirestoreWishlistReminderRepository — recipient lookup & conditional rollback', () => {
  it('resolves normalized recipient emails and locales via getAll and skips invalid/missing users', async () => {
    const fake = createFakeFirestore();
    fake.docs.set(`${C.users}/u1`, { email: '  BOB@Example.COM  ', locale: 'ru' });
    fake.docs.set(`${C.users}/u2`, { email: 'carol@example.com', locale: 'invalid-locale' });
    fake.docs.set(`${C.users}/u3`, { email: 'not-an-email', locale: 'en' });
    const repo = new FirestoreWishlistReminderRepository(fake.client);

    expect(await repo.resolveReminderRecipients([])).toEqual([]);
    expect(fake.getGetAllCalls()).toBe(0);

    const resolved = await repo.resolveReminderRecipients(['u1', 'u2', 'u3', 'u-missing']);
    expect(fake.getGetAllCalls()).toBe(1);
    expect(resolved).toEqual([
      { uid: 'u1', email: 'bob@example.com', locale: 'ru' },
      { uid: 'u2', email: 'carol@example.com', locale: 'en' },
    ]);
  });

  it('conditionally rolls back wishlistReminderLastSentAt only when stored stamp still matches', async () => {
    const fake = createFakeFirestore();
    seedGroup(fake.docs);
    const repo = new FirestoreWishlistReminderRepository(fake.client);

    const c1 = await repo.claimWishlistReminderBatch('grp-1', 'uid-admin', T0);
    expect(c1.outcome).toBe('claimed');
    await repo.rollbackWishlistReminderClaim('grp-1', T0.toISOString(), null, T0);
    expect(fake.docs.get(`${C.groups}/grp-1`)?.['wishlistReminderLastSentAt']).toBeNull();

    await repo.claimWishlistReminderBatch('grp-1', 'uid-admin', T0);
    await repo.claimWishlistReminderBatch('grp-1', 'uid-admin', T_AT_COOLDOWN);
    await repo.rollbackWishlistReminderClaim('grp-1', T0.toISOString(), null, T_LATER);
    const storedAfterMismatch = fake.docs.get(`${C.groups}/grp-1`)?.[
      'wishlistReminderLastSentAt'
    ] as Timestamp;
    expect(storedAfterMismatch.toDate().toISOString()).toBe(T_AT_COOLDOWN.toISOString());

    await repo.rollbackWishlistReminderClaim(
      'grp-1',
      T_AT_COOLDOWN.toISOString(),
      T0.toISOString(),
      T_LATER,
    );
    const storedAfterRestore = fake.docs.get(`${C.groups}/grp-1`)?.[
      'wishlistReminderLastSentAt'
    ] as Timestamp;
    expect(storedAfterRestore.toDate().toISOString()).toBe(T0.toISOString());
    await expect(
      repo.rollbackWishlistReminderClaim('missing', T0.toISOString(), null, T_LATER),
    ).resolves.toBeUndefined();
  });
});
