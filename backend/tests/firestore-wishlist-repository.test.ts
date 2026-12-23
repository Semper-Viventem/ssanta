import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { FirestoreDrawRepository } from '../src/adapters/firestore-draw-repository.js';
import { FirestoreGroupRepository } from '../src/adapters/firestore-group-repository.js';
import { FirestoreWishlistRepository } from '../src/adapters/firestore-wishlist-repository.js';
import { createFakeFirestore, type FakeDocRef, type FakeQuery } from './support/fake-firestore.js';

const C = S.FIRESTORE_COLLECTIONS;
const [T1, T2, T3, T4, T5] = [
  new Date('2026-12-01T10:00:00.000Z'),
  new Date('2026-12-02T10:00:00.000Z'),
  new Date('2026-12-02T10:05:00.000Z'),
  new Date('2026-12-03T10:00:00.000Z'),
  new Date('2026-12-04T10:00:00.000Z'),
];
const MS_PER_MINUTE = 60_000;
const makeRnd = (seed = 42): S.RandomIntFn => {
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
    wishlistRepo: new FirestoreWishlistRepository<FakeDocRef, FakeQuery>(fake.client),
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

const mkItem = (
  overrides: Partial<S.NormalizedWishlistItemInput> & { title: string },
): S.NormalizedWishlistItemInput => ({
  title: overrides.title,
  url: overrides.url ?? null,
  notes: overrides.notes ?? null,
  approxPrice: overrides.approxPrice ?? null,
  currency: overrides.currency ?? null,
  ...(overrides.id !== undefined ? { id: overrides.id } : {}),
});

describe('FirestoreWishlistRepository — item persistence, timestamps & A-6 draft hiding', () => {
  it('preserves item id/createdAt, updates updatedAt only on change, and handles A-6 Admin toggle', async () => {
    const { fake, groupRepo, wishlistRepo } = createRepos();
    await seedGroup(groupRepo);
    await errOf(wishlistRepo.listWishlists('missing', 'uid-alice'), { statusCode: 404 });
    await errOf(wishlistRepo.listWishlists('grp-1', 'uid-outsider'), { statusCode: 403 });

    const saved1 = await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-alice',
      { visibility: 'EVERYONE', items: [mkItem({ title: 'Kettle' }), mkItem({ title: 'Mug' })] },
      T1,
    );
    const [itemA, itemB] = saved1.wishlist.items;
    expect(itemA!.id).not.toBe(itemB!.id);

    const saved2 = await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-alice',
      {
        visibility: 'EVERYONE',
        items: [
          mkItem({ id: itemA!.id, title: 'Kettle' }),
          mkItem({ id: itemB!.id, title: 'Ceramic Mug', approxPrice: 18, currency: 'USD' }),
          mkItem({ id: 'unrecognized-id', title: 'Socks' }),
        ],
      },
      T2,
    );
    const stored = fake.docs.get(`${C.groups}/grp-1/${C.wishlists}/uid-alice`);
    const storedItems = stored?.['items'] as Array<{
      id: string;
      createdAt: Timestamp;
      updatedAt: Timestamp;
    }>;
    expect(saved2.wishlist.items[0]!.id).toBe(itemA!.id);
    expect(storedItems[0]!.createdAt.toDate().toISOString()).toBe(T1.toISOString());
    expect(storedItems[0]!.updatedAt.toDate().toISOString()).toBe(T1.toISOString());
    expect(storedItems[1]!.createdAt.toDate().toISOString()).toBe(T1.toISOString());
    expect(storedItems[1]!.updatedAt.toDate().toISOString()).toBe(T2.toISOString());
    expect(saved2.wishlist.items[2]!.id).not.toBe('unrecognized-id');
    expect(storedItems[2]!.createdAt.toDate().toISOString()).toBe(T2.toISOString());

    await groupRepo.updateAdminParticipation('grp-1', 'uid-alice', false, false, T3);
    await errOf(
      wishlistRepo.putMyWishlist('grp-1', 'uid-alice', { visibility: 'SANTA_ONLY', items: [] }, T3),
      { statusCode: 403 },
    );
    const adminHidden = await wishlistRepo.listWishlists('grp-1', 'uid-alice');
    expect(adminHidden.ownWishlist).toBeNull();
    const bobView = await wishlistRepo.listWishlists('grp-1', 'uid-bob');
    expect(bobView.otherWishlists.some((w) => w.owner.uid === 'uid-alice')).toBe(false);

    await groupRepo.updateAdminParticipation('grp-1', 'uid-alice', true, false, T4);
    const adminRestored = await wishlistRepo.listWishlists('grp-1', 'uid-alice');
    expect(adminRestored.ownWishlist?.items).toHaveLength(3);
  });
});

