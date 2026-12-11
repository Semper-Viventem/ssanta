import * as S from '@ssanta/shared';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
import { extractInviteTokenFromInput, parseJoinInput } from '../src/state/invite-input-parser';

type Auth = 'unauthenticated' | 'unverified' | 'verified';
type MockPv = GroupsApiClient['previewInviteByCode'];
type User = ReturnType<typeof userEvent.setup>;

const en = S.I18N_RESOURCES.en.translation;
const ru = S.I18N_RESOURCES.ru.translation;
const TS = '2026-12-10T18:30:00.000Z';
const PV: S.InvitePreview = {
  groupId: 'grp-1',
  name: 'Winter Office Santa',
  description: 'Handmade gifts welcome',
  organizerDisplayName: 'Alice',
  status: 'OPEN',
  budgetAmount: 50,
  budgetCurrency: 'USD',
  exchangeDate: '2026-12-24',
  inviteEnabled: true,
  alreadyMember: false,
  canJoin: true,
};
const JOIN_OK = { groupId: 'grp-1', joined: true, alreadyMember: false };
const ok = <T,>(v: T) => vi.fn(async () => v);
const pend = () => vi.fn(() => new Promise<never>(() => {}));
let curLoc = '';
const Loc = () => ((curLoc = `${useLocation().pathname}${useLocation().search}`), null);

function openJoin(auth: Auth, previewInviteByCode: MockPv = ok(PV), locale: S.Locale = 'en') {
  cleanup();
  curLoc = '';
  let prof: S.UserProfile = {
    uid: 'u1',
    email: 'bob@example.com',
    emailVerified: auth === 'verified',
    displayName: 'Bob',
    avatarUrl: null,
    locale,
    notificationPrefs: { wishlistUpdates: true, anonymousQa: true },
    createdAt: TS,
    updatedAt: TS,
  };
  let cb: ((u: AuthSessionUser | null) => void) | null = null;
  const authClient = {
    onAuthStateChanged: vi.fn(
      (fn) => ((cb = fn), fn(auth === 'unauthenticated' ? null : prof), () => (cb = null)),
    ),
    signInWithGoogle: vi.fn(
      async () => ((prof = { ...prof, emailVerified: true }), act(() => cb?.(prof)), prof),
    ),
    getIdToken: ok('id-token'),
  } as unknown as AuthClient;
  const api = {
    getGroupDetail: pend(),
    getInvitePreview: pend(),
    previewInviteByCode,
    joinGroupByCode: ok(JOIN_OK),
  } as unknown as GroupsApiClient;
  const me = { getMyProfile: vi.fn(async () => prof) } as unknown as MeApiClient;
  render(
    <I18nextProvider i18n={createWebI18n(locale)}>
      <MemoryRouter initialEntries={['/join']}>
        <Loc />
        <App authClient={authClient} meApiClient={me} groupsApiClient={api} />
      </MemoryRouter>
    </I18nextProvider>,
  );
  return api;
}

const btn = (name: string) => screen.getByRole('button', { name });
const hasHdg = async (s: string) =>
  expect(await screen.findByRole('heading', { name: s })).toBeInTheDocument();
const hasAlert = async (s: string) => expect(await screen.findByRole('alert')).toHaveTextContent(s);
const hasLoc = (p: string) => waitFor(() => expect(curLoc).toBe(p));
const zero = (fn: unknown) => expect(fn).toHaveBeenCalledTimes(0);
async function run(u: User, val: string, mock?: MockPv, locale: S.Locale = 'en') {
  const api = openJoin('verified', mock, locale);
  const copy = locale === 'ru' ? ru : en;
  await u.type(await screen.findByLabelText(copy.joinByCode.inputLabel), val);
  await u.click(btn(copy.joinByCode.submitAction));
  return api;
}

describe('extractInviteTokenFromInput & parseJoinInput', () => {
  it('parses valid links/codes and rejects unsafe, malformed, or ambiguous inputs', () => {
    expect(extractInviteTokenFromInput('/invite/secret-tok')).toBe('secret-tok');
    expect(extractInviteTokenFromInput('invite/secret-tok/')).toBe('secret-tok');
    expect(extractInviteTokenFromInput('https://app.example/invite/tok-1?x=1#y')).toBe('tok-1');
    const bad =
      ' javascript:alert(1) data:text/plain,/invite/tok //evil.com/invite/tok /invite/a/b /invite/tok// /invite/%E0%A4%A /invite/. /invite/.. /invite/a%2Fb /invite/a%5Cb';
    for (const s of bad.split(' ')) expect(extractInviteTokenFromInput(s)).toBeNull();
    const code = { kind: 'code', canonicalCode: 'K9M4X7P2', formattedCode: 'K9M4-X7P2' };
    expect(parseJoinInput('/invite/tok')).toEqual({ kind: 'link-token', token: 'tok' });
    expect(parseJoinInput(' k9m4 x7p2 ')).toEqual(code);
    for (const s of ['0K9M-X7P2', 'OK9M-X7P2', 'IK9M-X7P2', '1K9M-X7P2']) {
      expect(parseJoinInput(s)).toEqual({ kind: 'invalid' });
    }
  });
});

