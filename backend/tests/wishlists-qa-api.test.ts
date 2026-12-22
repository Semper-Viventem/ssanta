import * as S from '@ssanta/shared';
import type { DestinationStream } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { AesGcmInviteTokenCipher } from '../src/adapters/aes-gcm-invite-token-cipher.js';
import { unauthenticatedError } from '../src/application/app-error.js';
import { decodeQaCursor, encodeQaCursor } from '../src/application/qa-use-cases.js';
import { loadServerConfig } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { buildServer } from '../src/http/build-server.js';
import type { Clock } from '../src/ports/clock.js';
import type { VerifiedAuthUser } from '../src/ports/token-verifier.js';
import type { StoredUserProfile } from '../src/ports/user-profile-repository.js';
import { InMemoryDrawRepository } from './support/in-memory-draw-repository.js';
import { InMemoryGroupRepository } from './support/in-memory-group-repository.js';
import { InMemoryQaRepository } from './support/in-memory-qa-repository.js';
import { InMemoryWishlistRepository } from './support/in-memory-wishlist-repository.js';

const [T1, T2, T3] = [
  '2026-12-10T20:00:00.000Z',
  '2026-12-10T20:05:00.000Z',
  '2026-12-10T20:10:00.000Z',
];
const [G, NO_STORE] = [S.GROUPS_ENDPOINT_PATH, 'no-store'];
const CFG = loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const makeUser = (uid: string, displayName: string, emailVerified = true): VerifiedAuthUser => ({
  uid,
  email: `${uid}@example.com`,
  emailVerified,
  displayName,
  avatarUrl: null,
});
const USERS = new Map([
  ['admin', makeUser('uid-alice', 'Alice')],
  ['bob', makeUser('uid-bob', 'Bob')],
  ['carol', makeUser('uid-carol', 'Carol')],
  ['dave', makeUser('uid-dave', 'Dave')],
  ['outsider', makeUser('uid-eve', 'Eve')],
  ['unv', makeUser('uid-unv', 'Unv', false)],
]);
const TOKEN_BY_UID = new Map([...USERS.entries()].map(([tok, u]) => [u.uid, tok]));
let srv: ReturnType<typeof buildServer> | null = null;
let nowIso = T1;
const CLOCK: Clock = { now: () => new Date(nowIso) };
const makeRnd = (): S.RandomIntFn => {
  let s = 321;
  return (max) => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s % max);
};
const errOf = (r: { json(): unknown }) => S.ApiErrorEnvelopeSchema.parse(r.json()).error;
const codeOf = (r: { statusCode: number; json(): unknown }) => [r.statusCode, errOf(r).code];

function setupServer(logStream?: DestinationStream) {
  nowIso = T1;
  const profiles = new Map<string, StoredUserProfile>();
  const groupRepo = new InMemoryGroupRepository();
  const drawRepo = new InMemoryDrawRepository(groupRepo);
  const wishlistRepo = new InMemoryWishlistRepository(groupRepo, drawRepo);
  const qaRepo = new InMemoryQaRepository(groupRepo, drawRepo);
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
    wishlistRepository: wishlistRepo,
    qaRepository: qaRepo,
    randomInt: makeRnd(),
    inviteTokenCipher: new AesGcmInviteTokenCipher(CFG.inviteTokenEncryptionKey),
    ...(logStream ? { logger: createLogger('info', logStream) } : {}),
  });
  srv = server;
  const req = (m: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, tok?: string, body?: unknown) =>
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
      groupRepo.seedMember(gid, {
        uid: m.uid,
        displayName: m.displayName!,
        adminLabel: null,
        avatarUrl: null,
        role: 'MEMBER',
        isParticipating: true,
        hasWishlist: null,
        joinedAt: T1,
      });
    }
    return gid;
  };
  return { server, groupRepo, drawRepo, wishlistRepo, qaRepo, req, seed };
}

afterEach(async () => {
  await srv?.close();
  srv = null;
});

