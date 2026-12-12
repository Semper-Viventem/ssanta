import type { AvatarStorage } from '../ports/avatar-storage.js';

export interface AvatarCleanupLogger {
  warn(obj: Readonly<Record<string, unknown>>, msg: string): void;
}

export async function deleteAvatarObjectBestEffort(
  avatarStorage: AvatarStorage | undefined,
  storagePath: string | null,
  logger?: AvatarCleanupLogger,
): Promise<void> {
  if (avatarStorage === undefined || storagePath === null) return;
  try {
    await avatarStorage.deleteObject(storagePath);
  } catch (error: unknown) {
    logger?.warn(
      { errorName: error instanceof Error ? error.name : 'UnknownError' },
      'Failed to delete stale avatar object from storage',
    );
  }
}
