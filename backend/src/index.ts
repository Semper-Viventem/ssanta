import type { Logger } from 'pino';
import { ConsoleNotificationSender } from './adapters/console-notification-sender.js';
import { loadServerConfig } from './config/env.js';
import { createLogger } from './config/logger.js';
import { buildServer } from './http/build-server.js';
import { SystemClock } from './ports/clock.js';

const EXIT_CODE_OK = 0;
const EXIT_CODE_FAILURE = 1;

function registerShutdownSignals(closeServer: () => Promise<void>, logger: Logger): void {
  let shuttingDown = false;
  const initiateShutdown = (): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    void closeServer().then(
      () => process.exit(EXIT_CODE_OK),
      (error: unknown) => {
        logger.error(
          { errorName: error instanceof Error ? error.name : 'UnknownError' },
          'Failed to close backend server cleanly',
        );
        process.exit(EXIT_CODE_FAILURE);
      },
    );
  };
  process.once('SIGINT', initiateShutdown);
  process.once('SIGTERM', initiateShutdown);
}

async function startServer(): Promise<void> {
  const config = loadServerConfig(process.env);
  const logger = createLogger(config.logLevel);
  const server = buildServer({
    config,
    clock: new SystemClock(),
    notificationSender: new ConsoleNotificationSender(logger),
    logger,
  });
  registerShutdownSignals(() => server.close(), logger);
  await server.listen({ host: config.host, port: config.port });
}

startServer().catch((error: unknown) => {
  createLogger('error').fatal(
    { errorName: error instanceof Error ? error.name : 'UnknownError' },
    'Failed to start backend server',
  );
  process.exit(EXIT_CODE_FAILURE);
});
