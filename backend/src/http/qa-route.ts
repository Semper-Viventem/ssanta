import * as S from '@ssanta/shared';
import type { FastifyInstance } from 'fastify';
import * as UC from '../application/qa-use-cases.js';
import type { Clock } from '../ports/clock.js';
import type { NotificationSender } from '../ports/notification-sender.js';
import type { NotificationTargetRepository } from '../ports/notification-target-repository.js';
import type { QaRepository } from '../ports/qa-repository.js';
import type { RateLimiter } from '../ports/rate-limiter.js';
import type { TokenVerifier } from '../ports/token-verifier.js';
import { createRequireAuthenticatedUser, requireVerifiedEmail } from './auth-hook.js';
import { CACHE_NO_STORE, HTTP_OK, requireAuthUser, sendJson } from './groups-route.js';

const HTTP_CREATED = 201;

export interface QaRouteDependencies {
  readonly appBaseUrl: string;
  readonly clock: Clock;
  readonly tokenVerifier: TokenVerifier;
  readonly qaRepository: QaRepository;
  readonly rateLimiter: RateLimiter;
  readonly notificationSender: NotificationSender;
  readonly notificationTargetRepository?: NotificationTargetRepository;
}

export function registerQaRoutes(server: FastifyInstance, d: QaRouteDependencies): void {
  const preHandler = [createRequireAuthenticatedUser(d.tokenVerifier), requireVerifiedEmail];
  const basePath = `${S.GROUPS_ENDPOINT_PATH}/:groupId/qa/threads`;
  const messagesPath = `${basePath}/:threadId/messages`;

  server.get(basePath, { preHandler }, async (req, reply) => {
    const { groupId } = S.GroupIdParamsSchema.parse(req.params);
    const res = await UC.listQaThreads({ ...d, authUser: requireAuthUser(req), groupId });
    return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
  });

  server.get(messagesPath, { preHandler }, async (req, reply) => {
    const { groupId, threadId } = S.GroupQaThreadParamsSchema.parse(req.params);
    const authUser = requireAuthUser(req);
    const query = req.query === undefined ? {} : req.query;
    const res = await UC.listQaMessages({ ...d, authUser, groupId, threadId, query });
    return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
  });

  server.post(messagesPath, { preHandler }, async (req, reply) => {
    const { groupId, threadId } = S.GroupQaThreadParamsSchema.parse(req.params);
    const authUser = requireAuthUser(req);
    const input = req.body === undefined ? {} : req.body;
    const res = await UC.sendQaMessage({
      ...d,
      authUser,
      groupId,
      threadId,
      input,
      logger: req.log,
    });
    return sendJson(reply, HTTP_CREATED, res, CACHE_NO_STORE);
  });
}
