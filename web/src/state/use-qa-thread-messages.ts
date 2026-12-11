import type * as S from '@ssanta/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { GroupsApiClient } from '../adapters/groups-client';
import { resolveAuthErrorMessageKey } from './auth-error-keys';

export type QaMessagesApiClient = Pick<GroupsApiClient, 'listQaMessages' | 'sendQaMessage'>;
export type QaMessagesLoadStatus = 'idle' | 'loading' | 'ready' | 'error';
export type SendQaMessageResult =
  | { readonly ok: true; readonly message: S.QaMessage }
  | { readonly ok: false; readonly errorKey: S.I18nMessageKey };

export interface UseQaThreadMessagesOptions {
  readonly groupId: string | null;
  readonly threadId: string | null;
  readonly groupStatus?: S.GroupStatus | null;
  readonly groupsApiClient: QaMessagesApiClient;
  readonly onMessageSent?: (message: S.QaMessage) => void;
}

export interface QaThreadMessagesState {
  readonly status: QaMessagesLoadStatus;
  readonly threadStatus: S.QaThreadStatus | null;
  readonly messages: readonly S.QaMessage[];
  readonly nextCursor: string | null;
  readonly isLoadingMore: boolean;
  readonly isSending: boolean;
  readonly errorKey: S.I18nMessageKey | null;
  readonly sendErrorKey: S.I18nMessageKey | null;
  readonly loadMore: () => Promise<void>;
  readonly refresh: () => void;
  readonly sendMessage: (body: string) => Promise<SendQaMessageResult>;
  readonly clearSendError: () => void;
}

type Snap = Pick<
  QaThreadMessagesState,
  'status' | 'threadStatus' | 'messages' | 'nextCursor' | 'errorKey'
>;
interface Refs {
  mounted: boolean;
  gen: number;
  gid: string | null;
  tid: string | null;
  loadedThreadKey: string | null;
  hasLoaded: boolean;
  req: number;
  listCtrl: AbortController | null;
  moreCtrl: AbortController | null;
  loadingMore: boolean;
  sending: boolean;
  nextCursor: string | null;
  onSent: ((message: S.QaMessage) => void) | undefined;
}

const IDLE: Snap = {
  status: 'idle',
  threadStatus: null,
  messages: [],
  nextCursor: null,
  errorKey: null,
};

function restoreAbortedQaSnap(prev: Snap, hasLoaded: boolean): Snap {
  if (prev.status !== 'loading') return prev;
  return {
    ...prev,
    status: hasLoaded ? 'ready' : 'error',
    errorKey: hasLoaded ? null : 'qa.loadError',
  };
}

