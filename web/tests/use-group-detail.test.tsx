import type * as S from '@ssanta/shared';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { GroupsApiClient } from '../src/adapters/groups-client';
import { ApiClientError } from '../src/adapters/http-client';
import * as H from '../src/state/use-group-detail';

const [TS, U] = ['2026-12-10T18:30:00.000Z', 'https://ssanta.example/invite/'] as const;
const META = {
  inviteEnabled: true,
  hasActiveToken: true,
  inviteEmailCount: 0,
  inviteEmailCap: 100,
};
const ADM: S.GroupMember = {
  uid: 'u-a',
  displayName: 'Alice Admin',
  adminLabel: null,
  avatarUrl: 'https://cdn.example/a.png',
  role: 'ADMIN',
  isParticipating: false,
  hasWishlist: null,
  joinedAt: TS,
};
const BOB: S.GroupMember = {
  ...ADM,
  uid: 'u-b',
  displayName: 'Bob Builder',
  avatarUrl: null,
  role: 'MEMBER',
  isParticipating: true,
};
const BASE: S.GroupDetail = {
  id: 'g1',
  name: 'Office Santa',
  description: 'Handmade gifts',
  status: 'OPEN',
  preArchiveStatus: null,
  budgetAmount: 50,
  budgetCurrency: 'USD',
  exchangeDate: '2026-12-24',
  createdAt: TS,
  updatedAt: TS,
  currentUser: { uid: 'u-a', role: 'ADMIN', isParticipating: false },
  members: [ADM, BOB],
  participatingCount: 1,
  activeDrawRound: null,
  invite: META,
  wishlistReminder: null,
};
const grp = (o?: Partial<S.GroupDetail>): S.GroupDetail => ({ ...BASE, ...o });
const DRAWN = grp({
  status: 'DRAWN',
  activeDrawRound: { drawId: 'd1', roundNumber: 2, drawnAt: TS },
});
const MEM = grp({
  currentUser: { uid: 'u-b', role: 'MEMBER', isParticipating: true },
  invite: null,
});
const ok = <T,>(v: T) => vi.fn(async () => v);
const err = (st: number, c: S.ApiErrorCode, k: S.I18nMessageKey) => new ApiClientError(st, c, k);
const mk = (o?: Partial<GroupsApiClient>): GroupsApiClient =>
  ({
    getGroupDetail: ok(BASE),
    getGroupInvite: ok({
      ...META,
      inviteToken: 'srv',
      inviteUrl: `${U}srv`,
      inviteCode: 'K9M4-X7P2',
    }),
    archiveGroup: ok({ id: 'g1', status: 'ARCHIVED', preArchiveStatus: 'OPEN', updatedAt: TS }),
    unarchiveGroup: ok({ id: 'g1', status: 'OPEN', preArchiveStatus: null, updatedAt: TS }),
    removeMember: ok({
      groupId: 'g1',
      removedUid: 'u-b',
      status: 'REDRAW_REQUIRED',
      participatingCount: 0,
      removedExclusionsCount: 0,
    }),
    rotateGroupInvite: ok({
      inviteToken: 'rot',
      inviteUrl: `${U}rot`,
      inviteCode: 'W8N3-Y6Q4',
      inviteEnabled: true,
      rotatedAt: TS,
    }),
    revokeGroupInvite: ok({ groupId: 'g1', inviteEnabled: false, hasActiveToken: false }),
    sendInviteEmails: ok({ sentCount: 2, inviteEmailCount: 2, inviteEmailCap: 100 }),
    sendWishlistReminders: ok({
      attemptedCount: 1,
      sentCount: 1,
      failedCount: 0,
      lastSentAt: TS,
      nextAvailableAt: '2026-12-11T18:30:00.000Z',
    }),
    updateMemberLabel: ok({ member: { ...BOB, adminLabel: 'Bob (Design)' } }),
    leaveGroup: ok(undefined),
    ...o,
  }) as unknown as GroupsApiClient;
const mount = (o: Partial<H.UseGroupDetailOptions>) =>
  renderHook(() => H.useGroupDetail({ groupId: 'g1', groupsApiClient: mk(), ...o }));

