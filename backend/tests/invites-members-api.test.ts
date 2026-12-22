import { Writable } from 'node:stream';
import * as S from '@ssanta/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { AesGcmInviteTokenCipher } from '../src/adapters/aes-gcm-invite-token-cipher.js';
import { unauthenticatedError } from '../src/application/app-error.js';
import { loadServerConfig } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { buildServer } from '../src/http/build-server.js';
import type { InviteTokenCipher } from '../src/ports/invite-token-cipher.js';
import type { VerifiedAuthUser } from '../src/ports/token-verifier.js';
import type { StoredUserProfile } from '../src/ports/user-profile-repository.js';
import { InMemoryGroupRepository } from './support/in-memory-group-repository.js';

const T1 = '2026-12-10T20:00:00.000Z';
const T2 = '2026-12-10T21:00:00.000Z';
const BASE = 'https://santa.example.com';
const G = S.GROUPS_ENDPOINT_PATH;
const INV = S.INVITES_ENDPOINT_PATH;
const CODE_PREV = S.INVITES_CODE_PREVIEW_ENDPOINT_PATH;
const CODE_JOIN = S.INVITES_CODE_JOIN_ENDPOINT_PATH;
const REDRAW = 'errors.redrawConfirmationRequired';
const CFG = loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent', APP_BASE_URL: BASE });
const mk = (uid: string, name: string, emailVerified = true): VerifiedAuthUser => ({
  uid,
  email: `${name.toLowerCase()}@example.com`,
  emailVerified,
  displayName: name,
  avatarUrl: null,
});
const [ADMIN, MEMBER, CAROL] = [mk('uid-a', 'Alice'), mk('uid-b', 'Bob'), mk('uid-c', 'Carol')];
const USERS = new Map<string, VerifiedAuthUser>([
  ['admin', ADMIN],
  ['member', MEMBER],
  ['carol', CAROL],
  ['unv', mk('u', 'U', false)],
]);
let srv: ReturnType<typeof buildServer> | null = null;
let nowIso = T1;
type M = 'GET' | 'POST' | 'PATCH' | 'DELETE';
type Res = { statusCode: number; headers: Record<string, unknown>; body: string; json(): unknown };
const err = (r: Res, st: number, code: string, key?: string) => {
  const e = S.ApiErrorEnvelopeSchema.parse(r.json()).error;
  expect([r.statusCode, e.code]).toEqual([st, code]);
  if (key) expect(e.messageKey).toBe(key);
  return e;
};
const hdr = (r: Res, st: number, cc: string) =>
  expect([r.statusCode, r.headers['cache-control']]).toEqual([st, cc]);

function setup(logStream?: Writable, inviteTokenCipher?: InviteTokenCipher) {
  nowIso = T1;
  const profiles = new Map<string, StoredUserProfile>();
  const repo = new InMemoryGroupRepository();
  const server = buildServer({
    config: CFG,
    clock: { now: () => new Date(nowIso) },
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
    groupRepository: repo,
    ...(inviteTokenCipher ? { inviteTokenCipher } : {}),
    ...(logStream ? { logger: createLogger('info', logStream) } : {}),
  });
  srv = server;
  const req = (m: M, url: string, tok?: string, payload?: object, h?: Record<string, string>) =>
    server.inject({
      method: m,
      url,
      headers: { ...(tok ? { authorization: `Bearer ${tok}` } : {}), ...h },
      ...(payload ? { payload } : {}),
    });
  const create = async (name = 'Winter Exchange') =>
    S.CreateGroupResponseSchema.parse((await req('POST', G, 'admin', { name })).json());
  return { profiles, repo, req, create };
}
afterEach(async () => {
  await srv?.close();
  srv = null;
});

