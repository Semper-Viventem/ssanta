import type * as S from '@ssanta/shared';

export interface PutMyWishlistResult {
  readonly wishlist: S.OwnWishlist;
  readonly removedPhotoStoragePaths: readonly string[];
}
export interface AddWishlistItemPhotoParams {
  readonly groupId: string;
  readonly callerUid: string;
  readonly itemId: string;
  readonly photoId: string;
  readonly storagePath: string;
  readonly width: number;
  readonly height: number;
  readonly now?: Date;
}
export interface DeleteWishlistItemPhotoParams {
  readonly groupId: string;
  readonly callerUid: string;
  readonly itemId: string;
  readonly photoId: string;
  readonly now?: Date;
}
export interface DeleteWishlistItemPhotoResult {
  readonly wishlist: S.OwnWishlist;
  readonly removedStoragePath: string;
}
export interface GetAuthorizedWishlistPhotoStoragePathParams {
  readonly groupId: string;
  readonly callerUid: string;
  readonly ownerUid: string;
  readonly photoId: string;
}

export interface WishlistRepository {
  listWishlists(groupId: string, callerUid: string): Promise<S.GetGroupWishlistsResponse>;
  putMyWishlist(
    groupId: string,
    callerUid: string,
    input: S.PutMyWishlistRequest,
    now: Date,
  ): Promise<PutMyWishlistResult>;
  assertCanUploadWishlistItemPhoto(g: string, callerUid: string, itemId: string): Promise<void>;
  addWishlistItemPhoto(p: AddWishlistItemPhotoParams): Promise<S.UploadWishlistItemPhotoResponse>;
  deleteWishlistItemPhoto(p: DeleteWishlistItemPhotoParams): Promise<DeleteWishlistItemPhotoResult>;
  getAuthorizedWishlistPhotoStoragePath(
    p: GetAuthorizedWishlistPhotoStoragePathParams,
  ): Promise<string | null>;
}
