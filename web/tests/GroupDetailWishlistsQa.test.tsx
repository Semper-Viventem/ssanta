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
const ru = S.I18N_RESOURCES.ru.translation;
const TS = '2026-12-14T18:00:00.000Z';
const INV = {
  inviteEnabled: false,
  hasActiveToken: true,
  inviteEmailCount: 0,
  inviteEmailCap: 100,
};
const RND1 = { drawId: 'd1', roundNumber: 1, drawnAt: TS };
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
  mem('u-a', 'Alice', 'ADMIN', true),
  mem('u-b', 'Bob'),
  mem('u-c', 'Carol'),
  mem('u-d', 'Dave'),
];
const grp = (o?: Partial<S.GroupDetail>): S.GroupDetail => ({
  id: 'g1',
  name: 'North Pole',
  description: null,
  status: 'DRAWN',
  preArchiveStatus: null,
  budgetAmount: 50,
  budgetCurrency: 'USD',
  exchangeDate: '2026-12-25',
  createdAt: TS,
  updatedAt: TS,
  currentUser: { uid: 'u-b', role: 'MEMBER', isParticipating: true },
  members: MEMBERS,
  participatingCount: 4,
  activeDrawRound: RND1,
  invite: null,
  wishlistReminder: null,
  ...o,
});

const FEAS: S.FeasibilitySummary = {
  feasible: true,
  participatingCount: 4,
  minRequired: 3,
  reasonCode: null,
  diagnostic: null,
};
const ok = <T,>(v: T) => vi.fn(async () => v);

const DEFAULT_QA_STUBS = () => ({
  listQaThreads: ok({
    asSanta: {
      threadId: 't-s-1',
      role: 'SANTA' as const,
      giftee: { uid: 'u-c', displayName: 'Carol', adminLabel: null, avatarUrl: null },
      status: 'ACTIVE' as const,
      lastMessageAt: TS,
    },
    asGiftee: {
      threadId: 't-g-1',
      role: 'GIFTEE' as const,
      counterpartAliasKey: 'qa.yourSecretSanta' as const,
      status: 'ACTIVE' as const,
      lastMessageAt: TS,
    },
  }),
  listQaMessages: vi.fn(async (_gid: string, tid: string) => ({
    threadId: tid,
    viewerRole: tid === 't-s-1' ? ('SANTA' as const) : ('GIFTEE' as const),
    status: 'ACTIVE' as const,
    messages:
      tid === 't-g-1'
        ? [
            {
              id: 'm-g1',
              senderRole: 'SANTA' as const,
              isOwnMessage: false,
              body: 'Favorite tea?',
              createdAt: TS,
            },
          ]
        : [],
    nextCursor: null,
  })),
  sendQaMessage: vi.fn(async (_gid: string, tid: string, input: S.SendQaMessageRequest) => ({
    id: 'm-new',
    senderRole: tid === 't-s-1' ? ('SANTA' as const) : ('GIFTEE' as const),
    isOwnMessage: true,
    body: input.body,
    createdAt: TS,
  })),
});

