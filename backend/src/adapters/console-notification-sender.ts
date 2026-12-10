import type { NotificationMessage, NotificationSender } from '../ports/notification-sender.js';

const NOTIFICATION_TRANSPORT = 'console-stub';

export interface StructuredInfoLogger {
  info(bindings: Readonly<Record<string, unknown>>, message: string): void;
}

export class ConsoleNotificationSender implements NotificationSender {
  private readonly logger: StructuredInfoLogger;

  public constructor(logger: StructuredInfoLogger) {
    this.logger = logger;
  }

  public send(message: NotificationMessage): Promise<void> {
    this.logger.info(
      {
        transport: NOTIFICATION_TRANSPORT,
        kind: message.kind,
        locale: message.locale,
        subjectKey: message.subjectKey,
      },
      'Notification dispatched via console stub',
    );
    return Promise.resolve();
  }
}
