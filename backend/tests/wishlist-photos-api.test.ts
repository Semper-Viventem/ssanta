import { Readable } from 'node:stream';
import * as S from '@ssanta/shared';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AesGcmInviteTokenCipher } from '../src/adapters/aes-gcm-invite-token-cipher.js';
import { unauthenticatedError } from '../src/application/app-error.js';
import { loadServerConfig } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { buildServer } from '../src/http/build-server.js';
import type { VerifiedAuthUser } from '../src/ports/token-verifier.js';
import type { StoredUserProfile } from '../src/ports/user-profile-repository.js';
import type { WishlistPhotoImageProcessor } from '../src/ports/wishlist-photo-image-processor.js';
import { InMemoryDrawRepository } from './support/in-memory-draw-repository.js';
import { InMemoryGroupRepository } from './support/in-memory-group-repository.js';
import { InMemoryObjectStorage } from './support/in-memory-object-storage.js';
import { InMemoryWishlistRepository } from './support/in-memory-wishlist-repository.js';
import { createMemoryLogCapture } from './support/memory-log-capture.js';

const T1 = '2026-12-10T20:00:00.000Z';
const [G, NO_STORE, PRIV_NO_STORE, SANDBOX_CSP] = [
  S.GROUPS_ENDPOINT_PATH,
  'no-store',
  'private, no-store',
  "default-src 'none'; sandbox",
];
const [CHUNK_EXTRA, LARGE_W, LARGE_H, SCALED_H, PNG_PX] = [1024, 2000, 1000, 800, 64];
const CFG = loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const mkU = (uid: string, name: string, emailVerified = true): VerifiedAuthUser => ({
  uid,
  email: `${uid}@example.com`,
  emailVerified,
  displayName: name,
  avatarUrl: null,
});
const USERS = new Map(
  [
    ['admin', 'uid-alice', 'Alice', true],
    ['bob', 'uid-bob', 'Bob', true],
    ['carol', 'uid-carol', 'Carol', true],
    ['dave', 'uid-dave', 'Dave', true],
    ['outsider', 'uid-eve', 'Eve', true],
    ['unv', 'uid-unv', 'Unv', false],
  ].map(([k, uid, n, v]) => [k as string, mkU(uid as string, n as string, v as boolean)]),
);
const TOK = new Map([...USERS.entries()].map(([t, x]) => [x.uid, t]));
let activeSrv: ReturnType<typeof buildServer> | null = null;

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Res = { statusCode: number; headers: Record<string, unknown>; json(): unknown };
const expectErr = (r: Res, st: number, code: string, key?: string) => {
  expect([r.statusCode, r.headers['cache-control']]).toEqual([st, NO_STORE]);
  const e = S.ApiErrorEnvelopeSchema.parse(r.json()).error;
  expect(e.code).toBe(code);
  if (key) expect(e.messageKey).toBe(key);
};
const upUrl = (g: string, i: string) => `${G}/${g}/wishlists/me/items/${i}/photos`;
const pPath = (g: string, u: string, p: string) => `wishlist-photos/${g}/${u}/${p}.webp`;
const makeRng = (): S.RandomIntFn => {
  let s = 321;
  return (max) => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s % max);
};
const parsePhotoId = (r: Res) => S.UploadWishlistItemPhotoResponseSchema.parse(r.json()).photo.id;
const makeImg = (w: number, h: number, fmt: 'jpeg' | 'png') => {
  const s = sharp({
    create: { width: w, height: h, channels: 4, background: { r: 200, g: 50, b: 60, alpha: 1 } },
  });
  return fmt === 'jpeg'
    ? s
        .jpeg()
        .withExif({ IFD0: { Make: 'SecretCameraMake' } })
        .toBuffer()
    : s.png().toBuffer();
};
const MEMBER_DEFAULTS = {
  adminLabel: null,
  avatarUrl: null,
  role: 'MEMBER' as const,
  isParticipating: true,
  hasWishlist: null,
  joinedAt: T1,
};

