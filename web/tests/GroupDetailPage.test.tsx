import * as S from '@ssanta/shared';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { GroupsApiClient } from '../src/adapters/groups-client';
import { ApiClientError } from '../src/adapters/http-client';
import { createWebI18n } from '../src/adapters/i18n';
import { GroupDetailRoute, type InitialInviteNavState } from '../src/routes/group-routes';
import type { TranslateFn } from '../src/ui/types';

type Rq = { confirmRedrawRequired?: boolean; isParticipating?: boolean; inviteEnabled?: boolean };
const en = S.I18N_RESOURCES.en.translation;
const [g, inv, m, e, c] = [en.groups, en.invites, en.members, en.errors, en.common];
const i18n = createWebI18n('en');
const tr: TranslateFn = (k, p) => (p ? i18n.t(k, p) : i18n.t(k));
const [TS, U] = ['2026-12-10T18:30:00.000Z', 'https://ssanta.example/invite/'] as const;
const INV = { inviteEnabled: true, hasActiveToken: true, inviteEmailCount: 0, inviteEmailCap: 100 };
const ARCH = { id: 'g1', status: 'ARCHIVED', preArchiveStatus: 'OPEN', updatedAt: TS } as const;
const MB = { adminLabel: null, avatarUrl: null, hasWishlist: null, joinedAt: TS } as const;
const grp = (o?: Partial<S.GroupDetail>): S.GroupDetail => ({
  id: 'g1',
  name: 'Office Santa',
  description: 'Handmade',
  status: 'OPEN',
  preArchiveStatus: null,
  budgetAmount: 50,
  budgetCurrency: 'USD',
  exchangeDate: '2026-12-24',
  createdAt: TS,
  updatedAt: TS,
  currentUser: { uid: 'u-a', role: 'ADMIN', isParticipating: false },
  participatingCount: 1,
  activeDrawRound: null,
  invite: INV,
  wishlistReminder: null,
  members: [
    { ...MB, uid: 'u-a', displayName: 'Alice', role: 'ADMIN', isParticipating: false },
    { ...MB, uid: 'u-b', displayName: 'Bob', role: 'MEMBER', isParticipating: true },
  ],
  ...o,
});
const DRAWN = grp({
  status: 'DRAWN',
  activeDrawRound: { drawId: 'd1', roundNumber: 1, drawnAt: TS },
  invite: { ...INV, inviteEnabled: false },
});
const MEM = grp({
  currentUser: { uid: 'u-b', role: 'MEMBER', isParticipating: true },
  invite: null,
});
const ok = <T,>(v: T) => vi.fn(async () => v);
const err = (s: number, cd: S.ApiErrorCode, k: S.I18nMessageKey) => new ApiClientError(s, cd, k);
const ERR500 = err(500, 'INTERNAL_ERROR', 'errors.internalError');
const fail1 = <T,>(e1: Error, v: T) => vi.fn().mockRejectedValueOnce(e1).mockResolvedValueOnce(v);
const cr = (t: string, inviteEnabled = true, inviteCode: string | null = 'K9M4-X7P2') => ({
  ...INV,
  inviteEnabled,
  inviteToken: t,
  inviteUrl: U + t,
  inviteCode,
});
const res = (r?: boolean, x?: object) => ({
  groupId: 'g1',
  status: (r ? 'REDRAW_REQUIRED' : 'OPEN') as S.GroupStatus,
  participatingCount: 2,
  ...x,
});
const M3_STUBS = () => {
  const f: S.FeasibilitySummary = {
    feasible: false,
    participatingCount: 1,
    minRequired: 3,
    reasonCode: 'MIN_PARTICIPANTS_NOT_MET',
    diagnostic: { kind: 'MIN_PARTICIPANTS_NOT_MET', affectedMemberUids: [] },
  };
  return {
    listExclusions: ok({ exclusions: [], feasibility: f }),
    getMyAssignment: ok({
      drawId: 'd1',
      roundNumber: 1,
      giftee: { uid: 'u-a', displayName: 'Alice', adminLabel: null, avatarUrl: null },
      gifteeWishlistSummary: null,
      qaThreadId: 't1',
    }),
    getGroupWishlists: ok({ ownWishlist: null, otherWishlists: [] }),
    putMyWishlist: ok({
      ownerUid: 'u-b',
      visibility: 'SANTA_ONLY' as const,
      items: [],
      updatedAt: TS,
    }),
    listQaThreads: ok({ asSanta: null, asGiftee: null }),
    listQaMessages: ok({
      threadId: 't1',
      viewerRole: 'SANTA' as const,
      status: 'ACTIVE' as const,
      messages: [],
      nextCursor: null,
    }),
    sendQaMessage: ok({
      id: 'm1',
      senderRole: 'SANTA' as const,
      isOwnMessage: true,
      body: 'Hi',
      createdAt: TS,
    }),
  };
};
const mk = (o?: Partial<GroupsApiClient>): GroupsApiClient => {
  let hasActiveToken = true;
  return {
    getGroupDetail: ok(grp()),
    getGroupInvite: ok(cr('t1')),
    deleteGroup: ok(undefined),
    leaveGroup: ok(undefined),
    removeMember: vi.fn(async (_: string, __: string, i?: Rq) => res(i?.confirmRedrawRequired)),
    updateGroup: vi.fn(async (_: string, p: S.UpdateGroupRequest) => Object.assign(grp(), p)),
    updateAdminParticipation: vi.fn(async (_: string, i: Rq) => res(i.confirmRedrawRequired, i)),
    updateGroupInviteSettings: vi.fn(async (_: string, i: Rq) => {
      const enabled = Boolean(i.inviteEnabled);
      const regen = !hasActiveToken && enabled;
      if (regen) hasActiveToken = true;
      return {
        groupId: 'g1',
        status: (i.confirmRedrawRequired ? 'REDRAW_REQUIRED' : 'OPEN') as S.GroupStatus,
        inviteEnabled: enabled,
        hasActiveToken,
        inviteToken: regen ? 'tn' : null,
        inviteUrl: regen ? `${U}tn` : null,
        inviteCode: regen ? 'W8N3-Y6Q4' : null,
      };
    }),
    rotateGroupInvite: vi.fn(
      async () => ((hasActiveToken = true), { ...cr('t2', true, 'R4T7-Z2V5'), rotatedAt: TS }),
    ),
    revokeGroupInvite: vi.fn(async () => {
      hasActiveToken = false;
      return { groupId: 'g1', inviteEnabled: false, hasActiveToken: false };
    }),
    sendInviteEmails: ok({ sentCount: 1, inviteEmailCount: 1, inviteEmailCap: 100 }),
    sendWishlistReminders: ok({
      attemptedCount: 1,
      sentCount: 1,
      failedCount: 0,
      lastSentAt: TS,
      nextAvailableAt: '2026-12-11T18:30:00.000Z',
    }),
    archiveGroup: ok(ARCH),
    unarchiveGroup: ok({ id: 'g1', status: 'OPEN', preArchiveStatus: null, updatedAt: TS }),
    ...M3_STUBS(),
    ...o,
  } as unknown as GroupsApiClient;
};

