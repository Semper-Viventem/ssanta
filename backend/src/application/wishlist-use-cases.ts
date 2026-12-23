import * as S from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';
import type { ObjectStorage } from '../ports/object-storage.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import type { WishlistRepository } from '../ports/wishlist-repository.js';
import { assertResponseSchema } from './group-lifecycle-use-cases.js';
import { deleteStorageObjectsBestEffort, type StorageCleanupLogger } from './storage-cleanup.js';

export interface WishlistBaseParams {
  readonly authUser: VerifiedAuthUser;
  readonly groupId: string;
  readonly wishlistRepository: WishlistRepository;
}

export interface PutMyWishlistParams extends WishlistBaseParams {
  readonly input: unknown;
  readonly clock: Clock;
  readonly objectStorage?: ObjectStorage;
  readonly logger?: StorageCleanupLogger;
}

export async function getGroupWishlists(
  p: WishlistBaseParams,
): Promise<S.GetGroupWishlistsResponse> {
  const res = await p.wishlistRepository.listWishlists(p.groupId, p.authUser.uid);
  return assertResponseSchema(S.GetGroupWishlistsResponseSchema, res, 'get group wishlists');
}

export async function putMyWishlist(p: PutMyWishlistParams): Promise<S.OwnWishlist> {
  const parsed = S.PutMyWishlistRequestSchema.parse(p.input);
  const res = await p.wishlistRepository.putMyWishlist(
    p.groupId,
    p.authUser.uid,
    parsed,
    p.clock.now(),
  );
  if (res.removedPhotoStoragePaths.length > 0) {
    await deleteStorageObjectsBestEffort(p.objectStorage, res.removedPhotoStoragePaths, p.logger);
  }
  return assertResponseSchema(S.OwnWishlistSchema, res.wishlist, 'put my wishlist');
}