function compareQaMessages(a: S.QaMessage, b: S.QaMessage): number {
  const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (Number.isFinite(timeDiff) && timeDiff !== 0) return timeDiff;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

export function mergeQaMessagesChronologically(
  existing: readonly S.QaMessage[],
  incoming: readonly S.QaMessage[],
): readonly S.QaMessage[] {
  const byId = new Map<string, S.QaMessage>();
  for (const msg of existing) byId.set(msg.id, msg);
  for (const msg of incoming) byId.set(msg.id, msg);
  return Array.from(byId.values()).sort(compareQaMessages);
}

function useQaLoadMoreAction(
  gid: string | null,
  tid: string | null,
  client: QaMessagesApiClient,
  refs: { current: Refs },
  setSnap: Dispatch<SetStateAction<Snap>>,
  setIsLoadingMore: Dispatch<SetStateAction<boolean>>,
) {
  return useCallback(async (): Promise<void> => {
    const cursor = refs.current.nextCursor;
    if (!gid || !tid || !cursor || refs.current.loadingMore) return;
    const [gen, req] = [refs.current.gen, refs.current.req];
    const ctrl = (refs.current.moreCtrl = new AbortController());
    const live = () =>
      refs.current.mounted &&
      refs.current.gen === gen &&
      refs.current.req === req &&
      !ctrl.signal.aborted;
    refs.current.loadingMore = true;
    setIsLoadingMore(true);
    setSnap((prev) => (prev.errorKey ? { ...prev, errorKey: null } : prev));
    try {
      const res = await client.listQaMessages(gid, tid, { cursor }, ctrl.signal);
      if (!live()) return;
      refs.current.hasLoaded = true;
      refs.current.nextCursor = res.nextCursor;
      setSnap((prev) => ({
        status: 'ready',
        threadStatus: res.status,
        messages: mergeQaMessagesChronologically(prev.messages, res.messages),
        nextCursor: res.nextCursor,
        errorKey: null,
      }));
    } catch (e: unknown) {
      if (!live()) return;
      setSnap((prev) => ({ ...prev, errorKey: resolveAuthErrorMessageKey(e, 'qa.loadError') }));
    } finally {
      if (refs.current.moreCtrl === ctrl) refs.current.moreCtrl = null;
      if (live()) {
        refs.current.loadingMore = false;
        setIsLoadingMore(false);
      }
    }
  }, [client, gid, refs, setIsLoadingMore, setSnap, tid]);
}

function useQaThreadActions(
  gid: string | null,
  tid: string | null,
  client: QaMessagesApiClient,
  refs: { current: Refs },
  setSnap: Dispatch<SetStateAction<Snap>>,
  isLoadingMore: boolean,
  setIsLoadingMore: Dispatch<SetStateAction<boolean>>,
  recoverInitialLoad: () => void,
) {
  const [isSending, setIsSending] = useState(false);
  const [sendErrorKey, setSendErrorKey] = useState<S.I18nMessageKey | null>(null);
  useEffect(() => {
    setIsLoadingMore(false);
    setIsSending(false);
    setSendErrorKey(null);
  }, [gid, setIsLoadingMore, tid]);

  const loadMore = useQaLoadMoreAction(gid, tid, client, refs, setSnap, setIsLoadingMore);

  const sendMessage = useCallback(
    async (body: string): Promise<SendQaMessageResult> => {
      if (!gid || !tid || refs.current.sending) return { ok: false, errorKey: 'errors.conflict' };
      const gen = refs.current.gen;
      const live = () => refs.current.mounted && refs.current.gen === gen;
      const abortedList = refs.current.listCtrl !== null;
      refs.current.listCtrl?.abort();
      refs.current.listCtrl = null;
      refs.current.sending = true;
      setIsSending(true);
      setSendErrorKey(null);
      try {
        const message = await client.sendQaMessage(gid, tid, { body });
        if (!live()) return { ok: false, errorKey: 'common.unexpectedError' };
        setSnap((prev) => ({
          ...prev,
          status: 'ready',
          messages: mergeQaMessagesChronologically(prev.messages, [message]),
          errorKey: null,
        }));
        refs.current.onSent?.(message);
        if (abortedList && !refs.current.hasLoaded) recoverInitialLoad();
        return { ok: true, message };
      } catch (e: unknown) {
        const errorKey = resolveAuthErrorMessageKey(e, 'common.unexpectedError');
        if (live()) {
          setSendErrorKey(errorKey);
          if (abortedList) {
            setSnap((prev) => restoreAbortedQaSnap(prev, refs.current.hasLoaded));
          }
        }
        return { ok: false, errorKey };
      } finally {
        if (live()) {
          refs.current.sending = false;
          setIsSending(false);
        }
      }
    },
    [client, gid, recoverInitialLoad, refs, setSnap, tid],
  );

  const clearSendError = useCallback(() => setSendErrorKey(null), []);
  return { isLoadingMore, isSending, sendErrorKey, loadMore, sendMessage, clearSendError };
}

function syncThreadIdentityRefs(refs: Refs, gid: string | null, tid: string | null): void {
  if (refs.gid === gid && refs.tid === tid) return;
  refs.listCtrl?.abort();
  refs.moreCtrl?.abort();
  Object.assign(refs, {
    gid,
    tid,
    gen: refs.gen + 1,
    hasLoaded: false,
    listCtrl: null,
    moreCtrl: null,
    loadingMore: false,
    sending: false,
    nextCursor: null,
  });
}

function createInitialRefs(
  gid: string | null,
  tid: string | null,
  onSent: ((message: S.QaMessage) => void) | undefined,
): Refs {
  return {
    mounted: true,
    gen: 0,
    gid,
    tid,
    loadedThreadKey: null,
    hasLoaded: false,
    req: 0,
    listCtrl: null,
    moreCtrl: null,
    loadingMore: false,
    sending: false,
    nextCursor: null,
    onSent,
  };
}

function useQaFirstPageFetcher(
  gid: string | null,
  tid: string | null,
  client: QaMessagesApiClient,
  refs: { current: Refs },
  setSnap: Dispatch<SetStateAction<Snap>>,
  setIsLoadingMore: Dispatch<SetStateAction<boolean>>,
) {
  return useCallback(
    (reset: boolean, mergeExisting = false): void => {
      refs.current.listCtrl?.abort();
      refs.current.listCtrl = null;
      refs.current.moreCtrl?.abort();
      refs.current.moreCtrl = null;
      refs.current.loadingMore = false;
      setIsLoadingMore(false);
      if (reset) refs.current.hasLoaded = false;
      if (!gid || !tid) {
        refs.current.req += 1;
        refs.current.hasLoaded = false;
        refs.current.nextCursor = null;
        return setSnap(IDLE);
      }
      const ctrl = (refs.current.listCtrl = new AbortController());
      const req = ++refs.current.req;
      const live = () => refs.current.mounted && refs.current.req === req && !ctrl.signal.aborted;
      setSnap((prev) => ({ ...(reset ? IDLE : prev), status: 'loading', errorKey: null }));
      void client
        .listQaMessages(gid, tid, undefined, ctrl.signal)
        .then((res) => {
          if (!live()) return;
          refs.current.hasLoaded = true;
          refs.current.nextCursor = res.nextCursor;
          setSnap((prev) => ({
            status: 'ready',
            threadStatus: res.status,
            messages: mergeQaMessagesChronologically(
              mergeExisting ? prev.messages : [],
              res.messages,
            ),
            nextCursor: res.nextCursor,
            errorKey: null,
          }));
        })
        .catch((e: unknown) => {
          if (!live()) return;
          setSnap((prev) => ({
            ...prev,
            status: 'error',
            errorKey: resolveAuthErrorMessageKey(e, 'qa.loadError'),
          }));
        })
        .finally(() => {
          if (refs.current.listCtrl === ctrl) refs.current.listCtrl = null;
        });
    },
    [client, gid, refs, setIsLoadingMore, setSnap, tid],
  );
}

export function useQaThreadMessages(o: UseQaThreadMessagesOptions): QaThreadMessagesState {
  const { groupId: gid, threadId: tid, groupStatus, groupsApiClient: client, onMessageSent } = o;
  const [snap, setSnap] = useState<Snap>(IDLE);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const refs = useRef<Refs>(createInitialRefs(gid, tid, onMessageSent));
  refs.current.onSent = onMessageSent;
  syncThreadIdentityRefs(refs.current, gid, tid);

  const fetchFirstPage = useQaFirstPageFetcher(gid, tid, client, refs, setSnap, setIsLoadingMore);
  const threadKey = `${gid ?? ''}:${tid ?? ''}`;
  useEffect(() => {
    refs.current.mounted = true;
    const threadChanged = refs.current.loadedThreadKey !== threadKey;
    refs.current.loadedThreadKey = threadKey;
    fetchFirstPage(threadChanged);
    return () => {
      refs.current.mounted = false;
      refs.current.req += 1;
      refs.current.listCtrl?.abort();
      refs.current.listCtrl = null;
      refs.current.moreCtrl?.abort();
      refs.current.moreCtrl = null;
    };
  }, [fetchFirstPage, groupStatus, threadKey]);

  const refresh = useCallback(() => fetchFirstPage(false), [fetchFirstPage]);
  const recoverInitialLoad = useCallback(() => fetchFirstPage(false, true), [fetchFirstPage]);
  const actions = useQaThreadActions(
    gid,
    tid,
    client,
    refs,
    setSnap,
    isLoadingMore,
    setIsLoadingMore,
    recoverInitialLoad,
  );
  return { ...snap, ...actions, refresh };
}
