import {
  AVATARS_ENDPOINT_PATH,
  AVATAR_CACHE_MAX_AGE_SECONDS,
  AVATAR_OUTPUT_SIZE_PX,
  AVATAR_UPLOAD_RATE_LIMIT_MAX,
  ApiErrorEnvelopeSchema,
  AvatarMutationResponseSchema,
  MAX_AVATAR_UPLOAD_BYTES,
  ME_AVATAR_ENDPOINT_PATH,
} from '@ssanta/shared';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { unauthenticatedError } from '../src/application/app-error.js';
import { loadServerConfig } from '../src/config/env.js';
import { buildServer } from '../src/http/build-server.js';
import type { AvatarImageProcessor } from '../src/ports/avatar-image-processor.js';
import type { Clock } from '../src/ports/clock.js';
import type { TokenVerifier, VerifiedAuthUser } from '../src/ports/token-verifier.js';
import type {
  StoredUserProfile,
  UpdateUserProfilePatch,
  UserProfileRepository,
} from '../src/ports/user-profile-repository.js';
import { InMemoryAvatarStorage } from './support/in-memory-avatar-storage.js';

const T1 = '2026-12-10T20:00:00.000Z';
const T2 = '2026-12-10T20:05:00.000Z';
const UUID_1 = '11111111-2222-4abc-8def-555555555551';
const UUID_2 = '11111111-2222-4abc-8def-555555555552';
const TEST_CONFIG = loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const VERIFIED_USER: VerifiedAuthUser = {
  uid: 'uid-alice',
  email: 'alice@example.com',
  emailVerified: true,
  displayName: 'Alice',
  avatarUrl: 'https://lh3.googleusercontent.com/alice.png',
};
const UNVERIFIED_USER: VerifiedAuthUser = {
  uid: 'uid-bob',
  email: 'bob.unverified@example.com',
  emailVerified: false,
  displayName: 'Bob',
  avatarUrl: null,
};

let activeServer: ReturnType<typeof buildServer> | null = null;
let nowIso = T1;
const CLOCK: Clock = { now: () => new Date(nowIso) };

const makeJpegWithExif = (): Promise<Buffer> =>
  sharp({
    create: { width: 120, height: 80, channels: 4, background: { r: 200, g: 40, b: 40, alpha: 1 } },
  })
    .jpeg()
    .withExif({ IFD0: { Make: 'SecretPhoneMake', Orientation: '6' } })
    .toBuffer();

const makePng = (): Promise<Buffer> =>
  sharp({
    create: { width: 64, height: 64, channels: 4, background: { r: 30, g: 160, b: 80, alpha: 1 } },
  })
    .png()
    .toBuffer();

function createHarness(
  options: {
    readonly withStorage?: boolean;
    readonly avatarImageProcessor?: AvatarImageProcessor;
  } = {},
) {
  nowIso = T1;
  const tokens = new Map<string, VerifiedAuthUser>([
    ['verified', VERIFIED_USER],
    ['unverified', UNVERIFIED_USER],
  ]);
  const profiles = new Map<string, StoredUserProfile>();
  const updates: Array<{ readonly uid: string; readonly patch: UpdateUserProfilePatch }> = [];
  const avatarStorage = options.withStorage === false ? undefined : new InMemoryAvatarStorage();
  const uuidQueue = [UUID_1, UUID_2];
  let seq = 0;

  const tokenVerifier: TokenVerifier = {
    verifyIdToken: (token) => {
      const user = tokens.get(token);
      return user ? Promise.resolve(user) : Promise.reject(unauthenticatedError());
    },
  };
  const repo: UserProfileRepository = {
    findByUid: (uid) => Promise.resolve(profiles.get(uid) ?? null),
    createIfAbsent: (profile) => {
      const existing = profiles.get(profile.uid);
      if (existing) return Promise.resolve(existing);
      profiles.set(profile.uid, profile);
      return Promise.resolve(profile);
    },
    updateWithMemberSnapshotFanout: (uid, patch) => {
      updates.push({ uid, patch });
      const existing = profiles.get(uid);
      if (!existing) return Promise.resolve(null);
      const next: StoredUserProfile = {
        ...existing,
        email: patch.email ?? existing.email,
        displayName: patch.displayName ?? existing.displayName,
        avatarUrl: patch.avatarUrl !== undefined ? patch.avatarUrl : existing.avatarUrl,
        avatarStoragePath:
          patch.avatarStoragePath !== undefined
            ? patch.avatarStoragePath
            : existing.avatarStoragePath,
        locale: patch.locale ?? existing.locale,
        notificationPrefs: patch.notificationPrefs ?? existing.notificationPrefs,
        updatedAt: patch.updatedAt,
      };
      profiles.set(uid, next);
      return Promise.resolve(next);
    },
  };

  const server = buildServer({
    config: TEST_CONFIG,
    clock: CLOCK,
    tokenVerifier,
    userProfileRepository: repo,
    ...(avatarStorage !== undefined ? { avatarStorage } : {}),
    ...(options.avatarImageProcessor !== undefined
      ? { avatarImageProcessor: options.avatarImageProcessor }
      : {}),
    generateAvatarId: () =>
      uuidQueue.shift() ?? `11111111-2222-4333-8444-${String((seq += 1)).padStart(12, '0')}`,
  });
  activeServer = server;
  return { server, profiles, updates, avatarStorage };
}

