import * as S from '@ssanta/shared';
import type { DestinationStream } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { AesGcmInviteTokenCipher } from '../src/adapters/aes-gcm-invite-token-cipher.js';
import { unauthenticatedError } from '../src/application/app-error.js';
import { loadServerConfig } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { buildServer } from '../src/http/build-server.js';
import type { Clock } from '../src/ports/clock.js';
import type { VerifiedAuthUser } from '../src/ports/token-verifier.js';
import type { StoredUserProfile } from '../src/ports/user-profile-repository.js';
import { InMemoryDrawRepository } from './support/in-memory-draw-repository.js';
import { InMemoryGroupRepository } from './support/in-memory-group-repository.js';

const [T1, T2] = ['2026-12-10T20:00:00.000Z', '2026-12-10T21:00:00.000Z'];
const [G, NO_STORE, NO_CACHE] = [S.GROUPS_ENDPOINT_PATH, 'no-store', 'private, no-cache'];
const CFG = loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const u = (uid: string, displayName: string, emailVerified = true): VerifiedAuthUser => ({
  uid,
  email: `${uid}@example.com`,
  emailVerified,
  displayName,
  avatarUrl: null,
});
const USERS = new Map([
  ['admin', u('uid-alice', 'Alice')],
  ['bob', u('uid-bob', 'Bob')],
  ['carol', u('uid-carol', 'Carol')],
  ['dave', u('uid-dave', 'Dave')],
  ['outsider', u('uid-eve', 'Eve')],
  ['unv', u('uid-unv', 'Unv', false)],
]);
let srv: ReturnType<typeof buildServer> | null = null;
let nowIso = T1;
const CLOCK: Clock = { now: () => new Date(nowIso) };
const rnd: S.RandomIntFn = (() => {
  let s = 123;
  return (max) => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s % max);
})();
const err = (r: { json(): unknown }) => S.ApiErrorEnvelopeSchema.parse(r.json()).error;
const codeOf = (r: { statusCode: number; json(): unknown }) => [r.statusCode, err(r).code];

function ctx(logStream?: DestinationStream) {
  nowIso = T1;
  const profiles = new Map<string, StoredUserProfile>();
  const groupRepo = new InMemoryGroupRepository();
  const drawRepo = new InMemoryDrawRepository(groupRepo);
  const verifyIdToken = (t: string) =>
    USERS.has(t) ? Promise.resolve(USERS.get(t)!) : Promise.reject(unauthenticatedError());
  const createIfAbsent = (p: StoredUserProfile) =>
    Promise.resolve(profiles.get(p.uid) ?? profiles.set(p.uid, p).get(p.uid)!);
  const server = buildServer({
    config: CFG,
    clock: CLOCK,
    tokenVerifier: { verifyIdToken },
    userProfileRepository: {
      findByUid: (id) => Promise.resolve(profiles.get(id) ?? null),
      createIfAbsent,
      updateWithMemberSnapshotFanout: () => Promise.resolve(null),
    },
    groupRepository: groupRepo,
    drawRepository: drawRepo,
    randomInt: rnd,
    inviteTokenCipher: new AesGcmInviteTokenCipher(CFG.inviteTokenEncryptionKey),
    ...(logStream ? { logger: createLogger('info', logStream) } : {}),
  });
  srv = server;
  const req = (m: 'GET' | 'POST' | 'DELETE', url: string, tok?: string, body?: unknown) =>
    server.inject({
      method: m,
      url,
      ...(tok ? { headers: { authorization: `Bearer ${tok}` } } : {}),
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    });
  const seed = async (keys: readonly string[], isParticipating = true) => {
    const res = await req('POST', G, 'admin', { name: 'Winter', isParticipating });
    const gid = S.CreateGroupResponseSchema.parse(res.json()).group.id;
    for (const k of keys) {
      const m = USERS.get(k)!;
      const b = {
        uid: m.uid,
        displayName: m.displayName!,
        adminLabel: null,
        avatarUrl: null,
        role: 'MEMBER' as const,
      };
      groupRepo.seedMember(gid, { ...b, isParticipating: true, hasWishlist: null, joinedAt: T1 });
    }
    return gid;
  };
  return { server, drawRepo, req, seed };
}

