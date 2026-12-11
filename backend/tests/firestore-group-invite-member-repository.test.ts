import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it, vi } from 'vitest';
import { FirestoreGroupRepository } from '../src/adapters/firestore-group-repository.js';
import type { CreateGroupRecordInput } from '../src/ports/group-repository.js';
import { createFakeFirestore, type FakeDocRef, type FakeQuery } from './support/fake-firestore.js';

const C = S.FIRESTORE_COLLECTIONS;
const T1 = new Date('2026-02-01T10:00:00.000Z');
const T2 = new Date('2026-02-02T10:00:00.000Z');
const T3 = new Date('2026-02-03T10:00:00.000Z');
type Docs = Map<string, Record<string, unknown>>;
type TestRepo = FirestoreGroupRepository<FakeDocRef, FakeQuery>;

const makeRepo = () => {
  const fake = createFakeFirestore();
  return { fake, repo: new FirestoreGroupRepository(fake.client) };
};
const makeGroup = (gid = 'grp-1', o: Partial<CreateGroupRecordInput> = {}) => {
  const admin = { uid: 'admin-1', displayName: 'Alice', avatarUrl: 'https://a.test/1.png' };
  const inviteToken = { tokenHash: 'hash-1', tokenCiphertext: 'v1.iv.tag.ct1' };
  const f = { groupId: gid, name: 'Office Santa', description: 'Cozy', exchangeDate: '2026-12-25' };
  const b = { budgetAmount: 50, budgetCurrency: 'USD', isParticipating: true, now: T1 };
  return { ...f, ...b, admin, inviteToken, ...o };
};
const join = (repo: TestRepo, uid: string, hash = 'hash-1', at = T2) =>
  repo.joinGroupByTokenHash(hash, { uid, displayName: uid, avatarUrl: null }, at);
const patchDoc = (docs: Docs, path: string, patch: Record<string, unknown>) =>
  docs.set(path, { ...docs.get(path), ...patch });
const expectErr = (p: Promise<unknown>, want: Record<string, unknown>) =>
  expect(p).rejects.toMatchObject(want);
const seedDraw = (docs: Docs, gid: string, id = 'draw-1') => {
  const ts = Timestamp.fromDate(T1);
  const draw = { id, groupId: gid, roundNumber: 1, status: 'ACTIVE', participantCount: 3 };
  const meta = { createdByUid: 'admin-1', createdAt: ts, invalidatedAt: null, supersededAt: null };
  docs.set(`${C.groups}/${gid}/${C.draws}/${id}`, { ...draw, ...meta });
  const base = `${C.groups}/${gid}/${C.wishlistDigests}`;
  docs.set(`${base}/${id}_m1`, { drawId: id, status: 'PENDING', updatedAt: ts });
  docs.set(`${base}/${id}_m2`, { drawId: id, status: 'SENT', updatedAt: ts });
  docs.set(`${base}/old_m1`, { drawId: 'old', status: 'PENDING', updatedAt: ts });
  const gPatch = { status: 'DRAWN', inviteEnabled: false, activeDrawId: id, drawCount: 1 };
  patchDoc(docs, `${C.groups}/${gid}`, gPatch);
};
const seedWishlist = (docs: Docs, gid: string, uid: string) =>
  docs.set(`${C.groups}/${gid}/${C.wishlists}/${uid}`, { uid, groupId: gid, items: [] });
const seedExcl = (docs: Docs, gid: string, id: string, a: string, b: string) =>
  docs.set(`${C.groups}/${gid}/${C.exclusions}/${id}`, { id, participantUids: [a, b] });
const audits = (docs: Docs, gid: string) =>
  [...docs.entries()]
    .filter(([p]) => p.startsWith(`${C.groups}/${gid}/${C.auditEvents}/`))
    .map(([, d]) => d['type']);

