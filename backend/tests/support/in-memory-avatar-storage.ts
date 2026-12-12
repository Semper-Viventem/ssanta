import type { AvatarStorage } from '../../src/ports/avatar-storage.js';

export interface StoredAvatarObject {
  readonly data: Buffer;
  readonly contentType: string;
}

export class InMemoryAvatarStorage implements AvatarStorage {
  public readonly objects = new Map<string, StoredAvatarObject>();
  public readonly putCalls: string[] = [];
  public readonly deleteCalls: string[] = [];
  public nextPutError: Error | null = null;
  public nextGetError: Error | null = null;
  public nextDeleteError: Error | null = null;

  public putObject(storagePath: string, data: Buffer, contentType: string): Promise<void> {
    this.putCalls.push(storagePath);
    if (this.nextPutError !== null) {
      const error = this.nextPutError;
      this.nextPutError = null;
      return Promise.reject(error);
    }
    this.objects.set(storagePath, { data: Buffer.from(data), contentType });
    return Promise.resolve();
  }

  public getObject(storagePath: string): Promise<Buffer | null> {
    if (this.nextGetError !== null) {
      const error = this.nextGetError;
      this.nextGetError = null;
      return Promise.reject(error);
    }
    const found = this.objects.get(storagePath);
    return Promise.resolve(found ? Buffer.from(found.data) : null);
  }

  public deleteObject(storagePath: string): Promise<void> {
    this.deleteCalls.push(storagePath);
    if (this.nextDeleteError !== null) {
      const error = this.nextDeleteError;
      this.nextDeleteError = null;
      return Promise.reject(error);
    }
    this.objects.delete(storagePath);
    return Promise.resolve();
  }
}
