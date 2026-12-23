import { HEALTH_ENDPOINT_PATH } from '@ssanta/shared';
import { describe, expect, it } from 'vitest';
import { ConsoleNotificationSender } from '../src/adapters/console-notification-sender.js';
import { unauthenticatedError } from '../src/application/app-error.js';
import { loadServerConfig } from '../src/config/env.js';
import {
  REDACTED_LOG_CENSOR,
  SENSITIVE_LOG_FIELDS,
  createLogger,
  redactInviteUrl,
  redactRequestUrl,
} from '../src/config/logger.js';
import { buildServer } from '../src/http/build-server.js';
import { createMemoryLogCapture } from './support/memory-log-capture.js';

describe('redactInviteUrl', () => {
  it('scrubs invite tokens from API and web invite URLs case-insensitively', () => {
    expect(redactInviteUrl('/api/v1/invites/secretTok_123')).toBe('/api/v1/invites/[REDACTED]');
    expect(redactInviteUrl('/api/v1/invites/codeSecret123')).toBe('/api/v1/invites/[REDACTED]');
    expect(redactInviteUrl('/api/v1/invites/codeSecret123/join')).toBe(
      '/api/v1/invites/[REDACTED]/join',
    );
    expect(redactInviteUrl('/api/v1/invites/code/preview')).toBe('/api/v1/invites/code/preview');
    expect(redactInviteUrl('/api/v1/invites/code/join')).toBe('/api/v1/invites/code/join');
    expect(redactInviteUrl('/API/V1/INVITES/CODE/preview')).toBe('/API/V1/INVITES/CODE/preview');
    expect(redactInviteUrl('/API/V1/INVITES/secretTok_123/join?lang=ru#top')).toBe(
      '/api/v1/invites/[REDACTED]/join?lang=ru#top',
    );
    expect(redactInviteUrl('https://ssanta.example/invite/secretTok_456?from=email')).toBe(
      'https://ssanta.example/invite/[REDACTED]?from=email',
    );
    expect(redactInviteUrl('/api/v1/groups/grp-123')).toBe('/api/v1/groups/grp-123');
    expect(redactRequestUrl('/api/v1/avatars/11111111-2222-4333-8444-555555555555')).toBe(
      '/api/v1/avatars/[REDACTED]',
    );
    expect(redactRequestUrl('/API/V1/AVATARS/11111111-2222-4333-8444-555555555555?v=1#top')).toBe(
      '/api/v1/avatars/[REDACTED]?v=1#top',
    );
    const pid = '11111111-2222-4333-8444-555555555555';
    const delOut = '/api/v1/groups/grp-123/wishlists/me/items/[REDACTED]/photos/[REDACTED]';
    const postOut = '/api/v1/groups/grp-123/wishlists/me/items/[REDACTED]/photos';
    const getOut = '/api/v1/groups/grp-123/wishlists/[REDACTED]/photos/[REDACTED]';
    expect(redactRequestUrl(`/api/v1/groups/grp-123/wishlists/me/items/item-1/photos/${pid}`)).toBe(
      delOut,
    );
    expect(redactRequestUrl(delOut)).toBe(delOut);
    expect(
      redactRequestUrl(`/API/V1/GROUPS/grp-123/WISHLISTS/ME/ITEMS/item-1/PHOTOS/${pid}?v=1#top`),
    ).toBe(`${delOut}?v=1#top`);
    expect(redactRequestUrl('/api/v1/groups/grp-123/wishlists/me/items/item-1/photos')).toBe(
      postOut,
    );
    expect(redactRequestUrl(postOut)).toBe(postOut);
    expect(redactRequestUrl('/api/v1/groups/grp-123/wishlists/me/items/item-1/photos?a=1#b')).toBe(
      `${postOut}?a=1#b`,
    );
    expect(redactRequestUrl(`/api/v1/groups/grp-123/wishlists/member-42/photos/${pid}`)).toBe(
      getOut,
    );
    expect(redactRequestUrl(getOut)).toBe(getOut);
    expect(redactRequestUrl('/api/v1/groups/grp-123/wishlists/me')).toBe(
      '/api/v1/groups/grp-123/wishlists/me',
    );
  });

  it('redacts GET wishlist photo URLs even when ownerUid is "me" without breaking POST/DELETE', () => {
    const photoId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    expect(redactRequestUrl(`/api/v1/groups/grp-123/wishlists/me/photos/${photoId}`)).toBe(
      '/api/v1/groups/grp-123/wishlists/[REDACTED]/photos/[REDACTED]',
    );
    expect(redactRequestUrl('/api/v1/groups/grp-123/wishlists/me/items/item-1/photos')).toBe(
      '/api/v1/groups/grp-123/wishlists/me/items/[REDACTED]/photos',
    );
    expect(
      redactRequestUrl(`/api/v1/groups/grp-123/wishlists/me/items/item-1/photos/${photoId}`),
    ).toBe('/api/v1/groups/grp-123/wishlists/me/items/[REDACTED]/photos/[REDACTED]');
  });
});