let locState: unknown;
function Detail({ cl }: { cl: GroupsApiClient }) {
  locState = useLocation().state;
  return <GroupDetailRoute locale="en" groupsApiClient={cl} t={tr} />;
}
function open(cl: GroupsApiClient, state?: InitialInviteNavState) {
  cleanup();
  locState = undefined;
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/groups/g1', state }]}>
      <Routes>
        <Route path="/" element={<div data-testid="home" />} />
        <Route path="/groups/:groupId" element={<Detail cl={cl} />} />
      </Routes>
    </MemoryRouter>,
  );
}
const lbl = (s: string | RegExp) => screen.getByLabelText(s);
const btn = (name: string, r?: HTMLElement) =>
  (r ? within(r) : screen).getByRole('button', { name });
const hit = (fn: unknown, ...a: unknown[]) => expect(fn).toHaveBeenCalledWith('g1', ...a);
const hasAlert = async (s: string) => expect(await screen.findByRole('alert')).toHaveTextContent(s);
const hasTxt = async (s: string) => expect(await screen.findByText(s)).toBeInTheDocument();
const atHome = async () => expect(await screen.findByTestId('home')).toBeInTheDocument();
const noBtn = (name: string) => expect(screen.queryByRole('button', { name })).toBeNull();
async function tap(u: ReturnType<typeof userEvent.setup>, n: string, dlg?: string) {
  await u.click(btn(n));
  if (dlg) await u.click(btn(dlg, screen.getByRole('dialog')));
}

