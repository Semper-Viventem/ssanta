import type { GroupSummary, I18nMessageKey } from '@ssanta/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GroupsApiClient } from '../adapters/groups-client';
import { resolveAuthErrorMessageKey } from './auth-error-keys';

export type GroupsListStatus = 'loading' | 'ready' | 'error';
export interface GroupsListState {
  readonly status: GroupsListStatus;
  readonly groups: readonly GroupSummary[];
  readonly errorKey: I18nMessageKey | null;
  readonly reload: () => void;
}

export function useGroupsList(groupsApiClient: GroupsApiClient): GroupsListState {
  const [st, setSt] = useState<Omit<GroupsListState, 'reload'>>({
    status: 'loading',
    groups: [],
    errorKey: null,
  });
  const ctrlRef = useRef<AbortController | null>(null);
  const reqRef = useRef(0);

  const reload = useCallback((): void => {
    ctrlRef.current?.abort();
    const ctrl = (ctrlRef.current = new AbortController());
    const id = ++reqRef.current;
    setSt((c) => ({ ...c, status: 'loading', errorKey: null }));
    void groupsApiClient
      .listGroups(ctrl.signal)
      .then(({ groups }) => {
        if (reqRef.current === id && !ctrl.signal.aborted)
          setSt({ status: 'ready', groups, errorKey: null });
      })
      .catch((err: unknown) => {
        if (reqRef.current === id && !ctrl.signal.aborted) {
          const errorKey = resolveAuthErrorMessageKey(err, 'common.unexpectedError');
          setSt((c) => ({ ...c, status: 'error', errorKey }));
        }
      });
  }, [groupsApiClient]);

  useEffect(() => (reload(), () => ((reqRef.current += 1), ctrlRef.current?.abort())), [reload]);
  return { ...st, reload };
}
