import { ApiErrorEnvelopeSchema, ME_ENDPOINT_PATH, UserProfileSchema } from '@ssanta/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { unauthenticatedError } from '../src/application/app-error.js';
import { loadServerConfig } from '../src/config/env.js';
import { createRequireAuthenticatedUser, requireVerifiedEmail } from '../src/http/auth-hook.js';
import { buildServer } from '../src/http/build-server.js';
import type { Clock } from '../src/ports/clock.js';
import type { TokenVerifier, VerifiedAuthUser } from '../src/ports/token-verifier.js';
import type {
  StoredUserProfile,
  UpdateUserProfilePatch,
  UserProfileRepository,
} from '../src/ports/user-profile-repository.js';

const T1 = '2026-12-10T20:00:00.000Z';
const T2 = '2026-12-10T21:00:00.000Z';
const TEST_CONFIG = loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const VERIFIED: VerifiedAuthUser = {
  uid: 'uid-alice',
  email: 'alice@example.com',
  emailVerified: true,
  displayName: 'Alice',
  avatarUrl: 'https://cdn.example.com/alice.png',
};
const UNVERIFIED: VerifiedAuthUser = {
  uid: 'uid-bob',
  email: 'bob.santa@example.com',
  emailVerified: false,
  displayName: null,
  avatarUrl: 'http://insecure.example.com/bob.png',
};

let activeServer: ReturnType<typeof buildServer> | null = null;
let nowIso = T1;
const CLOCK: Clock = { now: () => new Date(nowIso) };

function createContext() {
  nowIso = T1;
  const tokens = new Map([
    ['verified', VERIFIED],
    ['unverified', UNVERIFIED],
  ]);
  const profiles = new Map<string, StoredUserProfile>();
  const updates: Array<{ readonly uid: string; readonly patch: UpdateUserProfilePatch }> = [];
  const state = { returnNullOnUpdate: false };

  const tokenVerifier: TokenVerifier = {
    verifyIdToken: (token) => {
      if (token === 'infra-boom') return Promise.reject(new Error('secret-firebase-admin-outage'));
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
      const existing = state.returnNullOnUpdate ? undefined : profiles.get(uid);
      if (!existing) return Promise.resolve(null);
      const updated: StoredUserProfile = {
        ...existing,
        email: patch.email ?? existing.email,
        displayName: patch.displayName ?? existing.displayName,
        avatarUrl: patch.avatarUrl !== undefined ? patch.avatarUrl : existing.avatarUrl,
        locale: patch.locale ?? existing.locale,
        notificationPrefs: patch.notificationPrefs ?? existing.notificationPrefs,
        updatedAt: patch.updatedAt,
      };
      profiles.set(uid, updated);
      return Promise.resolve(updated);
    },
  };

  const server = buildServer({
    config: TEST_CONFIG,
    clock: CLOCK,
    tokenVerifier,
    userProfileRepository: repo,
  });
  activeServer = server;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const getMe = (token: string, headers: Record<string, string> = {}) =>
    server.inject({
      method: 'GET',
      url: ME_ENDPOINT_PATH,
      headers: { ...auth(token), ...headers },
    });
  const patchMe = (token: string, payload: Record<string, unknown>) =>
    server.inject({ method: 'PATCH', url: ME_ENDPOINT_PATH, headers: auth(token), payload });
  return { server, tokens, profiles, tokenVerifier, updates, state, getMe, patchMe };
}

afterEach(async () => {
  if (activeServer) {
    await activeServer.close();
    activeServer = null;
  }
});

