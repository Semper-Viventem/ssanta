import {
  FIRESTORE_COLLECTIONS,
  MAX_INVITE_CODE_GENERATION_ATTEMPTS,
  MAX_INVITE_EMAILS_PER_GROUP,
} from '@ssanta/shared';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import { FirestoreGroupRepository } from '../src/adapters/firestore-group-repository.js';
import { AppError } from '../src/application/app-error.js';
import type { CreateGroupRecordInput } from '../src/ports/group-repository.js';
import { createFakeFirestore } from './support/fake-firestore.js';

const C = FIRESTORE_COLLECTIONS;
const T1 = new Date('2026-02-01T10:00:00.000Z');
const T2 = new Date('2026-02-02T10:00:00.000Z');
const T3 = new Date('2026-02-03T10:00:00.000Z');
type Docs = Map<string, Record<string, unknown>>;
const makeRepo = (logger?: { error: ReturnType<typeof vi.fn> }) => {
  const fake = createFakeFirestore();
  return { fake, repo: new FirestoreGroupRepository(fake.client, logger) };
};

const makeInput = (gid = 'grp-1', o: Partial<CreateGroupRecordInput> = {}) => {
  const admin = { uid: 'admin-1', displayName: 'Alice', avatarUrl: 'https://a.test/1.png' };
  const generateInvite = () => ({
    tokenHash: `hash-${gid}`,
    tokenCiphertext: `v1.iv.tag.${gid}`,
    codeHash: `code-hash-${gid}`,
    codeCiphertext: `v1.iv.tag.code-${gid}`,
  });
  const base = {
    groupId: gid,
    name: 'Office Santa',
    description: 'Fun',
    exchangeDate: '2026-12-25',
  };
  const budget = { budgetAmount: 50, budgetCurrency: 'USD', isParticipating: true, now: T1 };
  return { ...base, ...budget, admin, generateInvite, ...o };
};
const seedMember = (docs: Docs, gid: string, uid: string, at: Date) => {
  const ts = Timestamp.fromDate(at);
  const m = { uid, groupId: gid, displayNameSnapshot: `User ${uid}`, avatarUrlSnapshot: null };
  const r = { role: 'MEMBER', isParticipating: true, joinedAt: ts, updatedAt: ts };
  docs.set(`${C.groups}/${gid}/${C.members}/${uid}`, { ...m, ...r });
};
const seedDraw = (docs: Docs, gid: string, id: string, roundNumber: number, at: Date) => {
  const d = { id, groupId: gid, roundNumber, status: 'ACTIVE', participantCount: 3 };
  const r = { createdByUid: 'admin-1', createdAt: Timestamp.fromDate(at), invalidatedAt: null };
  docs.set(`${C.groups}/${gid}/${C.draws}/${id}`, { ...d, ...r, supersededAt: null });
};
const patchDoc = (docs: Docs, path: string, patch: Record<string, unknown>) =>
  docs.set(path, { ...docs.get(path), ...patch });
const auditTypes = (docs: Docs, gid: string) =>
  [...docs.entries()]
    .filter(([p]) => p.startsWith(`${C.groups}/${gid}/${C.auditEvents}/`))
    .map(([, d]) => d['type']);

