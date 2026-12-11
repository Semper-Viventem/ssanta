import type * as S from '@ssanta/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GroupsApiClient } from '../adapters/groups-client';
import { resolveAuthErrorMessageKey } from './auth-error-keys';

export type DrawActionResult =
  { readonly ok: true } | { readonly ok: false; readonly errorKey: S.I18nMessageKey };
export interface UseGroupDrawOptions {
  readonly groupId: string | null;
  readonly isAdmin: boolean;
  readonly activeDrawId: string | null;
  readonly isEffectivelyDrawn: boolean;
  readonly groupsApiClient: GroupsApiClient;
  readonly onDrawCompleted?: (summary: S.DrawRoundSummary) => void;
}
export interface GroupDrawState {
  readonly isDrawing: boolean;
  readonly isDisclosing: boolean;
  readonly drawErrorKey: S.I18nMessageKey | null;
  readonly disclosedGraph: S.DiscloseMatchGraphResponse | null;
  readonly runDraw: () => Promise<DrawActionResult>;
  readonly runRedraw: () => Promise<DrawActionResult>;
  readonly discloseMatchGraph: () => Promise<DrawActionResult>;
  readonly hideMatchGraph: () => void;
  readonly clearError: () => void;
}
type Refs = {
  mounted: boolean;
  inFlight: boolean;
  gGen: number;
  dGen: number;
  gid: string | null;
  onDone: ((s: S.DrawRoundSummary) => void) | undefined;
};

function useGuardedDrawRunner(
  refs: { current: Refs },
  setErr: (k: S.I18nMessageKey | null) => void,
) {
  return useCallback(
    async <T>(
      canRun: boolean,
      setBusy: (v: boolean) => void,
      task: () => Promise<T>,
      onOk: (v: T, dGen: number) => boolean,
    ): Promise<DrawActionResult> => {
      if (!canRun || refs.current.inFlight) return { ok: false, errorKey: 'errors.conflict' };
      const [gGen, dGen] = [refs.current.gGen, refs.current.dGen];
      const live = () => refs.current.mounted && refs.current.gGen === gGen;
      refs.current.inFlight = true;
      setBusy(true);
      setErr(null);
      try {
        const res = await task();
        return live() && onOk(res, dGen)
          ? { ok: true }
          : { ok: false, errorKey: 'common.unexpectedError' };
      } catch (e: unknown) {
        const errorKey = resolveAuthErrorMessageKey(e);
        if (live()) setErr(errorKey);
        return { ok: false, errorKey };
      } finally {
        if (live()) {
          refs.current.inFlight = false;
          setBusy(false);
        }
      }
    },
    [refs, setErr],
  );
}

export function useGroupDraw(o: UseGroupDrawOptions): GroupDrawState {
  const { groupId: gid, isAdmin, activeDrawId, isEffectivelyDrawn: drawn, groupsApiClient: c } = o;
  const [isDrawing, setIsDrawing] = useState(false);
  const [isDisclosing, setIsDisclosing] = useState(false);
  const [drawErrorKey, setDrawErrorKey] = useState<S.I18nMessageKey | null>(null);
  const [disclosedGraph, setDisclosedGraph] = useState<S.DiscloseMatchGraphResponse | null>(null);
  const r = useRef<Refs>({
    mounted: true,
    inFlight: false,
    gGen: 0,
    dGen: 0,
    gid,
    onDone: o.onDrawCompleted,
  });
  r.current.onDone = o.onDrawCompleted;
  if (r.current.gid !== gid) {
    Object.assign(r.current, {
      gid,
      gGen: r.current.gGen + 1,
      dGen: r.current.dGen + 1,
      inFlight: false,
    });
  }
  useEffect(() => {
    r.current.mounted = true;
    return () =>
      void Object.assign(r.current, { mounted: false, inFlight: false, dGen: r.current.dGen + 1 });
  }, []);
  useEffect(() => {
    setIsDrawing(false);
    setIsDisclosing(false);
    setDrawErrorKey(null);
    setDisclosedGraph(null);
  }, [gid]);
  useEffect(() => ((r.current.dGen += 1), setDisclosedGraph(null)), [activeDrawId, isAdmin, drawn]);

  const run = useGuardedDrawRunner(r, setDrawErrorKey);
  const onRound = useCallback((s: S.DrawRoundSummary) => {
    r.current.dGen += 1;
    setDisclosedGraph(null);
    r.current.onDone?.(s);
    return true;
  }, []);
  const can = isAdmin && Boolean(gid);
  const runDraw = useCallback(
    () => run(can, setIsDrawing, () => c.executeDraw(gid!), onRound),
    [c, can, gid, onRound, run],
  );
  const runRedraw = useCallback(
    () => run(can, setIsDrawing, () => c.executeRedraw(gid!), onRound),
    [c, can, gid, onRound, run],
  );
  const discloseMatchGraph = useCallback(
    () =>
      run(
        can && drawn,
        setIsDisclosing,
        () => c.discloseMatchGraph(gid!),
        (g, dGen) => (r.current.dGen === dGen ? (setDisclosedGraph(g), true) : false),
      ),
    [c, can, drawn, gid, run],
  );
  const hideMatchGraph = useCallback(() => ((r.current.dGen += 1), setDisclosedGraph(null)), []);
  const clearError = useCallback(() => setDrawErrorKey(null), []);
  return {
    isDrawing,
    isDisclosing,
    drawErrorKey,
    disclosedGraph,
    runDraw,
    runRedraw,
    discloseMatchGraph,
    hideMatchGraph,
    clearError,
  };
}
