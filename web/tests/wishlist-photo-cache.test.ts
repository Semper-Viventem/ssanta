import type * as S from '@ssanta/shared';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeApiClient } from '../src/adapters/api-client';
import type { AuthClient, AuthSessionUser } from '../src/adapters/firebase-auth';
import { ApiClientError } from '../src/adapters/http-client';
import { AuthProvider, useAuth } from '../src/state/AuthContext';
import {
  useGroupWishlists,
  type WishlistApiClient,
  type WishlistPhotoUploadProgress,
} from '../src/state/use-group-wishlists';
import { useWishlistPhotoUrl } from '../src/state/use-wishlist-photo-url';
import {
  WishlistPhotoCache,
  WishlistPhotoCacheClearedError,
  wishlistPhotoCache,
} from '../src/state/wishlist-photo-cache';

const P1 = '123e4567-e89b-42d3-a456-426614174000';
const P2 = '223e4567-e89b-42d3-a456-426614174000';
const TS = '2026-12-15T10:00:00.000Z';
const PHOTO1: S.WishlistItemPhoto = { id: P1, width: 800, height: 600 };
const PHOTO2: S.WishlistItemPhoto = { id: P2, width: 1000, height: 750 };
const makeBlob = (tag: string): Blob => new Blob([tag], { type: 'image/webp' });
const makeOwn = (photos: readonly S.WishlistItemPhoto[]): S.OwnWishlist => ({
  ownerUid: 'u1',
  visibility: 'SANTA_ONLY',
  items: [
    {
      id: 'i1',
      title: 'Kettle',
      url: null,
      notes: null,
      approxPrice: null,
      currency: null,
      photos: [...photos],
    },
  ],
  updatedAt: TS,
});

let seq = 0;
let createSpy: ReturnType<typeof vi.fn>;
let revokeSpy: ReturnType<typeof vi.fn>;
const origCreate = URL.createObjectURL;
const origRevoke = URL.revokeObjectURL;

beforeEach(() => {
  seq = 0;
  createSpy = vi.fn(() => `blob:photo-${++seq}`);
  revokeSpy = vi.fn();
  URL.createObjectURL = createSpy as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = revokeSpy as unknown as typeof URL.revokeObjectURL;
});

afterEach(() => {
  cleanup();
  wishlistPhotoCache.clear();
  URL.createObjectURL = origCreate;
  URL.revokeObjectURL = origRevoke;
});

describe('WishlistPhotoCache', () => {
  it('caches blobs, deduplicates concurrent fetches, revokes on evict/clear, and does not cache errors', async () => {
    const cache = new WishlistPhotoCache();
    let resolveFetch!: (b: Blob) => void;
    const fetcher = vi
      .fn<() => Promise<Blob>>()
      .mockImplementationOnce(() => new Promise((r) => (resolveFetch = r)))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(makeBlob('retry'));

    const [a, b] = [cache.load('g1', 'u1', P1, fetcher), cache.load('g1', 'u1', P1, fetcher)];
    expect(fetcher).toHaveBeenCalledTimes(1);
    resolveFetch(makeBlob('p1'));
    const [resA, resB] = await Promise.all([a, b]);
    expect(resA).toBe(resB);
    expect(resA.objectUrl).toBe('blob:photo-1');
    expect(await cache.load('g1', 'u1', P1, fetcher)).toBe(resA);
    expect(fetcher).toHaveBeenCalledTimes(1);

    cache.evictPhotoIds('g1', 'u1', [P1]);
    expect(revokeSpy).toHaveBeenCalledWith('blob:photo-1');
    expect(cache.getCached('g1', 'u1', P1)).toBeNull();

    await expect(cache.load('g1', 'u1', P2, fetcher)).rejects.toThrow('network');
    expect(cache.getCached('g1', 'u1', P2)).toBeNull();
    const retryHit = await cache.load('g1', 'u1', P2, fetcher);
    expect(retryHit.objectUrl).toBe('blob:photo-2');
    cache.clear();
    expect(revokeSpy).toHaveBeenCalledWith('blob:photo-2');
    expect(cache.generation).toBe(1);
  });

  it('discards late in-flight fetches after clear() without allocating object URLs', async () => {
    const cache = new WishlistPhotoCache();
    let resolveLate!: (b: Blob) => void;
    const fetcher = vi.fn(() => new Promise<Blob>((r) => (resolveLate = r)));

    const pending = cache.load('g1', 'u1', P1, fetcher);
    cache.clear();
    resolveLate(makeBlob('late'));
    await expect(pending).rejects.toBeInstanceOf(WishlistPhotoCacheClearedError);
    expect(createSpy).not.toHaveBeenCalled();
    expect(cache.getCached('g1', 'u1', P1)).toBeNull();
  });

  it('discards late in-flight fetches after evict() without allocating object URLs', async () => {
    const cache = new WishlistPhotoCache();
    let resolveLate!: (b: Blob) => void;
    const fetcher = vi.fn(() => new Promise<Blob>((r) => (resolveLate = r)));

    const pending = cache.load('g1', 'u1', P1, fetcher);
    cache.evict('g1', 'u1', P1);
    resolveLate(makeBlob('late-evict'));
    await expect(pending).rejects.toBeInstanceOf(WishlistPhotoCacheClearedError);
    expect(createSpy).not.toHaveBeenCalled();
    expect(cache.getCached('g1', 'u1', P1)).toBeNull();
  });
});

