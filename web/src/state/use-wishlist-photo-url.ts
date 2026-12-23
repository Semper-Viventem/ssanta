import { buildWishlistPhotoApiPath } from '@ssanta/shared';
import { useCallback, useEffect, useState } from 'react';
import {
  wishlistPhotoCache,
  type WishlistPhotoBlobFetcher,
  type WishlistPhotoCache,
} from './wishlist-photo-cache';

export type WishlistPhotoLoadStatus = 'loading' | 'ready' | 'error';

export interface UseWishlistPhotoUrlOptions {
  readonly groupId: string | null;
  readonly ownerUid: string | null;
  readonly photoId: string | null;
  readonly fetchPhotoBlob: WishlistPhotoBlobFetcher;
  readonly cache?: WishlistPhotoCache;
}

export interface UseWishlistPhotoUrlResult {
  readonly status: WishlistPhotoLoadStatus;
  readonly objectUrl: string | null;
  readonly blob: Blob | null;
  readonly retry: () => void;
}

interface AsyncPhotoState {
  readonly key: string;
  readonly status: 'ready' | 'error';
  readonly gen: number;
}

export function useWishlistPhotoUrl({
  groupId,
  ownerUid,
  photoId,
  fetchPhotoBlob,
  cache = wishlistPhotoCache,
}: UseWishlistPhotoUrlOptions): UseWishlistPhotoUrlResult {
  const key =
    groupId && ownerUid && photoId ? buildWishlistPhotoApiPath(groupId, ownerUid, photoId) : null;
  const cacheGen = cache.generation;
  const cached =
    groupId && ownerUid && photoId ? cache.getCached(groupId, ownerUid, photoId) : null;
  const isCached = cached !== null;
  const [state, setState] = useState<AsyncPhotoState | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    if (!groupId || !ownerUid || !photoId || !key) return;
    const startGen = cache.generation;
    if (cache.getCached(groupId, ownerUid, photoId)) {
      setState((prev) =>
        prev?.key === key && prev.status === 'ready' && prev.gen === startGen
          ? prev
          : { key, status: 'ready', gen: startGen },
      );
      return;
    }
    let active = true;
    void cache.load(groupId, ownerUid, photoId, fetchPhotoBlob).then(
      () => {
        if (active && cache.generation === startGen) {
          setState({ key, status: 'ready', gen: startGen });
        }
      },
      () => {
        if (active && cache.generation === startGen) {
          setState({ key, status: 'error', gen: startGen });
        }
      },
    );
    return () => {
      active = false;
    };
  }, [cache, cacheGen, fetchPhotoBlob, groupId, isCached, key, ownerUid, photoId, retryTick]);

  const retry = useCallback(() => {
    if (groupId && ownerUid && photoId) cache.evict(groupId, ownerUid, photoId);
    setState(null);
    setRetryTick((n) => n + 1);
  }, [cache, groupId, ownerUid, photoId]);

  if (cached) return { status: 'ready', objectUrl: cached.objectUrl, blob: cached.blob, retry };
  if (state?.key === key && state.status === 'error' && state.gen === cacheGen) {
    return { status: 'error', objectUrl: null, blob: null, retry };
  }
  return { status: 'loading', objectUrl: null, blob: null, retry };
}
