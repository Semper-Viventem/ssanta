import type * as S from '@ssanta/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { GroupsApiClient } from '../adapters/groups-client';
import { resolveAuthErrorMessageKey } from './auth-error-keys';
import {
  wishlistPhotoCache,
  type WishlistPhotoBlobFetcher,
  type WishlistPhotoCache,
} from './wishlist-photo-cache';

export type WishlistApiClient = Pick<
  GroupsApiClient,
  | 'getGroupWishlists'
  | 'putMyWishlist'
  | 'uploadWishlistItemPhoto'
  | 'deleteWishlistItemPhoto'
  | 'fetchWishlistItemPhotoBlob'
>;
export type WishlistsLoadStatus = 'idle' | 'loading' | 'ready' | 'error';
export type WishlistSaveResult =
  | { readonly ok: true; readonly wishlist: S.OwnWishlist }
  | { readonly ok: false; readonly errorKey: S.I18nMessageKey };
export type WishlistPhotoUploadResult =
  | { readonly ok: true; readonly photo: S.WishlistItemPhoto; readonly wishlist: S.OwnWishlist }
  | { readonly ok: false; readonly errorKey: S.I18nMessageKey };
export interface WishlistPhotoUploadProgress {
  readonly current: number;
  readonly total: number;
}
export interface SaveWishlistWithPhotosParams {
  readonly input: S.PutMyWishlistRequestInput;
  readonly targetItemId: string | null;
  readonly pendingFiles: readonly File[];
  readonly onProgress?: (progress: WishlistPhotoUploadProgress | null) => void;
}
export type SaveWishlistWithPhotosResult =
  | { readonly ok: true; readonly wishlist: S.OwnWishlist; readonly itemId: string | null }
  | { readonly ok: false; readonly stage: 'save'; readonly errorKey: S.I18nMessageKey }
  | {
      readonly ok: false;
      readonly stage: 'upload';
      readonly wishlist: S.OwnWishlist;
      readonly itemId: string;
      readonly failedIndex: number;
      readonly errorKey: S.I18nMessageKey;
    };

export interface UseGroupWishlistsOptions {
  readonly groupId: string | null;
  readonly groupStatus: S.GroupStatus | null;
  readonly preArchiveStatus: S.PreArchiveGroupStatus | null;
  readonly isParticipating: boolean;
  readonly activeDrawId: string | null;
  readonly memberSyncKey: string;
  readonly groupsApiClient: WishlistApiClient;
  readonly photoCache?: WishlistPhotoCache;
  readonly onWishlistSaved?: (wishlist: S.OwnWishlist) => void;
  readonly onOwnWishlistSynced?: (hasWishlist: boolean) => void;
}

export interface GroupWishlistsState {
  readonly status: WishlistsLoadStatus;
  readonly ownWishlist: S.OwnWishlist | null;
  readonly otherWishlists: readonly S.OtherWishlist[];
  readonly isSaving: boolean;
  readonly errorKey: S.I18nMessageKey | null;
  readonly saveErrorKey: S.I18nMessageKey | null;
  readonly saveWishlist: (input: S.PutMyWishlistRequestInput) => Promise<WishlistSaveResult>;
  readonly saveWishlistWithPhotoUploads: (
    params: SaveWishlistWithPhotosParams,
  ) => Promise<SaveWishlistWithPhotosResult>;
  readonly uploadItemPhoto: (
    itemId: string,
    file: File | Blob,
  ) => Promise<WishlistPhotoUploadResult>;
  readonly deleteItemPhoto: (itemId: string, photoId: string) => Promise<WishlistSaveResult>;
  readonly fetchPhotoBlob: WishlistPhotoBlobFetcher;
  readonly photoCache: WishlistPhotoCache;
  readonly clearSaveError: () => void;
  readonly reload: () => void;
}