const mk = (o?: Partial<GroupsApiClient>): GroupsApiClient =>
  ({
    getGroupDetail: ok(grp()),
    getGroupInvite: ok({
      ...INV,
      inviteToken: 'tok',
      inviteUrl: 'https://ssanta.example/invite/tok',
      inviteCode: 'K9M4-X7P2',
    }),
    sendInviteEmails: ok({ sentCount: 1, inviteEmailCount: 1, inviteEmailCap: 100 }),
    sendWishlistReminders: ok({
      attemptedCount: 2,
      sentCount: 2,
      failedCount: 0,
      lastSentAt: TS,
      nextAvailableAt: '2026-12-15T18:00:00.000Z',
    }),
    listExclusions: ok({ exclusions: [], feasibility: FEAS }),
    getMyAssignment: ok({
      drawId: 'd1',
      roundNumber: 1,
      giftee: { uid: 'u-c', displayName: 'Carol', adminLabel: null, avatarUrl: null },
      gifteeWishlistSummary: { itemCount: 2, visibility: 'SANTA_ONLY', updatedAt: TS },
      qaThreadId: 't-s-1',
    }),
    getGroupWishlists: ok({
      ownWishlist: null,
      otherWishlists: [
        {
          owner: { uid: 'u-c', displayName: 'Carol', adminLabel: null, avatarUrl: null },
          visibility: 'SANTA_ONLY',
          isAssignedGiftee: true,
          items: [
            {
              id: 'i-c1',
              title: 'French Press',
              url: 'https://shop.example/press',
              notes: 'Glass',
              approxPrice: 35,
              currency: null,
            },
          ],
          updatedAt: TS,
        },
      ],
    }),
    putMyWishlist: vi.fn(async (_gid, input: S.PutMyWishlistRequestInput) => {
      const parsed = S.PutMyWishlistRequestSchema.parse(input);
      return {
        ownerUid: 'u-b',
        visibility: parsed.visibility,
        items: parsed.items.map((item, idx) => ({
          id: item.id ?? `srv-${idx}`,
          title: item.title,
          url: item.url,
          notes: item.notes,
          approxPrice: item.approxPrice,
          currency: item.currency,
        })),
        updatedAt: TS,
      };
    }),
    ...DEFAULT_QA_STUBS(),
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

describe('GroupDetailRoute Wishlists & Anonymous Q&A flows', () => {
  it('renders assignment wishlist summary, saves personal wishlist, and exchanges anonymous Q&A messages', async () => {
    const u = userEvent.setup();
    const cl = mk();
    open(cl);

    expect(await screen.findByTestId('assignment-wishlist-summary')).toHaveTextContent(
      '2 wishlist items',
    );
    const gifteeCard = await screen.findByTestId('giftee-wishlist-card');
    expect(within(gifteeCard).getByText('French Press')).toBeInTheDocument();

    const myCard = screen.getByTestId('my-wishlist-card');
    expect(within(myCard).queryByRole('button', { name: /save wishlist/i })).toBeNull();
    expect(
      within(myCard).getByLabelText(new RegExp(en.wishlists.visibilityEveryone)),
    ).toBeChecked();
    await u.click(within(myCard).getByRole('button', { name: en.wishlists.addItemButton }));
    await u.type(within(myCard).getByLabelText(en.wishlists.itemTitleLabel), 'Board Game');
    await u.click(within(myCard).getByRole('button', { name: en.wishlists.addItemConfirm }));
    expect(await within(myCard).findByText(en.wishlists.savedNotice)).toBeInTheDocument();
    expect(cl.putMyWishlist).toHaveBeenCalledWith('g1', {
      visibility: 'EVERYONE',
      items: [{ title: 'Board Game', url: null, notes: null, approxPrice: null, currency: null }],
    });

    await u.click(within(myCard).getByLabelText(new RegExp(en.wishlists.visibilitySantaOnly)));
    expect(await within(myCard).findByText(en.wishlists.savedNotice)).toBeInTheDocument();
    expect(cl.putMyWishlist).toHaveBeenLastCalledWith('g1', {
      visibility: 'SANTA_ONLY',
      items: [
        {
          id: 'srv-0',
          title: 'Board Game',
          url: null,
          notes: null,
          approxPrice: null,
          currency: null,
        },
      ],
    });

    const qaCard = await screen.findByTestId('anonymous-qa-card');
    const santaPanel = await within(qaCard).findByTestId('qa-panel-santa');
    await u.type(within(santaPanel).getByLabelText(en.qa.composerLabel), 'Whole beans or ground?');
    await u.click(within(santaPanel).getByRole('button', { name: en.qa.sendButton }));
    expect(await within(santaPanel).findByText('Whole beans or ground?')).toBeInTheDocument();

    await u.click(within(qaCard).getByRole('tab', { name: en.qa.tabFromSanta }));
    const gifteePanel = await within(qaCard).findByTestId('qa-panel-giftee');
    expect(await within(gifteePanel).findByText('Favorite tea?')).toBeInTheDocument();
    expect(within(gifteePanel).getByText(en.qa.yourSecretSanta)).toBeInTheDocument();
    expect(within(gifteePanel).queryByText('Alice')).toBeNull();
  });
});

describe('GroupDetailRoute Wishlists & Q&A secrecy, empty states & i18n', () => {
  it('enforces non-participating Admin secrecy and renders empty wishlist summary for null and 0 items', async () => {
    const clOrg = mk({
      getGroupDetail: ok(
        grp({
          currentUser: { uid: 'u-a', role: 'ADMIN', isParticipating: false },
          invite: INV,
        }),
      ),
      getGroupWishlists: ok({
        ownWishlist: null,
        otherWishlists: [
          {
            owner: { uid: 'u-d', displayName: 'Dave', adminLabel: null, avatarUrl: null },
            visibility: 'EVERYONE',
            isAssignedGiftee: false,
            items: [],
            updatedAt: TS,
          },
        ],
      }),
    });
    open(clOrg);
    expect(await screen.findByTestId('my-wishlist-non-participating')).toHaveTextContent(
      en.wishlists.nonParticipatingNotice,
    );
    expect(await screen.findByTestId('other-wishlist-card')).toHaveTextContent('Dave');
    expect(screen.queryByTestId('anonymous-qa-card')).toBeNull();
    expect(clOrg.listQaThreads).not.toHaveBeenCalled();

    const clNullSummary = mk({
      getMyAssignment: ok({
        drawId: 'd1',
        roundNumber: 1,
        giftee: { uid: 'u-c', displayName: 'Carol', adminLabel: null, avatarUrl: null },
        gifteeWishlistSummary: null,
        qaThreadId: 't-s-1',
      }),
    });
    open(clNullSummary);
    expect(await screen.findByTestId('assignment-wishlist-summary')).toHaveTextContent(
      en.assignment.wishlistEmptySummary,
    );

    const clZeroItems = mk({
      getMyAssignment: ok({
        drawId: 'd1',
        roundNumber: 1,
        giftee: { uid: 'u-c', displayName: 'Carol', adminLabel: null, avatarUrl: null },
        gifteeWishlistSummary: { itemCount: 0, visibility: 'SANTA_ONLY', updatedAt: TS },
        qaThreadId: 't-s-1',
      }),
    });
    open(clZeroItems);
    expect(await screen.findByTestId('assignment-wishlist-summary')).toHaveTextContent(
      en.assignment.wishlistEmptySummary,
    );
  });

  it('renders localized Russian UI in DRAWN and keeps ARCHIVED-from-DRAWN read-only', async () => {
    const clRu = mk({
      getGroupDetail: ok(grp({ status: 'ARCHIVED', preArchiveStatus: 'DRAWN' })),
    });
    open(clRu, 'ru');

    expect(await screen.findByTestId('assignment-wishlist-summary')).toHaveTextContent(
      'Пожеланий в вишлисте: 2',
    );
    const qaCard = await screen.findByTestId('anonymous-qa-card');
    expect(within(qaCard).getByText(ru.qa.sectionTitle)).toBeInTheDocument();
    await waitFor(() =>
      expect(within(qaCard).getByText(ru.qa.archivedReadOnlyNotice)).toBeInTheDocument(),
    );
    expect(within(qaCard).queryByLabelText(ru.qa.composerLabel)).toBeNull();
    const myCard = screen.getByTestId('my-wishlist-card');
    expect(within(myCard).getByText(ru.wishlists.archivedReadOnlyNotice)).toBeInTheDocument();
    expect(within(myCard).queryByRole('button', { name: ru.wishlists.addItemButton })).toBeNull();
    expect(within(myCard).queryByRole('button', { name: /сохранить вишлист/i })).toBeNull();
  });
});

describe('GroupDetailRoute Feature 009 wishlist & Q&A adminLabel rendering', () => {
  it('renders adminLabel in GroupWishlistsCard and Santa Q&A while masking Santa adminLabel in Giftee Q&A', async () => {
    const u = userEvent.setup();
    const labeledMembers: S.GroupMember[] = [
      { ...mem('u-a', 'Alice', 'ADMIN', true), adminLabel: 'Secret Santa Admin' },
      mem('u-b', 'Bob'),
      { ...mem('u-c', 'CarolAlias'), adminLabel: 'Carol Real' },
      mem('u-d', 'Dave'),
    ];
    const cl = mk({
      getGroupDetail: ok(grp({ members: labeledMembers })),
      getMyAssignment: ok({
        drawId: 'd1',
        roundNumber: 1,
        giftee: {
          uid: 'u-c',
          displayName: 'CarolAlias',
          adminLabel: 'Carol Real',
          avatarUrl: null,
        },
        gifteeWishlistSummary: null,
        qaThreadId: 't-s-1',
      }),
      getGroupWishlists: ok({
        ownWishlist: null,
        otherWishlists: [
          {
            owner: {
              uid: 'u-c',
              displayName: 'CarolAlias',
              adminLabel: 'Carol Real',
              avatarUrl: null,
            },
            visibility: 'SANTA_ONLY',
            isAssignedGiftee: true,
            items: [],
            updatedAt: TS,
          },
        ],
      }),
      listQaThreads: ok({
        asSanta: {
          threadId: 't-s-1',
          role: 'SANTA',
          giftee: {
            uid: 'u-c',
            displayName: 'CarolAlias',
            adminLabel: 'Carol Real',
            avatarUrl: null,
          },
          status: 'ACTIVE',
          lastMessageAt: TS,
        },
        asGiftee: {
          threadId: 't-g-1',
          role: 'GIFTEE',
          counterpartAliasKey: 'qa.yourSecretSanta',
          status: 'ACTIVE',
          lastMessageAt: TS,
        },
      }),
    });
    open(cl);

    const gifteeWishlist = await screen.findByTestId('giftee-wishlist-card');
    expect(within(gifteeWishlist).getByText('Carol Real')).toBeInTheDocument();
    expect(within(gifteeWishlist).getByText('(CarolAlias)')).toBeInTheDocument();

    const qaCard = await screen.findByTestId('anonymous-qa-card');
    expect(
      await within(qaCard).findByRole('tab', { name: 'Ask Carol Real (CarolAlias)' }),
    ).toBeInTheDocument();
    await u.click(within(qaCard).getByRole('tab', { name: en.qa.tabFromSanta }));
    const gifteePanel = await within(qaCard).findByTestId('qa-panel-giftee');
    expect(gifteePanel).toHaveTextContent(en.qa.yourSecretSanta);
    expect(gifteePanel).not.toHaveTextContent('Secret Santa Admin');
    expect(gifteePanel).not.toHaveTextContent('Alice');
  });
});

describe('GroupDetailRoute Feature 010 live Admin wishlist status sync & reminder panel', () => {
  it('updates Admin wishlist pill and reminder missing count live on add/remove last item with zero extra group refetches, and hides both for MEMBER', async () => {
    const u = userEvent.setup();
    const adminMembers: S.GroupMember[] = [
      { ...mem('u-a', 'Alice', 'ADMIN', true), hasWishlist: false },
      { ...mem('u-b', 'Bob'), hasWishlist: true },
      { ...mem('u-c', 'Carol'), hasWishlist: false },
    ];
    const adminGroup = grp({
      currentUser: { uid: 'u-a', role: 'ADMIN', isParticipating: true },
      members: adminMembers,
      participatingCount: 3,
      invite: INV,
      wishlistReminder: { lastSentAt: null, nextAvailableAt: null },
    });
    const cl = mk({
      getGroupDetail: ok(adminGroup),
      getGroupWishlists: ok({ ownWishlist: null, otherWishlists: [] }),
    });
    open(cl);

    const membersCard = await screen.findByTestId('group-members-card');
    const aliceRow = within(membersCard).getByText('Alice').closest('li')!;
    const bobRow = within(membersCard).getByText('Bob').closest('li')!;
    const carolRow = within(membersCard).getByText('Carol').closest('li')!;
    expect(within(aliceRow).getByTestId('member-wishlist-missing')).toBeInTheDocument();
    expect(within(bobRow).getByTestId('member-wishlist-ready')).toBeInTheDocument();
    expect(within(carolRow).getByTestId('member-wishlist-missing')).toBeInTheDocument();

    const reminderPanel = screen.getByTestId('wishlist-reminder-panel');
    expect(
      within(reminderPanel).getByText('2 participating members have not added a wishlist yet.'),
    ).toBeInTheDocument();

    const myCard = screen.getByTestId('my-wishlist-card');
    await u.click(within(myCard).getByRole('button', { name: en.wishlists.addItemButton }));
    await u.type(within(myCard).getByLabelText(en.wishlists.itemTitleLabel), 'Wool Socks');
    await u.click(within(myCard).getByRole('button', { name: en.wishlists.addItemConfirm }));
    expect(await within(myCard).findByText(en.wishlists.savedNotice)).toBeInTheDocument();

    expect(within(aliceRow).getByTestId('member-wishlist-ready')).toBeInTheDocument();
    expect(
      within(reminderPanel).getByText(en.wishlists.reminderMissingSummaryOne),
    ).toBeInTheDocument();

    await u.click(within(myCard).getByRole('button', { name: en.wishlists.removeItemButton }));
    expect(await within(myCard).findByText(en.wishlists.emptyOwnTitle)).toBeInTheDocument();
    expect(within(aliceRow).getByTestId('member-wishlist-missing')).toBeInTheDocument();
    expect(
      within(reminderPanel).getByText('2 participating members have not added a wishlist yet.'),
    ).toBeInTheDocument();

    const putCountBeforeVis = vi.mocked(cl.putMyWishlist).mock.calls.length;
    await u.click(within(myCard).getByLabelText(new RegExp(en.wishlists.visibilitySantaOnly)));
    expect(vi.mocked(cl.putMyWishlist).mock.calls.length).toBe(putCountBeforeVis);
    expect(cl.getGroupDetail).toHaveBeenCalledTimes(1);

    await u.click(
      within(reminderPanel).getByRole('button', { name: en.wishlists.reminderSendButton }),
    );
    expect(cl.sendWishlistReminders).toHaveBeenCalledWith('g1');
    expect(await within(reminderPanel).findByRole('status')).toHaveTextContent(
      'Wishlist reminders sent: 2.',
    );

    const memberCl = mk({
      getGroupDetail: ok(
        grp({
          currentUser: { uid: 'u-b', role: 'MEMBER', isParticipating: true },
          members: [
            { ...mem('u-a', 'Alice', 'ADMIN', true), hasWishlist: null },
            { ...mem('u-b', 'Bob'), hasWishlist: null },
          ],
          participatingCount: 2,
          invite: null,
          wishlistReminder: null,
        }),
      ),
    });
    open(memberCl);
    await screen.findByTestId('group-members-card');
    expect(screen.queryByTestId('wishlist-reminder-panel')).toBeNull();
    expect(screen.queryByTestId('member-wishlist-ready')).toBeNull();
    expect(screen.queryByTestId('member-wishlist-missing')).toBeNull();
  });
});
