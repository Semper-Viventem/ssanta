import * as S from '@ssanta/shared';
import { describe, expect, it } from 'vitest';
import { AesGcmInviteTokenCipher } from '../src/adapters/aes-gcm-invite-token-cipher.js';
import { unauthenticatedError } from '../src/application/app-error.js';
import { loadServerConfig } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { buildServer } from '../src/http/build-server.js';
import type { NotificationSender, OutboundEmailMessage } from '../src/ports/notification-sender.js';
import type { TokenVerifier, VerifiedAuthUser } from '../src/ports/token-verifier.js';
import {
  InMemoryInviteEmailRepository,
  type InMemoryInviteEmailGroupState,
} from './support/in-memory-invite-email-repository.js';
import { createMemoryLogCapture } from './support/memory-log-capture.js';

const FIXED_NOW = new Date('2026-12-12T10:00:00.000Z');
const BASE_URL = 'https://santa.kulikov.software';
const USERS: Readonly<Record<string, VerifiedAuthUser>> = {
  'tok-admin': {
    uid: 'uid-admin',
    email: 'admin@example.com',
    emailVerified: true,
    displayName: 'Alice Admin',
    avatarUrl: null,
  },
  'tok-member': {
    uid: 'uid-member',
    email: 'member@example.com',
    emailVerified: true,
    displayName: 'Member Bob',
    avatarUrl: null,
  },
  'tok-unverified': {
    uid: 'uid-unverified',
    email: 'u@example.com',
    emailVerified: false,
    displayName: null,
    avatarUrl: null,
  },
};
const verifier: TokenVerifier = {
  verifyIdToken: (t) =>
    USERS[t] ? Promise.resolve(USERS[t]) : Promise.reject(unauthenticatedError()),
};
const authHeader = (token: string) => ({ authorization: `Bearer ${token}` });

function createInviteEmailFixture(overrides?: Partial<InMemoryInviteEmailGroupState>) {
  const config = loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'info', APP_BASE_URL: BASE_URL });
  const cipher = new AesGcmInviteTokenCipher(config.inviteTokenEncryptionKey);
  const rawToken = 'secretInviteRawToken_Abc123';
  const rawCode = 'ABCD2345';
  const groupId = overrides?.groupId ?? 'grp-1';
  const repo = new InMemoryInviteEmailRepository();
  repo.seed({
    groupId,
    groupName: 'Winter Office Exchange',
    adminUid: 'uid-admin',
    organizerDisplayName: 'Alice Admin',
    organizerLocale: 'en',
    status: 'OPEN',
    inviteEnabled: true,
    inviteTokenHash: cipher.hashToken(rawToken),
    inviteTokenCiphertext: cipher.encryptToken(rawToken, groupId),
    inviteCodeCiphertext: cipher.encryptInviteCode(rawCode, groupId),
    inviteEmailCount: 0,
    budgetAmount: 50,
    budgetCurrency: 'USD',
    exchangeDate: '2026-12-24',
    ...overrides,
  });

  const sent: OutboundEmailMessage[] = [];
  let failEmails = new Set<string>();
  const sender: NotificationSender = {
    sendEmail: (msg) => {
      if (failEmails.has(msg.to)) return Promise.reject(new Error('Provider error'));
      sent.push(msg);
      return Promise.resolve();
    },
  };
  const capture = createMemoryLogCapture();
  const server = buildServer({
    config,
    clock: { now: () => FIXED_NOW },
    tokenVerifier: verifier,
    inviteEmailRepository: repo,
    inviteTokenCipher: cipher,
    notificationSender: sender,
    logger: createLogger('info', capture.stream),
  });
  return {
    server,
    repo,
    sent,
    capture,
    rawToken,
    rawCode,
    setFailingEmails: (emails: readonly string[]) => {
      failEmails = new Set(emails);
    },
  };
}

