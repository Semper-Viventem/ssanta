import type * as S from '@ssanta/shared';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '../src/adapters/http-client';
import { useGroupQa, type QaApiClient } from '../src/state/use-group-qa';
import {
  useGroupWishlists,
  type WishlistApiClient,
  type WishlistSaveResult,
} from '../src/state/use-group-wishlists';
import { useQaThreadMessages } from '../src/state/use-qa-thread-messages';

const TS1 = '2026-12-14T10:00:00.000Z';
const TS2 = '2026-12-14T10:01:00.000Z';
const TS3 = '2026-12-14T10:02:00.000Z';
const TS4 = '2026-12-14T10:03:00.000Z';

const OWN1: S.OwnWishlist = {
  ownerUid: 'u1',
  visibility: 'SANTA_ONLY',
  items: [
    {
      id: 'i1',
      title: 'Book',
      url: null,
      notes: null,
      approxPrice: 20,
      currency: 'USD',
      photos: [],
    },
  ],
  updatedAt: TS1,
};
const OWN2: S.OwnWishlist = {
  ownerUid: 'u1',
  visibility: 'EVERYONE',
  items: [
    {
      id: 'i2',
      title: 'Mug',
      url: null,
      notes: null,
      approxPrice: 15,
      currency: 'USD',
      photos: [],
    },
  ],
  updatedAt: TS2,
};
const OTHER: S.OtherWishlist = {
  owner: { uid: 'u2', displayName: 'Bob', adminLabel: null, avatarUrl: null },
  visibility: 'SANTA_ONLY',
  isAssignedGiftee: true,
  items: [
    {
      id: 'i3',
      title: 'Scarf',
      url: null,
      notes: null,
      approxPrice: null,
      currency: null,
      photos: [],
    },
  ],
  updatedAt: TS1,
};
const msg = (
  id: string,
  createdAt: string,
  senderRole: S.QaParticipantRole = 'SANTA',
): S.QaMessage => ({
  id,
  senderRole,
  isOwnMessage: senderRole === 'SANTA',
  body: `Body ${id}`,
  createdAt,
});
const THREADS_R1: S.ListQaThreadsResponse = {
  asSanta: {
    threadId: 't-s-1',
    role: 'SANTA',
    giftee: { uid: 'u2', displayName: 'Bob', adminLabel: null, avatarUrl: null },
    status: 'ACTIVE',
    lastMessageAt: TS1,
  },
  asGiftee: {
    threadId: 't-g-1',
    role: 'GIFTEE',
    counterpartAliasKey: 'qa.yourSecretSanta',
    status: 'ACTIVE',
    lastMessageAt: null,
  },
};
const THREADS_R2: S.ListQaThreadsResponse = {
  asSanta: {
    threadId: 't-s-2',
    role: 'SANTA',
    giftee: { uid: 'u3', displayName: 'Carol', adminLabel: null, avatarUrl: null },
    status: 'ACTIVE',
    lastMessageAt: null,
  },
  asGiftee: {
    threadId: 't-g-2',
    role: 'GIFTEE',
    counterpartAliasKey: 'qa.yourSecretSanta',
    status: 'ACTIVE',
    lastMessageAt: null,
  },
};
const ok = <T,>(v: T) => vi.fn(async () => v);
const PHOTO_STUBS: Pick<
  WishlistApiClient,
  'uploadWishlistItemPhoto' | 'deleteWishlistItemPhoto' | 'fetchWishlistItemPhotoBlob'
> = {
  uploadWishlistItemPhoto: vi.fn(),
  deleteWishlistItemPhoto: vi.fn(),
  fetchWishlistItemPhotoBlob: vi.fn(),
};