describe('useGroupDetail', () => {
  it('hydrates initialInvite, scrubs history once, fetches ADMIN invite, skips MEMBER, maps 403/404', async () => {
    const [cSeed, onClear] = [mk(), vi.fn()];
    const seed: H.InitialInviteCredentials | null = {
      inviteToken: 'seed',
      inviteUrl: `${U}seed`,
      inviteCode: 'K9M4-X7P2',
    };
    const hSeed = renderHook(
      (p: { inv: H.InitialInviteCredentials | null }) =>
        H.useGroupDetail({
          groupId: 'g1',
          groupsApiClient: cSeed,
          initialInvite: p.inv,
          onClearInitialInvite: onClear,
        }),
      { initialProps: { inv: seed as H.InitialInviteCredentials | null } },
    );
    expect(onClear).toHaveBeenCalledTimes(1);
    hSeed.rerender({ inv: null });
    await waitFor(() => expect(hSeed.result.current.status).toBe('ready'));
    expect(hSeed.result.current.inviteCredentials?.inviteToken).toBe('seed');
    expect(hSeed.result.current.inviteCredentials?.inviteCode).toBe('K9M4-X7P2');
    expect(cSeed.getGroupInvite).not.toHaveBeenCalled();
    expect(onClear).toHaveBeenCalledTimes(1);

    const [cAdm, cMem] = [mk(), mk({ getGroupDetail: ok(MEM) })];
    const [hAdm, hMem] = [mount({ groupsApiClient: cAdm }), mount({ groupsApiClient: cMem })];
    await waitFor(() => expect(hAdm.result.current.inviteStatus).toBe('ready'));
    expect(hAdm.result.current.inviteCredentials?.inviteToken).toBe('srv');
    expect(hAdm.result.current.inviteCredentials?.inviteCode).toBe('K9M4-X7P2');
    expect(cAdm.getGroupInvite).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(hMem.result.current.status).toBe('ready'));
    expect(hMem.result.current.inviteStatus).toBe('idle');
    expect(cMem.getGroupInvite).not.toHaveBeenCalled();

    const rej = (e: ApiClientError) => mk({ getGroupDetail: vi.fn().mockRejectedValue(e) });
    const h404 = mount({ groupsApiClient: rej(err(404, 'NOT_FOUND', 'errors.notFound')) });
    const h403 = mount({ groupsApiClient: rej(err(403, 'FORBIDDEN', 'errors.forbidden')) });
    await waitFor(() => expect(h404.result.current.status).toBe('not-found'));
    await waitFor(() => expect(h403.result.current.status).toBe('forbidden'));
  });

  it('refreshes state on mutations, invokes exit callback, and surfaces errors', async () => {
    const onExit = vi.fn();
    const c = mk({ getGroupDetail: ok(DRAWN) });
    const { result: r } = mount({ groupsApiClient: c, onGroupDeletedOrLeft: onExit });
    await waitFor(() => expect(r.current.inviteStatus).toBe('ready'));
    const rmOk = await act(() => r.current.removeMember('u-b', { confirmRedrawRequired: true }));
    expect(rmOk).toEqual({ ok: true });
    expect(r.current.group?.status).toBe('REDRAW_REQUIRED');
    expect(r.current.group?.activeDrawRound).toBeNull();
    expect(r.current.group?.members).toHaveLength(1);
    await act(async () => {
      await r.current.archiveGroup();
      await r.current.unarchiveGroup();
      await r.current.rotateInvite();
    });
    expect(r.current.inviteCredentials).toMatchObject({
      inviteToken: 'rot',
      inviteUrl: `${U}rot`,
      inviteCode: 'W8N3-Y6Q4',
    });
    await act(async () => {
      await r.current.revokeInvite();
      await r.current.leaveGroup();
    });
    expect(r.current.group?.status).toBe('OPEN');
    expect(r.current.inviteCredentials?.hasActiveToken).toBe(false);
    expect(r.current.inviteCredentials?.inviteCode).toBeNull();
    expect(onExit).toHaveBeenCalledTimes(1);
    const rej = vi.fn().mockRejectedValue(err(409, 'GROUP_ARCHIVED', 'errors.groupArchived'));
    const hErr = mount({ groupsApiClient: mk({ archiveGroup: rej }) });
    await waitFor(() => expect(hErr.result.current.status).toBe('ready'));
    const fail = await act(() => hErr.result.current.archiveGroup());
    expect(fail).toEqual({ ok: false, errorKey: 'errors.groupArchived', code: 'GROUP_ARCHIVED' });
    expect(hErr.result.current.actionErrorKey).toBe('errors.groupArchived');
  });
});