describe('POST /api/v1/groups/:groupId/invite/emails auth & validation', () => {
  it('enforces 401, 403 unverified/non-admin, 404, and top-level emails validation keys', async () => {
    const f = createInviteEmailFixture();
    const url = '/api/v1/groups/grp-1/invite/emails';
    try {
      expect(
        (await f.server.inject({ method: 'POST', url, payload: { emails: ['a@b.com'] } }))
          .statusCode,
      ).toBe(401);
      expect(
        (
          await f.server.inject({
            method: 'POST',
            url,
            headers: authHeader('tok-unverified'),
            payload: { emails: ['a@b.com'] },
          })
        ).json().error.code,
      ).toBe('EMAIL_NOT_VERIFIED');
      expect(
        (
          await f.server.inject({
            method: 'POST',
            url,
            headers: authHeader('tok-member'),
            payload: { emails: ['a@b.com'] },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await f.server.inject({
            method: 'POST',
            url: '/api/v1/groups/missing/invite/emails',
            headers: authHeader('tok-admin'),
            payload: { emails: ['a@b.com'] },
          })
        ).statusCode,
      ).toBe(404);

      const emptyRes = await f.server.inject({
        method: 'POST',
        url,
        headers: authHeader('tok-admin'),
        payload: { emails: [] },
      });
      expect(emptyRes.statusCode).toBe(400);
      expect(emptyRes.json().error.messageKey).toBe('errors.inviteEmailsEmpty');

      const tooManyDupes = Array.from({ length: 21 }, () => 'dupe@example.com');
      const tooManyRes = await f.server.inject({
        method: 'POST',
        url,
        headers: authHeader('tok-admin'),
        payload: { emails: tooManyDupes },
      });
      expect(tooManyRes.statusCode).toBe(400);
      expect(tooManyRes.json().error.messageKey).toBe('errors.inviteEmailsTooMany');

      const badEmailRes = await f.server.inject({
        method: 'POST',
        url,
        headers: authHeader('tok-admin'),
        payload: { emails: ['ok@example.com', 'not-an-email'] },
      });
      expect(badEmailRes.statusCode).toBe(400);
      expect(badEmailRes.json().error.messageKey).toBe('errors.inviteEmailInvalid');

      const unknownFieldRes = await f.server.inject({
        method: 'POST',
        url,
        headers: authHeader('tok-admin'),
        payload: { emails: ['ok@example.com'], extra: true },
      });
      expect(unknownFieldRes.statusCode).toBe(400);
      expect(unknownFieldRes.json().error.messageKey).toBe('errors.validationFailed');
    } finally {
      await f.server.close();
    }
  });
});

describe('POST /api/v1/groups/:groupId/invite/emails delivery, secrecy & accounting', () => {
  it('deduplicates, localizes in Admin locale, enforces no-store, and logs zero PII', async () => {
    const f = createInviteEmailFixture({ organizerLocale: 'ru' });
    try {
      const res = await f.server.inject({
        method: 'POST',
        url: '/api/v1/groups/grp-1/invite/emails',
        headers: authHeader('tok-admin'),
        payload: {
          emails: ['Alice@Secret.test', 'alice@secret.test', 'bob@secret.test'],
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.json()).toEqual({
        sentCount: 2,
        inviteEmailCount: 2,
        inviteEmailCap: S.MAX_INVITE_EMAILS_PER_GROUP,
      });

      expect(f.sent).toHaveLength(2);
      expect(f.sent.map((m) => m.to)).toEqual(['alice@secret.test', 'bob@secret.test']);
      for (const msg of f.sent) {
        expect(msg.category).toBe('GROUP_INVITE');
        expect(msg.locale).toBe('ru');
        expect(msg.html).toContain(`${BASE_URL}/invite/${f.rawToken}`);
        expect(msg.html).toContain('ABCD-2345');
        expect(msg.idempotencyKey).not.toContain('alice@secret.test');
        expect(msg.idempotencyKey).not.toContain('bob@secret.test');
      }

      const rawLogs = f.capture.readRaw();
      expect(rawLogs).not.toContain('alice@secret.test');
      expect(rawLogs).not.toContain('bob@secret.test');
      expect(rawLogs).not.toContain(f.rawToken);
      expect(rawLogs).not.toContain('ABCD-2345');
    } finally {
      await f.server.close();
    }
  });

  it('handles legacy null inviteCode, partial delivery (200), and total failure refund (500)', async () => {
    const f = createInviteEmailFixture({ inviteCodeCiphertext: null });
    try {
      f.setFailingEmails(['fail@example.com']);
      const partialRes = await f.server.inject({
        method: 'POST',
        url: '/api/v1/groups/grp-1/invite/emails',
        headers: authHeader('tok-admin'),
        payload: { emails: ['ok@example.com', 'fail@example.com'] },
      });
      expect(partialRes.statusCode).toBe(200);
      expect(partialRes.json()).toEqual({ sentCount: 1, inviteEmailCount: 2, inviteEmailCap: 100 });
      expect(f.sent[0]?.html).toContain(`${BASE_URL}/invite/${f.rawToken}`);
      expect(f.sent[0]?.html).not.toContain('ABCD-2345');

      f.setFailingEmails(['down1@example.com', 'down2@example.com']);
      const failedRes = await f.server.inject({
        method: 'POST',
        url: '/api/v1/groups/grp-1/invite/emails',
        headers: authHeader('tok-admin'),
        payload: { emails: ['down1@example.com', 'down2@example.com'] },
      });
      expect(failedRes.statusCode).toBe(500);
      expect(failedRes.json().error).toEqual({
        code: 'INTERNAL_ERROR',
        messageKey: 'errors.emailDeliveryFailed',
      });
      expect(f.repo.refundCalls).toBe(1);
      expect(f.repo.groups.get('grp-1')?.inviteEmailCount).toBe(2);
    } finally {
      await f.server.close();
    }
  });
});

describe('POST /api/v1/groups/:groupId/invite/emails conflicts & rate limiting', () => {
  it('enforces ARCHIVED, DRAWN/disabled, undecryptable ciphertext, cap, and 5/10m rate limit', async () => {
    const f = createInviteEmailFixture({
      inviteTokenCiphertext: 'v1.corrupted.ciphertext.value',
    });
    const url = '/api/v1/groups/grp-1/invite/emails';
    try {
      const rotateRes = await f.server.inject({
        method: 'POST',
        url,
        headers: authHeader('tok-admin'),
        payload: { emails: ['a@example.com'] },
      });
      expect(rotateRes.statusCode).toBe(409);
      expect(rotateRes.json().error).toEqual({
        code: 'INVITE_DISABLED',
        messageKey: 'errors.inviteRotateRequired',
      });
      expect(f.repo.groups.get('grp-1')?.inviteEmailCount).toBe(0);
      expect(f.repo.auditEvents).toHaveLength(0);

      const g = f.repo.groups.get('grp-1')!;
      g.status = 'ARCHIVED';
      expect(
        (
          await f.server.inject({
            method: 'POST',
            url,
            headers: authHeader('tok-admin'),
            payload: { emails: ['a@example.com'] },
          })
        ).json().error.code,
      ).toBe('GROUP_ARCHIVED');

      g.status = 'DRAWN';
      expect(
        (
          await f.server.inject({
            method: 'POST',
            url,
            headers: authHeader('tok-admin'),
            payload: { emails: ['a@example.com'] },
          })
        ).json().error.code,
      ).toBe('INVITE_DISABLED');
    } finally {
      await f.server.close();
    }

    const f2 = createInviteEmailFixture({ inviteEmailCount: 99 });
    try {
      const capRes = await f2.server.inject({
        method: 'POST',
        url,
        headers: authHeader('tok-admin'),
        payload: { emails: ['a@example.com', 'b@example.com'] },
      });
      expect(capRes.statusCode).toBe(409);
      expect(capRes.json().error).toEqual({
        code: 'INVITE_EMAIL_LIMIT_REACHED',
        messageKey: 'errors.inviteEmailLimitReached',
        details: { cap: 100, sentCount: 99, requestedCount: 2 },
      });

      for (let i = 0; i < 4; i += 1) {
        f2.repo.groups.get('grp-1')!.inviteEmailCount = 0;
        const ok = await f2.server.inject({
          method: 'POST',
          url,
          headers: authHeader('tok-admin'),
          payload: { emails: [`u${i}@example.com`] },
        });
        expect(ok.statusCode).toBe(200);
      }
      const limited = await f2.server.inject({
        method: 'POST',
        url,
        headers: authHeader('tok-admin'),
        payload: { emails: ['sixth@example.com'] },
      });
      expect(limited.statusCode).toBe(429);
      expect(limited.json().error.code).toBe('RATE_LIMITED');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    } finally {
      await f2.server.close();
    }
  });
});

describe('POST /api/v1/groups/:groupId/invite/emails ciphertext & refund edge cases', () => {
  it('rejects corrupted inviteCodeCiphertext with 409 before consuming quota and handles refund failure safely', async () => {
    const fCorruptCode = createInviteEmailFixture({
      inviteCodeCiphertext: 'v1.corrupted.code.ciphertext',
    });
    const url = '/api/v1/groups/grp-1/invite/emails';
    try {
      const res = await fCorruptCode.server.inject({
        method: 'POST',
        url,
        headers: authHeader('tok-admin'),
        payload: { emails: ['corrupt.code@secret.test'] },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toEqual({
        code: 'INVITE_DISABLED',
        messageKey: 'errors.inviteRotateRequired',
      });
      expect(fCorruptCode.repo.groups.get('grp-1')?.inviteEmailCount).toBe(0);
      expect(fCorruptCode.repo.auditEvents).toHaveLength(0);
    } finally {
      await fCorruptCode.server.close();
    }

    const fRefundThrows = createInviteEmailFixture();
    try {
      fRefundThrows.setFailingEmails(['down@secret.test']);
      fRefundThrows.repo.refundInviteEmailBatch = () =>
        Promise.reject(new Error('Firestore refund error for down@secret.test'));
      const res = await fRefundThrows.server.inject({
        method: 'POST',
        url,
        headers: authHeader('tok-admin'),
        payload: { emails: ['down@secret.test'] },
      });
      expect(res.statusCode).toBe(500);
      expect(res.json().error).toEqual({
        code: 'INTERNAL_ERROR',
        messageKey: 'errors.emailDeliveryFailed',
      });
      const rawLogs = fRefundThrows.capture.readRaw();
      expect(rawLogs).toContain('Failed to refund invite email quota after delivery error');
      expect(rawLogs).not.toContain('down@secret.test');
      expect(rawLogs).not.toContain(fRefundThrows.rawToken);
      expect(rawLogs).not.toContain('ABCD-2345');
    } finally {
      await fRefundThrows.server.close();
    }
  });
});
