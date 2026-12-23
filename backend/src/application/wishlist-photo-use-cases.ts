import { randomUUID } from 'node:crypto';
import * as S from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';
import { WISHLIST_PHOTOS_STORAGE_PREFIX, type ObjectStorage } from '../ports/object-storage.js';
import type { WishlistPhotoImageProcessor } from '../ports/wishlist-photo-image-processor.js';
import type { WishlistRepository } from '../ports/wishlist-repository.js';
import * as E from './app-error.js';
import { assertResponseSchema } from './group-lifecycle-use-cases.js';
import { deleteStorageObjectBestEffort, type StorageCleanupLogger } from './storage-cleanup.js';

const STATUS_SERVICE_UNAVAILABLE = 503;
const PHOTO_CONTENT_TYPE = 'image/webp';
const PHOTO_EXTENSION = '.webp';

export interface WishlistPhotoBaseDeps {
  readonly wishlistRepository: WishlistRepository;
  readonly objectStorage?: ObjectStorage;
  readonly clock?: Clock;
  readonly logger?: StorageCleanupLogger;
}
export interface UploadWishlistItemPhotoDeps extends WishlistPhotoBaseDeps {
  readonly photoProcessor: WishlistPhotoImageProcessor;
  readonly generatePhotoId?: () => string;
}
type GroupCaller = { readonly groupId: string; readonly callerUid: string };
export type UploadWishlistItemPhotoInput = GroupCaller & {
  readonly itemId: string;
  readonly rawImage: Buffer;
};
export type DeleteWishlistItemPhotoInput = GroupCaller & {
  readonly itemId: string;
  readonly photoId: string;
};
export type GetWishlistItemPhotoInput = GroupCaller & {
  readonly ownerUid: string;
  readonly photoId: string;
};

function parseDocId(value: string): string {
  const parsed = S.FirestoreDocIdSchema.safeParse(value);
  if (!parsed.success) throw E.validationError();
  return parsed.data;
}

function parsePhotoId(photoId: string): string {
  const parsed = S.WishlistPhotoIdSchema.safeParse(photoId);
  if (!parsed.success) throw E.notFoundError('errors.wishlistPhotoNotFound');
  return parsed.data;
}

export async function uploadWishlistItemPhoto(
  deps: UploadWishlistItemPhotoDeps,
  input: UploadWishlistItemPhotoInput,
): Promise<S.UploadWishlistItemPhotoResponse> {
  const [groupId, itemId] = [parseDocId(input.groupId), parseDocId(input.itemId)];
  const storage = deps.objectStorage;
  if (!storage) {
    throw new E.AppError(
      STATUS_SERVICE_UNAVAILABLE,
      'INTERNAL_ERROR',
      'errors.wishlistPhotoStorageNotConfigured',
    );
  }
  await deps.wishlistRepository.assertCanUploadWishlistItemPhoto(groupId, input.callerUid, itemId);
  if (input.rawImage.byteLength === 0) throw E.validationError('errors.wishlistPhotoInvalidImage');

  const norm = await deps.photoProcessor.normalizeWishlistPhoto(input.rawImage);
  const photoId = deps.generatePhotoId ? deps.generatePhotoId() : randomUUID();
  const path = `${WISHLIST_PHOTOS_STORAGE_PREFIX}${groupId}/${input.callerUid}/${photoId}${PHOTO_EXTENSION}`;
  await storage.putObject(path, norm.buffer, PHOTO_CONTENT_TYPE);
  try {
    const now = deps.clock?.now() ?? new Date();
    const p = { groupId, callerUid: input.callerUid, itemId, photoId, storagePath: path, now };
    const saved = await deps.wishlistRepository.addWishlistItemPhoto({
      ...p,
      width: norm.width,
      height: norm.height,
    });
    return assertResponseSchema(S.UploadWishlistItemPhotoResponseSchema, saved, 'upload photo');
  } catch (error: unknown) {
    await deleteStorageObjectBestEffort(storage, path, deps.logger);
    throw error;
  }
}

export async function deleteWishlistItemPhoto(
  deps: WishlistPhotoBaseDeps,
  input: DeleteWishlistItemPhotoInput,
): Promise<S.DeleteWishlistItemPhotoResponse> {
  const groupId = parseDocId(input.groupId);
  const itemId = parseDocId(input.itemId);
  const photoId = parsePhotoId(input.photoId);
  const now = deps.clock?.now() ?? new Date();
  const res = await deps.wishlistRepository.deleteWishlistItemPhoto({
    groupId,
    callerUid: input.callerUid,
    itemId,
    photoId,
    now,
  });
  await deleteStorageObjectBestEffort(deps.objectStorage, res.removedStoragePath, deps.logger);
  return assertResponseSchema(
    S.DeleteWishlistItemPhotoResponseSchema,
    { wishlist: res.wishlist },
    'delete photo',
  );
}

export async function getWishlistItemPhoto(
  deps: Pick<WishlistPhotoBaseDeps, 'wishlistRepository' | 'objectStorage'>,
  input: GetWishlistItemPhotoInput,
): Promise<Buffer> {
  const groupId = parseDocId(input.groupId);
  const ownerUid = parseDocId(input.ownerUid);
  const photoId = parsePhotoId(input.photoId);
  const path = await deps.wishlistRepository.getAuthorizedWishlistPhotoStoragePath({
    groupId,
    callerUid: input.callerUid,
    ownerUid,
    photoId,
  });
  if (!path || !deps.objectStorage) throw E.notFoundError('errors.wishlistPhotoNotFound');
  const bytes = await deps.objectStorage.getObject(path);
  if (!bytes) throw E.notFoundError('errors.wishlistPhotoNotFound');
  return bytes;
}