afterEach(async () => {
  await srv?.close();
  srv = null;
});

describe('M3 auth, verification, unconfigured repo & path-param guards', () => {
  it('enforces 401/403, path-param validation, and unconfigured fail-closed 500', async () => {
    const { server, drawRepo, req } = ctx();
    const routes = [
      ['GET', `${G}/g1/exclusions`],
      ['POST', `${G}/g1/exclusions`],
      ['DELETE', `${G}/g1/exclusions/e1`],
      ['POST', `${G}/g1/draw`],
      ['POST', `${G}/g1/redraw`],
      ['GET', `${G}/g1/my-assignment`],
      ['POST', `${G}/g1/draw/disclose`],
    ] as const;
    for (const [m, url] of routes) {
      expect(codeOf(await req(m, url))).toEqual([401, 'UNAUTHENTICATED']);
      expect(codeOf(await req(m, url, 'unv'))).toEqual([403, 'EMAIL_NOT_VERIFIED']);
    }
    for (const bad of ['bad%2Fid', '.%20', '..%20', '__reserved__']) {
      const r1 = await req('GET', `${G}/${bad}/exclusions`, 'admin');
      const r2 = await req('DELETE', `${G}/g1/exclusions/${bad}`, 'admin');
      expect([codeOf(r1), codeOf(r2)]).toEqual([
        [400, 'VALIDATION_ERROR'],
        [400, 'VALIDATION_ERROR'],
      ]);
    }
    expect(drawRepo.callCount).toBe(0);
    await server.close();
    const verifyIdToken = () => Promise.resolve(USERS.get('admin')!);
    srv = buildServer({ config: CFG, clock: CLOCK, tokenVerifier: { verifyIdToken } });
    const h = { authorization: 'Bearer a' };
    const r = await srv.inject({ method: 'GET', url: `${G}/g1/exclusions`, headers: h });
    expect(r.statusCode).toBe(500);
  });
});

describe('Exclusions API (T-05, T-13)', () => {
  it('enforces Admin-only access, normalization, overlaps, cap & live feasibility', async () => {
    const { drawRepo, req, seed } = ctx();
    const gid = await seed(['bob', 'carol', 'dave']);
    const [ep, pair] = [`${G}/${gid}/exclusions`, { sourceUid: 'uid-alice', targetUid: 'uid-bob' }];
    expect((await req('GET', ep, 'bob')).statusCode).toBe(403);
    expect((await req('POST', ep, 'bob', pair)).statusCode).toBe(403);
    expect((await req('DELETE', `${ep}/e1`, 'bob')).statusCode).toBe(403);

    const cRes = await req('POST', ep, 'admin', { sourceUid: 'uid-bob', targetUid: 'uid-alice' });
    expect([cRes.statusCode, cRes.headers['cache-control']]).toEqual([201, NO_CACHE]);
    const c = S.CreateExclusionResponseSchema.parse(cRes.json());
    expect([c.exclusion.sourceUid, c.exclusion.targetUid, c.exclusion.direction]).toEqual([
      'uid-alice',
      'uid-bob',
      'BIDIRECTIONAL',
    ]);
    const dup = await req('POST', ep, 'admin', { ...pair, direction: 'ONE_WAY' });
    const self = await req('POST', ep, 'admin', { sourceUid: 'uid-alice', targetUid: 'uid-alice' });
    const nonM = await req('POST', ep, 'admin', { sourceUid: 'uid-alice', targetUid: 'uid-eve' });
    expect([codeOf(dup), self.statusCode, nonM.statusCode]).toEqual([[409, 'CONFLICT'], 400, 400]);

    const lRes = await req('GET', ep, 'admin');
    expect([lRes.statusCode, lRes.headers['cache-control']]).toEqual([200, NO_STORE]);
    expect(S.ListExclusionsResponseSchema.parse(lRes.json()).exclusions).toHaveLength(1);
    const dRes = await req('DELETE', `${ep}/${c.exclusion.id}`, 'admin');
    expect(S.DeleteExclusionResponseSchema.parse(dRes.json()).deletedId).toBe(c.exclusion.id);

    const mk = (i: number) => ({
      id: `e-${i}`,
      sourceUid: `u-${i}`,
      targetUid: `v-${i}`,
      direction: 'ONE_WAY' as const,
      key: `u-${i}->v-${i}`,
      createdAt: T1,
    });
    const maxRules = Array.from({ length: S.MAX_EXCLUSIONS_PER_GROUP }, (_, i) => mk(i));
    drawRepo.exclusionsByGroup.set(gid, maxRules);
    expect(codeOf(await req('POST', ep, 'admin', pair))).toEqual([409, 'CONFLICT']);
  });
});

