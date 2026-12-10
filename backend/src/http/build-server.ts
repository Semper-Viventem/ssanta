import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { ConsoleNotificationSender } from '../adapters/console-notification-sender.js';
import { AppError } from '../application/app-error.js';
import type { ServerConfig } from '../config/env.js';
import { createLoggerOptions } from '../config/logger.js';
import { SystemClock, type Clock } from '../ports/clock.js';
import type { NotificationSender } from '../ports/notification-sender.js';
import type { TokenVerifier } from '../ports/token-verifier.js';
import type { UserProfileRepository } from '../ports/user-profile-repository.js';
import { registerErrorHandling } from './error-mapper.js';
import { registerHealthRoute } from './health-route.js';
import { registerMeRoutes } from './me-route.js';

const HTTP_STATUS_INTERNAL_SERVER_ERROR = 500;
const CONTENT_TYPE_OPTIONS_HEADER = 'X-Content-Type-Options';
const CONTENT_TYPE_OPTIONS_VALUE = 'nosniff';
const REFERRER_POLICY_HEADER = 'Referrer-Policy';
const REFERRER_POLICY_VALUE = 'no-referrer';

function createUnconfiguredDependencyError(): AppError {
  return new AppError(HTTP_STATUS_INTERNAL_SERVER_ERROR, 'INTERNAL_ERROR', 'errors.internalError');
}

const UNCONFIGURED_TOKEN_VERIFIER: TokenVerifier = {
  verifyIdToken: () => Promise.reject(createUnconfiguredDependencyError()),
};

const UNCONFIGURED_USER_PROFILE_REPOSITORY: UserProfileRepository = {
  findByUid: () => Promise.reject(createUnconfiguredDependencyError()),
  createIfAbsent: () => Promise.reject(createUnconfiguredDependencyError()),
  updateWithMemberSnapshotFanout: () => Promise.reject(createUnconfiguredDependencyError()),
};

declare module 'fastify' {
  interface FastifyInstance {
    notificationSender: NotificationSender;
    tokenVerifier: TokenVerifier;
    userProfileRepository: UserProfileRepository;
  }
}

export interface ServerDependencies {
  readonly config: ServerConfig;
  readonly clock?: Clock;
  readonly notificationSender?: NotificationSender;
  readonly tokenVerifier?: TokenVerifier;
  readonly userProfileRepository?: UserProfileRepository;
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
  const tokenVerifier = dependencies.tokenVerifier ?? UNCONFIGURED_TOKEN_VERIFIER;
  const userProfileRepository =
    dependencies.userProfileRepository ?? UNCONFIGURED_USER_PROFILE_REPOSITORY;

  server.decorate('notificationSender', notificationSender);
  server.decorate('tokenVerifier', tokenVerifier);
  server.decorate('userProfileRepository', userProfileRepository);
  registerSecurityHeaders(server);
  registerErrorHandling(server);
  registerHealthRoute(server, clock);
  registerMeRoutes(server, { clock, tokenVerifier, userProfileRepository });

  return server;
}