describe('FirestoreGroupRepository — invite credentials, rotate & revoke', () => {
  it('reads Admin invite record, rotates preserving inviteEnabled, and revokes atomically', async () => {
    const { fake, repo } = makeRepo();
    await repo.createGroup(makeGroup());

    await expectErr(repo.getGroupInviteRecord('missing', 'admin-1'), { statusCode: 404 });
    await expectErr(repo.getGroupInviteRecord('grp-1', 'mem-1'), { statusCode: 403 });
    const rec = await repo.getGroupInviteRecord('grp-1', 'admin-1');
    const gotRec = [rec.inviteEnabled, rec.inviteTokenCiphertext, rec.inviteEmailCap];
    expect(gotRec).toEqual([true, 'v1.iv.tag.ct1', S.MAX_INVITE_EMAILS_PER_GROUP]);

    patchDoc(fake.docs, `${C.groups}/grp-1`, { inviteEnabled: false });
    const nextTok = { tokenHash: 'h2', tokenCiphertext: 'v1.a.b.c' };
    const rot = await repo.rotateGroupInvite('grp-1', 'admin-1', nextTok, T2);
    expect(rot).toEqual({ inviteEnabled: false, rotatedAt: T2.toISOString() });
    const tokExists = [
      fake.docs.has(`${C.inviteTokens}/hash-1`),
      fake.docs.has(`${C.inviteTokens}/h2`),
    ];
    expect(tokExists).toEqual([false, true]);

    const rev = await repo.revokeGroupInvite('grp-1', 'admin-1', T3);
    expect(rev).toEqual({ groupId: 'grp-1', inviteEnabled: false, hasActiveToken: false });
    expect(fake.docs.has(`${C.inviteTokens}/h2`)).toBe(false);
    const g = fake.docs.get(`${C.groups}/grp-1`);
    expect([g?.['inviteEnabled'], g?.['inviteTokenHash']]).toEqual([false, null]);
    expect(audits(fake.docs, 'grp-1').join(',')).toBe(
      'GROUP_CREATED,INVITE_LINK_ROTATED,INVITE_LINK_REVOKED',
    );
  });
});

describe('FirestoreGroupRepository — updateGroupInviteEnabled & DRAWN invalidation', () => {
  it('disables, regenerates fresh token after revoke, invalidates DRAWN, and blocks ARCHIVED', async () => {
    const { fake, repo } = makeRepo();
    await repo.createGroup(makeGroup());
    const gen = vi.fn(() => ({ tokenHash: 'h-fresh', tokenCiphertext: 'v1.i.t.f' }));

    const offOpt = { inviteEnabled: false, confirmRedrawRequired: false };
    const off = await repo.updateGroupInviteEnabled('grp-1', 'admin-1', offOpt, gen, T2);
    expect([off.inviteEnabled, off.hasActiveToken, off.generatedFreshToken]).toEqual([
      false,
      true,
      false,
    ]);
    expect(gen).not.toHaveBeenCalled();

    await repo.revokeGroupInvite('grp-1', 'admin-1', T2);
    seedDraw(fake.docs, 'grp-1');
    const unconf = { inviteEnabled: true, confirmRedrawRequired: false };
    const redrawErr = { statusCode: 409, messageKey: 'errors.redrawConfirmationRequired' };
    await expectErr(repo.updateGroupInviteEnabled('grp-1', 'admin-1', unconf, gen, T3), redrawErr);

    const conf = { inviteEnabled: true, confirmRedrawRequired: true };
    const on = await repo.updateGroupInviteEnabled('grp-1', 'admin-1', conf, gen, T3);
    const onState = [on.status, on.inviteEnabled, on.hasActiveToken, on.generatedFreshToken];
    expect(onState).toEqual(['REDRAW_REQUIRED', true, true, true]);
    expect(fake.docs.get(`${C.inviteTokens}/h-fresh`)).toMatchObject({ groupId: 'grp-1' });
    expect(fake.docs.get(`${C.groups}/grp-1/${C.draws}/draw-1`)?.['status']).toBe('INVALIDATED');
    const dBase = `${C.groups}/grp-1/${C.wishlistDigests}`;
    const dSt = ['draw-1_m1', 'draw-1_m2', 'old_m1'].map(
      (k) => fake.docs.get(`${dBase}/${k}`)?.['status'],
    );
    expect(dSt).toEqual(['CANCELLED', 'SENT', 'PENDING']);
    expect(audits(fake.docs, 'grp-1')).toContain('DRAW_INVALIDATED');

    await repo.archiveGroup('grp-1', 'admin-1', T3);
    await expectErr(repo.revokeGroupInvite('grp-1', 'admin-1', T3), { code: 'GROUP_ARCHIVED' });
  });
});