type Snap = Pick<GroupWishlistsState, 'status' | 'ownWishlist' | 'otherWishlists' | 'errorKey'>;
interface Refs {
  mounted: boolean;
  saving: boolean;
  pendingReload: boolean;
  hasLoaded: boolean;
  gen: number;
  gid: string | null;
  isParticipating: boolean;
  securityContextKey: string | null;
  req: number;
  ctrl: AbortController | null;
  ownWishlist: S.OwnWishlist | null;
  onSaved: ((wishlist: S.OwnWishlist) => void) | undefined;
  onSynced: ((hasWishlist: boolean) => void) | undefined;
}
interface MutationCtx {
  readonly gid: string;
  readonly client: WishlistApiClient;
  readonly cache: WishlistPhotoCache;
  readonly refs: { current: Refs };
  readonly setSnap: Dispatch<SetStateAction<Snap>>;
  readonly setIsSaving: Dispatch<SetStateAction<boolean>>;
  readonly setSaveErrorKey: Dispatch<SetStateAction<S.I18nMessageKey | null>>;
  readonly onDeferredReload: () => void;
}

const IDLE: Snap = { status: 'idle', ownWishlist: null, otherWishlists: [], errorKey: null };
const normalizeOwnWishlist = (w: S.OwnWishlist | null): S.OwnWishlist | null =>
  w !== null && w.items.length > 0 ? w : null;

function collectPhotoIds(w: S.OwnWishlist | null): Set<string> {
  const ids = new Set<string>();
  if (w) for (const item of w.items) for (const p of item.photos ?? []) ids.add(p.id);
  return ids;
}

function applyOwnUpdate(
  gid: string,
  wishlist: S.OwnWishlist,
  refs: { current: Refs },
  cache: WishlistPhotoCache,
  setSnap: Dispatch<SetStateAction<Snap>>,
): void {
  const prev = refs.current.ownWishlist;
  const next = normalizeOwnWishlist(wishlist);
  if (prev) {
    const nextIds = collectPhotoIds(next);
    const dropped = [...collectPhotoIds(prev)].filter((id) => !nextIds.has(id));
    if (dropped.length > 0) cache.evictPhotoIds(gid, prev.ownerUid, dropped);
  }
  refs.current.ownWishlist = next;
  setSnap((p) => ({ ...p, status: 'ready', ownWishlist: next, errorKey: null }));
}

function restoreAbortedLoadSnap(prev: Snap, hasLoaded: boolean): Snap {
  if (prev.status !== 'loading') return prev;
  return {
    ...prev,
    status: hasLoaded ? 'ready' : 'error',
    errorKey: hasLoaded ? null : 'wishlists.loadError',
  };
}

async function runLocked<T>(
  ctx: MutationCtx,
  body: (live: () => boolean, abortedList: boolean) => Promise<T>,
): Promise<T> {
  const { refs, setIsSaving, setSaveErrorKey, onDeferredReload } = ctx;
  const gen = refs.current.gen;
  const live = () => refs.current.mounted && refs.current.gen === gen;
  const abortedList = refs.current.ctrl !== null;
  refs.current.ctrl?.abort();
  refs.current.ctrl = null;
  refs.current.req += 1;
  refs.current.saving = true;
  setIsSaving(true);
  setSaveErrorKey(null);
  try {
    return await body(live, abortedList);
  } finally {
    if (live()) {
      refs.current.saving = false;
      setIsSaving(false);
      if (refs.current.pendingReload) {
        refs.current.pendingReload = false;
        onDeferredReload();
      }
    }
  }
}

