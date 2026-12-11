import * as S from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import type { WishlistRepository } from '../ports/wishlist-repository.js';
import { assertResponseSchema } from './group-lifecycle-use-cases.js';

export interface WishlistBaseParams {
  readonly authUser: VerifiedAuthUser;
  readonly groupId: string;
  readonly wishlistRepository: WishlistRepository;
}

export async function getGroupWishlists(
  p: WishlistBaseParams,
): Promise<S.GetGroupWishlistsResponse> {
  const res = await p.wishlistRepository.listWishlists(p.groupId, p.authUser.uid);
  return assertResponseSchema(S.GetGroupWishlistsResponseSchema, res, 'get group wishlists');
}

export async function putMyWishlist(
  p: WishlistBaseParams & { readonly input: unknown; readonly clock: Clock },
): Promise<S.OwnWishlist> {
  const parsed = S.PutMyWishlistRequestSchema.parse(p.input);
  const res = await p.wishlistRepository.putMyWishlist(
    p.groupId,
    p.authUser.uid,
    parsed,
    p.clock.now(),
  );
  return assertResponseSchema(S.OwnWishlistSchema, res, 'put my wishlist');
}