describe('FirestoreGroupRepository — invite preview & atomic join', () => {
  it('resolves organizerDisplayName and canJoin matrix, and enforces atomic join rules', async () => {
    const { fake, repo } = makeRepo();
    await repo.createGroup(makeGroup());

    await expect(repo.findInvitePreviewByTokenHash('unknown', 'u1')).resolves.toBeNull();
    const prev = await repo.findInvitePreviewByTokenHash('hash-1', 'u1');
    const prevFlags = [prev?.organizerDisplayName, prev?.alreadyMember, prev?.canJoin];
    expect(prevFlags).toEqual(['Alice', false, true]);
    const aPrev = await repo.findInvitePreviewByTokenHash('hash-1', 'admin-1');
    expect([aPrev?.alreadyMember, aPrev?.canJoin]).toEqual([true, false]);

    expect(await join(repo, 'bob')).toEqual({
      groupId: 'grp-1',
      joined: true,
      alreadyMember: false,
    });
    expect(fake.docs.get(`${C.groups}/grp-1`)?.['memberCount']).toBe(2);
    const dup = await join(repo, 'bob', 'hash-1', T3);
    expect(dup).toEqual({ groupId: 'grp-1', joined: false, alreadyMember: true });

    await expectErr(join(repo, 'carol', 'missing', T3), { statusCode: 404 });
    patchDoc(fake.docs, `${C.groups}/grp-1`, { memberCount: S.MAX_GROUP_MEMBERS });
    expect((await repo.findInvitePreviewByTokenHash('hash-1', 'carol'))?.canJoin).toBe(false);
    await expectErr(join(repo, 'carol', 'hash-1', T3), { messageKey: 'errors.groupFull' });
    patchDoc(fake.docs, `${C.groups}/grp-1`, { memberCount: 2, inviteEnabled: false });
    await expectErr(join(repo, 'carol', 'hash-1', T3), { code: 'INVITE_DISABLED' });
    patchDoc(fake.docs, `${C.groups}/grp-1`, { inviteEnabled: true, status: 'DRAWN' });
    await expectErr(join(repo, 'carol', 'hash-1', T3), { code: 'INVITE_DISABLED' });
    patchDoc(fake.docs, `${C.groups}/grp-1`, { status: 'ARCHIVED', preArchiveStatus: 'OPEN' });
    await expectErr(join(repo, 'carol', 'hash-1', T3), { code: 'GROUP_ARCHIVED' });
  });

  it('rejects orphaned invite token index docs whose hash no longer matches group.inviteTokenHash', async () => {
    const { fake, repo } = makeRepo();
    await repo.createGroup(makeGroup());
    const staleHash = 'stale-hash-0';
    fake.docs.set(`${C.inviteTokens}/${staleHash}`, {
      groupId: 'grp-1',
      active: true,
      createdAt: Timestamp.fromDate(T1),
    });

    await expect(repo.findInvitePreviewByTokenHash(staleHash, 'bob')).resolves.toBeNull();
    await expectErr(join(repo, 'bob', staleHash, T2), { statusCode: 404, code: 'NOT_FOUND' });
  });
});