describe('FirestoreWishlistRepository — SANTA_ONLY visibility, Re-Draw transfer & Draw interop', () => {
  it('enforces SANTA_ONLY filtering across Draw, Re-Draw, ARCHIVED & getMyAssignment summary', async () => {
    const { fake, groupRepo, drawRepo, wishlistRepo } = createRepos();
    await seedGroup(groupRepo);
    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      { visibility: 'SANTA_ONLY', items: [mkItem({ title: 'Bob Secret' })] },
      T1,
    );
    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-carol',
      { visibility: 'EVERYONE', items: [mkItem({ title: 'Carol Public' })] },
      T1,
    );

    const openAlice = await wishlistRepo.listWishlists('grp-1', 'uid-alice');
    expect(openAlice.otherWishlists.map((w) => w.owner.uid)).toEqual(['uid-carol']);

    const round1 = await drawRepo.executeDraw('grp-1', 'uid-alice', makeRnd(11), T2);
    const r1Assigns = [...fake.docs.entries()]
      .filter(([p]) =>
        p.startsWith(`${C.groups}/grp-1/${C.draws}/${round1.drawId}/${C.assignments}/`),
      )
      .map(([, d]) => ({ giverUid: String(d['giverUid']), receiverUid: String(d['receiverUid']) }));
    const r1BobSanta = r1Assigns.find((a) => a.receiverUid === 'uid-bob')!.giverUid;
    const r1Other = r1Assigns.find(
      (a) => a.giverUid !== r1BobSanta && a.giverUid !== 'uid-bob',
    )!.giverUid;

    const santaR1 = await wishlistRepo.listWishlists('grp-1', r1BobSanta);
    expect(santaR1.otherWishlists[0]).toMatchObject({
      owner: { uid: 'uid-bob' },
      visibility: 'SANTA_ONLY',
      isAssignedGiftee: true,
    });
    const otherR1 = await wishlistRepo.listWishlists('grp-1', r1Other);
    expect(otherR1.otherWishlists.some((w) => w.owner.uid === 'uid-bob')).toBe(false);

    const myAssign = await drawRepo.getMyAssignment('grp-1', r1BobSanta);
    expect(myAssign.gifteeWishlistSummary).toEqual({
      itemCount: 1,
      visibility: 'SANTA_ONLY',
      updatedAt: T1.toISOString(),
    });

    await drawRepo.executeRedraw('grp-1', 'uid-alice', makeRnd(77), T3);
    const g2 = fake.docs.get(`${C.groups}/grp-1`)!;
    const round2Id = String(g2['activeDrawId']);
    const r2Assigns = [...fake.docs.entries()]
      .filter(([p]) => p.startsWith(`${C.groups}/grp-1/${C.draws}/${round2Id}/${C.assignments}/`))
      .map(([, d]) => ({ giverUid: String(d['giverUid']), receiverUid: String(d['receiverUid']) }));
    const r2BobSanta = r2Assigns.find((a) => a.receiverUid === 'uid-bob')!.giverUid;
    const santaR2 = await wishlistRepo.listWishlists('grp-1', r2BobSanta);
    expect(santaR2.otherWishlists[0]?.owner.uid).toBe('uid-bob');

    await groupRepo.archiveGroup('grp-1', 'uid-alice', T4);
    expect(
      (await wishlistRepo.listWishlists('grp-1', r2BobSanta)).otherWishlists[0]?.owner.uid,
    ).toBe('uid-bob');
    await errOf(
      wishlistRepo.putMyWishlist('grp-1', 'uid-bob', { visibility: 'EVERYONE', items: [] }, T5),
      { statusCode: 409, code: 'GROUP_ARCHIVED' },
    );
  });
});