describe('useGroupWishlists', () => {
  it('re-fetches on memberSyncKey/activeDrawId, aborts stale list on save, and locks concurrent saves', async () => {
    let staleSignal: AbortSignal | undefined;
    let resolveStaleList: ((v: S.GetGroupWishlistsResponse) => void) | undefined;
    let resolveSave: ((v: S.OwnWishlist) => void) | undefined;
    const onSaved = vi.fn();
    const getGroupWishlists = vi
      .fn<WishlistApiClient['getGroupWishlists']>()
      .mockResolvedValueOnce({ ownWishlist: OWN1, otherWishlists: [OTHER] })
      .mockResolvedValueOnce({ ownWishlist: OWN1, otherWishlists: [] })
      .mockImplementationOnce(
        (_gid, signal) =>
          new Promise<S.GetGroupWishlistsResponse>((r) => {
            staleSignal = signal;
            resolveStaleList = r;
          }),
      );
    const putMyWishlist = vi.fn<WishlistApiClient['putMyWishlist']>(
      () => new Promise<S.OwnWishlist>((r) => (resolveSave = r)),
    );
    const client: WishlistApiClient = { getGroupWishlists, putMyWishlist, ...PHOTO_STUBS };

    const h = renderHook(
      (p: { sync: string; drawId: string | null }) =>
        useGroupWishlists({
          groupId: 'g1',
          groupStatus: 'DRAWN',
          preArchiveStatus: null,
          isParticipating: true,
          activeDrawId: p.drawId,
          memberSyncKey: p.sync,
          groupsApiClient: client,
          onWishlistSaved: onSaved,
        }),
      { initialProps: { sync: '4:4:u1,u2,u3,u4', drawId: 'd1' as string | null } },
    );

    await waitFor(() => expect(h.result.current.ownWishlist).toEqual(OWN1));
    expect(h.result.current.otherWishlists).toEqual([OTHER]);

    h.rerender({ sync: '3:3:u1,u2,u3', drawId: 'd1' });
    await waitFor(() => expect(getGroupWishlists).toHaveBeenCalledTimes(2));

    act(() => h.result.current.reload());
    expect(staleSignal?.aborted).toBe(false);

    let [p1, p2]: [Promise<WishlistSaveResult>?, Promise<WishlistSaveResult>?] = [];
    const req: S.PutMyWishlistRequestInput = { visibility: 'EVERYONE', items: [{ title: 'Mug' }] };
    act(
      () => ([p1, p2] = [h.result.current.saveWishlist(req), h.result.current.saveWishlist(req)]),
    );
    expect(staleSignal?.aborted).toBe(true);
    expect(putMyWishlist).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave?.(OWN2);
      expect(await Promise.all([p1, p2])).toEqual([
        { ok: true, wishlist: OWN2 },
        { ok: false, errorKey: 'errors.conflict' },
      ]);
    });
    expect(h.result.current.ownWishlist).toEqual(OWN2);
    expect(onSaved).toHaveBeenCalledWith(OWN2);

    await act(async () => {
      resolveStaleList?.({ ownWishlist: OWN1, otherWishlists: [OTHER] });
      await Promise.resolve();
    });
    expect(h.result.current.ownWishlist).toEqual(OWN2);
  });
});

describe('useGroupWishlists participation & errors', () => {
  it('rejects save for non-participating callers and captures save errors without clearing list', async () => {
    const err409 = new ApiClientError(409, 'GROUP_ARCHIVED', 'errors.groupArchived');
    const client: WishlistApiClient = {
      getGroupWishlists: ok({ ownWishlist: OWN1, otherWishlists: [] }),
      putMyWishlist: vi.fn().mockRejectedValue(err409),
      ...PHOTO_STUBS,
    };
    const hNon = renderHook(() =>
      useGroupWishlists({
        groupId: 'g1',
        groupStatus: 'OPEN',
        preArchiveStatus: null,
        isParticipating: false,
        activeDrawId: null,
        memberSyncKey: '2:1',
        groupsApiClient: client,
      }),
    );
    await waitFor(() => expect(hNon.result.current.status).toBe('ready'));
    expect(
      await act(() => hNon.result.current.saveWishlist({ visibility: 'SANTA_ONLY', items: [] })),
    ).toEqual({
      ok: false,
      errorKey: 'errors.conflict',
    });
    expect(client.putMyWishlist).not.toHaveBeenCalled();

    const hPart = renderHook(() =>
      useGroupWishlists({
        groupId: 'g1',
        groupStatus: 'DRAWN',
        preArchiveStatus: null,
        isParticipating: true,
        activeDrawId: 'd1',
        memberSyncKey: '3:3',
        groupsApiClient: client,
      }),
    );
    await waitFor(() => expect(hPart.result.current.ownWishlist).toEqual(OWN1));
    expect(
      await act(() => hPart.result.current.saveWishlist({ visibility: 'SANTA_ONLY', items: [] })),
    ).toEqual({
      ok: false,
      errorKey: 'errors.groupArchived',
    });
    expect(hPart.result.current.saveErrorKey).toBe('errors.groupArchived');
    expect(hPart.result.current.ownWishlist).toEqual(OWN1);
  });
});