describe('useGroupDetail isolation, busy guard & invite credential preservation', () => {
  it('preserves active invite URL on null-credential toggle and reloads if previously missing', async () => {
    const toggle = vi.fn(async (_: string, i: S.UpdateInviteSettingsRequest) => ({
      groupId: 'g1',
      status: 'OPEN' as const,
      inviteEnabled: i.inviteEnabled,
      hasActiveToken: true,
      inviteToken: null,
      inviteUrl: null,
      inviteCode: null,
    }));
    const c1 = mk({ updateGroupInviteSettings: toggle });
    const h1 = mount({ groupsApiClient: c1 });
    await waitFor(() => expect(h1.result.current.inviteStatus).toBe('ready'));
    await act(() => h1.result.current.updateInviteSettings({ inviteEnabled: false }));
    expect(h1.result.current.inviteCredentials).toMatchObject({
      inviteEnabled: false,
      hasActiveToken: true,
      inviteToken: 'srv',
      inviteUrl: `${U}srv`,
      inviteCode: 'K9M4-X7P2',
    });
    await act(() => h1.result.current.updateInviteSettings({ inviteEnabled: true }));
    expect(h1.result.current.inviteCredentials).toMatchObject({
      inviteEnabled: true,
      hasActiveToken: true,
      inviteToken: 'srv',
      inviteUrl: `${U}srv`,
      inviteCode: 'K9M4-X7P2',
    });
    expect(c1.getGroupInvite).toHaveBeenCalledTimes(1);

    const regen = vi.fn(async () => ({
      groupId: 'g1',
      status: 'OPEN' as const,
      inviteEnabled: true,
      hasActiveToken: true,
      inviteToken: 'reg',
      inviteUrl: `${U}reg`,
      inviteCode: 'R4T7-Z2V5',
    }));
    const hReg = mount({ groupsApiClient: mk({ updateGroupInviteSettings: regen }) });
    await waitFor(() => expect(hReg.result.current.inviteStatus).toBe('ready'));
    await act(() => hReg.result.current.revokeInvite());
    expect(hReg.result.current.inviteCredentials?.inviteCode).toBeNull();
    await act(() => hReg.result.current.updateInviteSettings({ inviteEnabled: true }));
    expect(hReg.result.current.inviteCredentials).toMatchObject({
      inviteEnabled: true,
      hasActiveToken: true,
      inviteToken: 'reg',
      inviteUrl: `${U}reg`,
      inviteCode: 'R4T7-Z2V5',
    });

    const getInv = vi
      .fn()
      .mockRejectedValueOnce(err(500, 'INTERNAL_ERROR', 'errors.internalError'))
      .mockResolvedValueOnce({
        ...META,
        inviteEnabled: false,
        inviteToken: 'rec',
        inviteUrl: `${U}rec`,
        inviteCode: 'K9M4-X7P2',
      });
    const c2 = mk({ getGroupInvite: getInv, updateGroupInviteSettings: toggle });
    const h2 = mount({ groupsApiClient: c2 });
    await waitFor(() => expect(h2.result.current.inviteStatus).toBe('error'));
    await act(() => h2.result.current.updateInviteSettings({ inviteEnabled: false }));
    await waitFor(() => expect(h2.result.current.inviteCredentials?.inviteUrl).toBe(`${U}rec`));
    expect(h2.result.current.inviteCredentials?.inviteCode).toBe('K9M4-X7P2');
    expect(getInv).toHaveBeenCalledTimes(2);
  });
});