describe('Auth hooks & unconfigured stubs', () => {
  it('returns 401 on missing, non-Bearer, malformed, or invalid tokens without leaking token', async () => {
    const { server } = createContext();
    for (const header of [undefined, 'Basic dXNlcjpwYXNz', 'Bearer a b', 'Bearer secret-bad-jwt']) {
      const res = await server.inject({
        method: 'GET',
        url: ME_ENDPOINT_PATH,
        ...(header ? { headers: { authorization: header } } : {}),
      });
      expect(res.statusCode).toBe(401);
      expect(res.body).not.toContain('secret-bad-jwt');
      expect(ApiErrorEnvelopeSchema.parse(res.json()).error.code).toBe('UNAUTHENTICATED');
    }
  });

  it('propagates unexpected verifier errors as 500, enforces requireVerifiedEmail, and fails closed', async () => {
    const { server, tokenVerifier, getMe } = createContext();
    server.get(
      '/api/v1/verified',
      { preHandler: [createRequireAuthenticatedUser(tokenVerifier), requireVerifiedEmail] },
      () => ({ ok: true }),
    );

    const infra = await getMe('infra-boom');
    expect(infra.statusCode).toBe(500);
    expect(infra.body).not.toContain('secret-firebase-admin-outage');

    const unverified = await server.inject({
      method: 'GET',
      url: '/api/v1/verified',
      headers: { authorization: 'Bearer unverified' },
    });
    expect(unverified.statusCode).toBe(403);
    expect(ApiErrorEnvelopeSchema.parse(unverified.json())).toEqual({
      error: { code: 'EMAIL_NOT_VERIFIED', messageKey: 'errors.emailNotVerified' },
    });

    const verified = await server.inject({
      method: 'GET',
      url: '/api/v1/verified',
      headers: { authorization: 'Bearer verified' },
    });
    expect(verified.statusCode).toBe(200);

    await server.close();
    activeServer = buildServer({ config: TEST_CONFIG, clock: CLOCK });
    const unconfigured = await activeServer.inject({
      method: 'GET',
      url: ME_ENDPOINT_PATH,
      headers: { authorization: 'Bearer some-token' },
    });
    expect(unconfigured.statusCode).toBe(500);
  });
});

