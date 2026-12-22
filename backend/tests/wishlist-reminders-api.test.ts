import * as S from '@ssanta/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { unauthenticatedError } from '../src/application/app-error.js';
import { hashIdempotencyComponent } from '../src/application/email-batch-dispatcher.js';
import { loadServerConfig } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { buildServer } from '../src/http/build-server.js';
import type { NotificationSender, OutboundEmailMessage } from '../src/ports/notification-sender.js';
import type { TokenVerifier, VerifiedAuthUser } from '../src/ports/token-verifier.js';
import {
  InMemoryWishlistReminderRepository,
  type InMemoryWishlistReminderGroupState,
} from './support/in-memory-wishlist-reminder-repository.js';
import { createMemoryLogCapture } from './support/memory-log-capture.js';

const BASE_URL = 'https://santa.kulikov.software';
const T0 = new Date('2026-12-12T10:00:00.000Z');
const T_HALF_DAY = new Date(T0.getTime() + S.WISHLIST_REMINDER_COOLDOWN_MS / 2);
const T_AFTER_COOLDOWN = new Date(T0.getTime() + S.WISHLIST_REMINDER_COOLDOWN_MS);
const REMINDERS_URL = `${S.GROUPS_ENDPOINT_PATH}/grp-1/wishlists/reminders`;

const USERS: Readonly<Record<string, VerifiedAuthUser>> = {
  'tok-admin': {
    uid: 'uid-admin',
    email: 'admin@secret.test',
    emailVerified: true,
    displayName: 'Alice Admin',
    avatarUrl: null,
  },
  'tok-member': {
    uid: 'uid-bob',
    email: 'bob@secret.test',
    emailVerified: true,
    displayName: 'Bob Member',
    avatarUrl: null,
  },
  'tok-unverified': {
    uid: 'uid-unv',
    email: 'unv@secret.test',
    emailVerified: false,
    displayName: null,
    avatarUrl: null,
  },
};
const verifier: TokenVerifier = {
  verifyIdToken: (t) =>
    USERS[t] ? Promise.resolve(USERS[t]) : Promise.reject(unauthenticatedError()),
};
const auth = (token: string) => ({ authorization: `Bearer ${token}` });

let activeServer: ReturnType<typeof buildServer> | null = null;
afterEach(async () => {
  await activeServer?.close();
  activeServer = null;
});

function createReminderFixture(overrides?: Partial<InMemoryWishlistReminderGroupState>) {
  let now = T0;
  const repo = new InMemoryWishlistReminderRepository();
  repo.seedGroup({
    groupId: 'grp-1',
    groupName: 'Snowy Office',
    adminUid: 'uid-admin',
    status: 'OPEN',
    wishlistReminderLastSentAt: null,
    participatingUids: ['uid-bob', 'uid-carol', 'uid-dave'],
    publishedWishlistUids: new Set(['uid-bob']),
    ...overrides,
  });
  repo.seedUser('uid-admin', 'admin@secret.test', 'en');
  repo.seedUser('uid-bob', 'bob@secret.test', 'en');
  repo.seedUser('uid-carol', 'carol@secret.test', 'en');
  repo.seedUser('uid-dave', 'dave@secret.test', 'ru');

  const sent: OutboundEmailMessage[] = [];
  let failingEmails = new Set<string>();
  const sender: NotificationSender = {
    sendEmail: (msg) => {
      if (failingEmails.has(msg.to)) return Promise.reject(new Error('Provider error'));
      sent.push(msg);
      return Promise.resolve();
    },
  };
  const capture = createMemoryLogCapture();
  const config = loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'info', APP_BASE_URL: BASE_URL });
  const server = buildServer({
    config,
    clock: { now: () => now },
    tokenVerifier: verifier,
    wishlistReminderRepository: repo,
    notificationSender: sender,
    logger: createLogger('info', capture.stream),
  });
  activeServer = server;
  return {
    server,
    repo,
    sent,
    capture,
    setNow: (d: Date) => {
      now = d;
    },
    setFailingEmails: (emails: readonly string[]) => {
      failingEmails = new Set(emails);
    },
  };
}