describe('Pino log redaction', () => {
  it('omits req.headers in serializers.req, scrubs invite URLs, and redacts sensitive fields', () => {
    const capture = createMemoryLogCapture();
    const logger = createLogger('info', capture.stream);
    const secrets = [
      'Bearer secret-jwt-token',
      'session=secret-cookie-val',
      'https://ssanta.example/invite/secret-referer-tok',
      'secret-url-tok',
    ];
    const topLevel: Record<string, string> = {};
    const nested: Record<string, string> = {};
    for (const field of SENSITIVE_LOG_FIELDS) {
      topLevel[field] = `top-secret-${field}`;
      nested[field] = `nested-secret-${field}`;
      secrets.push(topLevel[field], nested[field]);
    }

    logger.info(
      {
        req: {
          method: 'GET',
          url: `/api/v1/invites/${secrets[3]}`,
          headers: { authorization: secrets[0], cookie: secrets[1], referer: secrets[2] },
        },
        headers: { authorization: secrets[0], cookie: secrets[1], referer: secrets[2] },
        ...topLevel,
        payload: nested,
      },
      'Redaction verification entry',
    );

    expect(SENSITIVE_LOG_FIELDS).toContain('adminLabel');
    expect(SENSITIVE_LOG_FIELDS).toContain('gifteeAdminLabel');
    expect(SENSITIVE_LOG_FIELDS).toContain('avatarStoragePath');
    expect(SENSITIVE_LOG_FIELDS).toContain('storagePath');
    expect(SENSITIVE_LOG_FIELDS).toContain('photoStoragePath');
    expect(SENSITIVE_LOG_FIELDS).toContain('photo');
    expect(SENSITIVE_LOG_FIELDS).toContain('photos');
    expect(SENSITIVE_LOG_FIELDS).toContain('photoIds');
    expect(SENSITIVE_LOG_FIELDS).toContain('inviteCode');
    expect(SENSITIVE_LOG_FIELDS).toContain('inviteCodeHash');
    expect(SENSITIVE_LOG_FIELDS).toContain('inviteCodeCiphertext');
    expect(SENSITIVE_LOG_FIELDS).toContain('to');
    expect(SENSITIVE_LOG_FIELDS).toContain('recipient');
    expect(SENSITIVE_LOG_FIELDS).toContain('recipients');
    expect(SENSITIVE_LOG_FIELDS).toContain('missingUids');
    expect(SENSITIVE_LOG_FIELDS).toContain('html');
    expect(SENSITIVE_LOG_FIELDS).toContain('text');
    expect(SENSITIVE_LOG_FIELDS).toContain('subject');
    expect(SENSITIVE_LOG_FIELDS).toContain('digestId');
    expect(SENSITIVE_LOG_FIELDS).toContain('inviteEmail');
    expect(SENSITIVE_LOG_FIELDS).toContain('inviteEmails');
    expect(SENSITIVE_LOG_FIELDS).toContain('resendApiKey');
    expect(SENSITIVE_LOG_FIELDS).toContain('internalJobSecret');
    expect(SENSITIVE_LOG_FIELDS).toContain('x-internal-job-secret');
    expect(SENSITIVE_LOG_FIELDS).not.toContain('code');

    const rawOutput = capture.readRaw();
    for (const secret of secrets) expect(rawOutput).not.toContain(secret);

    const [entry] = capture.readEntries();
    const reqLog = entry?.['req'] as Record<string, unknown>;
    expect(reqLog['url']).toBe('/api/v1/invites/[REDACTED]');
    expect(reqLog).not.toHaveProperty('headers');

    const topHeaders = entry?.['headers'] as Record<string, unknown>;
    expect(topHeaders['authorization']).toBe(REDACTED_LOG_CENSOR);
    expect(topHeaders['cookie']).toBe(REDACTED_LOG_CENSOR);
    expect(topHeaders['referer']).toBe(REDACTED_LOG_CENSOR);

    const payload = entry?.['payload'] as Record<string, unknown>;
    for (const field of SENSITIVE_LOG_FIELDS) {
      expect(entry?.[field]).toBe(REDACTED_LOG_CENSOR);
      expect(payload[field]).toBe(REDACTED_LOG_CENSOR);
    }
  });
});