describe('FirestoreGroupRepository — lifecycle operations', () => {
  it('accepts firebase-admin Firestore at compile time and atomically creates a group', async () => {
    expect(typeof ((db: Firestore) => new FirestoreGroupRepository(db))).toBe('function');
    const { fake, repo } = makeRepo();
    const d = await repo.createGroup(makeInput('grp-1', { isParticipating: false }));
    const got = [d.participatingCount, d.invite?.hasActiveToken, d.invite?.inviteEmailCap];
    expect(got).toEqual([0, true, MAX_INVITE_EMAILS_PER_GROUP]);
    const tok = fake.docs.get(`${C.inviteTokens}/hash-grp-1`);
    const code = fake.docs.get(`${C.inviteCodes}/code-hash-grp-1`);
    expect(tok).toMatchObject({ groupId: 'grp-1', active: true });
    expect(code).toMatchObject({ groupId: 'grp-1' });
    expect(auditTypes(fake.docs, 'grp-1')).toEqual(['GROUP_CREATED']);
  });

  it('retries invite code collisions on createGroup and fails closed when attempts are exhausted', async () => {
    const { fake, repo } = makeRepo();
    const ts = Timestamp.fromDate(T1);
    fake.docs.set(`${C.inviteCodes}/taken-1`, { groupId: 'other', createdAt: ts });
    fake.docs.set(`${C.inviteCodes}/taken-2`, { groupId: 'other', createdAt: ts });
    const creds = (ch: string) => ({
      tokenHash: `tok-${ch}`,
      tokenCiphertext: `ct-${ch}`,
      codeHash: ch,
      codeCiphertext: `code-ct-${ch}`,
    });

    let n = 0;
    const seq = ['taken-1', 'taken-2', 'free-3'];
    await repo.createGroup(
      makeInput('grp-retry', { generateInvite: () => creds(seq[n++] ?? 'free-3') }),
    );
    expect(n).toBe(3);
    expect(fake.docs.get(`${C.inviteCodes}/free-3`)).toMatchObject({ groupId: 'grp-retry' });
    expect(fake.docs.has(`${C.inviteTokens}/tok-taken-1`)).toBe(false);

    const alwaysTaken = vi.fn(() => creds('taken-1'));
    const fail = repo.createGroup(makeInput('grp-fail', { generateInvite: alwaysTaken }));
    await expect(fail).rejects.toThrow('Failed to allocate unique invite code');
    expect(alwaysTaken).toHaveBeenCalledTimes(MAX_INVITE_CODE_GENERATION_ATTEMPTS);
    expect([
      fake.docs.has(`${C.groups}/grp-fail`),
      fake.docs.has(`${C.inviteTokens}/tok-taken-1`),
    ]).toEqual([false, false]);
  });
});

