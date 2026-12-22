import * as Shared from '@ssanta/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { AesGcmInviteTokenCipher } from '../src/adapters/aes-gcm-invite-token-cipher.js';
import { unauthenticatedError } from '../src/application/app-error.js';
import { loadServerConfig } from '../src/config/env.js';
import { buildServer } from '../src/http/build-server.js';
import type { Clock } from '../src/ports/clock.js';
import type { VerifiedAuthUser } from '../src/ports/token-verifier.js';
import type { StoredUserProfile } from '../src/ports/user-profile-repository.js';
import { InMemoryGroupRepository } from './support/in-memory-group-repository.js';

const T1 = '2026-12-10T20:00:00.000Z';
const T2 = '2026-12-10T21:00:00.000Z';
const T3 = '2026-12-10T22:00:00.000Z';
const APP_BASE_URL = 'https://santa.example.com';
const GROUPS = Shared.GROUPS_ENDPOINT_PATH;
const NO_CACHE = 'private, no-cache';
const TEST_CONFIG = loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent', APP_BASE_URL });

const ADMIN: VerifiedAuthUser = {
  uid: 'uid-alice',
  email: 'alice@example.com',
  emailVerified: true,
  displayName: 'Alice',
  avatarUrl: 'https://cdn.example.com/alice.png',
};
const MEMBER: VerifiedAuthUser = {
  uid: 'uid-bob',
  email: 'bob@example.com',
  emailVerified: true,
  displayName: 'Bob',
  avatarUrl: null,
};
const USERS = new Map<string, VerifiedAuthUser>([
  ['admin', ADMIN],
  ['member', MEMBER],
  ['outsider', { ...MEMBER, uid: 'uid-carol', email: 'carol@example.com' }],
  ['unverified', { ...MEMBER, uid: 'uid-unv', emailVerified: false }],
]);

let activeServer: ReturnType<typeof buildServer> | null = null;
let nowIso = T1;
const CLOCK: Clock = { now: () => new Date(nowIso) };

function createContext() {
  nowIso = T1;
  const profiles = new Map<string, StoredUserProfile>();
  const groupRepo = new InMemoryGroupRepository();
  const cipher = new AesGcmInviteTokenCipher(TEST_CONFIG.inviteTokenEncryptionKey);
  const server = buildServer({
    config: TEST_CONFIG,
    clock: CLOCK,
    tokenVerifier: {
      verifyIdToken: (t) =>
        USERS.has(t) ? Promise.resolve(USERS.get(t)!) : Promise.reject(unauthenticatedError()),
    },
    userProfileRepository: {
      findByUid: (uid) => Promise.resolve(profiles.get(uid) ?? null),
      createIfAbsent: (p) =>
        Promise.resolve(profiles.get(p.uid) ?? profiles.set(p.uid, p).get(p.uid)!),
      updateWithMemberSnapshotFanout: () => Promise.resolve(null),
    },
    groupRepository: groupRepo,
    inviteTokenCipher: cipher,
  });
  activeServer = server;
  const req = (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    token?: string,
    payload?: Record<string, unknown>,
  ) =>
    server.inject({
      method,
      url,
      ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
      ...(payload !== undefined ? { payload } : {}),
    });
  const create = async (payload: Record<string, unknown>) =>
    Shared.CreateGroupResponseSchema.parse((await req('POST', GROUPS, 'admin', payload)).json());
  const err = (res: { json(): unknown }) => Shared.ApiErrorEnvelopeSchema.parse(res.json()).error;
  return { server, profiles, groupRepo, cipher, req, create, err };
}

afterEach(async () => {
  await activeServer?.close();
  activeServer = null;
});

describe('Group lifecycle auth, verification, and path-param guards', () => {
  it('enforces 401 unauthenticated, 403 unverified, and fail-closed unconfigured repo', async () => {
    const { server, groupRepo, req, err } = createContext();
    const routes = [
      ['GET', GROUPS],
      ['POST', GROUPS],
      ['GET', `${GROUPS}/g1`],
      ['PATCH', `${GROUPS}/g1`],
      ['POST', `${GROUPS}/g1/archive`],
      ['POST', `${GROUPS}/g1/unarchive`],
      ['DELETE', `${GROUPS}/g1`],
    ] as const;
    for (const [m, url] of routes) {
      const [anon, unv] = await Promise.all([req(m, url), req(m, url, 'unverified')]);
      expect([anon.statusCode, err(anon).code]).toEqual([401, 'UNAUTHENTICATED']);
      expect([unv.statusCode, err(unv).code]).toEqual([403, 'EMAIL_NOT_VERIFIED']);
    }
    expect(groupRepo.callCount).toBe(0);
    await server.close();
    activeServer = buildServer({
      config: TEST_CONFIG,
      clock: CLOCK,
      tokenVerifier: { verifyIdToken: () => Promise.resolve(ADMIN) },
    });
    const unconf = await activeServer.inject({
      method: 'GET',
      url: GROUPS,
      headers: { authorization: 'Bearer a' },
    });
    expect(unconf.statusCode).toBe(500);
  });

  it('rejects malformed :groupId path params with 400 VALIDATION_ERROR before hitting repo', async () => {
    const { groupRepo, req, err } = createContext();
    for (const id of ['foo%2Fbar', '.%20', '..%20', '__reserved__', 'grp%00bad', 'grp%7Fbad']) {
      const base = `${GROUPS}/${id}`;
      const results = await Promise.all([
        req('GET', base, 'admin'),
        req('PATCH', base, 'admin', { name: 'Valid' }),
        req('POST', `${base}/archive`, 'admin'),
        req('POST', `${base}/unarchive`, 'admin'),
        req('DELETE', base, 'admin', { confirmDelete: true }),
      ]);
      for (const res of results)
        expect([res.statusCode, err(res).code]).toEqual([400, 'VALIDATION_ERROR']);
    }
    const dotGet = await req('GET', `${GROUPS}/%2E`, 'admin');
    expect([dotGet.statusCode, err(dotGet).code]).toEqual([400, 'VALIDATION_ERROR']);
    expect(groupRepo.callCount).toBe(0);
  });
});