describe('M4 auth, verification, cursor codec, path validation & fail-closed 500', () => {
  it('enforces 401/403, path validation, cursor codec, and unconfigured fail-closed 500', async () => {
    const { server, wishlistRepo, qaRepo, req } = setupServer();
    const routes = [
      ['GET', `${G}/g1/wishlists`],
      ['PUT', `${G}/g1/wishlists/me`],
      ['GET', `${G}/g1/qa/threads`],
      ['GET', `${G}/g1/qa/threads/t1/messages`],
      ['POST', `${G}/g1/qa/threads/t1/messages`],
    ] as const;
    for (const [m, url] of routes) {
      expect(codeOf(await req(m, url))).toEqual([401, 'UNAUTHENTICATED']);
      expect(codeOf(await req(m, url, 'unv'))).toEqual([403, 'EMAIL_NOT_VERIFIED']);
    }
    for (const bad of ['bad%2Fid', '__reserved__']) {
      expect(codeOf(await req('GET', `${G}/${bad}/wishlists`, 'admin'))).toEqual([
        400,
        'VALIDATION_ERROR',
      ]);
      expect(codeOf(await req('GET', `${G}/g1/qa/threads/${bad}/messages`, 'admin'))).toEqual([
        400,
        'VALIDATION_ERROR',
      ]);
    }
    expect(wishlistRepo.callCount + qaRepo.callCount).toBe(0);
    const enc = encodeQaCursor('msg-123');
    expect(decodeQaCursor(enc)).toBe('msg-123');
    expect(() => decodeQaCursor('not valid!')).toThrow();
    expect(() =>
      decodeQaCursor(Buffer.from('{"id":"x","extra":1}').toString('base64url')),
    ).toThrow();
    await server.close();
    const verifyIdToken = () => Promise.resolve(USERS.get('admin')!);
    srv = buildServer({ config: CFG, clock: CLOCK, tokenVerifier: { verifyIdToken } });
    const headers = { authorization: 'Bearer a' };
    const rW = await srv.inject({ method: 'GET', url: `${G}/g1/wishlists`, headers });
    const rQ = await srv.inject({ method: 'GET', url: `${G}/g1/qa/threads`, headers });
    expect([rW.statusCode, rQ.statusCode]).toEqual([500, 500]);
  });
});

