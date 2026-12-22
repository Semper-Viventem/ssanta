import * as S from '@ssanta/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createWebI18n } from '../src/adapters/i18n';
import { formatIsoTimestamp } from '../src/state/formatters';
import type { WishlistReminderActionResult } from '../src/state/use-group-detail';
import {
  GroupWishlistReminderPanel,
  type GroupWishlistReminderPanelProps,
} from '../src/ui/GroupWishlistReminderPanel';
import type { TranslateFn } from '../src/ui/types';

const en = S.I18N_RESOURCES.en.translation;
const ru = S.I18N_RESOURCES.ru.translation;
const TS = '2026-12-10T18:30:00.000Z';
const NEXT_ISO = '2026-12-11T18:30:00.000Z';
const NOW_BEFORE_COOLDOWN_END = Date.parse('2026-12-11T10:00:00.000Z');
const NOW_AFTER_COOLDOWN_END = Date.parse('2026-12-11T19:00:00.000Z');
const OK_REMINDER_OUTCOME: WishlistReminderActionResult = {
  ok: true,
  result: {
    attemptedCount: 2,
    sentCount: 2,
    failedCount: 0,
    lastSentAt: TS,
    nextAvailableAt: NEXT_ISO,
  },
};

function mkT(locale: S.Locale = 'en'): TranslateFn {
  const i18n = createWebI18n(locale);
  return (k, p) => (p ? i18n.t(k, p) : i18n.t(k));
}

function mkMember(
  uid: string,
  displayName: string,
  isParticipating: boolean,
  hasWishlist: boolean | null,
  role: S.MemberRole = 'MEMBER',
): S.GroupMember {
  return {
    uid,
    displayName,
    adminLabel: null,
    avatarUrl: null,
    role,
    isParticipating,
    hasWishlist,
    joinedAt: TS,
  };
}

function mkGroup(overrides?: Partial<S.GroupDetail>): S.GroupDetail {
  return {
    id: 'g1',
    name: 'Office Santa',
    description: null,
    status: 'OPEN',
    preArchiveStatus: null,
    budgetAmount: 50,
    budgetCurrency: 'USD',
    exchangeDate: '2026-12-24',
    createdAt: TS,
    updatedAt: TS,
    currentUser: { uid: 'u-a', role: 'ADMIN', isParticipating: true },
    members: [
      mkMember('u-a', 'Alice', true, true, 'ADMIN'),
      mkMember('u-b', 'Bob', true, false),
      mkMember('u-c', 'Carol', true, false),
    ],
    participatingCount: 3,
    activeDrawRound: null,
    invite: { inviteEnabled: true, hasActiveToken: true, inviteEmailCount: 0, inviteEmailCap: 100 },
    wishlistReminder: { lastSentAt: null, nextAvailableAt: null },
    ...overrides,
  };
}

function renderPanel(
  overrides?: Partial<GroupWishlistReminderPanelProps>,
  locale: S.Locale = 'en',
) {
  const onSendReminders =
    overrides?.onSendReminders ??
    vi.fn<() => Promise<WishlistReminderActionResult>>(async () => ({
      ok: true,
      result: {
        attemptedCount: 2,
        sentCount: 2,
        failedCount: 0,
        lastSentAt: TS,
        nextAvailableAt: NEXT_ISO,
      },
    }));
  const props: GroupWishlistReminderPanelProps = {
    group: mkGroup(),
    onSendReminders,
    locale,
    t: mkT(locale),
    nowMs: NOW_AFTER_COOLDOWN_END,
    ...overrides,
  };
  const view = render(<GroupWishlistReminderPanel {...props} />);
  return { view, props, onSendReminders };
}

