import type * as S from '@ssanta/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GroupsApiClient } from '../adapters/groups-client';
import { resolveAuthErrorMessageKey } from './auth-error-keys';
import { isGroupEffectivelyDrawn } from './use-my-assignment';
import { useQaThreadMessages, type QaThreadMessagesState } from './use-qa-thread-messages';

export type QaApiClient = Pick<
  GroupsApiClient,
  'listQaThreads' | 'listQaMessages' | 'sendQaMessage'
>;
export type QaThreadsLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface UseGroupQaOptions {
  readonly groupId: string | null;
  readonly groupStatus: S.GroupStatus | null;
  readonly preArchiveStatus: S.PreArchiveGroupStatus | null;
  readonly isParticipating: boolean;
  readonly activeDrawId: string | null;
  readonly groupsApiClient: QaApiClient;
}

export interface GroupQaState {
  readonly status: QaThreadsLoadStatus;
  readonly asSanta: S.SantaQaThreadSummary | null;
  readonly asGiftee: S.GifteeQaThreadSummary | null;
  readonly errorKey: S.I18nMessageKey | null;
  readonly activeTab: S.QaParticipantRole;
  readonly setActiveTab: (role: S.QaParticipantRole) => void;
  readonly santaMessages: QaThreadMessagesState;
  readonly gifteeMessages: QaThreadMessagesState;
  readonly reloadThreads: () => void;
}

type Snap = Pick<GroupQaState, 'status' | 'asSanta' | 'asGiftee' | 'errorKey'>;
const IDLE: Snap = { status: 'idle', asSanta: null, asGiftee: null, errorKey: null };

function useQaThreadsList(
  gid: string | null,
  st: S.GroupStatus | null,
  activeDrawId: string | null,
  shouldFetch: boolean,
  client: QaApiClient,
) {
  const [snap, setSnap] = useState<Snap>(IDLE);
  const refs = useRef<{
    mounted: boolean;
    req: number;
    ctrl: AbortController | null;
    loadedDrawKey: string | null;
  }>({ mounted: true, req: 0, ctrl: null, loadedDrawKey: null });

  const fetchThreads = useCallback(
    (reset: boolean): void => {
      refs.current.ctrl?.abort();
      refs.current.ctrl = null;
      if (!shouldFetch || !gid) {
        refs.current.req += 1;
        return setSnap(IDLE);
      }
      const ctrl = (refs.current.ctrl = new AbortController());
      const req = ++refs.current.req;
      const live = () => refs.current.mounted && refs.current.req === req && !ctrl.signal.aborted;
      setSnap((prev) => ({ ...(reset ? IDLE : prev), status: 'loading', errorKey: null }));
      void client
        .listQaThreads(gid, ctrl.signal)
        .then((res) => {
          if (!live()) return;
          setSnap({
            status: 'ready',
            asSanta: res.asSanta,
            asGiftee: res.asGiftee,
            errorKey: null,
          });
        })
        .catch((e: unknown) => {
          if (!live()) return;
          setSnap({
            status: 'error',
            asSanta: null,
            asGiftee: null,
            errorKey: resolveAuthErrorMessageKey(e, 'qa.loadError'),
          });
        })
        .finally(() => {
          if (refs.current.ctrl === ctrl) refs.current.ctrl = null;
        });
    },
    [client, gid, shouldFetch],
  );

  const drawKey = `${gid ?? ''}:${activeDrawId ?? ''}`;
  useEffect(() => {
    refs.current.mounted = true;
    const drawChanged = refs.current.loadedDrawKey !== drawKey;
    refs.current.loadedDrawKey = shouldFetch ? drawKey : null;
    fetchThreads(!shouldFetch || drawChanged);
    return () => {
      refs.current.mounted = false;
      refs.current.req += 1;
      refs.current.ctrl?.abort();
      refs.current.ctrl = null;
    };
  }, [drawKey, fetchThreads, shouldFetch, st]);

  const reloadThreads = useCallback(() => fetchThreads(true), [fetchThreads]);
  return { snap, setSnap, reloadThreads };
}

export function useGroupQa(o: UseGroupQaOptions): GroupQaState {
  const {
    groupId: gid,
    groupStatus: st,
    preArchiveStatus: pre,
    isParticipating,
    activeDrawId,
    groupsApiClient: client,
  } = o;
  const shouldFetch = Boolean(
    gid && isParticipating && activeDrawId && isGroupEffectivelyDrawn(st, pre),
  );
  const [activeTab, setActiveTab] = useState<S.QaParticipantRole>('SANTA');
  const { snap, setSnap, reloadThreads } = useQaThreadsList(
    gid,
    st,
    activeDrawId,
    shouldFetch,
    client,
  );

  useEffect(() => setActiveTab('SANTA'), [gid, activeDrawId]);

  const onSantaSent = useCallback(
    (msg: S.QaMessage) => {
      setSnap((prev) =>
        prev.asSanta
          ? { ...prev, asSanta: { ...prev.asSanta, lastMessageAt: msg.createdAt } }
          : prev,
      );
    },
    [setSnap],
  );
  const onGifteeSent = useCallback(
    (msg: S.QaMessage) => {
      setSnap((prev) =>
        prev.asGiftee
          ? { ...prev, asGiftee: { ...prev.asGiftee, lastMessageAt: msg.createdAt } }
          : prev,
      );
    },
    [setSnap],
  );

  const santaMessages = useQaThreadMessages({
    groupId: shouldFetch ? gid : null,
    threadId: shouldFetch ? (snap.asSanta?.threadId ?? null) : null,
    groupStatus: st,
    groupsApiClient: client,
    onMessageSent: onSantaSent,
  });
  const gifteeMessages = useQaThreadMessages({
    groupId: shouldFetch ? gid : null,
    threadId: shouldFetch ? (snap.asGiftee?.threadId ?? null) : null,
    groupStatus: st,
    groupsApiClient: client,
    onMessageSent: onGifteeSent,
  });

  return {
    ...snap,
    activeTab,
    setActiveTab,
    santaMessages,
    gifteeMessages,
    reloadThreads,
  };
}