describe('Wishlists HTTP Contract & Secrecy (T-11, T-13, A-6)', () => {
  it('filters SANTA_ONLY strictly server-side, protects non-participating Admin & validates input', async () => {
    const { req, seed } = setupServer();
    const gid = await seed(['bob', 'carol', 'dave']);
    const [wUrl, meUrl] = [`${G}/${gid}/wishlists`, `${G}/${gid}/wishlists/me`];

    const badPayloads = [
      { visibility: 'SANTA_ONLY', items: [{ title: 'X', url: 'javascript:alert(1)' }] },
      { visibility: 'SANTA_ONLY', items: [{ title: 'X', approxPrice: null, currency: 'USD' }] },
      {
        visibility: 'SANTA_ONLY',
        items: [
          { id: 'dup', title: 'A' },
          { id: 'dup', title: 'B' },
        ],
      },
      { visibility: 'SANTA_ONLY', items: [{ title: 'X', isPurchased: true }] },
      {
        visibility: 'SANTA_ONLY',
        items: Array.from({ length: S.MAX_WISHLIST_ITEMS + 1 }, (_, i) => ({ title: `I-${i}` })),
      },
    ];
    for (const payload of badPayloads) {
      expect(codeOf(await req('PUT', meUrl, 'bob', payload))).toEqual([400, 'VALIDATION_ERROR']);
    }

    const putBob = await req('PUT', meUrl, 'bob', {
      visibility: 'SANTA_ONLY',
      items: [{ title: 'Secret Kettle', approxPrice: 45, currency: null }],
    });
    expect([putBob.statusCode, putBob.headers['cache-control']]).toEqual([200, NO_STORE]);
    await req('PUT', meUrl, 'carol', { visibility: 'EVERYONE', items: [{ title: 'Public Book' }] });
    await req('PUT', meUrl, 'admin', { visibility: 'EVERYONE', items: [{ title: 'Admin Draft' }] });

    const preDraw = await req('GET', wUrl, 'admin');
    expect([preDraw.statusCode, preDraw.headers['cache-control']]).toEqual([200, NO_STORE]);
    const preParsed = S.GetGroupWishlistsResponseSchema.parse(preDraw.json());
    expect(preParsed.otherWishlists.map((w) => w.owner.uid)).toEqual(['uid-carol']);

    await req('PATCH', `${G}/${gid}/admin-participation`, 'admin', { isParticipating: false });
    expect(codeOf(await req('PUT', meUrl, 'admin', { visibility: 'EVERYONE', items: [] }))).toEqual(
      [403, 'FORBIDDEN'],
    );
    const npAdmin = S.GetGroupWishlistsResponseSchema.parse(
      (await req('GET', wUrl, 'admin')).json(),
    );
    expect(npAdmin.ownWishlist).toBeNull();
    expect(npAdmin.otherWishlists.map((w) => w.owner.uid)).toEqual(['uid-carol']);
    const bobPre = S.GetGroupWishlistsResponseSchema.parse((await req('GET', wUrl, 'bob')).json());
    expect(bobPre.otherWishlists.map((w) => w.owner.uid)).toEqual(['uid-carol']);
  });

  it('enforces empty-wishlist 400 when absent and deletes cleanly when removing the last item', async () => {
    const { wishlistRepo, req, seed } = setupServer();
    const gid = await seed(['bob', 'carol']);
    const [wUrl, meUrl] = [`${G}/${gid}/wishlists`, `${G}/${gid}/wishlists/me`];

    const emptyCreate = await req('PUT', meUrl, 'bob', { visibility: 'SANTA_ONLY', items: [] });
    expect(codeOf(emptyCreate)).toEqual([400, 'VALIDATION_ERROR']);
    expect(errOf(emptyCreate)).toMatchObject({
      messageKey: 'errors.wishlistEmptyNotAllowed',
      details: { fields: [{ path: 'items', messageKey: 'errors.wishlistEmptyNotAllowed' }] },
    });

    const added = await req('PUT', meUrl, 'bob', {
      visibility: 'EVERYONE',
      items: [{ title: 'Tea Infuser' }],
    });
    expect(added.statusCode).toBe(200);

    const cleared = await req('PUT', meUrl, 'bob', { visibility: 'EVERYONE', items: [] });
    expect([cleared.statusCode, cleared.headers['cache-control']]).toEqual([200, NO_STORE]);
    expect(S.OwnWishlistSchema.parse(cleared.json())).toEqual({
      ownerUid: 'uid-bob',
      visibility: 'EVERYONE',
      items: [],
      updatedAt: T1,
    });
    expect(wishlistRepo.wishlists.has(`${gid}:uid-bob`)).toBe(false);

    const afterClear = S.GetGroupWishlistsResponseSchema.parse(
      (await req('GET', wUrl, 'bob')).json(),
    );
    expect(afterClear.ownWishlist).toBeNull();
    expect(codeOf(await req('PUT', meUrl, 'bob', { visibility: 'EVERYONE', items: [] }))).toEqual([
      400,
      'VALIDATION_ERROR',
    ]);

    wishlistRepo.wishlists.set(`${gid}:uid-carol`, {
      ownerUid: 'uid-carol',
      visibility: 'EVERYONE',
      items: [],
      updatedAt: T1,
    });
    const bobView = S.GetGroupWishlistsResponseSchema.parse((await req('GET', wUrl, 'bob')).json());
    expect(bobView.otherWishlists).toEqual([]);
  });
});

