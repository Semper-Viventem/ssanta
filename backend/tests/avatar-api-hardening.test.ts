import { Readable } from 'node:stream';
import {
  AVATARS_ENDPOINT_PATH,
  ApiErrorEnvelopeSchema,
  AvatarMutationResponseSchema,
  MAX_AVATAR_UPLOAD_BYTES,
  ME_AVATAR_ENDPOINT_PATH,
} from '@ssanta/shared';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { unauthenticatedError } from '../src/application/app-error.js';
import { loadServerConfig } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { buildServer } from '../src/http/build-server.js';
import type { Clock } from '../src/ports/clock.js';
import type { TokenVerifier, VerifiedAuthUser } from '../src/ports/token-verifier.js';
import type {
  StoredUserProfile,
  UpdateUserProfilePatch,
  UserProfileRepository,
} from '../src/ports/user-profile-repository.js';
import { InMemoryAvatarStorage } from './support/in-memory-avatar-storage.js';
import { createMemoryLogCapture } from './support/memory-log-capture.js';

const T1 = '2026-12-10T20:00:00.000Z';
const T2 = '2026-12-10T20:05:00.000Z';
const UUID_1 = '11111111-2222-4abc-8def-555555555551';
const UUID_2 = '11111111-2222-4abc-8def-555555555552';
const UUID_3 = '11111111-2222-4abc-8def-555555555553';
const TEST_CONFIG = loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const VERIFIED_USER: VerifiedAuthUser = {
  uid: 'uid-alice',
  email: 'alice@example.com',
  emailVerified: true,
  displayName: 'Alice',
  avatarUrl: 'https://lh3.googleusercontent.com/alice.png',
};

let activeServer: ReturnType<typeof buildServer> | null = null;
let nowIso = T1;
const CLOCK: Clock = { now: () => new Date(nowIso) };

async function makePng(): Promise<Buffer> {
  return sharp({
    create: { width: 64, height: 64, channels: 4, background: { r: 30, g: 160, b: 80, alpha: 1 } },
  })
    .png()
    .toBuffer();
}

interface HardeningHarnessOptions {
  readonly withStorage?: boolean;
  readonly captureLogs?: boolean;
}

function createHardeningHarness(options: HardeningHarnessOptions = {}) {
  nowIso = T1;
  const profiles = new Map<string, StoredUserProfile>();
  const state = { nextUpdateError: null as Error | null, returnNullOnUpdate: false };
  const avatarStorage = options.withStorage === false ? undefined : new InMemoryAvatarStorage();
  const logCapture = options.captureLogs === false ? null : createMemoryLogCapture();
  const uuidQueue = [UUID_1, UUID_2, UUID_3];
  let seq = 0;

  const tokenVerifier: TokenVerifier = {
    verifyIdToken: (token) =>
      token === 'verified'
        ? Promise.resolve(VERIFIED_USER)
        : Promise.reject(unauthenticatedError()),
  };
  const repo: UserProfileRepository = {
    findByUid: (uid) => Promise.resolve(profiles.get(uid) ?? null),
    createIfAbsent: (profile) => {
      const existing = profiles.get(profile.uid);
      if (existing) return Promise.resolve(existing);
      profiles.set(profile.uid, profile);
      return Promise.resolve(profile);
    },
    updateWithMemberSnapshotFanout: (uid, patch: UpdateUserProfilePatch) => {
      if (state.nextUpdateError !== null) {
        const error = state.nextUpdateError;
        state.nextUpdateError = null;
        return Promise.reject(error);
      }
      const existing = state.returnNullOnUpdate ? undefined : profiles.get(uid);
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
    generateAvatarId: () =>
      uuidQueue.shift() ?? `11111111-2222-4333-8444-${String((seq += 1)).padStart(12, '0')}`,
    ...(logCapture !== null ? { logger: createLogger('info', logCapture.stream) } : {}),
  });
  activeServer = server;
  return { server, profiles, state, avatarStorage, logCapture };
}

afterEach(async () => {
  await activeServer?.close();
  activeServer = null;
});

