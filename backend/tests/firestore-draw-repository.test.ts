import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { FirestoreDrawRepository } from '../src/adapters/firestore-draw-repository.js';
import { FirestoreGroupRepository } from '../src/adapters/firestore-group-repository.js';
import { createFakeFirestore, type FakeDocRef, type FakeQuery } from './support/fake-firestore.js';

const C = S.FIRESTORE_COLLECTIONS;
const [T1, T2, T3, T4] = [
  new Date('2026-12-01T10:00:00.000Z'),
  new Date('2026-12-02T10:00:00.000Z'),
  new Date('2026-12-03T10:00:00.000Z'),
  new Date('2026-12-04T10:00:00.000Z'),
];
type Docs = Map<string, Record<string, unknown>>;
const rnd = (seed = 99): S.RandomIntFn => {
  let s = seed >>> 0;
  return (max) => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s % max);
};
const mkRepos = () => {
  const fake = createFakeFirestore();
  return {
    fake,
    groupRepo: new FirestoreGroupRepository<FakeDocRef, FakeQuery>(fake.client),
    drawRepo: new FirestoreDrawRepository<FakeDocRef, FakeQuery>(fake.client),
  };
};
const errOf = (p: Promise<unknown>, w: Record<string, unknown>) =>
  expect(p).rejects.toMatchObject(w);
const audits = (docs: Docs, gid: string) =>
  [...docs.entries()]
    .filter(([p]) => p.startsWith(`${C.groups}/${gid}/${C.auditEvents}/`))
    .map(([, d]) => d);

async function seed(
  gr: FirestoreGroupRepository<FakeDocRef, FakeQuery>,
  gid = 'grp-1',
  members: ReadonlyArray<readonly [string, string]> = [
    ['uid-bob', 'Bob'],
    ['uid-carol', 'Carol'],
    ['uid-dave', 'Dave'],
  ],
  isParticipating = true,
) {
  const creds = {
    tokenHash: `tok-${gid}`,
    tokenCiphertext: 'v1.iv.tag.t',
    codeHash: `code-${gid}`,
    codeCiphertext: 'v1.iv.tag.c',
  };
  await gr.createGroup({
    groupId: gid,
    name: 'Holiday',
    description: null,
    budgetAmount: 50,
    budgetCurrency: 'USD',
    exchangeDate: '2026-12-25',
    admin: { uid: 'uid-alice', displayName: 'Alice', avatarUrl: 'https://a.test/a.png' },
    isParticipating,
    generateInvite: () => creds,
    now: T1,
  });
  for (const [uid, displayName] of members) {
    await gr.joinGroupByTokenHash(`tok-${gid}`, { uid, displayName, avatarUrl: null }, T1);
  }
}