describe('FirestoreGroupRepository — list, detail & update operations', () => {
  it('short-circuits empty listUserGroups, skips deleted groups, sorts DESC, and sets hasActiveAssignment', async () => {
    const { fake, repo } = makeRepo();
    await expect(repo.listUserGroups('nobody')).resolves.toEqual([]);
    expect(fake.getGetAllCalls()).toBe(0);
    await expect(fake.client.getAll()).rejects.toThrow('at least one');

    await repo.createGroup(makeInput('g-open', { now: T1 }));
    await repo.createGroup(makeInput('g-drawn', { now: T2 }));
    await repo.createGroup(makeInput('g-arch', { isParticipating: false, now: T2 }));
    patchDoc(fake.docs, `${C.groups}/g-drawn`, { status: 'DRAWN' });
    patchDoc(fake.docs, `${C.groups}/g-arch`, { status: 'ARCHIVED', preArchiveStatus: 'DRAWN' });
    seedMember(fake.docs, 'g-ghost', 'admin-1', T3);
    seedMember(fake.docs, 'g-arch', 'mem-1', T3);

    const fmt = (rows: ReadonlyArray<{ id: string; hasActiveAssignment: boolean }>) =>
      rows.map((g) => `${g.id}:${String(g.hasActiveAssignment)}`).join(',');
    expect(fmt(await repo.listUserGroups('admin-1'))).toBe(
      'g-arch:false,g-drawn:true,g-open:false',
    );
    expect(fmt(await repo.listUserGroups('mem-1'))).toBe('g-arch:true');
  });

  it('enforces findGroupDetail access control, invite visibility, activeDrawRound, and member sort', async () => {
    const { fake, repo } = makeRepo();
    expect((await repo.findGroupDetail('missing', 'admin-1')).kind).toBe('not-found');

    await repo.createGroup(makeInput('grp-1', { now: T2 }));
    seedMember(fake.docs, 'grp-1', 'mem-b', T1);
    seedMember(fake.docs, 'grp-1', 'mem-a', T1);
    seedDraw(fake.docs, 'grp-1', 'draw-1', 2, T3);
    patchDoc(fake.docs, `${C.groups}/grp-1`, { status: 'DRAWN', activeDrawId: 'draw-1' });

    expect((await repo.findGroupDetail('grp-1', 'outsider')).kind).toBe('forbidden');
    const a = await repo.findGroupDetail('grp-1', 'admin-1');
    const m = await repo.findGroupDetail('grp-1', 'mem-a');
    expect(a.kind === 'ok' && a.detail.members.map((x) => x.uid).join(',')).toBe(
      'admin-1,mem-a,mem-b',
    );
    const wantDraw = { drawId: 'draw-1', roundNumber: 2, drawnAt: T3.toISOString() };
    expect(a.kind === 'ok' && a.detail.activeDrawRound).toEqual(wantDraw);
    expect(a.kind === 'ok' && a.detail.invite !== null).toBe(true);
    expect(m.kind === 'ok' && m.detail.invite).toBeNull();
  });

  it('validates updateGroup merged budget pair, reads activeDrawRound before write, and blocks non-admin/ARCHIVED', async () => {
    const { fake, repo } = makeRepo();
    await repo.createGroup(makeInput());
    seedDraw(fake.docs, 'grp-1', 'draw-1', 1, T2);
    patchDoc(fake.docs, `${C.groups}/grp-1`, { status: 'DRAWN', activeDrawId: 'draw-1' });

    const bad = repo.updateGroup('grp-1', 'admin-1', { budgetCurrency: null }, T3);
    await expect(bad).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
    const clr = { name: 'New', budgetAmount: null, budgetCurrency: null };
    const u = await repo.updateGroup('grp-1', 'admin-1', clr, T3);
    expect([u.name, u.budgetAmount, u.activeDrawRound?.roundNumber]).toEqual(['New', null, 1]);
    const denied = repo.updateGroup('grp-1', 'other', { name: 'No' }, T3);
    await expect(denied).rejects.toMatchObject({ statusCode: 403 });
    await repo.archiveGroup('grp-1', 'admin-1', T3);
    const late = repo.updateGroup('grp-1', 'admin-1', { name: 'Late' }, T3);
    await expect(late).rejects.toMatchObject({ statusCode: 409, code: 'GROUP_ARCHIVED' });
  });
});