describe('POST & GET /api/v1/groups', () => {
  it('creates group with encrypted invite, bootstraps profile, and lists ordered summaries', async () => {
    const { profiles, groupRepo, cipher, req, create } = createContext();
    const res1 = await req('POST', GROUPS, 'admin', {
      name: ' Winter Exchange ',
      description: '  Cozy gifts  ',
      budgetAmount: 50,
      budgetCurrency: 'USD',
      exchangeDate: '2026-12-24',
    });
    expect([res1.statusCode, res1.headers['cache-control']]).toEqual([201, 'no-store']);
    const c1 = Shared.CreateGroupResponseSchema.parse(res1.json());
    expect(profiles.has(ADMIN.uid)).toBe(true);
    expect(c1.inviteUrl).toBe(`${APP_BASE_URL}/invite/${c1.inviteToken}`);
    const stored = groupRepo.groups.get(c1.group.id);
    const decrypted = cipher.decryptToken(stored?.inviteTokenCiphertext ?? '', c1.group.id);
    const decryptedCode = cipher.decryptInviteCode(stored?.inviteCodeCiphertext ?? '', c1.group.id);
    expect([stored?.inviteTokenHash, decrypted]).toEqual([
      cipher.hashToken(c1.inviteToken),
      c1.inviteToken,
    ]);
    expect([stored?.inviteCodeHash, Shared.formatInviteCode(decryptedCode)]).toEqual([
      cipher.hashToken(decryptedCode),
      c1.inviteCode,
    ]);

    nowIso = T2;
    const c2 = await create({ name: 'Coordinator Group', isParticipating: false });
    groupRepo.seedDrawRound(c1.group.id, { drawId: 'drw-1', roundNumber: 1, drawnAt: T2 });
    groupRepo.seedDrawRound(c2.group.id, { drawId: 'drw-2', roundNumber: 1, drawnAt: T2 });
    await req('POST', `${GROUPS}/${c1.group.id}/archive`, 'admin');

    const listRes = await req('GET', GROUPS, 'admin');
    expect([listRes.statusCode, listRes.headers['cache-control']]).toEqual([200, NO_CACHE]);
    const { groups } = Shared.ListGroupsResponseSchema.parse(listRes.json());
    expect(groups.map((g) => [g.id, g.hasActiveAssignment])).toEqual([
      [c2.group.id, false],
      [c1.group.id, true],
    ]);
    expect(listRes.body).not.toContain(c1.inviteToken);
    expect(listRes.body).not.toContain(c1.inviteCode);
    const bad = await req('POST', GROUPS, 'admin', { name: 'Bad', budgetAmount: 25 });
    expect(bad.statusCode).toBe(400);
  });
});