describe('FirestoreGroupRepository — leaveGroup & removeMember', () => {
  it('cleans up member, wishlist, and exclusions on leaveGroup and rejects invalid actors/states', async () => {
    const { fake, repo } = makeRepo();
    await repo.createGroup(makeGroup());
    await join(repo, 'bob');
    await join(repo, 'carol');
    seedWishlist(fake.docs, 'grp-1', 'bob');
    seedExcl(fake.docs, 'grp-1', 'ex-1', 'admin-1', 'bob');
    seedExcl(fake.docs, 'grp-1', 'ex-2', 'admin-1', 'carol');

    await expectErr(repo.leaveGroup('missing', 'bob', T3), { statusCode: 404 });
    await expectErr(repo.leaveGroup('grp-1', 'outsider', T3), { statusCode: 403 });
    await expectErr(repo.leaveGroup('grp-1', 'admin-1', T3), {
      messageKey: 'errors.adminCannotLeave',
    });

    await repo.leaveGroup('grp-1', 'bob', T3);
    const p = `${C.groups}/grp-1`;
    const left = [
      fake.docs.has(`${p}/${C.members}/bob`),
      fake.docs.has(`${p}/${C.wishlists}/bob`),
      fake.docs.has(`${p}/${C.exclusions}/ex-1`),
      fake.docs.has(`${p}/${C.exclusions}/ex-2`),
      fake.docs.get(p)?.['memberCount'],
    ];
    expect(left).toEqual([false, false, false, true, 2]);
    expect(audits(fake.docs, 'grp-1')).toContain('MEMBER_LEFT');

    seedDraw(fake.docs, 'grp-1');
    await expectErr(repo.leaveGroup('grp-1', 'carol', T3), {
      messageKey: 'errors.cannotLeaveAfterDraw',
    });
    await repo.archiveGroup('grp-1', 'admin-1', T3);
    await expectErr(repo.leaveGroup('grp-1', 'carol', T3), { code: 'GROUP_ARCHIVED' });
  });

  it('removes member with O(1) participatingCount, cleanup, and DRAWN invalidation', async () => {
    const { fake, repo } = makeRepo();
    await repo.createGroup(makeGroup('grp-1', { isParticipating: false }));
    await join(repo, 'bob');
    await join(repo, 'carol');
    seedWishlist(fake.docs, 'grp-1', 'bob');
    seedExcl(fake.docs, 'grp-1', 'ex-1', 'bob', 'carol');
    seedDraw(fake.docs, 'grp-1');

    await expectErr(repo.removeMember('grp-1', 'admin-1', 'admin-1', true, T3), {
      statusCode: 400,
    });
    await expectErr(repo.removeMember('grp-1', 'admin-1', 'ghost', false, T3), { statusCode: 404 });
    await expectErr(repo.removeMember('grp-1', 'admin-1', 'bob', false, T3), {
      messageKey: 'errors.redrawConfirmationRequired',
    });

    const res = await repo.removeMember('grp-1', 'admin-1', 'bob', true, T3);
    expect([res.status, res.participatingCount, res.removedExclusionsCount]).toEqual([
      'REDRAW_REQUIRED',
      1,
      1,
    ]);
    const p = `${C.groups}/grp-1`;
    const after = [
      fake.docs.has(`${p}/${C.wishlists}/bob`),
      fake.docs.has(`${p}/${C.exclusions}/ex-1`),
      fake.docs.get(`${p}/${C.draws}/draw-1`)?.['status'],
      fake.docs.get(`${p}/${C.wishlistDigests}/draw-1_m1`)?.['status'],
    ];
    expect(after).toEqual([false, false, 'INVALIDATED', 'CANCELLED']);
    expect(audits(fake.docs, 'grp-1')).toEqual(
      expect.arrayContaining(['DRAW_INVALIDATED', 'MEMBER_REMOVED']),
    );
  });
});

describe('FirestoreGroupRepository — updateAdminParticipation', () => {
  it('handles idempotent no-op, A-6 wishlist preservation, exclusion cleanup, and DRAWN invalidation', async () => {
    const { fake, repo } = makeRepo();
    await repo.createGroup(makeGroup());
    await join(repo, 'bob');
    seedWishlist(fake.docs, 'grp-1', 'admin-1');
    seedExcl(fake.docs, 'grp-1', 'ex-a', 'admin-1', 'bob');
    seedDraw(fake.docs, 'grp-1');

    const noop = await repo.updateAdminParticipation('grp-1', 'admin-1', true, false, T2);
    expect([noop.status, noop.participatingCount, noop.removedExclusionsCount]).toEqual([
      'DRAWN',
      2,
      0,
    ]);
    await expectErr(repo.updateAdminParticipation('grp-1', 'admin-1', false, false, T3), {
      messageKey: 'errors.redrawConfirmationRequired',
    });

    const off = await repo.updateAdminParticipation('grp-1', 'admin-1', false, true, T3);
    const gotOff = [
      off.status,
      off.isParticipating,
      off.participatingCount,
      off.removedExclusionsCount,
    ];
    expect(gotOff).toEqual(['REDRAW_REQUIRED', false, 1, 1]);
    const p = `${C.groups}/grp-1`;
    const after = [
      fake.docs.has(`${p}/${C.wishlists}/admin-1`),
      fake.docs.has(`${p}/${C.exclusions}/ex-a`),
      fake.docs.get(`${p}/${C.draws}/draw-1`)?.['status'],
      fake.docs.get(`${p}/${C.wishlistDigests}/draw-1_m1`)?.['status'],
    ];
    expect(after).toEqual([true, false, 'INVALIDATED', 'CANCELLED']);
    expect(audits(fake.docs, 'grp-1')).toEqual(
      expect.arrayContaining(['DRAW_INVALIDATED', 'ADMIN_PARTICIPATION_TOGGLED']),
    );
  });
});
