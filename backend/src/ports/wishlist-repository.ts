import type * as S from '@ssanta/shared';

export interface WishlistRepository {
  listWishlists(groupId: string, callerUid: string): Promise<S.GetGroupWishlistsResponse>;
  putMyWishlist(
    groupId: string,
    callerUid: string,
    input: S.PutMyWishlistRequest,
    now: Date,
  ): Promise<S.OwnWishlist>;
}