afterEach(async () => {
  await activeServer?.close();
  activeServer = null;
});

describe('PUT /api/v1/me/avatar pre-buffering gates (T-17)', () => {
  it('enforces 401 auth before storage/type/size checks and 503 when storage is unconfigured', async () => {
    const { server } = createHarness({ withStorage: false });

    const unauth = await server.inject({ method: 'PUT', url: ME_AVATAR_ENDPOINT_PATH });
    expect(unauth.statusCode).toBe(401);
    expect(unauth.headers['cache-control']).toBe('no-store');
    expect(ApiErrorEnvelopeSchema.parse(unauth.json()).error.code).toBe('UNAUTHENTICATED');

    const unconfigured = await server.inject({
      method: 'PUT',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: { authorization: 'Bearer verified', 'content-type': 'image/jpeg' },
      payload: Buffer.from('abc'),
    });
    expect(unconfigured.statusCode).toBe(503);
    expect(unconfigured.headers['cache-control']).toBe('no-store');
    expect(ApiErrorEnvelopeSchema.parse(unconfigured.json())).toEqual({
      error: { code: 'INTERNAL_ERROR', messageKey: 'errors.avatarStorageNotConfigured' },
    });
  });

  it('rejects missing/unsupported Content-Type (415) and oversized Content-Length (413) without burning quota', async () => {
    const normalizeAvatar = vi.fn((input: Buffer) => Promise.resolve(input));
    const { server } = createHarness({ avatarImageProcessor: { normalizeAvatar } });
    const auth = { authorization: 'Bearer verified' };

    for (const ct of [
      undefined,
      '',
      'image/svg+xml',
      'image/gif',
      'application/json',
      'multipart/form-data; boundary=abc',
      'text/html',
    ]) {
      const res = await server.inject({
        method: 'PUT',
        url: ME_AVATAR_ENDPOINT_PATH,
        headers: { ...auth, ...(ct !== undefined ? { 'content-type': ct } : {}) },
      });
      expect(res.statusCode).toBe(415);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(ApiErrorEnvelopeSchema.parse(res.json())).toEqual({
        error: { code: 'UNSUPPORTED_MEDIA_TYPE', messageKey: 'errors.avatarUnsupportedType' },
      });
    }

    const tooLarge = await server.inject({
      method: 'PUT',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: {
        ...auth,
        'content-type': 'image/jpeg',
        'content-length': String(MAX_AVATAR_UPLOAD_BYTES + 1),
      },
      payload: Buffer.from('tiny'),
    });
    expect(tooLarge.statusCode).toBe(413);
    expect(tooLarge.headers['cache-control']).toBe('no-store');
    expect(ApiErrorEnvelopeSchema.parse(tooLarge.json())).toEqual({
      error: { code: 'PAYLOAD_TOO_LARGE', messageKey: 'errors.avatarTooLarge' },
    });
    expect(normalizeAvatar).not.toHaveBeenCalled();

    const png = await makePng();
    for (let i = 0; i < AVATAR_UPLOAD_RATE_LIMIT_MAX; i += 1) {
      const ok = await server.inject({
        method: 'PUT',
        url: ME_AVATAR_ENDPOINT_PATH,
        headers: { ...auth, 'content-type': 'image/png' },
        payload: png,
      });
      expect(ok.statusCode).toBe(200);
    }
    const limited = await server.inject({
      method: 'PUT',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: { ...auth, 'content-type': 'image/png' },
      payload: png,
    });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['cache-control']).toBe('no-store');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(ApiErrorEnvelopeSchema.parse(limited.json()).error.code).toBe('RATE_LIMITED');
    expect(normalizeAvatar).toHaveBeenCalledTimes(AVATAR_UPLOAD_RATE_LIMIT_MAX);
  });
});