describe('Auth, verification, and path-param guards', () => {
  it('enforces 401/403 across all 11 routes and rejects bad path params before repo', async () => {
    const { repo, req } = setup();
    const routes: Array<readonly [M, string, string, object?]> = [
      ['POST', CODE_PREV, 'member', { code: 'K9M4-X7P2' }],
      ['POST', CODE_JOIN, 'member', { code: 'K9M4-X7P2' }],
      ['GET', `${INV}/t`, 'member'],
      ['POST', `${INV}/t/join`, 'member'],
      ['GET', `${G}/g/invite`, 'admin'],
      ['POST', `${G}/g/invite/rotate`, 'admin'],
      ['DELETE', `${G}/g/invite`, 'admin'],
      ['PATCH', `${G}/g/invite`, 'admin', { inviteEnabled: false }],
      ['POST', `${G}/g/leave`, 'member'],
      ['DELETE', `${G}/g/members/u1`, 'admin'],
      ['PATCH', `${G}/g/admin-participation`, 'admin', { isParticipating: false }],
    ];
    for (const [m, url, , body] of routes) {
      err(await req(m, url, undefined, body), 401, 'UNAUTHENTICATED');
      err(await req(m, url, 'unv', body), 403, 'EMAIL_NOT_VERIFIED');
    }
    for (const id of ['foo%2Fbar', '.%20', '..%20', '__reserved__', 'bad%00id', 'bad%7Fid']) {
      for (const [m, url, tok, body] of routes.slice(4))
        err(await req(m, url.replace('/g/', `/${id}/`), tok, body), 400, 'VALIDATION_ERROR');
      err(await req('DELETE', `${G}/g1/members/${id}`, 'admin'), 400, 'VALIDATION_ERROR');
    }
    for (const tok of ['tok%20en', 'bad%00tok', 'bad%0Atok', 'bad%7Ftok', '%20%20']) {
      err(await req('GET', `${INV}/${tok}`, 'member'), 400, 'VALIDATION_ERROR');
      err(await req('POST', `${INV}/${tok}/join`, 'member'), 400, 'VALIDATION_ERROR');
    }
    expect(repo.callCount).toBe(0);
  });
});

describe('Admin invite management', () => {
  it('supports GET, rotate, revoke, and PATCH including inviteCode and DRAWN gate', async () => {
    const { repo, req, create } = setup();
    const { group, inviteToken, inviteCode } = await create();
    const url = `${G}/${group.id}/invite`;
    const creds = await req('GET', url, 'admin');
    hdr(creds, 200, 'no-store');
    const c = S.InviteCredentialsSchema.parse(creds.json());
    expect([c.inviteToken, c.inviteUrl, c.inviteCode]).toEqual([
      inviteToken,
      `${BASE}/invite/${inviteToken}`,
      inviteCode,
    ]);
    err(await req('GET', url, 'member'), 403, 'FORBIDDEN');
    const dis = await req('PATCH', url, 'admin', { inviteEnabled: false });
    hdr(dis, 200, 'no-store');
    const dRes = S.UpdateInviteSettingsResponseSchema.parse(dis.json());
    expect([dRes.inviteToken, dRes.inviteCode]).toEqual([null, null]);
    const resOn = S.UpdateInviteSettingsResponseSchema.parse(
      (await req('PATCH', url, 'admin', { inviteEnabled: true })).json(),
    );
    expect([resOn.hasActiveToken, resOn.inviteToken, resOn.inviteCode]).toEqual([true, null, null]);
    await req('PATCH', url, 'admin', { inviteEnabled: false });
    nowIso = T2;
    const rot = await req('POST', `${url}/rotate`, 'admin');
    hdr(rot, 200, 'no-store');
    const rd = S.RotateInviteResponseSchema.parse(rot.json());
    expect([
      rd.inviteEnabled,
      rd.inviteToken !== inviteToken,
      rd.inviteCode !== inviteCode,
    ]).toEqual([false, true, true]);
    expect((await req('GET', `${INV}/${inviteToken}`, 'member')).statusCode).toBe(404);
    err(
      await req('POST', CODE_PREV, 'member', { code: inviteCode }),
      404,
      'NOT_FOUND',
      'errors.invalidInvite',
    );
    const rev = await req('DELETE', url, 'admin');
    hdr(rev, 200, 'private, no-cache');
    expect(S.RevokeInviteResponseSchema.parse(rev.json()).hasActiveToken).toBe(false);
    const nul = S.InviteCredentialsSchema.parse((await req('GET', url, 'admin')).json());
    expect([nul.hasActiveToken, nul.inviteToken, nul.inviteUrl, nul.inviteCode]).toEqual([
      false,
      null,
      null,
      null,
    ]);
    expect((await req('GET', `${INV}/${rd.inviteToken}`, 'member')).statusCode).toBe(404);
    err(
      await req('POST', CODE_PREV, 'member', { code: rd.inviteCode }),
      404,
      'NOT_FOUND',
      'errors.invalidInvite',
    );
    repo.seedDrawRound(group.id, { drawId: 'drw-1', roundNumber: 1, drawnAt: T2 });
    err(await req('PATCH', url, 'admin', { inviteEnabled: true }), 409, 'CONFLICT', REDRAW);
    const ok = await req('PATCH', url, 'admin', {
      inviteEnabled: true,
      confirmRedrawRequired: true,
    });
    const re = S.UpdateInviteSettingsResponseSchema.parse(ok.json());
    expect([re.status, re.inviteUrl, re.inviteCode !== null]).toEqual([
      'REDRAW_REQUIRED',
      `${BASE}/invite/${re.inviteToken}`,
      true,
    ]);
    const rec = repo.groups.get(group.id)!;
    rec.inviteCodeCiphertext = null;
    const legacy = S.InviteCredentialsSchema.parse((await req('GET', url, 'admin')).json());
    expect([legacy.hasActiveToken, legacy.inviteCode]).toEqual([true, null]);
  });
});