async function runBatchPhotoSave(
  ctx: MutationCtx,
  params: SaveWishlistWithPhotosParams,
  live: () => boolean,
  abortedList: boolean,
): Promise<SaveWishlistWithPhotosResult> {
  const priorIds = new Set((ctx.refs.current.ownWishlist?.items ?? []).map((item) => item.id));
  let latest: S.OwnWishlist;
  try {
    latest = await ctx.client.putMyWishlist(ctx.gid, params.input);
  } catch (e: unknown) {
    const errorKey = resolveAuthErrorMessageKey(e, 'common.unexpectedError');
    if (live()) {
      ctx.setSaveErrorKey(errorKey);
      if (abortedList) {
        ctx.setSnap((p) => restoreAbortedLoadSnap(p, ctx.refs.current.hasLoaded));
      }
    }
    return { ok: false, stage: 'save', errorKey };
  }
  if (!live()) return { ok: false, stage: 'save', errorKey: 'common.unexpectedError' };
  applyOwnUpdate(ctx.gid, latest, ctx.refs, ctx.cache, ctx.setSnap);
  const itemId =
    params.targetItemId ?? latest.items.find((item) => !priorIds.has(item.id))?.id ?? null;
  if (params.pendingFiles.length === 0) {
    ctx.refs.current.onSaved?.(latest);
    return { ok: true, wishlist: latest, itemId };
  }
  if (itemId === null) {
    ctx.setSaveErrorKey('common.unexpectedError');
    ctx.refs.current.onSaved?.(latest);
    return { ok: false, stage: 'save', errorKey: 'common.unexpectedError' };
  }
  try {
    for (let i = 0; i < params.pendingFiles.length; i += 1) {
      const file = params.pendingFiles[i];
      if (!file) continue;
      params.onProgress?.({ current: i + 1, total: params.pendingFiles.length });
      try {
        const res = await ctx.client.uploadWishlistItemPhoto(ctx.gid, itemId, file);
        if (!live()) return { ok: false, stage: 'save', errorKey: 'common.unexpectedError' };
        latest = res.wishlist;
        applyOwnUpdate(ctx.gid, latest, ctx.refs, ctx.cache, ctx.setSnap);
      } catch (e: unknown) {
        const errorKey = resolveAuthErrorMessageKey(e, 'common.unexpectedError');
        if (live()) ctx.refs.current.onSaved?.(latest);
        return { ok: false, stage: 'upload', wishlist: latest, itemId, failedIndex: i, errorKey };
      }
    }
    if (live()) ctx.refs.current.onSaved?.(latest);
    return { ok: true, wishlist: latest, itemId };
  } finally {
    if (live()) params.onProgress?.(null);
  }
}

async function runSimpleMutation<T extends { readonly wishlist: S.OwnWishlist }>(
  ctx: MutationCtx,
  action: (activeGid: string) => Promise<T>,
  afterCommit?: (activeGid: string, res: T) => void,
): Promise<
  ({ readonly ok: true } & T) | { readonly ok: false; readonly errorKey: S.I18nMessageKey }
> {
  return runLocked(ctx, async (live, abortedList) => {
    try {
      const res = await action(ctx.gid);
      if (!live()) return { ok: false, errorKey: 'common.unexpectedError' };
      applyOwnUpdate(ctx.gid, res.wishlist, ctx.refs, ctx.cache, ctx.setSnap);
      afterCommit?.(ctx.gid, res);
      ctx.refs.current.onSaved?.(res.wishlist);
      return { ok: true, ...res };
    } catch (e: unknown) {
      const errorKey = resolveAuthErrorMessageKey(e, 'common.unexpectedError');
      if (live()) {
        ctx.setSaveErrorKey(errorKey);
        if (abortedList) {
          ctx.setSnap((p) => restoreAbortedLoadSnap(p, ctx.refs.current.hasLoaded));
        }
      }
      return { ok: false, errorKey };
    }
  });
}

