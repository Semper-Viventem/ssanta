import type { Locale, QaParticipantRole } from '@ssanta/shared';

export interface DrawNotificationRecipient {
  readonly uid: string;
  readonly email: string;
  readonly locale: Locale;
}

export interface DrawNotificationContext {
  readonly groupId: string;
  readonly groupName: string;
  readonly drawId: string;
  readonly recipients: readonly DrawNotificationRecipient[];
}

export type QaNotificationContext =
  | {
      readonly recipientRole: 'GIFTEE';
      readonly groupId: string;
      readonly groupName: string;
      readonly recipientEmail: string;
      readonly recipientLocale: Locale;
      readonly anonymousQaEnabled: boolean;
    }
  | {
      readonly recipientRole: 'SANTA';
      readonly groupId: string;
      readonly groupName: string;
      readonly recipientEmail: string;
      readonly recipientLocale: Locale;
      readonly anonymousQaEnabled: boolean;
      readonly gifteeDisplayName: string;
      readonly gifteeAdminLabel: string | null;
    };

export interface NotificationTargetRepository {
  findDrawNotificationContext(
    groupId: string,
    drawId: string,
  ): Promise<DrawNotificationContext | null>;
  findQaNotificationContext(
    groupId: string,
    threadId: string,
    senderRole: QaParticipantRole,
  ): Promise<QaNotificationContext | null>;
}
