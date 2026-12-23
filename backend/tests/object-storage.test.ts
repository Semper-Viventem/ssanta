import { describe, expect, it, vi } from 'vitest';
import {
  GcsObjectStorage,
  type GcsObjectBucket,
  type GcsObjectFile,
} from '../src/adapters/gcs-object-storage.js';
import { deleteAvatarObjectBestEffort } from '../src/application/avatar-storage-cleanup.js';
import {
  buildGroupWishlistPhotoPrefix,
  buildMemberWishlistPhotoPrefix,
  buildWishlistPhotoStoragePath,
  deleteStorageObjectBestEffort,
  deleteStorageObjectsBestEffort,
  deleteStoragePrefixBestEffort,
} from '../src/application/storage-cleanup.js';
import { assertValidWishlistPhotoDeletePrefix } from '../src/ports/object-storage.js';
import { InMemoryObjectStorage } from './support/in-memory-object-storage.js';

const BAD_PREFIXES = [
  '',
  'avatars/',
  'wishlist-photos/',
  'wishlist-photos/g1',
  '/wishlist-photos/g1/',
  'wishlist-photos//',
  'wishlist-photos/g1//',
  'wishlist-photos/../avatars/',
  'wishlist-photos/g1/../g2/',
] as const;

const errWithCode = (msg: string, code: number | string) => Object.assign(new Error(msg), { code });

function createMockBucket(withDeleteFiles = true) {
  const save = vi.fn<GcsObjectFile['save']>(() => Promise.resolve());
  const download = vi.fn<GcsObjectFile['download']>(() => Promise.resolve([Buffer.from('webp')]));
  const del = vi.fn<GcsObjectFile['delete']>(() => Promise.resolve());
  const file = vi.fn<GcsObjectBucket['file']>(() => ({ save, download, delete: del }));
  const deleteFiles = vi.fn<NonNullable<GcsObjectBucket['deleteFiles']>>(() => Promise.resolve());
  const bucket: GcsObjectBucket = withDeleteFiles ? { file, deleteFiles } : { file };
  return { bucket, file, save, download, del, deleteFiles };
}

describe('ObjectStorage and storage cleanup', () => {
  it('enforces scoped wishlist-photos deletePrefix guard in GcsObjectStorage', async () => {
    expect(() => assertValidWishlistPhotoDeletePrefix('wishlist-photos/g1/')).not.toThrow();
    expect(() => assertValidWishlistPhotoDeletePrefix('wishlist-photos/g1/u1/')).not.toThrow();
    const { bucket, file, save, download, del, deleteFiles } = createMockBucket();
    const storage = new GcsObjectStorage(bucket);
    await storage.putObject('wishlist-photos/g1/u1/p1.webp', Buffer.from('x'), 'image/webp');
    expect(file).toHaveBeenCalledWith('wishlist-photos/g1/u1/p1.webp');
    expect(save).toHaveBeenCalledOnce();
    expect((await storage.getObject('wishlist-photos/g1/u1/p1.webp'))?.toString()).toBe('webp');
    download.mockRejectedValueOnce(errWithCode('Missing', 404));
    await expect(storage.getObject('wishlist-photos/g1/u1/m.webp')).resolves.toBeNull();
    del.mockRejectedValueOnce(errWithCode('Missing', '404'));
    await expect(storage.deleteObject('wishlist-photos/g1/u1/p1.webp')).resolves.toBeUndefined();
    await storage.deletePrefix('wishlist-photos/g1/u1/');
    expect(deleteFiles).toHaveBeenCalledWith({ prefix: 'wishlist-photos/g1/u1/', force: true });
    deleteFiles.mockRejectedValueOnce(errWithCode('Missing', 404));
    await expect(storage.deletePrefix('wishlist-photos/g1/')).resolves.toBeUndefined();
    deleteFiles.mockRejectedValueOnce(errWithCode('Missing', '404'));
    await expect(storage.deletePrefix('wishlist-photos/g1/')).resolves.toBeUndefined();
    deleteFiles.mockRejectedValueOnce(errWithCode('Down', 503));
    await expect(storage.deletePrefix('wishlist-photos/g1/')).rejects.toThrow('Down');
    deleteFiles.mockClear();
    for (const bad of BAD_PREFIXES) await expect(storage.deletePrefix(bad)).rejects.toThrow();
    expect(deleteFiles).not.toHaveBeenCalled();
    await expect(
      new GcsObjectStorage(createMockBucket(false).bucket).deletePrefix('wishlist-photos/g1/'),
    ).rejects.toThrow();
  });

  it('scopes InMemoryObjectStorage deletePrefix and logs only errorName in cleanup helpers', async () => {
    expect([
      buildWishlistPhotoStoragePath('g1', 'u1', 'p1'),
      buildMemberWishlistPhotoPrefix('g1', 'u1'),
      buildGroupWishlistPhotoPrefix('g1'),
    ]).toEqual(['wishlist-photos/g1/u1/p1.webp', 'wishlist-photos/g1/u1/', 'wishlist-photos/g1/']);
    const storage = new InMemoryObjectStorage();
    await storage.putObject('avatars/a1.webp', Buffer.from('a'), 'image/webp');
    await storage.putObject('wishlist-photos/g1/u1/p1.webp', Buffer.from('1'), 'image/webp');
    await storage.putObject('wishlist-photos/g1/u2/p2.webp', Buffer.from('2'), 'image/webp');
    for (const bad of BAD_PREFIXES) await expect(storage.deletePrefix(bad)).rejects.toThrow();
    expect(storage.objects.size).toBe(3);
    await storage.deletePrefix('wishlist-photos/g1/u1/');
    expect([...storage.objects.keys()]).toEqual([
      'avatars/a1.webp',
      'wishlist-photos/g1/u2/p2.webp',
    ]);

    const warn = vi.fn();
    await deleteStorageObjectBestEffort(undefined, 'wishlist-photos/g1/u2/p2.webp', { warn });
    await deleteStorageObjectBestEffort(storage, null, { warn });
    await deleteAvatarObjectBestEffort(storage, null, { warn });
    storage.nextDeleteError = new TypeError('Sensitive path');
    await deleteStorageObjectsBestEffort(
      storage,
      ['wishlist-photos/g1/u2/p2.webp', 'wishlist-photos/g1/u2/p2.webp', 'avatars/a1.webp'],
      { warn },
    );
    expect(storage.objects.has('avatars/a1.webp')).toBe(false);
    storage.nextDeletePrefixError = new RangeError('Prefix fail');
    await deleteStoragePrefixBestEffort(storage, 'wishlist-photos/g1/', { warn });
    expect(warn.mock.calls.map((c) => c[0])).toEqual([
      { errorName: 'TypeError' },
      { errorName: 'RangeError' },
    ]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('wishlist-photos');
  });
});
