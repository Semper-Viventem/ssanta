import type { NotificationSender, OutboundEmailMessage } from '../ports/notification-sender.js';

const NOTIFICATION_TRANSPORT = 'console-stub';

export interface StructuredInfoLogger {
  info(bindings: Readonly<Record<string, unknown>>, message: string): void;
}

export class ConsoleNotificationSender implements NotificationSender {
  private readonly logger: StructuredInfoLogger;

  public constructor(logger: StructuredInfoLogger) {
    this.logger = logger;
  }

  public sendEmail(message: OutboundEmailMessage): Promise<void> {
    this.logger.info(
      {
        transport: NOTIFICATION_TRANSPORT,
        category: message.category,
        locale: message.locale,
        idempotencyKey: message.idempotencyKey,
      },
      'Notification dispatched via console stub',
    );
    return Promise.resolve();
  }
}