describe('useGroupWishlists aborted-load recovery & security reset (H-1, M-4)', () => {
  it('restores status on failed saveWishlist after aborting in-flight reload or initial load (H-1)', async () => {
    const err409 = new ApiClientError(409, 'GROUP_ARCHIVED', 'errors.groupArchived');
    const getGroupWishlists = vi
      .fn<WishlistApiClient['getGroupWishlists']>()
      .mockResolvedValueOnce({ ownWishlist: OWN1, otherWishlists: [OTHER] })
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockImplementationOnce(() => new Promise(() => undefined));
    const putMyWishlist = vi.fn<WishlistApiClient['putMyWishlist']>().mockRejectedValue(err409);
    const client: WishlistApiClient = { getGroupWishlists, putMyWishlist, ...PHOTO_STUBS };

    const h = renderHook(
      (p: { gid: string }) =>
        useGroupWishlists({
          groupId: p.gid,
          groupStatus: 'DRAWN',
          preArchiveStatus: null,
          isParticipating: true,
          activeDrawId: 'd1',
          memberSyncKey: '3:3',
          groupsApiClient: client,
        }),
      { initialProps: { gid: 'g1' } },
    );
    await waitFor(() => expect(h.result.current.status).toBe('ready'));

    act(() => h.result.current.reload());
    expect(h.result.current.status).toBe('loading');
    const r1 = await act(() =>
      h.result.current.saveWishlist({ visibility: 'SANTA_ONLY', items: [] }),
    );
    expect(r1).toEqual({ ok: false, errorKey: 'errors.groupArchived' });
    expect(h.result.current.status).toBe('ready');
    expect(h.result.current.errorKey).toBeNull();

    h.rerender({ gid: 'g2' });
    expect(h.result.current.status).toBe('loading');
    const r2 = await act(() =>
      h.result.current.saveWishlist({ visibility: 'SANTA_ONLY', items: [] }),
    );
    expect(r2).toEqual({ ok: false, errorKey: 'errors.groupArchived' });
    expect(h.result.current.status).toBe('error');
    expect(h.result.current.errorKey).toBe('wishlists.loadError');
  });

  it('immediately clears stale SANTA_ONLY otherWishlists on DRAWN -> REDRAW_REQUIRED even if reload fails (M-4)', async () => {
    let rejectReload: ((e: unknown) => void) | undefined;
    const getGroupWishlists = vi
      .fn<WishlistApiClient['getGroupWishlists']>()
      .mockResolvedValueOnce({ ownWishlist: OWN1, otherWishlists: [OTHER] })
      .mockImplementationOnce(
        () =>
          new Promise<S.GetGroupWishlistsResponse>((_r, rej) => {
            rejectReload = rej;
          }),
      );
    const client: WishlistApiClient = {
      getGroupWishlists,
      putMyWishlist: ok(OWN1),
      ...PHOTO_STUBS,
    };

    const h = renderHook(
      (p: { status: S.GroupStatus; drawId: string | null }) =>
        useGroupWishlists({
          groupId: 'g1',
          groupStatus: p.status,
          preArchiveStatus: null,
          isParticipating: true,
          activeDrawId: p.drawId,
          memberSyncKey: '4:4',
          groupsApiClient: client,
        }),
      { initialProps: { status: 'DRAWN' as S.GroupStatus, drawId: 'd1' as string | null } },
    );
    await waitFor(() => expect(h.result.current.otherWishlists).toEqual([OTHER]));

    h.rerender({ status: 'REDRAW_REQUIRED', drawId: null });
    expect(h.result.current.status).toBe('loading');
    expect(h.result.current.otherWishlists).toEqual([]);
    expect(h.result.current.ownWishlist).toBeNull();

    await act(async () => {
      rejectReload?.(new Error('network'));
      await Promise.resolve();
    });
    expect(h.result.current.status).toBe('error');
    expect(h.result.current.otherWishlists).toEqual([]);
  });
});

