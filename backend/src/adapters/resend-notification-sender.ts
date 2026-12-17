import { Resend } from 'resend';
import type { NotificationSender, OutboundEmailMessage } from '../ports/notification-sender.js';
import {
  DEFAULT_RESEND_BASE_RETRY_DELAY_MS,
  DEFAULT_RESEND_MAX_RETRIES,
  DEFAULT_RESEND_MAX_RETRY_DELAY_MS,
  DEFAULT_RESEND_MIN_INTERVAL_MS,
  OutboundRatePacer,
  computeRetryDelayMs,
  defaultSleep,
  isRateLimitError,
  isRetryableResendError,
  normalizeMaxRetries,
  normalizeNonNegativeMs,
  type NowFn,
  type ResendResponseHeaders,
  type RetryDelayConfig,
  type SleepFn,
} from './resend-rate-pacer.js';

const RESEND_TRANSPORT = 'resend';
const SANITIZED_DELIVERY_ERROR = 'Resend email delivery failed';
const SUPPRESSED_TEST_REASON = 'test_email_domain';
const SUPPRESSED_DELIVERY_MESSAGE = 'Suppressed outbound Resend email for reserved test domain';
const DISPATCHED_DELIVERY_MESSAGE = 'Notification dispatched via Resend';
const RETRYING_DELIVERY_MESSAGE = 'Retrying Resend email delivery after transient failure';
const TRAILING_DOTS = /\.+$/;
const ATTEMPT_NUMBER_OFFSET = 1;
export const SUPPRESSED_TEST_EMAIL_DOMAINS = ['ssanta.test', 'santa.test'] as const;

export function isSuppressedTestEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  const atIndex = normalized.lastIndexOf('@');
  if (atIndex <= 0 || atIndex === normalized.length - 1) {
    return false;
  }
  const domain = normalized.slice(atIndex + 1).replace(TRAILING_DOTS, '');
  if (domain.length === 0 || domain.startsWith('.')) {
    return false;
  }
  return SUPPRESSED_TEST_EMAIL_DOMAINS.some(
    (blocked) => domain === blocked || domain.endsWith(`.${blocked}`),
  );
}

export interface ResendSendPayload {
  readonly from: string;
  readonly to: string[];
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

export interface ResendSendOptions {
  readonly idempotencyKey?: string;
}

export interface ResendSendError {
  readonly name?: string;
  readonly statusCode?: number | null;
  readonly message?: string;
}

export interface ResendSendResult {
  readonly data: { readonly id: string } | null;
  readonly error: ResendSendError | null;
  readonly headers?: ResendResponseHeaders | null;
}

export interface ResendEmailClient {
  readonly emails: {
    send(payload: ResendSendPayload, options?: ResendSendOptions): Promise<ResendSendResult>;
  };
}

export interface ResendNotificationLogger {
  info(bindings: Readonly<Record<string, unknown>>, message: string): void;
  warn?(bindings: Readonly<Record<string, unknown>>, message: string): void;
  error(bindings: Readonly<Record<string, unknown>>, message: string): void;
}

export interface ResendNotificationSenderOptions {
  readonly fromAddress: string;
  readonly client: ResendEmailClient;
  readonly logger: ResendNotificationLogger;
  readonly minIntervalMs?: number;
  readonly maxRetries?: number;
  readonly baseRetryDelayMs?: number;
  readonly maxRetryDelayMs?: number;
  readonly sleep?: SleepFn;
  readonly now?: NowFn;
}

type SafeDeliveryMetadata = {
  readonly transport: string;
  readonly category: OutboundEmailMessage['category'];
  readonly locale: OutboundEmailMessage['locale'];
  readonly idempotencyKey: string;
};

type AttemptOutcome =
  { readonly status: 'succeeded' } | { readonly status: 'retry'; readonly delayMs: number };

function buildSafeDeliveryMetadata(message: OutboundEmailMessage): SafeDeliveryMetadata {
  return {
    transport: RESEND_TRANSPORT,
    category: message.category,
    locale: message.locale,
    idempotencyKey: message.idempotencyKey,
  };
}

export function createResendEmailClient(apiKey: string): ResendEmailClient {
  return new Resend(apiKey);
}

export class ResendNotificationSender implements NotificationSender {
  private readonly fromAddress: string;
  private readonly client: ResendEmailClient;
  private readonly logger: ResendNotificationLogger;
  private readonly maxRetries: number;
  private readonly retryConfig: RetryDelayConfig;
  private readonly sleep: SleepFn;
  private readonly now: NowFn;
  private readonly pacer: OutboundRatePacer;