describe('/join auth gating (A-17), link detection & join flows', () => {
  it('enforces A-17 redirects, validates input, routes links, previews/joins codes, and handles already-member', async () => {
    const u = userEvent.setup();
    const unauth = openJoin('unauthenticated');
    await hasHdg(en.auth.signInHeading);
    expect(curLoc).toBe('/auth?returnTo=%2Fjoin');
    zero(unauth.previewInviteByCode);
    await u.click(btn(en.auth.googleSignIn));
    await hasHdg(en.joinByCode.heading);
    const unv = openJoin('unverified');
    await hasHdg(en.verification.heading);
    expect(curLoc).toBe('/verify-email?returnTo=%2Fjoin');
    zero(unv.previewInviteByCode);
    const g1 = await run(u, 'BAD0-CODE');
    await hasAlert(en.errors.invalidInviteCode);
    zero(g1.previewInviteByCode);
    const gLink = await run(u, 'https://app.example/invite/secret-tok?x=1#y');
    await hasLoc('/invite/secret-tok');
    zero(gLink.previewInviteByCode);
    const g2 = await run(u, 'k9m4x7p2');
    await hasHdg(PV.name);
    expect(g2.previewInviteByCode).toHaveBeenCalledWith('K9M4-X7P2', expect.any(AbortSignal));
    await u.click(btn(en.invites.joinButton));
    await hasLoc('/groups/grp-1');
    expect(g2.joinGroupByCode).toHaveBeenCalledWith('K9M4-X7P2');
    const g3 = await run(u, 'K9M4-X7P2', ok({ ...PV, alreadyMember: true, canJoin: false }));
    await hasLoc('/groups/grp-1');
    zero(g3.joinGroupByCode);
  });

  it('handles !canJoin + Try another code reset, 404/429 errors, and ru locale', async () => {
    const u = userEvent.setup();
    await run(u, 'K9M4-X7P2', ok({ ...PV, inviteEnabled: false, canJoin: false }));
    expect(await screen.findByText(en.invites.pausedNotice)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.invites.joinButton })).toBeNull();
    await u.click(btn(en.joinByCode.tryAnotherCodeAction));
    expect(await screen.findByLabelText(en.joinByCode.inputLabel)).toHaveValue('');
    const e404 = new ApiClientError(404, 'NOT_FOUND', 'errors.invalidInvite');
    const e429 = new ApiClientError(429, 'RATE_LIMITED', 'errors.rateLimited', undefined, 45);
    await run(u, 'K9M4-X7P2', vi.fn().mockRejectedValueOnce(e404).mockRejectedValueOnce(e429));
    await hasAlert(en.invites.invalidOrRevokedCode);
    await u.click(btn(en.joinByCode.submitAction));
    await hasAlert(`${en.errors.rateLimited} (45`);
    await run(u, 'k9m4-x7p2', ok({ ...PV, budgetAmount: 2500, budgetCurrency: 'RUB' }), 'ru');
    expect(await screen.findByText('Организатор: Alice')).toBeInTheDocument();
    const rub = formatBudget(2500, 'RUB', 'ru') ?? '';
    expect(screen.getByText(rub, { normalizer: (s) => s })).toBeInTheDocument();
    expect(screen.getByText(formatExchangeDate('2026-12-24', 'ru') ?? '')).toBeInTheDocument();

    let resolvePreview: ((v: S.InvitePreview) => void) | undefined;
    const inflight = vi.fn(
      () => new Promise<S.InvitePreview>((resolve) => (resolvePreview = resolve)),
    );
    openJoin('verified', inflight);
    const input = await screen.findByLabelText(en.joinByCode.inputLabel);
    await u.type(input, 'K9M4-X7P2');
    const form = input.closest('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(inflight).toHaveBeenCalledTimes(1);
    act(() => resolvePreview?.(PV));
    await hasHdg(PV.name);
  });
});
