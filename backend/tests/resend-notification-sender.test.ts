import { describe, expect, it, vi } from 'vitest';
import {
  isSuppressedTestEmail,
  ResendNotificationSender,
  type ResendEmailClient,
  type ResendNotificationLogger,
  type ResendSendOptions,
  type ResendSendPayload,
  type ResendSendResult,
} from '../src/adapters/resend-notification-sender.js';
import {
  computeRetryDelayMs,
  DEFAULT_RESEND_BASE_RETRY_DELAY_MS,
  DEFAULT_RESEND_MAX_RETRIES,
  DEFAULT_RESEND_MAX_RETRY_DELAY_MS,
  DEFAULT_RESEND_MIN_INTERVAL_MS,
  isRateLimitError,
  isRetryableResendError,
  normalizeMaxRetries,
  normalizeNonNegativeMs,
  OutboundRatePacer,
  parseRetryAfterMs,
  RESEND_APPLICATION_ERROR_NAME,
  RESEND_DAILY_QUOTA_ERROR_NAME,
  RESEND_INTERNAL_SERVER_ERROR_NAME,
  RESEND_MONTHLY_QUOTA_ERROR_NAME,
} from '../src/adapters/resend-rate-pacer.js';
import { createLogger } from '../src/config/logger.js';
import type { OutboundEmailMessage } from '../src/ports/notification-sender.js';
import { createMemoryLogCapture } from './support/memory-log-capture.js';
import { createVirtualClock } from './support/virtual-clock.js';

const FROM_ADDRESS = 'Secret Santa <noreply@santa.kulikov.software>';
const SAMPLE_MESSAGE: OutboundEmailMessage = {
  category: 'GROUP_INVITE',
  to: 'alice@secret.test',
  locale: 'en',
  subject: 'You are invited to Secret Club',
  html: '<p>Join https://santa.kulikov.software/invite/rawTokenSecret</p>',
  text: 'Join https://santa.kulikov.software/invite/rawTokenSecret',
  idempotencyKey: 'invite:grp-1:2026-12-10T10:00:00.000Z:0123456789abcdef',
};

function createMessage(index: number): OutboundEmailMessage {
  return {
    ...SAMPLE_MESSAGE,
    to: `member-${index}@secret.test`,
    idempotencyKey: `draw:grp-1:member-${index}`,
  };
}

describe('ResendNotificationSender', () => {
  it('forwards payload and idempotencyKey and logs only safe metadata on success', async () => {
    const capture = createMemoryLogCapture();
    const send = vi.fn<
      (
        payload: ResendSendPayload,
        options?: ResendSendOptions,
      ) => Promise<{ data: { id: string }; error: null }>
    >(() => Promise.resolve({ data: { id: 're_msg_123' }, error: null }));
    const client: ResendEmailClient = { emails: { send } };
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client,
      logger: createLogger('info', capture.stream),
      minIntervalMs: 0,
    });

    await sender.sendEmail(SAMPLE_MESSAGE);

    expect(send).toHaveBeenCalledWith(
      {
        from: FROM_ADDRESS,
        to: [SAMPLE_MESSAGE.to],
        subject: SAMPLE_MESSAGE.subject,
        html: SAMPLE_MESSAGE.html,
        text: SAMPLE_MESSAGE.text,
      },
      { idempotencyKey: SAMPLE_MESSAGE.idempotencyKey },
    );
    const rawLogs = capture.readRaw();
    expect(rawLogs).not.toContain('alice@secret.test');
    expect(rawLogs).not.toContain('Secret Club');
    expect(rawLogs).not.toContain('rawTokenSecret');
    expect(capture.readEntries()[0]).toMatchObject({
      transport: 'resend',
      category: 'GROUP_INVITE',
      locale: 'en',
      idempotencyKey: SAMPLE_MESSAGE.idempotencyKey,
    });
  });
});

