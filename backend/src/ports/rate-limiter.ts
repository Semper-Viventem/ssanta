export type RateLimitDecision =
  { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number };

export interface RateLimiter {
  consume(key: string, maxRequests: number, windowMs: number): RateLimitDecision;
}