function useWishlistSaveAction(
  gid: string | null,
  isParticipating: boolean,
  securityContextKey: string,
  client: WishlistApiClient,
  cache: WishlistPhotoCache,
  refs: { current: Refs },
  setSnap: Dispatch<SetStateAction<Snap>>,
  onDeferredReload: () => void,
) {
  const [isSaving, setIsSaving] = useState(false);
  const [saveErrorKey, setSaveErrorKey] = useState<S.I18nMessageKey | null>(null);
  useEffect(() => {
    setIsSaving(false);
    setSaveErrorKey(null);
  }, [securityContextKey]);

  const makeCtx = useCallback(
    (activeGid: string): MutationCtx => ({
      gid: activeGid,
      client,
      cache,
      refs,
      setSnap,
      setIsSaving,
      setSaveErrorKey,
      onDeferredReload,
    }),
    [cache, client, onDeferredReload, refs, setSnap],
  );

  const runSimple = useCallback(
    async <T extends { readonly wishlist: S.OwnWishlist }>(
      action: (activeGid: string) => Promise<T>,
      afterCommit?: (activeGid: string, res: T) => void,
    ) => {
      if (!gid || !isParticipating || refs.current.saving) {
        return { ok: false as const, errorKey: 'errors.conflict' as const };
      }
      return runSimpleMutation(makeCtx(gid), action, afterCommit);
    },
    [gid, isParticipating, makeCtx, refs],
  );

  const saveWishlist = useCallback(
    (input: S.PutMyWishlistRequestInput): Promise<WishlistSaveResult> =>
      runSimple(async (g) => ({ wishlist: await client.putMyWishlist(g, input) })),
    [client, runSimple],
  );
  const uploadItemPhoto = useCallback(
    (itemId: string, file: File | Blob): Promise<WishlistPhotoUploadResult> =>
      runSimple((g) => client.uploadWishlistItemPhoto(g, itemId, file)),
    [client, runSimple],
  );
  const deleteItemPhoto = useCallback(
    (itemId: string, photoId: string): Promise<WishlistSaveResult> =>
      runSimple(
        (g) => client.deleteWishlistItemPhoto(g, itemId, photoId),
        (g, res) => cache.evict(g, res.wishlist.ownerUid, photoId),
      ),
    [cache, client, runSimple],
  );
  const saveWishlistWithPhotoUploads = useCallback(
    async (params: SaveWishlistWithPhotosParams): Promise<SaveWishlistWithPhotosResult> => {
      if (!gid || !isParticipating || refs.current.saving) {
        return { ok: false, stage: 'save', errorKey: 'errors.conflict' };
      }
      const ctx = makeCtx(gid);
      return runLocked(ctx, (live, abortedList) =>
        runBatchPhotoSave(ctx, params, live, abortedList),
      );
    },
    [gid, isParticipating, makeCtx, refs],
  );
  const clearSaveError = useCallback(() => setSaveErrorKey(null), []);
  return {
    isSaving,
    saveErrorKey,
    saveWishlist,
    saveWishlistWithPhotoUploads,
    uploadItemPhoto,
    deleteItemPhoto,
    clearSaveError,
  };
}

function createInitialWishlistRefs(
  gid: string | null,
  isParticipating: boolean,
  onSaved: ((wishlist: S.OwnWishlist) => void) | undefined,
  onSynced: ((hasWishlist: boolean) => void) | undefined,
): Refs {
  return {
    mounted: true,
    saving: false,
    pendingReload: false,
    hasLoaded: false,
    gen: 0,
    gid,
    isParticipating,
    securityContextKey: null,
    req: 0,
    ctrl: null,
    ownWishlist: null,
    onSaved,
    onSynced,
  };
}

