import { describe, expect, it } from 'vitest';
import { InMemoryRateLimiter } from '../src/adapters/in-memory-rate-limiter.js';
import type { Clock } from '../src/ports/clock.js';

function createMockClock(initialMs: number): Clock & { advance(ms: number): void } {
  let nowMs = initialMs;
  return {
    now: () => new Date(nowMs),
    advance(ms: number) {
      nowMs += ms;
    },
  };
}

describe('InMemoryRateLimiter', () => {
  it('allows up to maxRequests, denies limit + 1 with clamped retryAfterSeconds, and resets after window', () => {
    const clock = createMockClock(1_000_000);
    const limiter = new InMemoryRateLimiter(clock);

    expect(limiter.consume('preview:u1', 2, 60_000)).toEqual({ allowed: true });
    clock.advance(10_000);
    expect(limiter.consume('preview:u1', 2, 60_000)).toEqual({ allowed: true });

    clock.advance(5_000);
    expect(limiter.consume('preview:u1', 2, 60_000)).toEqual({
      allowed: false,
      retryAfterSeconds: 45,
    });

    clock.advance(44_700);
    expect(limiter.consume('preview:u1', 2, 60_000)).toEqual({
      allowed: false,
      retryAfterSeconds: 1,
    });

    clock.advance(300);
    expect(limiter.consume('preview:u1', 2, 60_000)).toEqual({ allowed: true });
  });

  it('isolates keys, prunes expired entries, bounds maxBuckets, and rejects invalid arguments', () => {
    const clock = createMockClock(2_000_000);
    expect(() => new InMemoryRateLimiter(clock, 0)).toThrow();

    const limiter = new InMemoryRateLimiter(clock, 2);
    expect(() => limiter.consume('k', 0, 1000)).toThrow();
    expect(() => limiter.consume('k', Number.NaN, 1000)).toThrow();
    expect(() => limiter.consume('k', Infinity, 1000)).toThrow();
    expect(() => limiter.consume('k', 1, 0)).toThrow();
    expect(() => limiter.consume('k', 1, Number.NaN)).toThrow();
    expect(() => limiter.consume('k', 1, Infinity)).toThrow();
    expect(() => limiter.consume('k', 1, -Infinity)).toThrow();

    expect(limiter.consume('u1', 1, 10_000)).toEqual({ allowed: true });
    expect(limiter.consume('u1', 1, 10_000).allowed).toBe(false);
    expect(limiter.consume('u2', 1, 10_000)).toEqual({ allowed: true });
    expect(limiter.bucketCount).toBe(2);

    clock.advance(10_001);
    limiter.consume('u3', 1, 10_000);
    expect(limiter.bucketCount).toBe(1);

    limiter.consume('u4', 1, 10_000);
    limiter.consume('u5', 1, 10_000);
    expect(limiter.bucketCount).toBe(2);
  });
});