function createHarness(
  o: { withStorage?: boolean; proc?: WishlistPhotoImageProcessor; logs?: boolean } = {},
) {
  const profiles = new Map<string, StoredUserProfile>();
  const groupRepo = new InMemoryGroupRepository();
  const drawRepo = new InMemoryDrawRepository(groupRepo);
  const wishlistRepo = new InMemoryWishlistRepository(groupRepo, drawRepo);
  const storage = o.withStorage === false ? undefined : new InMemoryObjectStorage();
  const logCapture = o.logs ? createMemoryLogCapture() : null;
  let seq = 0;

  const verifyIdToken = (t: string) =>
    USERS.has(t) ? Promise.resolve(USERS.get(t)!) : Promise.reject(unauthenticatedError());
  const server = buildServer({
    config: CFG,
    clock: { now: () => new Date(T1) },
    tokenVerifier: { verifyIdToken },
    userProfileRepository: {
      findByUid: (id) => Promise.resolve(profiles.get(id) ?? null),
      createIfAbsent: (p) =>
        Promise.resolve(profiles.get(p.uid) ?? profiles.set(p.uid, p).get(p.uid)!),
      updateWithMemberSnapshotFanout: () => Promise.resolve(null),
    },
    groupRepository: groupRepo,
    drawRepository: drawRepo,
    wishlistRepository: wishlistRepo,
    randomInt: makeRng(),
    inviteTokenCipher: new AesGcmInviteTokenCipher(CFG.inviteTokenEncryptionKey),
    ...(storage ? { objectStorage: storage } : {}),
    ...(o.proc ? { wishlistPhotoProcessor: o.proc } : {}),
    generateWishlistPhotoId: () =>
      `11111111-2222-4abc-8def-${String((seq += 1)).padStart(12, '0')}`,
    ...(logCapture ? { logger: createLogger('info', logCapture.stream) } : {}),
  });
  activeSrv = server;

  const req = (method: Method, url: string, tok?: string, body?: unknown) =>
    server.inject({
      method,
      url,
      ...(tok ? { headers: { authorization: `Bearer ${tok}` } } : {}),
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    });
  const postRaw = (
    url: string,
    tok?: string,
    ct?: string,
    payload?: Buffer | Readable,
    extra?: Record<string, string>,
  ) => {
    const headers = {
      ...(tok ? { authorization: `Bearer ${tok}` } : {}),
      ...(ct !== undefined ? { 'content-type': ct } : {}),
      ...extra,
    };
    return server.inject({
      method: 'POST',
      url,
      headers,
      ...(payload !== undefined ? { payload } : {}),
    });
  };
  const seed = async (keys: readonly string[], isParticipating = true) => {
    const r = await req('POST', G, 'admin', { name: 'Winter', isParticipating });
    const gid = S.CreateGroupResponseSchema.parse(r.json()).group.id;
    for (const k of keys) {
      const m = USERS.get(k)!;
      groupRepo.seedMember(gid, { ...MEMBER_DEFAULTS, uid: m.uid, displayName: m.displayName! });
    }
    return gid;
  };
  const addItem = async (gid: string, tok: string, vis: S.WishlistVisibility, title: string) => {
    const r = await req('PUT', `${G}/${gid}/wishlists/me`, tok, {
      visibility: vis,
      items: [{ title }],
    });
    return S.OwnWishlistSchema.parse(r.json()).items[0]!.id;
  };
  return { drawRepo, wishlistRepo, storage, logCapture, req, postRaw, seed, addItem };
}

afterEach(async () => {
  await activeSrv?.close();
  activeSrv = null;
});

describe('POST .../photos 401/403/503 gates (T-20)', () => {
  it('enforces 401 -> 403 unverified -> 503 storage-before-415', async () => {
    const { postRaw } = createHarness({ withStorage: false });
    const url = upUrl('g1', 'i1');
    expectErr(await postRaw(url), 401, 'UNAUTHENTICATED');
    expectErr(await postRaw(url, 'unv'), 403, 'EMAIL_NOT_VERIFIED');
    for (const ct of [undefined, 'application/json', 'image/svg+xml']) {
      const r = await postRaw(url, 'bob', ct, Buffer.from('x'));
      expectErr(r, 503, 'INTERNAL_ERROR', 'errors.wishlistPhotoStorageNotConfigured');
    }
  });
});

