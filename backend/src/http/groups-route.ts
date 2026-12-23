import { GROUPS_ENDPOINT_PATH, GroupIdParamsSchema } from '@ssanta/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { unauthenticatedError } from '../application/app-error.js';
import * as UseCases from '../application/group-lifecycle-use-cases.js';
import type { Clock } from '../ports/clock.js';
import type { GroupRepository } from '../ports/group-repository.js';
import type { InviteTokenCipher } from '../ports/invite-token-cipher.js';
import type { ObjectStorage } from '../ports/object-storage.js';
import type { TokenVerifier } from '../ports/token-verifier.js';
import type { UserProfileRepository } from '../ports/user-profile-repository.js';
import { createRequireAuthenticatedUser, requireVerifiedEmail } from './auth-hook.js';

export const HTTP_OK = 200;
const HTTP_CREATED = 201;
export const HTTP_NO_CONTENT = 204;
export const CACHE_CONTROL = 'Cache-Control';
export const CACHE_NO_STORE = 'no-store';
export const CACHE_PRIVATE_NO_CACHE = 'private, no-cache';
export const EMPTY_BODY_SCHEMA = z.object({}).strict();

export interface GroupsRouteDependencies {
  readonly appBaseUrl: string;
  readonly clock: Clock;
  readonly tokenVerifier: TokenVerifier;
  readonly userProfileRepository: UserProfileRepository;
  readonly groupRepository: GroupRepository;
  readonly inviteTokenCipher: InviteTokenCipher;
  readonly objectStorage?: ObjectStorage;
}

export const sendJson = (
  reply: FastifyReply,
  status: number,
  payload: unknown,
  cacheControl = CACHE_PRIVATE_NO_CACHE,
): FastifyReply => reply.code(status).header(CACHE_CONTROL, cacheControl).send(payload);

export const requireAuthUser = (req: FastifyRequest) => {
  if (!req.authUser) throw unauthenticatedError();
  return req.authUser;
};

export function registerGroupRoutes(server: FastifyInstance, deps: GroupsRouteDependencies): void {
  const preHandler = [createRequireAuthenticatedUser(deps.tokenVerifier), requireVerifiedEmail];
  const itemPath = `${GROUPS_ENDPOINT_PATH}/:groupId`;
  const authUser = requireAuthUser;
  const itemCtx = (req: FastifyRequest) => ({
    authUser: authUser(req),
    groupId: GroupIdParamsSchema.parse(req.params).groupId,
    groupRepository: deps.groupRepository,
  });

  server.get(GROUPS_ENDPOINT_PATH, { preHandler }, async (req, reply) =>
    sendJson(
      reply,
      HTTP_OK,
      await UseCases.listUserGroups({
        authUser: authUser(req),
        groupRepository: deps.groupRepository,
      }),
    ),
  );

  server.post(GROUPS_ENDPOINT_PATH, { preHandler }, async (req, reply) => {
    const lang = req.headers['accept-language'];
    const res = await UseCases.createGroup({
      ...deps,
      authUser: authUser(req),
      acceptLanguageHeader: typeof lang === 'string' ? lang : null,
      input: req.body,
    });
    return sendJson(reply, HTTP_CREATED, res, CACHE_NO_STORE);
  });

  server.get(itemPath, { preHandler }, async (req, reply) =>
    sendJson(reply, HTTP_OK, await UseCases.getGroupDetail({ ...itemCtx(req), clock: deps.clock })),
  );

  server.patch(itemPath, { preHandler }, async (req, reply) =>
    sendJson(
      reply,
      HTTP_OK,
      await UseCases.updateGroup({ ...itemCtx(req), input: req.body, clock: deps.clock }),
    ),
  );

  for (const [suffix, action] of [
    ['archive', UseCases.archiveGroup],
    ['unarchive', UseCases.unarchiveGroup],
  ] as const) {
    server.post(`${itemPath}/${suffix}`, { preHandler }, async (req, reply) => {
      const ctx = itemCtx(req);
      EMPTY_BODY_SCHEMA.parse(req.body === undefined ? {} : req.body);
      return sendJson(reply, HTTP_OK, await action({ ...ctx, clock: deps.clock }));
    });
  }

  server.delete(itemPath, { preHandler }, async (req, reply) => {
    await UseCases.deleteGroup({
      ...itemCtx(req),
      input: req.body === undefined ? {} : req.body,
      ...(deps.objectStorage !== undefined ? { objectStorage: deps.objectStorage } : {}),
      logger: req.log,
    });
    return reply.code(HTTP_NO_CONTENT).header(CACHE_CONTROL, CACHE_PRIVATE_NO_CACHE).send();
  });
}
