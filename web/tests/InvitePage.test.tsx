import * as S from '@ssanta/shared';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import type { MeApiClient } from '../src/adapters/api-client';
import type { AuthClient, AuthSessionUser } from '../src/adapters/firebase-auth';
import type { GroupsApiClient } from '../src/adapters/groups-client';
import { ApiClientError } from '../src/adapters/http-client';
import { createWebI18n } from '../src/adapters/i18n';
import { formatBudget, formatExchangeDate } from '../src/state/formatters';
import { useInvitePreview } from '../src/state/use-invite-preview';
import { resolveCannotJoinNoticeKey } from '../src/ui/InvitePage';

const [en, ru] = [S.I18N_RESOURCES.en.translation, S.I18N_RESOURCES.ru.translation];
const [TS, TOKEN, INVITE_URL] = [
  '2026-12-10T18:30:00.000Z',
  'secret-tok-123',
  '/invite/secret-tok-123',
];
const JOIN_OK: S.JoinGroupResponse = { groupId: 'grp-1', joined: true, alreadyMember: false };
const BASE = {
  name: 'Winter Office Santa',
  description: 'Handmade gifts welcome',
  status: 'OPEN' as const,
  budgetAmount: 50,
  budgetCurrency: 'USD',
  exchangeDate: '2026-12-24',
};
const PREVIEW: S.InvitePreview = {
  ...BASE,
  groupId: 'grp-1',
  organizerDisplayName: 'Alice',
  inviteEnabled: true,
  alreadyMember: false,
  canJoin: true,
};
const MB = {
  adminLabel: null,
  avatarUrl: null,
  isParticipating: true,
  hasWishlist: null,
  joinedAt: TS,
} as const;
const DETAIL: S.GroupDetail = {
  ...BASE,
  id: 'grp-1',
  preArchiveStatus: null,
  createdAt: TS,
  updatedAt: TS,
  currentUser: { uid: 'u1', role: 'MEMBER', isParticipating: true },
  members: [
    { ...MB, uid: 'u0', displayName: 'Alice', role: 'ADMIN' },
    { ...MB, uid: 'u1', displayName: 'Bob', role: 'MEMBER' },
  ],
  participatingCount: 2,
  activeDrawRound: null,
  invite: null,
  wishlistReminder: null,
};
const ok = <T,>(v: T) => vi.fn(async () => v);
const mkUser = (emailVerified: boolean) => ({
  uid: 'u1',
  email: 'bob@example.com',
  emailVerified,
  displayName: 'Bob',
});
const mkProfile = (v: boolean, locale: S.Locale): S.UserProfile => ({
  ...mkUser(v),
  avatarUrl: null,
  locale,
  notificationPrefs: { wishlistUpdates: true, anonymousQa: true },
  createdAt: TS,
  updatedAt: TS,
});

let curLoc = '';
function LocationProbe() {
  const loc = useLocation();
  curLoc = `${loc.pathname}${loc.search}`;
  return null;
}

function openInvite(
  auth: 'unauthenticated' | 'unverified' | 'verified',
  groups?: Partial<GroupsApiClient>,
  locale: S.Locale = 'en',
) {
  cleanup();
  curLoc = '';
  const okV = auth === 'verified';
  let cur: AuthSessionUser | null = auth === 'unauthenticated' ? null : mkUser(okV);
  let prof = mkProfile(okV, locale);
  let cb: ((u: AuthSessionUser | null) => void) | null = null;
  const emit = (u: AuthSessionUser | null) => ((cur = u), act(() => cb?.(u)));
  const authClient: AuthClient = {
    onAuthStateChanged: vi.fn((fn) => ((cb = fn), fn(cur), () => (cb = null))),
    signInWithGoogle: vi.fn(async () => {
      const next = mkUser(true);
      prof = mkProfile(true, locale);
      return (emit(next), next);
    }),
    signInWithEmail: ok(mkUser(true)),
    registerWithEmail: ok(mkUser(false)),
    sendVerificationEmail: ok(undefined),
    sendPasswordReset: ok(undefined),
    reloadCurrentUser: vi.fn(async () => cur),
    getIdToken: ok('id-token'),
    signOut: vi.fn(async () => emit(null)),
  };
  const meApiClient: MeApiClient = {
    getMyProfile: vi.fn(async () => prof),
    updateMyProfile: vi.fn(async () => prof),
    uploadMyAvatar: vi.fn(async () => prof),
    deleteMyAvatar: vi.fn(async () => prof),
  };
  const groupsApiClient = {
    listGroups: ok({ groups: [] }),
    getGroupDetail: ok(DETAIL),
    getGroupWishlists: ok({ ownWishlist: null, otherWishlists: [] }),
    listQaThreads: ok({ asSanta: null, asGiftee: null }),
    getInvitePreview: ok(PREVIEW),
    joinGroupByInvite: ok(JOIN_OK),
    ...groups,
  } as unknown as GroupsApiClient;
  render(
    <I18nextProvider i18n={createWebI18n(locale)}>
      <MemoryRouter initialEntries={[INVITE_URL]}>
        <LocationProbe />
        <App {...{ authClient, meApiClient, groupsApiClient }} />
      </MemoryRouter>
    </I18nextProvider>,
  );
  return { groupsApiClient };
}

