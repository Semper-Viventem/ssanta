import type * as S from '@ssanta/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { GroupsApiClient } from '../adapters/groups-client';
import { resolveAuthErrorMessageKey } from './auth-error-keys';

export type WishlistApiClient = Pick<GroupsApiClient, 'getGroupWishlists' | 'putMyWishlist'>;
export type WishlistsLoadStatus = 'idle' | 'loading' | 'ready' | 'error';
export type WishlistSaveResult =
  | { readonly ok: true; readonly wishlist: S.OwnWishlist }
  | { readonly ok: false; readonly errorKey: S.I18nMessageKey };

export interface UseGroupWishlistsOptions {
  readonly groupId: string | null;
  readonly groupStatus: S.GroupStatus | null;
  readonly preArchiveStatus: S.PreArchiveGroupStatus | null;
  readonly isParticipating: boolean;
  readonly activeDrawId: string | null;
  readonly memberSyncKey: string;
  readonly groupsApiClient: WishlistApiClient;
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
  onSaved: ((wishlist: S.OwnWishlist) => void) | undefined;
  onSynced: ((hasWishlist: boolean) => void) | undefined;
}

const IDLE: Snap = { status: 'idle', ownWishlist: null, otherWishlists: [], errorKey: null };

function normalizeOwnWishlist(w: S.OwnWishlist | null): S.OwnWishlist | null {
  return w !== null && w.items.length > 0 ? w : null;
}

function restoreAbortedLoadSnap(prev: Snap, hasLoaded: boolean): Snap {
  if (prev.status !== 'loading') return prev;
  return {
    ...prev,
    status: hasLoaded ? 'ready' : 'error',
    errorKey: hasLoaded ? null : 'wishlists.loadError',
  };
}

function useWishlistSaveAction(
  gid: string | null,
  isParticipating: boolean,
  securityContextKey: string,
  client: WishlistApiClient,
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

  const saveWishlist = useCallback(
    async (input: S.PutMyWishlistRequestInput): Promise<WishlistSaveResult> => {
      if (!gid || !isParticipating || refs.current.saving) {
        return { ok: false, errorKey: 'errors.conflict' };
      }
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
        const wishlist = await client.putMyWishlist(gid, input);
        if (!live()) return { ok: false, errorKey: 'common.unexpectedError' };
        const normalized = normalizeOwnWishlist(wishlist);
        setSnap((prev) => ({
          ...prev,
          status: 'ready',
          ownWishlist: normalized,
          errorKey: null,
        }));
        refs.current.onSaved?.(wishlist);
        return { ok: true, wishlist };
      } catch (e: unknown) {
        const errorKey = resolveAuthErrorMessageKey(e, 'common.unexpectedError');
        if (live()) {
          setSaveErrorKey(errorKey);
          if (abortedList) {
            setSnap((prev) => restoreAbortedLoadSnap(prev, refs.current.hasLoaded));
          }
        }
        return { ok: false, errorKey };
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
    },
    [client, gid, isParticipating, onDeferredReload, refs, setSnap],
  );

  const clearSaveError = useCallback(() => setSaveErrorKey(null), []);
  return { isSaving, saveErrorKey, saveWishlist, clearSaveError };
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
        refs.current.gen += 1;
        refs.current.saving = false;
        refs.current.pendingReload = false;
        refs.current.hasLoaded = false;
      }
      if (!gid) {
        Object.assign(refs.current, {
          req: refs.current.req + 1,
          saving: false,
          pendingReload: false,
          hasLoaded: false,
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

  const reload = useCallback(() => fetchList(false), [fetchList]);
  const save = useWishlistSaveAction(
    gid,
    isParticipating,
    securityContextKey,
    client,
    refs,
    setSnap,
    reload,
  );
  return { ...snap, ...save, reload };
}