describe('FirestoreWishlistRepository — atomic wishlistDigests upsert & debounce semantics', () => {
  it('upserts/debounces PENDING digest strictly on post-draw item edits and honors opt-out/reset', async () => {
    const { fake, groupRepo, drawRepo, wishlistRepo } = createRepos();
    await seedGroup(groupRepo);

    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      { visibility: 'SANTA_ONLY', items: [mkItem({ title: 'Pre-draw Item' })] },
      T1,
    );
    const digestsOf = () =>
      [...fake.docs.entries()].filter(([p]) =>
        p.startsWith(`${C.groups}/grp-1/${C.wishlistDigests}/`),
      );
    expect(digestsOf()).toHaveLength(0);

    const r1 = await drawRepo.executeDraw('grp-1', 'uid-alice', makeRnd(19), T1);
    const bobSantaUid = [...fake.docs.entries()]
      .filter(([p]) => p.startsWith(`${C.groups}/grp-1/${C.qaThreads}/`))
      .map(([, d]) => d)
      .find((t) => t['drawId'] === r1.drawId && t['gifteeUid'] === 'uid-bob')![
      'santaUid'
    ] as string;
    const digestPath = `${C.groups}/grp-1/${C.wishlistDigests}/${r1.drawId}_uid-bob`;

    const existingId = (await wishlistRepo.listWishlists('grp-1', 'uid-bob')).ownWishlist!.items[0]!
      .id;
    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      { visibility: 'EVERYONE', items: [mkItem({ id: existingId, title: 'Pre-draw Item' })] },
      T2,
    );
    expect(fake.docs.has(digestPath)).toBe(false);

    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      {
        visibility: 'EVERYONE',
        items: [mkItem({ id: existingId, title: 'Pre-draw Item' }), mkItem({ title: 'New Scarf' })],
      },
      T2,
    );
    const d1 = fake.docs.get(digestPath)!;
    expect([d1['status'], d1['changeCount'], d1['santaUid'], d1['sentAt']]).toEqual([
      'PENDING',
      1,
      bobSantaUid,
      null,
    ]);
    expect((d1['sendAfterAt'] as Timestamp).toDate().getTime()).toBe(
      T2.getTime() + S.WISHLIST_DIGEST_DEBOUNCE_MINUTES * MS_PER_MINUTE,
    );

    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      { visibility: 'EVERYONE', items: [mkItem({ title: 'Updated Scarf' })] },
      T3,
    );
    const d2 = fake.docs.get(digestPath)!;
    expect([d2['status'], d2['changeCount']]).toEqual(['PENDING', 2]);
    expect((d2['sendAfterAt'] as Timestamp).toDate().getTime()).toBe(
      T3.getTime() + S.WISHLIST_DIGEST_DEBOUNCE_MINUTES * MS_PER_MINUTE,
    );
  });
});