describe('useGroupDetail isolation & busy guard', () => {
  it('isolates groupId switches, ignores stale mutations, and blocks synchronous double-submit', async () => {
    let resolveDelete: (() => void) | undefined;
    let resolveArchive: ((v: S.ArchiveGroupResponse) => void) | undefined;
    const onExit = vi.fn();
    const g2 = grp({ id: 'g2', name: 'Second Group' });
    const c = mk({
      getGroupDetail: vi.fn(async (id: string) => (id === 'g2' ? g2 : BASE)),
      deleteGroup: vi.fn(() => new Promise<void>((r) => (resolveDelete = r))),
      archiveGroup: vi
        .fn()
        .mockRejectedValueOnce(err(409, 'GROUP_ARCHIVED', 'errors.groupArchived'))
        .mockImplementationOnce(
          () => new Promise<S.ArchiveGroupResponse>((r) => (resolveArchive = r)),
        ),
    });
    const h = renderHook(
      (p: { gid: string }) =>
        H.useGroupDetail({ groupId: p.gid, groupsApiClient: c, onGroupDeletedOrLeft: onExit }),
      { initialProps: { gid: 'g1' } },
    );
    await waitFor(() => expect(h.result.current.inviteStatus).toBe('ready'));
    await act(() => h.result.current.archiveGroup());
    expect(h.result.current.actionErrorKey).toBe('errors.groupArchived');

    let pendingDel: Promise<H.GroupActionResult> | undefined;
    act(() => {
      pendingDel = h.result.current.deleteGroup();
    });
    h.rerender({ gid: 'g2' });
    await waitFor(() => expect(h.result.current.group?.id).toBe('g2'));
    expect(h.result.current.actionErrorKey).toBeNull();
    expect(h.result.current.isBusy).toBe(false);
    await act(async () => {
      resolveDelete?.();
      await pendingDel;
    });
    expect(onExit).not.toHaveBeenCalled();

    let p1: Promise<H.GroupActionResult> | undefined;
    let p2: Promise<H.GroupActionResult> | undefined;
    act(() => {
      p1 = h.result.current.archiveGroup();
      p2 = h.result.current.archiveGroup();
    });
    expect(c.archiveGroup).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolveArchive?.({ id: 'g2', status: 'ARCHIVED', preArchiveStatus: 'OPEN', updatedAt: TS });
      await Promise.all([p1, p2]);
    });
    expect(h.result.current.group?.status).toBe('ARCHIVED');
  });

  it('applyDrawCompleted atomically syncs DRAWN status, activeDrawRound, and inviteEnabled=false', async () => {
    const c = mk();
    const { result } = mount({ groupsApiClient: c });
    await waitFor(() => expect(result.current.inviteStatus).toBe('ready'));
    const sum = {
      drawId: 'd9',
      roundNumber: 1,
      status: 'DRAWN' as const,
      participatingCount: 4,
      inviteEnabled: false as const,
      drawnAt: TS,
    };
    act(() => result.current.applyDrawCompleted(sum));
    expect(result.current.group).toMatchObject({
      status: 'DRAWN',
      activeDrawRound: { drawId: 'd9', roundNumber: 1, drawnAt: TS },
      invite: { inviteEnabled: false },
    });
    expect(result.current.inviteCredentials?.inviteEnabled).toBe(false);
    expect([c.getGroupDetail, c.getGroupInvite].map((f) => vi.mocked(f).mock.calls.length)).toEqual(
      [1, 1],
    );
  });
});

