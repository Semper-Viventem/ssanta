import { NOTIFICATION_KINDS, type Locale, type NotificationKind } from '@ssanta/shared';

export { NOTIFICATION_KINDS, type NotificationKind };

export interface OutboundEmailMessage {
  readonly category: NotificationKind;
  readonly to: string;
  readonly locale: Locale;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly idempotencyKey: string;
}

export interface NotificationSender {
  sendEmail(message: OutboundEmailMessage): Promise<void>;
}
