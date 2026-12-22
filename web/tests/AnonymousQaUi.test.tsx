import * as S from '@ssanta/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createWebI18n } from '../src/adapters/i18n';
import type { GroupQaState } from '../src/state/use-group-qa';
import type { QaThreadMessagesState } from '../src/state/use-qa-thread-messages';
import { AnonymousQaCard } from '../src/ui/AnonymousQaCard';
import { QaThreadPanel } from '../src/ui/QaThreadPanel';
import type { TranslateFn } from '../src/ui/types';

const en = S.I18N_RESOURCES.en.translation;
const i18n = createWebI18n('en');
const tr: TranslateFn = (k, p) => (p ? i18n.t(k, p) : i18n.t(k));
const TS = '2026-12-14T15:00:00.000Z';

const BASE_GROUP: S.GroupDetail = {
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
  currentUser: { uid: 'u1', role: 'MEMBER', isParticipating: true },
  members: [],
  participatingCount: 4,
  activeDrawRound: { drawId: 'd1', roundNumber: 1, drawnAt: TS },
  invite: null,
  wishlistReminder: null,
};

const mkMessages = (o?: Partial<QaThreadMessagesState>): QaThreadMessagesState => ({
  status: 'ready',
  threadStatus: 'ACTIVE',
  messages: [],
  nextCursor: null,
  isLoadingMore: false,
  isSending: false,
  errorKey: null,
  sendErrorKey: null,
  loadMore: vi.fn(async () => undefined),
  refresh: vi.fn(),
  sendMessage: vi.fn(async (body) => ({
    ok: true as const,
    message: {
      id: 'm-new',
      senderRole: 'SANTA' as const,
      isOwnMessage: true,
      body,
      createdAt: TS,
    },
  })),
  clearSendError: vi.fn(),
  ...o,
});

const mkQa = (o?: Partial<GroupQaState>): GroupQaState => ({
  status: 'ready',
  asSanta: {
    threadId: 't-santa',
    role: 'SANTA',
    giftee: { uid: 'u2', displayName: 'Carol', adminLabel: null, avatarUrl: null },
    status: 'ACTIVE',
    lastMessageAt: TS,
  },
  asGiftee: {
    threadId: 't-giftee',
    role: 'GIFTEE',
    counterpartAliasKey: 'qa.yourSecretSanta',
    status: 'ACTIVE',
    lastMessageAt: TS,
  },
  errorKey: null,
  activeTab: 'SANTA',
  setActiveTab: vi.fn(),
  santaMessages: mkMessages({
    messages: [
      {
        id: 'ms1',
        senderRole: 'SANTA',
        isOwnMessage: true,
        body: 'Do you like dark chocolate?',
        createdAt: TS,
      },
      {
        id: 'ms2',
        senderRole: 'GIFTEE',
        isOwnMessage: false,
        body: 'Yes, 70% cocoa!',
        createdAt: TS,
      },
    ],
  }),
  gifteeMessages: mkMessages({
    messages: [
      {
        id: 'mg1',
        senderRole: 'SANTA',
        isOwnMessage: false,
        body: 'What is your scarf color preference?',
        createdAt: TS,
      },
    ],
  }),
  reloadThreads: vi.fn(),
  ...o,
});

describe('QaThreadPanel', () => {
  it('renders chronological bubbles, pagination, refresh, composer validation, and preserves draft on error', async () => {
    const u = userEvent.setup();
    const loadMore = vi.fn(async () => undefined);
    const refresh = vi.fn();
    const sendMessage = vi
      .fn<QaThreadMessagesState['sendMessage']>()
      .mockResolvedValueOnce({ ok: false, errorKey: 'errors.rateLimited' })
      .mockResolvedValueOnce({
        ok: true,
        message: {
          id: 'm3',
          senderRole: 'SANTA',
          isOwnMessage: true,
          body: 'Any allergies?',
          createdAt: TS,
        },
      });
    const ms = mkMessages({
      messages: [
        { id: 'm1', senderRole: 'SANTA', isOwnMessage: true, body: 'Shoe size?', createdAt: TS },
      ],
      nextCursor: 'cur_2',
      loadMore,
      refresh,
      sendMessage,
    });

    render(
      <QaThreadPanel
        role="SANTA"
        counterpartLabel="Carol"
        threadStatus="ACTIVE"
        groupStatus="DRAWN"
        messagesState={ms}
        locale="en"
        t={tr}
      />,
    );

    expect(screen.getByText('Shoe size?')).toBeInTheDocument();
    expect(screen.getByText(en.qa.senderYou)).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: en.qa.loadMoreButton }));
    expect(loadMore).toHaveBeenCalledTimes(1);
    await u.click(screen.getByRole('button', { name: en.qa.refreshButton }));
    expect(refresh).toHaveBeenCalledTimes(1);

    await u.click(screen.getByRole('button', { name: en.qa.sendButton }));
    expect(screen.getByRole('alert')).toHaveTextContent(en.errors.qaMessageBodyInvalid);

    const input = screen.getByLabelText(en.qa.composerLabel) as HTMLTextAreaElement;
    await u.type(input, 'Any allergies?');
    expect(screen.getByText('14 / 2000')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: en.qa.sendButton }));
    expect(sendMessage).toHaveBeenCalledWith('Any allergies?');
    expect(input.value).toBe('Any allergies?');

    await u.click(screen.getByRole('button', { name: en.qa.sendButton }));
    await waitFor(() => expect(input.value).toBe(''));
  });
});

