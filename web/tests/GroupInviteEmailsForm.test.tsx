import * as S from '@ssanta/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createWebI18n } from '../src/adapters/i18n';
import { parseInviteEmailInput } from '../src/state/invite-email-input';
import type { GroupDetailState, SendInviteEmailsActionResult } from '../src/state/use-group-detail';
import { GroupInviteCard } from '../src/ui/GroupInviteCard';
import {
  GroupInviteEmailsForm,
  type GroupInviteEmailsFormProps,
} from '../src/ui/GroupInviteEmailsForm';
import type { TranslateFn } from '../src/ui/types';

const [en, ru] = [S.I18N_RESOURCES.en.translation, S.I18N_RESOURCES.ru.translation];
const INV_URL = 'https://ssanta.example/invite/tok-1';
const BASE_INV: S.InviteCredentials = {
  inviteEnabled: true,
  hasActiveToken: true,
  inviteToken: 'tok-1',
  inviteUrl: INV_URL,
  inviteCode: 'K9M4-X7P2',
  inviteEmailCount: 3,
  inviteEmailCap: 100,
};

const mkT = (locale: S.Locale): TranslateFn => {
  const i18n = createWebI18n(locale);
  return (k, p) => (p ? i18n.t(k, p) : i18n.t(k));
};

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function renderForm(overrides?: Partial<GroupInviteEmailsFormProps>, locale: S.Locale = 'en') {
  cleanup();
  const onSendInviteEmails = vi.fn<GroupInviteEmailsFormProps['onSendInviteEmails']>(
    async (emails) => ({
      ok: true,
      sentCount: emails.length,
      requestedCount: emails.length,
      inviteEmailCount: BASE_INV.inviteEmailCount + emails.length,
      inviteEmailCap: BASE_INV.inviteEmailCap,
    }),
  );
  const props: GroupInviteEmailsFormProps = {
    groupId: 'g1',
    groupStatus: 'OPEN',
    inviteCredentials: BASE_INV,
    isArchived: false,
    isSending: false,
    onSendInviteEmails,
    t: mkT(locale),
    ...overrides,
  };
  const view = render(<GroupInviteEmailsForm {...props} />);
  return { view, props, onSendInviteEmails };
}

function mkDetailState(o?: Partial<GroupDetailState>): GroupDetailState {
  return {
    status: 'ready',
    group: {
      id: 'g1',
      name: 'Winter Exchange',
      description: null,
      status: 'OPEN',
      preArchiveStatus: null,
      budgetAmount: 50,
      budgetCurrency: 'USD',
      exchangeDate: '2026-12-25',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      currentUser: { uid: 'u-a', role: 'ADMIN', isParticipating: true },
      members: [],
      participatingCount: 4,
      activeDrawRound: null,
      invite: {
        inviteEnabled: true,
        hasActiveToken: true,
        inviteEmailCount: 3,
        inviteEmailCap: 100,
      },
      wishlistReminder: null,
    },
    errorKey: null,
    inviteStatus: 'ready',
    inviteCredentials: BASE_INV,
    inviteErrorKey: null,
    isBusy: false,
    updatingMemberLabelUid: null,
    updateMemberLabel: vi.fn(),
    actionErrorKey: null,
    clearActionError: vi.fn(),
    applyDrawCompleted: vi.fn(),
    applyOwnWishlistSaved: vi.fn(),
    updateGroup: vi.fn(),
    archiveGroup: vi.fn(),
    unarchiveGroup: vi.fn(),
    deleteGroup: vi.fn(),
    leaveGroup: vi.fn(),
    updateInviteSettings: vi.fn(),
    rotateInvite: vi.fn(),
    revokeInvite: vi.fn(),
    updateAdminParticipation: vi.fn(),
    removeMember: vi.fn(),
    isSendingInviteEmails: false,
    sendInviteEmails: vi.fn<GroupDetailState['sendInviteEmails']>(async () => ({
      ok: true,
      sentCount: 1,
      requestedCount: 1,
      inviteEmailCount: 4,
      inviteEmailCap: 100,
    })),
    isSendingWishlistReminders: false,
    sendWishlistReminders: vi.fn<GroupDetailState['sendWishlistReminders']>(async () => ({
      ok: true,
      result: {
        attemptedCount: 1,
        sentCount: 1,
        failedCount: 0,
        lastSentAt: '2026-12-02T00:00:00.000Z',
        nextAvailableAt: '2026-12-03T00:00:00.000Z',
      },
    })),
    reload: vi.fn(),
    reloadInvite: vi.fn(),
    ...o,
  };
}

