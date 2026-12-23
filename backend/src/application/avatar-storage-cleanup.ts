import type { AvatarStorage } from '../ports/avatar-storage.js';
import { deleteStorageObjectBestEffort, type StorageCleanupLogger } from './storage-cleanup.js';

export type AvatarCleanupLogger = StorageCleanupLogger;

export async function deleteAvatarObjectBestEffort(
  avatarStorage: AvatarStorage | undefined,
  storagePath: string | null,
  logger?: AvatarCleanupLogger,
): Promise<void> {
  await deleteStorageObjectBestEffort(avatarStorage, storagePath, logger);
}