const findHdg = (name: string) => screen.findByRole('heading', { name });
const getBtn = (name: string) => screen.getByRole('button', { name });
const getLnk = (name: string) => screen.getByRole('link', { name });

describe('resolveCannotJoinNoticeKey 4-branch precedence', () => {
  it('enforces ARCHIVED -> DRAWN -> !inviteEnabled -> groupFull precedence', () => {
    const cases: ReadonlyArray<readonly [S.GroupStatus, boolean, S.I18nMessageKey]> = [
      ['ARCHIVED', false, 'invites.archivedNotice'],
      ['ARCHIVED', true, 'invites.archivedNotice'],
      ['DRAWN', false, 'invites.drawnNotice'],
      ['DRAWN', true, 'invites.drawnNotice'],
      ['OPEN', false, 'invites.pausedNotice'],
      ['REDRAW_REQUIRED', false, 'invites.pausedNotice'],
      ['OPEN', true, 'invites.groupFullNotice'],
      ['REDRAW_REQUIRED', true, 'invites.groupFullNotice'],
    ];
    for (const [status, inviteEnabled, expected] of cases) {
      expect(resolveCannotJoinNoticeKey({ status, inviteEnabled })).toBe(expected);
    }
  });
});

describe('InvitePage privacy (A-17), redirects, and join flow', () => {
  it('renders only generic prompt with 0 API calls when unauthenticated and returns after sign-in', async () => {
    const u = userEvent.setup();
    const { groupsApiClient } = openInvite('unauthenticated');
    expect(await findHdg(en.invites.unauthenticatedHeading)).toBeInTheDocument();
    expect(screen.getByText(en.invites.unauthenticatedDescription)).toBeInTheDocument();
    expect(screen.queryByText(PREVIEW.name)).toBeNull();
    expect(screen.queryByText(PREVIEW.organizerDisplayName)).toBeNull();
    expect(groupsApiClient.getInvitePreview).toHaveBeenCalledTimes(0);
    expect(groupsApiClient.joinGroupByInvite).toHaveBeenCalledTimes(0);

    const lnk = getLnk(en.invites.signInToViewAction);
    expect(lnk).toHaveAttribute('href', `/auth?returnTo=${encodeURIComponent(INVITE_URL)}`);
    await u.click(lnk);
    await u.click(await screen.findByRole('button', { name: en.auth.googleSignIn }));
    expect(await findHdg(PREVIEW.name)).toBeInTheDocument();
    expect(groupsApiClient.getInvitePreview).toHaveBeenCalledTimes(1);
    expect(groupsApiClient.getInvitePreview).toHaveBeenCalledWith(TOKEN, expect.any(AbortSignal));
  });

  it('redirects unverified users to /verify-email with returnTo and 0 API calls', async () => {
    const { groupsApiClient } = openInvite('unverified');
    expect(await findHdg(en.verification.heading)).toBeInTheDocument();
    expect(curLoc).toBe(`/verify-email?returnTo=${encodeURIComponent(INVITE_URL)}`);
    expect(groupsApiClient.getInvitePreview).toHaveBeenCalledTimes(0);
  });

  it('automatically redirects verified already-members to /groups/:groupId', async () => {
    const { groupsApiClient } = openInvite('verified', {
      getInvitePreview: ok({ ...PREVIEW, alreadyMember: true, canJoin: false }),
    });
    await waitFor(() => expect(curLoc).toBe('/groups/grp-1'));
    expect(await findHdg(DETAIL.name)).toBeInTheDocument();
    expect(groupsApiClient.joinGroupByInvite).toHaveBeenCalledTimes(0);
  });

  it('renders preview metadata, handles 429 join error with retryAfterSeconds, and joins cleanly', async () => {
    const u = userEvent.setup();
    const joinMock = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiClientError(429, 'RATE_LIMITED', 'errors.rateLimited', undefined, 45),
      )
      .mockResolvedValueOnce(JOIN_OK);
    const { groupsApiClient } = openInvite('verified', { joinGroupByInvite: joinMock });

    expect(await findHdg(PREVIEW.name)).toBeInTheDocument();
    expect(screen.getByText('Organized by Alice')).toBeInTheDocument();
    expect(screen.getByText(formatBudget(50, 'USD', 'en') ?? '')).toBeInTheDocument();
    expect(screen.getByText(formatExchangeDate('2026-12-24', 'en') ?? '')).toBeInTheDocument();
    expect(screen.getByText(PREVIEW.description ?? '')).toBeInTheDocument();

    await u.click(getBtn(en.invites.joinButton));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en.errors.rateLimited);
    expect(alert).toHaveTextContent('45');
    expect(curLoc).toBe(INVITE_URL);

    await u.click(getBtn(en.invites.joinButton));
    await waitFor(() => expect(curLoc).toBe('/groups/grp-1'));
    expect(groupsApiClient.joinGroupByInvite).toHaveBeenCalledWith(TOKEN);
  });
});