describe('parseInviteEmailInput', () => {
  it('splits delimiters, trims, lowercases, deduplicates, and rejects invalid/empty/>20 lists', () => {
    expect(
      parseInviteEmailInput('Alice@Example.com, bob@example.com;\nALICE@example.com\tcarol@ex.org'),
    ).toEqual({
      ok: true,
      emails: ['alice@example.com', 'bob@example.com', 'carol@ex.org'],
    });
    expect(parseInviteEmailInput('  , ; \n\t ')).toEqual({
      ok: false,
      errorKey: 'invites.emailClientEmpty',
    });
    expect(parseInviteEmailInput('valid@example.com, not-an-email')).toEqual({
      ok: false,
      errorKey: 'invites.emailClientInvalid',
    });
    expect(parseInviteEmailInput('alice@example.com\u0000')).toEqual({
      ok: false,
      errorKey: 'invites.emailClientInvalid',
    });
    const overMax = Array.from(
      { length: S.MAX_INVITE_EMAILS_PER_REQUEST + 1 },
      (_, idx) => `user${idx}@example.com`,
    ).join(', ');
    expect(parseInviteEmailInput(overMax)).toEqual({
      ok: false,
      errorKey: 'invites.emailClientTooMany',
    });
  });
});

describe('GroupInviteEmailsForm happy paths, partial delivery & localization', () => {
  it('sends deduplicated emails, clears textarea, and shows localized notices in en and ru', async () => {
    const u = userEvent.setup();
    const { onSendInviteEmails } = renderForm();
    expect(screen.getByTestId('invite-email-quota')).toHaveTextContent('3 / 100 sent');
    const textarea = screen.getByLabelText(en.invites.emailInputLabel) as HTMLTextAreaElement;
    const submit = screen.getByRole('button', { name: en.invites.emailSendButton });
    expect(submit.className).toContain('min-h-12');
    expect(submit.className).toContain('w-full');

    await u.type(textarea, 'Alice@Example.com, bob@example.com\nalice@example.com');
    await u.click(submit);

    expect(onSendInviteEmails).toHaveBeenCalledWith(['alice@example.com', 'bob@example.com']);
    expect(textarea.value).toBe('');
    expect(screen.getByRole('status')).toHaveTextContent('Invitation emails sent: 2.');

    const partialRes: SendInviteEmailsActionResult = {
      ok: true,
      sentCount: 2,
      requestedCount: 3,
      inviteEmailCount: 6,
      inviteEmailCap: 100,
    };
    const ruSend = vi.fn<GroupInviteEmailsFormProps['onSendInviteEmails']>(async () => partialRes);
    renderForm({ onSendInviteEmails: ruSend }, 'ru');
    expect(screen.getByTestId('invite-email-quota')).toHaveTextContent('Отправлено: 3 / 100');
    const ruArea = screen.getByLabelText(ru.invites.emailInputLabel) as HTMLTextAreaElement;
    await u.type(ruArea, 'a@ex.com; b@ex.com; c@ex.com');
    await u.click(screen.getByRole('button', { name: ru.invites.emailSendButton }));

    expect(ruSend).toHaveBeenCalledWith(['a@ex.com', 'b@ex.com', 'c@ex.com']);
    expect(ruArea.value).toBe('');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Отправлено приглашений: 2 из 3. Проверьте недоставленные адреса.',
    );
  });

  it('resets local draft and feedback cleanly when groupId changes', async () => {
    const u = userEvent.setup();
    const { view, props } = renderForm();
    const textarea = screen.getByLabelText(en.invites.emailInputLabel) as HTMLTextAreaElement;
    await u.type(textarea, 'bad-email');
    await u.click(screen.getByRole('button', { name: en.invites.emailSendButton }));
    expect(screen.getByRole('alert')).toHaveTextContent(en.invites.emailClientInvalid);

    view.rerender(<GroupInviteEmailsForm {...props} groupId="g2" />);
    expect((screen.getByLabelText(en.invites.emailInputLabel) as HTMLTextAreaElement).value).toBe(
      '',
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('GroupInviteEmailsForm validation & API error draft preservation', () => {
  it('validates empty, invalid, >20, and remaining-quota errors without calling API', async () => {
    const u = userEvent.setup();
    const { onSendInviteEmails } = renderForm({
      inviteCredentials: { ...BASE_INV, inviteEmailCount: 99, inviteEmailCap: 100 },
    });
    const textarea = screen.getByLabelText(en.invites.emailInputLabel) as HTMLTextAreaElement;
    const submit = screen.getByRole('button', { name: en.invites.emailSendButton });

    await u.click(submit);
    expect(screen.getByRole('alert')).toHaveTextContent(en.invites.emailClientEmpty);

    await u.type(textarea, 'invalid-email');
    await u.click(submit);
    expect(screen.getByRole('alert')).toHaveTextContent(en.invites.emailClientInvalid);
    expect(textarea.value).toBe('invalid-email');

    const twentyOne = Array.from({ length: 21 }, (_, i) => `u${i}@example.com`).join(', ');
    await u.clear(textarea);
    await u.type(textarea, twentyOne);
    await u.click(submit);
    expect(screen.getByRole('alert')).toHaveTextContent(en.invites.emailClientTooMany);

    await u.clear(textarea);
    await u.type(textarea, 'a@example.com, b@example.com');
    await u.click(submit);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Remaining invitation emails for this group: 1.',
    );
    expect(textarea.value).toBe('a@example.com, b@example.com');
    expect(onSendInviteEmails).not.toHaveBeenCalled();
  });

  it('preserves textarea draft and renders localized inline alert on API errors', async () => {
    const u = userEvent.setup();
    const cases: ReadonlyArray<readonly [S.I18nMessageKey, string]> = [
      ['errors.inviteEmailInvalid', en.errors.inviteEmailInvalid],
      ['errors.inviteEmailLimitReached', en.errors.inviteEmailLimitReached],
      ['errors.rateLimited', en.errors.rateLimited],
      ['errors.emailDeliveryFailed', en.errors.emailDeliveryFailed],
    ];
    for (const [errorKey, expectedText] of cases) {
      const failSend = vi.fn<GroupInviteEmailsFormProps['onSendInviteEmails']>(async () => ({
        ok: false,
        errorKey,
      }));
      renderForm({ onSendInviteEmails: failSend });
      const textarea = screen.getByLabelText(en.invites.emailInputLabel) as HTMLTextAreaElement;
      await u.type(textarea, 'friend@example.com');
      await u.click(screen.getByRole('button', { name: en.invites.emailSendButton }));

      expect(failSend).toHaveBeenCalledWith(['friend@example.com']);
      expect(screen.getByRole('alert')).toHaveTextContent(expectedText);
      expect(textarea.value).toBe('friend@example.com');
    }
  });
});

describe('GroupInviteEmailsForm disabled states & GroupInviteCard ready-gating', () => {
  it('disables form with clear localized reasons for DRAWN, ARCHIVED, paused, revoked, cap, and sending', () => {
    const cases: ReadonlyArray<readonly [Partial<GroupInviteEmailsFormProps>, string]> = [
      [
        { groupStatus: 'DRAWN', inviteCredentials: { ...BASE_INV, inviteEnabled: false } },
        en.invites.emailDisabledDrawn,
      ],
      [{ isArchived: true, groupStatus: 'ARCHIVED' }, en.invites.emailDisabledArchived],
      [
        { inviteCredentials: { ...BASE_INV, inviteEnabled: false } },
        en.invites.emailDisabledPausedOrRevoked,
      ],
      [
        {
          inviteCredentials: {
            ...BASE_INV,
            hasActiveToken: false,
            inviteToken: null,
            inviteUrl: null,
            inviteCode: null,
          },
        },
        en.invites.emailDisabledPausedOrRevoked,
      ],
      [
        { inviteCredentials: { ...BASE_INV, inviteEmailCount: 100, inviteEmailCap: 100 } },
        en.invites.emailDisabledQuotaReached,
      ],
    ];
    for (const [override, notice] of cases) {
      renderForm(override);
      expect(screen.getByText(notice)).toBeInTheDocument();
      expect(screen.getByLabelText(en.invites.emailInputLabel)).toBeDisabled();
      expect(screen.getByRole('button', { name: en.invites.emailSendButton })).toBeDisabled();
    }

    renderForm({ isSending: true });
    expect(screen.getByLabelText(en.invites.emailInputLabel)).toBeDisabled();
    expect(screen.getByRole('button', { name: en.invites.emailSendingButton })).toBeDisabled();
  });

  it('never renders GroupInviteEmailsForm while GroupInviteCard is loading or errored, and mounts when ready', () => {
    const t = mkT('en');
    const noop = vi.fn();

    cleanup();
    render(
      <GroupInviteCard
        state={mkDetailState({ inviteStatus: 'loading', inviteCredentials: null })}
        isArchived={false}
        embedded
        onToggle={noop}
        onAction={noop}
        t={t}
      />,
    );
    expect(screen.queryByTestId('group-invite-emails-form')).toBeNull();

    cleanup();
    render(
      <GroupInviteCard
        state={mkDetailState({
          inviteStatus: 'error',
          inviteCredentials: null,
          inviteErrorKey: 'errors.internalError',
        })}
        isArchived={false}
        embedded
        onToggle={noop}
        onAction={noop}
        t={t}
      />,
    );
    expect(screen.queryByTestId('group-invite-emails-form')).toBeNull();

    cleanup();
    render(
      <GroupInviteCard
        state={mkDetailState()}
        isArchived={false}
        embedded
        onToggle={noop}
        onAction={noop}
        t={t}
      />,
    );
    expect(screen.getByTestId('group-invite-emails-form')).toBeInTheDocument();
  });
});

const ONE_SENT_OK: SendInviteEmailsActionResult = {
  ok: true,
  sentCount: 1,
  requestedCount: 1,
  inviteEmailCount: 4,
  inviteEmailCap: 100,
};

describe('GroupInviteEmailsForm async race & unmount guards', () => {
  it('blocks rapid double-submit while a send is pending without conflict alerts', async () => {
    const u = userEvent.setup();
    const pending = createDeferred<SendInviteEmailsActionResult>();
    const onSendInviteEmails = vi.fn<GroupInviteEmailsFormProps['onSendInviteEmails']>(
      () => pending.promise,
    );
    renderForm({ onSendInviteEmails, isSending: false });
    const textarea = screen.getByLabelText(en.invites.emailInputLabel) as HTMLTextAreaElement;
    const submit = screen.getByRole('button', { name: en.invites.emailSendButton });

    await u.type(textarea, 'alice@example.com');
    fireEvent.click(submit);
    fireEvent.click(submit);

    expect(onSendInviteEmails).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();

    await act(async () => {
      pending.resolve(ONE_SENT_OK);
      await pending.promise;
    });

    expect(onSendInviteEmails).toHaveBeenCalledTimes(1);
    expect(textarea.value).toBe('');
    expect(screen.getByRole('status')).toHaveTextContent('Invitation emails sent: 1.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('ignores stale success and error promises settling after g1 -> g2 -> g1 switch', async () => {
    const u = userEvent.setup();
    const first = createDeferred<SendInviteEmailsActionResult>();
    const second = createDeferred<SendInviteEmailsActionResult>();
    const onSendInviteEmails = vi
      .fn<GroupInviteEmailsFormProps['onSendInviteEmails']>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { view, props } = renderForm({ groupId: 'g1', onSendInviteEmails });

    await u.type(screen.getByLabelText(en.invites.emailInputLabel), 'old@example.com');
    await u.click(screen.getByRole('button', { name: en.invites.emailSendButton }));
    view.rerender(<GroupInviteEmailsForm {...props} groupId="g2" />);
    view.rerender(<GroupInviteEmailsForm {...props} groupId="g1" />);

    const textarea = screen.getByLabelText(en.invites.emailInputLabel) as HTMLTextAreaElement;
    await u.type(textarea, 'fresh@example.com');
    await act(async () => {
      first.resolve(ONE_SENT_OK);
      await first.promise;
    });
    expect(textarea.value).toBe('fresh@example.com');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();

    await u.click(screen.getByRole('button', { name: en.invites.emailSendButton }));
    view.rerender(<GroupInviteEmailsForm {...props} groupId="g2" />);
    view.rerender(<GroupInviteEmailsForm {...props} groupId="g1" />);
    await u.type(textarea, 'keep@example.com');
    await act(async () => {
      second.resolve({ ok: false, errorKey: 'errors.emailDeliveryFailed' });
      await second.promise;
    });
    expect(textarea.value).toBe('keep@example.com');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('settles cleanly without warnings or errors after component unmount', async () => {
    const u = userEvent.setup();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const pending = createDeferred<SendInviteEmailsActionResult>();
      const onSendInviteEmails = vi.fn<GroupInviteEmailsFormProps['onSendInviteEmails']>(
        () => pending.promise,
      );
      const { view } = renderForm({ onSendInviteEmails });
      await u.type(screen.getByLabelText(en.invites.emailInputLabel), 'bye@example.com');
      await u.click(screen.getByRole('button', { name: en.invites.emailSendButton }));
      expect(onSendInviteEmails).toHaveBeenCalledTimes(1);

      view.unmount();
      await act(async () => {
        pending.resolve(ONE_SENT_OK);
        await pending.promise;
      });
      expect(errorSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});