describe('useGroupDetail sendInviteEmails action', () => {
  it('syncs inviteEmailCount, blocks double-submit, handles errors, and guards group switches', async () => {
    let resolveSlow: ((v: S.SendInviteEmailsResponse) => void) | undefined;
    const sendMock = vi
      .fn<GroupsApiClient['sendInviteEmails']>()
      .mockResolvedValueOnce({ sentCount: 1, inviteEmailCount: 2, inviteEmailCap: 100 })
      .mockRejectedValueOnce(
        new ApiClientError(429, 'RATE_LIMITED', 'errors.rateLimited', undefined, 60),
      )
      .mockImplementationOnce(
        () => new Promise<S.SendInviteEmailsResponse>((r) => (resolveSlow = r)),
      );
    const g2 = grp({ id: 'g2', name: 'Second Group' });
    const c = mk({
      getGroupDetail: vi.fn(async (id: string) => (id === 'g2' ? g2 : BASE)),
      sendInviteEmails: sendMock,
    });
    const h = renderHook(
      (p: { gid: string }) => H.useGroupDetail({ groupId: p.gid, groupsApiClient: c }),
      { initialProps: { gid: 'g1' } },
    );
    await waitFor(() => expect(h.result.current.inviteStatus).toBe('ready'));

    const res1 = await act(() =>
      h.result.current.sendInviteEmails(['a@example.com', 'b@example.com']),
    );
    expect(res1).toEqual({
      ok: true,
      sentCount: 1,
      requestedCount: 2,
      inviteEmailCount: 2,
      inviteEmailCap: 100,
    });
    expect(h.result.current.group?.invite?.inviteEmailCount).toBe(2);
    expect(h.result.current.inviteCredentials).toMatchObject({
      inviteEmailCount: 2,
      inviteEmailCap: 100,
      inviteUrl: `${U}srv`,
      inviteCode: 'K9M4-X7P2',
    });

    const errRes = await act(() => h.result.current.sendInviteEmails(['c@example.com']));
    expect(errRes).toEqual({
      ok: false,
      errorKey: 'errors.rateLimited',
      code: 'RATE_LIMITED',
      retryAfterSeconds: 60,
    });
    expect(h.result.current.actionErrorKey).toBeNull();
    expect(h.result.current.inviteCredentials?.inviteEmailCount).toBe(2);

    let p1: Promise<H.SendInviteEmailsActionResult> | undefined;
    let p2: Promise<H.SendInviteEmailsActionResult> | undefined;
    act(() => {
      p1 = h.result.current.sendInviteEmails(['d@example.com']);
      p2 = h.result.current.sendInviteEmails(['e@example.com']);
    });
    expect(h.result.current.isSendingInviteEmails).toBe(true);
    expect(await p2).toEqual({ ok: false, errorKey: 'errors.conflict' });
    expect(sendMock).toHaveBeenCalledTimes(3);

    h.rerender({ gid: 'g2' });
    expect(h.result.current.isSendingInviteEmails).toBe(false);
    await waitFor(() => expect(h.result.current.group?.id).toBe('g2'));
    await waitFor(() => expect(h.result.current.inviteStatus).toBe('ready'));
    await act(async () => {
      resolveSlow?.({ sentCount: 1, inviteEmailCount: 99, inviteEmailCap: 100 });
      expect(await p1).toEqual({ ok: false, errorKey: 'common.unexpectedError' });
    });
    expect(h.result.current.group?.invite?.inviteEmailCount).toBe(0);
    expect(h.result.current.inviteCredentials?.inviteEmailCount).toBe(0);
  });
});

describe('useGroupDetail updateMemberLabel action', () => {
  it('patches member adminLabel in place without refetch/draw disruption, isolates errors, and guards races', async () => {
    let resolveSlow: ((v: S.UpdateMemberLabelResponse) => void) | undefined;
    let resolveArchive: ((v: S.ArchiveGroupResponse) => void) | undefined;
    const labeledBob: S.GroupMember = { ...BOB, adminLabel: 'Bob (Design)' };
    const clearedBob: S.GroupMember = { ...BOB, adminLabel: null };
    const patchMock = vi
      .fn<GroupsApiClient['updateMemberLabel']>()
      .mockResolvedValueOnce({ member: labeledBob })
      .mockResolvedValueOnce({ member: clearedBob })
      .mockRejectedValueOnce(err(409, 'GROUP_ARCHIVED', 'errors.groupArchived'))
      .mockImplementationOnce(
        () => new Promise<S.UpdateMemberLabelResponse>((r) => (resolveSlow = r)),
      );
    const g2 = grp({ id: 'g2', name: 'Second Group' });
    const c = mk({
      getGroupDetail: vi.fn(async (id: string) => (id === 'g2' ? g2 : DRAWN)),
      updateMemberLabel: patchMock,
      archiveGroup: vi.fn(() => new Promise<S.ArchiveGroupResponse>((r) => (resolveArchive = r))),
    });
    const h = renderHook(
      (p: { gid: string }) => H.useGroupDetail({ groupId: p.gid, groupsApiClient: c }),
      { initialProps: { gid: 'g1' } },
    );
    await waitFor(() => expect(h.result.current.inviteStatus).toBe('ready'));

    const res1 = await act(() =>
      h.result.current.updateMemberLabel('u-b', { adminLabel: 'Bob (Design)' }),
    );
    expect(res1).toEqual({ ok: true, member: labeledBob });
    expect(h.result.current.group?.status).toBe('DRAWN');
    expect(h.result.current.group?.activeDrawRound?.drawId).toBe('d1');
    expect(h.result.current.group?.members.find((m) => m.uid === 'u-b')?.adminLabel).toBe(
      'Bob (Design)',
    );
    expect(c.getGroupDetail).toHaveBeenCalledTimes(1);

    const resClear = await act(() =>
      h.result.current.updateMemberLabel('u-b', { adminLabel: null }),
    );
    expect(resClear).toEqual({ ok: true, member: clearedBob });
    expect(h.result.current.group?.members.find((m) => m.uid === 'u-b')?.adminLabel).toBeNull();

    const resErr = await act(() =>
      h.result.current.updateMemberLabel('u-b', { adminLabel: 'Nope' }),
    );
    expect(resErr).toEqual({ ok: false, errorKey: 'errors.groupArchived', code: 'GROUP_ARCHIVED' });
    expect(h.result.current.actionErrorKey).toBeNull();

    let p1: Promise<H.UpdateMemberLabelActionResult> | undefined;
    let p2: Promise<H.UpdateMemberLabelActionResult> | undefined;
    act(() => {
      p1 = h.result.current.updateMemberLabel('u-b', { adminLabel: 'Slow' });
      p2 = h.result.current.updateMemberLabel('u-a', { adminLabel: 'Concurrent' });
    });
    expect(h.result.current.updatingMemberLabelUid).toBe('u-b');
    expect(await p2).toEqual({ ok: false, errorKey: 'errors.conflict' });
    expect(patchMock).toHaveBeenCalledTimes(4);

    h.rerender({ gid: 'g2' });
    expect(h.result.current.updatingMemberLabelUid).toBeNull();
    await waitFor(() => expect(h.result.current.group?.id).toBe('g2'));
    await act(async () => {
      resolveSlow?.({ member: { ...BOB, adminLabel: 'Leaked' } });
      expect(await p1).toEqual({ ok: false, errorKey: 'common.unexpectedError' });
    });
    expect(h.result.current.group?.members.find((m) => m.uid === 'u-b')?.adminLabel).toBeNull();

    let pArch: Promise<H.GroupActionResult> | undefined;
    let pBlocked: Promise<H.UpdateMemberLabelActionResult> | undefined;
    act(() => {
      pArch = h.result.current.archiveGroup();
      pBlocked = h.result.current.updateMemberLabel('u-b', { adminLabel: 'WhileBusy' });
    });
    expect(await pBlocked).toEqual({ ok: false, errorKey: 'errors.conflict' });
    await act(async () => {
      resolveArchive?.({ id: 'g2', status: 'ARCHIVED', preArchiveStatus: 'OPEN', updatedAt: TS });
      await pArch;
    });
  });
});

