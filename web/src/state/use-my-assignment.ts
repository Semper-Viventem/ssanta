import type * as S from '@ssanta/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GroupsApiClient } from '../adapters/groups-client';
import { resolveAuthErrorMessageKey } from './auth-error-keys';

export type MyAssignmentStatus = 'idle' | 'loading' | 'ready' | 'error';
export interface UseMyAssignmentOptions {
  readonly groupId: string | null;
  readonly groupStatus: S.GroupStatus | null;
  readonly preArchiveStatus: S.PreArchiveGroupStatus | null;
  readonly isParticipating: boolean;
  readonly activeDrawId: string | null;
  readonly groupsApiClient: GroupsApiClient;
}
export interface MyAssignmentState {
  readonly status: MyAssignmentStatus;
  readonly assignment: S.MyAssignmentResponse | null;
  readonly errorKey: S.I18nMessageKey | null;
  readonly reload: () => void;
}
type Snap = Pick<MyAssignmentState, 'status' | 'assignment' | 'errorKey'>;
const IDLE: Snap = { status: 'idle', assignment: null, errorKey: null };

export const isGroupEffectivelyDrawn = (
  status: S.GroupStatus | null,
  pre: S.PreArchiveGroupStatus | null,
): boolean => status === 'DRAWN' || (status === 'ARCHIVED' && pre === 'DRAWN');

export function useMyAssignment(o: UseMyAssignmentOptions): MyAssignmentState {
  const {
    groupId: gid,
    groupStatus: st,
    preArchiveStatus: pre,
    isParticipating,
    activeDrawId,
    groupsApiClient: c,
  } = o;
  const shouldFetch = Boolean(
    gid && isParticipating && activeDrawId && isGroupEffectivelyDrawn(st, pre),
  );
  const [snap, setSnap] = useState<Snap>(IDLE);
  const r = useRef<{ mounted: boolean; req: number; ctrl: AbortController | null }>({
    mounted: true,
    req: 0,
    ctrl: null,
  });

  const reload = useCallback((): void => {
    r.current.ctrl?.abort();
    if (!shouldFetch || !gid) return ((r.current.req += 1), setSnap(IDLE));
    const ctrl = (r.current.ctrl = new AbortController());
    const req = ++r.current.req;
    const live = () => r.current.mounted && r.current.req === req && !ctrl.signal.aborted;
    setSnap({ status: 'loading', assignment: null, errorKey: null });
    void c
      .getMyAssignment(gid, ctrl.signal)
      .then((assignment) => live() && setSnap({ status: 'ready', assignment, errorKey: null }))
      .catch((e: unknown) => {
        if (live())
          setSnap({
            status: 'error',
            assignment: null,
            errorKey: resolveAuthErrorMessageKey(e, 'assignment.loadError'),
          });
      });
  }, [c, gid, shouldFetch]);

  useEffect(() => {
    r.current.mounted = true;
    reload();
    return () => ((r.current.mounted = false), (r.current.req += 1), r.current.ctrl?.abort());
  }, [activeDrawId, reload]);
  return { ...snap, reload };
}