describe('InvitePage !canJoin notices, error states, and ru locale', () => {
  it('renders all 4 !canJoin notice branches and hides join button', async () => {
    const cases: ReadonlyArray<readonly [Partial<S.InvitePreview>, string]> = [
      [{ status: 'ARCHIVED', inviteEnabled: false, canJoin: false }, en.invites.archivedNotice],
      [{ status: 'DRAWN', inviteEnabled: false, canJoin: false }, en.invites.drawnNotice],
      [{ status: 'OPEN', inviteEnabled: false, canJoin: false }, en.invites.pausedNotice],
      [{ status: 'OPEN', inviteEnabled: true, canJoin: false }, en.invites.groupFullNotice],
    ];
    for (const [override, notice] of cases) {
      openInvite('verified', { getInvitePreview: ok({ ...PREVIEW, ...override }) });
      expect(await screen.findByText(notice)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: en.invites.joinButton })).toBeNull();
    }
  });

  it('renders 404, 429 with retryAfterSeconds, and retryable generic error states', async () => {
    const u = userEvent.setup();
    const rej = (e: Error) => ({ getInvitePreview: vi.fn().mockRejectedValue(e) });
    openInvite('verified', rej(new ApiClientError(404, 'NOT_FOUND', 'errors.notFound')));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.invites.invalidOrRevoked);
    expect(getLnk(en.invites.backToDashboard)).toHaveAttribute('href', '/');

    openInvite(
      'verified',
      rej(new ApiClientError(429, 'RATE_LIMITED', 'errors.rateLimited', { retryAfterSeconds: 30 })),
    );
    const rl = await screen.findByRole('alert');
    expect(rl).toHaveTextContent(en.errors.rateLimited);
    expect(rl).toHaveTextContent('30');

    const retryMock = vi
      .fn()
      .mockRejectedValueOnce(new ApiClientError(500, 'INTERNAL_ERROR', 'errors.internalError'))
      .mockResolvedValueOnce(PREVIEW);
    openInvite('verified', { getInvitePreview: retryMock });
    expect(await screen.findByRole('alert')).toHaveTextContent(en.errors.internalError);
    await u.click(getBtn(en.common.retry));
    expect(await findHdg(PREVIEW.name)).toBeInTheDocument();
  });

  it('renders Russian (ru) copy for unauthenticated prompt and verified invite preview', async () => {
    openInvite('unauthenticated', undefined, 'ru');
    expect(await findHdg(ru.invites.unauthenticatedHeading)).toBeInTheDocument();
    expect(getLnk(ru.invites.signInToViewAction)).toBeInTheDocument();

    openInvite(
      'verified',
      { getInvitePreview: ok({ ...PREVIEW, budgetCurrency: 'RUB', budgetAmount: 2500 }) },
      'ru',
    );
    expect(await screen.findByText('Организатор: Alice')).toBeInTheDocument();
    const rub = formatBudget(2500, 'RUB', 'ru') ?? '';
    expect(screen.getByText(rub, { normalizer: (s) => s })).toBeInTheDocument();
    expect(screen.getByText(formatExchangeDate('2026-12-24', 'ru') ?? '')).toBeInTheDocument();
    expect(getBtn(ru.invites.joinButton)).toBeInTheDocument();
  });
});

describe('useInvitePreview stale-token join guard', () => {
  it('ignores join completion if token changes while joining', async () => {
    let resolveJoin: ((v: S.JoinGroupResponse) => void) | undefined;
    const onJoined = vi.fn();
    const groupsApiClient = {
      getInvitePreview: ok(PREVIEW),
      joinGroupByInvite: vi.fn(() => new Promise<S.JoinGroupResponse>((r) => (resolveJoin = r))),
    } as unknown as GroupsApiClient;
    const h = renderHook(
      (p: { token: string }) =>
        useInvitePreview({ token: p.token, isVerified: true, groupsApiClient, onJoined }),
      { initialProps: { token: 'tok-1' } },
    );
    await waitFor(() => expect(h.result.current.status).toBe('ready'));

    let pending: Promise<void> | undefined;
    act(() => {
      pending = h.result.current.joinGroup();
    });
    h.rerender({ token: 'tok-2' });
    await waitFor(() => expect(h.result.current.status).toBe('ready'));
    await act(async () => {
      resolveJoin?.(JOIN_OK);
      await pending;
    });
    expect(onJoined).not.toHaveBeenCalled();
    expect(h.result.current.isJoining).toBe(false);
  });
});