describe('Wishlists Post-Draw Secrecy & Lifecycle (T-11, T-13)', () => {
  it('enforces post-draw SANTA_ONLY secrecy even post-disclose, REDRAW_REQUIRED & ARCHIVED', async () => {
    const { drawRepo, req, seed } = setupServer();
    const gid = await seed(['bob', 'carol', 'dave'], false);
    const [wUrl, meUrl] = [`${G}/${gid}/wishlists`, `${G}/${gid}/wishlists/me`];
    await req('PUT', meUrl, 'bob', { visibility: 'SANTA_ONLY', items: [{ title: 'Bob Secret' }] });
    await req('PUT', meUrl, 'carol', {
      visibility: 'EVERYONE',
      items: [{ title: 'Carol Public' }],
    });
    await req('POST', `${G}/${gid}/draw`, 'admin');
    await req('POST', `${G}/${gid}/draw/disclose`, 'admin', { confirmSpoilSurprise: true });

    const adminAfterDisclose = S.GetGroupWishlistsResponseSchema.parse(
      (await req('GET', wUrl, 'admin')).json(),
    );
    expect(adminAfterDisclose.otherWishlists.map((w) => w.owner.uid)).toEqual(['uid-carol']);

    const draw = drawRepo.drawsByGroup.get(gid)!;
    const bobSantaUid = [...draw.assignments.values()].find(
      (a) => a.receiverUid === 'uid-bob',
    )!.giverUid;
    const thirdUid = [...draw.assignments.values()].find(
      (a) => a.giverUid !== bobSantaUid && a.giverUid !== 'uid-bob',
    )!.giverUid;
    const santaRes = S.GetGroupWishlistsResponseSchema.parse(
      (await req('GET', wUrl, TOKEN_BY_UID.get(bobSantaUid)!)).json(),
    );
    expect(santaRes.otherWishlists[0]).toMatchObject({
      owner: { uid: 'uid-bob' },
      visibility: 'SANTA_ONLY',
      isAssignedGiftee: true,
    });
    const thirdRes = S.GetGroupWishlistsResponseSchema.parse(
      (await req('GET', wUrl, TOKEN_BY_UID.get(thirdUid)!)).json(),
    );
    expect(thirdRes.otherWishlists.some((w) => w.owner.uid === 'uid-bob')).toBe(false);

    await req('POST', `${G}/${gid}/archive`, 'admin');
    expect(codeOf(await req('PUT', meUrl, 'bob', { visibility: 'EVERYONE', items: [] }))).toEqual([
      409,
      'GROUP_ARCHIVED',
    ]);
    const archivedSanta = S.GetGroupWishlistsResponseSchema.parse(
      (await req('GET', wUrl, TOKEN_BY_UID.get(bobSantaUid)!)).json(),
    );
    expect(archivedSanta.otherWishlists[0]?.owner.uid).toBe('uid-bob');
    expect(codeOf(await req('GET', wUrl, 'outsider'))).toEqual([403, 'FORBIDDEN']);
  });
});