describe('FirestoreDrawRepository — exclusions CRUD & Feature 003 cleanup', () => {
  it('normalizes rules, rejects overlaps/invalid/archived, and syncs with member cleanup', async () => {
    const { fake, groupRepo, drawRepo } = mkRepos();
    await seed(groupRepo);
    await errOf(drawRepo.listExclusions('missing', 'uid-alice'), { statusCode: 404 });
    await errOf(drawRepo.listExclusions('grp-1', 'uid-bob'), { statusCode: 403 });

    const add = (src: string, tgt: string, dir: S.ExclusionDirection) =>
      drawRepo.createExclusion(
        'grp-1',
        'uid-alice',
        { sourceUid: src, targetUid: tgt, direction: dir },
        T2,
      );
    const c1 = await add('uid-bob', 'uid-alice', 'BIDIRECTIONAL');
    expect([c1.exclusion.sourceUid, c1.exclusion.targetUid, c1.feasibility.feasible]).toEqual([
      'uid-alice',
      'uid-bob',
      true,
    ]);
    const st = fake.docs.get(`${C.groups}/grp-1/${C.exclusions}/${c1.exclusion.id}`);
    expect([st?.['canonicalPairKey'], st?.['participantUids']]).toEqual([
      'uid-alice::uid-bob',
      ['uid-alice', 'uid-bob'],
    ]);

    await errOf(add('uid-alice', 'uid-bob', 'ONE_WAY'), { statusCode: 409 });
    await errOf(add('uid-alice', 'uid-alice', 'ONE_WAY'), { statusCode: 400 });
    await errOf(add('uid-alice', 'uid-outsider', 'ONE_WAY'), { statusCode: 400 });
    const oneWay = await add('uid-carol', 'uid-dave', 'ONE_WAY');
    await errOf(add('uid-dave', 'uid-carol', 'BIDIRECTIONAL'), { statusCode: 409 });

    const rm = await groupRepo.removeMember('grp-1', 'uid-alice', 'uid-dave', false, T4);
    expect(rm.removedExclusionsCount).toBe(1);
    const listed = await drawRepo.listExclusions('grp-1', 'uid-alice');
    expect([listed.exclusions.map((e) => e.id), listed.feasibility.feasible]).toEqual([
      [c1.exclusion.id],
      false,
    ]);

    const del = await drawRepo.deleteExclusion('grp-1', 'uid-alice', c1.exclusion.id);
    expect([del.deletedId, del.feasibility.feasible]).toEqual([c1.exclusion.id, true]);
    await errOf(drawRepo.deleteExclusion('grp-1', 'uid-alice', oneWay.exclusion.id), {
      statusCode: 404,
    });

    await groupRepo.archiveGroup('grp-1', 'uid-alice', T4);
    expect((await drawRepo.listExclusions('grp-1', 'uid-alice')).exclusions).toEqual([]);
    await errOf(add('uid-alice', 'uid-bob', 'BIDIRECTIONAL'), {
      statusCode: 409,
      code: 'GROUP_ARCHIVED',
    });
  });
});

describe('FirestoreDrawRepository — atomic draw & re-draw transactions', () => {
  it('runs initial draw creating assignments, opaque qaThreads, pausing invites & auditing', async () => {
    const { fake, groupRepo, drawRepo } = mkRepos();
    await seed(groupRepo);
    await drawRepo.createExclusion(
      'grp-1',
      'uid-alice',
      { sourceUid: 'uid-alice', targetUid: 'uid-bob', direction: 'BIDIRECTIONAL' },
      T2,
    );
    const sum = await drawRepo.executeDraw('grp-1', 'uid-alice', rnd(7), T3);
    const g = fake.docs.get(`${C.groups}/grp-1`);
    expect([
      sum.roundNumber,
      sum.inviteEnabled,
      g?.['status'],
      g?.['activeDrawId'],
      g?.['drawCount'],
    ]).toEqual([1, false, 'DRAWN', sum.drawId, 1]);
    const assigns = [...fake.docs.entries()].filter(([p]) =>
      p.startsWith(`${C.groups}/grp-1/${C.draws}/${sum.drawId}/${C.assignments}/`),
    );
    expect(assigns).toHaveLength(4);
    const receivers = new Set<string>();
    for (const [, a] of assigns) {
      const [gu, ru, tid] = [
        String(a['giverUid']),
        String(a['receiverUid']),
        String(a['qaThreadId']),
      ];
      expect(gu).not.toBe(ru);
      expect(
        (gu === 'uid-alice' && ru === 'uid-bob') || (gu === 'uid-bob' && ru === 'uid-alice'),
      ).toBe(false);
      expect([tid.includes(gu), tid.includes(ru)]).toEqual([false, false]);
      receivers.add(ru);
      expect(fake.docs.get(`${C.groups}/grp-1/${C.qaThreads}/${tid}`)).toMatchObject({
        drawId: sum.drawId,
        santaUid: gu,
        gifteeUid: ru,
        status: 'ACTIVE',
        lastMessageAt: null,
      });
    }
    expect(receivers.size).toBe(4);
    expect(
      audits(fake.docs, 'grp-1').find((a) => a['type'] === 'DRAW_EXECUTED')?.['metadata'],
    ).toEqual({
      drawId: sum.drawId,
      roundNumber: 1,
      participantCount: 4,
    });
    await errOf(drawRepo.executeDraw('grp-1', 'uid-alice', rnd(8), T4), { statusCode: 409 });
  });
});

