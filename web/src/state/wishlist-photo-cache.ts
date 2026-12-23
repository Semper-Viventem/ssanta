import { buildWishlistPhotoApiPath } from '@ssanta/shared';

export interface CachedWishlistPhoto {
  readonly blob: Blob;
  readonly objectUrl: string;
}

export type WishlistPhotoBlobFetcher = (
  groupId: string,
  ownerUid: string,
  photoId: string,
  signal?: AbortSignal,
) => Promise<Blob>;

interface InFlightEntry {
  promise: Promise<CachedWishlistPhoto>;
  cancelled: boolean;
}

export class WishlistPhotoCacheClearedError extends Error {
  constructor() {
    super('Wishlist photo cache cleared before fetch settled');
    this.name = 'WishlistPhotoCacheClearedError';
  }
}

export class WishlistPhotoCache {
  readonly #entries = new Map<string, CachedWishlistPhoto>();
  readonly #inFlight = new Map<string, InFlightEntry>();
  #generation = 0;

  get generation(): number {
    return this.#generation;
  }

  getCached(groupId: string, ownerUid: string, photoId: string): CachedWishlistPhoto | null {
    return this.#entries.get(buildWishlistPhotoApiPath(groupId, ownerUid, photoId)) ?? null;
  }

  load(
    groupId: string,
    ownerUid: string,
    photoId: string,
    fetcher: WishlistPhotoBlobFetcher,
  ): Promise<CachedWishlistPhoto> {
    const key = buildWishlistPhotoApiPath(groupId, ownerUid, photoId);
    const existing = this.#entries.get(key);
    if (existing) return Promise.resolve(existing);
    const pending = this.#inFlight.get(key);
    if (pending) return pending.promise;

    const gen = this.#generation;
    const rec: InFlightEntry = { cancelled: false, promise: undefined as never };
    let raw: Promise<Blob>;
    try {
      raw = fetcher(groupId, ownerUid, photoId);
    } catch (error: unknown) {
      return Promise.reject(
        error instanceof Error ? error : new Error('Failed to fetch wishlist photo'),
      );
    }
    const promise = raw.then((blob) => {
      if (gen !== this.#generation || rec.cancelled) throw new WishlistPhotoCacheClearedError();
      const hit = this.#entries.get(key);
      if (hit) return hit;
      const entry: CachedWishlistPhoto = { blob, objectUrl: URL.createObjectURL(blob) };
      this.#entries.set(key, entry);
      return entry;
    });
    rec.promise = promise;
    this.#inFlight.set(key, rec);
    const drop = (): void => {
      if (this.#inFlight.get(key) === rec) this.#inFlight.delete(key);
    };
    void promise.then(drop, drop);
    return promise;
  }

  evict(groupId: string, ownerUid: string, photoId: string): void {
    const key = buildWishlistPhotoApiPath(groupId, ownerUid, photoId);
    const pending = this.#inFlight.get(key);
    if (pending) {
      pending.cancelled = true;
      this.#inFlight.delete(key);
    }
    const existing = this.#entries.get(key);
    if (existing) {
      URL.revokeObjectURL(existing.objectUrl);
      this.#entries.delete(key);
    }
  }

  evictPhotoIds(groupId: string, ownerUid: string, photoIds: readonly string[]): void {
    for (const id of photoIds) this.evict(groupId, ownerUid, id);
  }

  clear(): void {
    this.#generation += 1;
    for (const pending of this.#inFlight.values()) pending.cancelled = true;
    this.#inFlight.clear();
    for (const entry of this.#entries.values()) URL.revokeObjectURL(entry.objectUrl);
    this.#entries.clear();
  }
}

export const wishlistPhotoCache = new WishlistPhotoCache();