describe('ResendNotificationSender reserved test-domain suppression', () => {
  it('suppresses ssanta.test and santa.test accounts without calling Resend, pacing, or logging PII', async () => {
    const suppressedAddresses = [
      'test-santa-2b4372-01@ssanta.test',
      'bob@santa.test',
      '  Carol@SANTA.TEST.  ',
      'bot@sub.ssanta.test',
      'qa@staging.santa.test',
    ];
    for (const to of suppressedAddresses) {
      expect(isSuppressedTestEmail(to)).toBe(true);
    }
    for (const allowed of [
      'alice@secret.test',
      'alice@mysanta.test',
      'alice@notssanta.test',
      'alice@santa.kulikov.software',
      'alice@example.com',
      'missing-at-sign',
      'trailing-at@',
      '@santa.test',
      'alice@.santa.test',
    ]) {
      expect(isSuppressedTestEmail(allowed)).toBe(false);
    }

    const clock = createVirtualClock();
    const capture = createMemoryLogCapture();
    const send = vi.fn();
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client: { emails: { send } },
      logger: createLogger('info', capture.stream),
      sleep: clock.sleep,
      now: clock.now,
    });

    await Promise.all([
      sender.sendEmail({
        ...SAMPLE_MESSAGE,
        category: 'REDRAW_READY',
        to: 'test-santa-2b4372-01@ssanta.test',
      }),
      sender.sendEmail({
        ...SAMPLE_MESSAGE,
        category: 'DRAW_READY',
        to: 'qa.user@santa.test',
      }),
    ]);

    expect(send).not.toHaveBeenCalled();
    expect(clock.sleeps).toEqual([]);
    expect(clock.now()).toBe(0);
    const rawLogs = capture.readRaw();
    expect(rawLogs).not.toContain('test-santa-2b4372-01@ssanta.test');
    expect(rawLogs).not.toContain('qa.user@santa.test');
    expect(rawLogs).not.toContain('Secret Club');
    expect(rawLogs).not.toContain('rawTokenSecret');
    expect(capture.readEntries()).toHaveLength(2);
    expect(capture.readEntries()[0]).toMatchObject({
      transport: 'resend',
      category: 'REDRAW_READY',
      locale: 'en',
      idempotencyKey: SAMPLE_MESSAGE.idempotencyKey,
      suppressed: true,
      suppressedReason: 'test_email_domain',
    });
  });
});

describe('ResendNotificationSender rate pacing', () => {
  it('paces concurrent sendEmail calls by minIntervalMs', async () => {
    const clock = createVirtualClock();
    const sendTimestamps: number[] = [];
    const client: ResendEmailClient = {
      emails: {
        send: () => {
          sendTimestamps.push(clock.now());
          return Promise.resolve({ data: { id: 're_ok' }, error: null });
        },
      },
    };
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client,
      logger: createLogger('info', createMemoryLogCapture().stream),
      sleep: clock.sleep,
      now: clock.now,
    });

    await Promise.all([
      sender.sendEmail(createMessage(1)),
      sender.sendEmail(createMessage(2)),
      sender.sendEmail(createMessage(3)),
      sender.sendEmail(createMessage(4)),
    ]);

    expect(sendTimestamps).toEqual([0, 550, 1100, 1650]);
    expect(clock.sleeps).toEqual([550, 550, 550]);
  });

  it('advances shared cooldown via deferUntil so concurrent sibling workers pause on 429', async () => {
    const clock = createVirtualClock();
    const events: Array<{ to: string; atMs: number }> = [];
    let firstCall = true;
    const client: ResendEmailClient = {
      emails: {
        send: (payload) => {
          const recipient = payload.to[0] ?? '';
          events.push({ to: recipient, atMs: clock.now() });
          if (firstCall) {
            firstCall = false;
            return Promise.resolve({
              data: null,
              error: { name: 'rate_limit_exceeded', statusCode: 429, message: 'Too many requests' },
              headers: { 'Retry-After': '2' },
            });
          }
          return Promise.resolve({ data: { id: 're_ok' }, error: null });
        },
      },
    };
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client,
      logger: createLogger('info', createMemoryLogCapture().stream),
      sleep: clock.sleep,
      now: clock.now,
    });

    await Promise.all([sender.sendEmail(createMessage(1)), sender.sendEmail(createMessage(2))]);

    expect(events).toEqual([
      { to: 'member-1@secret.test', atMs: 0 },
      { to: 'member-2@secret.test', atMs: 2000 },
      { to: 'member-1@secret.test', atMs: 2550 },
    ]);
  });
});