describe('GroupDetailPage Admin', () => {
  it('handles invite link and code copy/fallback, toggle/rotate/revoke/regenerate, and retry', async () => {
    const u = userEvent.setup();
    const writeText = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const cl = mk();
    open(cl, {
      initialInvite: { inviteToken: 'seed', inviteUrl: `${U}seed`, inviteCode: 'K9M4-X7P2' },
    });
    const inp = (await screen.findByLabelText(inv.sectionTitle)) as HTMLInputElement;
    const codeInp = lbl(inv.codeLabel) as HTMLInputElement;
    expect(inp.value).toBe(`${U}seed`);
    expect(codeInp.value).toBe('K9M4-X7P2');
    expect(codeInp.className).toContain('font-mono');
    expect(cl.getGroupInvite).not.toHaveBeenCalled();
    await waitFor(() => expect(locState).toBeNull());
    await tap(u, inv.copyLink);
    await hasTxt(inv.copiedNotice);
    await tap(u, inv.copyLink);
    expect(await screen.findByTestId('invite-copy-fallback')).toHaveTextContent(
      inv.copyFallbackNotice,
    );
    expect(document.activeElement).toBe(inp);
    await tap(u, inv.copyCode);
    expect(writeText).toHaveBeenLastCalledWith('K9M4-X7P2');
    await hasTxt(inv.codeCopiedNotice);
    await tap(u, inv.copyCode);
    expect(await screen.findByTestId('invite-code-copy-fallback')).toHaveTextContent(
      inv.copyCodeFallbackNotice,
    );
    expect(document.activeElement).toBe(codeInp);
    await tap(u, inv.disableLabel);
    hit(cl.updateGroupInviteSettings, { inviteEnabled: false });
    await hasTxt(inv.pausedNotice);
    expect(screen.queryByText(inv.revokedNotice)).toBeNull();
    expect((lbl(inv.sectionTitle) as HTMLInputElement).value).toBe(`${U}seed`);
    expect((lbl(inv.codeLabel) as HTMLInputElement).value).toBe('K9M4-X7P2');
    for (const k of [
      inv.copyLink,
      inv.copyCode,
      inv.enableLabel,
      inv.rotateButton,
      inv.revokeButton,
    ]) {
      expect(btn(k)).toBeInTheDocument();
    }
    await tap(u, inv.enableLabel);
    hit(cl.updateGroupInviteSettings, { inviteEnabled: true });
    await waitFor(() => expect(btn(inv.disableLabel)).toBeInTheDocument());
    expect(screen.queryByText(inv.pausedNotice)).toBeNull();
    expect((lbl(inv.sectionTitle) as HTMLInputElement).value).toBe(`${U}seed`);
    expect((lbl(inv.codeLabel) as HTMLInputElement).value).toBe('K9M4-X7P2');
    await u.click(btn(inv.rotateButton));
    const rotDlg = screen.getByRole('dialog');
    expect(within(rotDlg).getByText(inv.rotateConfirmBody)).toBeInTheDocument();
    await u.click(btn(inv.rotateButton, rotDlg));
    await waitFor(() => expect((lbl(inv.sectionTitle) as HTMLInputElement).value).toBe(`${U}t2`));
    expect((lbl(inv.codeLabel) as HTMLInputElement).value).toBe('R4T7-Z2V5');
    await tap(u, inv.revokeButton, inv.revokeButton);
    await u.click(await screen.findByRole('button', { name: inv.enableAndGenerateButton }));
    hit(cl.updateGroupInviteSettings, { inviteEnabled: true });
    await waitFor(() => expect((lbl(inv.sectionTitle) as HTMLInputElement).value).toBe(`${U}tn`));
    expect((lbl(inv.codeLabel) as HTMLInputElement).value).toBe('W8N3-Y6Q4');

    open(mk({ getGroupInvite: fail1(ERR500, cr('t1')) }));
    await hasAlert(e.internalError);
    await tap(u, c.retry);
    await waitFor(() => expect((lbl(inv.sectionTitle) as HTMLInputElement).value).toBe(`${U}t1`));
    expect((lbl(inv.codeLabel) as HTMLInputElement).value).toBe('K9M4-X7P2');
  });

  it('renders legacy code hint when active invite has no short code and clears code on revoke', async () => {
    const u = userEvent.setup();
    open(mk({ getGroupInvite: ok(cr('t1', true, null)) }));
    expect(((await screen.findByLabelText(inv.sectionTitle)) as HTMLInputElement).value).toBe(
      `${U}t1`,
    );
    expect(screen.queryByLabelText(inv.codeLabel)).toBeNull();
    await hasTxt(inv.legacyCodeHint);
    await tap(u, inv.revokeButton, inv.revokeButton);
    await screen.findByRole('button', { name: inv.enableAndGenerateButton });
    expect(screen.getAllByText(inv.revokedNotice).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByLabelText(inv.sectionTitle)).toBeNull();
    expect(screen.queryByLabelText(inv.codeLabel)).toBeNull();
  });
});