describe('Invite ciphertext key-rotation recovery', () => {
  it('recovers gracefully on key-rotated invite ciphertext and allows immediate rotation', async () => {
    const { repo, req, create } = setup();
    const { group } = await create();
    const url = `${G}/${group.id}/invite`;
    const otherCipher = new AesGcmInviteTokenCipher(
      Buffer.from('fedcba9876543210'.repeat(4), 'hex'),
    );
    const rec = repo.groups.get(group.id)!;
    rec.inviteEmailCount = 7;
    rec.inviteTokenCiphertext = otherCipher.encryptToken(otherCipher.generateToken(), group.id);
    rec.inviteCodeCiphertext = otherCipher.encryptInviteCode(
      otherCipher.generateInviteCode(),
      group.id,
    );

    const degraded = await req('GET', url, 'admin');
    hdr(degraded, 200, 'no-store');
    expect(S.InviteCredentialsSchema.parse(degraded.json())).toEqual({
      inviteEnabled: true,
      hasActiveToken: false,
      inviteToken: null,
      inviteUrl: null,
      inviteCode: null,
      inviteEmailCount: 7,
      inviteEmailCap: S.MAX_INVITE_EMAILS_PER_GROUP,
    });

    nowIso = T2;
    const rotatedRes = await req('POST', `${url}/rotate`, 'admin');
    hdr(rotatedRes, 200, 'no-store');
    const rotated = S.RotateInviteResponseSchema.parse(rotatedRes.json());
    expect(rotated.inviteEnabled).toBe(true);

    const recoveredRes = await req('GET', url, 'admin');
    hdr(recoveredRes, 200, 'no-store');
    expect(S.InviteCredentialsSchema.parse(recoveredRes.json())).toEqual({
      inviteEnabled: true,
      hasActiveToken: true,
      inviteToken: rotated.inviteToken,
      inviteUrl: rotated.inviteUrl,
      inviteCode: rotated.inviteCode,
      inviteEmailCount: 7,
      inviteEmailCap: S.MAX_INVITE_EMAILS_PER_GROUP,
    });

    rec.inviteCodeCiphertext = otherCipher.encryptInviteCode(
      otherCipher.generateInviteCode(),
      group.id,
    );
    const partialRes = await req('GET', url, 'admin');
    hdr(partialRes, 200, 'no-store');
    expect(S.InviteCredentialsSchema.parse(partialRes.json())).toEqual({
      inviteEnabled: true,
      hasActiveToken: true,
      inviteToken: rotated.inviteToken,
      inviteUrl: rotated.inviteUrl,
      inviteCode: null,
      inviteEmailCount: 7,
      inviteEmailCap: S.MAX_INVITE_EMAILS_PER_GROUP,
    });
  });

  it('propagates non-decryption errors from inviteTokenCipher as 500 INTERNAL_ERROR', async () => {
    const baseCipher = new AesGcmInviteTokenCipher(CFG.inviteTokenEncryptionKey);
    let failMode: 'token' | 'code' = 'token';
    const faultyCipher: InviteTokenCipher = {
      generateToken: () => baseCipher.generateToken(),
      hashToken: (token) => baseCipher.hashToken(token),
      encryptToken: (token, groupId) => baseCipher.encryptToken(token, groupId),
      decryptToken: (ciphertext, groupId) => {
        if (failMode === 'token') throw new TypeError('Unexpected cipher failure');
        return baseCipher.decryptToken(ciphertext, groupId);
      },
      generateInviteCode: () => baseCipher.generateInviteCode(),
      encryptInviteCode: (code, groupId) => baseCipher.encryptInviteCode(code, groupId),
      decryptInviteCode: (ciphertext, groupId) => {
        if (failMode === 'code') throw new Error('Unexpected invite code failure');
        return baseCipher.decryptInviteCode(ciphertext, groupId);
      },
    };
    const { req, create } = setup(undefined, faultyCipher);
    const { group } = await create();
    const url = `${G}/${group.id}/invite`;

    err(await req('GET', url, 'admin'), 500, 'INTERNAL_ERROR', 'errors.internalError');

    failMode = 'code';
    err(await req('GET', url, 'admin'), 500, 'INTERNAL_ERROR', 'errors.internalError');
  });
});