describe('GET /api/v1/me', () => {
  it('bootstraps profile with email fallback, Accept-Language ru, sanitized avatarUrl, and live emailVerified', async () => {
    const { getMe } = createContext();
    const res = await getMe('unverified', { 'accept-language': 'fr-FR,ru-RU;q=0.8,en;q=0.5' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-cache');
    expect(UserProfileSchema.parse(res.json())).toEqual({
      uid: 'uid-bob',
      email: 'bob.santa@example.com',
      emailVerified: false,
      displayName: 'bob.santa',
      avatarUrl: null,
      locale: 'ru',
      notificationPrefs: { wishlistUpdates: true, anonymousQa: true },
      createdAt: T1,
      updatedAt: T1,
    });
  });

  it('handles concurrent first-login race safely and syncs updated token email', async () => {
    const { tokens, updates, getMe } = createContext();
    const [first, second] = await Promise.all([getMe('verified'), getMe('verified')]);
    expect(UserProfileSchema.parse(first.json()).createdAt).toBe(T1);
    expect(UserProfileSchema.parse(second.json()).createdAt).toBe(T1);

    nowIso = T2;
    tokens.set('verified', { ...VERIFIED, email: 'alice.new@example.com' });
    const synced = await getMe('verified');
    expect(UserProfileSchema.parse(synced.json()).email).toBe('alice.new@example.com');
    expect(updates[0]?.patch).toEqual({
      email: 'alice.new@example.com',
      updatedAt: T2,
      syncMemberSnapshots: false,
    });
  });
});

describe('PATCH /api/v1/me', () => {
  it('auto-bootstraps, merges prefs, normalizes avatarUrl, and toggles snapshot fan-out', async () => {
    const { updates, patchMe } = createContext();
    const first = await patchMe('verified', {
      locale: 'ru',
      notificationPrefs: { anonymousQa: false },
    });
    expect(first.headers['cache-control']).toBe('private, no-cache');
    expect(UserProfileSchema.parse(first.json())).toMatchObject({
      displayName: 'Alice',
      locale: 'ru',
      notificationPrefs: { wishlistUpdates: true, anonymousQa: false },
    });
    expect(updates[0]?.patch.syncMemberSnapshots).toBe(false);

    nowIso = T2;
    const cleared = await patchMe('verified', { displayName: ' Alice K. ', avatarUrl: '   ' });
    expect(UserProfileSchema.parse(cleared.json())).toMatchObject({
      displayName: 'Alice K.',
      avatarUrl: null,
      updatedAt: T2,
    });
    expect(updates[1]?.patch.syncMemberSnapshots).toBe(true);

    const setUrl = await patchMe('verified', { avatarUrl: 'https://cdn.example.com/a.png' });
    expect(UserProfileSchema.parse(setUrl.json()).avatarUrl).toBe('https://cdn.example.com/a.png');
    expect(updates[2]?.patch.syncMemberSnapshots).toBe(true);

    const nullUrl = await patchMe('verified', { avatarUrl: null });
    expect(UserProfileSchema.parse(nullUrl.json()).avatarUrl).toBeNull();
    expect(updates[3]?.patch.syncMemberSnapshots).toBe(true);
  });

  it('syncs changed email in one patch, returns 404 on null update, and rejects invalid payloads', async () => {
    const { tokens, updates, state, getMe, patchMe } = createContext();
    await getMe('verified');
    nowIso = T2;
    tokens.set('verified', { ...VERIFIED, email: 'alice.updated@example.com' });

    const synced = await patchMe('verified', { locale: 'ru' });
    expect(UserProfileSchema.parse(synced.json()).email).toBe('alice.updated@example.com');
    expect(updates).toHaveLength(1);
    expect(updates[0]?.patch).toEqual({
      email: 'alice.updated@example.com',
      locale: 'ru',
      updatedAt: T2,
      syncMemberSnapshots: false,
    });

    state.returnNullOnUpdate = true;
    const missing = await patchMe('verified', { locale: 'en' });
    expect(missing.statusCode).toBe(404);

    const bad: Array<[Record<string, unknown>, string, string]> = [
      [{}, '', 'errors.validationFailed'],
      [{ uid: 'evil' }, '', 'errors.validationFailed'],
      [{ email: 'evil@example.com' }, '', 'errors.validationFailed'],
      [{ emailVerified: true }, '', 'errors.validationFailed'],
      [
        { avatarUrl: 'http://evil.example/a.png' },
        'avatarUrl',
        'profile.validation.avatarUrlInvalid',
      ],
    ];
    for (const [payload, path, messageKey] of bad) {
      const res = await patchMe('verified', payload);
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain('Unrecognized key');
      expect(res.body).not.toContain('evil.example');
      expect(ApiErrorEnvelopeSchema.parse(res.json()).error.details?.['fields']).toContainEqual({
        path,
        messageKey,
      });
    }
  });
});

describe('Stored profile integrity handling', () => {
  it('maps malformed stored profile data to 500 INTERNAL_ERROR without field paths or PII', async () => {
    const { profiles, getMe, patchMe } = createContext();
    profiles.set(VERIFIED.uid, {
      uid: VERIFIED.uid,
      email: VERIFIED.email,
      displayName: 'Alice Secret',
      avatarUrl: 'http://corrupt-pii.example.com/secret-avatar.png',
      locale: 'en',
      notificationPrefs: { wishlistUpdates: true, anonymousQa: true },
      createdAt: T1,
      updatedAt: T1,
    });

    for (const res of [await getMe('verified'), await patchMe('verified', { locale: 'ru' })]) {
      expect(res.statusCode).toBe(500);
      expect(ApiErrorEnvelopeSchema.parse(res.json())).toEqual({
        error: { code: 'INTERNAL_ERROR', messageKey: 'errors.internalError' },
      });
      expect(res.body).not.toContain('VALIDATION_ERROR');
      expect(res.body).not.toContain('avatarUrl');
      expect(res.body).not.toContain('corrupt-pii.example.com');
      expect(res.body).not.toContain('Alice Secret');
    }
  });
});
