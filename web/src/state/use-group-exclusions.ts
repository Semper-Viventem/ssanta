import type * as S from '@ssanta/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { GroupsApiClient } from '../adapters/groups-client';
import { resolveAuthErrorMessageKey } from './auth-error-keys';

export type ExclusionsLoadStatus = 'idle' | 'loading' | 'ready' | 'error';
export type ExclusionActionResult =
  { readonly ok: true } | { readonly ok: false; readonly errorKey: S.I18nMessageKey };
export interface UseGroupExclusionsOptions {
  readonly groupId: string | null;
  readonly isAdmin: boolean;
  readonly memberSyncKey: string;
  readonly groupsApiClient: GroupsApiClient;
}
export interface GroupExclusionsState {
  readonly status: ExclusionsLoadStatus;
  readonly exclusions: readonly S.ExclusionRule[];
  readonly feasibility: S.FeasibilitySummary | null;
  readonly isBusy: boolean;
  readonly errorKey: S.I18nMessageKey | null;
  readonly addExclusion: (input: S.CreateExclusionRequestInput) => Promise<ExclusionActionResult>;
  readonly removeExclusion: (exclusionId: string) => Promise<ExclusionActionResult>;
  readonly reload: () => void;
}
type Snap = Pick<GroupExclusionsState, 'status' | 'exclusions' | 'feasibility' | 'errorKey'>;
type Refs = {
  mounted: boolean;
  busy: boolean;
  gen: number;
  gid: string | null;
  enabled: boolean;
  loaded: string | null;
  req: number;
  ctrl: AbortController | null;
};

const IDLE: Snap = { status: 'idle', exclusions: [], feasibility: null, errorKey: null };
const ready = (
  exclusions: readonly S.ExclusionRule[],
  feasibility: S.FeasibilitySummary,
): Snap => ({
  status: 'ready',
  exclusions,
  feasibility,
  errorKey: null,
});

function useExclusionMutations(
  gid: string | null,
  enabled: boolean,
  c: GroupsApiClient,
  refs: { current: Refs },
  setSnap: Dispatch<SetStateAction<Snap>>,
) {
  const [isBusy, setIsBusy] = useState(false);
  useEffect(() => setIsBusy(false), [gid, enabled]);
  const run = useCallback(
    async (task: () => Promise<(p: Snap) => Snap>): Promise<ExclusionActionResult> => {
      if (!enabled || !gid || refs.current.busy) return { ok: false, errorKey: 'errors.conflict' };
      const gen = refs.current.gen;
      const live = () => refs.current.mounted && refs.current.gen === gen;
      refs.current.ctrl?.abort();
      refs.current.ctrl = null;
      refs.current.req += 1;
      refs.current.busy = true;
      setIsBusy(true);
      setSnap((p) => ({ ...p, errorKey: null }));
      try {
        const upd = await task();
        if (!live()) return { ok: false, errorKey: 'common.unexpectedError' };
        setSnap(upd);
        return { ok: true };
      } catch (e: unknown) {
        const errorKey = resolveAuthErrorMessageKey(e);
        if (live()) setSnap((p) => ({ ...p, errorKey }));
        return { ok: false, errorKey };
      } finally {
        if (live()) {
          refs.current.busy = false;
          setIsBusy(false);
        }
      }
    },
    [enabled, gid, refs, setSnap],
  );
  const addExclusion = useCallback(
    (i: S.CreateExclusionRequestInput) =>
      run(async () => {
        const r = await c.createExclusion(gid!, i);
        return (p) =>
          ready(
            p.exclusions.some((x) => x.id === r.exclusion.id)
              ? p.exclusions
              : [...p.exclusions, r.exclusion],
            r.feasibility,
          );
      }),
    [c, gid, run],
  );
  const removeExclusion = useCallback(
    (eid: string) =>
      run(async () => {
        const r = await c.deleteExclusion(gid!, eid);
        return (p) =>
          ready(
            p.exclusions.filter((x) => x.id !== r.deletedId),
            r.feasibility,
          );
      }),
    [c, gid, run],
  );
  return { isBusy, addExclusion, removeExclusion };
}

export function useGroupExclusions(o: UseGroupExclusionsOptions): GroupExclusionsState {
  const { groupId: gid, isAdmin, memberSyncKey, groupsApiClient: c } = o;
  const enabled = isAdmin && Boolean(gid);
  const [snap, setSnap] = useState<Snap>(IDLE);
  const refs = useRef<Refs>({
    mounted: true,
    busy: false,
    gen: 0,
    gid,
    enabled,
    loaded: null,
    req: 0,
    ctrl: null,
  });
  if (refs.current.gid !== gid || refs.current.enabled !== enabled) {
    Object.assign(refs.current, { gid, enabled, gen: refs.current.gen + 1, busy: false });
  }
  const fetchList = useCallback(
    (reset: boolean): void => {
      refs.current.ctrl?.abort();
      if (!enabled || !gid) {
        Object.assign(refs.current, { req: refs.current.req + 1, busy: false });
        return setSnap(IDLE);
      }
      const ctrl = (refs.current.ctrl = new AbortController());
      const req = ++refs.current.req;
      const live = () => refs.current.mounted && refs.current.req === req && !ctrl.signal.aborted;
      setSnap((p) => ({ ...(reset ? IDLE : p), status: 'loading', errorKey: null }));
      void c
        .listExclusions(gid, ctrl.signal)
        .then((r) => live() && setSnap(ready(r.exclusions, r.feasibility)))
        .catch((e: unknown) => {
          if (live())
            setSnap((p) => ({ ...p, status: 'error', errorKey: resolveAuthErrorMessageKey(e) }));
        });
    },
    [c, enabled, gid],
  );
  useEffect(() => {
    refs.current.mounted = true;
    const same = refs.current.loaded === gid;
    refs.current.loaded = enabled ? gid : null;
    fetchList(!same);
    return () => (
      (refs.current.mounted = false),
      (refs.current.req += 1),
      refs.current.ctrl?.abort()
    );
  }, [enabled, fetchList, gid, memberSyncKey]);
  const reload = useCallback(() => fetchList(false), [fetchList]);
  return { ...snap, ...useExclusionMutations(gid, enabled, c, refs, setSnap), reload };
}