describe('PUT /api/v1/me/avatar upload, normalization & validation (T-17)', () => {
  it('normalizes EXIF JPEG for unverified users, replaces prior objects, and rejects corrupt payloads (400)', async () => {
    const { server, profiles, updates, avatarStorage } = createHarness();
    const res = await server.inject({
      method: 'PUT',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: { authorization: 'Bearer unverified', 'content-type': 'IMAGE/JPEG; charset=binary' },
      payload: await makeJpegWithExif(),
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-cache');
    expect(res.body).not.toContain('avatarStoragePath');
    expect(AvatarMutationResponseSchema.parse(res.json()).profile.avatarUrl).toBe(
      `${AVATARS_ENDPOINT_PATH}/${UUID_1}`,
    );
    expect(profiles.get(UNVERIFIED_USER.uid)?.avatarStoragePath).toBe(`avatars/${UUID_1}.webp`);
    expect(updates[0]?.patch.syncMemberSnapshots).toBe(true);

    const storedObj = avatarStorage!.objects.get(`avatars/${UUID_1}.webp`)!;
    const meta = await sharp(storedObj.data).metadata();
    expect([meta.format, meta.width, meta.height, meta.exif]).toEqual([
      'webp',
      AVATAR_OUTPUT_SIZE_PX,
      AVATAR_OUTPUT_SIZE_PX,
      undefined,
    ]);
    expect(storedObj.data.toString('latin1')).not.toContain('SecretPhoneMake');

    nowIso = T2;
    const replaced = await server.inject({
      method: 'PUT',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: { authorization: 'Bearer unverified', 'content-type': 'image/png' },
      payload: await makePng(),
    });
    expect(replaced.statusCode).toBe(200);
    expect(AvatarMutationResponseSchema.parse(replaced.json()).profile.avatarUrl).toBe(
      `${AVATARS_ENDPOINT_PATH}/${UUID_2}`,
    );
    expect(avatarStorage!.objects.has(`avatars/${UUID_1}.webp`)).toBe(false);
    expect(avatarStorage!.objects.has(`avatars/${UUID_2}.webp`)).toBe(true);

    for (const badPayload of [
      Buffer.alloc(0),
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>', 'utf8'),
      Buffer.from('GIF89a-not-png', 'utf8'),
    ]) {
      const bad = await server.inject({
        method: 'PUT',
        url: ME_AVATAR_ENDPOINT_PATH,
        headers: { authorization: 'Bearer verified', 'content-type': 'image/png' },
        payload: badPayload,
      });
      expect(bad.statusCode).toBe(400);
      expect(bad.headers['cache-control']).toBe('no-store');
      expect(ApiErrorEnvelopeSchema.parse(bad.json())).toEqual({
        error: { code: 'VALIDATION_ERROR', messageKey: 'errors.avatarInvalidImage' },
      });
    }
  });
});

describe('DELETE /api/v1/me/avatar & public GET /api/v1/avatars/:avatarId (T-17)', () => {
  it('clears avatar idempotently, cleans up storage, and works without storage for Google photos', async () => {
    const { server, profiles, updates, avatarStorage } = createHarness();
    expect(
      (await server.inject({ method: 'DELETE', url: ME_AVATAR_ENDPOINT_PATH })).statusCode,
    ).toBe(401);

    await server.inject({
      method: 'PUT',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: { authorization: 'Bearer unverified', 'content-type': 'image/png' },
      payload: await makePng(),
    });
    const removed = await server.inject({
      method: 'DELETE',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: { authorization: 'Bearer unverified' },
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.headers['cache-control']).toBe('private, no-cache');
    expect(AvatarMutationResponseSchema.parse(removed.json()).profile.avatarUrl).toBeNull();
    expect(profiles.get(UNVERIFIED_USER.uid)?.avatarStoragePath).toBeNull();
    expect(avatarStorage!.objects.has(`avatars/${UUID_1}.webp`)).toBe(false);
    expect(updates.at(-1)?.patch.syncMemberSnapshots).toBe(true);

    const updatesBefore = updates.length;
    const secondRemove = await server.inject({
      method: 'DELETE',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: { authorization: 'Bearer unverified' },
    });
    expect(secondRemove.statusCode).toBe(200);
    expect(updates.length).toBe(updatesBefore);

    await server.close();
    const noStorage = createHarness({ withStorage: false });
    const clearedGoogle = await noStorage.server.inject({
      method: 'DELETE',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: { authorization: 'Bearer verified' },
    });
    expect(clearedGoogle.statusCode).toBe(200);
    expect(AvatarMutationResponseSchema.parse(clearedGoogle.json()).profile.avatarUrl).toBeNull();
  });

  it('serves uploaded WebP with immutable sandboxed headers and returns 404 no-store on invalid/missing/unconfigured lookups', async () => {
    const { server, avatarStorage } = createHarness();
    await server.inject({
      method: 'PUT',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: { authorization: 'Bearer verified', 'content-type': 'image/png' },
      payload: await makePng(),
    });

    const hit = await server.inject({ method: 'GET', url: `${AVATARS_ENDPOINT_PATH}/${UUID_1}` });
    expect(hit.statusCode).toBe(200);
    expect(hit.headers['content-type']).toBe('image/webp');
    expect(hit.headers['cache-control']).toBe(
      `public, max-age=${AVATAR_CACHE_MAX_AGE_SECONDS}, immutable`,
    );
    expect(hit.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(hit.headers['x-content-type-options']).toBe('nosniff');
    expect(hit.headers['referrer-policy']).toBe('no-referrer');
    expect(hit.rawPayload.equals(avatarStorage!.objects.get(`avatars/${UUID_1}.webp`)!.data)).toBe(
      true,
    );

    const getSpy = vi.spyOn(avatarStorage!, 'getObject');
    for (const invalidPath of [
      `${AVATARS_ENDPOINT_PATH}/${UUID_1.toUpperCase()}`,
      `${AVATARS_ENDPOINT_PATH}/11111111-2222-1333-8444-555555555551`,
      `${AVATARS_ENDPOINT_PATH}/%20${UUID_1}`,
      `${AVATARS_ENDPOINT_PATH}/${UUID_1}.webp`,
      `${AVATARS_ENDPOINT_PATH}/..%2Fsecret`,
      `${AVATARS_ENDPOINT_PATH}/not-a-uuid`,
      `${AVATARS_ENDPOINT_PATH}/${UUID_1}/extra`,
    ]) {
      const bad = await server.inject({ method: 'GET', url: invalidPath });
      expect(bad.statusCode).toBe(404);
      expect(bad.headers['cache-control']).toBe('no-store');
      expect(ApiErrorEnvelopeSchema.parse(bad.json()).error.code).toBe('NOT_FOUND');
    }
    expect(getSpy).not.toHaveBeenCalled();

    const miss = await server.inject({ method: 'GET', url: `${AVATARS_ENDPOINT_PATH}/${UUID_2}` });
    expect(miss.statusCode).toBe(404);
    expect(miss.headers['cache-control']).toBe('no-store');

    await server.close();
    const noStorage = createHarness({ withStorage: false });
    const unconfiguredGet = await noStorage.server.inject({
      method: 'GET',
      url: `${AVATARS_ENDPOINT_PATH}/${UUID_1}`,
    });
    expect(unconfiguredGet.statusCode).toBe(404);
    expect(unconfiguredGet.headers['cache-control']).toBe('no-store');
  });
});