describe('GroupDetailPage Admin settings & lifecycle', () => {
  it('validates settings, toggles participation, confirms DRAWN, and archives/deletes', async () => {
    const u = userEvent.setup();
    const [rd, partRe] = [{ confirmRedrawRequired: true }, new RegExp(m.adminParticipationLabel)];
    const cl = mk({ archiveGroup: fail1(err(409, 'CONFLICT', 'errors.conflict'), ARCH) });
    open(cl);
    await screen.findByLabelText(inv.sectionTitle);
    expect(screen.getByText(m.adminParticipationOptOutNote)).toBeInTheDocument();
    for (const badAmt of ['-5', 'abc']) {
      await u.clear(lbl(g.budgetAmountLabel));
      await u.type(lbl(g.budgetAmountLabel), badAmt);
      await tap(u, g.saveChanges);
      await hasTxt(e.budgetAmountInvalid);
      expect(cl.updateGroup).not.toHaveBeenCalled();
    }
    await u.clear(lbl(g.budgetAmountLabel));
    await u.type(lbl(g.budgetAmountLabel), '50');
    await u.selectOptions(lbl(g.budgetCurrencyLabel), 'EUR');
    await tap(u, g.saveChanges);
    await hasTxt(g.savedNotice);
    hit(cl.updateGroup, expect.objectContaining({ budgetAmount: 50, budgetCurrency: 'EUR' }));
    await u.clear(lbl(g.budgetAmountLabel));
    await tap(u, g.saveChanges);
    await hasTxt(g.savedNotice);
    hit(cl.updateGroup, expect.objectContaining({ budgetAmount: null, budgetCurrency: null }));
    await waitFor(() => expect(lbl(g.budgetCurrencyLabel)).toHaveValue(S.DEFAULT_BUDGET_CURRENCY));
    await u.click(lbl(partRe));
    hit(cl.updateAdminParticipation, { isParticipating: true });
    await waitFor(() => expect(lbl(partRe)).toBeChecked());
    await tap(u, g.archiveButton, g.archiveButton);
    await hasAlert(e.conflict);
    await tap(u, g.archiveButton, g.archiveButton);
    expect((await screen.findAllByText(g.archivedReadOnlyNotice)).length).toBeGreaterThan(0);
    expect(btn(g.saveChanges)).toBeDisabled();
    expect(btn(inv.disableLabel)).toBeDisabled();
    noBtn(m.removeButton);
    await tap(u, g.unarchiveButton, g.unarchiveButton);
    await waitFor(() => expect(btn(g.saveChanges)).toBeEnabled());
    await tap(u, g.deleteButton, g.deleteButton);
    await atHome();
    hit(cl.deleteGroup);

    const cD1 = mk({ getGroupDetail: ok(DRAWN), getGroupInvite: ok(cr('t', false)) });
    open(cD1);
    await screen.findByLabelText(inv.sectionTitle);
    await tap(u, inv.enableLabel, c.confirm);
    hit(cD1.updateGroupInviteSettings, { inviteEnabled: true, ...rd });

    const cD2 = mk({ getGroupDetail: ok(DRAWN) });
    open(cD2);
    await screen.findByLabelText(partRe);
    await tap(u, m.removeButton, m.removeButton);
    hit(cD2.removeMember, 'u-b', rd);
    const cD3 = mk({ getGroupDetail: ok(DRAWN) });
    open(cD3);
    await u.click(await screen.findByLabelText(partRe));
    await u.click(btn(c.confirm, screen.getByRole('dialog')));
    hit(cD3.updateAdminParticipation, { isParticipating: true, ...rd });
  });
});