describe('POST /api/v1/groups/:groupId/wishlists/reminders auth, validation & state guards', () => {
  it('enforces 401, 403, 404, 409 ARCHIVED, body/param 400 & fail-closed 500', async () => {
    const f = createReminderFixture();
    expect((await f.server.inject({ method: 'POST', url: REMINDERS_URL })).statusCode).toBe(401);

    const unv = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-unverified'),
    });
    expect([unv.statusCode, unv.json().error.code]).toEqual([403, 'EMAIL_NOT_VERIFIED']);

    const member = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-member'),
    });
    expect([member.statusCode, member.json().error.code]).toEqual([403, 'FORBIDDEN']);

    const missing = await f.server.inject({
      method: 'POST',
      url: `${S.GROUPS_ENDPOINT_PATH}/missing/wishlists/reminders`,
      headers: auth('tok-admin'),
    });
    expect([missing.statusCode, missing.json().error.code]).toEqual([404, 'NOT_FOUND']);

    const badParam = await f.server.inject({
      method: 'POST',
      url: `${S.GROUPS_ENDPOINT_PATH}/__reserved__/wishlists/reminders`,
      headers: auth('tok-admin'),
    });
    expect([badParam.statusCode, badParam.json().error.code]).toEqual([400, 'VALIDATION_ERROR']);

    const badBody = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-admin'),
      payload: { extra: true },
    });
    expect([badBody.statusCode, badBody.json().error.code]).toEqual([400, 'VALIDATION_ERROR']);

    f.repo.groups.get('grp-1')!.status = 'ARCHIVED';
    const archived = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-admin'),
    });
    expect([archived.statusCode, archived.json().error.code]).toEqual([409, 'GROUP_ARCHIVED']);

    await f.server.close();
    activeServer = buildServer({
      config: loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }),
      tokenVerifier: verifier,
    });
    const unconfigured = await activeServer.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-admin'),
    });
    expect(unconfigured.statusCode).toBe(500);
  });
});

describe('POST /api/v1/groups/:groupId/wishlists/reminders delivery, cooldown & zero-leak', () => {
  it('emails only missing participants in en/ru with idempotency keys, enforces 24h cooldown & logs zero PII', async () => {
    const f = createReminderFixture();

    const res = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-admin'),
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(S.SendWishlistRemindersResponseSchema.parse(res.json())).toEqual({
      attemptedCount: 2,
      sentCount: 2,
      failedCount: 0,
      lastSentAt: T0.toISOString(),
      nextAvailableAt: T_AFTER_COOLDOWN.toISOString(),
    });

    expect(f.sent.map((m) => m.to).sort()).toEqual(['carol@secret.test', 'dave@secret.test']);
    const carolMsg = f.sent.find((m) => m.to === 'carol@secret.test')!;
    const daveMsg = f.sent.find((m) => m.to === 'dave@secret.test')!;
    expect(carolMsg).toMatchObject({
      category: 'WISHLIST_REMINDER',
      locale: 'en',
      idempotencyKey: `wishlist-reminder:grp-1:${T0.getTime()}:${hashIdempotencyComponent('uid-carol')}`,
    });
    expect(daveMsg).toMatchObject({
      category: 'WISHLIST_REMINDER',
      locale: 'ru',
      idempotencyKey: `wishlist-reminder:grp-1:${T0.getTime()}:${hashIdempotencyComponent('uid-dave')}`,
    });
    expect(carolMsg.text).toContain(`${BASE_URL}/groups/grp-1`);
    expect(daveMsg.subject).toContain('Напоминание');
    for (const msg of f.sent) {
      expect(msg.text).not.toContain('Bob');
      expect(msg.text).not.toContain('giftee');
      expect(msg.html).not.toContain('uid-');
    }

    const rawLogs = f.capture.readRaw();
    for (const secret of ['carol@secret.test', 'dave@secret.test', 'uid-carol', 'uid-dave']) {
      expect(rawLogs).not.toContain(secret);
    }

    f.setNow(T_HALF_DAY);
    const blocked = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-admin'),
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['cache-control']).toBe('no-store');
    expect(Number(blocked.headers['retry-after'])).toBe(S.WISHLIST_REMINDER_COOLDOWN_HOURS * 1800);
    expect(S.ApiErrorEnvelopeSchema.parse(blocked.json()).error).toMatchObject({
      code: 'WISHLIST_REMINDER_COOLDOWN',
      messageKey: 'errors.wishlistReminderCooldown',
      details: { nextAvailableAt: T_AFTER_COOLDOWN.toISOString() },
    });

    f.setNow(T_AFTER_COOLDOWN);
    const second = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-admin'),
    });
    expect(second.statusCode).toBe(200);
    expect(S.SendWishlistRemindersResponseSchema.parse(second.json()).sentCount).toBe(2);
  });
});

