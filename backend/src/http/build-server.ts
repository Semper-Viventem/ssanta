import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { ConsoleNotificationSender } from '../adapters/console-notification-sender.js';
import type { ServerConfig } from '../config/env.js';
import { createLoggerOptions } from '../config/logger.js';
import { SystemClock, type Clock } from '../ports/clock.js';
import type { NotificationSender } from '../ports/notification-sender.js';
import { registerErrorHandling } from './error-mapper.js';
import { registerHealthRoute } from './health-route.js';

const CONTENT_TYPE_OPTIONS_HEADER = 'X-Content-Type-Options';
const CONTENT_TYPE_OPTIONS_VALUE = 'nosniff';
const REFERRER_POLICY_HEADER = 'Referrer-Policy';
const REFERRER_POLICY_VALUE = 'no-referrer';

declare module 'fastify' {
  interface FastifyInstance {
    notificationSender: NotificationSender;
  }
}

export interface ServerDependencies {
  readonly config: ServerConfig;
  readonly clock?: Clock;
  readonly notificationSender?: NotificationSender;
  readonly logger?: FastifyBaseLogger;
}

function registerSecurityHeaders(server: FastifyInstance): void {
  server.addHook('onSend', (_request, reply, payload, done) => {
    reply.header(CONTENT_TYPE_OPTIONS_HEADER, CONTENT_TYPE_OPTIONS_VALUE);
    reply.header(REFERRER_POLICY_HEADER, REFERRER_POLICY_VALUE);
    done(null, payload);
  });
}

export function buildServer(dependencies: ServerDependencies): FastifyInstance {
  const server = dependencies.logger
    ? Fastify({ loggerInstance: dependencies.logger })
    : Fastify({ logger: createLoggerOptions(dependencies.config.logLevel) });

  const clock = dependencies.clock ?? new SystemClock();
  const notificationSender =
    dependencies.notificationSender ?? new ConsoleNotificationSender(server.log);

  server.decorate('notificationSender', notificationSender);
  registerSecurityHeaders(server);
  registerErrorHandling(server);
  registerHealthRoute(server, clock);

  return server;
}