describe('POST .../photos 415/413/pre-check/429 & chunked ceiling (T-20)', () => {
  it('enforces 415 -> 413 without quota burn -> pre-check -> 429 & chunked 413', async () => {
    const out = { buffer: Buffer.from('w'), width: PNG_PX, height: PNG_PX };
    const proc = { normalizeWishlistPhoto: vi.fn(() => Promise.resolve(out)) };
    const { postRaw, seed, addItem } = createHarness({ proc });
    const gid = await seed(['bob', 'carol']);
    const url = upUrl(gid, await addItem(gid, 'bob', 'EVERYONE', 'Mug'));
    const badCts = [undefined, '', 'image/svg+xml', 'image/gif', 'application/json', 'text/html'];
    for (const ct of [...badCts, 'multipart/form-data; boundary=a']) {
      const r = await postRaw(url, 'bob', ct);
      expectErr(r, 415, 'UNSUPPORTED_MEDIA_TYPE', 'errors.wishlistPhotoUnsupportedType');
    }
    const bigHdr = { 'content-length': String(S.MAX_WISHLIST_PHOTO_UPLOAD_BYTES + 1) };
    const big = await postRaw(url, 'bob', 'image/jpeg', Buffer.from('a'), bigHdr);
    expectErr(big, 413, 'PAYLOAD_TOO_LARGE', 'errors.wishlistPhotoTooLarge');

    const missUrl = upUrl(gid, 'missing');
    expectErr(await postRaw(missUrl, 'bob', 'image/png', Buffer.alloc(0)), 404, 'NOT_FOUND');
    expect(proc.normalizeWishlistPhoto).not.toHaveBeenCalled();

    for (let i = 0; i < S.WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_MAX - 1; i += 1) {
      expect((await postRaw(missUrl, 'bob', 'image/png', Buffer.from('a'))).statusCode).toBe(404);
    }
    const lim = await postRaw(url, 'bob', 'image/png', Buffer.from('a'));
    expectErr(lim, 429, 'RATE_LIMITED');
    expect(Number(lim.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    const buf = Buffer.alloc(S.MAX_WISHLIST_PHOTO_UPLOAD_BYTES + CHUNK_EXTRA, 0x41);
    const chHdr = { 'transfer-encoding': 'chunked' };
    const ch = await postRaw(missUrl, 'carol', 'image/jpeg', Readable.from([buf]), chHdr);
    expectErr(ch, 413, 'PAYLOAD_TOO_LARGE', 'errors.wishlistPhotoTooLarge');
  });
});

describe('Upload WebP, GET headers, DELETE & PUT photoIds cleanup (T-20)', () => {
  it('uploads JPEG/PNG as WebP, serves sandboxed headers & cleans up on DELETE/PUT', async () => {
    const { storage, logCapture, req, postRaw, seed, addItem } = createHarness({ logs: true });
    const gid = await seed(['bob', 'carol']);
    const itemId = await addItem(gid, 'bob', 'EVERYONE', 'Mug');
    const [jpg, png] = await Promise.all([
      makeImg(LARGE_W, LARGE_H, 'jpeg'),
      makeImg(PNG_PX, PNG_PX, 'png'),
    ]);

    const up1 = await postRaw(upUrl(gid, itemId), 'bob', 'IMAGE/JPEG; charset=binary', jpg);
    expect([up1.statusCode, up1.headers['cache-control']]).toEqual([201, PRIV_NO_STORE]);
    expect(up1.body).not.toContain('storagePath');
    const p1 = S.UploadWishlistItemPhotoResponseSchema.parse(up1.json()).photo;
    expect([p1.width, p1.height]).toEqual([S.WISHLIST_PHOTO_MAX_DIMENSION_PX, SCALED_H]);
    const path1 = pPath(gid, 'uid-bob', p1.id);
    const meta = await sharp(storage!.objects.get(path1)!.data).metadata();
    expect([meta.format, meta.exif]).toEqual(['webp', undefined]);

    const up2 = await postRaw(upUrl(gid, itemId), 'bob', 'image/png', png);
    const p2Id = parsePhotoId(up2);

    const hit = await req('GET', S.buildWishlistPhotoApiPath(gid, 'uid-bob', p1.id), 'carol');
    const h = hit.headers;
    expect([hit.statusCode, h['content-type'], h['cache-control']]).toEqual([
      200,
      'image/webp',
      PRIV_NO_STORE,
    ]);
    expect([
      h['content-security-policy'],
      h['x-content-type-options'],
      h['referrer-policy'],
    ]).toEqual([SANDBOX_CSP, 'nosniff', 'no-referrer']);
    expect(hit.rawPayload.equals(storage!.objects.get(path1)!.data)).toBe(true);

    const del = await req('DELETE', `${upUrl(gid, itemId)}/${p2Id}`, 'bob');
    expect([del.statusCode, del.headers['cache-control']]).toEqual([200, PRIV_NO_STORE]);
    const delParsed = S.DeleteWishlistItemPhotoResponseSchema.parse(del.json());
    expect(delParsed.wishlist.items[0]!.photos).toHaveLength(1);
    expect(storage!.objects.has(pPath(gid, 'uid-bob', p2Id))).toBe(false);

    const body = { visibility: 'EVERYONE', items: [{ id: itemId, title: 'Mug', photoIds: [] }] };
    const drop = await req('PUT', `${G}/${gid}/wishlists/me`, 'bob', body);
    expect([drop.statusCode, storage!.objects.has(path1)]).toEqual([200, false]);
    const rawLogs = logCapture!.readRaw();
    expect(rawLogs).not.toContain(p1.id);
    expect(rawLogs).not.toContain(p2Id);
    expect(rawLogs).not.toContain(itemId);
    expect(rawLogs).not.toContain('uid-bob');
    expect(rawLogs).not.toContain(path1);
  });
});

describe('SANTA_ONLY secrecy matrix & Re-Draw revocation (T-20)', () => {
  it('enforces owner/Santa/member/disclosed Admin/non-member/invalid IDs & Re-Draw', async () => {
    const { drawRepo, req, postRaw, seed, addItem } = createHarness();
    const gid = await seed(['bob', 'carol', 'dave'], false);
    const itemId = await addItem(gid, 'bob', 'SANTA_ONLY', 'Watch');
    const png = await makeImg(PNG_PX, PNG_PX, 'png');
    const pid = parsePhotoId(await postRaw(upUrl(gid, itemId), 'bob', 'image/png', png));
    const url = S.buildWishlistPhotoApiPath(gid, 'uid-bob', pid);

    expectErr(await req('GET', url), 401, 'UNAUTHENTICATED');
    expectErr(await req('GET', url, 'unv'), 403, 'EMAIL_NOT_VERIFIED');
    expectErr(await req('GET', url, 'outsider'), 403, 'FORBIDDEN');
    const badG = await req('GET', `${G}/__bad__/wishlists/uid-bob/photos/${pid}`, 'bob');
    const badO = await req('GET', `${G}/${gid}/wishlists/__bad__/photos/${pid}`, 'bob');
    const badP = await req('GET', `${G}/${gid}/wishlists/uid-bob/photos/NOT-UUID`, 'bob');
    expectErr(badG, 400, 'VALIDATION_ERROR');
    expectErr(badO, 400, 'VALIDATION_ERROR');
    expectErr(badP, 404, 'NOT_FOUND');
    expect((await req('GET', url, 'bob')).statusCode).toBe(200);

    await req('POST', `${G}/${gid}/draw`, 'admin');
    await req('POST', `${G}/${gid}/draw/disclose`, 'admin', { confirmSpoilSurprise: true });
    const draws = [...drawRepo.drawsByGroup.get(gid)!.assignments.values()];
    const santa1 = draws.find((a) => a.receiverUid === 'uid-bob')!.giverUid;
    const other = ['uid-carol', 'uid-dave'].find((x) => x !== santa1)!;

    expect((await req('GET', url, TOK.get(santa1)!)).statusCode).toBe(200);
    expectErr(await req('GET', url, TOK.get(other)!), 404, 'NOT_FOUND');
    expectErr(await req('GET', url, 'admin'), 404, 'NOT_FOUND');

    const excl = { sourceUid: santa1, targetUid: 'uid-bob', direction: 'ONE_WAY' };
    await req('POST', `${G}/${gid}/exclusions`, 'admin', excl);
    const rd = await req('POST', `${G}/${gid}/redraw`, 'admin', { confirmRedraw: true });
    expect(rd.statusCode).toBe(201);
    expect((await req('GET', url, TOK.get(santa1)!)).statusCode).toBe(404);
    expect((await req('GET', url, TOK.get(other)!)).statusCode).toBe(200);
  });
});

describe('Lifecycle storage cleanup & admin opt-out preservation (T-20)', () => {
  it('cleans up prefixes on leave/remove/delete while preserving photos on opt-out', async () => {
    const { storage, req, postRaw, seed, addItem } = createHarness();
    const gid = await seed(['bob', 'carol', 'dave'], true);
    const png = await makeImg(PNG_PX, PNG_PX, 'png');
    const putPhoto = async (tok: string, t: string) => {
      const id = await addItem(gid, tok, 'EVERYONE', t);
      return parsePhotoId(await postRaw(upUrl(gid, id), tok, 'image/png', png));
    };
    const [pA, pB, pC, pD] = await Promise.all([
      putPhoto('admin', 'A'),
      putPhoto('bob', 'B'),
      putPhoto('carol', 'C'),
      putPhoto('dave', 'D'),
    ]);
    const has = (uid: string, pid: string) => storage!.objects.has(pPath(gid, uid, pid));
    const aUrl = S.buildWishlistPhotoApiPath(gid, 'uid-alice', pA);
    const partUrl = `${G}/${gid}/admin-participation`;

    expect((await req('PATCH', partUrl, 'admin', { isParticipating: false })).statusCode).toBe(200);
    expect([storage!.deletePrefixCalls, has('uid-alice', pA)]).toEqual([[], true]);
    expect((await req('GET', aUrl, 'admin')).statusCode).toBe(404);
    expect((await req('PATCH', partUrl, 'admin', { isParticipating: true })).statusCode).toBe(200);
    expect((await req('GET', aUrl, 'admin')).statusCode).toBe(200);

    expect((await req('POST', `${G}/${gid}/leave`, 'bob', {})).statusCode).toBe(204);
    expect(storage!.deletePrefixCalls).toContain(`wishlist-photos/${gid}/uid-bob/`);
    expect([has('uid-bob', pB), has('uid-carol', pC)]).toEqual([false, true]);

    const rm = await req('DELETE', `${G}/${gid}/members/uid-carol`, 'admin', {});
    expect(rm.statusCode).toBe(200);
    expect(storage!.deletePrefixCalls).toContain(`wishlist-photos/${gid}/uid-carol/`);
    expect([has('uid-carol', pC), has('uid-dave', pD)]).toEqual([false, true]);

    const delG = await req('DELETE', `${G}/${gid}`, 'admin', { confirmDelete: true });
    expect([delG.statusCode, storage!.objects.size]).toEqual([204, 0]);
    expect(storage!.deletePrefixCalls).toContain(`wishlist-photos/${gid}/`);
  });
});

describe('Archived group, non-participating Admin & duplicate photoIds guards (T-20)', () => {
  it('returns 409 GROUP_ARCHIVED on POST/DELETE when archived & 403 for non-participating Admin', async () => {
    const { req, postRaw, seed, addItem } = createHarness();
    const gid = await seed(['bob', 'carol'], true);
    const png = await makeImg(PNG_PX, PNG_PX, 'png');
    const adminItemId = await addItem(gid, 'admin', 'EVERYONE', 'Tea');
    const adminPid = parsePhotoId(
      await postRaw(upUrl(gid, adminItemId), 'admin', 'image/png', png),
    );
    const bobItemId = await addItem(gid, 'bob', 'EVERYONE', 'Scarf');
    const bobPid = parsePhotoId(await postRaw(upUrl(gid, bobItemId), 'bob', 'image/png', png));

    const optOut = await req('PATCH', `${G}/${gid}/admin-participation`, 'admin', {
      isParticipating: false,
    });
    expect(optOut.statusCode).toBe(200);
    expectErr(await postRaw(upUrl(gid, adminItemId), 'admin', 'image/png', png), 403, 'FORBIDDEN');
    expectErr(
      await req('DELETE', `${upUrl(gid, adminItemId)}/${adminPid}`, 'admin'),
      403,
      'FORBIDDEN',
    );

    expect((await req('POST', `${G}/${gid}/archive`, 'admin', {})).statusCode).toBe(200);
    expectErr(await postRaw(upUrl(gid, bobItemId), 'bob', 'image/png', png), 409, 'GROUP_ARCHIVED');
    expectErr(
      await req('DELETE', `${upUrl(gid, bobItemId)}/${bobPid}`, 'bob'),
      409,
      'GROUP_ARCHIVED',
    );
  });

  it('rejects duplicate photoIds on PUT /wishlists/me with 400 VALIDATION_ERROR', async () => {
    const { req, postRaw, seed, addItem } = createHarness();
    const gid = await seed(['bob', 'carol']);
    const itemId = await addItem(gid, 'bob', 'EVERYONE', 'Mug');
    const png = await makeImg(PNG_PX, PNG_PX, 'png');
    const pid = parsePhotoId(await postRaw(upUrl(gid, itemId), 'bob', 'image/png', png));

    const dup = await req('PUT', `${G}/${gid}/wishlists/me`, 'bob', {
      visibility: 'EVERYONE',
      items: [{ id: itemId, title: 'Mug', photoIds: [pid, pid] }],
    });
    expectErr(dup, 400, 'VALIDATION_ERROR');
    const fields = S.ApiErrorEnvelopeSchema.parse(dup.json()).error.details?.['fields'];
    expect(fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ messageKey: 'errors.wishlistPhotoDuplicateId' }),
      ]),
    );
  });
});

