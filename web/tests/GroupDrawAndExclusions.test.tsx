import * as S from '@ssanta/shared';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { GroupsApiClient } from '../src/adapters/groups-client';
import { createWebI18n } from '../src/adapters/i18n';
import { GroupDetailRoute } from '../src/routes/group-routes';
import type { TranslateFn } from '../src/ui/types';

const en = S.I18N_RESOURCES.en.translation;
const [ex, dr, asg, inv, c] = [en.exclusions, en.draw, en.assignment, en.invites, en.common];
const TS = '2026-12-12T18:30:00.000Z';
const INV = { inviteEnabled: true, hasActiveToken: true, inviteEmailCount: 0, inviteEmailCap: 100 };
const mem = (
  uid: string,
  displayName: string,
  role: S.MemberRole = 'MEMBER',
  isParticipating = true,
) =>
  ({
    uid,
    displayName,
    adminLabel: null,
    avatarUrl: null,
    role,
    isParticipating,
    hasWishlist: null,
    joinedAt: TS,
  }) satisfies S.GroupMember;
const MEMBERS = [
  mem('u-a', 'Alice', 'ADMIN'),
  mem('u-b', 'Bob'),
  mem('u-c', 'Carol'),
  mem('u-d', 'Dave'),
];
const grp = (o?: Partial<S.GroupDetail>): S.GroupDetail => ({
  id: 'g1',
  name: 'North Pole',
  description: null,
  status: 'OPEN',
  preArchiveStatus: null,
  budgetAmount: 50,
  budgetCurrency: 'USD',
  exchangeDate: '2026-12-25',
  createdAt: TS,
  updatedAt: TS,
  currentUser: { uid: 'u-a', role: 'ADMIN', isParticipating: true },
  members: MEMBERS,
  participatingCount: 4,
  activeDrawRound: null,
  invite: INV,
  wishlistReminder: null,
  ...o,
});
const RND1 = { drawId: 'd1', roundNumber: 1, drawnAt: TS };
const F_OK: S.FeasibilitySummary = {
  feasible: true,
  participatingCount: 4,
  minRequired: 3,
  reasonCode: null,
  diagnostic: null,
};
const F_BAD: S.FeasibilitySummary = {
  ...F_OK,
  feasible: false,
  reasonCode: 'DRAW_INFEASIBLE',
  diagnostic: { kind: 'EXCLUSION_CONFLICT', affectedMemberUids: ['u-b', 'u-c'] },
};
const mkDraw = (n: number): S.DrawRoundSummary => ({
  drawId: `d${n}`,
  roundNumber: n,
  status: 'DRAWN',
  participatingCount: 4,
  inviteEnabled: false,
  drawnAt: TS,
});
const mkAsg = (
  n: number,
  uid: string,
  displayName: string,
  avatarUrl: string | null = null,
): S.MyAssignmentResponse => ({
  drawId: `d${n}`,
  roundNumber: n,
  giftee: { uid, displayName, adminLabel: null, avatarUrl },
  gifteeWishlistSummary: null,
  qaThreadId: `t${n}`,
});
const mkExc = (id: string, sourceUid: string, targetUid: string, direction: S.ExclusionDirection) =>
  ({ id, sourceUid, targetUid, direction, createdAt: TS }) satisfies S.ExclusionRule;
