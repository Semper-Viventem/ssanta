import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { FirestoreDrawRepository } from '../src/adapters/firestore-draw-repository.js';
import { FirestoreGroupRepository } from '../src/adapters/firestore-group-repository.js';
import { FirestoreQaRepository } from '../src/adapters/firestore-qa-repository.js';
import { encodeQaCursor } from '../src/application/qa-cursor.js';
import { createFakeFirestore, type FakeDocRef, type FakeQuery } from './support/fake-firestore.js';

const C = S.FIRESTORE_COLLECTIONS;
const [T1, T2, T3, T4] = [
  new Date('2026-12-01T10:00:00.000Z'),
  new Date('2026-12-02T10:00:00.000Z'),
  new Date('2026-12-03T10:00:00.000Z'),
  new Date('2026-12-04T10:00:00.000Z'),
];
const makeRnd = (seed = 55): S.RandomIntFn => {
  let s = seed >>> 0;
  return (max) => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s % max);
};
const errOf = (p: Promise<unknown>, w: Record<string, unknown>) =>
  expect(p).rejects.toMatchObject(w);

function createRepos() {
  const fake = createFakeFirestore();
  return {
    fake,
    groupRepo: new FirestoreGroupRepository<FakeDocRef, FakeQuery>(fake.client),
    drawRepo: new FirestoreDrawRepository<FakeDocRef, FakeQuery>(fake.client),
    qaRepo: new FirestoreQaRepository<FakeDocRef, FakeQuery>(fake.client),
  };
}

async function seedGroup(
  groupRepo: FirestoreGroupRepository<FakeDocRef, FakeQuery>,
  gid = 'grp-1',
  isParticipating = true,
) {
  await groupRepo.createGroup({
    groupId: gid,
    name: 'Holiday',
    description: null,
    budgetAmount: 50,
    budgetCurrency: 'USD',
    exchangeDate: '2026-12-25',
    admin: { uid: 'uid-alice', displayName: 'Alice', avatarUrl: 'https://a.test/a.png' },
    isParticipating,
    generateInvite: () => ({
      tokenHash: `tok-${gid}`,
      tokenCiphertext: 'v1.iv.tag.t',
      codeHash: `code-${gid}`,
      codeCiphertext: 'v1.iv.tag.c',
    }),
    now: T1,
  });
  for (const [uid, displayName] of [
    ['uid-bob', 'Bob'],
    ['uid-carol', 'Carol'],
    ['uid-dave', 'Dave'],
  ] as const) {
    await groupRepo.joinGroupByTokenHash(`tok-${gid}`, { uid, displayName, avatarUrl: null }, T1);
  }
}

describe('FirestoreQaRepository — dual-thread listing & zero Santa identity leakage', () => {
  it('enforces lifecycle states, non-participating Admin 403, ARCHIVED & post-Re-Draw scoping', async () => {
    const { groupRepo, drawRepo, qaRepo } = createRepos();
    await seedGroup(groupRepo);
    await errOf(qaRepo.listQaThreads('missing', 'uid-alice'), { statusCode: 404 });
    await errOf(qaRepo.listQaThreads('grp-1', 'uid-outsider'), { statusCode: 403 });
    expect(await qaRepo.listQaThreads('grp-1', 'uid-alice')).toEqual({
      asSanta: null,
      asGiftee: null,
    });

    await drawRepo.executeDraw('grp-1', 'uid-alice', makeRnd(13), T2);
    const r1Threads = await qaRepo.listQaThreads('grp-1', 'uid-alice');
    expect(r1Threads.asSanta).toMatchObject({
      role: 'SANTA',
      status: 'ACTIVE',
      lastMessageAt: null,
    });
    expect(r1Threads.asGiftee).toEqual({
      threadId: expect.any(String),
      role: 'GIFTEE',
      counterpartAliasKey: 'qa.yourSecretSanta',
      status: 'ACTIVE',
      lastMessageAt: null,
    });
    expect(Object.keys(r1Threads.asGiftee!).sort()).toEqual([
      'counterpartAliasKey',
      'lastMessageAt',
      'role',
      'status',
      'threadId',
    ]);
    expect(r1Threads.asSanta!.threadId).not.toBe(r1Threads.asGiftee!.threadId);

    await groupRepo.archiveGroup('grp-1', 'uid-alice', T3);
    const archivedThreads = await qaRepo.listQaThreads('grp-1', 'uid-alice');
    expect([archivedThreads.asSanta?.status, archivedThreads.asGiftee?.status]).toEqual([
      'ARCHIVED',
      'ARCHIVED',
    ]);
    await groupRepo.unarchiveGroup('grp-1', 'uid-alice', T3);

    await drawRepo.executeRedraw('grp-1', 'uid-alice', makeRnd(29), T4);
    const r2Threads = await qaRepo.listQaThreads('grp-1', 'uid-alice');
    expect(r2Threads.asSanta!.threadId).not.toBe(r1Threads.asSanta!.threadId);
    expect(r2Threads.asGiftee!.threadId).not.toBe(r1Threads.asGiftee!.threadId);
    await errOf(
      qaRepo.listQaMessages('grp-1', 'uid-alice', r1Threads.asSanta!.threadId, { limit: 10 }),
      {
        statusCode: 404,
      },
    );
    await errOf(
      qaRepo.sendQaMessage('grp-1', 'uid-alice', r1Threads.asSanta!.threadId, 'Old', T4),
      {
        statusCode: 404,
      },
    );

    await groupRepo.updateAdminParticipation('grp-1', 'uid-alice', false, true, T4);
    await errOf(qaRepo.listQaThreads('grp-1', 'uid-alice'), { statusCode: 403 });
    expect(await qaRepo.listQaThreads('grp-1', 'uid-bob')).toEqual({
      asSanta: null,
      asGiftee: null,
    });
    await groupRepo.archiveGroup('grp-1', 'uid-alice', T4);
    expect(await qaRepo.listQaThreads('grp-1', 'uid-bob')).toEqual({
      asSanta: null,
      asGiftee: null,
    });
  });
});

