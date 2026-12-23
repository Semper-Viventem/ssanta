import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { FirestoreDrawRepository } from '../src/adapters/firestore-draw-repository.js';
import { FirestoreGroupRepository } from '../src/adapters/firestore-group-repository.js';
import { FirestoreWishlistRepository } from '../src/adapters/firestore-wishlist-repository.js';
import * as PhotoUC from '../src/application/wishlist-photo-use-cases.js';
import { putMyWishlist } from '../src/application/wishlist-use-cases.js';
import type { VerifiedAuthUser } from '../src/ports/token-verifier.js';
import type { WishlistPhotoImageProcessor } from '../src/ports/wishlist-photo-image-processor.js';
import { createFakeFirestore, type FakeDocRef, type FakeQuery } from './support/fake-firestore.js';
import { InMemoryDrawRepository } from './support/in-memory-draw-repository.js';
import { InMemoryGroupRepository } from './support/in-memory-group-repository.js';
import { InMemoryObjectStorage } from './support/in-memory-object-storage.js';
import { InMemoryWishlistRepository } from './support/in-memory-wishlist-repository.js';

const C = S.FIRESTORE_COLLECTIONS;
const [T1, T2, T3, T4] = [
  new Date('2026-12-01T10:00:00.000Z'),
  new Date('2026-12-02T10:00:00.000Z'),
  new Date('2026-12-02T10:05:00.000Z'),
  new Date('2026-12-03T10:00:00.000Z'),
];
const [WEBP, RAW, EMPTY] = [Buffer.from('RIFF-webp'), Buffer.from('raw-jpg'), Buffer.alloc(0)];
const [W, H, SEED, BAD_ID] = [800, 600, 11, '00000000-0000-4000-8000-000000000099'];
const rnd = (seed: number): S.RandomIntFn => {
  let s = seed >>> 0;
  return (max) => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s % max);
};
const auth = (uid: string): VerifiedAuthUser => ({
  uid,
  email: `${uid}@t.co`,
  emailVerified: true,
  displayName: uid,
  avatarUrl: null,
});
const errOf = (p: Promise<unknown>, statusCode: number, messageKey?: string) =>
  expect(p).rejects.toMatchObject(messageKey ? { statusCode, messageKey } : { statusCode });
const INV = () => ({ tokenHash: 'tok', tokenCiphertext: 'c', codeHash: 'ch', codeCiphertext: 'k' });
const groupBase = (groupId: string, uid: string) => ({
  groupId,
  name: 'G',
  description: null,
  budgetAmount: null,
  budgetCurrency: null,
  exchangeDate: null,
  admin: { uid, displayName: uid, avatarUrl: null },
  isParticipating: true,
  generateInvite: INV,
  now: T1,
});

async function setup() {
  const fake = createFakeFirestore();
  const gRepo = new FirestoreGroupRepository<FakeDocRef, FakeQuery>(fake.client);
  const dRepo = new FirestoreDrawRepository<FakeDocRef, FakeQuery>(fake.client);
  const wRepo = new FirestoreWishlistRepository<FakeDocRef, FakeQuery>(fake.client);
  const storage = new InMemoryObjectStorage();
  let [now, calls] = [T1, 0];
  const clock = { now: () => now, set: (d: Date) => (now = d) };
  const proc: WishlistPhotoImageProcessor = {
    normalizeWishlistPhoto: async () => ((calls += 1), { buffer: WEBP, width: W, height: H }),
  };
  await gRepo.createGroup(groupBase('g1', 'alice'));
  for (const uid of ['bob', 'carol', 'dave'] as const) {
    await gRepo.joinGroupByTokenHash('tok', { uid, displayName: uid, avatarUrl: null }, T1);
  }
  const deps = { wishlistRepository: wRepo, photoProcessor: proc, objectStorage: storage, clock };
  const put = (uid: string, vis: S.WishlistVisibility, items: readonly S.WishlistItemInput[]) =>
    putMyWishlist({
      authUser: auth(uid),
      groupId: 'g1',
      wishlistRepository: wRepo,
      input: { visibility: vis, items },
      clock,
      objectStorage: storage,
    });
  const up = (uid: string, itemId: string, rawImage = RAW) =>
    PhotoUC.uploadWishlistItemPhoto(deps, { groupId: 'g1', callerUid: uid, itemId, rawImage });
  const del = (uid: string, itemId: string, photoId: string) =>
    PhotoUC.deleteWishlistItemPhoto(deps, { groupId: 'g1', callerUid: uid, itemId, photoId });
  const get = (callerUid: string, ownerUid: string, photoId: string) =>
    PhotoUC.getWishlistItemPhoto(deps, { groupId: 'g1', callerUid, ownerUid, photoId });
  const santaOf = (drawId: string, r: string) =>
    [...fake.docs.entries()]
      .filter(([p]) => p.startsWith(`${C.groups}/g1/${C.draws}/${drawId}/${C.assignments}/`))
      .map(([, d]) => ({ g: String(d['giverUid']), r: String(d['receiverUid']) }))
      .find((a) => a.r === r)!.g;
  return {
    fake,
    gRepo,
    dRepo,
    wRepo,
    storage,
    clock,
    proc,
    calls: () => calls,
    put,
    up,
    del,
    get,
    santaOf,
  };
}