describe('Invite preview, join, and rate limiting', () => {
  it('handles preview, idempotent join, status/capacity conflicts, and 429 limits', async () => {
    const { profiles, repo, req, create } = setup();
    const { group, inviteToken } = await create();
    const joinUrl = `${INV}/${inviteToken}/join`;
    const prev = await req('GET', `${INV}/${inviteToken}`, 'member');
    hdr(prev, 200, 'no-store');
    const p = S.InvitePreviewSchema.parse(prev.json());
    expect([p.groupId, p.organizerDisplayName, p.canJoin]).toEqual([group.id, 'Alice', true]);
    expect(prev.body).not.toContain(ADMIN.email);
    const joined = await req('POST', joinUrl, 'member');
    hdr(joined, 201, 'private, no-cache');
    expect(profiles.has(MEMBER.uid)).toBe(true);
    expect(S.JoinGroupResponseSchema.parse(joined.json()).joined).toBe(true);
    const idem = await req('POST', joinUrl, 'member', {});
    expect(idem.statusCode).toBe(200);
    expect(S.JoinGroupResponseSchema.parse(idem.json()).alreadyMember).toBe(true);
    await req('PATCH', `${G}/${group.id}/invite`, 'admin', { inviteEnabled: false });
    err(await req('POST', joinUrl, 'carol'), 409, 'INVITE_DISABLED');
    await req('PATCH', `${G}/${group.id}/invite`, 'admin', { inviteEnabled: true });
    const m = {
      displayName: 'F',
      adminLabel: null,
      avatarUrl: null,
      role: 'MEMBER' as const,
      isParticipating: true,
      hasWishlist: null,
      joinedAt: T1,
    };
    for (let i = 0; i < S.MAX_GROUP_MEMBERS - 2; i += 1)
      repo.seedMember(group.id, { ...m, uid: `f-${i}` });
    err(await req('POST', joinUrl, 'carol'), 409, 'CONFLICT', 'errors.groupFull');
    await req('POST', `${G}/${group.id}/archive`, 'admin');
    err(await req('POST', joinUrl, 'carol'), 409, 'GROUP_ARCHIVED');
    expect((await req('GET', `${INV}/unknown-tok`, 'carol')).statusCode).toBe(404);
    const hitLimit = async (n: number, meth: M, u: string, tok: string) => {
      for (let i = 0; i < n; i += 1) await req(meth, u, tok);
      const limited = await req(meth, u, tok);
      err(limited, 429, 'RATE_LIMITED');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    };
    await hitLimit(S.INVITE_PREVIEW_RATE_LIMIT_MAX, 'GET', `${INV}/${inviteToken}`, 'carol');
    await hitLimit(S.INVITE_JOIN_RATE_LIMIT_MAX, 'POST', `${INV}/x/join`, 'admin');
  });
});

