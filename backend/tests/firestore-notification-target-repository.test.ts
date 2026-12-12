import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { FirestoreNotificationTargetRepository } from '../src/adapters/firestore-notification-target-repository.js';
import { createFakeFirestore } from './support/fake-firestore.js';

const NOW = new Date('2026-12-12T12:00:00.000Z');

function seedFirestoreNotificationGroup(docs: Map<string, Record<string, unknown>>): void {
  const ts = Timestamp.fromDate(NOW);
  docs.set('groups/grp-1', {
    id: 'grp-1',
    name: 'Secret Group',
    description: null,
    budgetAmount: null,
    budgetCurrency: null,
    exchangeDate: null,
    adminUid: 'uid-admin',
    memberCount: 2,
    status: 'DRAWN',
    preArchiveStatus: null,
    inviteEnabled: false,
    inviteTokenHash: null,
    inviteTokenCiphertext: null,
    inviteEmailCount: 0,
    activeDrawId: 'draw-1',
    drawCount: 1,
    createdAt: ts,
    updatedAt: ts,
  });
}

describe('FirestoreNotificationTargetRepository', () => {
  it('guards empty getAll and skips missing user docs cleanly', async () => {
    const fake = createFakeFirestore();
    const ts = Timestamp.fromDate(NOW);
    seedFirestoreNotificationGroup(fake.docs);
    const repo = new FirestoreNotificationTargetRepository(fake.client);

    const emptyCtx = await repo.findDrawNotificationContext('grp-1', 'draw-1');
    expect(emptyCtx?.recipients).toEqual([]);
    expect(fake.getGetAllCalls()).toBe(0);

    fake.docs.set('groups/grp-1/members/uid-admin', {
      uid: 'uid-admin',
      groupId: 'grp-1',
      displayNameSnapshot: 'Admin Out',
      avatarUrlSnapshot: null,
      role: 'ADMIN',
      isParticipating: false,
      joinedAt: ts,
      updatedAt: ts,
    });
    fake.docs.set('groups/grp-1/members/uid-a', {
      uid: 'uid-a',
      groupId: 'grp-1',
      displayNameSnapshot: 'Alice',
      adminLabel: 'Alice (Finance)',
      avatarUrlSnapshot: null,
      role: 'MEMBER',
      isParticipating: true,
      joinedAt: ts,
      updatedAt: ts,
    });
    fake.docs.set('groups/grp-1/members/uid-missing-user', {
      uid: 'uid-missing-user',
      groupId: 'grp-1',
      displayNameSnapshot: 'Ghost',
      avatarUrlSnapshot: null,
      role: 'MEMBER',
      isParticipating: true,
      joinedAt: ts,
      updatedAt: ts,
    });
    fake.docs.set('users/uid-a', { email: 'alice@example.com', locale: 'ru' });

    const drawCtx = await repo.findDrawNotificationContext('grp-1', 'draw-1');
    expect(drawCtx?.recipients).toEqual([
      { uid: 'uid-a', email: 'alice@example.com', locale: 'ru' },
    ]);
  });
});

describe('FirestoreNotificationTargetRepository Q&A lookups', () => {
  it('never reads Santa docs on SANTA->GIFTEE and returns gifteeDisplayName on GIFTEE->SANTA', async () => {
    const fake = createFakeFirestore();
    const ts = Timestamp.fromDate(NOW);
    seedFirestoreNotificationGroup(fake.docs);
    fake.docs.set('groups/grp-1/members/uid-a', {
      uid: 'uid-a',
      groupId: 'grp-1',
      displayNameSnapshot: 'Alice',
      adminLabel: 'Alice (Finance)',
      avatarUrlSnapshot: null,
      role: 'MEMBER',
      isParticipating: true,
      joinedAt: ts,
      updatedAt: ts,
    });
    fake.docs.set('users/uid-a', { email: 'alice@example.com', locale: 'ru' });
    fake.docs.set('groups/grp-1/qaThreads/thr-1', {
      id: 'thr-1',
      groupId: 'grp-1',
      drawId: 'draw-1',
      santaUid: 'uid-nonexistent-santa',
      gifteeUid: 'uid-a',
      status: 'ACTIVE',
      lastMessageAt: null,
      createdAt: ts,
    });
    const repo = new FirestoreNotificationTargetRepository(fake.client);

    const qaForGiftee = await repo.findQaNotificationContext('grp-1', 'thr-1', 'SANTA');
    expect(qaForGiftee).toEqual({
      recipientRole: 'GIFTEE',
      groupId: 'grp-1',
      groupName: 'Secret Group',
      recipientEmail: 'alice@example.com',
      recipientLocale: 'ru',
      anonymousQaEnabled: true,
    });

    fake.docs.set('users/uid-nonexistent-santa', {
      email: 'santa@example.com',
      locale: 'en',
      notificationPrefs: { anonymousQa: false },
    });
    const qaForSanta = await repo.findQaNotificationContext('grp-1', 'thr-1', 'GIFTEE');
    expect(qaForSanta).toEqual({
      recipientRole: 'SANTA',
      groupId: 'grp-1',
      groupName: 'Secret Group',
      recipientEmail: 'santa@example.com',
      recipientLocale: 'en',
      anonymousQaEnabled: false,
      gifteeDisplayName: 'Alice',
      gifteeAdminLabel: 'Alice (Finance)',
    });
  });
});