describe('QaThreadPanel initial load & archived states', () => {
  it('disables Send during initial load while keeping composer mounted on manual refresh (H-1)', async () => {
    const u = userEvent.setup();
    const sendMessage = vi.fn<QaThreadMessagesState['sendMessage']>();
    const { rerender } = render(
      <QaThreadPanel
        role="SANTA"
        counterpartLabel="Carol"
        threadStatus="ACTIVE"
        groupStatus="DRAWN"
        messagesState={mkMessages({ status: 'loading', messages: [], sendMessage })}
        locale="en"
        t={tr}
      />,
    );
    expect(screen.getByRole('button', { name: en.qa.sendButton })).toBeDisabled();
    const input = screen.getByLabelText(en.qa.composerLabel) as HTMLTextAreaElement;
    await u.type(input, 'Draft in progress');
    expect(sendMessage).not.toHaveBeenCalled();

    rerender(
      <QaThreadPanel
        role="SANTA"
        counterpartLabel="Carol"
        threadStatus="ACTIVE"
        groupStatus="DRAWN"
        messagesState={mkMessages({
          status: 'loading',
          messages: [
            { id: 'm1', senderRole: 'SANTA', isOwnMessage: true, body: 'Hello', createdAt: TS },
          ],
          sendMessage,
        })}
        locale="en"
        t={tr}
      />,
    );
    expect((screen.getByLabelText(en.qa.composerLabel) as HTMLTextAreaElement).value).toBe(
      'Draft in progress',
    );
    expect(screen.getByRole('button', { name: en.qa.sendButton })).toBeEnabled();
  });

  it('hides composer and renders read-only notice when ARCHIVED', () => {
    render(
      <QaThreadPanel
        role="GIFTEE"
        counterpartLabel={en.qa.yourSecretSanta}
        threadStatus="ARCHIVED"
        groupStatus="ARCHIVED"
        messagesState={mkMessages({ threadStatus: 'ARCHIVED' })}
        locale="en"
        t={tr}
      />,
    );
    expect(screen.getByText(en.qa.archivedReadOnlyNotice)).toBeInTheDocument();
    expect(screen.queryByLabelText(en.qa.composerLabel)).toBeNull();
  });
});

describe('AnonymousQaCard', () => {
  it('omits Q&A in OPEN, ARCHIVED-from-OPEN, and for non-participating Admin; shows paused notice in REDRAW_REQUIRED', () => {
    const qa = mkQa();
    const { container, rerender } = render(
      <AnonymousQaCard
        group={{ ...BASE_GROUP, status: 'OPEN', activeDrawRound: null }}
        qaState={qa}
        locale="en"
        t={tr}
      />,
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <AnonymousQaCard
        group={{
          ...BASE_GROUP,
          status: 'ARCHIVED',
          preArchiveStatus: 'OPEN',
          activeDrawRound: null,
        }}
        qaState={qa}
        locale="en"
        t={tr}
      />,
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <AnonymousQaCard
        group={{ ...BASE_GROUP, currentUser: { uid: 'u1', role: 'ADMIN', isParticipating: false } }}
        qaState={qa}
        locale="en"
        t={tr}
      />,
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <AnonymousQaCard
        group={{ ...BASE_GROUP, status: 'REDRAW_REQUIRED', activeDrawRound: null }}
        qaState={qa}
        locale="en"
        t={tr}
      />,
    );
    expect(screen.getByTestId('anonymous-qa-card')).toHaveTextContent(en.qa.pausedNotice);
    expect(screen.queryByRole('tablist')).toBeNull();
  });
});