describe('useWishlistPhotoUrl & AuthProvider cleanup', () => {
  it('loads, surfaces errors, retries via hook, and clears global cache on sign-out & UID switch', async () => {
    const cache = new WishlistPhotoCache();
    const fetchPhotoBlob = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(makeBlob('ok'));
    const h = renderHook(() =>
      useWishlistPhotoUrl({ groupId: 'g1', ownerUid: 'u1', photoId: P1, fetchPhotoBlob, cache }),
    );
    await waitFor(() => expect(h.result.current.status).toBe('error'));
    act(() => h.result.current.retry());
    await waitFor(() => expect(h.result.current.status).toBe('ready'));
    expect(h.result.current.objectUrl).toBe('blob:photo-1');

    let listener: ((u: AuthSessionUser | null) => void) | null = null;
    const authClient: AuthClient = {
      onAuthStateChanged: (cb) => ((listener = cb), () => (listener = null)),
      signInWithGoogle: vi.fn(),
      signInWithEmail: vi.fn(),
      registerWithEmail: vi.fn(),
      sendVerificationEmail: vi.fn(),
      sendPasswordReset: vi.fn(),
      reloadCurrentUser: vi.fn(),
      getIdToken: vi.fn(async () => 'tok'),
      signOut: vi.fn(async () => undefined),
    };
    const meClient: MeApiClient = {
      getMyProfile: vi.fn(async () => ({
        uid: 'u1',
        email: 'a@b.co',
        emailVerified: true,
        displayName: 'Alice',
        avatarUrl: null,
        locale: 'en' as const,
        notificationPrefs: { wishlistUpdates: true, anonymousQa: true },
        createdAt: TS,
        updatedAt: TS,
      })),
      updateMyProfile: vi.fn(),
      uploadMyAvatar: vi.fn(),
      deleteMyAvatar: vi.fn(),
    };
    const wrapper = ({ children }: { readonly children: ReactNode }) =>
      createElement(AuthProvider, { authClient, meClient, children });
    const authHook = renderHook(() => useAuth(), { wrapper });
    act(() =>
      listener?.({ uid: 'u1', email: 'a@b.co', emailVerified: true, displayName: 'Alice' }),
    );
    await wishlistPhotoCache.load('g1', 'u1', P1, async () => makeBlob('u1'));
    expect(wishlistPhotoCache.getCached('g1', 'u1', P1)).not.toBeNull();
    act(() => listener?.({ uid: 'u2', email: 'b@b.co', emailVerified: true, displayName: 'Bob' }));
    expect(wishlistPhotoCache.getCached('g1', 'u1', P1)).toBeNull();
    await wishlistPhotoCache.load('g1', 'u2', P2, async () => makeBlob('u2'));
    await act(async () => authHook.result.current.signOut());
    expect(wishlistPhotoCache.getCached('g1', 'u2', P2)).toBeNull();
  });
});

describe('useWishlistPhotoUrl cache eviction & clear safety', () => {
  it('never returns a revoked objectUrl after cache.evict() or cache.clear() and re-fetches while mounted', async () => {
    const cache = new WishlistPhotoCache();
    const resolvers: Array<(b: Blob) => void> = [];
    const fetchPhotoBlob = vi.fn(() => new Promise<Blob>((resolve) => resolvers.push(resolve)));
    const h = renderHook(() =>
      useWishlistPhotoUrl({ groupId: 'g1', ownerUid: 'u1', photoId: P1, fetchPhotoBlob, cache }),
    );
    expect(h.result.current.status).toBe('loading');
    expect(h.result.current.objectUrl).toBeNull();

    act(() => resolvers[0]?.(makeBlob('v1')));
    await waitFor(() => expect(h.result.current.status).toBe('ready'));
    expect(h.result.current.objectUrl).toBe('blob:photo-1');

    act(() => {
      cache.evict('g1', 'u1', P1);
      h.rerender();
    });
    expect(revokeSpy).toHaveBeenCalledWith('blob:photo-1');
    expect(h.result.current.objectUrl).toBeNull();
    expect(h.result.current.status).toBe('loading');

    await waitFor(() => expect(fetchPhotoBlob).toHaveBeenCalledTimes(2));
    act(() => resolvers[1]?.(makeBlob('v2')));
    await waitFor(() => expect(h.result.current.status).toBe('ready'));
    expect(h.result.current.objectUrl).toBe('blob:photo-2');
    expect(revokeSpy).not.toHaveBeenCalledWith('blob:photo-2');

    act(() => {
      cache.clear();
      h.rerender();
    });
    expect(revokeSpy).toHaveBeenCalledWith('blob:photo-2');
    expect(h.result.current.objectUrl).toBeNull();
    expect(h.result.current.status).toBe('loading');

    await waitFor(() => expect(fetchPhotoBlob).toHaveBeenCalledTimes(3));
    act(() => resolvers[2]?.(makeBlob('v3')));
    await waitFor(() => expect(h.result.current.status).toBe('ready'));
    expect(h.result.current.objectUrl).toBe('blob:photo-3');
    expect(revokeSpy).not.toHaveBeenCalledWith('blob:photo-3');
  });
});