describe('useGroupWishlists deferred reload & hard reset during save', () => {
  it('defers reload() and memberSyncKey refresh while saveWishlist PUT is in flight and runs after PUT settles', async () => {
    let resolveSave: ((v: S.OwnWishlist) => void) | undefined;
    const getGroupWishlists = vi
      .fn<WishlistApiClient['getGroupWishlists']>()
      .mockResolvedValueOnce({ ownWishlist: OWN1, otherWishlists: [OTHER] })
      .mockResolvedValueOnce({ ownWishlist: OWN2, otherWishlists: [] });
    const putMyWishlist = vi.fn<WishlistApiClient['putMyWishlist']>(
      () => new Promise<S.OwnWishlist>((r) => (resolveSave = r)),
    );
    const client: WishlistApiClient = { getGroupWishlists, putMyWishlist, ...PHOTO_STUBS };

    const h = renderHook(
      (p: { sync: string }) =>
        useGroupWishlists({
          groupId: 'g1',
          groupStatus: 'DRAWN',
          preArchiveStatus: null,
          isParticipating: true,
          activeDrawId: 'd1',
          memberSyncKey: p.sync,
          groupsApiClient: client,
        }),
      { initialProps: { sync: '4:4:u1,u2,u3,u4' } },
    );
    await waitFor(() => expect(h.result.current.ownWishlist).toEqual(OWN1));
    expect(getGroupWishlists).toHaveBeenCalledTimes(1);

    let savePromise: Promise<WishlistSaveResult> | undefined;
    act(() => {
      savePromise = h.result.current.saveWishlist({
        visibility: 'EVERYONE',
        items: [{ title: 'Mug' }],
      });
    });
    expect(h.result.current.isSaving).toBe(true);

    act(() => h.result.current.reload());
    h.rerender({ sync: '3:3:u1,u2,u3' });
    expect(getGroupWishlists).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave?.(OWN2);
      expect(await savePromise).toEqual({ ok: true, wishlist: OWN2 });
    });

    await waitFor(() => expect(getGroupWishlists).toHaveBeenCalledTimes(2));
    expect(h.result.current.ownWishlist).toEqual(OWN2);
    expect(h.result.current.otherWishlists).toEqual([]);
    expect(h.result.current.isSaving).toBe(false);
  });
});