describe('AnonymousQaCard tabs, a11y & empty threads', () => {
  it('renders unmistakable dual-thread tabs and masks Santa identity completely in Giftee thread', async () => {
    const u = userEvent.setup();
    const setActiveTab = vi.fn();
    const qaSanta = mkQa({ activeTab: 'SANTA', setActiveTab });
    const { rerender } = render(
      <AnonymousQaCard group={BASE_GROUP} qaState={qaSanta} locale="en" t={tr} />,
    );

    const tablist = screen.getByRole('tablist', { name: en.qa.tabsAriaLabel });
    const santaTab = within(tablist).getByRole('tab', { name: 'Ask Carol' });
    const gifteeTab = within(tablist).getByRole('tab', { name: en.qa.tabFromSanta });
    const panel = screen.getByRole('tabpanel');
    expect(santaTab).toHaveAttribute('aria-selected', 'true');
    expect(gifteeTab).toHaveAttribute('aria-selected', 'false');
    expect(santaTab).toHaveAttribute('aria-controls', panel.id);
    expect(panel).toHaveAttribute('aria-labelledby', santaTab.id);
    expect(screen.getByTestId('qa-panel-santa')).toHaveTextContent('Do you like dark chocolate?');

    await u.click(gifteeTab);
    expect(setActiveTab).toHaveBeenCalledWith('GIFTEE');

    rerender(
      <AnonymousQaCard
        group={BASE_GROUP}
        qaState={mkQa({ activeTab: 'GIFTEE', setActiveTab })}
        locale="en"
        t={tr}
      />,
    );
    const updatedPanel = screen.getByRole('tabpanel');
    expect(gifteeTab).toHaveAttribute('aria-controls', updatedPanel.id);
    expect(updatedPanel).toHaveAttribute('aria-labelledby', gifteeTab.id);
    const gifteePanel = screen.getByTestId('qa-panel-giftee');
    expect(gifteePanel).toHaveTextContent('What is your scarf color preference?');
    expect(gifteePanel).toHaveTextContent(en.qa.yourSecretSanta);
    expect(gifteePanel).not.toHaveTextContent('Carol');
    expect(gifteePanel).not.toHaveTextContent('u2');
  });

  it('returns null when qaState is ready with neither asSanta nor asGiftee thread (L-2)', () => {
    const { container } = render(
      <AnonymousQaCard
        group={BASE_GROUP}
        qaState={mkQa({ status: 'ready', asSanta: null, asGiftee: null })}
        locale="en"
        t={tr}
      />,
    );
    expect(container.firstChild).toBeNull();
  });
});

describe('AnonymousQaCard Feature 009 adminLabel & Santa anonymity', () => {
  it('formats giftee adminLabel in Santa tab & panel while never leaking any member adminLabel in Giftee panel', () => {
    const groupWithLabels: S.GroupDetail = {
      ...BASE_GROUP,
      members: [
        {
          uid: 'u-santa',
          displayName: 'SantaHandle',
          adminLabel: 'Real Santa Name',
          avatarUrl: null,
          role: 'ADMIN',
          isParticipating: true,
          hasWishlist: null,
          joinedAt: TS,
        },
        {
          uid: 'u2',
          displayName: 'Fukidid',
          adminLabel: 'Alexey Petrov',
          avatarUrl: null,
          role: 'MEMBER',
          isParticipating: true,
          hasWishlist: null,
          joinedAt: TS,
        },
      ],
    };
    const labeledAsSanta: S.SantaQaThreadSummary = {
      threadId: 't-santa',
      role: 'SANTA',
      giftee: { uid: 'u2', displayName: 'Fukidid', adminLabel: 'Alexey Petrov', avatarUrl: null },
      status: 'ACTIVE',
      lastMessageAt: TS,
    };

    const { rerender } = render(
      <AnonymousQaCard
        group={groupWithLabels}
        qaState={mkQa({ activeTab: 'SANTA', asSanta: labeledAsSanta })}
        locale="en"
        t={tr}
      />,
    );
    expect(screen.getByRole('tab', { name: 'Ask Alexey Petrov (Fukidid)' })).toBeInTheDocument();
    expect(screen.getByTestId('qa-panel-santa')).toHaveTextContent('Alexey Petrov (Fukidid)');

    rerender(
      <AnonymousQaCard
        group={groupWithLabels}
        qaState={mkQa({ activeTab: 'GIFTEE', asSanta: labeledAsSanta })}
        locale="en"
        t={tr}
      />,
    );
    const gifteePanel = screen.getByTestId('qa-panel-giftee');
    expect(gifteePanel).toHaveTextContent(en.qa.yourSecretSanta);
    expect(gifteePanel).not.toHaveTextContent('Real Santa Name');
    expect(gifteePanel).not.toHaveTextContent('SantaHandle');
    expect(gifteePanel).not.toHaveTextContent('Alexey Petrov');
    expect(gifteePanel).not.toHaveTextContent('Fukidid');
  });
});