describe('FirestoreWishlistRepository — digest reset, opt-out & REDRAW_REQUIRED gating', () => {
  it('resets changeCount from SENT/CANCELLED and skips digest on Santa opt-out or REDRAW_REQUIRED', async () => {
    const { fake, groupRepo, drawRepo, wishlistRepo } = createRepos();
    await seedGroup(groupRepo);
    const r1 = await drawRepo.executeDraw('grp-1', 'uid-alice', makeRnd(19), T1);
    const bobSantaUid = [...fake.docs.entries()]
      .filter(([p]) => p.startsWith(`${C.groups}/grp-1/${C.qaThreads}/`))
      .map(([, d]) => d)
      .find((t) => t['drawId'] === r1.drawId && t['gifteeUid'] === 'uid-bob')![
      'santaUid'
    ] as string;
    const digestPath = `${C.groups}/grp-1/${C.wishlistDigests}/${r1.drawId}_uid-bob`;

    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      { visibility: 'SANTA_ONLY', items: [mkItem({ title: 'Initial' })] },
      T2,
    );
    const d1 = fake.docs.get(digestPath)!;
    fake.docs.set(digestPath, {
      ...d1,
      status: 'SENT',
      changeCount: 4,
      sentAt: Timestamp.fromDate(T3),
    });
    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      { visibility: 'EVERYONE', items: [mkItem({ title: 'After Sent' })] },
      T4,
    );
    expect(fake.docs.get(digestPath)?.['changeCount']).toBe(1);

    fake.docs.set(digestPath, {
      ...fake.docs.get(digestPath),
      status: 'CANCELLED',
      changeCount: 3,
    });
    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      { visibility: 'EVERYONE', items: [mkItem({ title: 'After Cancelled' })] },
      T4,
    );
    expect(fake.docs.get(digestPath)?.['changeCount']).toBe(1);

    fake.docs.set(`${C.users}/${bobSantaUid}`, { notificationPrefs: { wishlistUpdates: false } });
    fake.docs.delete(digestPath);
    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      { visibility: 'EVERYONE', items: [mkItem({ title: 'Santa Opted Out' })] },
      T5,
    );
    expect(fake.docs.has(digestPath)).toBe(false);

    await groupRepo.removeMember('grp-1', 'uid-alice', 'uid-dave', true, T5);
    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      { visibility: 'SANTA_ONLY', items: [mkItem({ title: 'In Redraw Required' })] },
      T5,
    );
    expect(fake.docs.has(digestPath)).toBe(false);
    expect(
      (await wishlistRepo.listWishlists('grp-1', bobSantaUid)).otherWishlists.some(
        (w) => w.owner.uid === 'uid-bob',
      ),
    ).toBe(false);
  });
});

describe('FirestoreWishlistRepository — live PENDING digest cancellation', () => {
  it('cancels live putMyWishlist PENDING digests on Re-Draw, Archive, and Draw-Invalidation', async () => {
    const { fake, groupRepo, drawRepo, wishlistRepo } = createRepos();
    await seedGroup(groupRepo);

    const r1 = await drawRepo.executeDraw('grp-1', 'uid-alice', makeRnd(19), T1);
    const r1DigestPath = `${C.groups}/grp-1/${C.wishlistDigests}/${r1.drawId}_uid-bob`;
    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      { visibility: 'SANTA_ONLY', items: [mkItem({ title: 'R1 Item' })] },
      T2,
    );
    expect(fake.docs.get(r1DigestPath)?.['status']).toBe('PENDING');

    const r2 = await drawRepo.executeRedraw('grp-1', 'uid-alice', makeRnd(23), T3);
    const r1Cancelled = fake.docs.get(r1DigestPath)!;
    expect(r1Cancelled['status']).toBe('CANCELLED');
    expect((r1Cancelled['updatedAt'] as Timestamp).toDate().toISOString()).toBe(T3.toISOString());

    const r2DigestPath = `${C.groups}/grp-1/${C.wishlistDigests}/${r2.drawId}_uid-bob`;
    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      { visibility: 'SANTA_ONLY', items: [mkItem({ title: 'R2 Item' })] },
      T3,
    );
    expect(fake.docs.get(r2DigestPath)?.['status']).toBe('PENDING');

    await groupRepo.archiveGroup('grp-1', 'uid-alice', T4);
    const r2ArchivedCancelled = fake.docs.get(r2DigestPath)!;
    expect(r2ArchivedCancelled['status']).toBe('CANCELLED');
    expect((r2ArchivedCancelled['updatedAt'] as Timestamp).toDate().toISOString()).toBe(
      T4.toISOString(),
    );

    await groupRepo.unarchiveGroup('grp-1', 'uid-alice', T4);
    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      { visibility: 'SANTA_ONLY', items: [mkItem({ title: 'R2 Post-Unarchive Item' })] },
      T4,
    );
    expect(fake.docs.get(r2DigestPath)?.['status']).toBe('PENDING');

    await groupRepo.removeMember('grp-1', 'uid-alice', 'uid-dave', true, T5);
    const r2InvalidatedCancelled = fake.docs.get(r2DigestPath)!;
    expect(r2InvalidatedCancelled['status']).toBe('CANCELLED');
    expect((r2InvalidatedCancelled['updatedAt'] as Timestamp).toDate().toISOString()).toBe(
      T5.toISOString(),
    );
  });
});

