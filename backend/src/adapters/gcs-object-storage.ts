import {
  assertValidWishlistPhotoDeletePrefix,
  type ObjectStorage,
} from '../ports/object-storage.js';

const GCS_NOT_FOUND_NUMERIC_CODE = 404;
const GCS_NOT_FOUND_STRING_CODE = '404';
const STORAGE_OBJECT_CACHE_CONTROL = 'private, no-store';

export interface GcsObjectFile {
  save(
    data: Buffer,
    options?: {
      readonly resumable?: boolean;
      readonly contentType?: string;
      readonly metadata?: { readonly cacheControl?: string };
    },
  ): Promise<void>;
  download(): Promise<[Buffer]>;
  delete(options?: { readonly ignoreNotFound?: boolean }): Promise<unknown>;
}

export interface GcsObjectBucket {
  file(name: string): GcsObjectFile;
  deleteFiles?(options: { readonly prefix: string; readonly force?: boolean }): Promise<unknown>;
}

function isGcsNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return code === GCS_NOT_FOUND_NUMERIC_CODE || code === GCS_NOT_FOUND_STRING_CODE;
}

export class GcsObjectStorage implements ObjectStorage {
  public constructor(private readonly bucket: GcsObjectBucket) {}

  public async putObject(storagePath: string, data: Buffer, contentType: string): Promise<void> {
    await this.bucket.file(storagePath).save(data, {
      resumable: false,
      contentType,
      metadata: { cacheControl: STORAGE_OBJECT_CACHE_CONTROL },
    });
  }

  public async getObject(storagePath: string): Promise<Buffer | null> {
    try {
      const [bytes] = await this.bucket.file(storagePath).download();
      return bytes;
    } catch (error: unknown) {
      if (isGcsNotFoundError(error)) return null;
      throw error;
    }
  }

  public async deleteObject(storagePath: string): Promise<void> {
    try {
      await this.bucket.file(storagePath).delete({ ignoreNotFound: true });
    } catch (error: unknown) {
      if (isGcsNotFoundError(error)) return;
      throw error;
    }
  }

  public async deletePrefix(prefix: string): Promise<void> {
    assertValidWishlistPhotoDeletePrefix(prefix);
    if (this.bucket.deleteFiles === undefined) {
      throw new Error('GCS bucket does not support deleteFiles');
    }
    try {
      await this.bucket.deleteFiles({ prefix, force: true });
    } catch (error: unknown) {
      if (isGcsNotFoundError(error)) return;
      throw error;
    }
  }
}
