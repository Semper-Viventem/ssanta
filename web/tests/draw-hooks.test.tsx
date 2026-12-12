import type * as S from '@ssanta/shared';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { GroupsApiClient } from '../src/adapters/groups-client';
import { ApiClientError } from '../src/adapters/http-client';
import { useGroupDraw, type DrawActionResult } from '../src/state/use-group-draw';
import { useGroupExclusions } from '../src/state/use-group-exclusions';
import { useMyAssignment } from '../src/state/use-my-assignment';

const TS = '2026-12-12T18:00:00.000Z';
const FEAS = {
  feasible: true,
  participatingCount: 4,
  minRequired: 3,
  reasonCode: null,
  diagnostic: null,
} satisfies S.FeasibilitySummary;
const rule = (id: string, sourceUid: string, targetUid: string, direction: S.ExclusionDirection) =>
  ({ id, sourceUid, targetUid, direction, createdAt: TS }) satisfies S.ExclusionRule;
const draw = (n: number): S.DrawRoundSummary => ({
  drawId: `d${n}`,
  roundNumber: n,
  status: 'DRAWN',
  participatingCount: 4,
  inviteEnabled: false,
  drawnAt: TS,
});
const asg = (n: number, uid: string, displayName: string): S.MyAssignmentResponse => ({
  drawId: `d${n}`,
  roundNumber: n,
  giftee: { uid, displayName, adminLabel: null, avatarUrl: null },
  gifteeWishlistSummary: null,
  qaThreadId: `t${n}`,
});
const [E1, E2, D1, D2] = [
  rule('e1', 'u1', 'u2', 'BIDIRECTIONAL'),
  rule('e2', 'u2', 'u3', 'ONE_WAY'),
  draw(1),
  draw(2),
];
const [A1, A2] = [asg(1, 'u2', 'Bob'), asg(2, 'u3', 'Carol')];
const G1 = {
  drawId: 'd1',
  roundNumber: 1,
  pairs: [
    {
      giver: { uid: 'u1', displayName: 'Alice', adminLabel: null },
      receiver: { uid: 'u2', displayName: 'Bob', adminLabel: null },
    },
  ],
};
const ok = <T,>(v: T) => vi.fn(async () => v);
const mk = (o?: Partial<GroupsApiClient>): GroupsApiClient =>
  ({
    listExclusions: ok({ exclusions: [E1], feasibility: FEAS }),
    createExclusion: ok({ exclusion: E2, feasibility: FEAS }),
    deleteExclusion: ok({ deletedId: 'e1', feasibility: FEAS }),
    executeDraw: ok(D1),
    executeRedraw: ok(D2),
    getMyAssignment: ok(A1),
    discloseMatchGraph: ok(G1),
    ...o,
  }) as unknown as GroupsApiClient;

describe('useGroupExclusions', () => {
  it('skips non-Admin, refreshes on memberSyncKey, and enforces synchronous add/remove lock', async () => {
    let resolveAdd: ((v: S.CreateExclusionResponse) => void) | undefined;
    const c = mk({
      createExclusion: vi.fn(() => new Promise<S.CreateExclusionResponse>((r) => (resolveAdd = r))),
    });
    const exO = (isAdmin: boolean, memberSyncKey: string) => ({
      groupId: 'g1',
      isAdmin,
      memberSyncKey,
      groupsApiClient: c,
    });
    expect(renderHook(() => useGroupExclusions(exO(false, '4:4'))).result.current.status).toBe(
      'idle',
    );
    expect(c.listExclusions).not.toHaveBeenCalled();

    const hAdm = renderHook((p: { s: string }) => useGroupExclusions(exO(true, p.s)), {
      initialProps: { s: '4:4' },
    });
    await waitFor(() => expect(hAdm.result.current.exclusions).toEqual([E1]));
    hAdm.rerender({ s: '3:3' });
    await waitFor(() => expect(c.listExclusions).toHaveBeenCalledTimes(2));

    let [p1, p2]: [Promise<unknown>?, Promise<unknown>?] = [];
    const req = { sourceUid: 'u2', targetUid: 'u3', direction: 'ONE_WAY' as const };
    act(
      () =>
        ([p1, p2] = [hAdm.result.current.addExclusion(req), hAdm.result.current.addExclusion(req)]),
    );
    expect(c.createExclusion).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveAdd?.({ exclusion: E2, feasibility: FEAS });
      expect(await Promise.all([p1, p2])).toEqual([
        { ok: true },
        { ok: false, errorKey: 'errors.conflict' },
      ]);
    });
    expect(hAdm.result.current.exclusions).toEqual([E1, E2]);
    await act(() => hAdm.result.current.removeExclusion('e1'));
    expect(hAdm.result.current.exclusions).toEqual([E2]);
  });

  it('aborts and ignores in-flight listExclusions when addExclusion runs', async () => {
    let staleSignal: AbortSignal | undefined;
    let resolveStaleList: ((v: S.ListExclusionsResponse) => void) | undefined;
    const listExclusions = vi
      .fn<GroupsApiClient['listExclusions']>()
      .mockResolvedValueOnce({ exclusions: [E1], feasibility: FEAS })
      .mockImplementationOnce(
        (_gid, signal) =>
          new Promise<S.ListExclusionsResponse>((r) => {
            staleSignal = signal;
            resolveStaleList = r;
          }),
      );
    const c = mk({ listExclusions });
    const h = renderHook(() =>
      useGroupExclusions({
        groupId: 'g1',
        isAdmin: true,
        memberSyncKey: '4:4',
        groupsApiClient: c,
      }),
    );
    await waitFor(() => expect(h.result.current.exclusions).toEqual([E1]));

    act(() => h.result.current.reload());
    expect(h.result.current.status).toBe('loading');
    expect(staleSignal?.aborted).toBe(false);

    const res = await act(() =>
      h.result.current.addExclusion({ sourceUid: 'u2', targetUid: 'u3', direction: 'ONE_WAY' }),
    );
    expect(res).toEqual({ ok: true });
    expect(staleSignal?.aborted).toBe(true);
    expect(h.result.current.exclusions).toEqual([E1, E2]);

    await act(async () => {
      resolveStaleList?.({ exclusions: [E1], feasibility: FEAS });
      await Promise.resolve();
    });
    expect(h.result.current.exclusions).toEqual([E1, E2]);
  });
});

