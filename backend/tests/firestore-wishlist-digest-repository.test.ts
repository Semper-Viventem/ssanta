import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { FirestoreWishlistDigestRepository } from '../src/adapters/firestore-wishlist-digest-repository.js';
import { createFakeFirestore } from './support/fake-firestore.js';

const NOW = new Date('2026-12-12T15:00:00.000Z');
const PAST_1 = new Date('2026-12-12T14:40:00.000Z');
const PAST_2 = new Date('2026-12-12T14:55:00.000Z');
const FUTURE = new Date('2026-12-12T15:10:00.000Z');

function seedDrawnGroupWithDigest(
  docs: Map<string, Record<string, unknown>>,
  groupId: string,
  overrides: {
    readonly groupStatus?: string;
    readonly activeDrawId?: string | null;
    readonly digestStatus?: string;
    readonly sendAfterAt?: unknown;
    readonly santaParticipating?: boolean;
    readonly gifteeParticipating?: boolean;
    readonly wishlistUpdates?: boolean;
    readonly santaLocale?: string;
    readonly gifteeAdminLabel?: string | null;
  } = {},
) {
  const ts = Timestamp.fromDate(PAST_1);
  docs.set(`groups/${groupId}`, {
    id: groupId,
    name: `Group ${groupId}`,
    description: null,
    budgetAmount: null,
    budgetCurrency: null,
    exchangeDate: null,
    adminUid: 'uid-santa',
    memberCount: 3,
    status: overrides.groupStatus ?? 'DRAWN',
    preArchiveStatus: overrides.groupStatus === 'ARCHIVED' ? 'DRAWN' : null,
    inviteEnabled: false,
    inviteTokenHash: null,
    inviteTokenCiphertext: null,
    inviteEmailCount: 0,
    activeDrawId: overrides.activeDrawId === undefined ? 'draw-1' : overrides.activeDrawId,
    drawCount: 1,
    createdAt: ts,
    updatedAt: ts,
  });
  docs.set(`groups/${groupId}/members/uid-santa`, {
    uid: 'uid-santa',
    groupId,
    displayNameSnapshot: 'Santa Name',
    avatarUrlSnapshot: null,
    role: 'ADMIN',
    isParticipating: overrides.santaParticipating ?? true,
    joinedAt: ts,
    updatedAt: ts,
  });
  docs.set(`groups/${groupId}/members/uid-giftee`, {
    uid: 'uid-giftee',
    groupId,
    displayNameSnapshot: 'Giftee Name',
    ...(overrides.gifteeAdminLabel !== undefined ? { adminLabel: overrides.gifteeAdminLabel } : {}),
    avatarUrlSnapshot: null,
    role: 'MEMBER',
    isParticipating: overrides.gifteeParticipating ?? true,
    joinedAt: ts,
    updatedAt: ts,
  });
  docs.set('users/uid-santa', {
    email: 'santa@example.com',
    locale: overrides.santaLocale ?? 'ru',
    notificationPrefs: { wishlistUpdates: overrides.wishlistUpdates ?? true, anonymousQa: true },
  });
  docs.set(`groups/${groupId}/wishlistDigests/draw-1_uid-giftee`, {
    id: 'draw-1_uid-giftee',
    groupId,
    drawId: 'draw-1',
    gifteeUid: 'uid-giftee',
    santaUid: 'uid-santa',
    status: overrides.digestStatus ?? 'PENDING',
    changeCount: 3,
    sendAfterAt:
      overrides.sendAfterAt !== undefined ? overrides.sendAfterAt : Timestamp.fromDate(PAST_2),
    sentAt: null,
    updatedAt: ts,
  });
}