describe('GroupWishlistReminderPanel status, cooldown & disabled states', () => {
  it('renders plural and singular missing counts, all-ready state, no-participants state, and archived state', () => {
    const { view, props } = renderPanel();
    expect(screen.getByTestId('wishlist-reminder-panel').className).toContain(
      'expanded:col-span-2',
    );
    expect(
      screen.getByText('2 participating members have not added a wishlist yet.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.wishlists.reminderSendButton })).toBeEnabled();

    view.rerender(
      <GroupWishlistReminderPanel
        {...props}
        group={mkGroup({
          members: [
            mkMember('u-a', 'Alice', true, true, 'ADMIN'),
            mkMember('u-b', 'Bob', true, false),
          ],
          participatingCount: 2,
        })}
      />,
    );
    expect(screen.getByText(en.wishlists.reminderMissingSummaryOne)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.wishlists.reminderSendButton })).toBeEnabled();

    view.rerender(
      <GroupWishlistReminderPanel
        {...props}
        group={mkGroup({
          members: [
            mkMember('u-a', 'Alice', true, true, 'ADMIN'),
            mkMember('u-b', 'Bob', true, true),
          ],
          participatingCount: 2,
        })}
      />,
    );
    expect(screen.getByText(en.wishlists.reminderAllReady)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.wishlists.reminderSendButton })).toBeDisabled();

    view.rerender(
      <GroupWishlistReminderPanel
        {...props}
        group={mkGroup({
          members: [mkMember('u-a', 'Alice', false, null, 'ADMIN')],
          participatingCount: 0,
        })}
      />,
    );
    expect(screen.getByText(en.wishlists.reminderNoParticipants)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.wishlists.reminderSendButton })).toBeDisabled();

    view.rerender(
      <GroupWishlistReminderPanel {...props} group={mkGroup({ status: 'ARCHIVED' })} />,
    );
    expect(screen.getByText(en.wishlists.reminderDisabledArchived)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.wishlists.reminderSendButton })).toBeDisabled();
  });

  it('enforces active cooldown with formatted timestamp and re-enables with last-sent notice after cooldown elapses', () => {
    const groupWithCooldown = mkGroup({
      wishlistReminder: { lastSentAt: TS, nextAvailableAt: NEXT_ISO },
    });
    const { view, props } = renderPanel({
      group: groupWithCooldown,
      nowMs: NOW_BEFORE_COOLDOWN_END,
    });
    const expectedNext = formatIsoTimestamp(NEXT_ISO, 'en');
    expect(screen.getByTestId('wishlist-reminder-cooldown')).toHaveTextContent(expectedNext);
    expect(screen.queryByTestId('wishlist-reminder-last-sent')).toBeNull();
    expect(screen.getByRole('button', { name: en.wishlists.reminderSendButton })).toBeDisabled();

    view.rerender(
      <GroupWishlistReminderPanel
        {...props}
        group={groupWithCooldown}
        nowMs={NOW_AFTER_COOLDOWN_END}
      />,
    );
    expect(screen.queryByTestId('wishlist-reminder-cooldown')).toBeNull();
    const expectedLast = formatIsoTimestamp(TS, 'en');
    expect(screen.getByTestId('wishlist-reminder-last-sent')).toHaveTextContent(expectedLast);
    expect(screen.getByRole('button', { name: en.wishlists.reminderSendButton })).toBeEnabled();
  });
});

