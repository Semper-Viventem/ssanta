import * as S from '@ssanta/shared';
import type { FastifyInstance } from 'fastify';
import * as UC from '../application/wishlist-use-cases.js';
import type { Clock } from '../ports/clock.js';
import type { TokenVerifier } from '../ports/token-verifier.js';
import type { WishlistRepository } from '../ports/wishlist-repository.js';
import { createRequireAuthenticatedUser, requireVerifiedEmail } from './auth-hook.js';
import { CACHE_NO_STORE, HTTP_OK, requireAuthUser, sendJson } from './groups-route.js';

export interface WishlistsRouteDependencies {
  readonly clock: Clock;
  readonly tokenVerifier: TokenVerifier;
  readonly wishlistRepository: WishlistRepository;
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
    const res = await UC.putMyWishlist({ ...d, authUser, groupId, input });
    return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
  });
}