describe('Avatar API orphan rollback & best-effort cleanup (T-17)', () => {
  it('rolls back newly uploaded object when Firestore update throws or returns null', async () => {
    const { server, state, avatarStorage } = createHardeningHarness();
    const png = await makePng();
    const headers = { authorization: 'Bearer verified', 'content-type': 'image/png' };

    const initial = await server.inject({
      method: 'PUT',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers,
      payload: png,
    });
    expect(initial.statusCode).toBe(200);
    expect(avatarStorage!.objects.has(`avatars/${UUID_1}.webp`)).toBe(true);

    // 1) Firestore throws on 2nd upload -> UUID_2 rolled back, UUID_1 preserved.
    nowIso = T2;
    state.nextUpdateError = new Error('firestore-write-failed');
    const failedWrite = await server.inject({
      method: 'PUT',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers,
      payload: png,
    });
    expect(failedWrite.statusCode).toBe(500);
    expect(failedWrite.headers['cache-control']).toBe('no-store');
    expect(avatarStorage!.objects.has(`avatars/${UUID_2}.webp`)).toBe(false);
    expect(avatarStorage!.objects.has(`avatars/${UUID_1}.webp`)).toBe(true);
    expect(avatarStorage!.deleteCalls).toContain(`avatars/${UUID_2}.webp`);

    // 2) Firestore returns null on 3rd upload -> UUID_3 rolled back, UUID_1 preserved.
    state.returnNullOnUpdate = true;
    const missingProfile = await server.inject({
      method: 'PUT',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers,
      payload: png,
    });
    expect(missingProfile.statusCode).toBe(404);
    expect(missingProfile.headers['cache-control']).toBe('no-store');
    expect(avatarStorage!.objects.has(`avatars/${UUID_3}.webp`)).toBe(false);
    expect(avatarStorage!.objects.has(`avatars/${UUID_1}.webp`)).toBe(true);
    expect(avatarStorage!.deleteCalls).toContain(`avatars/${UUID_3}.webp`);
  });

  it('returns 200 OK with zero path/PII logs when best-effort delete fails on PUT replacement and DELETE', async () => {
    const { server, avatarStorage, logCapture } = createHardeningHarness();
    const png = await makePng();
    const headers = { authorization: 'Bearer verified', 'content-type': 'image/png' };

    await server.inject({ method: 'PUT', url: ME_AVATAR_ENDPOINT_PATH, headers, payload: png });

    // Best-effort cleanup failure during PUT replacement must not fail the 200 OK response.
    avatarStorage!.nextDeleteError = new Error('gcs-delete-timeout');
    const replaced = await server.inject({
      method: 'PUT',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers,
      payload: png,
    });
    expect(replaced.statusCode).toBe(200);
    expect(AvatarMutationResponseSchema.parse(replaced.json()).profile.avatarUrl).toBe(
      `${AVATARS_ENDPOINT_PATH}/${UUID_2}`,
    );
    expect(avatarStorage!.deleteCalls).toContain(`avatars/${UUID_1}.webp`);

    // Best-effort cleanup failure during DELETE must not fail the 200 OK response.
    avatarStorage!.nextDeleteError = new Error('gcs-delete-timeout');
    const deleted = await server.inject({
      method: 'DELETE',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: { authorization: 'Bearer verified' },
    });
    expect(deleted.statusCode).toBe(200);
    expect(AvatarMutationResponseSchema.parse(deleted.json()).profile.avatarUrl).toBeNull();
    expect(avatarStorage!.deleteCalls).toContain(`avatars/${UUID_2}.webp`);

    const rawLogs = logCapture!.readRaw();
    expect(rawLogs).not.toContain(UUID_1);
    expect(rawLogs).not.toContain(UUID_2);
    expect(rawLogs).not.toContain(`avatars/${UUID_1}.webp`);
    expect(rawLogs).not.toContain(`avatars/${UUID_2}.webp`);
    expect(rawLogs).not.toContain(VERIFIED_USER.email);
    expect(rawLogs).not.toContain('gcs-delete-timeout');
  });
});

