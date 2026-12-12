import { describe, expect, it, vi } from 'vitest';
import {
  GcsAvatarStorage,
  type GcsAvatarBucket,
  type GcsAvatarFile,
} from '../src/adapters/gcs-avatar-storage.js';

function createMockBucket() {
  const save = vi.fn<GcsAvatarFile['save']>(() => Promise.resolve());
  const download = vi.fn<GcsAvatarFile['download']>(() =>
    Promise.resolve([Buffer.from('webp-bytes')]),
  );
  const del = vi.fn<GcsAvatarFile['delete']>(() => Promise.resolve());
  const file = vi.fn<GcsAvatarBucket['file']>(() => ({ save, download, delete: del }));
  return { bucket: { file } satisfies GcsAvatarBucket, file, save, download, del };
}

describe('GcsAvatarStorage', () => {
  it('writes non-resumable objects with private no-store cache control', async () => {
    const { bucket, file, save } = createMockBucket();
    const storage = new GcsAvatarStorage(bucket);
    const bytes = Buffer.from('normalized-webp');

    await storage.putObject('avatars/abc.webp', bytes, 'image/webp');

    expect(file).toHaveBeenCalledWith('avatars/abc.webp');
    expect(save).toHaveBeenCalledWith(bytes, {
      resumable: false,
      contentType: 'image/webp',
      metadata: { cacheControl: 'private, no-store' },
    });
  });

  it('destructures download tuple on hit and maps numeric or string 404 to null', async () => {
    const { bucket, download } = createMockBucket();
    const storage = new GcsAvatarStorage(bucket);

    const bytes = await storage.getObject('avatars/hit.webp');
    expect(bytes?.equals(Buffer.from('webp-bytes'))).toBe(true);

    download.mockRejectedValueOnce(Object.assign(new Error('No such object'), { code: 404 }));
    await expect(storage.getObject('avatars/missing-num.webp')).resolves.toBeNull();

    download.mockRejectedValueOnce(Object.assign(new Error('No such object'), { code: '404' }));
    await expect(storage.getObject('avatars/missing-str.webp')).resolves.toBeNull();

    download.mockRejectedValueOnce(Object.assign(new Error('Permission denied'), { code: 403 }));
    await expect(storage.getObject('avatars/forbidden.webp')).rejects.toThrow('Permission denied');
  });

  it('deletes with ignoreNotFound and swallows 404 while propagating unexpected errors', async () => {
    const { bucket, del } = createMockBucket();
    const storage = new GcsAvatarStorage(bucket);

    await storage.deleteObject('avatars/old.webp');
    expect(del).toHaveBeenCalledWith({ ignoreNotFound: true });

    del.mockRejectedValueOnce(Object.assign(new Error('Not found'), { code: 404 }));
    await expect(storage.deleteObject('avatars/missing-num.webp')).resolves.toBeUndefined();

    del.mockRejectedValueOnce(Object.assign(new Error('Not found'), { code: '404' }));
    await expect(storage.deleteObject('avatars/missing-str.webp')).resolves.toBeUndefined();

    del.mockRejectedValueOnce(Object.assign(new Error('Unavailable'), { code: 503 }));
    await expect(storage.deleteObject('avatars/boom.webp')).rejects.toThrow('Unavailable');
  });
});