describe('GET photo visibility revocation & missing/unconfigured storage (T-20)', () => {
  it('revokes GET access (200 -> 404) on EVERYONE -> SANTA_ONLY flip & returns 404 when object missing', async () => {
    const { storage, req, postRaw, seed, addItem } = createHarness();
    const gid = await seed(['bob', 'carol']);
    const itemId = await addItem(gid, 'bob', 'EVERYONE', 'Book');
    const png = await makeImg(PNG_PX, PNG_PX, 'png');
    const pid = parsePhotoId(await postRaw(upUrl(gid, itemId), 'bob', 'image/png', png));
    const url = S.buildWishlistPhotoApiPath(gid, 'uid-bob', pid);

    expect((await req('GET', url, 'carol')).statusCode).toBe(200);
    const flip = await req('PUT', `${G}/${gid}/wishlists/me`, 'bob', {
      visibility: 'SANTA_ONLY',
      items: [{ id: itemId, title: 'Book', photoIds: [pid] }],
    });
    expect(flip.statusCode).toBe(200);
    expectErr(await req('GET', url, 'carol'), 404, 'NOT_FOUND', 'errors.wishlistPhotoNotFound');

    expect((await req('GET', url, 'bob')).statusCode).toBe(200);
    storage!.objects.delete(pPath(gid, 'uid-bob', pid));
    expectErr(await req('GET', url, 'bob'), 404, 'NOT_FOUND', 'errors.wishlistPhotoNotFound');
  });

  it('returns 404 NOT_FOUND with Cache-Control: no-store when objectStorage is unconfigured', async () => {
    const { wishlistRepo, req, seed, addItem } = createHarness({ withStorage: false });
    const gid = await seed(['bob', 'carol']);
    const itemId = await addItem(gid, 'bob', 'EVERYONE', 'Lamp');
    const pid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    await wishlistRepo.addWishlistItemPhoto({
      groupId: gid,
      callerUid: 'uid-bob',
      itemId,
      photoId: pid,
      storagePath: pPath(gid, 'uid-bob', pid),
      width: PNG_PX,
      height: PNG_PX,
      now: new Date(T1),
    });
    const url = S.buildWishlistPhotoApiPath(gid, 'uid-bob', pid);
    expectErr(await req('GET', url, 'bob'), 404, 'NOT_FOUND', 'errors.wishlistPhotoNotFound');
  });
});