describe('FirestoreGroupRepository — archive, unarchive, delete & failure modes', () => {
  it('archives cancelling PENDING digests, unarchives cleanly, and audits both', async () => {
    const { fake, repo } = makeRepo();
    await repo.createGroup(makeInput());
    patchDoc(fake.docs, `${C.groups}/grp-1`, { status: 'DRAWN', activeDrawId: 'draw-1' });
    const base = `${C.groups}/grp-1/${C.wishlistDigests}`;
    fake.docs.set(`${base}/d1`, { drawId: 'draw-1', status: 'PENDING' });
    fake.docs.set(`${base}/d2`, { drawId: 'draw-1', status: 'SENT' });
    fake.docs.set(`${base}/old`, { drawId: 'old', status: 'PENDING' });

    const arch = await repo.archiveGroup('grp-1', 'admin-1', T2);
    expect([arch.status, arch.preArchiveStatus]).toEqual(['ARCHIVED', 'DRAWN']);
    const dSt = ['d1', 'd2', 'old'].map((k) => fake.docs.get(`${base}/${k}`)?.['status']).join(',');
    expect(dSt).toBe('CANCELLED,SENT,PENDING');

    const rest = await repo.unarchiveGroup('grp-1', 'admin-1', T3);
    expect([rest.status, rest.preArchiveStatus]).toEqual(['DRAWN', null]);
    expect(auditTypes(fake.docs, 'grp-1').join(',')).toBe(
      'GROUP_CREATED,GROUP_ARCHIVED,GROUP_UNARCHIVED',
    );
    await expect(repo.unarchiveGroup('grp-1', 'admin-1', T3)).rejects.toBeInstanceOf(AppError);
  });

  it('runs two-phase deleteGroup, handles revoked tokens, and logs sanitized Phase-2 errors', async () => {
    const logger = { error: vi.fn() };
    const { fake, repo } = makeRepo(logger);
    await repo.createGroup(makeInput());
    seedMember(fake.docs, 'grp-1', 'mem-1', T2);
    await repo.deleteGroup('grp-1', 'admin-1');
    expect([fake.docs.size, fake.recursiveDeletedPaths]).toEqual([0, [`${C.groups}/grp-1`]]);

    await repo.createGroup(makeInput('grp-2'));
    const legacy = { ...fake.docs.get(`${C.groups}/grp-2`) };
    delete legacy['inviteCodeHash'];
    delete legacy['inviteCodeCiphertext'];
    fake.docs.set(`${C.groups}/grp-2`, {
      ...legacy,
      inviteTokenHash: null,
      inviteTokenCiphertext: null,
    });
    expect((await repo.findGroupDetail('grp-2', 'admin-1')).kind).toBe('ok');
    fake.failNextRecursiveDelete(new Error('network blip'));
    await expect(repo.deleteGroup('grp-2', 'admin-1')).resolves.toBeUndefined();
    expect(fake.docs.has(`${C.groups}/grp-2`)).toBe(false);
    const errLog = { groupId: 'grp-2', phase: 'purge', errorName: 'Error' };
    expect(logger.error).toHaveBeenCalledWith(errLog, expect.any(String));
  });

  it('throws sanitized non-ZodError on corrupted docs and blocks read-after-write transactions', async () => {
    const { fake, repo } = makeRepo();
    fake.docs.set(`${C.groups}/bad`, { id: 'bad', name: 'secret-leak-value', status: 'BROKEN' });
    seedMember(fake.docs, 'bad', 'admin-1', T1);

    const err = await repo.findGroupDetail('bad', 'admin-1').catch((e: unknown) => e);
    const errInfo = [err instanceof Error, err instanceof ZodError, (err as Error).message];
    expect(errInfo).toEqual([true, false, 'Invalid stored group document']);
    const badTx = fake.client.runTransaction(async (tx) => {
      tx.set(fake.client.collection(C.groups).doc('x'), { a: 1 });
      await tx.get(fake.client.collection(C.groups).doc('x'));
    });
    await expect(badTx).rejects.toThrow('all reads before all writes');
  });
});

describe('FirestoreGroupRepository — Admin-only hasWishlist & wishlistReminder', () => {
  it('populates Admin-only hasWishlist & wishlistReminder on create, detail & update', async () => {
    const { fake, repo } = makeRepo();
    const createdPart = await repo.createGroup(makeInput('grp-wl', { isParticipating: true }));
    expect(createdPart.members[0]?.hasWishlist).toBe(false);
    expect(createdPart.wishlistReminder).toEqual({ lastSentAt: null, nextAvailableAt: null });

    const createdCoord = await repo.createGroup(makeInput('grp-coord', { isParticipating: false }));
    expect(createdCoord.members[0]?.hasWishlist).toBeNull();
    seedMember(fake.docs, 'grp-coord', 'mem-ready', T1);
    seedMember(fake.docs, 'grp-coord', 'mem-legacy-empty', T1);
    seedMember(fake.docs, 'grp-coord', 'mem-none', T1);
    fake.docs.set(`${C.groups}/grp-coord/${C.wishlists}/mem-ready`, {
      uid: 'mem-ready',
      groupId: 'grp-coord',
      visibility: 'SANTA_ONLY',
      items: [{ id: 'i1', title: 'Hidden Gift' }],
      updatedAt: Timestamp.fromDate(T1),
    });
    fake.docs.set(`${C.groups}/grp-coord/${C.wishlists}/mem-legacy-empty`, {
      uid: 'mem-legacy-empty',
      groupId: 'grp-coord',
      visibility: 'EVERYONE',
      items: [],
      updatedAt: Timestamp.fromDate(T1),
    });
    const sentAt = new Date('2026-02-02T10:00:00.000Z');
    patchDoc(fake.docs, `${C.groups}/grp-coord`, {
      wishlistReminderLastSentAt: Timestamp.fromDate(sentAt),
    });

    const withinCooldown = new Date('2026-02-03T09:59:00.000Z');
    const adminDetail = await repo.findGroupDetail('grp-coord', 'admin-1', withinCooldown);
    expect(adminDetail.kind).toBe('ok');
    if (adminDetail.kind === 'ok') {
      expect(
        Object.fromEntries(adminDetail.detail.members.map((x) => [x.uid, x.hasWishlist])),
      ).toEqual({
        'admin-1': null,
        'mem-legacy-empty': false,
        'mem-none': false,
        'mem-ready': true,
      });
      expect(adminDetail.detail.wishlistReminder).toEqual({
        lastSentAt: sentAt.toISOString(),
        nextAvailableAt: '2026-02-03T10:00:00.000Z',
      });
    }

    const afterCooldown = new Date('2026-02-03T10:00:00.000Z');
    const adminAfter = await repo.findGroupDetail('grp-coord', 'admin-1', afterCooldown);
    expect(adminAfter.kind === 'ok' && adminAfter.detail.wishlistReminder).toEqual({
      lastSentAt: sentAt.toISOString(),
      nextAvailableAt: null,
    });

    const updated = await repo.updateGroup('grp-coord', 'admin-1', { name: 'New' }, withinCooldown);
    expect(updated.members.find((x) => x.uid === 'mem-ready')?.hasWishlist).toBe(true);
    expect(updated.members.find((x) => x.uid === 'admin-1')?.hasWishlist).toBeNull();
    expect(updated.wishlistReminder?.nextAvailableAt).toBe('2026-02-03T10:00:00.000Z');
  });
});

