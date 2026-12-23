export const WISHLIST_PHOTOS_STORAGE_PREFIX = 'wishlist-photos/';

export interface ObjectStorage {
  putObject(storagePath: string, data: Buffer, contentType: string): Promise<void>;
  getObject(storagePath: string): Promise<Buffer | null>;
  deleteObject(storagePath: string): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
}

export function assertValidWishlistPhotoDeletePrefix(prefix: string): void {
  const isValid =
    prefix.startsWith(WISHLIST_PHOTOS_STORAGE_PREFIX) &&
    prefix.length > WISHLIST_PHOTOS_STORAGE_PREFIX.length &&
    prefix.endsWith('/') &&
    !prefix.includes('..') &&
    !prefix.includes('//');
  if (!isValid) {
    throw new Error('Invalid wishlist photo storage delete prefix');
  }
}