describe('GroupDetailPage Member & errors', () => {
  it('hides admin cards for MEMBER, handles OPEN/DRAWN leave, and renders 403/404/error', async () => {
    const u = userEvent.setup();
    const cMem = mk({ getGroupDetail: ok(MEM) });
    open(cMem);
    await screen.findByRole('heading', { name: 'Office Santa' });
    for (const k of [inv.sectionTitle, g.settingsHeading, g.dangerZoneHeading]) {
      expect(screen.queryByText(k)).toBeNull();
    }
    await tap(u, m.leaveButton, m.leaveButton);
    await atHome();
    hit(cMem.leaveGroup);

    open(mk({ getGroupDetail: ok({ ...MEM, status: 'DRAWN' }) }));
    await hasTxt(m.leaveDisabledPostDraw);
    noBtn(m.leaveButton);

    for (const [sc, code, k, msg] of [
      [403, 'FORBIDDEN', 'errors.forbidden', e.forbidden],
      [404, 'NOT_FOUND', 'errors.notFound', e.notFound],
    ] as const) {
      open(mk({ getGroupDetail: vi.fn().mockRejectedValue(err(sc, code, k)) }));
      await hasAlert(msg);
      expect(screen.getByRole('link', { name: inv.backToDashboard })).toHaveAttribute('href', '/');
    }

    open(mk({ getGroupDetail: fail1(ERR500, grp()) }));
    await hasAlert(e.internalError);
    await tap(u, c.retry);
    expect(await screen.findByRole('heading', { name: 'Office Santa' })).toBeInTheDocument();
  });
});