describe('useGroupWishlists hard reset during in-flight save', () => {
  it('hard reset on DRAWN -> REDRAW_REQUIRED during in-flight save clears SANTA_ONLY wishlists and ignores stale PUT', async () => {
    let resolveSave: ((v: S.OwnWishlist) => void) | undefined;
    const onSaved = vi.fn();
    const getGroupWishlists = vi
      .fn<WishlistApiClient['getGroupWishlists']>()
      .mockResolvedValueOnce({ ownWishlist: OWN1, otherWishlists: [OTHER] })
      .mockResolvedValueOnce({ ownWishlist: OWN1, otherWishlists: [] });
    const putMyWishlist = vi.fn<WishlistApiClient['putMyWishlist']>(
      () => new Promise<S.OwnWishlist>((r) => (resolveSave = r)),
    );
    const client: WishlistApiClient = { getGroupWishlists, putMyWishlist, ...PHOTO_STUBS };

    const h = renderHook(
      (p: { status: S.GroupStatus; drawId: string | null }) =>
        useGroupWishlists({
          groupId: 'g1',
          groupStatus: p.status,
          preArchiveStatus: null,
          isParticipating: true,
          activeDrawId: p.drawId,
          memberSyncKey: '4:4',
          groupsApiClient: client,
          onWishlistSaved: onSaved,
        }),
      { initialProps: { status: 'DRAWN' as S.GroupStatus, drawId: 'd1' as string | null } },
    );
    await waitFor(() => expect(h.result.current.otherWishlists).toEqual([OTHER]));

    let savePromise: Promise<WishlistSaveResult> | undefined;
    act(() => {
      savePromise = h.result.current.saveWishlist({
        visibility: 'EVERYONE',
        items: [{ title: 'Mug' }],
      });
    });
    expect(h.result.current.isSaving).toBe(true);

    h.rerender({ status: 'REDRAW_REQUIRED', drawId: null });
    expect(h.result.current.otherWishlists).toEqual([]);
    expect(h.result.current.isSaving).toBe(false);
    await waitFor(() => expect(h.result.current.status).toBe('ready'));

    await act(async () => {
      resolveSave?.(OWN2);
      expect(await savePromise).toEqual({ ok: false, errorKey: 'common.unexpectedError' });
    });
    expect(h.result.current.ownWishlist).toEqual(OWN1);
    expect(h.result.current.otherWishlists).toEqual([]);
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe('useGroupWishlists empty-wishlist normalization & onOwnWishlistSynced (Feature 010)', () => {
  it('normalizes 0-item ownWishlist to null on both getGroupWishlists and putMyWishlist and fires callbacks', async () => {
    const emptyOwn: S.OwnWishlist = {
      ownerUid: 'u1',
      visibility: 'SANTA_ONLY',
      items: [],
      updatedAt: TS2,
    };
    const onSaved = vi.fn();
    const onSynced = vi.fn();
    const getGroupWishlists = vi
      .fn<WishlistApiClient['getGroupWishlists']>()
      .mockResolvedValueOnce({ ownWishlist: emptyOwn, otherWishlists: [] })
      .mockResolvedValueOnce({ ownWishlist: OWN1, otherWishlists: [] });
    const putMyWishlist = vi
      .fn<WishlistApiClient['putMyWishlist']>()
      .mockResolvedValueOnce(OWN1)
      .mockResolvedValueOnce(emptyOwn);
    const client: WishlistApiClient = { getGroupWishlists, putMyWishlist, ...PHOTO_STUBS };

    const h = renderHook(() =>
      useGroupWishlists({
        groupId: 'g1',
        groupStatus: 'OPEN',
        preArchiveStatus: null,
        isParticipating: true,
        activeDrawId: null,
        memberSyncKey: '2:2',
        groupsApiClient: client,
        onWishlistSaved: onSaved,
        onOwnWishlistSynced: onSynced,
      }),
    );

    await waitFor(() => expect(h.result.current.status).toBe('ready'));
    expect(h.result.current.ownWishlist).toBeNull();
    expect(onSynced).toHaveBeenCalledWith(false);

    const addRes = await act(() =>
      h.result.current.saveWishlist({ visibility: 'SANTA_ONLY', items: [{ title: 'Book' }] }),
    );
    expect(addRes).toEqual({ ok: true, wishlist: OWN1 });
    expect(h.result.current.ownWishlist).toEqual(OWN1);
    expect(onSaved).toHaveBeenLastCalledWith(OWN1);

    const clearRes = await act(() =>
      h.result.current.saveWishlist({ visibility: 'SANTA_ONLY', items: [] }),
    );
    expect(clearRes).toEqual({ ok: true, wishlist: emptyOwn });
    expect(h.result.current.ownWishlist).toBeNull();
    expect(onSaved).toHaveBeenLastCalledWith(emptyOwn);

    act(() => h.result.current.reload());
    await waitFor(() => expect(h.result.current.ownWishlist).toEqual(OWN1));
    expect(onSynced).toHaveBeenLastCalledWith(true);
  });
});

describe('useQaThreadMessages chronological merge (M-4)', () => {
  it('preserves nextCursor on sendMessage and merges loadMore pages deterministically without duplicates', async () => {
    const [m1, m2, m3, m4] = [msg('m1', TS1), msg('m2', TS2), msg('m3', TS3), msg('m4', TS4)];
    const listQaMessages = vi
      .fn<QaApiClient['listQaMessages']>()
      .mockResolvedValueOnce({
        threadId: 't-s-1',
        viewerRole: 'SANTA',
        status: 'ACTIVE',
        messages: [m1, m2],
        nextCursor: 'cur_page_2',
      })
      .mockResolvedValueOnce({
        threadId: 't-s-1',
        viewerRole: 'SANTA',
        status: 'ACTIVE',
        messages: [m3, m4],
        nextCursor: null,
      });
    const sendQaMessage = vi.fn<QaApiClient['sendQaMessage']>().mockResolvedValueOnce(m4);
    const onSent = vi.fn();
    const client = { listQaMessages, sendQaMessage };

    const h = renderHook(() =>
      useQaThreadMessages({
        groupId: 'g1',
        threadId: 't-s-1',
        groupsApiClient: client,
        onMessageSent: onSent,
      }),
    );
    await waitFor(() => expect(h.result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2']));
    expect(h.result.current.nextCursor).toBe('cur_page_2');

    const sent = await act(() => h.result.current.sendMessage('Body m4'));
    expect(sent).toEqual({ ok: true, message: m4 });
    expect(onSent).toHaveBeenCalledWith(m4);
    expect(h.result.current.nextCursor).toBe('cur_page_2');
    expect(h.result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm4']);

    await act(() => h.result.current.loadMore());
    expect(listQaMessages).toHaveBeenLastCalledWith(
      'g1',
      't-s-1',
      { cursor: 'cur_page_2' },
      expect.any(AbortSignal),
    );
    expect(h.result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(h.result.current.nextCursor).toBeNull();
  });

  it('aborts in-flight requests and resets cleanly when threadId changes', async () => {
    let firstSignal: AbortSignal | undefined;
    const listQaMessages = vi
      .fn<QaApiClient['listQaMessages']>()
      .mockImplementationOnce(
        (_g, _t, _q, signal) =>
          new Promise(() => {
            firstSignal = signal;
          }),
      )
      .mockResolvedValueOnce({
        threadId: 't-s-2',
        viewerRole: 'SANTA',
        status: 'ACTIVE',
        messages: [msg('m9', TS1)],
        nextCursor: null,
      });
    const client = { listQaMessages, sendQaMessage: ok(msg('m1', TS1)) };
    const h = renderHook(
      (p: { tid: string | null }) =>
        useQaThreadMessages({ groupId: 'g1', threadId: p.tid, groupsApiClient: client }),
      { initialProps: { tid: 't-s-1' as string | null } },
    );
    expect(firstSignal?.aborted).toBe(false);
    h.rerender({ tid: 't-s-2' });
    expect(firstSignal?.aborted).toBe(true);
    await waitFor(() => expect(h.result.current.messages.map((m) => m.id)).toEqual(['m9']));
    h.rerender({ tid: null });
    expect(h.result.current.status).toBe('idle');
    expect(h.result.current.messages).toEqual([]);
  });
});

describe('useQaThreadMessages recovery & error clearing (H-1, L-3)', () => {
  it('restores status on failed sendMessage after aborting refresh or initial load and clears errorKey on loadMore', async () => {
    const err429 = new ApiClientError(429, 'RATE_LIMITED', 'errors.rateLimited');
    let resolveLoadMore: ((v: S.ListQaMessagesResponse) => void) | undefined;
    const listQaMessages = vi
      .fn<QaApiClient['listQaMessages']>()
      .mockResolvedValueOnce({
        threadId: 't-s-1',
        viewerRole: 'SANTA',
        status: 'ACTIVE',
        messages: [msg('m1', TS1)],
        nextCursor: 'cur_2',
      })
      .mockRejectedValueOnce(new Error('page2-fail'))
      .mockImplementationOnce(
        () => new Promise<S.ListQaMessagesResponse>((r) => (resolveLoadMore = r)),
      )
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockImplementationOnce(() => new Promise(() => undefined));
    const sendQaMessage = vi.fn<QaApiClient['sendQaMessage']>().mockRejectedValue(err429);
    const client = { listQaMessages, sendQaMessage };

    const h = renderHook(
      (p: { tid: string }) =>
        useQaThreadMessages({ groupId: 'g1', threadId: p.tid, groupsApiClient: client }),
      { initialProps: { tid: 't-s-1' } },
    );
    await waitFor(() => expect(h.result.current.status).toBe('ready'));

    await act(() => h.result.current.loadMore());
    expect(h.result.current.errorKey).toBe('qa.loadError');
    act(() => {
      void h.result.current.loadMore();
    });
    expect(h.result.current.errorKey).toBeNull();
    await act(async () => {
      resolveLoadMore?.({
        threadId: 't-s-1',
        viewerRole: 'SANTA',
        status: 'ACTIVE',
        messages: [msg('m2', TS2)],
        nextCursor: null,
      });
      await Promise.resolve();
    });

    act(() => h.result.current.refresh());
    expect(h.result.current.status).toBe('loading');
    expect(await act(() => h.result.current.sendMessage('Hi'))).toEqual({
      ok: false,
      errorKey: 'errors.rateLimited',
    });
    expect(h.result.current.status).toBe('ready');
    expect(h.result.current.errorKey).toBeNull();

    h.rerender({ tid: 't-s-2' });
    expect(h.result.current.status).toBe('loading');
    expect(await act(() => h.result.current.sendMessage('Fast fail'))).toEqual({
      ok: false,
      errorKey: 'errors.rateLimited',
    });
    expect(h.result.current.status).toBe('error');
    expect(h.result.current.errorKey).toBe('qa.loadError');
  });
});

describe('useQaThreadMessages initial load fast-send recovery (H-1)', () => {
  it('recovers initial Q&A history via background merge after fast sendMessage aborts initial load (H-1)', async () => {
    const [m1, m2, m3] = [msg('m1', TS1), msg('m2', TS2), msg('m3', TS3)];
    let firstSignal: AbortSignal | undefined;
    const listQaMessages = vi
      .fn<QaApiClient['listQaMessages']>()
      .mockImplementationOnce(
        (_g, _t, _q, signal) =>
          new Promise(() => {
            firstSignal = signal;
          }),
      )
      .mockResolvedValueOnce({
        threadId: 't-s-1',
        viewerRole: 'SANTA',
        status: 'ACTIVE',
        messages: [m1, m2],
        nextCursor: null,
      });
    const sendQaMessage = vi.fn<QaApiClient['sendQaMessage']>().mockResolvedValueOnce(m3);
    const client = { listQaMessages, sendQaMessage };

    const h = renderHook(() =>
      useQaThreadMessages({ groupId: 'g1', threadId: 't-s-1', groupsApiClient: client }),
    );
    expect(h.result.current.status).toBe('loading');
    expect(await act(() => h.result.current.sendMessage('Body m3'))).toEqual({
      ok: true,
      message: m3,
    });
    expect(firstSignal?.aborted).toBe(true);
    await waitFor(() =>
      expect(h.result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']),
    );
    expect(h.result.current.status).toBe('ready');
    expect(listQaMessages).toHaveBeenCalledTimes(2);
  });
});

describe('useGroupQa gating & Re-Draw reset', () => {
  it('makes ZERO /qa/threads calls for non-participating Admin, OPEN, REDRAW_REQUIRED, and ARCHIVED-from-OPEN/REDRAW_REQUIRED', () => {
    const client: QaApiClient = {
      listQaThreads: ok(THREADS_R1),
      listQaMessages: ok({
        threadId: 't-s-1',
        viewerRole: 'SANTA',
        status: 'ACTIVE',
        messages: [],
        nextCursor: null,
      }),
      sendQaMessage: ok(msg('m1', TS1)),
    };
    const blockedCases: ReadonlyArray<
      readonly [S.GroupStatus, S.PreArchiveGroupStatus | null, boolean, string | null]
    > = [
      ['OPEN', null, true, null],
      ['REDRAW_REQUIRED', null, true, null],
      ['ARCHIVED', 'OPEN', true, null],
      ['ARCHIVED', 'REDRAW_REQUIRED', true, null],
      ['DRAWN', null, false, 'd1'],
      ['ARCHIVED', 'DRAWN', false, 'd1'],
    ];
    for (const [groupStatus, preArchiveStatus, isParticipating, activeDrawId] of blockedCases) {
      const { result, unmount } = renderHook(() =>
        useGroupQa({
          groupId: 'g1',
          groupStatus,
          preArchiveStatus,
          isParticipating,
          activeDrawId,
          groupsApiClient: client,
        }),
      );
      expect(result.current.status).toBe('idle');
      expect(result.current.asSanta).toBeNull();
      expect(result.current.asGiftee).toBeNull();
      unmount();
    }
    expect(client.listQaThreads).not.toHaveBeenCalled();
    expect(client.listQaMessages).not.toHaveBeenCalled();
  });
});

describe('useGroupQa Re-Draw & unarchive reload (M-5)', () => {
  it('loads dual threads in DRAWN, updates lastMessageAt on send, and resets/reloads on Re-Draw', async () => {
    const listQaThreads = vi
      .fn<QaApiClient['listQaThreads']>()
      .mockResolvedValueOnce(THREADS_R1)
      .mockResolvedValueOnce(THREADS_R2);
    const listQaMessages = vi
      .fn<QaApiClient['listQaMessages']>()
      .mockImplementation(async (_gid, tid) => ({
        threadId: tid,
        viewerRole: tid.startsWith('t-s') ? 'SANTA' : 'GIFTEE',
        status: 'ACTIVE',
        messages: tid === 't-s-1' ? [msg('m1', TS1)] : [],
        nextCursor: null,
      }));
    const sendQaMessage = vi
      .fn<QaApiClient['sendQaMessage']>()
      .mockResolvedValueOnce(msg('m2', TS2));
    const client: QaApiClient = { listQaThreads, listQaMessages, sendQaMessage };

    const h = renderHook(
      (p: { drawId: string | null; status: S.GroupStatus }) =>
        useGroupQa({
          groupId: 'g1',
          groupStatus: p.status,
          preArchiveStatus: null,
          isParticipating: true,
          activeDrawId: p.drawId,
          groupsApiClient: client,
        }),
      { initialProps: { drawId: 'd1' as string | null, status: 'DRAWN' as S.GroupStatus } },
    );

    await waitFor(() => expect(h.result.current.asSanta?.threadId).toBe('t-s-1'));
    await waitFor(() => expect(h.result.current.santaMessages.messages).toHaveLength(1));

    act(() => h.result.current.setActiveTab('GIFTEE'));
    expect(h.result.current.activeTab).toBe('GIFTEE');

    await act(() => h.result.current.santaMessages.sendMessage('Hi Bob'));
    expect(h.result.current.asSanta?.lastMessageAt).toBe(TS2);

    h.rerender({ drawId: 'd2', status: 'DRAWN' });
    expect(h.result.current.activeTab).toBe('SANTA');
    await waitFor(() => expect(h.result.current.asSanta?.threadId).toBe('t-s-2'));
    await waitFor(() => expect(h.result.current.santaMessages.messages).toEqual([]));

    h.rerender({ drawId: null, status: 'REDRAW_REQUIRED' });
    expect(h.result.current.status).toBe('idle');
    expect(h.result.current.asSanta).toBeNull();
  });
});

describe('useGroupQa unarchive reload (M-5)', () => {
  it('reloads threads and threadStatus on unarchive ARCHIVED-from-DRAWN -> DRAWN (M-5)', async () => {
    const archivedThreads: S.ListQaThreadsResponse = {
      asSanta: { ...THREADS_R1.asSanta!, status: 'ARCHIVED' },
      asGiftee: { ...THREADS_R1.asGiftee!, status: 'ARCHIVED' },
    };
    let archived = true;
    const listQaThreads = vi.fn<QaApiClient['listQaThreads']>(async () =>
      archived ? archivedThreads : THREADS_R1,
    );
    const listQaMessages = vi.fn<QaApiClient['listQaMessages']>(async (_gid, tid) => ({
      threadId: tid,
      viewerRole: tid.startsWith('t-s') ? 'SANTA' : 'GIFTEE',
      status: archived ? 'ARCHIVED' : 'ACTIVE',
      messages: [msg('m1', TS1)],
      nextCursor: null,
    }));
    const client: QaApiClient = {
      listQaThreads,
      listQaMessages,
      sendQaMessage: ok(msg('m2', TS2)),
    };

    const h = renderHook(
      (p: { status: S.GroupStatus; pre: S.PreArchiveGroupStatus | null }) =>
        useGroupQa({
          groupId: 'g1',
          groupStatus: p.status,
          preArchiveStatus: p.pre,
          isParticipating: true,
          activeDrawId: 'd1',
          groupsApiClient: client,
        }),
      {
        initialProps: {
          status: 'ARCHIVED' as S.GroupStatus,
          pre: 'DRAWN' as S.PreArchiveGroupStatus | null,
        },
      },
    );

    await waitFor(() => expect(h.result.current.asSanta?.status).toBe('ARCHIVED'));
    await waitFor(() => expect(h.result.current.santaMessages.threadStatus).toBe('ARCHIVED'));
    await waitFor(() => expect(h.result.current.gifteeMessages.threadStatus).toBe('ARCHIVED'));

    archived = false;
    h.rerender({ status: 'DRAWN', pre: null });

    await waitFor(() => expect(h.result.current.asSanta?.status).toBe('ACTIVE'));
    await waitFor(() => expect(h.result.current.asGiftee?.status).toBe('ACTIVE'));
    await waitFor(() => expect(h.result.current.santaMessages.threadStatus).toBe('ACTIVE'));
    await waitFor(() => expect(h.result.current.gifteeMessages.threadStatus).toBe('ACTIVE'));
  });
});
