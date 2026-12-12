import * as S from '@ssanta/shared';
import type { NotificationSender } from '../ports/notification-sender.js';
import type { NotificationTargetRepository } from '../ports/notification-target-repository.js';
import {
  buildGroupUrl,
  dispatchBoundedEmailBatch,
  hashIdempotencyComponent,
  type NotificationDispatchLogger,
} from './email-batch-dispatcher.js';

const DRAW_IDEMPOTENCY_PREFIX = 'draw';
const REDRAW_IDEMPOTENCY_PREFIX = 'redraw';
const QA_IDEMPOTENCY_PREFIX = 'qa';

export interface NotificationDispatchDependencies {
  readonly appBaseUrl: string;
  readonly notificationTargetRepository: NotificationTargetRepository;
  readonly notificationSender: NotificationSender;
  readonly logger?: NotificationDispatchLogger;
}

export interface DrawNotificationInput {
  readonly groupId: string;
  readonly drawId: string;
  readonly category: Extract<S.NotificationKind, 'DRAW_READY' | 'REDRAW_READY'>;
}

export interface QaNotificationInput {
  readonly groupId: string;
  readonly threadId: string;
  readonly messageId: string;
  readonly senderRole: S.QaParticipantRole;
}

export async function dispatchDrawNotifications(
  deps: NotificationDispatchDependencies,
  input: DrawNotificationInput,
): Promise<void> {
  try {
    const context = await deps.notificationTargetRepository.findDrawNotificationContext(
      input.groupId,
      input.drawId,
    );
    if (context === null) return;
    const groupUrl = buildGroupUrl(deps.appBaseUrl, context.groupId);
    const keyPrefix =
      input.category === 'DRAW_READY' ? DRAW_IDEMPOTENCY_PREFIX : REDRAW_IDEMPOTENCY_PREFIX;
    const render =
      input.category === 'DRAW_READY' ? S.renderDrawReadyEmail : S.renderRedrawReadyEmail;

    const summary = await dispatchBoundedEmailBatch(context.recipients, (recipient) => {
      const rendered = render({
        locale: recipient.locale,
        groupName: context.groupName,
        groupUrl,
      });
      return deps.notificationSender.sendEmail({
        category: input.category,
        to: recipient.email,
        locale: recipient.locale,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        idempotencyKey: `${keyPrefix}:${context.drawId}:${hashIdempotencyComponent(recipient.uid)}`,
      });
    });

    deps.logger?.info(
      { groupId: context.groupId, category: input.category, ...summary },
      'Completed draw notification dispatch',
    );
  } catch (error: unknown) {
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    deps.logger?.error(
      { groupId: input.groupId, category: input.category, errorName },
      'Failed to dispatch draw notifications',
    );
  }
}

export async function dispatchQaNotification(
  deps: NotificationDispatchDependencies,
  input: QaNotificationInput,
): Promise<void> {
  try {
    const context = await deps.notificationTargetRepository.findQaNotificationContext(
      input.groupId,
      input.threadId,
      input.senderRole,
    );
    if (context === null || !context.anonymousQaEnabled) return;
    const groupUrl = buildGroupUrl(deps.appBaseUrl, context.groupId);
    const rendered =
      context.recipientRole === 'GIFTEE'
        ? S.renderAnonymousQaMessageEmail({
            recipientRole: 'GIFTEE',
            locale: context.recipientLocale,
            groupName: context.groupName,
            groupUrl,
          })
        : S.renderAnonymousQaMessageEmail({
            recipientRole: 'SANTA',
            locale: context.recipientLocale,
            groupName: context.groupName,
            gifteeDisplayName: context.gifteeDisplayName,
            gifteeAdminLabel: context.gifteeAdminLabel,
            groupUrl,
          });

    await deps.notificationSender.sendEmail({
      category: 'ANONYMOUS_QA_MESSAGE',
      to: context.recipientEmail,
      locale: context.recipientLocale,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      idempotencyKey: `${QA_IDEMPOTENCY_PREFIX}:${input.messageId}`,
    });
    deps.logger?.info(
      {
        groupId: context.groupId,
        category: 'ANONYMOUS_QA_MESSAGE',
        attemptedCount: 1,
        deliveredCount: 1,
        failedCount: 0,
      },
      'Completed anonymous Q&A notification dispatch',
    );
  } catch (error: unknown) {
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    deps.logger?.error(
      { groupId: input.groupId, category: 'ANONYMOUS_QA_MESSAGE', errorName },
      'Failed to dispatch anonymous Q&A notification',
    );
  }
}