describe('putMyWishlist — photoIds keep/reorder/drop/unknown/new/last-item cleanup', () => {
  it('reconciles legacy docs, photoIds order/drop/errors, digests & GCS cleanup', async () => {
    const h = await setup();
    const ts = Timestamp.fromDate(T1);
    const leg = {
      id: 'leg',
      title: 'Mug',
      url: null,
      notes: null,
      approxPrice: null,
      currency: null,
      createdAt: ts,
      updatedAt: ts,
    };
    h.fake.docs.set(`${C.groups}/g1/${C.wishlists}/bob`, {
      uid: 'bob',
      groupId: 'g1',
      visibility: 'EVERYONE',
      items: [leg],
      updatedAt: ts,
    });
    expect((await h.wRepo.listWishlists('g1', 'bob')).ownWishlist?.items[0]?.photos).toEqual([]);

    const [a, b] = (await h.put('bob', 'EVERYONE', [{ title: 'Kettle' }, { title: 'Scarf' }]))
      .items;
    const [p1, p2, pB] = [
      (await h.up('bob', a!.id)).photo,
      (await h.up('bob', a!.id)).photo,
      (await h.up('bob', b!.id)).photo,
    ];
    expect(Object.keys(p1).sort()).toEqual(['height', 'id', 'width']);
    expect(h.storage.objects.size).toBe(3);

    const nf = 'errors.wishlistPhotoNotFound';
    await errOf(
      h.put('bob', 'EVERYONE', [{ id: a!.id, title: 'Kettle', photoIds: [pB.id] }]),
      400,
      nf,
    );
    await errOf(h.put('bob', 'EVERYONE', [{ title: 'New', photoIds: [BAD_ID] }]), 400, nf);

    const draw = await h.dRepo.executeDraw('g1', 'alice', rnd(SEED), T1);
    const dig = `${C.groups}/g1/${C.wishlistDigests}/${draw.drawId}_bob`;
    h.clock.set(T2);
    const kept = await h.put('bob', 'SANTA_ONLY', [
      { id: a!.id, title: 'Kettle' },
      { id: b!.id, title: 'Scarf' },
    ]);
    expect(kept.items[0]!.photos.map((p) => p.id)).toEqual([p1.id, p2.id]);
    expect(h.fake.docs.has(dig)).toBe(false);

    const reord = await h.put('bob', 'SANTA_ONLY', [
      { id: a!.id, title: 'Kettle', photoIds: [p2.id, p1.id] },
      { id: b!.id, title: 'Scarf' },
    ]);
    expect(reord.items[0]!.photos.map((p) => p.id)).toEqual([p2.id, p1.id]);
    expect(h.fake.docs.get(dig)?.['changeCount']).toBe(1);

    h.clock.set(T3);
    const drop = await h.put('bob', 'SANTA_ONLY', [
      { id: a!.id, title: 'Kettle', photoIds: [p2.id] },
    ]);
    expect(drop.items.map((i) => i.photos.map((p) => p.id))).toEqual([[p2.id]]);
    expect(h.storage.objects.size).toBe(1);
    expect(h.fake.docs.get(dig)?.['changeCount']).toBe(2);

    await h.put('bob', 'SANTA_ONLY', []);
    expect(h.storage.objects.size).toBe(0);
  });
});