describe('useGroupWishlists batch photo mutations & cache lifecycle', () => {
  it('holds lock across PUT + sequential uploads, defers reload, handles partial failure, and evicts/clears cache', async () => {
    const cache = new WishlistPhotoCache();
    let resolveUpload1!: (r: S.UploadWishlistItemPhotoResponse) => void;
    const getGroupWishlists = vi
      .fn<WishlistApiClient['getGroupWishlists']>()
      .mockResolvedValueOnce({ ownWishlist: makeOwn([PHOTO1]), otherWishlists: [] })
      .mockResolvedValueOnce({ ownWishlist: makeOwn([PHOTO2]), otherWishlists: [] })
      .mockResolvedValue({ ownWishlist: null, otherWishlists: [] });
    const putMyWishlist = vi
      .fn<WishlistApiClient['putMyWishlist']>()
      .mockResolvedValue(makeOwn([]));
    const uploadWishlistItemPhoto = vi
      .fn<WishlistApiClient['uploadWishlistItemPhoto']>()
      .mockImplementationOnce(() => new Promise((r) => (resolveUpload1 = r)))
      .mockRejectedValueOnce(
        new ApiClientError(413, 'PAYLOAD_TOO_LARGE', 'errors.wishlistPhotoTooLarge'),
      );
    const deleteWishlistItemPhoto = vi
      .fn<WishlistApiClient['deleteWishlistItemPhoto']>()
      .mockResolvedValue({ wishlist: makeOwn([]) });
    const client: WishlistApiClient = {
      getGroupWishlists,
      putMyWishlist,
      uploadWishlistItemPhoto,
      deleteWishlistItemPhoto,
      fetchWishlistItemPhotoBlob: vi.fn(async () => makeBlob('b')),
    };

    const h = renderHook(
      (p: { gid: string }) =>
        useGroupWishlists({
          groupId: p.gid,
          groupStatus: 'DRAWN',
          preArchiveStatus: null,
          isParticipating: true,
          activeDrawId: 'd1',
          memberSyncKey: '2:2',
          groupsApiClient: client,
          photoCache: cache,
        }),
      { initialProps: { gid: 'g1' } },
    );
    await waitFor(() => expect(h.result.current.status).toBe('ready'));
    await cache.load('g1', 'u1', P1, client.fetchWishlistItemPhotoBlob);

    const progressLog: Array<WishlistPhotoUploadProgress | null> = [];
    const files = [
      new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' }),
      new File([new Uint8Array([2])], 'b.jpg', { type: 'image/jpeg' }),
    ];
    let batchPromise!: ReturnType<typeof h.result.current.saveWishlistWithPhotoUploads>;
    act(() => {
      batchPromise = h.result.current.saveWishlistWithPhotoUploads({
        input: { visibility: 'SANTA_ONLY', items: [{ id: 'i1', title: 'Kettle', photoIds: [] }] },
        targetItemId: 'i1',
        pendingFiles: files,
        onProgress: (pr) => progressLog.push(pr),
      });
    });
    await waitFor(() => expect(uploadWishlistItemPhoto).toHaveBeenCalledTimes(1));
    expect(cache.getCached('g1', 'u1', P1)).toBeNull();
    act(() => h.result.current.reload());
    expect(getGroupWishlists).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveUpload1({ photo: PHOTO2, wishlist: makeOwn([PHOTO2]) });
      expect(await batchPromise).toEqual({
        ok: false,
        stage: 'upload',
        wishlist: makeOwn([PHOTO2]),
        itemId: 'i1',
        failedIndex: 1,
        errorKey: 'errors.wishlistPhotoTooLarge',
      });
    });
    expect(progressLog).toEqual([{ current: 1, total: 2 }, { current: 2, total: 2 }, null]);
    await waitFor(() => expect(getGroupWishlists).toHaveBeenCalledTimes(2));

    await cache.load('g1', 'u1', P2, client.fetchWishlistItemPhotoBlob);
    await act(() => h.result.current.deleteItemPhoto('i1', P2));
    expect(cache.getCached('g1', 'u1', P2)).toBeNull();

    await cache.load('g1', 'u1', P1, client.fetchWishlistItemPhotoBlob);
    h.rerender({ gid: 'g2' });
    expect(cache.getCached('g1', 'u1', P1)).toBeNull();
    await cache.load('g2', 'u1', P1, client.fetchWishlistItemPhotoBlob);
    h.unmount();
    expect(cache.getCached('g2', 'u1', P1)).toBeNull();
  });
});
