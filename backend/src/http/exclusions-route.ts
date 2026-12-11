import * as S from '@ssanta/shared';
import type { FastifyInstance } from 'fastify';
import * as UC from '../application/exclusion-use-cases.js';
import type { Clock } from '../ports/clock.js';
import type { DrawRepository } from '../ports/draw-repository.js';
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

export interface ExclusionsRouteDependencies {
  readonly clock: Clock;
  readonly tokenVerifier: TokenVerifier;
  readonly drawRepository: DrawRepository;
}

export function registerExclusionRoutes(
  server: FastifyInstance,
  d: ExclusionsRouteDependencies,
): void {
  const preHandler = [createRequireAuthenticatedUser(d.tokenVerifier), requireVerifiedEmail];
  const basePath = `${S.GROUPS_ENDPOINT_PATH}/:groupId/exclusions`;

  server.get(basePath, { preHandler }, async (req, reply) => {
    const { groupId } = S.GroupIdParamsSchema.parse(req.params);
    const res = await UC.listGroupExclusions({ ...d, authUser: requireAuthUser(req), groupId });
    return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
  });

  server.post(basePath, { preHandler }, async (req, reply) => {
    const { groupId } = S.GroupIdParamsSchema.parse(req.params);
    const authUser = requireAuthUser(req);
    const res = await UC.createGroupExclusion({ ...d, authUser, groupId, input: req.body });
    return sendJson(reply, HTTP_CREATED, res);
  });

  server.delete(`${basePath}/:exclusionId`, { preHandler }, async (req, reply) => {
    const { groupId, exclusionId } = S.GroupExclusionParamsSchema.parse(req.params);
    EMPTY_BODY_SCHEMA.parse(req.body === undefined ? {} : req.body);
    const authUser = requireAuthUser(req);
    const res = await UC.deleteGroupExclusion({ ...d, authUser, groupId, exclusionId });
    return sendJson(reply, HTTP_OK, res);
  });
}