describe('Anonymous Q&A HTTP Contract, Identity Masking & Pagination (T-12)', () => {
  it('enforces dual-thread masking, 404 isolation, cursor validation, pagination & prior-round lockout', async () => {
    const { drawRepo, req, seed } = setupServer();
    const gid = await seed(['bob', 'carol', 'dave']);
    const thUrl = `${G}/${gid}/qa/threads`;
    const openTh = await req('GET', thUrl, 'bob');
    expect([openTh.statusCode, openTh.headers['cache-control']]).toEqual([200, NO_STORE]);
    expect(S.ListQaThreadsResponseSchema.parse(openTh.json())).toEqual({
      asSanta: null,
      asGiftee: null,
    });

    await req('POST', `${G}/${gid}/draw`, 'admin');
    const draw = drawRepo.drawsByGroup.get(gid)!;
    const aliceAssign = draw.assignments.get('uid-alice')!;
    const gifteeTok = TOKEN_BY_UID.get(aliceAssign.receiverUid)!;
    const thirdTok = TOKEN_BY_UID.get(
      [...draw.assignments.keys()].find(
        (uid) => uid !== 'uid-alice' && uid !== aliceAssign.receiverUid,
      )!,
    )!;
    const tid = aliceAssign.qaThreadId;
    const msgUrl = `${thUrl}/${tid}/messages`;

    const gfThreads = await req('GET', thUrl, gifteeTok);
    const gfParsed = S.ListQaThreadsResponseSchema.parse(gfThreads.json());
    expect(gfParsed.asGiftee).toMatchObject({
      threadId: tid,
      role: 'GIFTEE',
      counterpartAliasKey: 'qa.yourSecretSanta',
      status: 'ACTIVE',
    });
    expect(JSON.stringify(gfParsed.asGiftee)).not.toContain('uid-alice');
    expect(JSON.stringify(gfParsed.asGiftee)).not.toContain('Alice');

    expect(codeOf(await req('POST', msgUrl, 'admin', { body: 'Hi', senderRole: 'SANTA' }))).toEqual(
      [400, 'VALIDATION_ERROR'],
    );
    const m1 = await req('POST', msgUrl, 'admin', { body: 'Coffee or tea?' });
    expect([m1.statusCode, m1.headers['cache-control']]).toEqual([201, NO_STORE]);
    expect(S.QaMessageSchema.parse(m1.json())).toMatchObject({
      senderRole: 'SANTA',
      isOwnMessage: true,
      body: 'Coffee or tea?',
    });
    nowIso = T2;
    const m2 = await req('POST', msgUrl, gifteeTok, { body: 'Dark roast coffee!' });
    expect(S.QaMessageSchema.parse(m2.json())).toMatchObject({
      senderRole: 'GIFTEE',
      isOwnMessage: true,
    });

    const page1 = await req('GET', `${msgUrl}?limit=1`, gifteeTok);
    expect([page1.statusCode, page1.headers['cache-control']]).toEqual([200, NO_STORE]);
    const p1 = S.ListQaMessagesResponseSchema.parse(page1.json());
    expect([p1.viewerRole, p1.messages.length, p1.messages[0]?.isOwnMessage]).toEqual([
      'GIFTEE',
      1,
      false,
    ]);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = S.ListQaMessagesResponseSchema.parse(
      (await req('GET', `${msgUrl}?limit=1&cursor=${p1.nextCursor}`, gifteeTok)).json(),
    );
    expect([p2.messages[0]?.body, p2.nextCursor]).toEqual(['Dark roast coffee!', null]);

    expect(codeOf(await req('GET', `${msgUrl}?cursor=bad!`, gifteeTok))).toEqual([
      400,
      'VALIDATION_ERROR',
    ]);
    expect(errOf(await req('GET', `${msgUrl}?cursor=bad!`, gifteeTok)).messageKey).toBe(
      'errors.invalidPaginationCursor',
    );
    expect(codeOf(await req('GET', `${msgUrl}?limit=0x10`, gifteeTok))).toEqual([
      400,
      'VALIDATION_ERROR',
    ]);
    expect(codeOf(await req('GET', `${msgUrl}?cursor=bogus_cursor`, thirdTok))).toEqual([
      404,
      'NOT_FOUND',
    ]);
    expect(codeOf(await req('POST', msgUrl, thirdTok, { body: 'Snooping' }))).toEqual([
      404,
      'NOT_FOUND',
    ]);

    nowIso = T3;
    await req('POST', `${G}/${gid}/redraw`, 'admin', { confirmRedraw: true });
    expect(codeOf(await req('GET', msgUrl, 'admin'))).toEqual([404, 'NOT_FOUND']);
    expect(codeOf(await req('POST', msgUrl, gifteeTok, { body: 'Stale' }))).toEqual([
      404,
      'NOT_FOUND',
    ]);
  });
});

