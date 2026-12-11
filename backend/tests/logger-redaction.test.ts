import { HEALTH_ENDPOINT_PATH } from '@ssanta/shared';
import type { DestinationStream } from 'pino';
import { describe, expect, it } from 'vitest';
import { ConsoleNotificationSender } from '../src/adapters/console-notification-sender.js';
import { unauthenticatedError } from '../src/application/app-error.js';
import { loadServerConfig } from '../src/config/env.js';
import {
  REDACTED_LOG_CENSOR,
  SENSITIVE_LOG_FIELDS,
  createLogger,
  redactInviteUrl,
} from '../src/config/logger.js';
import { buildServer } from '../src/http/build-server.js';

function createMemoryLogCapture() {
  const chunks: string[] = [];
  const stream: DestinationStream = {
    write(chunk: string): void {
      chunks.push(chunk);
    },
  };
  return {
    stream,
    readRaw: () => chunks.join(''),
    readEntries: () =>
      chunks
        .join('')
        .trim()
        .split('\n')
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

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

    expect(SENSITIVE_LOG_FIELDS).toContain('inviteCode');
    expect(SENSITIVE_LOG_FIELDS).toContain('inviteCodeHash');
    expect(SENSITIVE_LOG_FIELDS).toContain('inviteCodeCiphertext');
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
    ];

    logger.info(
      {
        user: { profile: { email: secrets[0] } },
        group: { draw: { assignments: [{ giverUid: secrets[1], receiverUid: secrets[2] }] } },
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
    expect(ctxHeaders['referer']).toBe(REDACTED_LOG_CENSOR);
  });
});

describe('ConsoleNotificationSender', () => {
  it('logs only privacy-safe metadata and omits recipientEmail and templateParams', async () => {
    const capture = createMemoryLogCapture();
    const sender = new ConsoleNotificationSender(createLogger('info', capture.stream));
    await sender.send({
      kind: 'DRAW_READY',
      recipientEmail: 'alice.secret@example.com',
      locale: 'ru',
      subjectKey: 'app.title',
      templateParams: { groupName: 'Confidential Group', inviteUrl: 'https://x.test/i/secret123' },
    });

    const rawOutput = capture.readRaw();
    expect(rawOutput).not.toContain('alice.secret@example.com');
    expect(rawOutput).not.toContain('Confidential Group');
    expect(rawOutput).not.toContain('secret123');
    expect(capture.readEntries()[0]).toMatchObject({
      kind: 'DRAW_READY',
      locale: 'ru',
      subjectKey: 'app.title',
      transport: 'console-stub',
    });
  });
});