describe('uploadWishlistItemPhoto & deleteWishlistItemPhoto — pre-checks, rollback & cap', () => {
  it('enforces pre-check order before decoding, 10-photo cap, rollback & delete cleanup', async () => {
    const h = await setup();
    const itemId = (await h.put('bob', 'EVERYONE', [{ title: 'Cam' }])).items[0]!.id;
    const noStore = { wishlistRepository: h.wRepo, photoProcessor: h.proc };
    const req = { groupId: 'g1', callerUid: 'bob', itemId, rawImage: EMPTY };
    await errOf(
      PhotoUC.uploadWishlistItemPhoto(noStore, req),
      503,
      'errors.wishlistPhotoStorageNotConfigured',
    );
    await errOf(h.up('outsider', itemId, EMPTY), 403);
    await errOf(h.up('bob', 'missing', EMPTY), 404);
    await errOf(h.up('bob', itemId, EMPTY), 400, 'errors.wishlistPhotoInvalidImage');
    expect(h.calls()).toBe(0);

    const draw = await h.dRepo.executeDraw('g1', 'alice', rnd(SEED), T1);
    const dig = `${C.groups}/g1/${C.wishlistDigests}/${draw.drawId}_bob`;
    let firstId = '';
    for (let i = 0; i < S.MAX_WISHLIST_ITEM_PHOTOS; i += 1) {
      const r = await h.up('bob', itemId);
      if (i === 0) firstId = r.photo.id;
    }
    const capCalls = h.calls();
    await errOf(h.up('bob', itemId, EMPTY), 400, 'errors.wishlistPhotoLimitReached');
    expect(h.calls()).toBe(capCalls);

    await errOf(h.del('bob', itemId, 'bad-id'), 404, 'errors.wishlistPhotoNotFound');
    const after = await h.del('bob', itemId, firstId);
    expect(after.wishlist.items[0]!.photos).toHaveLength(S.MAX_WISHLIST_ITEM_PHOTOS - 1);
    expect(h.storage.objects.size).toBe(S.MAX_WISHLIST_ITEM_PHOTOS - 1);
    expect(h.fake.docs.get(dig)?.['changeCount']).toBe(S.MAX_WISHLIST_ITEM_PHOTOS + 1);

    const mG = new InMemoryGroupRepository();
    const mW = new InMemoryWishlistRepository(mG, new InMemoryDrawRepository(mG));
    const mS = new InMemoryObjectStorage();
    await mG.createGroup(groupBase('gm', 'u1'));
    const mReq = { authUser: auth('u1'), groupId: 'gm', wishlistRepository: mW, clock: h.clock };
    const mItem = (
      await putMyWishlist({ ...mReq, input: { visibility: 'EVERYONE', items: [{ title: 'B' }] } })
    ).items[0]!;
    mW.nextAddPhotoError = new Error('tx-aborted');
    const mDeps = { wishlistRepository: mW, photoProcessor: h.proc, objectStorage: mS };
    const mIn = { groupId: 'gm', callerUid: 'u1', itemId: mItem.id, rawImage: RAW };
    await expect(PhotoUC.uploadWishlistItemPhoto(mDeps, mIn)).rejects.toThrow('tx-aborted');
    expect(mS.deleteCalls).toEqual(mS.putCalls);
    expect(mS.objects.size).toBe(0);
  });
});

describe('getWishlistItemPhoto — SANTA_ONLY, EVERYONE, Admin-no-bypass, opt-out & Re-Draw', () => {
  it('enforces exact GET /wishlists secrecy matrix across lifecycle transitions', async () => {
    const h = await setup();
    const bItem = (await h.put('bob', 'SANTA_ONLY', [{ title: 'Secret' }])).items[0]!;
    const aItem = (await h.put('alice', 'EVERYONE', [{ title: 'Public' }])).items[0]!;
    const [bP, aP] = [(await h.up('bob', bItem.id)).photo, (await h.up('alice', aItem.id)).photo];

    await errOf(h.get('bob', 'bob', 'BAD-UUID'), 404);
    await errOf(h.get('outsider', 'alice', aP.id), 403);
    expect(await h.get('bob', 'bob', bP.id)).toEqual(WEBP);
    expect(await h.get('carol', 'alice', aP.id)).toEqual(WEBP);
    await errOf(h.get('alice', 'bob', bP.id), 404);

    await h.gRepo.updateAdminParticipation('g1', 'alice', false, false, T2);
    await errOf(h.get('alice', 'alice', aP.id), 404);
    await errOf(h.get('carol', 'alice', aP.id), 404);
    expect(h.storage.objects.size).toBe(2);

    const r1 = await h.dRepo.executeDraw('g1', 'alice', rnd(SEED), T2);
    const r1Santa = h.santaOf(r1.drawId, 'bob');
    const r1Other = ['carol', 'dave'].find((u) => u !== r1Santa)!;
    await h.dRepo.discloseMatchGraph('g1', 'alice', true, T2);
    expect(await h.get(r1Santa, 'bob', bP.id)).toEqual(WEBP);
    await errOf(h.get(r1Other, 'bob', bP.id), 404);
    await errOf(h.get('alice', 'bob', bP.id), 404);

    let r2Santa = r1Santa;
    for (let s = 1; r2Santa === r1Santa; s += 1) {
      const r2 = await h.dRepo.executeRedraw('g1', 'alice', rnd(s), T3);
      r2Santa = h.santaOf(r2.drawId, 'bob');
    }
    expect(await h.get(r2Santa, 'bob', bP.id)).toEqual(WEBP);
    await errOf(h.get(r1Santa, 'bob', bP.id), 404);

    await h.gRepo.archiveGroup('g1', 'alice', T3);
    expect(await h.get(r2Santa, 'bob', bP.id)).toEqual(WEBP);
    await h.gRepo.unarchiveGroup('g1', 'alice', T4);
    await h.gRepo.removeMember('g1', 'alice', 'dave', true, T4);
    await errOf(h.get(r2Santa, 'bob', bP.id), 404);

    await h.gRepo.updateAdminParticipation('g1', 'alice', true, false, T4);
    expect(await h.get('alice', 'alice', aP.id)).toEqual(WEBP);
  });
});
