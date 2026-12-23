import * as S from '@ssanta/shared';
import type { FastifyInstance } from 'fastify';
import { sendWishlistReminders } from '../application/wishlist-reminder-use-cases.js';
import * as UC from '../application/wishlist-use-cases.js';
import type { Clock } from '../ports/clock.js';
import type { NotificationSender } from '../ports/notification-sender.js';
import type { ObjectStorage } from '../ports/object-storage.js';
import type { RateLimiter } from '../ports/rate-limiter.js';
import type { TokenVerifier } from '../ports/token-verifier.js';
import type { WishlistReminderRepository } from '../ports/wishlist-reminder-repository.js';
import type { WishlistRepository } from '../ports/wishlist-repository.js';
import { createRequireAuthenticatedUser, requireVerifiedEmail } from './auth-hook.js';
import {
  CACHE_NO_STORE,
  EMPTY_BODY_SCHEMA,
  HTTP_OK,
  requireAuthUser,
  sendJson,
} from './groups-route.js';

export interface WishlistsRouteDependencies {
  readonly appBaseUrl: string;
  readonly clock: Clock;
  readonly tokenVerifier: TokenVerifier;
  readonly wishlistRepository: WishlistRepository;
  readonly wishlistReminderRepository: WishlistReminderRepository;
  readonly notificationSender: NotificationSender;
  readonly rateLimiter: RateLimiter;
  readonly objectStorage?: ObjectStorage;
}

export function registerWishlistRoutes(
  server: FastifyInstance,
  d: WishlistsRouteDependencies,
): void {
  const preHandler = [createRequireAuthenticatedUser(d.tokenVerifier), requireVerifiedEmail];
  const basePath = `${S.GROUPS_ENDPOINT_PATH}/:groupId/wishlists`;

  server.get(basePath, { preHandler }, async (req, reply) => {
    const { groupId } = S.GroupIdParamsSchema.parse(req.params);
    const res = await UC.getGroupWishlists({ ...d, authUser: requireAuthUser(req), groupId });
    return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
  });

  server.put(`${basePath}/me`, { preHandler }, async (req, reply) => {
    const { groupId } = S.GroupIdParamsSchema.parse(req.params);
    const input = req.body === undefined ? {} : req.body;
    const authUser = requireAuthUser(req);
    const res = await UC.putMyWishlist({ ...d, authUser, groupId, input, logger: req.log });
    return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
  });

  server.post(`${basePath}/reminders`, { preHandler }, async (req, reply) => {
    const { groupId } = S.GroupIdParamsSchema.parse(req.params);
    EMPTY_BODY_SCHEMA.parse(req.body === undefined ? {} : req.body);
    const res = await sendWishlistReminders(
      {
        appBaseUrl: d.appBaseUrl,
        clock: d.clock,
        wishlistReminderRepository: d.wishlistReminderRepository,
        notificationSender: d.notificationSender,
        rateLimiter: d.rateLimiter,
        logger: req.log,
      },
      { authUser: requireAuthUser(req), groupId },
    );
    return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
  });
}