describe('Invite code preview, join, validation, and conflicts', () => {
  it('validates code bodies, previews/joins case-insensitively, and enforces conflicts', async () => {
    const { profiles, repo, req, create } = setup();
    const { group, inviteCode } = await create();
    const badCodeBodies: object[] = [{}, { code: 123 }, { code: '0000-0000' }, { code: 'BAD' }];
    for (const body of badCodeBodies) {
      const e = err(
        await req('POST', CODE_PREV, 'member', body),
        400,
        'VALIDATION_ERROR',
        'errors.invalidInviteCode',
      );
      expect(e.details).toEqual({
        fields: [{ path: 'code', messageKey: 'errors.invalidInviteCode' }],
      });
    }
    const jBad = err(
      await req('POST', CODE_JOIN, 'member', { code: '' }),
      400,
      'VALIDATION_ERROR',
      'errors.invalidInviteCode',
    );
    expect(jBad.details).toEqual({
      fields: [{ path: 'code', messageKey: 'errors.invalidInviteCode' }],
    });
    err(
      await req('POST', CODE_PREV, 'member', { code: inviteCode, extra: true }),
      400,
      'VALIDATION_ERROR',
      'errors.validationFailed',
    );
    err(
      await req('POST', CODE_JOIN, 'member', { code: inviteCode, extra: true }),
      400,
      'VALIDATION_ERROR',
      'errors.validationFailed',
    );
    const unknown = inviteCode === 'K9M4-X7P2' ? 'W8N3-Y6Q4' : 'K9M4-X7P2';
    err(
      await req('POST', CODE_PREV, 'member', { code: unknown }),
      404,
      'NOT_FOUND',
      'errors.invalidInvite',
    );
    err(
      await req('POST', CODE_JOIN, 'member', { code: unknown }),
      404,
      'NOT_FOUND',
      'errors.invalidInvite',
    );

    const messy = `  ${inviteCode.toLowerCase().replace('-', ' ')}  `;
    const prev = await req('POST', CODE_PREV, 'member', { code: messy });
    hdr(prev, 200, 'no-store');
    const p = S.InvitePreviewSchema.parse(prev.json());
    expect([p.groupId, p.organizerDisplayName, p.canJoin]).toEqual([group.id, 'Alice', true]);
    expect(prev.body).not.toContain(ADMIN.email);

    const compact = inviteCode.toLowerCase().replace('-', '');
    const joined = await req('POST', CODE_JOIN, 'member', { code: compact });
    hdr(joined, 201, 'private, no-cache');
    expect(profiles.has(MEMBER.uid)).toBe(true);
    expect(S.JoinGroupResponseSchema.parse(joined.json())).toEqual({
      groupId: group.id,
      joined: true,
      alreadyMember: false,
    });
    const idem = await req('POST', CODE_JOIN, 'member', { code: inviteCode });
    hdr(idem, 200, 'private, no-cache');
    expect(S.JoinGroupResponseSchema.parse(idem.json())).toEqual({
      groupId: group.id,
      joined: false,
      alreadyMember: true,
    });

    await req('PATCH', `${G}/${group.id}/invite`, 'admin', { inviteEnabled: false });
    err(await req('POST', CODE_JOIN, 'carol', { code: inviteCode }), 409, 'INVITE_DISABLED');
    await req('PATCH', `${G}/${group.id}/invite`, 'admin', { inviteEnabled: true });
    const f = {
      displayName: 'F',
      adminLabel: null,
      avatarUrl: null,
      role: 'MEMBER' as const,
      isParticipating: true,
      hasWishlist: null,
      joinedAt: T1,
    };
    for (let i = 0; i < S.MAX_GROUP_MEMBERS - 2; i += 1)
      repo.seedMember(group.id, { ...f, uid: `c-${i}` });
    err(
      await req('POST', CODE_JOIN, 'carol', { code: inviteCode }),
      409,
      'CONFLICT',
      'errors.groupFull',
    );
    await req('POST', `${G}/${group.id}/archive`, 'admin');
    err(await req('POST', CODE_JOIN, 'carol', { code: inviteCode }), 409, 'GROUP_ARCHIVED');
  });
});