describe('Pino nested log redaction', () => {
  it('redacts sensitive fields and referer headers in two-level nested objects', () => {
    const capture = createMemoryLogCapture();
    const logger = createLogger('info', capture.stream);
    const secrets = [
      'alice.nested@example.com',
      'uid-santa-secret',
      'uid-giftee-secret',
      'super-secret-password',
      'Bearer arbitrary-header-token',
      'session=arbitrary-header-cookie',
      'https://ssanta.example/invite/nested-referer-secret',
      'K9M4-X7P2',
      'nested-code-hash-secret',
      'v1.nested.code.ciphertext',
      'Alexey Petrov (Secret Dept)',
      'Giftee Secret Label',
      'uid-missing-wishlist-secret',
    ];

    logger.info(
      {
        user: { profile: { email: secrets[0] } },
        group: {
          draw: { assignments: [{ giverUid: secrets[1], receiverUid: secrets[2] }] },
          member: { adminLabel: secrets[10], gifteeAdminLabel: secrets[11] },
          reminder: { missingUids: [secrets[12]] },
        },
        body: {
          nested: {
            password: secrets[3],
            santaUid: secrets[1],
            inviteCode: secrets[7],
            inviteCodeHash: secrets[8],
            inviteCodeCiphertext: secrets[9],
          },
        },
        err: { code: 'VALIDATION_ERROR' },
        incoming: {
          headers: { authorization: secrets[4], cookie: secrets[5], referer: secrets[6] },
        },
      },
      'Two-level nested redaction entry',
    );

    const rawOutput = capture.readRaw();
    for (const secret of secrets) expect(rawOutput).not.toContain(secret);
    const [entry] = capture.readEntries();
    const groupMember = (entry?.['group'] as { member: Record<string, unknown> }).member;
    expect(groupMember).toEqual({
      adminLabel: REDACTED_LOG_CENSOR,
      gifteeAdminLabel: REDACTED_LOG_CENSOR,
    });
    const incomingHeaders = (entry?.['incoming'] as { headers: Record<string, unknown> }).headers;
    expect(incomingHeaders).toEqual({
      authorization: REDACTED_LOG_CENSOR,
      cookie: REDACTED_LOG_CENSOR,
      referer: REDACTED_LOG_CENSOR,
    });
    expect((entry?.['err'] as Record<string, unknown>)['code']).toBe('VALIDATION_ERROR');
  });
});

