import type { I18nMessageKey, Locale } from '@ssanta/shared';

export const NOTIFICATION_KINDS = [
  'GROUP_INVITE',
  'DRAW_READY',
  'REDRAW_READY',
  'WISHLIST_UPDATED',
  'ANONYMOUS_QA_MESSAGE',
] as const;

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface NotificationMessage {
  readonly kind: NotificationKind;
  readonly recipientEmail: string;
  readonly locale: Locale;
  readonly subjectKey: I18nMessageKey;
  readonly templateParams: Readonly<Record<string, string | number>>;
}

export interface NotificationSender {
  send(message: NotificationMessage): Promise<void>;
}