describe('GroupWishlistReminderPanel submission feedback', () => {
  it('shows success, partial, none-needed, error, and 429 cooldown feedback, blocks double-click, and resets on group switch', async () => {
    const u = userEvent.setup();
    let resolveSlow: ((v: WishlistReminderActionResult) => void) | undefined;
    const okRes = (attemptedCount: number, sentCount: number, failedCount: number) => ({
      ok: true as const,
      result: {
        attemptedCount,
        sentCount,
        failedCount,
        lastSentAt: attemptedCount > 0 ? TS : null,
        nextAvailableAt: attemptedCount > 0 ? NEXT_ISO : null,
      },
    });
    const onSend = vi
      .fn<() => Promise<WishlistReminderActionResult>>()
      .mockImplementationOnce(() => new Promise((r) => (resolveSlow = r)))
      .mockResolvedValueOnce(okRes(2, 1, 1))
      .mockResolvedValueOnce(okRes(0, 0, 0))
      .mockResolvedValueOnce({
        ok: false,
        errorKey: 'errors.wishlistReminderCooldown',
        code: 'WISHLIST_REMINDER_COOLDOWN',
        nextAvailableAt: NEXT_ISO,
      })
      .mockResolvedValueOnce({ ok: false, errorKey: 'errors.wishlistReminderDeliveryFailed' });

    const { view, props } = renderPanel({ onSendReminders: onSend });
    await u.click(screen.getByRole('button', { name: en.wishlists.reminderSendButton }));
    expect(screen.getByRole('button', { name: en.wishlists.reminderSendingButton })).toBeDisabled();
    expect(onSend).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSlow?.(okRes(2, 2, 0));
      await Promise.resolve();
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Wishlist reminders sent: 2.');

    await u.click(screen.getByRole('button', { name: en.wishlists.reminderSendButton }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Sent 1 of 2 wishlist reminders. Some emails could not be delivered.',
    );

    await u.click(screen.getByRole('button', { name: en.wishlists.reminderSendButton }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      en.wishlists.reminderSentNoneNeeded,
    );

    await u.click(screen.getByRole('button', { name: en.wishlists.reminderSendButton }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.errors.wishlistReminderCooldown);

    await u.click(screen.getByRole('button', { name: en.wishlists.reminderSendButton }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      en.errors.wishlistReminderDeliveryFailed,
    );

    view.rerender(<GroupWishlistReminderPanel {...props} group={mkGroup({ id: 'g2' })} />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('GroupWishlistReminderPanel concurrency & race guards', () => {
  it('prevents synchronous double-click before deferred promise resolves', async () => {
    let resolveDeferred: ((v: WishlistReminderActionResult) => void) | undefined;
    const onSend = vi.fn<() => Promise<WishlistReminderActionResult>>(
      () => new Promise((r) => (resolveDeferred = r)),
    );
    renderPanel({ onSendReminders: onSend });
    const btn = screen.getByRole('button', { name: en.wishlists.reminderSendButton });
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: en.wishlists.reminderSendingButton })).toBeDisabled();

    await act(async () => {
      resolveDeferred?.(OK_REMINDER_OUTCOME);
      await Promise.resolve();
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Wishlist reminders sent: 2.');
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('ignores stale settlement after g1->g2, g1->g2->g1, and unmount without React warnings', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let resolveG1ToG2: ((v: WishlistReminderActionResult) => void) | undefined;
      let resolveRoundTrip: ((v: WishlistReminderActionResult) => void) | undefined;
      let resolveUnmount: ((v: WishlistReminderActionResult) => void) | undefined;
      let rejectUnmount: ((e: unknown) => void) | undefined;
      const onSend = vi
        .fn<() => Promise<WishlistReminderActionResult>>()
        .mockImplementationOnce(() => new Promise((r) => (resolveG1ToG2 = r)))
        .mockImplementationOnce(() => new Promise((r) => (resolveRoundTrip = r)))
        .mockImplementationOnce(() => new Promise((r) => (resolveUnmount = r)))
        .mockImplementationOnce(() => new Promise((_r, rej) => (rejectUnmount = rej)));

      const { view, props } = renderPanel({ onSendReminders: onSend });
      fireEvent.click(screen.getByRole('button', { name: en.wishlists.reminderSendButton }));
      view.rerender(<GroupWishlistReminderPanel {...props} group={mkGroup({ id: 'g2' })} />);
      expect(screen.getByRole('button', { name: en.wishlists.reminderSendButton })).toBeEnabled();
      await act(async () => {
        resolveG1ToG2?.(OK_REMINDER_OUTCOME);
        await Promise.resolve();
      });
      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();

      view.rerender(<GroupWishlistReminderPanel {...props} group={mkGroup({ id: 'g1' })} />);
      fireEvent.click(screen.getByRole('button', { name: en.wishlists.reminderSendButton }));
      view.rerender(<GroupWishlistReminderPanel {...props} group={mkGroup({ id: 'g2' })} />);
      view.rerender(<GroupWishlistReminderPanel {...props} group={mkGroup({ id: 'g1' })} />);
      expect(screen.getByRole('button', { name: en.wishlists.reminderSendButton })).toBeEnabled();
      await act(async () => {
        resolveRoundTrip?.(OK_REMINDER_OUTCOME);
        await Promise.resolve();
      });
      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: en.wishlists.reminderSendButton }));
      view.unmount();
      await act(async () => {
        resolveUnmount?.(OK_REMINDER_OUTCOME);
        await Promise.resolve();
      });

      const unmountErrView = renderPanel({ onSendReminders: onSend });
      fireEvent.click(screen.getByRole('button', { name: en.wishlists.reminderSendButton }));
      unmountErrView.view.unmount();
      await act(async () => {
        rejectUnmount?.(new Error('late-network-error'));
        await Promise.resolve();
      });
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe('GroupWishlistReminderPanel StrictMode & localization', () => {
  it('works cleanly under React 19 StrictMode double-mount and renders Russian locale copy', async () => {
    const u = userEvent.setup();
    const onSend = vi.fn<() => Promise<WishlistReminderActionResult>>(async () => ({
      ok: true,
      result: {
        attemptedCount: 2,
        sentCount: 2,
        failedCount: 0,
        lastSentAt: TS,
        nextAvailableAt: NEXT_ISO,
      },
    }));
    render(
      <StrictMode>
        <GroupWishlistReminderPanel
          group={mkGroup()}
          onSendReminders={onSend}
          locale="ru"
          t={mkT('ru')}
          nowMs={NOW_AFTER_COOLDOWN_END}
        />
      </StrictMode>,
    );
    expect(screen.getByText(ru.wishlists.reminderSectionTitle)).toBeInTheDocument();
    expect(screen.getByText('Участников без вишлиста: 2.')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: ru.wishlists.reminderSendButton }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Напоминания о вишлисте отправлены: 2.',
    );
  });
});
