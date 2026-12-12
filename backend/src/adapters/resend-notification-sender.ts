import { Resend } from 'resend';
import type { NotificationSender, OutboundEmailMessage } from '../ports/notification-sender.js';

const RESEND_TRANSPORT = 'resend';
const SANITIZED_DELIVERY_ERROR = 'Resend email delivery failed';
const SUPPRESSED_TEST_REASON = 'test_email_domain';
const TRAILING_DOTS = /\.+$/;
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
}

export interface ResendEmailClient {
  readonly emails: {
    send(payload: ResendSendPayload, options?: ResendSendOptions): Promise<ResendSendResult>;
  };
}

export interface ResendNotificationLogger {
  info(bindings: Readonly<Record<string, unknown>>, message: string): void;
  error(bindings: Readonly<Record<string, unknown>>, message: string): void;
}

export interface ResendNotificationSenderOptions {
  readonly fromAddress: string;
  readonly client: ResendEmailClient;
  readonly logger: ResendNotificationLogger;
}

export function createResendEmailClient(apiKey: string): ResendEmailClient {
  return new Resend(apiKey);
}

export class ResendNotificationSender implements NotificationSender {
  private readonly fromAddress: string;
  private readonly client: ResendEmailClient;
  private readonly logger: ResendNotificationLogger;

  public constructor(options: ResendNotificationSenderOptions) {
    this.fromAddress = options.fromAddress;
    this.client = options.client;
    this.logger = options.logger;
  }

  public async sendEmail(message: OutboundEmailMessage): Promise<void> {
    const safeMeta = {
      transport: RESEND_TRANSPORT,
      category: message.category,
      locale: message.locale,
      idempotencyKey: message.idempotencyKey,
    };
    if (isSuppressedTestEmail(message.to)) {
      this.logger.info(
        { ...safeMeta, suppressed: true, suppressedReason: SUPPRESSED_TEST_REASON },
        'Suppressed outbound Resend email for reserved test domain',
      );
      return;
    }
    let result: ResendSendResult;
    try {
      result = await this.client.emails.send(
        {
          from: this.fromAddress,
          to: [message.to],
          subject: message.subject,
          html: message.html,
          text: message.text,
        },
        { idempotencyKey: message.idempotencyKey },
      );
    } catch (error: unknown) {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      this.logger.error({ ...safeMeta, errorName }, SANITIZED_DELIVERY_ERROR);
      throw new Error(SANITIZED_DELIVERY_ERROR);
    }

    if (result.error !== null) {
      const errorName = result.error.name ?? 'ResendError';
      const statusCode = result.error.statusCode ?? null;
      this.logger.error({ ...safeMeta, errorName, statusCode }, SANITIZED_DELIVERY_ERROR);
      throw new Error(SANITIZED_DELIVERY_ERROR);
    }

    this.logger.info(safeMeta, 'Notification dispatched via Resend');
  }
}