describe('useGroupDraw & useMyAssignment', () => {
  it('locks concurrent draws, keeps match graph ephemeral, and refreshes assignment on redraw', async () => {
    localStorage.clear();
    sessionStorage.clear();
    let resolveDraw: ((v: S.DrawRoundSummary) => void) | undefined;
    const onDone = vi.fn();
    const getMyAssignment = vi
      .fn<GroupsApiClient['getMyAssignment']>()
      .mockResolvedValueOnce(A1)
      .mockResolvedValueOnce(A2);
    const errInf = new ApiClientError(422, 'DRAW_INFEASIBLE', 'errors.drawInfeasible');
    const c = mk({
      executeDraw: vi.fn(() => new Promise<S.DrawRoundSummary>((r) => (resolveDraw = r))),
      executeRedraw: vi.fn().mockResolvedValueOnce(D2).mockRejectedValueOnce(errInf),
      getMyAssignment,
    });
    const dO = (groupId: string, activeDrawId: string | null, isEffectivelyDrawn: boolean) => ({
      groupId,
      isAdmin: true,
      activeDrawId,
      isEffectivelyDrawn,
      groupsApiClient: c,
      onDrawCompleted: onDone,
    });
    const h = renderHook((p: [string, string | null, boolean]) => useGroupDraw(dO(...p)), {
      initialProps: ['g1', null, false] as [string, string | null, boolean],
    });
    let [p1, p2]: [Promise<DrawActionResult>?, Promise<DrawActionResult>?] = [];
    act(() => ([p1, p2] = [h.result.current.runDraw(), h.result.current.runDraw()]));
    expect(c.executeDraw).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveDraw?.(D1);
      expect(await Promise.all([p1, p2])).toEqual([
        { ok: true },
        { ok: false, errorKey: 'errors.conflict' },
      ]);
    });
    expect(onDone).toHaveBeenCalledWith(D1);

    h.rerender(['g1', 'd1', true]);
    await act(() => h.result.current.discloseMatchGraph());
    expect(h.result.current.disclosedGraph).toEqual(G1);
    expect([localStorage.length, sessionStorage.length]).toEqual([0, 0]);
    await act(() => h.result.current.runRedraw());
    expect(h.result.current.disclosedGraph).toBeNull();
    expect(onDone).toHaveBeenCalledWith(D2);

    for (const next of [
      ['g1', 'd2', true],
      ['g2', 'd2', true],
    ] as const) {
      await act(() => h.result.current.discloseMatchGraph());
      h.rerender([...next]);
      expect(h.result.current.disclosedGraph).toBeNull();
    }
    await act(() => h.result.current.discloseMatchGraph());
    act(() => h.result.current.hideMatchGraph());
    expect(h.result.current.disclosedGraph).toBeNull();
    expect(await act(() => h.result.current.runRedraw())).toEqual({
      ok: false,
      errorKey: 'errors.drawInfeasible',
    });
    act(() => h.result.current.clearError());
    expect(h.result.current.drawErrorKey).toBeNull();
    h.unmount();

    const aO = (
      groupStatus: S.GroupStatus,
      isParticipating: boolean,
      activeDrawId: string | null,
    ) => ({
      groupId: 'g1',
      groupStatus,
      preArchiveStatus: null,
      isParticipating,
      activeDrawId,
      groupsApiClient: c,
    });
    renderHook(() => useMyAssignment(aO('DRAWN', false, 'd1')));
    expect(getMyAssignment).not.toHaveBeenCalled();
    const ha = renderHook(
      (p: [S.GroupStatus, string | null]) => useMyAssignment(aO(p[0], true, p[1])),
      { initialProps: ['OPEN', null] as [S.GroupStatus, string | null] },
    );
    expect(getMyAssignment).not.toHaveBeenCalled();
    ha.rerender(['DRAWN', 'd1']);
    await waitFor(() => expect(ha.result.current.assignment).toEqual(A1));
    ha.rerender(['DRAWN', 'd2']);
    await waitFor(() => expect(ha.result.current.assignment).toEqual(A2));
    ha.rerender(['REDRAW_REQUIRED', null]);
    expect(ha.result.current.assignment).toBeNull();
  });
});