function expectDomOrder(elements: readonly HTMLElement[]): void {
  for (let i = 0; i < elements.length - 1; i += 1) {
    const pos = elements[i]!.compareDocumentPosition(elements[i + 1]!);
    expect(pos & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
}

describe('GroupDetailPage adaptive layout, merged invite & recovery', () => {
  it('regenerates undecryptable invite via rotate-invite on DRAWN group without Re-Draw', async () => {
    const u = userEvent.setup();
    const cl = mk({
      getGroupDetail: ok(DRAWN),
      getGroupInvite: ok({
        ...INV,
        inviteEnabled: false,
        hasActiveToken: false,
        inviteToken: null,
        inviteUrl: null,
        inviteCode: null,
      }),
    });
    open(cl);
    const membersCard = await screen.findByTestId('group-members-card');
    const inviteSection = within(membersCard).getByTestId('group-invite-section');
    expect(inviteSection.className).not.toContain('ui-card');
    expect(await within(inviteSection).findByText(inv.regenerateNotice)).toBeInTheDocument();
    expect(within(inviteSection).queryByText(inv.revokedNotice)).toBeNull();

    await tap(u, inv.generateNewButton, inv.rotateButton);
    expect(cl.rotateGroupInvite).toHaveBeenCalledWith('g1');
    expect(cl.updateGroupInviteSettings).not.toHaveBeenCalled();
    await waitFor(() => expect((lbl(inv.sectionTitle) as HTMLInputElement).value).toBe(`${U}t2`));
    expect((lbl(inv.codeLabel) as HTMLInputElement).value).toBe('R4T7-Z2V5');
  });

  it('orders participant sections by priority and isolates admin controls for ADMIN vs MEMBER', async () => {
    const drawnAdmin = grp({
      status: 'DRAWN',
      activeDrawRound: { drawId: 'd1', roundNumber: 1, drawnAt: TS },
      currentUser: { uid: 'u-a', role: 'ADMIN', isParticipating: true },
      invite: { ...INV, inviteEnabled: false },
    });
    const qaThreads = ok({
      asSanta: {
        threadId: 't-s',
        role: 'SANTA' as const,
        giftee: { uid: 'u-b', displayName: 'Bob', adminLabel: null, avatarUrl: null },
        status: 'ACTIVE' as const,
        lastMessageAt: TS,
      },
      asGiftee: null,
    });
    open(mk({ getGroupDetail: ok(drawnAdmin), listQaThreads: qaThreads }));
    const assignment = await screen.findByTestId('my-assignment-card');
    const groupWishlists = screen.getByTestId('group-wishlists-card');
    const myWishlist = screen.getByTestId('my-wishlist-card');
    const qa = await screen.findByTestId('anonymous-qa-card');
    const members = screen.getByTestId('group-members-card');
    const adminControls = screen.getByTestId('admin-controls-section');

    expectDomOrder([assignment, groupWishlists, myWishlist, qa, members, adminControls]);
    expect(within(members).getByTestId('group-invite-section')).toBeInTheDocument();
    expect(within(adminControls).getByText(g.adminControlsHeading)).toBeInTheDocument();
    expect(within(adminControls).getByText(g.adminControlsBadge)).toBeInTheDocument();
    expect(within(adminControls).getByTestId('group-draw-card')).toBeInTheDocument();
    expect(within(adminControls).getByTestId('group-exclusions-card')).toBeInTheDocument();
    expect(within(adminControls).getByTestId('wishlist-reminder-panel')).toBeInTheDocument();
    expect(within(adminControls).getByText(g.settingsHeading)).toBeInTheDocument();
    expect(within(adminControls).getByText(g.dangerZoneHeading)).toBeInTheDocument();

    const drawnMember = {
      ...drawnAdmin,
      currentUser: { uid: 'u-b', role: 'MEMBER' as const, isParticipating: true },
      invite: null,
    };
    open(mk({ getGroupDetail: ok(drawnMember), listQaThreads: qaThreads }));
    const memAssignment = await screen.findByTestId('my-assignment-card');
    const memGroupWishlists = screen.getByTestId('group-wishlists-card');
    const memMyWishlist = screen.getByTestId('my-wishlist-card');
    const memQa = await screen.findByTestId('anonymous-qa-card');
    const memMembers = screen.getByTestId('group-members-card');

    expectDomOrder([memAssignment, memGroupWishlists, memMyWishlist, memQa, memMembers]);
    expect(within(memMembers).queryByTestId('group-invite-section')).toBeNull();
    expect(screen.queryByTestId('admin-controls-section')).toBeNull();
    expect(screen.queryByTestId('wishlist-reminder-panel')).toBeNull();
    expect(within(memMembers).queryByTestId('member-wishlist-ready')).toBeNull();
    expect(within(memMembers).queryByTestId('member-wishlist-missing')).toBeNull();
  });
});

function makeLiveSyncGroup(): S.GroupDetail {
  const mkM = (uid: string, displayName: string, role: S.MemberRole = 'MEMBER'): S.GroupMember => ({
    ...MB,
    uid,
    displayName,
    role,
    isParticipating: true,
  });
  return grp({
    status: 'DRAWN',
    activeDrawRound: { drawId: 'd1', roundNumber: 1, drawnAt: TS },
    currentUser: { uid: 'u-a', role: 'ADMIN', isParticipating: true },
    members: [mkM('u-a', 'Alice', 'ADMIN'), mkM('u-b', 'Fukidid'), mkM('u-c', 'Carol')],
    participatingCount: 3,
    invite: { ...INV, inviteEnabled: false },
  });
}

function makeLiveSyncClient() {
  const drawnAdmin = makeLiveSyncGroup();
  const fukidid = { uid: 'u-b', displayName: 'Fukidid', adminLabel: null, avatarUrl: null };
  return mk({
    getGroupDetail: ok(drawnAdmin),
    getGroupInvite: ok(cr('t1', false)),
    listExclusions: ok({
      exclusions: [
        {
          id: 'e1',
          sourceUid: 'u-b',
          targetUid: 'u-c',
          direction: 'BIDIRECTIONAL',
          createdAt: TS,
        },
      ],
      feasibility: {
        feasible: true,
        participatingCount: 3,
        minRequired: 3,
        reasonCode: null,
        diagnostic: null,
      },
    }),
    getMyAssignment: ok({
      drawId: 'd1',
      roundNumber: 1,
      giftee: fukidid,
      gifteeWishlistSummary: null,
      qaThreadId: 't-s',
    }),
    getGroupWishlists: ok({
      ownWishlist: null,
      otherWishlists: [
        {
          owner: fukidid,
          visibility: 'SANTA_ONLY',
          isAssignedGiftee: true,
          items: [],
          updatedAt: TS,
        },
      ],
    }),
    listQaThreads: ok({
      asSanta: {
        threadId: 't-s',
        role: 'SANTA',
        giftee: fukidid,
        status: 'ACTIVE',
        lastMessageAt: TS,
      },
      asGiftee: {
        threadId: 't-g',
        role: 'GIFTEE',
        counterpartAliasKey: 'qa.yourSecretSanta',
        status: 'ACTIVE',
        lastMessageAt: TS,
      },
    }),
    discloseMatchGraph: ok({
      drawId: 'd1',
      roundNumber: 1,
      pairs: [
        {
          giver: { uid: 'u-a', displayName: 'Alice', adminLabel: null },
          receiver: { uid: 'u-b', displayName: 'Fukidid', adminLabel: null },
        },
        {
          giver: { uid: 'u-b', displayName: 'Fukidid', adminLabel: null },
          receiver: { uid: 'u-c', displayName: 'Carol', adminLabel: null },
        },
      ],
    }),
    updateMemberLabel: vi.fn(
      async (_gid, memberUid: string, input: S.UpdateMemberLabelRequestInput) => ({
        member: {
          ...(drawnAdmin.members.find((x) => x.uid === memberUid) ?? drawnAdmin.members[1]!),
          adminLabel: input.adminLabel,
        },
      }),
    ),
  });
}

describe('GroupDetailPage Feature 009 cross-card live label sync', () => {
  it('propagates Admin label save and clear live across all cards and open MatchGraphPanel with zero refetches', async () => {
    const u = userEvent.setup();
    const cl = makeLiveSyncClient();
    open(cl);

    expect(await screen.findByTestId('assigned-giftee-name')).toHaveTextContent('Fukidid');
    await tap(u, en.draw.viewAllAssignmentsButton, en.draw.discloseConfirmAction);
    const graphPanel = await screen.findByTestId('disclosed-match-graph');
    expect(within(graphPanel).getAllByText('Fukidid')).toHaveLength(2);

    const membersCard = screen.getByTestId('group-members-card');
    await u.click(btn('Edit group label for Fukidid', membersCard));
    const editor = screen.getByTestId('member-label-editor-u-b');
    await u.type(within(editor).getByLabelText(m.labelInputLabel), 'Alexey Petrov');
    await u.click(btn(m.labelSaveButton, editor));

    const dual = 'Alexey Petrov (Fukidid)';
    await waitFor(() => expect(screen.getByTestId('assigned-giftee-name')).toHaveTextContent(dual));
    expect(screen.getByTestId('giftee-wishlist-card')).toHaveTextContent(dual);
    expect(screen.getByTestId('group-exclusions-card')).toHaveTextContent(`${dual} ↔ Carol`);
    expect(screen.getByRole('tab', { name: `Ask ${dual}` })).toBeInTheDocument();
    expect(screen.getByTestId('disclosed-match-graph')).toBeInTheDocument();
    expect(within(screen.getByTestId('disclosed-match-graph')).getAllByText(dual)).toHaveLength(2);

    const bobRow = within(membersCard).getByText('Alexey Petrov').closest('li')!;
    await u.click(btn(m.removeButton, bobRow));
    expect(screen.getByRole('dialog')).toHaveTextContent(dual);
    await u.click(btn(c.cancel, screen.getByRole('dialog')));

    expect(cl.getGroupDetail).toHaveBeenCalledTimes(1);
    expect(cl.getMyAssignment).toHaveBeenCalledTimes(1);
    expect(cl.getGroupWishlists).toHaveBeenCalledTimes(1);
    expect(cl.listExclusions).toHaveBeenCalledTimes(1);
    expect(cl.listQaThreads).toHaveBeenCalledTimes(1);
    expect(cl.discloseMatchGraph).toHaveBeenCalledTimes(1);

    await u.click(btn(`Edit group label for ${dual}`, membersCard));
    await u.click(btn(m.labelClearButton, screen.getByTestId('member-label-editor-u-b')));
    await waitFor(() =>
      expect(screen.getByTestId('assigned-giftee-name')).toHaveTextContent(/^Fukidid$/),
    );
    expect(screen.getByRole('tab', { name: 'Ask Fukidid' })).toBeInTheDocument();
    expect(
      within(screen.getByTestId('disclosed-match-graph')).getAllByText('Fukidid'),
    ).toHaveLength(2);
  });
});