describe('Anonymous Q&A Opted-Out Admin 404, Lifecycle 409, Rate Limit & Pino Spy (T-12 to T-14)', () => {
  it('enforces opted-out Admin 404, REDRAW_REQUIRED 409, ARCHIVED 409, 30/10m rate limit & Pino zero-leak', async () => {
    const chunks: string[] = [];
    const { server, drawRepo, req, seed } = setupServer({ write: (c) => void chunks.push(c) });
    const gid = await seed(['bob', 'carol', 'dave']);
    await req('POST', `${G}/${gid}/draw`, 'admin');
    const draw = drawRepo.drawsByGroup.get(gid)!;
    const aliceTid = draw.assignments.get('uid-alice')!.qaThreadId;
    const bobAssign = draw.assignments.get('uid-bob')!;
    const bobTid = bobAssign.qaThreadId;
    const bobMsgUrl = `${G}/${gid}/qa/threads/${bobTid}/messages`;

    expect(codeOf(await req('GET', bobMsgUrl, 'admin'))).toEqual([404, 'NOT_FOUND']);
    expect(codeOf(await req('POST', bobMsgUrl, 'admin', { body: 'Admin peek' }))).toEqual([
      404,
      'NOT_FOUND',
    ]);

    for (let i = 0; i < S.QA_MESSAGE_RATE_LIMIT_MAX; i += 1) {
      expect((await req('POST', bobMsgUrl, 'bob', { body: `Secret Q ${i}` })).statusCode).toBe(201);
    }
    const limited = await req('POST', bobMsgUrl, 'bob', { body: 'Over limit' });
    expect(codeOf(limited)).toEqual([429, 'RATE_LIMITED']);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    await req('PATCH', `${G}/${gid}/admin-participation`, 'admin', {
      isParticipating: false,
      confirmRedrawRequired: true,
    });
    expect(codeOf(await req('GET', `${G}/${gid}/qa/threads`, 'admin'))).toEqual([403, 'FORBIDDEN']);
    expect(
      codeOf(await req('GET', `${G}/${gid}/qa/threads/${aliceTid}/messages`, 'admin')),
    ).toEqual([404, 'NOT_FOUND']);
    expect(
      codeOf(
        await req('POST', `${G}/${gid}/qa/threads/${aliceTid}/messages`, 'admin', { body: 'Hi' }),
      ),
    ).toEqual([404, 'NOT_FOUND']);
    const pausedGet = await req('GET', bobMsgUrl, 'bob');
    expect(S.ListQaMessagesResponseSchema.parse(pausedGet.json()).status).toBe('PAUSED');
    const pausedPost = await req('POST', bobMsgUrl, TOKEN_BY_UID.get(bobAssign.receiverUid)!, {
      body: 'Reply while paused',
    });
    expect(codeOf(pausedPost)).toEqual([409, 'CONFLICT']);
    expect(errOf(pausedPost).messageKey).toBe('errors.qaThreadPaused');

    await req('POST', `${G}/${gid}/archive`, 'admin');
    expect(
      codeOf(
        await req('POST', bobMsgUrl, TOKEN_BY_UID.get(bobAssign.receiverUid)!, { body: 'Arch' }),
      ),
    ).toEqual([409, 'GROUP_ARCHIVED']);
    expect(codeOf(await req('POST', bobMsgUrl, 'admin', { body: 'Non-pair in arch' }))).toEqual([
      404,
      'NOT_FOUND',
    ]);

    server.log.info(
      {
        title: 'leak-title-1',
        body: 'leak-body-1',
        notes: 'leak-notes-1',
        wishlist: { items: [{ title: 'leak-wl-item' }] },
        wishlists: ['leak-wl-2'],
        ownWishlist: { ownerUid: 'leak-own' },
        otherWishlists: [{ owner: 'leak-other' }],
        messages: [{ body: 'leak-msg-1' }],
        asSanta: { threadId: 'leak-santa-th' },
        asGiftee: { threadId: 'leak-giftee-th' },
      },
      'M4 redaction probe',
    );
    const rawLogs = chunks.join('');
    for (const secret of [
      'leak-title-1',
      'leak-body-1',
      'leak-notes-1',
      'leak-wl-item',
      'leak-wl-2',
      'leak-own',
      'leak-other',
      'leak-msg-1',
      'leak-santa-th',
      'leak-giftee-th',
      'Secret Q 0',
    ]) {
      expect(rawLogs).not.toContain(secret);
    }
    expect(rawLogs).toContain(`/api/v1/groups/${gid}/qa/threads`);
  });
});