describe('useGroupDetail Feature 010 own wishlist sync & admin participation', () => {
  it('patches only participating Admin hasWishlist, no-ops for non-Admin/non-participating, and clears hasWishlist on participation toggle', async () => {
    const partAdmin: S.GroupDetail = grp({
      currentUser: { uid: 'u-a', role: 'ADMIN', isParticipating: true },
      members: [
        { ...ADM, isParticipating: true, hasWishlist: false },
        { ...BOB, hasWishlist: true },
      ],
      participatingCount: 2,
    });
    const toggleMock = vi
      .fn<GroupsApiClient['updateAdminParticipation']>()
      .mockResolvedValueOnce({
        groupId: 'g1',
        status: 'OPEN',
        isParticipating: false,
        participatingCount: 1,
        removedExclusionsCount: 0,
      })
      .mockResolvedValueOnce({
        groupId: 'g1',
        status: 'OPEN',
        isParticipating: true,
        participatingCount: 2,
        removedExclusionsCount: 0,
      });
    const cAdm = mk({
      getGroupDetail: ok(partAdmin),
      updateAdminParticipation: toggleMock,
    });
    const hAdm = mount({ groupsApiClient: cAdm });
    await waitFor(() => expect(hAdm.result.current.inviteStatus).toBe('ready'));

    act(() => hAdm.result.current.applyOwnWishlistSaved(true));
    expect(hAdm.result.current.group?.members.find((m) => m.uid === 'u-a')?.hasWishlist).toBe(true);
    expect(hAdm.result.current.group?.members.find((m) => m.uid === 'u-b')?.hasWishlist).toBe(true);

    const sameRef = hAdm.result.current.group;
    act(() => hAdm.result.current.applyOwnWishlistSaved(true));
    expect(hAdm.result.current.group).toBe(sameRef);

    await act(() => hAdm.result.current.updateAdminParticipation({ isParticipating: false }));
    expect(hAdm.result.current.group?.members.find((m) => m.uid === 'u-a')).toMatchObject({
      isParticipating: false,
      hasWishlist: null,
    });

    const nonPartRef = hAdm.result.current.group;
    act(() => hAdm.result.current.applyOwnWishlistSaved(true));
    expect(hAdm.result.current.group).toBe(nonPartRef);

    await act(() => hAdm.result.current.updateAdminParticipation({ isParticipating: true }));
    expect(hAdm.result.current.group?.members.find((m) => m.uid === 'u-a')).toMatchObject({
      isParticipating: true,
      hasWishlist: null,
    });

    act(() => hAdm.result.current.applyOwnWishlistSaved(true));
    expect(hAdm.result.current.group?.members.find((m) => m.uid === 'u-a')?.hasWishlist).toBe(true);

    const hMem = mount({ groupsApiClient: mk({ getGroupDetail: ok(MEM) }) });
    await waitFor(() => expect(hMem.result.current.status).toBe('ready'));
    const memRef = hMem.result.current.group;
    act(() => hMem.result.current.applyOwnWishlistSaved(true));
    expect(hMem.result.current.group).toBe(memRef);
    expect(hMem.result.current.group?.members.every((m) => m.hasWishlist === null)).toBe(true);
  });
});