describe('Avatar API storage errors, chunked ceiling & gate ordering (T-17)', () => {
  it('returns 500 INTERNAL_ERROR no-store and redacts URL when storage getObject fails on GET', async () => {
    const { server, avatarStorage, logCapture } = createHardeningHarness();
    avatarStorage!.nextGetError = new Error('gcs-read-unavailable');

    const res = await server.inject({ method: 'GET', url: `${AVATARS_ENDPOINT_PATH}/${UUID_1}` });
    expect(res.statusCode).toBe(500);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).not.toContain('gcs-read-unavailable');
    expect(ApiErrorEnvelopeSchema.parse(res.json())).toEqual({
      error: { code: 'INTERNAL_ERROR', messageKey: 'errors.internalError' },
    });

    const rawLogs = logCapture!.readRaw();
    expect(rawLogs).toContain('/api/v1/avatars/[REDACTED]');
    expect(rawLogs).not.toContain(UUID_1);
    expect(rawLogs).not.toContain(`avatars/${UUID_1}.webp`);
    expect(rawLogs).not.toContain('gcs-read-unavailable');
  });

  it('rejects chunked payloads exceeding 5 MiB via route bodyLimit with 413 errors.avatarTooLarge', async () => {
    const { server } = createHardeningHarness({ captureLogs: false });
    const res = await server.inject({
      method: 'PUT',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: {
        authorization: 'Bearer verified',
        'content-type': 'image/jpeg',
        'transfer-encoding': 'chunked',
      },
      payload: Readable.from([Buffer.alloc(MAX_AVATAR_UPLOAD_BYTES + 1024, 0x41)]),
    });
    expect(res.statusCode).toBe(413);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(ApiErrorEnvelopeSchema.parse(res.json())).toEqual({
      error: { code: 'PAYLOAD_TOO_LARGE', messageKey: 'errors.avatarTooLarge' },
    });
  });

  it('enforces 503-before-415 ordering when storage is unconfigured with missing or invalid Content-Type', async () => {
    const { server } = createHardeningHarness({ withStorage: false, captureLogs: false });

    for (const contentType of [undefined, '', 'application/json', 'image/svg+xml']) {
      const res = await server.inject({
        method: 'PUT',
        url: ME_AVATAR_ENDPOINT_PATH,
        headers: {
          authorization: 'Bearer verified',
          ...(contentType !== undefined ? { 'content-type': contentType } : {}),
        },
        payload: Buffer.from('not-used'),
      });
      expect(res.statusCode).toBe(503);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(ApiErrorEnvelopeSchema.parse(res.json())).toEqual({
        error: { code: 'INTERNAL_ERROR', messageKey: 'errors.avatarStorageNotConfigured' },
      });
    }
  });
});

describe('Avatar API global security headers & Pino log redaction (T-17)', () => {
  it('emits global security headers on PUT/DELETE and redacts avatar URLs, paths, and emails in Pino logs', async () => {
    const { server, logCapture } = createHardeningHarness();
    const png = await makePng();

    const putOk = await server.inject({
      method: 'PUT',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: { authorization: 'Bearer verified', 'content-type': 'image/png' },
      payload: png,
    });
    expect(putOk.statusCode).toBe(200);
    expect(putOk.headers['x-content-type-options']).toBe('nosniff');
    expect(putOk.headers['referrer-policy']).toBe('no-referrer');

    const putInvalid = await server.inject({
      method: 'PUT',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: { authorization: 'Bearer verified', 'content-type': 'image/svg+xml' },
    });
    expect(putInvalid.statusCode).toBe(415);
    expect(putInvalid.headers['x-content-type-options']).toBe('nosniff');
    expect(putInvalid.headers['referrer-policy']).toBe('no-referrer');

    await server.inject({ method: 'GET', url: `${AVATARS_ENDPOINT_PATH}/${UUID_1}` });

    const deleteOk = await server.inject({
      method: 'DELETE',
      url: ME_AVATAR_ENDPOINT_PATH,
      headers: { authorization: 'Bearer verified' },
    });
    expect(deleteOk.statusCode).toBe(200);
    expect(deleteOk.headers['x-content-type-options']).toBe('nosniff');
    expect(deleteOk.headers['referrer-policy']).toBe('no-referrer');

    const deleteUnauth = await server.inject({ method: 'DELETE', url: ME_AVATAR_ENDPOINT_PATH });
    expect(deleteUnauth.statusCode).toBe(401);
    expect(deleteUnauth.headers['x-content-type-options']).toBe('nosniff');
    expect(deleteUnauth.headers['referrer-policy']).toBe('no-referrer');

    const rawLogs = logCapture!.readRaw();
    expect(rawLogs).toContain('/api/v1/avatars/[REDACTED]');
    expect(rawLogs).not.toContain(UUID_1);
    expect(rawLogs).not.toContain(`avatars/${UUID_1}.webp`);
    expect(rawLogs).not.toContain('avatarStoragePath');
    expect(rawLogs).not.toContain(VERIFIED_USER.email);
  });
});