describe('Draw feasibility & non-participating Admin (T-06, A-6)', () => {
  it('blocks < 3 or infeasible draws with 422 and enforces non-participating Admin 404', async () => {
    const { req, seed } = ctx();
    const small = await seed(['bob', 'carol'], false);
    const min = await req('POST', `${G}/${small}/draw`, 'admin');
    expect(codeOf(min)).toEqual([422, 'MIN_PARTICIPANTS_NOT_MET']);
    expect(err(min).details).toEqual({ participatingCount: 2, minRequired: 3 });

    const infGid = await seed(['bob', 'carol']);
    const pair = { sourceUid: 'uid-alice', targetUid: 'uid-bob' };
    await req('POST', `${G}/${infGid}/exclusions`, 'admin', pair);
    const inf = await req('POST', `${G}/${infGid}/draw`, 'admin');
    expect(codeOf(inf)).toEqual([422, 'DRAW_INFEASIBLE']);
    expect(err(inf).details).toHaveProperty('diagnostic');
    const rdOpen = await req('POST', `${G}/${infGid}/redraw`, 'admin', { confirmRedraw: true });
    expect(rdOpen.statusCode).toBe(409);

    const np = await seed(['bob', 'carol', 'dave'], false);
    expect((await req('POST', `${G}/${np}/draw`, 'admin')).statusCode).toBe(201);
    expect((await req('GET', `${G}/${np}/my-assignment`, 'admin')).statusCode).toBe(404);
  });
});