describe('FirestoreDrawRepository — feasibility 422 & atomic re-draw', () => {
  it('rejects < 3 with 422 without mutating and handles re-draw cleanup atomically', async () => {
    const { fake, groupRepo, drawRepo } = mkRepos();
    await seed(
      groupRepo,
      'small',
      [
        ['uid-bob', 'Bob'],
        ['uid-carol', 'Carol'],
      ],
      false,
    );
    await errOf(drawRepo.executeDraw('small', 'uid-alice', rnd(1), T2), {
      statusCode: 422,
      code: 'MIN_PARTICIPANTS_NOT_MET',
    });
    expect(fake.docs.get(`${C.groups}/small`)?.['status']).toBe('OPEN');
    await errOf(drawRepo.executeRedraw('small', 'uid-alice', rnd(1), T2), { statusCode: 409 });

    await seed(groupRepo, 'grp-1');
    const r1 = await drawRepo.executeDraw('grp-1', 'uid-alice', rnd(11), T2);
    const ts = Timestamp.fromDate(T2);
    const wPath = `${C.groups}/grp-1/${C.wishlists}/uid-bob`;
    fake.docs.set(wPath, { visibility: 'SANTA_ONLY', items: [{ id: '1' }], updatedAt: ts });
    const dBase = `${C.groups}/grp-1/${C.wishlistDigests}`;
    fake.docs.set(`${dBase}/${r1.drawId}_uid-bob`, {
      drawId: r1.drawId,
      status: 'PENDING',
      updatedAt: ts,
    });
    fake.docs.set(`${dBase}/${r1.drawId}_uid-carol`, {
      drawId: r1.drawId,
      status: 'SENT',
      updatedAt: ts,
    });
    fake.docs.set(`${dBase}/old_uid-bob`, { drawId: 'old', status: 'PENDING', updatedAt: ts });

    const r2 = await drawRepo.executeRedraw('grp-1', 'uid-alice', rnd(22), T3);
    expect([r2.roundNumber, r2.inviteEnabled, r2.drawId === r1.drawId]).toEqual([2, false, false]);
    expect(fake.docs.get(`${C.groups}/grp-1/${C.draws}/${r1.drawId}`)?.['status']).toBe(
      'SUPERSEDED',
    );
    const ths = [...fake.docs.entries()]
      .filter(([p]) => p.startsWith(`${C.groups}/grp-1/${C.qaThreads}/`))
      .map(([, d]) => d);
    expect(
      ths.filter((t) => t['drawId'] === r1.drawId).every((t) => t['status'] === 'ARCHIVED'),
    ).toBe(true);
    expect(
      ths.filter((t) => t['drawId'] === r2.drawId).every((t) => t['status'] === 'ACTIVE'),
    ).toBe(true);
    expect([
      fake.docs.get(`${dBase}/${r1.drawId}_uid-bob`)?.['status'],
      fake.docs.get(`${dBase}/${r1.drawId}_uid-carol`)?.['status'],
      fake.docs.get(`${dBase}/old_uid-bob`)?.['status'],
      fake.docs.has(wPath),
    ]).toEqual(['CANCELLED', 'SENT', 'PENDING', true]);

    await groupRepo.removeMember('grp-1', 'uid-alice', 'uid-dave', true, T3);
    const r3 = await drawRepo.executeRedraw('grp-1', 'uid-alice', rnd(33), T4);
    expect([r3.roundNumber, r3.participatingCount]).toEqual([3, 3]);
  });
});