describe('FirestoreQaRepository — pagination, same-timestamp __name__ ASC & auth-before-cursor', () => {
  it('paginates deterministically with same-timestamp tie-breaking and blocks cursor/thread oracles', async () => {
    const { fake, groupRepo, drawRepo, qaRepo } = createRepos();
    await seedGroup(groupRepo);
    await drawRepo.executeDraw('grp-1', 'uid-alice', makeRnd(21), T1);
    const aliceTh = await qaRepo.listQaThreads('grp-1', 'uid-alice');
    const tid = aliceTh.asSanta!.threadId;
    const gifteeUid = aliceTh.asSanta!.giftee.uid;
    const otherTid = (await qaRepo.listQaThreads('grp-1', gifteeUid)).asSanta!.threadId;
    const thirdUid = ['uid-bob', 'uid-carol', 'uid-dave'].find((u) => u !== gifteeUid)!;

    const msgBase = `${C.groups}/grp-1/${C.qaThreads}/${tid}/${C.messages}`;
    const sameTs = Timestamp.fromDate(T2);
    fake.docs.set(`${msgBase}/msg-b`, {
      id: 'msg-b',
      senderRole: 'GIFTEE',
      body: 'B',
      createdAt: sameTs,
    });
    fake.docs.set(`${msgBase}/msg-a`, {
      id: 'msg-a',
      senderRole: 'SANTA',
      body: 'A',
      createdAt: sameTs,
    });
    fake.docs.set(`${msgBase}/msg-c`, {
      id: 'msg-c',
      senderRole: 'SANTA',
      body: 'C',
      createdAt: sameTs,
    });
    fake.docs.set(`${msgBase}/msg-d`, {
      id: 'msg-d',
      senderRole: 'GIFTEE',
      body: 'D',
      createdAt: Timestamp.fromDate(T3),
    });
    fake.docs.set(`${C.groups}/grp-1/${C.qaThreads}/${otherTid}/${C.messages}/cross-1`, {
      id: 'cross-1',
      senderRole: 'SANTA',
      body: 'Other',
      createdAt: sameTs,
    });

    const p1 = await qaRepo.listQaMessages('grp-1', 'uid-alice', tid, { limit: 2 });
    expect(p1.messages.map((m) => [m.id, m.isOwnMessage])).toEqual([
      ['msg-a', true],
      ['msg-b', false],
    ]);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await qaRepo.listQaMessages('grp-1', 'uid-alice', tid, {
      limit: 2,
      cursor: p1.nextCursor!,
    });
    expect(p2.messages.map((m) => m.id)).toEqual(['msg-c', 'msg-d']);
    expect(p2.nextCursor).toBeNull();

    await errOf(
      qaRepo.listQaMessages('grp-1', 'uid-alice', tid, {
        limit: 10,
        cursor: encodeQaCursor('cross-1'),
      }),
      { statusCode: 400, code: 'VALIDATION_ERROR', messageKey: 'errors.invalidPaginationCursor' },
    );
    await errOf(
      qaRepo.listQaMessages('grp-1', 'uid-alice', tid, { limit: 10, cursor: 'bm90LWpzb24' }),
      { statusCode: 400, code: 'VALIDATION_ERROR', messageKey: 'errors.invalidPaginationCursor' },
    );
    await errOf(
      qaRepo.listQaMessages('grp-1', thirdUid, tid, { limit: 10, cursor: 'bm90LWpzb24' }),
      { statusCode: 404, code: 'NOT_FOUND' },
    );
  });
});