describe('useGroupDetail Feature 010 sendWishlistReminders success & errors', () => {
  it('patches wishlistReminder on 200 OK and valid 429 cooldown, ignores invalid timestamp, and maps network errors', async () => {
    const nextIso = '2026-12-11T18:30:00.000Z';
    const cooldownIso = '2026-12-12T06:00:00.000Z';
    const sendMock = vi
      .fn<GroupsApiClient['sendWishlistReminders']>()
      .mockResolvedValueOnce({
        attemptedCount: 2,
        sentCount: 2,
        failedCount: 0,
        lastSentAt: TS,
        nextAvailableAt: nextIso,
      })
      .mockRejectedValueOnce(
        new ApiClientError(
          429,
          'WISHLIST_REMINDER_COOLDOWN',
          'errors.wishlistReminderCooldown',
          { nextAvailableAt: cooldownIso },
          3600,
        ),
      )
      .mockRejectedValueOnce(
        new ApiClientError(
          429,
          'WISHLIST_REMINDER_COOLDOWN',
          'errors.wishlistReminderCooldown',
          { nextAvailableAt: 'not-a-timestamp' },
          120,
        ),
      )
      .mockRejectedValueOnce(new Error('network-down'));
    const h = mount({ groupsApiClient: mk({ sendWishlistReminders: sendMock }) });
    await waitFor(() => expect(h.result.current.inviteStatus).toBe('ready'));

    const resOk = await act(() => h.result.current.sendWishlistReminders());
    expect(resOk).toEqual({
      ok: true,
      result: {
        attemptedCount: 2,
        sentCount: 2,
        failedCount: 0,
        lastSentAt: TS,
        nextAvailableAt: nextIso,
      },
    });
    expect(h.result.current.group?.wishlistReminder).toEqual({
      lastSentAt: TS,
      nextAvailableAt: nextIso,
    });

    const resCooldown = await act(() => h.result.current.sendWishlistReminders());
    expect(resCooldown).toEqual({
      ok: false,
      errorKey: 'errors.wishlistReminderCooldown',
      code: 'WISHLIST_REMINDER_COOLDOWN',
      retryAfterSeconds: 3600,
      nextAvailableAt: cooldownIso,
    });
    expect(h.result.current.group?.wishlistReminder).toEqual({
      lastSentAt: TS,
      nextAvailableAt: cooldownIso,
    });
    expect(h.result.current.actionErrorKey).toBeNull();

    const resInvalidTs = await act(() => h.result.current.sendWishlistReminders());
    expect(resInvalidTs).toEqual({
      ok: false,
      errorKey: 'errors.wishlistReminderCooldown',
      code: 'WISHLIST_REMINDER_COOLDOWN',
      retryAfterSeconds: 120,
    });
    expect(h.result.current.group?.wishlistReminder?.nextAvailableAt).toBe(cooldownIso);

    const resNet = await act(() => h.result.current.sendWishlistReminders());
    expect(resNet).toEqual({ ok: false, errorKey: 'errors.wishlistReminderDeliveryFailed' });
  });
});