  public constructor(options: ResendNotificationSenderOptions) {
    const minIntervalMs = normalizeNonNegativeMs(
      options.minIntervalMs,
      DEFAULT_RESEND_MIN_INTERVAL_MS,
    );
    this.fromAddress = options.fromAddress;
    this.client = options.client;
    this.logger = options.logger;
    this.maxRetries = normalizeMaxRetries(options.maxRetries, DEFAULT_RESEND_MAX_RETRIES);
    this.retryConfig = {
      minIntervalMs,
      baseRetryDelayMs: normalizeNonNegativeMs(
        options.baseRetryDelayMs,
        DEFAULT_RESEND_BASE_RETRY_DELAY_MS,
      ),
      maxRetryDelayMs: normalizeNonNegativeMs(
        options.maxRetryDelayMs,
        DEFAULT_RESEND_MAX_RETRY_DELAY_MS,
      ),
    };
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
    this.pacer = new OutboundRatePacer({
      minIntervalMs,
      sleep: this.sleep,
      now: this.now,
    });
  }

  public async sendEmail(message: OutboundEmailMessage): Promise<void> {
    const safeMeta = buildSafeDeliveryMetadata(message);
    if (isSuppressedTestEmail(message.to)) {
      this.logger.info(
        { ...safeMeta, suppressed: true, suppressedReason: SUPPRESSED_TEST_REASON },
        SUPPRESSED_DELIVERY_MESSAGE,
      );
      return;
    }

    const payload = this.buildPayload(message);
    const sendOptions: ResendSendOptions = { idempotencyKey: message.idempotencyKey };

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const outcome = await this.executeAttempt(payload, sendOptions, safeMeta, attempt);
      if (outcome.status === 'succeeded') {
        this.logger.info(safeMeta, DISPATCHED_DELIVERY_MESSAGE);
        return;
      }
      await this.sleep(outcome.delayMs);
    }
  }

  private buildPayload(message: OutboundEmailMessage): ResendSendPayload {
    return {
      from: this.fromAddress,
      to: [message.to],
      subject: message.subject,
      html: message.html,
      text: message.text,
    };
  }

  private async executeAttempt(
    payload: ResendSendPayload,
    sendOptions: ResendSendOptions,
    safeMeta: SafeDeliveryMetadata,
    attempt: number,
  ): Promise<AttemptOutcome> {
    await this.pacer.acquireSlot();
    let result: ResendSendResult;
    try {
      result = await this.client.emails.send(payload, sendOptions);
    } catch (error: unknown) {
      return this.handleThrownError(error, safeMeta, attempt);
    }
    if (result.error !== null) {
      return this.handleErrorResponse(result, safeMeta, attempt);
    }
    return { status: 'succeeded' };
  }

  private handleThrownError(
    error: unknown,
    safeMeta: SafeDeliveryMetadata,
    attempt: number,
  ): AttemptOutcome {
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    if (attempt >= this.maxRetries) {
      this.logger.error({ ...safeMeta, errorName }, SANITIZED_DELIVERY_ERROR);
      throw new Error(SANITIZED_DELIVERY_ERROR);
    }
    const delayMs = computeRetryDelayMs(attempt, null, this.now(), this.retryConfig);
    this.logRetry(
      {
        ...safeMeta,
        attempt: attempt + ATTEMPT_NUMBER_OFFSET,
        delayMs,
        errorName,
        statusCode: null,
        retrying: true,
      },
      RETRYING_DELIVERY_MESSAGE,
    );
    return { status: 'retry', delayMs };
  }

  private handleErrorResponse(
    result: ResendSendResult,
    safeMeta: SafeDeliveryMetadata,
    attempt: number,
  ): AttemptOutcome {
    const errorName = result.error?.name ?? 'ResendError';
    const statusCode = result.error?.statusCode ?? null;
    if (!isRetryableResendError(statusCode, errorName)) {
      this.logger.error({ ...safeMeta, errorName, statusCode }, SANITIZED_DELIVERY_ERROR);
      throw new Error(SANITIZED_DELIVERY_ERROR);
    }
    const nowMs = this.now();
    const delayMs = computeRetryDelayMs(attempt, result.headers, nowMs, this.retryConfig);
    if (isRateLimitError(statusCode, errorName)) {
      this.pacer.deferUntil(nowMs + delayMs);
    }
    if (attempt >= this.maxRetries) {
      this.logger.error({ ...safeMeta, errorName, statusCode }, SANITIZED_DELIVERY_ERROR);
      throw new Error(SANITIZED_DELIVERY_ERROR);
    }
    this.logRetry(
      {
        ...safeMeta,
        attempt: attempt + ATTEMPT_NUMBER_OFFSET,
        delayMs,
        errorName,
        statusCode,
        retrying: true,
      },
      RETRYING_DELIVERY_MESSAGE,
    );
    return { status: 'retry', delayMs };
  }

  private logRetry(bindings: Readonly<Record<string, unknown>>, message: string): void {
    if (this.logger.warn !== undefined) {
      this.logger.warn(bindings, message);
      return;
    }
    this.logger.info(bindings, message);
  }
}
