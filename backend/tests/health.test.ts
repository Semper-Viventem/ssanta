import {
  ApiErrorEnvelopeSchema,
  BACKEND_SERVICE_NAME,
  HEALTH_ENDPOINT_PATH,
  HealthResponseSchema,
} from '@ssanta/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { rateLimitedError } from '../src/application/app-error.js';
import { loadServerConfig } from '../src/config/env.js';
import { buildServer } from '../src/http/build-server.js';
import type { Clock } from '../src/ports/clock.js';

const FIXED_ISO_TIMESTAMP = '2026-12-10T20:54:36.000Z';
const TEST_CONFIG = loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const FIXED_CLOCK: Clock = { now: () => new Date(FIXED_ISO_TIMESTAMP) };

let activeServer: ReturnType<typeof buildServer> | null = null;

function createTestServer(): ReturnType<typeof buildServer> {
  activeServer = buildServer({ config: TEST_CONFIG, clock: FIXED_CLOCK });
  return activeServer;
}

function expectSecurityHeaders(headers: Readonly<Record<string, unknown>>): void {
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('no-referrer');
}

afterEach(async () => {
  if (activeServer) {
    await activeServer.close();
    activeServer = null;
  }
});

describe('GET /api/v1/health', () => {
  it('returns 200 with strict HealthResponse payload and security headers', async () => {
    const response = await createTestServer().inject({ method: 'GET', url: HEALTH_ENDPOINT_PATH });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expectSecurityHeaders(response.headers);

    const body: unknown = response.json();
    expect(HealthResponseSchema.parse(body)).toEqual({
      status: 'ok',
      service: BACKEND_SERVICE_NAME,
      timestamp: FIXED_ISO_TIMESTAMP,
    });
    expect(body).not.toHaveProperty('version');
  });
});

describe('API error handling and security headers', () => {
  it('returns sanitized 404 ApiErrorEnvelope with Cache-Control: no-store for unknown routes', async () => {
    const response = await createTestServer().inject({ method: 'GET', url: '/api/v1/unknown' });

    expect(response.statusCode).toBe(404);
    expect(response.headers['cache-control']).toBe('no-store');
    expectSecurityHeaders(response.headers);
    expect(ApiErrorEnvelopeSchema.parse(response.json())).toEqual({
      error: { code: 'NOT_FOUND', messageKey: 'errors.notFound' },
    });
  });

  it('returns sanitized 500 ApiErrorEnvelope without stack trace leaks', async () => {
    const server = createTestServer();
    server.get('/api/v1/test-boom', () => {
      throw new Error('sensitive-internal-database-failure');
    });

    const response = await server.inject({ method: 'GET', url: '/api/v1/test-boom' });

    expect(response.statusCode).toBe(500);
    expect(response.headers['cache-control']).toBe('no-store');
    expectSecurityHeaders(response.headers);
    expect(response.body).not.toContain('sensitive-internal-database-failure');
    expect(ApiErrorEnvelopeSchema.parse(response.json())).toEqual({
      error: { code: 'INTERNAL_ERROR', messageKey: 'errors.internalError' },
    });
  });

  it('returns sanitized 400 ApiErrorEnvelope on ZodError validation failure', async () => {
    const server = createTestServer();
    server.get('/api/v1/test-validation', () => {
      z.object({ count: z.number() }).parse({ count: 'invalid' });
    });

    const response = await server.inject({ method: 'GET', url: '/api/v1/test-validation' });

    expect(response.statusCode).toBe(400);
    expectSecurityHeaders(response.headers);
    expect(ApiErrorEnvelopeSchema.parse(response.json())).toEqual({
      error: {
        code: 'VALIDATION_ERROR',
        messageKey: 'errors.validationFailed',
        details: { fields: [{ path: 'count', messageKey: 'errors.validationFailed' }] },
      },
    });
  });

  it('returns sanitized 400 ApiErrorEnvelope for malformed JSON request bodies', async () => {
    const server = createTestServer();
    server.post('/api/v1/test-json', () => ({ ok: true }));

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/test-json',
      headers: { 'content-type': 'application/json' },
      payload: '{bad json',
    });

    expect(response.statusCode).toBe(400);
    expectSecurityHeaders(response.headers);
    expect(response.body).not.toContain('FST_ERR_CTP_INVALID_JSON_BODY');
    expect(response.body).not.toContain('Expected property name');
    expect(response.body).not.toContain('SyntaxError');
    expect(ApiErrorEnvelopeSchema.parse(response.json())).toEqual({
      error: { code: 'VALIDATION_ERROR', messageKey: 'errors.validationFailed' },
    });
  });

  it('returns 429 RATE_LIMITED with clamped Retry-After header for rateLimitedError', async () => {
    const server = createTestServer();
    server.get('/api/v1/test-rate-limit', () => {
      throw rateLimitedError(0.2);
    });

    const response = await server.inject({ method: 'GET', url: '/api/v1/test-rate-limit' });

    expect(response.statusCode).toBe(429);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['retry-after']).toBe('1');
    expectSecurityHeaders(response.headers);
    expect(ApiErrorEnvelopeSchema.parse(response.json())).toEqual({
      error: {
        code: 'RATE_LIMITED',
        messageKey: 'errors.rateLimited',
        details: { retryAfterSeconds: 1 },
      },
    });
  });
});

describe('API 413 and 415 Fastify error mapping', () => {
  it('maps Fastify 413 body-too-large and 415 invalid-media-type errors with no-store', async () => {
    const server = createTestServer();
    server.post('/api/v1/test-small', { bodyLimit: 16 }, () => ({ ok: true }));

    const tooLarge = await server.inject({
      method: 'POST',
      url: '/api/v1/test-small',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ data: 'x'.repeat(64) }),
    });
    expect(tooLarge.statusCode).toBe(413);
    expect(tooLarge.headers['cache-control']).toBe('no-store');
    expect(ApiErrorEnvelopeSchema.parse(tooLarge.json())).toEqual({
      error: { code: 'PAYLOAD_TOO_LARGE', messageKey: 'errors.payloadTooLarge' },
    });

    const badType = await server.inject({
      method: 'POST',
      url: '/api/v1/test-small',
      headers: { 'content-type': 'image/svg+xml' },
      payload: '<svg/>',
    });
    expect(badType.statusCode).toBe(415);
    expect(badType.headers['cache-control']).toBe('no-store');
    expect(ApiErrorEnvelopeSchema.parse(badType.json())).toEqual({
      error: { code: 'UNSUPPORTED_MEDIA_TYPE', messageKey: 'errors.unsupportedMediaType' },
    });
  });
});