describe('Fastify route log redaction', () => {
  it('redacts headers and invite URL tokens across Fastify route logs', async () => {
    const capture = createMemoryLogCapture();
    const server = buildServer({
      config: loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'info' }),
      logger: createLogger('info', capture.stream),
      tokenVerifier: { verifyIdToken: () => Promise.reject(unauthenticatedError()) },
    });
    server.addHook('onRequest', (request, _reply, done) => {
      request.log.info(
        { headers: request.headers, context: { headers: request.headers } },
        'Route header inspection',
      );
      done();
    });

    try {
      const inviteRes = await server.inject({
        method: 'GET',
        url: '/api/v1/invites/superSecretInviteToken123',
        headers: {
          authorization: 'Bearer secret-token',
          cookie: 'session=secret-cookie',
          referer: 'https://ssanta.example/invite/superSecretRefererToken456',
          'x-internal-job-secret': 'super-secret-internal-cron-key',
        },
      });
      expect(inviteRes.statusCode).toBe(401);
      expect((await server.inject({ method: 'GET', url: HEALTH_ENDPOINT_PATH })).statusCode).toBe(
        200,
      );
    } finally {
      await server.close();
    }

    const rawOutput = capture.readRaw();
    for (const secret of [
      'Bearer secret-token',
      'session=secret-cookie',
      'superSecretInviteToken123',
      'superSecretRefererToken456',
      'super-secret-internal-cron-key',
    ]) {
      expect(rawOutput).not.toContain(secret);
    }

    const incomingLog = capture
      .readEntries()
      .find(
        (entry) =>
          entry['msg'] === 'incoming request' &&
          (entry['req'] as { url?: string })?.url?.includes('invites'),
      );
    expect((incomingLog?.['req'] as Record<string, unknown>)?.['url']).toBe(
      '/api/v1/invites/[REDACTED]',
    );
    expect(incomingLog?.['req']).not.toHaveProperty('headers');

    const snapshot = capture.readEntries().find((e) => e['msg'] === 'Route header inspection');
    const headers = snapshot?.['headers'] as Record<string, unknown>;
    const ctxHeaders = (snapshot?.['context'] as { headers: Record<string, unknown> }).headers;
    expect(headers['authorization']).toBe(REDACTED_LOG_CENSOR);
    expect(headers['cookie']).toBe(REDACTED_LOG_CENSOR);
    expect(headers['referer']).toBe(REDACTED_LOG_CENSOR);
    expect(headers['x-internal-job-secret']).toBe(REDACTED_LOG_CENSOR);
    expect(ctxHeaders['referer']).toBe(REDACTED_LOG_CENSOR);
    expect(ctxHeaders['x-internal-job-secret']).toBe(REDACTED_LOG_CENSOR);
  });
});

describe('ConsoleNotificationSender', () => {
  it('logs only privacy-safe metadata and omits recipient, subject, html, and text', async () => {
    const capture = createMemoryLogCapture();
    const sender = new ConsoleNotificationSender(createLogger('info', capture.stream));
    await sender.sendEmail({
      category: 'DRAW_READY',
      to: 'alice.secret@example.com',
      locale: 'ru',
      subject: 'Confidential Group Draw',
      html: '<p>Confidential Group https://x.test/i/secret123</p>',
      text: 'Confidential Group https://x.test/i/secret123',
      idempotencyKey: 'draw:draw-1:abcdef0123456789',
    });

    const rawOutput = capture.readRaw();
    expect(rawOutput).not.toContain('alice.secret@example.com');
    expect(rawOutput).not.toContain('Confidential Group');
    expect(rawOutput).not.toContain('secret123');
    expect(capture.readEntries()[0]).toMatchObject({
      category: 'DRAW_READY',
      locale: 'ru',
      idempotencyKey: 'draw:draw-1:abcdef0123456789',
      transport: 'console-stub',
    });
  });
});