const [A1, A2] = [mkAsg(1, 'u-c', 'Carol', 'https://cdn.example/c.png'), mkAsg(2, 'u-d', 'Dave')];
const G1: S.DiscloseMatchGraphResponse = {
  drawId: 'd1',
  roundNumber: 1,
  pairs: [
    {
      giver: { uid: 'u-a', displayName: 'Alice', adminLabel: null },
      receiver: { uid: 'u-c', displayName: 'Carol', adminLabel: null },
    },
    {
      giver: { uid: 'u-b', displayName: 'Bob', adminLabel: null },
      receiver: { uid: 'u-d', displayName: 'Dave', adminLabel: null },
    },
  ],
};
const ok = <T,>(v: T) => vi.fn(async () => v);
const mk = (o?: Partial<GroupsApiClient>): GroupsApiClient =>
  ({
    getGroupDetail: ok(grp()),
    getGroupInvite: ok({
      ...INV,
      inviteToken: 't1',
      inviteUrl: 'https://ssanta.example/invite/t1',
      inviteCode: 'K9M4-X7P2',
    }),
    sendInviteEmails: ok({ sentCount: 1, inviteEmailCount: 1, inviteEmailCap: 100 }),
    listExclusions: ok({ exclusions: [], feasibility: F_OK }),
    createExclusion: ok({
      exclusion: mkExc('e1', 'u-a', 'u-b', 'BIDIRECTIONAL'),
      feasibility: F_OK,
    }),
    deleteExclusion: ok({ deletedId: 'e1', feasibility: F_OK }),
    executeDraw: ok(mkDraw(1)),
    executeRedraw: ok(mkDraw(2)),
    getMyAssignment: ok(A1),
    discloseMatchGraph: ok(G1),
    getGroupWishlists: ok({ ownWishlist: null, otherWishlists: [] }),
    putMyWishlist: ok({
      ownerUid: 'u-a',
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
    ...o,
  }) as unknown as GroupsApiClient;

function open(cl: GroupsApiClient, locale: S.Locale = 'en') {
  cleanup();
  const i18n = createWebI18n(locale);
  const tr: TranslateFn = (k, p) => (p ? i18n.t(k, p) : i18n.t(k));
  return render(
    <MemoryRouter initialEntries={['/groups/g1']}>
      <Routes>
        <Route path="/" element={<div data-testid="home" />} />
        <Route
          path="/groups/:groupId"
          element={<GroupDetailRoute locale={locale} groupsApiClient={cl} t={tr} />}
        />
      </Routes>
    </MemoryRouter>,
  );
}
const btn = (n: string, r?: HTMLElement) =>
  (r ? within(r) : screen).getByRole('button', { name: n });
const qId = (id: string) => screen.queryByTestId(id);
async function tap(
  u: ReturnType<typeof userEvent.setup>,
  n: string,
  dlgBtn?: string,
  r?: HTMLElement,
) {
  await u.click(btn(n, r));
  if (dlgBtn) await u.click(btn(dlgBtn, screen.getByRole('dialog')));
}

describe('Admin exclusions, draw, match-graph confirmation & ephemerality', () => {
  it('manages exclusions, disables infeasible draw, and executes draw with A-3 pause & reveal', async () => {
    const u = userEvent.setup();
    const createExclusion = vi
      .fn<GroupsApiClient['createExclusion']>()
      .mockResolvedValueOnce({
        exclusion: mkExc('e1', 'u-a', 'u-b', 'BIDIRECTIONAL'),
        feasibility: F_BAD,
      })
      .mockResolvedValueOnce({
        exclusion: mkExc('e2', 'u-b', 'u-c', 'ONE_WAY'),
        feasibility: F_OK,
      });
    const cl = mk({ createExclusion });
    open(cl);
    const card = await screen.findByTestId('group-exclusions-card');
    expect(await within(card).findByText(ex.emptyHint)).toBeInTheDocument();
    const [srcSel, tgtSel] = [
      within(card).getByLabelText(ex.sourceLabel),
      within(card).getByLabelText(ex.targetLabel),
    ];
    await u.selectOptions(srcSel, 'u-a');
    await u.selectOptions(tgtSel, 'u-a');
    expect(within(card).getByRole('alert')).toHaveTextContent(en.errors.selfExclusionNotAllowed);
    expect(btn(ex.addButton, card)).toBeDisabled();

    await u.selectOptions(tgtSel, 'u-b');
    await tap(u, ex.addButton, undefined, card);
    expect(createExclusion).toHaveBeenCalledWith('g1', {
      sourceUid: 'u-a',
      targetUid: 'u-b',
      direction: 'BIDIRECTIONAL',
    });
    expect(await within(card).findByText('Alice ↔ Bob')).toBeInTheDocument();
    expect(within(card).getByTestId('feasibility-warning')).toHaveTextContent('Bob, Carol');
    expect(btn(dr.runDrawButton)).toBeDisabled();

    await tap(u, ex.removeButton, undefined, card);
    await waitFor(() => expect(within(card).queryByText('Alice ↔ Bob')).toBeNull());
    await u.selectOptions(srcSel, 'u-b');
    await u.selectOptions(tgtSel, 'u-c');
    await u.selectOptions(within(card).getByLabelText(ex.directionLabel), 'ONE_WAY');
    await tap(u, ex.addButton, undefined, card);
    expect(await within(card).findByText('Bob → Carol')).toBeInTheDocument();

    await tap(u, dr.runDrawButton, dr.runDrawButton);
    expect(cl.executeDraw).toHaveBeenCalledWith('g1');
    const asgCard = await screen.findByTestId('my-assignment-card');
    expect(await within(asgCard).findByTestId('assigned-giftee-name')).toHaveTextContent('Carol');
    expect(within(asgCard).getByRole('img', { name: 'Carol' })).toHaveAttribute(
      'referrerPolicy',
      'no-referrer',
    );
    expect(screen.getByText(inv.pausedNotice)).toBeInTheDocument();
  });
});

describe('Admin match-graph confirmation, ephemerality, Re-Draw & ARCHIVED', () => {
  it('gates match graph behind confirmation, clears on hide/unmount, runs Re-Draw, and supports ARCHIVED read-only', async () => {
    const u = userEvent.setup();
    const drawn = grp({
      status: 'DRAWN',
      activeDrawRound: RND1,
      invite: { ...INV, inviteEnabled: false },
    });
    const getMyAssignment = vi
      .fn<GroupsApiClient['getMyAssignment']>()
      .mockResolvedValueOnce(A1)
      .mockResolvedValueOnce(A2)
      .mockResolvedValueOnce(A2);
    const cl = mk({ getGroupDetail: ok(drawn), getMyAssignment });
    const view = open(cl);
    expect(await screen.findByTestId('assigned-giftee-name')).toHaveTextContent('Carol');
    expect(cl.discloseMatchGraph).not.toHaveBeenCalled();
    expect(qId('disclosed-match-graph')).toBeNull();

    await tap(u, dr.viewAllAssignmentsButton, c.cancel);
    expect(cl.discloseMatchGraph).not.toHaveBeenCalled();

    await tap(u, dr.viewAllAssignmentsButton, dr.discloseConfirmAction);
    const gp = await screen.findByTestId('disclosed-match-graph');
    expect(cl.discloseMatchGraph).toHaveBeenCalledTimes(1);
    expect(within(gp).getByText('Dave')).toBeInTheDocument();
    await tap(u, dr.hideAssignmentsButton, undefined, gp);
    expect(qId('disclosed-match-graph')).toBeNull();

    await tap(u, dr.runRedrawButton, dr.runRedrawButton);
    expect(cl.executeRedraw).toHaveBeenCalledWith('g1');
    await waitFor(() =>
      expect(screen.getByTestId('assigned-giftee-name')).toHaveTextContent('Dave'),
    );
    expect(screen.getByTestId('active-draw-round')).toHaveTextContent('#2');

    view.unmount();
    open(cl);
    await screen.findByTestId('group-draw-card');
    expect(qId('disclosed-match-graph')).toBeNull();

    open(
      mk({
        getGroupDetail: ok(
          grp({ status: 'ARCHIVED', preArchiveStatus: 'DRAWN', activeDrawRound: RND1 }),
        ),
      }),
    );
    const dc = await screen.findByTestId('group-draw-card');
    expect(within(dc).queryByRole('button', { name: dr.runRedrawButton })).toBeNull();
    await tap(u, dr.viewAllAssignmentsButton, dr.discloseConfirmAction, dc);
    expect(await screen.findByTestId('disclosed-match-graph')).toBeInTheDocument();
  });
});

describe('Participant secrecy, non-participating Admin & REDRAW_REQUIRED', () => {
  it('enforces MEMBER secrecy, non-participating Admin 0-call notice, and REDRAW_REQUIRED in ru', async () => {
    const u = userEvent.setup();
    const clMem = mk({
      getGroupDetail: ok(
        grp({
          status: 'DRAWN',
          activeDrawRound: RND1,
          currentUser: { uid: 'u-b', role: 'MEMBER', isParticipating: true },
          invite: null,
        }),
      ),
    });
    open(clMem);
    expect(await screen.findByTestId('assigned-giftee-name')).toHaveTextContent('Carol');
    expect([qId('group-exclusions-card'), qId('group-draw-card')]).toEqual([null, null]);
    expect(
      [clMem.listExclusions, clMem.discloseMatchGraph].every(
        (f) => vi.mocked(f).mock.calls.length === 0,
      ),
    ).toBe(true);

    const clOrg = mk({
      getGroupDetail: ok(
        grp({
          status: 'DRAWN',
          activeDrawRound: RND1,
          currentUser: { uid: 'u-a', role: 'ADMIN', isParticipating: false },
          members: [mem('u-a', 'Alice', 'ADMIN', false), ...MEMBERS.slice(1)],
          participatingCount: 3,
        }),
      ),
    });
    open(clOrg);
    expect(await screen.findByTestId('my-assignment-non-participating')).toHaveTextContent(
      asg.nonParticipatingBody,
    );
    expect(clOrg.getMyAssignment).not.toHaveBeenCalled();
    const srcSel = within(screen.getByTestId('group-exclusions-card')).getByLabelText(
      ex.sourceLabel,
    );
    expect(within(srcSel).queryByRole('option', { name: 'Alice' })).toBeNull();

    const ru = S.I18N_RESOURCES.ru.translation;
    const clRu = mk({
      getGroupDetail: ok(grp({ status: 'REDRAW_REQUIRED', activeDrawRound: null })),
      getMyAssignment: ok(A2),
    });
    open(clRu, 'ru');
    const dc = await screen.findByTestId('group-draw-card');
    expect(within(dc).getByText(ru.draw.redrawRequiredSummary)).toBeInTheDocument();
    expect(qId('my-assignment-card')).toBeNull();
    expect(clRu.getMyAssignment).not.toHaveBeenCalled();
    await tap(u, ru.draw.runRedrawButton, ru.draw.runRedrawButton, dc);
    expect(await screen.findByTestId('assigned-giftee-name')).toHaveTextContent('Dave');
    expect(screen.getByText(ru.assignment.buyingForLead)).toBeInTheDocument();
  });

  it('disables AddExclusionForm on load error and renders archivedReadOnlyNotice for ARCHIVED non-drawn groups', async () => {
    open(mk({ listExclusions: vi.fn(async () => Promise.reject(new Error('boom'))) }));
    const card = await screen.findByTestId('group-exclusions-card');
    expect(await within(card).findByRole('button', { name: c.retry })).toBeInTheDocument();
    expect(within(card).getByLabelText(ex.sourceLabel)).toBeDisabled();
    expect(within(card).getByLabelText(ex.targetLabel)).toBeDisabled();
    expect(within(card).getByLabelText(ex.directionLabel)).toBeDisabled();
    expect(btn(ex.addButton, card)).toBeDisabled();

    open(
      mk({
        getGroupDetail: ok(
          grp({ status: 'ARCHIVED', preArchiveStatus: 'OPEN', activeDrawRound: null }),
        ),
      }),
    );
    const dc = await screen.findByTestId('group-draw-card');
    expect(within(dc).getByText(en.groups.archivedReadOnlyNotice)).toBeInTheDocument();
    expect(within(dc).queryAllByRole('button')).toHaveLength(0);
  });
});

describe('Feature 009 adminLabel rendering across draw, assignment & exclusions', () => {
  it('renders formatted adminLabel across MyAssignmentCard, GroupExclusionsCard, and MatchGraphPanel', async () => {
    const u = userEvent.setup();
    const labeledMembers: S.GroupMember[] = [
      { ...mem('u-a', 'Alice', 'ADMIN'), adminLabel: 'Alice (Org)' },
      { ...mem('u-b', 'xX_Bob_Xx'), adminLabel: 'Bob Smith' },
      { ...mem('u-c', 'CarolAlias'), adminLabel: 'Carol Jones' },
      mem('u-d', 'Dave'),
    ];
    const cl = mk({
      getGroupDetail: ok(grp({ status: 'DRAWN', activeDrawRound: RND1, members: labeledMembers })),
      listExclusions: ok({
        exclusions: [mkExc('e1', 'u-b', 'u-c', 'BIDIRECTIONAL')],
        feasibility: F_BAD,
      }),
      getMyAssignment: ok({
        drawId: 'd1',
        roundNumber: 1,
        giftee: {
          uid: 'u-c',
          displayName: 'CarolAlias',
          adminLabel: 'Carol Jones',
          avatarUrl: null,
        },
        gifteeWishlistSummary: null,
        qaThreadId: 't1',
      }),
      discloseMatchGraph: ok({
        drawId: 'd1',
        roundNumber: 1,
        pairs: [
          {
            giver: { uid: 'u-a', displayName: 'Alice', adminLabel: 'Alice (Org)' },
            receiver: { uid: 'u-c', displayName: 'CarolAlias', adminLabel: 'Carol Jones' },
          },
        ],
      }),
    });
    open(cl);

    const asgCard = await screen.findByTestId('my-assignment-card');
    expect(await within(asgCard).findByTestId('assigned-giftee-name')).toHaveTextContent(
      'Carol Jones (CarolAlias)',
    );
    expect(
      within(asgCard).getByRole('img', { name: 'Carol Jones (CarolAlias)' }),
    ).toHaveTextContent('CJ');

    const excCard = await screen.findByTestId('group-exclusions-card');
    expect(
      await within(excCard).findByText('Bob Smith (xX_Bob_Xx) ↔ Carol Jones (CarolAlias)'),
    ).toBeInTheDocument();
    expect(within(excCard).getByTestId('feasibility-warning')).toHaveTextContent(
      'Bob Smith (xX_Bob_Xx), Carol Jones (CarolAlias)',
    );
    expect(
      within(within(excCard).getByLabelText(ex.sourceLabel)).getByRole('option', {
        name: 'Bob Smith (xX_Bob_Xx)',
      }),
    ).toBeInTheDocument();

    await tap(u, dr.viewAllAssignmentsButton, dr.discloseConfirmAction);
    const graphPanel = await screen.findByTestId('disclosed-match-graph');
    expect(within(graphPanel).getByText('Alice (Org) (Alice)')).toBeInTheDocument();
    expect(within(graphPanel).getByText('Carol Jones (CarolAlias)')).toBeInTheDocument();
  });
});