describe('POST /api/v1/groups/:groupId/wishlists/reminders no-op, rollback, partial & rate limit', () => {
  it('handles zero-missing no-op without burning cooldown, zero-recipients rollback, partial delivery & total-failure rollback', async () => {
    const f = createReminderFixture({
      publishedWishlistUids: new Set(['uid-bob', 'uid-carol', 'uid-dave']),
    });
    const noop = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-admin'),
    });
    expect(noop.statusCode).toBe(200);
    expect(S.SendWishlistRemindersResponseSchema.parse(noop.json())).toEqual({
      attemptedCount: 0,
      sentCount: 0,
      failedCount: 0,
      lastSentAt: null,
      nextAvailableAt: null,
    });
    expect(f.sent).toHaveLength(0);
    expect(f.repo.groups.get('grp-1')?.wishlistReminderLastSentAt).toBeNull();

    f.repo.groups.get('grp-1')!.publishedWishlistUids.delete('uid-dave');
    f.repo.users.delete('uid-dave');
    const noRecipients = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-admin'),
    });
    expect(noRecipients.statusCode).toBe(200);
    expect(S.SendWishlistRemindersResponseSchema.parse(noRecipients.json())).toEqual({
      attemptedCount: 0,
      sentCount: 0,
      failedCount: 0,
      lastSentAt: null,
      nextAvailableAt: null,
    });
    expect(f.repo.rollbackCalls).toBe(1);
    expect(f.repo.groups.get('grp-1')?.wishlistReminderLastSentAt).toBeNull();

    f.repo.seedUser('uid-dave', 'dave@secret.test', 'ru');
    f.repo.groups.get('grp-1')!.publishedWishlistUids.delete('uid-carol');
    f.setFailingEmails(['carol@secret.test', 'dave@secret.test']);
    const totalFail = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-admin'),
    });
    expect(totalFail.statusCode).toBe(500);
    expect(S.ApiErrorEnvelopeSchema.parse(totalFail.json()).error).toMatchObject({
      code: 'INTERNAL_ERROR',
      messageKey: 'errors.wishlistReminderDeliveryFailed',
    });
    expect(f.repo.rollbackCalls).toBe(2);
    expect(f.repo.groups.get('grp-1')?.wishlistReminderLastSentAt).toBeNull();

    f.setFailingEmails(['dave@secret.test']);
    const partial = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-admin'),
    });
    expect(partial.statusCode).toBe(200);
    expect(S.SendWishlistRemindersResponseSchema.parse(partial.json())).toEqual({
      attemptedCount: 2,
      sentCount: 1,
      failedCount: 1,
      lastSentAt: T0.toISOString(),
      nextAvailableAt: T_AFTER_COOLDOWN.toISOString(),
    });
    expect(f.repo.groups.get('grp-1')?.wishlistReminderLastSentAt).toBe(T0.toISOString());
  });

  it('enforces inbound per-admin/group rate limit (5 per 10 minutes)', async () => {
    const f = createReminderFixture({
      publishedWishlistUids: new Set(['uid-bob', 'uid-carol', 'uid-dave']),
    });
    for (let i = 0; i < S.WISHLIST_REMINDER_RATE_LIMIT_MAX; i += 1) {
      const ok = await f.server.inject({
        method: 'POST',
        url: REMINDERS_URL,
        headers: auth('tok-admin'),
      });
      expect(ok.statusCode).toBe(200);
    }
    const limited = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-admin'),
    });
    expect(limited.statusCode).toBe(429);
    expect(S.ApiErrorEnvelopeSchema.parse(limited.json()).error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });
});

describe('POST /api/v1/groups/:groupId/wishlists/reminders rollback error resilience', () => {
  it('rolls back cooldown on recipient lookup error and preserves primary 500 when rollback fails', async () => {
    const f = createReminderFixture();
    f.repo.nextResolveError = new Error('Lookup failed');

    const resolveFail = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-admin'),
    });
    expect(resolveFail.statusCode).toBe(500);
    expect(S.ApiErrorEnvelopeSchema.parse(resolveFail.json()).error.code).toBe('INTERNAL_ERROR');
    expect(f.repo.rollbackCalls).toBe(1);
    expect(f.repo.groups.get('grp-1')?.wishlistReminderLastSentAt).toBeNull();

    const recovered = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-admin'),
    });
    expect(recovered.statusCode).toBe(200);
    expect(S.SendWishlistRemindersResponseSchema.parse(recovered.json()).sentCount).toBe(2);

    f.setNow(T_AFTER_COOLDOWN);
    f.setFailingEmails(['carol@secret.test', 'dave@secret.test']);
    f.repo.nextRollbackError = new Error('Rollback tx failed');

    const rollbackFail = await f.server.inject({
      method: 'POST',
      url: REMINDERS_URL,
      headers: auth('tok-admin'),
    });
    expect(rollbackFail.statusCode).toBe(500);
    expect(S.ApiErrorEnvelopeSchema.parse(rollbackFail.json()).error).toMatchObject({
      code: 'INTERNAL_ERROR',
      messageKey: 'errors.wishlistReminderDeliveryFailed',
    });
    expect(f.repo.rollbackCalls).toBe(2);

    const rollbackErrorLog = f.capture
      .readEntries()
      .find((entry) => entry['groupId'] === 'grp-1' && entry['errorName'] === 'Error');
    expect(rollbackErrorLog).toBeDefined();
    const rawLogs = f.capture.readRaw();
    for (const secret of ['carol@secret.test', 'dave@secret.test', 'uid-carol', 'uid-dave']) {
      expect(rawLogs).not.toContain(secret);
    }
  });
});
