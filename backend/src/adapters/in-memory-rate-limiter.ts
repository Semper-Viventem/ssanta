import type { Clock } from '../ports/clock.js';
import type { RateLimitDecision, RateLimiter } from '../ports/rate-limiter.js';

export const DEFAULT_MAX_RATE_LIMIT_BUCKETS = 10_000;
const MS_PER_SECOND = 1_000;
const MIN_POSITIVE = 1;

interface RateLimitBucket {
  readonly timestamps: number[];
  readonly windowMs: number;
}

export class InMemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, RateLimitBucket>();

  public constructor(
    private readonly clock: Clock,
    private readonly maxBuckets: number = DEFAULT_MAX_RATE_LIMIT_BUCKETS,
  ) {
    if (!Number.isInteger(maxBuckets) || maxBuckets < MIN_POSITIVE) {
      throw new Error('maxBuckets must be a positive integer');
    }
  }

  public get bucketCount(): number {
    return this.buckets.size;
  }

  public consume(key: string, maxRequests: number, windowMs: number): RateLimitDecision {
    if (
      !Number.isInteger(maxRequests) ||
      maxRequests < MIN_POSITIVE ||
      !Number.isFinite(windowMs) ||
      windowMs <= 0
    ) {
      throw new Error(
        'maxRequests must be a positive integer and windowMs must be a positive finite number',
      );
    }
    const nowMs = this.clock.now().getTime();
    const existing = this.buckets.get(key);
    const active = existing ? existing.timestamps.filter((ts) => ts > nowMs - windowMs) : [];

    if (active.length >= maxRequests) {
      this.buckets.set(key, { timestamps: active, windowMs });
      const remainingMs = (active[0] ?? nowMs) + windowMs - nowMs;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(MIN_POSITIVE, Math.ceil(remainingMs / MS_PER_SECOND)),
      };
    }

    if (!this.buckets.has(key) && this.buckets.size >= this.maxBuckets) {
      this.evictStaleBuckets(nowMs);
    }
    active.push(nowMs);
    this.buckets.set(key, { timestamps: active, windowMs });
    return { allowed: true };
  }

  private evictStaleBuckets(nowMs: number): void {
    for (const [bucketKey, entry] of this.buckets.entries()) {
      const latestMs = entry.timestamps[entry.timestamps.length - 1];
      if (latestMs === undefined || latestMs <= nowMs - entry.windowMs) {
        this.buckets.delete(bucketKey);
      }
    }
    if (this.buckets.size >= this.maxBuckets) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey !== undefined) this.buckets.delete(oldestKey);
    }
  }
}