describe('Draw, Re-Draw, Assignment, Disclose & Pino Redaction (T-07 to T-10, T-13, T-14)', () => {
  it('runs draw/redraw, enforces self-only assignment, strict disclose order, archive & Pino redaction', async () => {
    const chunks: string[] = [];
    const { server, drawRepo, req, seed } = ctx({ write: (c) => void chunks.push(c) });
    const gid = await seed(['bob', 'carol', 'dave']);
    const [drU, rdU] = [`${G}/${gid}/draw`, `${G}/${gid}/redraw`];
    const [myU, diU] = [`${G}/${gid}/my-assignment`, `${G}/${gid}/draw/disclose`];
    expect((await req('GET', myU, 'bob')).statusCode).toBe(409);

    const dr = await req('POST', drU, 'admin');
    expect([dr.statusCode, dr.headers['cache-control']]).toEqual([201, NO_CACHE]);
    const sum = S.DrawRoundSummarySchema.parse(dr.json());
    expect([sum.roundNumber, sum.inviteEnabled]).toEqual([1, false]);
    const rawDetail = JSON.stringify((await req('GET', `${G}/${gid}`, 'admin')).json());
    for (const k of ['pairs', 'assignments', 'giftee', 'santaUid', 'exclusions'])
      expect(rawDetail).not.toContain(`"${k}"`);

    const wl = { itemCount: 2, visibility: 'SANTA_ONLY' as const, updatedAt: T1 };
    drawRepo.seedWishlistSummary(gid, 'uid-bob', wl);
    const my = await req('GET', myU, 'admin');
    expect([my.statusCode, my.headers['cache-control']]).toEqual([200, NO_STORE]);
    expect(S.MyAssignmentResponseSchema.parse(my.json()).giftee.uid).not.toBe('uid-alice');
    expect((await req('GET', myU, 'outsider')).statusCode).toBe(403);

    expect((await req('POST', `${G}/missing/draw/disclose`, 'admin')).statusCode).toBe(404);
    expect((await req('POST', diU, 'bob')).statusCode).toBe(403);
    const bads = [undefined, {}, { confirmSpoilSurprise: false }, { confirmSpoilSurprise: 'y' }];
    for (const b of bads) {
      expect(codeOf(await req('POST', diU, 'admin', b))).toEqual([
        400,
        'SPOILER_CONFIRMATION_REQUIRED',
      ]);
    }
    const extra = await req('POST', diU, 'admin', { confirmSpoilSurprise: true, x: 1 });
    expect(codeOf(extra)).toEqual([400, 'VALIDATION_ERROR']);

    const okD = await req('POST', diU, 'admin', { confirmSpoilSurprise: true });
    expect([okD.statusCode, okD.headers['cache-control']]).toEqual([200, NO_STORE]);
    expect(S.DiscloseMatchGraphResponseSchema.parse(okD.json()).pairs).toHaveLength(4);
    const discAudit = drawRepo.auditEvents.find((e) => e.type === 'MATCH_GRAPH_DISCLOSED');
    expect(discAudit?.metadata).toEqual({ drawId: sum.drawId, roundNumber: 1 });

    expect((await req('POST', rdU, 'admin', { confirmRedraw: false })).statusCode).toBe(400);
    nowIso = T2;
    const rd = await req('POST', rdU, 'admin', { confirmRedraw: true });
    expect([rd.statusCode, S.DrawRoundSummarySchema.parse(rd.json()).roundNumber]).toEqual([
      201, 2,
    ]);

    await req('POST', `${G}/${gid}/archive`, 'admin');
    const aEx = await req('POST', `${G}/${gid}/exclusions`, 'admin', {
      sourceUid: 'uid-alice',
      targetUid: 'uid-bob',
    });
    const aDr = await req('POST', drU, 'admin');
    const aRd = await req('POST', rdU, 'admin', { confirmRedraw: true });
    expect([codeOf(aEx), codeOf(aDr), codeOf(aRd)]).toEqual([
      [409, 'GROUP_ARCHIVED'],
      [409, 'GROUP_ARCHIVED'],
      [409, 'GROUP_ARCHIVED'],
    ]);
    expect((await req('GET', myU, 'bob')).statusCode).toBe(200);
    expect((await req('POST', diU, 'admin', { confirmSpoilSurprise: true })).statusCode).toBe(200);

    server.log.info(
      {
        assignments: [{ giverUid: 'sec-g1', receiverUid: 'sec-r1' }],
        pairs: [{ giver: 'sec-g2', receiver: 'sec-r2' }],
        exclusions: [{ sourceUid: 'sec-s1', targetUid: 'sec-t1' }],
        recipientUid: 'sec-rec1',
        giftee: { uid: 'sec-gf1' },
      },
      'M3 redaction probe',
    );
    const raw = chunks.join('');
    const leak = [
      'sec-g1',
      'sec-r1',
      'sec-g2',
      'sec-r2',
      'sec-s1',
      'sec-t1',
      'sec-rec1',
      'sec-gf1',
    ];
    for (const s of [...leak, 'uid-alice']) expect(raw).not.toContain(s);
  });
});