describe('ResendNotificationSender 429 and Retry-After handling', () => {
  it('retries 429 honoring case-insensitive Retry-After delta seconds and reuses idempotencyKey', async () => {
    const clock = createVirtualClock();
    const capture = createMemoryLogCapture();
    const idempotencyKeys: Array<string | undefined> = [];
    let calls = 0;
    const client: ResendEmailClient = {
      emails: {
        send: (_payload, options) => {
          calls += 1;
          idempotencyKeys.push(options?.idempotencyKey);
          if (calls === 1) {
            return Promise.resolve({
              data: null,
              error: {
                name: 'rate_limit_exceeded',
                statusCode: 429,
                message: 'Rate limit exceeded for alice@secret.test',
              },
              headers: { 'rEtRy-AfTeR': '1.5' },
            });
          }
          return Promise.resolve({ data: { id: 're_retry_ok' }, error: null });
        },
      },
    };
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client,
      logger: createLogger('info', capture.stream),
      sleep: clock.sleep,
      now: clock.now,
    });

    await sender.sendEmail(SAMPLE_MESSAGE);

    expect(calls).toBe(2);
    expect(idempotencyKeys).toEqual([SAMPLE_MESSAGE.idempotencyKey, SAMPLE_MESSAGE.idempotencyKey]);
    expect(clock.sleeps).toEqual([1500]);
    const rawLogs = capture.readRaw();
    expect(rawLogs).not.toContain('alice@secret.test');
    expect(rawLogs).not.toContain('Rate limit exceeded');
    expect(rawLogs).not.toContain('Secret Club');
    expect(rawLogs).not.toContain('rawTokenSecret');
    expect(capture.readEntries()[0]).toMatchObject({
      transport: 'resend',
      category: 'GROUP_INVITE',
      locale: 'en',
      idempotencyKey: SAMPLE_MESSAGE.idempotencyKey,
      attempt: 1,
      delayMs: 1500,
      errorName: 'rate_limit_exceeded',
      statusCode: 429,
      retrying: true,
    });
  });
});

describe('ResendNotificationSender Retry-After HTTP-date and clamping', () => {
  it('retries 429 honoring HTTP-date Retry-After and clamping to [minIntervalMs, maxRetryDelayMs]', async () => {
    const baseTimeMs = Date.parse('2026-12-16T04:00:00.000Z');
    const clock = createVirtualClock(baseTimeMs);
    const responses: ResendSendResult[] = [
      {
        data: null,
        error: { name: 'rate_limit_exceeded', statusCode: 429 },
        headers: { 'Retry-After': 'Wed, 16 Dec 2026 04:00:03 GMT' },
      },
      {
        data: null,
        error: { name: 'rate_limit_exceeded', statusCode: 429 },
        headers: { 'Retry-After': '0' },
      },
      {
        data: null,
        error: { name: 'rate_limit_exceeded', statusCode: 429 },
        headers: { 'Retry-After': '120' },
      },
      { data: { id: 're_ok' }, error: null },
    ];
    let index = 0;
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client: {
        emails: {
          send: () => {
            const response = responses[index];
            index += 1;
            return Promise.resolve(response ?? { data: { id: 're_ok' }, error: null });
          },
        },
      },
      logger: createLogger('info', createMemoryLogCapture().stream),
      sleep: clock.sleep,
      now: clock.now,
    });

    await sender.sendEmail(SAMPLE_MESSAGE);

    expect(clock.sleeps).toEqual([
      3000,
      DEFAULT_RESEND_MIN_INTERVAL_MS,
      DEFAULT_RESEND_MAX_RETRY_DELAY_MS,
    ]);
  });
});

describe('ResendNotificationSender 429 exponential backoff exhaustion', () => {
  it('retries 429 without Retry-After using exponential backoff capped at maxRetryDelayMs', async () => {
    const clock = createVirtualClock();
    const capture = createMemoryLogCapture();
    let attempts = 0;
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client: {
        emails: {
          send: () => {
            attempts += 1;
            return Promise.resolve({
              data: null,
              error: {
                name: 'rate_limit_exceeded',
                statusCode: 429,
                message: 'Quota hit for alice@secret.test',
              },
              headers: null,
            });
          },
        },
      },
      logger: createLogger('info', capture.stream),
      sleep: clock.sleep,
      now: clock.now,
    });

    await expect(sender.sendEmail(SAMPLE_MESSAGE)).rejects.toThrow('Resend email delivery failed');

    expect(attempts).toBe(DEFAULT_RESEND_MAX_RETRIES + 1);
    expect(clock.sleeps).toEqual([1000, 2000, 4000, 8000]);
    const rawLogs = capture.readRaw();
    expect(rawLogs).not.toContain('alice@secret.test');
    expect(rawLogs).not.toContain('Quota hit');
    expect(capture.readEntries().at(-1)).toMatchObject({
      transport: 'resend',
      errorName: 'rate_limit_exceeded',
      statusCode: 429,
    });
  });
});