describe('FirestoreWishlistRepository — empty-wishlist invariant & legacy 0-item filtering', () => {
  it('blocks empty publish, deletes doc + cancels PENDING digest on last-item removal, and hides legacy 0-item docs', async () => {
    const { fake, groupRepo, drawRepo, wishlistRepo } = createRepos();
    await seedGroup(groupRepo);
    const bobPath = `${C.groups}/grp-1/${C.wishlists}/uid-bob`;
    const carolPath = `${C.groups}/grp-1/${C.wishlists}/uid-carol`;

    await errOf(
      wishlistRepo.putMyWishlist('grp-1', 'uid-bob', { visibility: 'SANTA_ONLY', items: [] }, T1),
      {
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        messageKey: 'errors.wishlistEmptyNotAllowed',
        details: { fields: [{ path: 'items', messageKey: 'errors.wishlistEmptyNotAllowed' }] },
      },
    );
    expect(fake.docs.has(bobPath)).toBe(false);

    fake.docs.set(bobPath, {
      uid: 'uid-bob',
      groupId: 'grp-1',
      visibility: 'EVERYONE',
      items: [],
      updatedAt: Timestamp.fromDate(T1),
    });
    await errOf(
      wishlistRepo.putMyWishlist('grp-1', 'uid-bob', { visibility: 'EVERYONE', items: [] }, T2),
      { statusCode: 400, code: 'VALIDATION_ERROR', messageKey: 'errors.wishlistEmptyNotAllowed' },
    );

    const r1 = await drawRepo.executeDraw('grp-1', 'uid-alice', makeRnd(19), T2);
    const bobSantaUid = [...fake.docs.entries()]
      .filter(([p]) => p.startsWith(`${C.groups}/grp-1/${C.qaThreads}/`))
      .map(([, d]) => d)
      .find((t) => t['drawId'] === r1.drawId && t['gifteeUid'] === 'uid-bob')![
      'santaUid'
    ] as string;
    const legacyBobView = await wishlistRepo.listWishlists('grp-1', 'uid-bob');
    expect(legacyBobView.ownWishlist).toBeNull();
    const legacySantaView = await wishlistRepo.listWishlists('grp-1', bobSantaUid);
    expect(legacySantaView.otherWishlists.some((w) => w.owner.uid === 'uid-bob')).toBe(false);

    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      { visibility: 'SANTA_ONLY', items: [mkItem({ title: 'Only Gift' })] },
      T2,
    );
    const bobDigestPath = `${C.groups}/grp-1/${C.wishlistDigests}/${r1.drawId}_uid-bob`;
    expect(fake.docs.get(bobDigestPath)?.['status']).toBe('PENDING');

    const cleared = await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-bob',
      { visibility: 'SANTA_ONLY', items: [] },
      T3,
    );
    expect(cleared.wishlist).toEqual({
      ownerUid: 'uid-bob',
      visibility: 'SANTA_ONLY',
      items: [],
      updatedAt: T3.toISOString(),
    });
    expect(cleared.removedPhotoStoragePaths).toEqual([]);
    expect(fake.docs.has(bobPath)).toBe(false);
    expect(fake.docs.get(bobDigestPath)?.['status']).toBe('CANCELLED');
    expect((fake.docs.get(bobDigestPath)?.['updatedAt'] as Timestamp).toDate().toISOString()).toBe(
      T3.toISOString(),
    );

    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-carol',
      { visibility: 'EVERYONE', items: [mkItem({ title: 'Carol Gift' })] },
      T2,
    );
    const carolDigestPath = `${C.groups}/grp-1/${C.wishlistDigests}/${r1.drawId}_uid-carol`;
    fake.docs.set(carolDigestPath, {
      ...fake.docs.get(carolDigestPath),
      status: 'SENT',
      sentAt: Timestamp.fromDate(T3),
    });
    await wishlistRepo.putMyWishlist(
      'grp-1',
      'uid-carol',
      { visibility: 'EVERYONE', items: [] },
      T4,
    );
    expect(fake.docs.has(carolPath)).toBe(false);
    expect(fake.docs.get(carolDigestPath)?.['status']).toBe('SENT');
  });
});
