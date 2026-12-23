export interface NormalizedWishlistPhoto {
  readonly buffer: Buffer;
  readonly width: number;
  readonly height: number;
}

export interface WishlistPhotoImageProcessor {
  normalizeWishlistPhoto(input: Buffer): Promise<NormalizedWishlistPhoto>;
}
