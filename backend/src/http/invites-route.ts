import * as S from '@ssanta/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import * as InviteEmailUC from '../application/invite-email-use-cases.js';
import * as UC from '../application/invite-use-cases.js';
import type { Clock } from '../ports/clock.js';
import type { GroupRepository } from '../ports/group-repository.js';
import type { InviteEmailRepository } from '../ports/invite-email-repository.js';
import type { InviteTokenCipher } from '../ports/invite-token-cipher.js';
import type { NotificationSender } from '../ports/notification-sender.js';
import type { RateLimiter } from '../ports/rate-limiter.js';
import type { TokenVerifier } from '../ports/token-verifier.js';
import type { UserProfileRepository } from '../ports/user-profile-repository.js';
import { createRequireAuthenticatedUser, requireVerifiedEmail } from './auth-hook.js';
import {
  CACHE_NO_STORE,
  EMPTY_BODY_SCHEMA,
  HTTP_OK,
  requireAuthUser,
  sendJson,
} from './groups-route.js';

const HTTP_CREATED = 201;

export interface InvitesRouteDependencies {
  readonly appBaseUrl: string;
  readonly clock: Clock;
  readonly tokenVerifier: TokenVerifier;
  readonly userProfileRepository: UserProfileRepository;
  readonly groupRepository: GroupRepository;
  readonly inviteEmailRepository: InviteEmailRepository;
  readonly inviteTokenCipher: InviteTokenCipher;
  readonly notificationSender: NotificationSender;
  readonly rateLimiter: RateLimiter;
}

export function registerInviteRoutes(server: FastifyInstance, d: InvitesRouteDependencies): void {
  const preHandler = [createRequireAuthenticatedUser(d.tokenVerifier), requireVerifiedEmail];
  const tokenPath = `${S.INVITES_ENDPOINT_PATH}/:token`;
  const invitePath = `${S.GROUPS_ENDPOINT_PATH}/:groupId/invite`;
  const groupCtx = (req: FastifyRequest) => ({
    ...d,
    authUser: requireAuthUser(req),
    groupId: S.GroupIdParamsSchema.parse(req.params).groupId,
  });

  server.post(S.INVITES_CODE_PREVIEW_ENDPOINT_PATH, { preHandler }, async (req, reply) => {
    const res = await UC.getInvitePreviewByCode({
      ...d,
      authUser: requireAuthUser(req),
      input: req.body,
    });
    return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
  });

  server.post(S.INVITES_CODE_JOIN_ENDPOINT_PATH, { preHandler }, async (req, reply) => {
    const lang = req.headers['accept-language'];
    const res = await UC.joinGroupByInviteCode({
      ...d,
      authUser: requireAuthUser(req),
      input: req.body,
      acceptLanguageHeader: typeof lang === 'string' ? lang : null,
    });
    return sendJson(reply, res.joined ? HTTP_CREATED : HTTP_OK, res);
  });

  server.get(tokenPath, { preHandler }, async (req, reply) => {
    const rawToken = S.InviteTokenParamsSchema.parse(req.params).token;
    const res = await UC.getInvitePreview({ ...d, authUser: requireAuthUser(req), rawToken });
    return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
  });

  server.post(`${tokenPath}/join`, { preHandler }, async (req, reply) => {
    const rawToken = S.InviteTokenParamsSchema.parse(req.params).token;
    EMPTY_BODY_SCHEMA.parse(req.body === undefined ? {} : req.body);
    const lang = req.headers['accept-language'];
    const res = await UC.joinGroupByInvite({
      ...d,
      authUser: requireAuthUser(req),
      rawToken,
      acceptLanguageHeader: typeof lang === 'string' ? lang : null,
    });
    return sendJson(reply, res.joined ? HTTP_CREATED : HTTP_OK, res);
  });

  server.get(invitePath, { preHandler }, async (req, reply) =>
    sendJson(reply, HTTP_OK, await UC.getGroupInviteCredentials(groupCtx(req)), CACHE_NO_STORE),
  );

  server.post(`${invitePath}/rotate`, { preHandler }, async (req, reply) => {
    const ctx = groupCtx(req);
    EMPTY_BODY_SCHEMA.parse(req.body === undefined ? {} : req.body);
    return sendJson(reply, HTTP_OK, await UC.rotateGroupInvite(ctx), CACHE_NO_STORE);
  });

  server.delete(invitePath, { preHandler }, async (req, reply) => {
    const ctx = groupCtx(req);
    EMPTY_BODY_SCHEMA.parse(req.body === undefined ? {} : req.body);
    return sendJson(reply, HTTP_OK, await UC.revokeGroupInvite(ctx));
  });

  server.patch(invitePath, { preHandler }, async (req, reply) => {
    const res = await UC.updateGroupInviteSettings({ ...groupCtx(req), input: req.body });
    return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
  });

  server.post(`${invitePath}/emails`, { preHandler }, async (req, reply) => {
    const ctx = groupCtx(req);
    const res = await InviteEmailUC.sendGroupInviteEmails({
      ...ctx,
      input: req.body,
      inviteEmailRepository: d.inviteEmailRepository,
      notificationSender: d.notificationSender,
      logger: req.log,
    });
    return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
  });
}
