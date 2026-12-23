import * as S from '@ssanta/shared';
import type { FastifyInstance } from 'fastify';
import * as UC from '../application/member-use-cases.js';
import type { Clock } from '../ports/clock.js';
import type { GroupRepository } from '../ports/group-repository.js';
import type { ObjectStorage } from '../ports/object-storage.js';
import type { TokenVerifier } from '../ports/token-verifier.js';
import { createRequireAuthenticatedUser, requireVerifiedEmail } from './auth-hook.js';
import {
  CACHE_CONTROL,
  CACHE_NO_STORE,
  CACHE_PRIVATE_NO_CACHE,
  EMPTY_BODY_SCHEMA,
  HTTP_NO_CONTENT,
  HTTP_OK,
  requireAuthUser,
  sendJson,
} from './groups-route.js';

export interface MembersRouteDependencies {
  readonly clock: Clock;
  readonly tokenVerifier: TokenVerifier;
  readonly groupRepository: GroupRepository;
  readonly objectStorage?: ObjectStorage;
}

export function registerMemberRoutes(server: FastifyInstance, d: MembersRouteDependencies): void {
  const preHandler = [createRequireAuthenticatedUser(d.tokenVerifier), requireVerifiedEmail];
  const itemPath = `${S.GROUPS_ENDPOINT_PATH}/:groupId`;

  server.post(`${itemPath}/leave`, { preHandler }, async (req, reply) => {
    const { groupId } = S.GroupIdParamsSchema.parse(req.params);
    EMPTY_BODY_SCHEMA.parse(req.body === undefined ? {} : req.body);
    await UC.leaveGroup({ ...d, authUser: requireAuthUser(req), groupId, logger: req.log });
    return reply.code(HTTP_NO_CONTENT).header(CACHE_CONTROL, CACHE_PRIVATE_NO_CACHE).send();
  });

  server.delete(`${itemPath}/members/:memberUid`, { preHandler }, async (req, reply) => {
    const { groupId, memberUid } = S.GroupMemberParamsSchema.parse(req.params);
    const input = req.body === undefined ? {} : req.body;
    const authUser = requireAuthUser(req);
    const res = await UC.removeGroupMember({
      ...d,
      authUser,
      groupId,
      memberUid,
      input,
      logger: req.log,
    });
    return sendJson(reply, HTTP_OK, res);
  });

  server.patch(`${itemPath}/admin-participation`, { preHandler }, async (req, reply) => {
    const { groupId } = S.GroupIdParamsSchema.parse(req.params);
    const authUser = requireAuthUser(req);
    const res = await UC.updateAdminParticipation({ ...d, authUser, groupId, input: req.body });
    return sendJson(reply, HTTP_OK, res);
  });

  server.patch(`${itemPath}/members/:memberUid/label`, { preHandler }, async (req, reply) => {
    const { groupId, memberUid } = S.GroupMemberParamsSchema.parse(req.params);
    const authUser = requireAuthUser(req);
    const res = await UC.updateGroupMemberLabel({
      ...d,
      authUser,
      groupId,
      memberUid,
      input: req.body,
    });
    return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
  });
}