describe('FirestoreWishlistDigestRepository', () => {
  it('lists due PENDING digests ordered by sendAfterAt ASC and ignores null/future/mismatched fields', async () => {
    const fake = createFakeFirestore();
    seedDrawnGroupWithDigest(fake.docs, 'grp-later', { sendAfterAt: Timestamp.fromDate(PAST_2) });
    seedDrawnGroupWithDigest(fake.docs, 'grp-earlier', { sendAfterAt: Timestamp.fromDate(PAST_1) });
    seedDrawnGroupWithDigest(fake.docs, 'grp-future', { sendAfterAt: Timestamp.fromDate(FUTURE) });
    seedDrawnGroupWithDigest(fake.docs, 'grp-sent', {
      digestStatus: 'SENT',
      sendAfterAt: Timestamp.fromDate(PAST_1),
    });
    // Null, undefined, string, and number sendAfterAt must safely return false in FakeFirestore <=
    seedDrawnGroupWithDigest(fake.docs, 'grp-null-ts', { sendAfterAt: null });
    seedDrawnGroupWithDigest(fake.docs, 'grp-num-ts', { sendAfterAt: 12345 });
    seedDrawnGroupWithDigest(fake.docs, 'grp-str-ts', { sendAfterAt: PAST_1.toISOString() });
    fake.docs.set('groups/grp-missing-ts/wishlistDigests/draw-1_uid-giftee', {
      id: 'draw-1_uid-giftee',
      groupId: 'grp-missing-ts',
      status: 'PENDING',
    });

    const repo = new FirestoreWishlistDigestRepository(fake.client);
    const due = await repo.listDueWishlistDigests(NOW, 50);
    expect(due).toEqual([
      { groupId: 'grp-earlier', digestId: 'draw-1_uid-giftee' },
      { groupId: 'grp-later', digestId: 'draw-1_uid-giftee' },
    ]);

    const limited = await repo.listDueWishlistDigests(NOW, 1);
    expect(limited).toEqual([{ groupId: 'grp-earlier', digestId: 'draw-1_uid-giftee' }]);
  });

  it('atomically claims due digest SENT at-most-once and skips concurrent/re-debounced edits', async () => {
    const fake = createFakeFirestore();
    seedDrawnGroupWithDigest(fake.docs, 'grp-ok', {
      santaLocale: 'ru',
      gifteeAdminLabel: 'Giftee (QA)',
    });
    const repo = new FirestoreWishlistDigestRepository(fake.client);

    const first = await repo.claimDueWishlistDigest('grp-ok', 'draw-1_uid-giftee', NOW);
    expect(first).toEqual({
      outcome: 'claimed',
      payload: {
        groupId: 'grp-ok',
        digestId: 'draw-1_uid-giftee',
        groupName: 'Group grp-ok',
        gifteeDisplayName: 'Giftee Name',
        gifteeAdminLabel: 'Giftee (QA)',
        changeCount: 3,
        santaEmail: 'santa@example.com',
        santaLocale: 'ru',
        claimedAtIso: NOW.toISOString(),
      },
    });
    expect(fake.docs.get('groups/grp-ok/wishlistDigests/draw-1_uid-giftee')?.['status']).toBe(
      'SENT',
    );

    // Second sweep on same digest -> skipped (at-most-once!)
    const second = await repo.claimDueWishlistDigest('grp-ok', 'draw-1_uid-giftee', NOW);
    expect(second).toEqual({ outcome: 'skipped' });

    // Concurrent edit advancing sendAfterAt into future -> skipped without write!
    seedDrawnGroupWithDigest(fake.docs, 'grp-debounced', {
      sendAfterAt: Timestamp.fromDate(FUTURE),
    });
    const debounced = await repo.claimDueWishlistDigest('grp-debounced', 'draw-1_uid-giftee', NOW);
    expect(debounced).toEqual({ outcome: 'skipped' });
    expect(
      fake.docs.get('groups/grp-debounced/wishlistDigests/draw-1_uid-giftee')?.['status'],
    ).toBe('PENDING');
  });

  it('cancels stale, archived, superseded-draw, non-participating, and opted-out digests', async () => {
    const fake = createFakeFirestore();
    seedDrawnGroupWithDigest(fake.docs, 'grp-redraw-req', { groupStatus: 'REDRAW_REQUIRED' });
    seedDrawnGroupWithDigest(fake.docs, 'grp-archived', { groupStatus: 'ARCHIVED' });
    seedDrawnGroupWithDigest(fake.docs, 'grp-superseded', { activeDrawId: 'draw-2' });
    seedDrawnGroupWithDigest(fake.docs, 'grp-santa-out', { santaParticipating: false });
    seedDrawnGroupWithDigest(fake.docs, 'grp-opt-out', { wishlistUpdates: false });
    const repo = new FirestoreWishlistDigestRepository(fake.client);

    for (const gid of [
      'grp-redraw-req',
      'grp-archived',
      'grp-superseded',
      'grp-santa-out',
      'grp-opt-out',
    ]) {
      const res = await repo.claimDueWishlistDigest(gid, 'draw-1_uid-giftee', NOW);
      expect(res).toEqual({ outcome: 'cancelled' });
      expect(fake.docs.get(`groups/${gid}/wishlistDigests/draw-1_uid-giftee`)?.['status']).toBe(
        'CANCELLED',
      );
    }
  });
});

describe('FirestoreWishlistDigestRepository missing-entity edge cases', () => {
  it('cancels on removed/non-participating giftee, missing group, or missing santa user and skips missing digest', async () => {
    const fake = createFakeFirestore();
    seedDrawnGroupWithDigest(fake.docs, 'grp-giftee-out', { gifteeParticipating: false });
    seedDrawnGroupWithDigest(fake.docs, 'grp-giftee-removed');
    fake.docs.delete('groups/grp-giftee-removed/members/uid-giftee');
    seedDrawnGroupWithDigest(fake.docs, 'grp-missing-group');
    fake.docs.delete('groups/grp-missing-group');

    const repo = new FirestoreWishlistDigestRepository(fake.client);
    for (const gid of ['grp-giftee-out', 'grp-giftee-removed', 'grp-missing-group']) {
      const res = await repo.claimDueWishlistDigest(gid, 'draw-1_uid-giftee', NOW);
      expect(res).toEqual({ outcome: 'cancelled' });
      expect(fake.docs.get(`groups/${gid}/wishlistDigests/draw-1_uid-giftee`)?.['status']).toBe(
        'CANCELLED',
      );
    }

    const fakeMissingUser = createFakeFirestore();
    seedDrawnGroupWithDigest(fakeMissingUser.docs, 'grp-missing-santa');
    fakeMissingUser.docs.delete('users/uid-santa');
    const missingUserRepo = new FirestoreWishlistDigestRepository(fakeMissingUser.client);
    expect(
      await missingUserRepo.claimDueWishlistDigest('grp-missing-santa', 'draw-1_uid-giftee', NOW),
    ).toEqual({ outcome: 'cancelled' });
    expect(
      fakeMissingUser.docs.get('groups/grp-missing-santa/wishlistDigests/draw-1_uid-giftee')?.[
        'status'
      ],
    ).toBe('CANCELLED');

    expect(await repo.claimDueWishlistDigest('grp-giftee-out', 'missing-digest-id', NOW)).toEqual({
      outcome: 'skipped',
    });
  });
});
