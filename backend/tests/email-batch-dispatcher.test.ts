import { describe, expect, it } from 'vitest';
import {
  ResendNotificationSender,
  type ResendEmailClient,
  type ResendSendResult,
} from '../src/adapters/resend-notification-sender.js';
import { dispatchBoundedEmailBatch } from '../src/application/email-batch-dispatcher.js';
import { createLogger } from '../src/config/logger.js';
import type { OutboundEmailMessage } from '../src/ports/notification-sender.js';
import { createMemoryLogCapture } from './support/memory-log-capture.js';
import { createVirtualClock, type VirtualClock } from './support/virtual-clock.js';

const FROM_ADDRESS = 'Secret Santa <noreply@santa.kulikov.software>';
const RESEND_WINDOW_MS = 1000;
const RESEND_MAX_REQUESTS_PER_SECOND = 2;
const TWELVE_MEMBER_COUNT = 12;
const BOUNDED_CONCURRENCY_LIMIT = 3;

function buildDrawMessages(count: number): OutboundEmailMessage[] {
  return Array.from({ length: count }, (_, index) => ({
    category: 'DRAW_READY',
    to: `member-${index + 1}@example.com`,
    locale: 'en',
    subject: 'Secret Santa draw is ready',
    html: '<p>Your assignment is ready</p>',
    text: 'Your assignment is ready',
    idempotencyKey: `draw:grp-12:v1:member-${index + 1}`,
  }));
}

interface SimulatedResendTracker {
  readonly client: ResendEmailClient;
  readonly deliveredKeys: string[];
  readonly getRateLimitCount: () => number;
  readonly getMaxRequestsInAnySecond: () => number;
}

function createStrictTwoPerSecondResendClient(
  clock: VirtualClock,
  preloadedRequestTimestamps: readonly number[] = [],
): SimulatedResendTracker {
  const acceptedTimestamps: number[] = [...preloadedRequestTimestamps];
  const deliveredKeys: string[] = [];
  let rateLimitCount = 0;

  const client: ResendEmailClient = {
    emails: {
      send: (_payload, options): Promise<ResendSendResult> => {
        const nowMs = clock.now();
        const recent = acceptedTimestamps.filter((ts) => nowMs - ts < RESEND_WINDOW_MS);
        if (recent.length >= RESEND_MAX_REQUESTS_PER_SECOND) {
          rateLimitCount += 1;
          const oldestInWindow = recent[0] ?? nowMs;
          const retryAfterSeconds = Math.ceil((oldestInWindow + RESEND_WINDOW_MS - nowMs) / 1000);
          return Promise.resolve({
            data: null,
            error: { name: 'rate_limit_exceeded', statusCode: 429, message: 'Too many requests' },
            headers: { 'Retry-After': String(Math.max(1, retryAfterSeconds)) },
          });
        }
        acceptedTimestamps.push(nowMs);
        deliveredKeys.push(options?.idempotencyKey ?? '');
        return Promise.resolve({ data: { id: `re_${deliveredKeys.length}` }, error: null });
      },
    },
  };

  const getMaxRequestsInAnySecond = (): number => {
    let maxInWindow = 0;
    for (const startTs of acceptedTimestamps) {
      const count = acceptedTimestamps.filter(
        (ts) => ts >= startTs && ts < startTs + RESEND_WINDOW_MS,
      ).length;
      maxInWindow = Math.max(maxInWindow, count);
    }
    return maxInWindow;
  };

  return {
    client,
    deliveredKeys,
    getRateLimitCount: () => rateLimitCount,
    getMaxRequestsInAnySecond,
  };
}

describe('dispatchBoundedEmailBatch core behavior', () => {
  it('returns zero counts immediately for an empty batch', async () => {
    let invoked = 0;
    const summary = await dispatchBoundedEmailBatch([], () => {
      invoked += 1;
      return Promise.resolve();
    });

    expect(summary).toEqual({ attemptedCount: 0, deliveredCount: 0, failedCount: 0 });
    expect(invoked).toBe(0);
  });

  it('caps in-flight workers at the configured concurrency limit', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const items = Array.from({ length: 10 }, (_, idx) => idx);

    const summary = await dispatchBoundedEmailBatch(
      items,
      async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setImmediate(resolve));
        inFlight -= 1;
      },
      BOUNDED_CONCURRENCY_LIMIT,
    );

    expect(maxInFlight).toBe(BOUNDED_CONCURRENCY_LIMIT);
    expect(summary).toEqual({ attemptedCount: 10, deliveredCount: 10, failedCount: 0 });
  });

  it('records accurate attempted, delivered, and failed counts on partial failures', async () => {
    const items = [1, 2, 3, 4, 5, 6];
    const summary = await dispatchBoundedEmailBatch(
      items,
      (item) => {
        if (item % 2 === 0) {
          return Promise.reject(new Error('delivery failed'));
        }
        return Promise.resolve();
      },
      BOUNDED_CONCURRENCY_LIMIT,
    );

    expect(summary).toEqual({ attemptedCount: 6, deliveredCount: 3, failedCount: 3 });
  });
});

describe('dispatchBoundedEmailBatch with ResendNotificationSender rate limit integration', () => {
  it('delivers all 12 draw emails through a strict 2 req/s Resend API without hitting 429', async () => {
    const clock = createVirtualClock();
    const simulated = createStrictTwoPerSecondResendClient(clock);
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client: simulated.client,
      logger: createLogger('info', createMemoryLogCapture().stream),
      sleep: clock.sleep,
      now: clock.now,
    });
    const messages = buildDrawMessages(TWELVE_MEMBER_COUNT);

    const summary = await dispatchBoundedEmailBatch(messages, (message) =>
      sender.sendEmail(message),
    );

    expect(summary).toEqual({
      attemptedCount: TWELVE_MEMBER_COUNT,
      deliveredCount: TWELVE_MEMBER_COUNT,
      failedCount: 0,
    });
    expect(simulated.getRateLimitCount()).toBe(0);
    expect(simulated.getMaxRequestsInAnySecond()).toBeLessThanOrEqual(
      RESEND_MAX_REQUESTS_PER_SECOND,
    );
    expect(new Set(simulated.deliveredKeys)).toEqual(
      new Set(messages.map((message) => message.idempotencyKey)),
    );
  });

  it('recovers via Retry-After and shared cooldown when initial Resend quota is already saturated', async () => {
    const clock = createVirtualClock(1000);
    const simulated = createStrictTwoPerSecondResendClient(clock, [900, 950]);
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client: simulated.client,
      logger: createLogger('info', createMemoryLogCapture().stream),
      sleep: clock.sleep,
      now: clock.now,
    });
    const messages = buildDrawMessages(TWELVE_MEMBER_COUNT);

    const summary = await dispatchBoundedEmailBatch(messages, (message) =>
      sender.sendEmail(message),
    );

    expect(summary).toEqual({
      attemptedCount: TWELVE_MEMBER_COUNT,
      deliveredCount: TWELVE_MEMBER_COUNT,
      failedCount: 0,
    });
    expect(simulated.getRateLimitCount()).toBeGreaterThanOrEqual(1);
    expect(new Set(simulated.deliveredKeys)).toEqual(
      new Set(messages.map((message) => message.idempotencyKey)),
    );
  });
});