describe('useGroupDetail Feature 010 sendWishlistReminders concurrency & group-switch guards', () => {
  it('blocks double-submit and discards stale 200 OK and stale 429 cooldown patches after group switch', async () => {
    const nextIso = '2026-12-11T18:30:00.000Z';
    const staleCooldownIso = '2026-12-13T00:00:00.000Z';
    let resolveSlow: ((v: S.SendWishlistRemindersResponse) => void) | undefined;
    let rejectStale429: ((e: unknown) => void) | undefined;
    const sendMock = vi
      .fn<GroupsApiClient['sendWishlistReminders']>()
      .mockImplementationOnce(
        () => new Promise<S.SendWishlistRemindersResponse>((r) => (resolveSlow = r)),
      )
      .mockImplementationOnce(
        () => new Promise<S.SendWishlistRemindersResponse>((_r, rej) => (rejectStale429 = rej)),
      );
    const emptyMeta = { lastSentAt: null, nextAvailableAt: null };
    const g2 = grp({ id: 'g2', name: 'Second Group', wishlistReminder: emptyMeta });
    const g3 = grp({ id: 'g3', name: 'Third Group', wishlistReminder: emptyMeta });
    const c = mk({
      getGroupDetail: vi.fn(async (id: string) => (id === 'g2' ? g2 : id === 'g3' ? g3 : BASE)),
      sendWishlistReminders: sendMock,
    });
    const h = renderHook(
      (p: { gid: string }) => H.useGroupDetail({ groupId: p.gid, groupsApiClient: c }),
      { initialProps: { gid: 'g1' } },
    );
    await waitFor(() => expect(h.result.current.inviteStatus).toBe('ready'));

    let p1: Promise<H.WishlistReminderActionResult> | undefined;
    let p2: Promise<H.WishlistReminderActionResult> | undefined;
    act(() => {
      p1 = h.result.current.sendWishlistReminders();
      p2 = h.result.current.sendWishlistReminders();
    });
    expect(h.result.current.isSendingWishlistReminders).toBe(true);
    expect(await p2).toEqual({ ok: false, errorKey: 'errors.conflict' });

    h.rerender({ gid: 'g2' });
    expect(h.result.current.isSendingWishlistReminders).toBe(false);
    await waitFor(() => expect(h.result.current.group?.id).toBe('g2'));
    await act(async () => {
      resolveSlow?.({
        attemptedCount: 1,
        sentCount: 1,
        failedCount: 0,
        lastSentAt: TS,
        nextAvailableAt: nextIso,
      });
      expect(await p1).toEqual({ ok: false, errorKey: 'common.unexpectedError' });
    });
    expect(h.result.current.group?.wishlistReminder).toEqual(emptyMeta);

    let pStale429: Promise<H.WishlistReminderActionResult> | undefined;
    act(() => {
      pStale429 = h.result.current.sendWishlistReminders();
    });
    h.rerender({ gid: 'g3' });
    await waitFor(() => expect(h.result.current.group?.id).toBe('g3'));
    await act(async () => {
      rejectStale429?.(
        new ApiClientError(
          429,
          'WISHLIST_REMINDER_COOLDOWN',
          'errors.wishlistReminderCooldown',
          { nextAvailableAt: staleCooldownIso },
          1800,
        ),
      );
      await pStale429;
    });
    expect(h.result.current.group?.wishlistReminder).toEqual(emptyMeta);
  });

  it('blocks sendWishlistReminders while a group mutation is in flight', async () => {
    let resolveArchive: ((v: S.ArchiveGroupResponse) => void) | undefined;
    const sendMock = vi.fn<GroupsApiClient['sendWishlistReminders']>();
    const c = mk({
      archiveGroup: vi.fn(() => new Promise<S.ArchiveGroupResponse>((r) => (resolveArchive = r))),
      sendWishlistReminders: sendMock,
    });
    const h = mount({ groupsApiClient: c });
    await waitFor(() => expect(h.result.current.inviteStatus).toBe('ready'));

    let pArch: Promise<H.GroupActionResult> | undefined;
    let pBlocked: Promise<H.WishlistReminderActionResult> | undefined;
    act(() => {
      pArch = h.result.current.archiveGroup();
      pBlocked = h.result.current.sendWishlistReminders();
    });
    expect(h.result.current.isBusy).toBe(true);
    expect(await pBlocked).toEqual({ ok: false, errorKey: 'errors.conflict' });
    expect(sendMock).not.toHaveBeenCalled();

    await act(async () => {
      resolveArchive?.({ id: 'g1', status: 'ARCHIVED', preArchiveStatus: 'OPEN', updatedAt: TS });
      await pArch;
    });
  });
});
