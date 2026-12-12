import * as S from '@ssanta/shared';
import type { FastifyInstance } from 'fastify';
import * as UC from '../application/draw-use-cases.js';
import type { Clock } from '../ports/clock.js';
import type { DrawRepository } from '../ports/draw-repository.js';
import type { NotificationSender } from '../ports/notification-sender.js';
import type { NotificationTargetRepository } from '../ports/notification-target-repository.js';
import type { TokenVerifier } from '../ports/token-verifier.js';
import { createRequireAuthenticatedUser, requireVerifiedEmail } from './auth-hook.js';
import {
  CACHE_NO_STORE,
  EMPTY_BODY_SCHEMA,
  HTTP_OK,
  requireAuthUser,
  sendJson,
} from './groups-route.js';

const HTTP_CREATED = 201;

export interface DrawRouteDependencies {
  readonly appBaseUrl: string;
  readonly clock: Clock;
  readonly tokenVerifier: TokenVerifier;
  readonly drawRepository: DrawRepository;
  readonly randomInt: S.RandomIntFn;
  readonly notificationSender: NotificationSender;
  readonly notificationTargetRepository?: NotificationTargetRepository;
}

export function registerDrawRoutes(server: FastifyInstance, d: DrawRouteDependencies): void {
  const preHandler = [createRequireAuthenticatedUser(d.tokenVerifier), requireVerifiedEmail];
  const itemPath = `${S.GROUPS_ENDPOINT_PATH}/:groupId`;

  server.post(`${itemPath}/draw`, { preHandler }, async (req, reply) => {
    const { groupId } = S.GroupIdParamsSchema.parse(req.params);
    EMPTY_BODY_SCHEMA.parse(req.body === undefined ? {} : req.body);
    const res = await UC.executeGroupDraw({
      ...d,
      authUser: requireAuthUser(req),
      groupId,
      logger: req.log,
    });
    return sendJson(reply, HTTP_CREATED, res);
  });

  server.post(`${itemPath}/redraw`, { preHandler }, async (req, reply) => {
    const { groupId } = S.GroupIdParamsSchema.parse(req.params);
    const input = req.body === undefined ? {} : req.body;
    const authUser = requireAuthUser(req);
    const res = await UC.executeGroupRedraw({ ...d, authUser, groupId, input, logger: req.log });
    return sendJson(reply, HTTP_CREATED, res);
  });

  server.get(`${itemPath}/my-assignment`, { preHandler }, async (req, reply) => {
    const { groupId } = S.GroupIdParamsSchema.parse(req.params);
    const res = await UC.getMyGroupAssignment({ ...d, authUser: requireAuthUser(req), groupId });
    return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
  });

  server.post(`${itemPath}/draw/disclose`, { preHandler }, async (req, reply) => {
    const { groupId } = S.GroupIdParamsSchema.parse(req.params);
    const input = req.body === undefined ? {} : req.body;
    const authUser = requireAuthUser(req);
    const res = await UC.discloseGroupMatchGraph({ ...d, authUser, groupId, input });
    return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
  });
}