describe('FirestoreQaRepository — atomic sendQaMessage, zero senderUid & gate ordering', () => {
  it('stores messages without senderUid, updates lastMessageAt, and enforces 404 before 409', async () => {
    const { fake, groupRepo, drawRepo, qaRepo } = createRepos();
    await seedGroup(groupRepo);
    await drawRepo.executeDraw('grp-1', 'uid-alice', makeRnd(31), T1);
    const aliceTh = await qaRepo.listQaThreads('grp-1', 'uid-alice');
    const aliceTid = aliceTh.asSanta!.threadId;
    const gifteeUid = aliceTh.asSanta!.giftee.uid;
    const bobTh = await qaRepo.listQaThreads('grp-1', 'uid-bob');
    const bobTid = bobTh.asSanta!.threadId;

    const sent = await qaRepo.sendQaMessage('grp-1', 'uid-alice', aliceTid, 'Favorite color?', T2);
    expect(sent).toMatchObject({
      senderRole: 'SANTA',
      isOwnMessage: true,
      body: 'Favorite color?',
      createdAt: T2.toISOString(),
    });
    const storedMsg = fake.docs.get(
      `${C.groups}/grp-1/${C.qaThreads}/${aliceTid}/${C.messages}/${sent.id}`,
    )!;
    expect('senderUid' in storedMsg).toBe(false);
    expect(storedMsg['senderRole']).toBe('SANTA');
    const updatedThread = fake.docs.get(`${C.groups}/grp-1/${C.qaThreads}/${aliceTid}`)!;
    expect((updatedThread['lastMessageAt'] as Timestamp).toDate().toISOString()).toBe(
      T2.toISOString(),
    );
    expect('updatedAt' in updatedThread).toBe(false);
    expect(Object.keys(updatedThread).sort()).toEqual([
      'createdAt',
      'drawId',
      'gifteeUid',
      'groupId',
      'id',
      'lastMessageAt',
      'santaUid',
      'status',
    ]);

    const reply = await qaRepo.sendQaMessage('grp-1', gifteeUid, aliceTid, 'Forest green!', T3);
    expect([reply.senderRole, reply.isOwnMessage]).toEqual(['GIFTEE', true]);

    await groupRepo.updateAdminParticipation('grp-1', 'uid-alice', false, true, T3);
    await errOf(qaRepo.listQaMessages('grp-1', 'uid-alice', aliceTid, { limit: 10 }), {
      statusCode: 404,
    });
    await errOf(qaRepo.sendQaMessage('grp-1', 'uid-alice', aliceTid, 'Opted out', T4), {
      statusCode: 404,
    });
    await errOf(qaRepo.sendQaMessage('grp-1', 'uid-alice', bobTid, 'Non-pair admin', T4), {
      statusCode: 404,
    });

    const pausedPage = await qaRepo.listQaMessages('grp-1', 'uid-bob', bobTid, { limit: 10 });
    expect(pausedPage.status).toBe('PAUSED');
    await errOf(qaRepo.sendQaMessage('grp-1', 'uid-bob', bobTid, 'While paused', T4), {
      statusCode: 409,
      code: 'CONFLICT',
      messageKey: 'errors.qaThreadPaused',
    });

    await groupRepo.archiveGroup('grp-1', 'uid-alice', T4);
    expect((await qaRepo.listQaMessages('grp-1', 'uid-bob', bobTid, { limit: 10 })).status).toBe(
      'ARCHIVED',
    );
    await errOf(qaRepo.sendQaMessage('grp-1', 'uid-bob', bobTid, 'While archived', T4), {
      statusCode: 409,
      code: 'GROUP_ARCHIVED',
    });
    await errOf(qaRepo.sendQaMessage('grp-1', 'uid-alice', bobTid, 'Non-pair in archived', T4), {
      statusCode: 404,
    });
  });
});