describe('ResendNotificationSender transient vs permanent failures', () => {
  it('retries transient 503 server error and thrown network error and succeeds', async () => {
    const clock = createVirtualClock();
    const capture = createMemoryLogCapture();
    let attempt = 0;
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client: {
        emails: {
          send: () => {
            attempt += 1;
            if (attempt === 1) {
              return Promise.resolve({
                data: null,
                error: { name: 'application_error', statusCode: 503, message: 'Service down' },
              });
            }
            if (attempt === 2) {
              return Promise.reject(
                new TypeError('ECONNRESET sending to alice@secret.test with re_live_key'),
              );
            }
            return Promise.resolve({ data: { id: 're_recovered' }, error: null });
          },
        },
      },
      logger: createLogger('info', capture.stream),
      sleep: clock.sleep,
      now: clock.now,
    });

    await sender.sendEmail(SAMPLE_MESSAGE);

    expect(attempt).toBe(3);
    expect(clock.sleeps).toEqual([1000, 2000]);
    const rawLogs = capture.readRaw();
    expect(rawLogs).not.toContain('alice@secret.test');
    expect(rawLogs).not.toContain('re_live_key');
    expect(rawLogs).not.toContain('ECONNRESET');
    expect(rawLogs).not.toContain('Service down');
  });

  it('retries Resend SDK v6 application_error (null statusCode) and internal_server_error and recovers', async () => {
    const clock = createVirtualClock();
    const capture = createMemoryLogCapture();
    let attempt = 0;
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client: {
        emails: {
          send: () => {
            attempt += 1;
            if (attempt === 1) {
              return Promise.resolve({
                data: null,
                error: {
                  name: RESEND_APPLICATION_ERROR_NAME,
                  statusCode: null,
                  message: 'Unable to fetch data for alice@secret.test',
                },
                headers: null,
              });
            }
            if (attempt === 2) {
              return Promise.resolve({
                data: null,
                error: {
                  name: RESEND_INTERNAL_SERVER_ERROR_NAME,
                  statusCode: null,
                  message: 'Upstream error',
                },
                headers: null,
              });
            }
            return Promise.resolve({ data: { id: 're_sdk_v6_ok' }, error: null });
          },
        },
      },
      logger: createLogger('info', capture.stream),
      sleep: clock.sleep,
      now: clock.now,
    });

    await sender.sendEmail(SAMPLE_MESSAGE);

    expect(attempt).toBe(3);
    expect(clock.sleeps).toEqual([1000, 2000]);
    const rawLogs = capture.readRaw();
    expect(rawLogs).not.toContain('alice@secret.test');
    expect(rawLogs).not.toContain('Unable to fetch data');
    expect(rawLogs).not.toContain('Upstream error');
  });
});

