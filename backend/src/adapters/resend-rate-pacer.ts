export const DEFAULT_RESEND_MIN_INTERVAL_MS = 550;
export const DEFAULT_RESEND_MAX_RETRIES = 4;
export const DEFAULT_RESEND_BASE_RETRY_DELAY_MS = 1000;
export const DEFAULT_RESEND_MAX_RETRY_DELAY_MS = 10_000;
export const HTTP_STATUS_TOO_MANY_REQUESTS = 429;
export const HTTP_STATUS_SERVER_ERROR_MIN = 500;
export const HTTP_STATUS_SERVER_ERROR_MAX = 599;
export const RESEND_RATE_LIMIT_ERROR_NAME = 'rate_limit_exceeded';
export const RESEND_APPLICATION_ERROR_NAME = 'application_error';
export const RESEND_INTERNAL_SERVER_ERROR_NAME = 'internal_server_error';
export const RESEND_DAILY_QUOTA_ERROR_NAME = 'daily_quota_exceeded';
export const RESEND_MONTHLY_QUOTA_ERROR_NAME = 'monthly_quota_exceeded';
export const RESEND_QUOTA_EXHAUSTED_ERROR_NAMES: ReadonlySet<string> = new Set([
  RESEND_DAILY_QUOTA_ERROR_NAME,
  RESEND_MONTHLY_QUOTA_ERROR_NAME,
]);

const RETRY_AFTER_HEADER = 'retry-after';
const DELTA_SECONDS_PATTERN = /^\d+(\.\d+)?$/;
const IMF_FIXDATE_PATTERN =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
const RFC850_DATE_PATTERN =
  /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \d{2}-(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2} \d{2}:\d{2}:\d{2} GMT$/;
const ASCTIME_DATE_PATTERN =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (?: \d|\d{2}) \d{2}:\d{2}:\d{2} \d{4}$/;
const GMT_SUFFIX = ' GMT';
const MS_PER_SECOND = 1000;
const EXPONENTIAL_BACKOFF_BASE = 2;
const INITIAL_NEXT_ALLOWED_AT_MS = 0;
const MIN_DELAY_MS = 0;
const MIN_RETRIES = 0;

export type SleepFn = (delayMs: number) => Promise<void>;
export type NowFn = () => number;
export type ResendResponseHeaders = Readonly<Record<string, string>>;

export interface RetryDelayConfig {
  readonly minIntervalMs: number;
  readonly baseRetryDelayMs: number;
  readonly maxRetryDelayMs: number;
}

export interface OutboundRatePacerOptions {
  readonly minIntervalMs?: number;
  readonly sleep?: SleepFn;
  readonly now?: NowFn;
}

export function normalizeNonNegativeMs(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(MIN_DELAY_MS, value);
}

export function normalizeMaxRetries(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(MIN_RETRIES, Math.floor(value));
}

export function defaultSleep(delayMs: number): Promise<void> {
  if (delayMs <= MIN_DELAY_MS) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

export class OutboundRatePacer {
  private readonly minIntervalMs: number;
  private readonly sleep: SleepFn;
  private readonly now: NowFn;
  private tail: Promise<void> = Promise.resolve();
  private nextAllowedAtMs = INITIAL_NEXT_ALLOWED_AT_MS;

  public constructor(options: OutboundRatePacerOptions) {
    this.minIntervalMs = normalizeNonNegativeMs(
      options.minIntervalMs,
      DEFAULT_RESEND_MIN_INTERVAL_MS,
    );
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
  }

  public async acquireSlot(): Promise<void> {
    const previous = this.tail;
    let release: () => void = () => {};
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });

    await previous;
    try {
      let waitMs = this.nextAllowedAtMs - this.now();
      while (waitMs > MIN_DELAY_MS) {
        await this.sleep(waitMs);
        waitMs = this.nextAllowedAtMs - this.now();
      }
      this.nextAllowedAtMs = Math.max(this.nextAllowedAtMs, this.now()) + this.minIntervalMs;
    } finally {
      release();
    }
  }

  public deferUntil(untilMs: number): void {
    if (!Number.isFinite(untilMs)) {
      return;
    }
    this.nextAllowedAtMs = Math.max(this.nextAllowedAtMs, untilMs);
  }
}