describe('FirestoreDrawRepository — getMyAssignment & discloseMatchGraph', () => {
  it('enforces self-only assignment, wishlist summary, ARCHIVED read-only & non-ACTIVE guard', async () => {
    const { fake, groupRepo, drawRepo } = mkRepos();
    await seed(groupRepo);
    await errOf(drawRepo.getMyAssignment('missing', 'uid-alice'), { statusCode: 404 });
    await errOf(drawRepo.getMyAssignment('grp-1', 'uid-outsider'), { statusCode: 403 });
    await errOf(drawRepo.getMyAssignment('grp-1', 'uid-bob'), { statusCode: 409 });

    const r1 = await drawRepo.executeDraw('grp-1', 'uid-alice', rnd(5), T2);
    const a1 = await drawRepo.getMyAssignment('grp-1', 'uid-alice');
    expect([a1.drawId, a1.giftee.uid === 'uid-alice', a1.gifteeWishlistSummary]).toEqual([
      r1.drawId,
      false,
      null,
    ]);
    fake.docs.set(`${C.groups}/grp-1/${C.wishlists}/${a1.giftee.uid}`, {
      visibility: 'SANTA_ONLY',
      items: [],
      updatedAt: Timestamp.fromDate(T3),
    });
    expect((await drawRepo.getMyAssignment('grp-1', 'uid-alice')).gifteeWishlistSummary).toBeNull();
    fake.docs.set(`${C.groups}/grp-1/${C.wishlists}/${a1.giftee.uid}`, {
      visibility: 'SANTA_ONLY',
      items: [{ id: '1' }, { id: '2' }],
      updatedAt: Timestamp.fromDate(T3),
    });
    expect((await drawRepo.getMyAssignment('grp-1', 'uid-alice')).gifteeWishlistSummary).toEqual({
      itemCount: 2,
      visibility: 'SANTA_ONLY',
      updatedAt: T3.toISOString(),
    });
    await groupRepo.archiveGroup('grp-1', 'uid-alice', T4);
    expect((await drawRepo.getMyAssignment('grp-1', 'uid-alice')).drawId).toBe(r1.drawId);
    const dp = `${C.groups}/grp-1/${C.draws}/${r1.drawId}`;
    fake.docs.set(dp, { ...fake.docs.get(dp), status: 'INVALIDATED' });
    await errOf(drawRepo.getMyAssignment('grp-1', 'uid-alice'), { statusCode: 409 });
  });

  it('enforces disclose ordering (404/403 before 400), sort, ARCHIVED & zero-pair audit', async () => {
    const { fake, groupRepo, drawRepo } = mkRepos();
    await seed(groupRepo);
    await errOf(drawRepo.discloseMatchGraph('missing', 'uid-alice', false, T2), {
      statusCode: 404,
    });
    await errOf(drawRepo.discloseMatchGraph('grp-1', 'uid-bob', false, T2), { statusCode: 403 });
    await errOf(drawRepo.discloseMatchGraph('grp-1', 'uid-alice', false, T2), {
      statusCode: 400,
      code: 'SPOILER_CONFIRMATION_REQUIRED',
    });
    await errOf(drawRepo.discloseMatchGraph('grp-1', 'uid-alice', true, T2), { statusCode: 409 });

    const r1 = await drawRepo.executeDraw('grp-1', 'uid-alice', rnd(15), T2);
    await groupRepo.archiveGroup('grp-1', 'uid-alice', T3);
    const res = await drawRepo.discloseMatchGraph('grp-1', 'uid-alice', true, T4);
    expect(res.pairs.map((p) => p.giver.displayName)).toEqual(['Alice', 'Bob', 'Carol', 'Dave']);
    const audit = audits(fake.docs, 'grp-1').find((a) => a['type'] === 'MATCH_GRAPH_DISCLOSED');
    expect(audit?.['metadata']).toEqual({ drawId: r1.drawId, roundNumber: 1 });
    expect(JSON.stringify(audit)).not.toContain('receiverUid');

    const dp = `${C.groups}/grp-1/${C.draws}/${r1.drawId}`;
    fake.docs.set(dp, { ...fake.docs.get(dp), status: 'SUPERSEDED' });
    await errOf(drawRepo.discloseMatchGraph('grp-1', 'uid-alice', true, T4), { statusCode: 409 });
  });
});
