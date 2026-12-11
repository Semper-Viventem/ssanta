import { HEALTH_ENDPOINT_PATH } from '@ssanta/shared';
import type { DestinationStream } from 'pino';
import { describe, expect, it } from 'vitest';
import { ConsoleNotificationSender } from '../src/adapters/console-notification-sender.js';
import { loadServerConfig } from '../src/config/env.js';
import { REDACTED_LOG_CENSOR, SENSITIVE_LOG_FIELDS, createLogger } from '../src/config/logger.js';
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

describe('Pino log redaction', () => {
  it('redacts authorization headers, cookies, and all sensitive top-level and nested fields', () => {
    const capture = createMemoryLogCapture();
    const logger = createLogger('info', capture.stream);
    const secrets = ['Bearer secret-jwt-token', 'session=secret-cookie-val'];
    const topLevel: Record<string, string> = {};
    const nested: Record<string, string> = {};

    for (const field of SENSITIVE_LOG_FIELDS) {
      const topSecret = `top-secret-${field}`;
      const nestedSecret = `nested-secret-${field}`;
      topLevel[field] = topSecret;
      nested[field] = nestedSecret;
      secrets.push(topSecret, nestedSecret);
    }

    logger.info(
      {
        req: { headers: { authorization: secrets[0], cookie: secrets[1] } },
        ...topLevel,
        payload: nested,
      },
      'Redaction verification entry',
    );

    const rawOutput = capture.readRaw();
    for (const secret of secrets) {
      expect(rawOutput).not.toContain(secret);
    }

    const [entry] = capture.readEntries();
    const reqHeaders = (entry?.['req'] as { headers: Record<string, unknown> }).headers;
    expect(reqHeaders['authorization']).toBe(REDACTED_LOG_CENSOR);
    expect(reqHeaders['cookie']).toBe(REDACTED_LOG_CENSOR);

    const payload = entry?.['payload'] as Record<string, unknown>;
    expect(SENSITIVE_LOG_FIELDS).toEqual(
      expect.arrayContaining([
        'displayName',
        'displayNameSnapshot',
        'avatarUrl',
        'avatarUrlSnapshot',
        'idToken',
      ]),
    );
    for (const field of SENSITIVE_LOG_FIELDS) {
      expect(entry?.[field]).toBe(REDACTED_LOG_CENSOR);
      expect(payload[field]).toBe(REDACTED_LOG_CENSOR);
    }
  });

  it('redacts sensitive fields in arbitrary two-level nested objects', () => {
    const capture = createMemoryLogCapture();
    const logger = createLogger('info', capture.stream);
    const secrets = [
      'alice.nested@example.com',
      'uid-santa-secret',
      'uid-giftee-secret',
      'super-secret-password',
      'Bearer arbitrary-header-token',
      'session=arbitrary-header-cookie',
    ];

    logger.info(
      {
        user: { profile: { email: secrets[0] } },
        group: {
          draw: {
            assignments: [{ giverUid: secrets[1], receiverUid: secrets[2] }],
          },
        },
        body: { nested: { password: secrets[3], santaUid: secrets[1] } },
        incoming: { headers: { authorization: secrets[4], cookie: secrets[5] } },
      },
      'Two-level nested redaction entry',
    );

    const rawOutput = capture.readRaw();
    for (const secret of secrets) {
      expect(rawOutput).not.toContain(secret);
    }

    const [entry] = capture.readEntries();
    const userProfile = (entry?.['user'] as { profile: Record<string, unknown> }).profile;
    const groupDraw = (entry?.['group'] as { draw: Record<string, unknown> }).draw;
    const bodyNested = (entry?.['body'] as { nested: Record<string, unknown> }).nested;
    const incomingHeaders = (entry?.['incoming'] as { headers: Record<string, unknown> }).headers;

    expect(userProfile['email']).toBe(REDACTED_LOG_CENSOR);
    expect(groupDraw['assignments']).toBe(REDACTED_LOG_CENSOR);
    expect(bodyNested['password']).toBe(REDACTED_LOG_CENSOR);
    expect(bodyNested['santaUid']).toBe(REDACTED_LOG_CENSOR);
    expect(incomingHeaders['authorization']).toBe(REDACTED_LOG_CENSOR);
    expect(incomingHeaders['cookie']).toBe(REDACTED_LOG_CENSOR);
  });
});

describe('Fastify route log redaction', () => {
  it('redacts authorization and cookie headers across Fastify route logs', async () => {
    const capture = createMemoryLogCapture();
    const logger = createLogger('info', capture.stream);
    const server = buildServer({
      config: loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'info' }),
      logger,
    });
    server.addHook('onRequest', (request, _reply, done) => {
      request.log.info(
        {
          headers: request.headers,
          context: { headers: request.headers },
        },
        'Route header inspection',
      );
      done();
    });

    try {
      const response = await server.inject({
        method: 'GET',
        url: HEALTH_ENDPOINT_PATH,
        headers: {
          authorization: 'Bearer secret-token',
          cookie: 'session=secret-cookie',
        },
      });
      expect(response.statusCode).toBe(200);
    } finally {
      await server.close();
    }

    const rawOutput = capture.readRaw();
    expect(rawOutput).not.toContain('Bearer secret-token');
    expect(rawOutput).not.toContain('session=secret-cookie');

    const snapshot = capture
      .readEntries()
      .find((entry) => entry['msg'] === 'Route header inspection');
    expect(snapshot).toBeDefined();

    const headers = snapshot?.['headers'] as Record<string, unknown>;
    const contextHeaders = (snapshot?.['context'] as { headers: Record<string, unknown> }).headers;

    expect(headers['authorization']).toBe(REDACTED_LOG_CENSOR);
    expect(headers['cookie']).toBe(REDACTED_LOG_CENSOR);
    expect(contextHeaders['authorization']).toBe(REDACTED_LOG_CENSOR);
    expect(contextHeaders['cookie']).toBe(REDACTED_LOG_CENSOR);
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

    const [entry] = capture.readEntries();
    expect(entry).toMatchObject({
      kind: 'DRAW_READY',
      locale: 'ru',
      subjectKey: 'app.title',
      transport: 'console-stub',
    });
  });
});
