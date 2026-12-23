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
  readonly status: WishlistPhotoLoadStatus;
  readonly objectUrl: string | null;
  readonly blob: Blob | null;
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
  const cached =
    groupId && ownerUid && photoId ? cache.getCached(groupId, ownerUid, photoId) : null;
  const [state, setState] = useState<AsyncPhotoState | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    if (!groupId || !ownerUid || !photoId || !key) return;
    const hit = cache.getCached(groupId, ownerUid, photoId);
    if (hit) return setState({ key, status: 'ready', objectUrl: hit.objectUrl, blob: hit.blob });
    let active = true;
    void cache.load(groupId, ownerUid, photoId, fetchPhotoBlob).then(
      (e) => active && setState({ key, status: 'ready', objectUrl: e.objectUrl, blob: e.blob }),
      () => active && setState({ key, status: 'error', objectUrl: null, blob: null }),
    );
    return () => {
      active = false;
    };
  }, [cache, fetchPhotoBlob, groupId, key, ownerUid, photoId, retryTick]);

  const retry = useCallback(() => {
    if (groupId && ownerUid && photoId) cache.evict(groupId, ownerUid, photoId);
    setState(null);
    setRetryTick((n) => n + 1);
  }, [cache, groupId, ownerUid, photoId]);

  if (cached) return { status: 'ready', objectUrl: cached.objectUrl, blob: cached.blob, retry };
  if (state?.key === key) {
    return { status: state.status, objectUrl: state.objectUrl, blob: state.blob, retry };
  }
  return { status: 'loading', objectUrl: null, blob: null, retry };
}