describe('ResendNotificationSender permanent 4xx and quota fail-fast', () => {
  it.each([
    [400, 'invalid_parameter'],
    [400, RESEND_APPLICATION_ERROR_NAME],
    [401, 'missing_api_key'],
    [403, 'validation_error'],
    [422, 'validation_error'],
  ])(
    'fails fast in 1 attempt with zero retries on permanent %i %s',
    async (statusCode, errorName) => {
      const clock = createVirtualClock();
      const capture = createMemoryLogCapture();
      const send = vi.fn(() =>
        Promise.resolve({
          data: null,
          error: {
            name: errorName,
            statusCode,
            message: 'Invalid recipient alice@secret.test',
          },
        }),
      );
      const sender = new ResendNotificationSender({
        fromAddress: FROM_ADDRESS,
        client: { emails: { send } },
        logger: createLogger('info', capture.stream),
        sleep: clock.sleep,
        now: clock.now,
      });

      await expect(sender.sendEmail(SAMPLE_MESSAGE)).rejects.toThrow(
        'Resend email delivery failed',
      );

      expect(send).toHaveBeenCalledTimes(1);
      expect(clock.sleeps).toEqual([]);
      const rawLogs = capture.readRaw();
      expect(rawLogs).not.toContain('alice@secret.test');
      expect(rawLogs).not.toContain('Invalid recipient');
      expect(rawLogs).not.toContain('rawTokenSecret');
      expect(capture.readEntries()[0]).toMatchObject({
        transport: 'resend',
        category: 'GROUP_INVITE',
        locale: 'en',
        idempotencyKey: SAMPLE_MESSAGE.idempotencyKey,
        errorName,
        statusCode,
      });
    },
  );

  it.each([RESEND_DAILY_QUOTA_ERROR_NAME, RESEND_MONTHLY_QUOTA_ERROR_NAME])(
    'fails fast on 429 %s with zero retries and without advancing deferUntil cooldown',
    async (quotaErrorName) => {
      const clock = createVirtualClock();
      const events: Array<{ to: string; atMs: number }> = [];
      let callCount = 0;
      const sender = new ResendNotificationSender({
        fromAddress: FROM_ADDRESS,
        client: {
          emails: {
            send: (payload) => {
              callCount += 1;
              events.push({ to: payload.to[0] ?? '', atMs: clock.now() });
              if (callCount === 1) {
                return Promise.resolve({
                  data: null,
                  error: { name: quotaErrorName, statusCode: 429, message: 'Quota reached' },
                  headers: { 'Retry-After': '60' },
                });
              }
              return Promise.resolve({ data: { id: 're_sibling_ok' }, error: null });
            },
          },
        },
        logger: createLogger('info', createMemoryLogCapture().stream),
        sleep: clock.sleep,
        now: clock.now,
      });

      const [first, second] = await Promise.allSettled([
        sender.sendEmail(createMessage(1)),
        sender.sendEmail(createMessage(2)),
      ]);

      expect(first.status).toBe('rejected');
      expect(second.status).toBe('fulfilled');
      expect(events).toEqual([
        { to: 'member-1@secret.test', atMs: 0 },
        { to: 'member-2@secret.test', atMs: DEFAULT_RESEND_MIN_INTERVAL_MS },
      ]);
      expect(clock.sleeps).toEqual([DEFAULT_RESEND_MIN_INTERVAL_MS]);
    },
  );
});

describe('ResendNotificationSender edge cases and resilience', () => {
  it('advances deferUntil for concurrent sibling workers even when maxRetries is 0 on 429', async () => {
    const clock = createVirtualClock();
    const events: Array<{ to: string; atMs: number }> = [];
    let firstCall = true;
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client: {
        emails: {
          send: (payload) => {
            events.push({ to: payload.to[0] ?? '', atMs: clock.now() });
            if (firstCall) {
              firstCall = false;
              return Promise.resolve({
                data: null,
                error: { name: 'rate_limit_exceeded', statusCode: 429, message: 'Too many' },
                headers: { 'Retry-After': '3' },
              });
            }
            return Promise.resolve({ data: { id: 're_sibling_ok' }, error: null });
          },
        },
      },
      logger: createLogger('info', createMemoryLogCapture().stream),
      maxRetries: 0,
      sleep: clock.sleep,
      now: clock.now,
    });

    const [first, second] = await Promise.allSettled([
      sender.sendEmail(createMessage(1)),
      sender.sendEmail(createMessage(2)),
    ]);

    expect(first.status).toBe('rejected');
    expect(second.status).toBe('fulfilled');
    expect(events).toEqual([
      { to: 'member-1@secret.test', atMs: 0 },
      { to: 'member-2@secret.test', atMs: 3000 },
    ]);
  });

  it('normalizes non-finite and negative config options without skipping sends or breaking pacing', async () => {
    const clock = createVirtualClock();
    const timestamps: number[] = [];
    const senderWithNonFinite = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client: {
        emails: {
          send: () => {
            timestamps.push(clock.now());
            return Promise.resolve({ data: { id: 're_ok' }, error: null });
          },
        },
      },
      logger: createLogger('info', createMemoryLogCapture().stream),
      minIntervalMs: Number.NaN,
      maxRetries: Number.POSITIVE_INFINITY,
      baseRetryDelayMs: Number.NaN,
      maxRetryDelayMs: Number.NEGATIVE_INFINITY,
      sleep: clock.sleep,
      now: clock.now,
    });

    await Promise.all([
      senderWithNonFinite.sendEmail(createMessage(1)),
      senderWithNonFinite.sendEmail(createMessage(2)),
    ]);
    expect(timestamps).toEqual([0, DEFAULT_RESEND_MIN_INTERVAL_MS]);

    const sendNegative = vi.fn(() => Promise.resolve({ data: { id: 're_neg' }, error: null }));
    const senderWithNegatives = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client: { emails: { send: sendNegative } },
      logger: createLogger('info', createMemoryLogCapture().stream),
      minIntervalMs: -100,
      maxRetries: -5,
      baseRetryDelayMs: -100,
      maxRetryDelayMs: -100,
      sleep: clock.sleep,
      now: clock.now,
    });

    await senderWithNegatives.sendEmail(SAMPLE_MESSAGE);
    expect(sendNegative).toHaveBeenCalledTimes(1);
  });
});