function useWishlistFetcher(
  gid: string | null,
  client: WishlistApiClient,
  refs: { current: Refs },
  setSnap: Dispatch<SetStateAction<Snap>>,
): (reset: boolean) => void {
  return useCallback(
    (reset: boolean): void => {
      if (!reset && refs.current.saving) {
        refs.current.pendingReload = true;
        return;
      }
      refs.current.ctrl?.abort();
      refs.current.ctrl = null;
      if (reset) {
        Object.assign(refs.current, {
          gen: refs.current.gen + 1,
          saving: false,
          pendingReload: false,
          hasLoaded: false,
          ownWishlist: null,
        });
      }
      if (!gid) {
        Object.assign(refs.current, {
          req: refs.current.req + 1,
          saving: false,
          pendingReload: false,
          hasLoaded: false,
          ownWishlist: null,
          ctrl: null,
        });
        return setSnap(IDLE);
      }
      const ctrl = (refs.current.ctrl = new AbortController());
      const req = ++refs.current.req;
      const live = () => refs.current.mounted && refs.current.req === req && !ctrl.signal.aborted;
      setSnap((prev) => ({ ...(reset ? IDLE : prev), status: 'loading', errorKey: null }));
      void client
        .getGroupWishlists(gid, ctrl.signal)
        .then((res) => {
          if (!live()) return;
          const normalized = normalizeOwnWishlist(res.ownWishlist);
          refs.current.hasLoaded = true;
          refs.current.ownWishlist = normalized;
          setSnap({
            status: 'ready',
            ownWishlist: normalized,
            otherWishlists: res.otherWishlists,
            errorKey: null,
          });
          refs.current.onSynced?.(normalized !== null);
        })
        .catch((e: unknown) => {
          if (!live()) return;
          setSnap((prev) => ({
            ...prev,
            status: 'error',
            errorKey: resolveAuthErrorMessageKey(e, 'wishlists.loadError'),
          }));
        })
        .finally(() => {
          if (refs.current.ctrl === ctrl) refs.current.ctrl = null;
        });
    },
    [client, gid, refs, setSnap],
  );
}

export function useGroupWishlists(o: UseGroupWishlistsOptions): GroupWishlistsState {
  const {
    groupId: gid,
    groupStatus,
    preArchiveStatus,
    isParticipating,
    activeDrawId,
    memberSyncKey,
    groupsApiClient: client,
    photoCache: cache = wishlistPhotoCache,
    onWishlistSaved,
    onOwnWishlistSynced,
  } = o;
  const [snap, setSnap] = useState<Snap>(IDLE);
  const refs = useRef<Refs>(
    createInitialWishlistRefs(gid, isParticipating, onWishlistSaved, onOwnWishlistSynced),
  );
  refs.current.onSaved = onWishlistSaved;
  refs.current.onSynced = onOwnWishlistSynced;
  if (refs.current.gid !== gid || refs.current.isParticipating !== isParticipating) {
    Object.assign(refs.current, {
      gid,
      isParticipating,
      gen: refs.current.gen + 1,
      saving: false,
      pendingReload: false,
      ownWishlist: null,
    });
  }

  const fetchList = useWishlistFetcher(gid, client, refs, setSnap);
  const securityContextKey = `${gid ?? ''}:${groupStatus ?? ''}:${preArchiveStatus ?? ''}:${activeDrawId ?? ''}:${isParticipating}`;
  useEffect(() => {
    refs.current.mounted = true;
    const contextChanged = refs.current.securityContextKey !== securityContextKey;
    refs.current.securityContextKey = securityContextKey;
    fetchList(contextChanged);
    return () => {
      refs.current.mounted = false;
      refs.current.pendingReload = false;
      refs.current.req += 1;
      refs.current.ctrl?.abort();
      refs.current.ctrl = null;
    };
  }, [fetchList, memberSyncKey, securityContextKey]);

  useEffect(() => () => cache.clear(), [cache, securityContextKey]);

  const reload = useCallback(() => fetchList(false), [fetchList]);
  const fetchPhotoBlob = useCallback<WishlistPhotoBlobFetcher>(
    (g, ownerUid, photoId, signal) =>
      client.fetchWishlistItemPhotoBlob(g, ownerUid, photoId, signal),
    [client],
  );
  const save = useWishlistSaveAction(
    gid,
    isParticipating,
    securityContextKey,
    client,
    cache,
    refs,
    setSnap,
    reload,
  );
  return { ...snap, ...save, fetchPhotoBlob, photoCache: cache, reload };
}