function clampDelayMs(valueMs: number, minMs: number, maxMs: number): number {
  const effectiveMin = Math.min(minMs, maxMs);
  return Math.min(maxMs, Math.max(effectiveMin, valueMs));
}

function parseHttpDateMs(value: string): number | null {
  let candidate: string;
  if (IMF_FIXDATE_PATTERN.test(value) || RFC850_DATE_PATTERN.test(value)) {
    candidate = value;
  } else if (ASCTIME_DATE_PATTERN.test(value)) {
    candidate = `${value}${GMT_SUFFIX}`;
  } else {
    return null;
  }
  const parsedTimestampMs = Date.parse(candidate);
  return Number.isFinite(parsedTimestampMs) ? parsedTimestampMs : null;
}

function findRetryAfterHeader(
  headers: ResendResponseHeaders | null | undefined,
): string | undefined {
  if (headers === null || headers === undefined) {
    return undefined;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === RETRY_AFTER_HEADER) {
      return value;
    }
  }
  return undefined;
}

export function parseRetryAfterMs(
  headers: ResendResponseHeaders | null | undefined,
  nowMs: number,
  minMs: number,
  maxMs: number,
): number | null {
  const rawValue = findRetryAfterHeader(headers);
  if (rawValue === undefined) {
    return null;
  }
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (DELTA_SECONDS_PATTERN.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds)) {
      return null;
    }
    return clampDelayMs(Math.ceil(seconds * MS_PER_SECOND), minMs, maxMs);
  }
  const parsedTimestampMs = parseHttpDateMs(trimmed);
  if (parsedTimestampMs === null) {
    return null;
  }
  const deltaMs = Math.max(MIN_DELAY_MS, parsedTimestampMs - nowMs);
  return clampDelayMs(deltaMs, minMs, maxMs);
}

export function computeRetryDelayMs(
  attempt: number,
  headers: ResendResponseHeaders | null | undefined,
  nowMs: number,
  config: RetryDelayConfig,
): number {
  const retryAfterMs = parseRetryAfterMs(
    headers,
    nowMs,
    config.minIntervalMs,
    config.maxRetryDelayMs,
  );
  if (retryAfterMs !== null) {
    return retryAfterMs;
  }
  const exponentialDelayMs = config.baseRetryDelayMs * EXPONENTIAL_BACKOFF_BASE ** attempt;
  return Math.min(exponentialDelayMs, config.maxRetryDelayMs);
}

function isQuotaExhaustedError(errorName: string | undefined): boolean {
  return errorName !== undefined && RESEND_QUOTA_EXHAUSTED_ERROR_NAMES.has(errorName);
}

export function isRateLimitError(
  statusCode: number | null | undefined,
  errorName: string | undefined,
): boolean {
  if (isQuotaExhaustedError(errorName)) {
    return false;
  }
  return statusCode === HTTP_STATUS_TOO_MANY_REQUESTS || errorName === RESEND_RATE_LIMIT_ERROR_NAME;
}

export function isRetryableResendError(
  statusCode: number | null | undefined,
  errorName: string | undefined,
): boolean {
  if (isQuotaExhaustedError(errorName)) {
    return false;
  }
  if (isRateLimitError(statusCode, errorName)) {
    return true;
  }
  if (
    errorName === RESEND_APPLICATION_ERROR_NAME &&
    (statusCode === null || statusCode === undefined)
  ) {
    return true;
  }
  if (errorName === RESEND_INTERNAL_SERVER_ERROR_NAME) {
    return true;
  }
  return (
    typeof statusCode === 'number' &&
    statusCode >= HTTP_STATUS_SERVER_ERROR_MIN &&
    statusCode <= HTTP_STATUS_SERVER_ERROR_MAX
  );
}