describe('ResendNotificationSender retry logger fallback', () => {
  it('falls back to logger.info for retry logs when logger.warn is undefined', async () => {
    const clock = createVirtualClock();
    const infoCalls: Array<{ bindings: Readonly<Record<string, unknown>>; message: string }> = [];
    const minimalLogger: ResendNotificationLogger = {
      info: (bindings, message) => {
        infoCalls.push({ bindings, message });
      },
      error: vi.fn(),
    };
    let attempts = 0;
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client: {
        emails: {
          send: () => {
            attempts += 1;
            if (attempts === 1) {
              return Promise.resolve({
                data: null,
                error: { name: 'rate_limit_exceeded', statusCode: 429 },
                headers: { 'Retry-After': '1' },
              });
            }
            return Promise.resolve({ data: { id: 're_ok' }, error: null });
          },
        },
      },
      logger: minimalLogger,
      sleep: clock.sleep,
      now: clock.now,
    });

    await sender.sendEmail(SAMPLE_MESSAGE);

    expect(infoCalls).toHaveLength(2);
    expect(infoCalls[0]?.bindings).toMatchObject({
      transport: 'resend',
      attempt: 1,
      delayMs: 1000,
      errorName: 'rate_limit_exceeded',
      statusCode: 429,
      retrying: true,
    });
  });
});

describe('ResendNotificationSender network exception retry exhaustion', () => {
  it('rejects with sanitized error and zero PII after exhausting retries on thrown network exceptions', async () => {
    const clock = createVirtualClock();
    const capture = createMemoryLogCapture();
    const send = vi.fn(() =>
      Promise.reject(new TypeError('ECONNRESET sending to alice@secret.test with re_live_key')),
    );
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client: { emails: { send } },
      logger: createLogger('info', capture.stream),
      sleep: clock.sleep,
      now: clock.now,
    });

    await expect(sender.sendEmail(SAMPLE_MESSAGE)).rejects.toThrow('Resend email delivery failed');

    expect(send).toHaveBeenCalledTimes(DEFAULT_RESEND_MAX_RETRIES + 1);
    expect(clock.sleeps).toEqual([1000, 2000, 4000, 8000]);
    const rawLogs = capture.readRaw();
    expect(rawLogs).not.toContain('alice@secret.test');
    expect(rawLogs).not.toContain('re_live_key');
    expect(rawLogs).not.toContain('ECONNRESET');
    expect(capture.readEntries().at(-1)).toMatchObject({
      transport: 'resend',
      category: 'GROUP_INVITE',
      locale: 'en',
      idempotencyKey: SAMPLE_MESSAGE.idempotencyKey,
      errorName: 'TypeError',
    });
  });
});