describe('Invite code 10-minute sliding-window rate limits', () => {
  it('enforces 429 + Retry-After at 11th code preview and 6th code join', async () => {
    const { req, create } = setup();
    const { inviteCode } = await create();
    for (let i = 0; i < S.INVITE_CODE_PREVIEW_RATE_LIMIT_MAX; i += 1) {
      expect((await req('POST', CODE_PREV, 'carol', { code: inviteCode })).statusCode).toBe(200);
    }
    const prevLim = await req('POST', CODE_PREV, 'carol', { code: inviteCode });
    err(prevLim, 429, 'RATE_LIMITED');
    expect(Number(prevLim.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < S.INVITE_CODE_JOIN_RATE_LIMIT_MAX; i += 1) {
      expect((await req('POST', CODE_JOIN, 'admin', { code: inviteCode })).statusCode).toBe(200);
    }
    const joinLim = await req('POST', CODE_JOIN, 'admin', { code: inviteCode });
    err(joinLim, 429, 'RATE_LIMITED');
    expect(Number(joinLim.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });
});

describe('Member controls and live Pino log redaction', () => {
  it('enforces leave, admin remove, and admin participation toggle across lifecycle', async () => {
    const { repo, req, create } = setup();
    const { group, inviteToken } = await create();
    const [base, partUrl] = [`${G}/${group.id}`, `${G}/${group.id}/admin-participation`];
    await req('POST', `${INV}/${inviteToken}/join`, 'member');
    await req('POST', `${INV}/${inviteToken}/join`, 'carol');
    repo.seedExclusion(group.id, ADMIN.uid, MEMBER.uid);
    err(await req('POST', `${base}/leave`, 'admin'), 409, 'CONFLICT', 'errors.adminCannotLeave');
    const left = await req('POST', `${base}/leave`, 'member');
    expect([left.statusCode, left.body]).toEqual([204, '']);
    const selfDel = await req('DELETE', `${base}/members/${ADMIN.uid}`, 'admin');
    err(selfDel, 400, 'VALIDATION_ERROR', 'errors.cannotRemoveAdmin');
    err(await req('DELETE', `${base}/members/missing`, 'admin'), 404, 'NOT_FOUND');
    err(await req('DELETE', `${base}/members/${CAROL.uid}`, 'carol'), 403, 'FORBIDDEN');
    repo.seedDrawRound(group.id, { drawId: 'drw-1', roundNumber: 1, drawnAt: T2 });
    const dLeave = await req('POST', `${base}/leave`, 'carol');
    err(dLeave, 409, 'CONFLICT', 'errors.cannotLeaveAfterDraw');
    expect((await req('PATCH', partUrl, 'admin', { isParticipating: true })).statusCode).toBe(200);
    err(await req('PATCH', partUrl, 'admin', { isParticipating: false }), 409, 'CONFLICT', REDRAW);
    repo.seedExclusion(group.id, ADMIN.uid, CAROL.uid);
    const optBody = { isParticipating: false, confirmRedrawRequired: true };
    const opt = S.UpdateAdminParticipationResponseSchema.parse(
      (await req('PATCH', partUrl, 'admin', optBody)).json(),
    );
    expect([opt.status, opt.isParticipating]).toEqual(['REDRAW_REQUIRED', false]);
    expect([opt.participatingCount, opt.removedExclusionsCount]).toEqual([1, 1]);
    repo.seedDrawRound(group.id, { drawId: 'drw-2', roundNumber: 2, drawnAt: T2 });
    const cUrl = `${base}/members/${CAROL.uid}`;
    err(await req('DELETE', cUrl, 'admin'), 409, 'CONFLICT', REDRAW);
    const rmRes = await req('DELETE', cUrl, 'admin', { confirmRedrawRequired: true });
    const rm = S.RemoveMemberResponseSchema.parse(rmRes.json());
    expect([rm.removedUid, rm.status, rm.participatingCount]).toEqual([
      CAROL.uid,
      'REDRAW_REQUIRED',
      0,
    ]);
  });

  it('redacts raw invite tokens, invite codes, URLs, referers, and emails in live Pino logs', async () => {
    const chunks: string[] = [];
    const stream = new Writable({ write: (c, _e, cb) => (chunks.push(String(c)), cb()) });
    const { req, create } = setup(stream);
    const { group, inviteToken, inviteUrl, inviteCode } = await create('Secret Log Check');
    const referer = `https://app.example/invite/${inviteToken}`;
    await req('GET', `${INV}/${inviteToken}`, 'member', undefined, { referer });
    await req('POST', `${INV}/${inviteToken}/join`, 'member', {}, { referer });
    await req('POST', CODE_PREV, 'carol', { code: inviteCode });
    await req('POST', CODE_JOIN, 'carol', { code: inviteCode });
    await req('GET', `${G}/${group.id}/invite`, 'admin');
    const rotRes = await req('POST', `${G}/${group.id}/invite/rotate`, 'admin');
    const rot = S.RotateInviteResponseSchema.parse(rotRes.json());
    const logs = chunks.join('');
    expect(logs).toContain('/api/v1/invites/[REDACTED]');
    expect(logs).toContain(CODE_PREV);
    expect(logs).toContain(CODE_JOIN);
    const secrets = [
      inviteToken,
      inviteUrl,
      inviteCode,
      S.normalizeInviteCode(inviteCode)!,
      rot.inviteToken,
      rot.inviteUrl,
      rot.inviteCode,
      S.normalizeInviteCode(rot.inviteCode)!,
    ];
    for (const s of secrets) expect(logs).not.toContain(s);
    for (const email of [ADMIN.email, MEMBER.email]) expect(logs).not.toContain(email);
  });
});
