import { WISHLIST_PHOTOS_STORAGE_PREFIX, type ObjectStorage } from '../ports/object-storage.js';

const WISHLIST_PHOTO_FILE_EXTENSION = '.webp';

export interface StorageCleanupLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

function getErrorName(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}

export function buildWishlistPhotoStoragePath(
  groupId: string,
  ownerUid: string,
  photoId: string,
): string {
  return `${WISHLIST_PHOTOS_STORAGE_PREFIX}${groupId}/${ownerUid}/${photoId}${WISHLIST_PHOTO_FILE_EXTENSION}`;
}

export function buildMemberWishlistPhotoPrefix(groupId: string, ownerUid: string): string {
  return `${WISHLIST_PHOTOS_STORAGE_PREFIX}${groupId}/${ownerUid}/`;
}

export function buildGroupWishlistPhotoPrefix(groupId: string): string {
  return `${WISHLIST_PHOTOS_STORAGE_PREFIX}${groupId}/`;
}

export async function deleteStorageObjectBestEffort(
  storage: ObjectStorage | undefined,
  storagePath: string | null | undefined,
  logger?: StorageCleanupLogger,
): Promise<void> {
  if (storage === undefined || storagePath === null || storagePath === undefined || !storagePath) {
    return;
  }
  try {
    await storage.deleteObject(storagePath);
  } catch (error: unknown) {
    logger?.warn({ errorName: getErrorName(error) }, 'Failed to delete stale object from storage');
  }
}

export async function deleteStorageObjectsBestEffort(
  storage: ObjectStorage | undefined,
  storagePaths: readonly string[],
  logger?: StorageCleanupLogger,
): Promise<void> {
  if (storage === undefined || storagePaths.length === 0) return;
  for (const storagePath of new Set(storagePaths)) {
    await deleteStorageObjectBestEffort(storage, storagePath, logger);
  }
}

export async function deleteStoragePrefixBestEffort(
  storage: ObjectStorage | undefined,
  prefix: string,
  logger?: StorageCleanupLogger,
): Promise<void> {
  if (storage === undefined) return;
  try {
    await storage.deletePrefix(prefix);
  } catch (error: unknown) {
    logger?.warn(
      { errorName: getErrorName(error) },
      'Failed to delete stale object prefix from storage',
    );
  }
}