describe('resend-rate-pacer helpers', () => {
  it('parses valid Retry-After headers, clamps past HTTP-dates, and rejects non-RFC9110 values', () => {
    const nowMs = Date.parse('2026-12-16T04:00:00.000Z');
    const config = {
      minIntervalMs: DEFAULT_RESEND_MIN_INTERVAL_MS,
      baseRetryDelayMs: DEFAULT_RESEND_BASE_RETRY_DELAY_MS,
      maxRetryDelayMs: DEFAULT_RESEND_MAX_RETRY_DELAY_MS,
    };

    expect(parseRetryAfterMs(null, nowMs, 550, 10_000)).toBeNull();
    expect(parseRetryAfterMs({ 'Retry-After': 'not-a-date' }, nowMs, 550, 10_000)).toBeNull();
    expect(parseRetryAfterMs({ 'Retry-After': '-5' }, nowMs, 550, 10_000)).toBeNull();
    expect(parseRetryAfterMs({ 'Retry-After': '.5' }, nowMs, 550, 10_000)).toBeNull();
    expect(parseRetryAfterMs({ 'Retry-After': '1.' }, nowMs, 550, 10_000)).toBeNull();
    expect(parseRetryAfterMs({ 'Retry-After': 'foo 2099' }, nowMs, 550, 10_000)).toBeNull();
    expect(parseRetryAfterMs({ 'retry-after': '2.1' }, nowMs, 550, 10_000)).toBe(2100);
    expect(
      parseRetryAfterMs({ 'Retry-After': 'Wed, 16 Dec 2026 03:59:50 GMT' }, nowMs, 550, 10_000),
    ).toBe(550);
    expect(
      parseRetryAfterMs({ 'Retry-After': 'Wednesday, 16-Dec-26 04:00:03 GMT' }, nowMs, 550, 10_000),
    ).toBe(3000);
    expect(
      parseRetryAfterMs({ 'Retry-After': 'Wed Dec 16 04:00:03 2026' }, nowMs, 550, 10_000),
    ).toBe(3000);
    expect(parseRetryAfterMs({ 'Retry-After': '1' }, nowMs, 1000, 400)).toBe(400);
    expect(computeRetryDelayMs(4, null, nowMs, config)).toBe(DEFAULT_RESEND_MAX_RETRY_DELAY_MS);
  });

  it('classifies rate-limit, quota-exhausted, SDK v6 network, and normalization helpers cleanly', () => {
    expect(isRateLimitError(429, undefined)).toBe(true);
    expect(isRateLimitError(null, 'rate_limit_exceeded')).toBe(true);
    expect(isRateLimitError(429, RESEND_DAILY_QUOTA_ERROR_NAME)).toBe(false);
    expect(isRateLimitError(429, RESEND_MONTHLY_QUOTA_ERROR_NAME)).toBe(false);
    expect(isRetryableResendError(429, RESEND_DAILY_QUOTA_ERROR_NAME)).toBe(false);
    expect(isRetryableResendError(429, RESEND_MONTHLY_QUOTA_ERROR_NAME)).toBe(false);
    expect(isRetryableResendError(null, RESEND_APPLICATION_ERROR_NAME)).toBe(true);
    expect(isRetryableResendError(undefined, RESEND_APPLICATION_ERROR_NAME)).toBe(true);
    expect(isRetryableResendError(400, RESEND_APPLICATION_ERROR_NAME)).toBe(false);
    expect(isRetryableResendError(null, RESEND_INTERNAL_SERVER_ERROR_NAME)).toBe(true);
    expect(isRetryableResendError(500, RESEND_INTERNAL_SERVER_ERROR_NAME)).toBe(true);
    expect(isRetryableResendError(422, 'validation_error')).toBe(false);

    expect(normalizeNonNegativeMs(undefined, 550)).toBe(550);
    expect(normalizeNonNegativeMs(Number.NaN, 550)).toBe(550);
    expect(normalizeNonNegativeMs(Number.POSITIVE_INFINITY, 550)).toBe(550);
    expect(normalizeNonNegativeMs(-100, 550)).toBe(0);
    expect(normalizeMaxRetries(undefined, 4)).toBe(4);
    expect(normalizeMaxRetries(Number.NaN, 4)).toBe(4);
    expect(normalizeMaxRetries(Number.POSITIVE_INFINITY, 4)).toBe(4);
    expect(normalizeMaxRetries(-2, 4)).toBe(0);
    expect(normalizeMaxRetries(2.9, 4)).toBe(2);
  });

  it('releases subsequent queued OutboundRatePacer callers cleanly when sleep rejects', async () => {
    let nowMs = 0;
    let sleepCalls = 0;
    const pacer = new OutboundRatePacer({
      minIntervalMs: 550,
      now: () => nowMs,
      sleep: (delayMs) => {
        sleepCalls += 1;
        if (sleepCalls === 1) {
          return Promise.reject(new Error('sleep aborted'));
        }
        nowMs += delayMs;
        return Promise.resolve();
      },
    });

    await pacer.acquireSlot();
    const [second, third] = await Promise.allSettled([pacer.acquireSlot(), pacer.acquireSlot()]);

    expect(second.status).toBe('rejected');
    expect(third.status).toBe('fulfilled');
    expect(sleepCalls).toBe(2);
    expect(nowMs).toBe(550);
  });
});