describe('FirestoreGroupRepository — non-Admin wishlist secrecy & legacy defaults', () => {
  it('skips wishlists subcollection read for non-Admins and defaults legacy docs cleanly', async () => {
    const { fake, repo } = makeRepo();
    await repo.createGroup(makeInput('grp-sec', { isParticipating: true }));
    seedMember(fake.docs, 'grp-sec', 'mem-ready', T1);
    fake.docs.set(`${C.groups}/grp-sec/${C.wishlists}/mem-ready`, {
      uid: 'mem-ready',
      groupId: 'grp-sec',
      visibility: 'SANTA_ONLY',
      items: [{ id: 'i1', title: 'Private' }],
      updatedAt: Timestamp.fromDate(T1),
    });

    let wishlistsRead = false;
    const origCollection = fake.client.collection.bind(fake.client);
    const spyClient = {
      ...fake.client,
      collection: (path: string) => {
        const col = origCollection(path);
        const origDoc = col.doc.bind(col);
        return Object.assign(col, {
          doc: (id: string) => {
            const d = origDoc(id);
            const origSubCol = d.collection.bind(d);
            return {
              ...d,
              collection: (sub: string) => {
                if (sub === C.wishlists) wishlistsRead = true;
                return origSubCol(sub);
              },
            };
          },
        });
      },
    };
    const memberDetail = await new FirestoreGroupRepository(spyClient).findGroupDetail(
      'grp-sec',
      'mem-ready',
      T2,
    );
    expect(wishlistsRead).toBe(false);
    expect(memberDetail.kind).toBe('ok');
    if (memberDetail.kind === 'ok') {
      expect(memberDetail.detail.members.every((x) => x.hasWishlist === null)).toBe(true);
      expect(memberDetail.detail.wishlistReminder).toBeNull();
    }

    const legacy = { ...fake.docs.get(`${C.groups}/grp-sec`) };
    delete legacy['wishlistReminderLastSentAt'];
    fake.docs.set(`${C.groups}/grp-sec`, legacy);
    const legacyAdmin = await repo.findGroupDetail('grp-sec', 'admin-1', T2);
    expect(legacyAdmin.kind === 'ok' && legacyAdmin.detail.wishlistReminder).toEqual({
      lastSentAt: null,
      nextAvailableAt: null,
    });
  });
});