describe('GET & PATCH /api/v1/groups/:groupId', () => {
  it('enforces role visibility on GET detail and merged-budget/role checks on PATCH', async () => {
    const { groupRepo, req, create, err } = createContext();
    const { group } = await create({ name: 'Team', budgetAmount: 40, budgetCurrency: 'USD' });
    const url = `${GROUPS}/${group.id}`;
    groupRepo.seedMember(group.id, {
      uid: MEMBER.uid,
      displayName: 'Bob',
      adminLabel: null,
      avatarUrl: null,
      role: 'MEMBER',
      isParticipating: true,
      hasWishlist: null,
      joinedAt: T2,
    });
    groupRepo.seedDrawRound(group.id, { drawId: 'drw-1', roundNumber: 1, drawnAt: T2 });

    const adminGet = await req('GET', url, 'admin');
    expect([adminGet.statusCode, adminGet.headers['cache-control']]).toEqual([200, NO_CACHE]);
    const parsedAdmin = Shared.GroupDetailSchema.parse(adminGet.json());
    expect(parsedAdmin).toMatchObject({
      activeDrawRound: { drawId: 'drw-1' },
      invite: { inviteEnabled: false, hasActiveToken: true },
      wishlistReminder: { lastSentAt: null, nextAvailableAt: null },
    });
    expect(parsedAdmin.members.map((m) => [m.uid, m.hasWishlist])).toEqual([
      [ADMIN.uid, false],
      [MEMBER.uid, false],
    ]);

    groupRepo.seedWishlistReady(group.id, MEMBER.uid, true);
    groupRepo.seedWishlistReminderLastSentAt(group.id, T1);
    const adminWithMeta = Shared.GroupDetailSchema.parse((await req('GET', url, 'admin')).json());
    expect(adminWithMeta.members.find((m) => m.uid === MEMBER.uid)?.hasWishlist).toBe(true);
    expect(adminWithMeta.wishlistReminder).toEqual({
      lastSentAt: T1,
      nextAvailableAt: new Date(
        Date.parse(T1) + Shared.WISHLIST_REMINDER_COOLDOWN_MS,
      ).toISOString(),
    });

    const memberDetail = Shared.GroupDetailSchema.parse((await req('GET', url, 'member')).json());
    expect(memberDetail.invite).toBeNull();
    expect(memberDetail.wishlistReminder).toBeNull();
    expect(memberDetail.members.every((m) => m.hasWishlist === null)).toBe(true);
    const outsiderGet = await req('GET', url, 'outsider');
    expect(outsiderGet.statusCode).toBe(403);
    expect(outsiderGet.body).not.toContain('Team');
    expect((await req('GET', `${GROUPS}/missing`, 'admin')).statusCode).toBe(404);

    nowIso = T3;
    const patched = await req('PATCH', url, 'admin', { budgetAmount: 60, description: '   ' });
    expect(patched.statusCode).toBe(200);
    const parsedPatched = Shared.GroupDetailSchema.parse(patched.json());
    expect(parsedPatched).toMatchObject({
      budgetAmount: 60,
      budgetCurrency: 'USD',
      description: null,
      activeDrawRound: { drawId: 'drw-1' },
    });
    expect(parsedPatched.members.find((m) => m.uid === MEMBER.uid)?.hasWishlist).toBe(true);
    expect(parsedPatched.wishlistReminder?.lastSentAt).toBe(T1);
    const half = await req('PATCH', url, 'admin', { budgetCurrency: null });
    expect([half.statusCode, err(half).messageKey]).toEqual([400, 'errors.budgetPairInvalid']);
    expect((await req('PATCH', url, 'member', { name: 'Denied' })).statusCode).toBe(403);
  });
});

describe('Archive, unarchive, DELETE, and integrity errors', () => {
  it('handles archive/unarchive transitions, delete confirmation, and malformed repo as 500', async () => {
    const { server, groupRepo, req, create, err } = createContext();
    const { group } = await create({ name: 'Archive Test' });
    const url = `${GROUPS}/${group.id}`;

    const nullArchive = await server.inject({
      method: 'POST',
      url: `${url}/archive`,
      headers: { authorization: 'Bearer admin', 'content-type': 'application/json' },
      payload: 'null',
    });
    expect([nullArchive.statusCode, err(nullArchive).code]).toEqual([400, 'VALIDATION_ERROR']);

    expect((await req('POST', `${url}/unarchive`, 'admin')).statusCode).toBe(409);
    const archived = await req('POST', `${url}/archive`, 'admin');
    expect(archived.statusCode).toBe(200);
    expect(Shared.ArchiveGroupResponseSchema.parse(archived.json()).preArchiveStatus).toBe('OPEN');
    const again = await req('POST', `${url}/archive`, 'admin', {});
    expect([again.statusCode, err(again).code]).toEqual([409, 'GROUP_ARCHIVED']);
    expect((await req('PATCH', url, 'admin', { name: 'Blocked' })).statusCode).toBe(409);
    expect((await req('POST', `${url}/unarchive`, 'admin', { extra: true })).statusCode).toBe(400);
    const nullUnarchive = await server.inject({
      method: 'POST',
      url: `${url}/unarchive`,
      headers: { authorization: 'Bearer admin', 'content-type': 'application/json' },
      payload: 'null',
    });
    expect([nullUnarchive.statusCode, err(nullUnarchive).code]).toEqual([400, 'VALIDATION_ERROR']);

    const unarchived = await req('POST', `${url}/unarchive`, 'admin', {});
    expect(unarchived.statusCode).toBe(200);
    expect(Shared.UnarchiveGroupResponseSchema.parse(unarchived.json()).status).toBe('OPEN');

    expect((await req('DELETE', url, 'admin', { confirmDelete: false })).statusCode).toBe(400);
    expect((await req('DELETE', url, 'admin')).statusCode).toBe(400);
    expect((await req('DELETE', url, 'member', { confirmDelete: true })).statusCode).toBe(403);
    const deleted = await req('DELETE', url, 'admin', { confirmDelete: true });
    expect([deleted.statusCode, deleted.body]).toEqual([204, '']);
    expect((await req('GET', url, 'admin')).statusCode).toBe(404);

    groupRepo.listUserGroups = () => Promise.resolve([{ id: '' }] as never);
    const corrupt = await req('GET', GROUPS, 'admin');
    expect([corrupt.statusCode, err(corrupt).code]).toEqual([500, 'INTERNAL_ERROR']);
  });
});
