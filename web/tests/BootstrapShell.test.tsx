import {
  BACKEND_SERVICE_NAME,
  I18N_RESOURCES,
  resolveSupportedLocale,
  type HealthResponse,
  type Locale,
  type UserProfile,
} from '@ssanta/shared';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { ApiClientError, type MeApiClient } from '../src/adapters/api-client';
import {
  AuthClientError,
  type AuthClient,
  type AuthSessionUser,
} from '../src/adapters/firebase-auth';
import type { GroupsApiClient } from '../src/adapters/groups-client';
import {
  HEALTH_REQUEST_TIMEOUT_MS,
  fetchHealthStatus,
  type HealthFetcher,
} from '../src/adapters/health-client';
import { createWebI18n } from '../src/adapters/i18n';
import { useHealthCheck } from '../src/state/use-health-check';
import { HealthStatusBadge } from '../src/ui/HealthStatusBadge';

const SAMPLE_HEALTH: HealthResponse = {
  status: 'ok',
  service: BACKEND_SERVICE_NAME,
  timestamp: '2026-12-10T18:30:00.000Z',
};
const en = I18N_RESOURCES.en.translation;
const ru = I18N_RESOURCES.ru.translation;

const ALICE: AuthSessionUser = {
  uid: 'u1',
  email: 'alice@example.com',
  emailVerified: true,
  displayName: 'Alice',
};
const makeProfile = (locale = 'en'): UserProfile => ({
  uid: 'u1',
  email: 'alice@example.com',
  emailVerified: true,
  displayName: 'Alice',
  avatarUrl: null,
  locale: resolveSupportedLocale(locale),
  notificationPrefs: { wishlistUpdates: true, anonymousQa: true },
  createdAt: '2026-12-10T18:00:00.000Z',
  updatedAt: '2026-12-10T18:00:00.000Z',
});

function renderApp(opts: {
  path?: string;
  locale?: string;
  signedIn?: boolean;
  consumeRedirectResult?: AuthClient['consumeRedirectResult'];
}) {
  let cbRef: ((u: AuthSessionUser | null) => void) | null = null;
  let cur: AuthSessionUser | null = opts.signedIn ? ALICE : null;
  let profile = makeProfile(opts.locale);
  const emit = (u: AuthSessionUser | null) => {
    cur = u;
    act(() => cbRef?.(u));
  };
  const authClient: AuthClient = {
    onAuthStateChanged: vi.fn((cb) => ((cbRef = cb), cb(cur), () => (cbRef = null))),
    signInWithGoogle: vi.fn(async () => (emit(ALICE), ALICE)),
    ...(opts.consumeRedirectResult ? { consumeRedirectResult: opts.consumeRedirectResult } : {}),
    signInWithEmail: vi.fn(async () => (emit(ALICE), ALICE)),
    registerWithEmail: vi.fn(async (email, _pw, displayName) => {
      const u = { uid: 'u2', email, emailVerified: false, displayName };
      profile = { ...profile, ...u };
      return (emit(u), u);
    }),
    sendVerificationEmail: vi.fn(async () => undefined),
    sendPasswordReset: vi.fn(async () => undefined),
    reloadCurrentUser: vi.fn(async () => cur),
    getIdToken: vi.fn(async () => 'token'),
    signOut: vi.fn(async () => emit(null)),
  };
  const meApiClient: MeApiClient = {
    getMyProfile: vi.fn(async () => profile),
    updateMyProfile: vi.fn(
      async (p) => (
        (profile = {
          ...profile,
          ...(p.locale ? { locale: p.locale } : {}),
          ...(p.displayName ? { displayName: p.displayName } : {}),
        }),
        profile
      ),
    ),
    uploadMyAvatar: vi.fn(async () => profile),
    deleteMyAvatar: vi.fn(async () => profile),
  };
  const groupsApiClient = {
    listGroups: vi.fn(async () => ({ groups: [] })),
  } as unknown as GroupsApiClient;
  const view = render(
    <I18nextProvider i18n={createWebI18n(opts.locale ?? 'en')}>
      <MemoryRouter initialEntries={[opts.path ?? '/']}>
        <App authClient={authClient} meApiClient={meApiClient} groupsApiClient={groupsApiClient} />
      </MemoryRouter>
    </I18nextProvider>,
  );
  return {
    ...view,
    authClient,
    meApiClient,
    setProfile: (p: Partial<UserProfile>) => (profile = { ...profile, ...p }),
  };
}

function HealthBadgeHarness({
  healthFetcher,
  locale = 'en',
}: {
  readonly healthFetcher: HealthFetcher;
  readonly locale?: Locale;
}): ReactElement {
  const i18n = createWebI18n(locale);
  const { state, retry } = useHealthCheck(healthFetcher);
  return (
    <HealthStatusBadge state={state} locale={locale} onRetry={retry} translate={(k) => i18n.t(k)} />
  );
}

function createAbortAwareFetch(onSignal?: (signal: AbortSignal) => void): typeof fetch {
  return vi.fn<typeof fetch>((_input, init) => {
    const signal = init?.signal;
    if (signal) {
      onSignal?.(signal);
    }
    return new Promise<Response>((_resolve, reject) => {
      const rejectAborted = (): void => {
        reject(new DOMException('Request aborted', 'AbortError'));
      };
      if (signal?.aborted) {
        rejectAborted();
        return;
      }
      signal?.addEventListener('abort', rejectAborted, { once: true });
    });
  });
}

describe('BootstrapShellPage localization and language popover', () => {
  it('renders English copy, switches live to Russian via dropdown, and closes on Escape/outside click', async () => {
    const user = userEvent.setup();
    renderApp({ locale: 'en', signedIn: true });

    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe(en.app.title);
    expect(screen.getByRole('heading', { name: en.app.title })).toBeInTheDocument();
    await screen.findByText(en.dashboard.emptyTitle);
    expect(screen.getByText('Welcome, Alice')).toBeInTheDocument();

    const trigger = screen.getByRole('button', { name: en.language.label });
    expect(trigger).toHaveAttribute('aria-haspopup', 'listbox');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await user.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const enOpt = screen.getByRole('option', { name: en.language.en });
    const ruOpt = screen.getByRole('option', { name: en.language.ru });
    expect(enOpt).toHaveAttribute('aria-selected', 'true');
    expect(ruOpt).toHaveAttribute('aria-selected', 'false');

    await user.click(ruOpt);
    expect(document.documentElement.lang).toBe('ru');
    expect(document.title).toBe(ru.app.title);
    expect(screen.getByRole('heading', { name: ru.app.title })).toBeInTheDocument();
    expect(screen.getByText(ru.app.subtitle)).toBeInTheDocument();
    expect(screen.getByText(ru.dashboard.emptyTitle)).toBeInTheDocument();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    const ruTrigger = screen.getByRole('button', { name: ru.language.label });
    await user.click(ruTrigger);
    expect(screen.getByRole('option', { name: ru.language.ru })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(ruTrigger).toHaveFocus();

    await user.click(ruTrigger);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await user.click(document.body);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('falls back to English for unsupported locales such as fr-FR', async () => {
    renderApp({ locale: 'fr-FR', signedIn: true });

    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe(en.app.title);
    expect(screen.getByRole('heading', { name: en.app.title })).toBeInTheDocument();
    await screen.findByText(en.dashboard.emptyTitle);
  });
});

describe('HealthStatusBadge and useHealthCheck states', () => {
  it('transitions from loading to healthy and supports manual refresh', async () => {
    const user = userEvent.setup();
    let resolveFirst: ((value: HealthResponse) => void) | undefined;
    const updatedHealth: HealthResponse = {
      ...SAMPLE_HEALTH,
      timestamp: '2026-12-10T19:45:00.000Z',
    };
    const healthFetcher = vi
      .fn<HealthFetcher>()
      .mockImplementationOnce(
        () =>
          new Promise<HealthResponse>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(updatedHealth);

    render(<HealthBadgeHarness healthFetcher={healthFetcher} />);
    await screen.findByText(en.health.loading);
    await waitFor(() => expect(resolveFirst).toBeDefined());

    act(() => resolveFirst?.(SAMPLE_HEALTH));
    const formatTime = (iso: string) =>
      new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(iso),
      );

    await screen.findByText(en.health.healthy);
    expect(screen.getByText(BACKEND_SERVICE_NAME)).toBeInTheDocument();
    expect(screen.getByText(formatTime(SAMPLE_HEALTH.timestamp))).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: en.health.refreshAction }));
    await screen.findByText(formatTime(updatedHealth.timestamp));
    expect(healthFetcher).toHaveBeenCalledTimes(2);
  });

  it('shows sanitized unreachable state without raw error text and recovers on retry', async () => {
    const user = userEvent.setup();
    const healthFetcher = vi
      .fn<HealthFetcher>()
      .mockRejectedValueOnce(new Error('Network offline'))
      .mockResolvedValueOnce(SAMPLE_HEALTH);
    render(<HealthBadgeHarness healthFetcher={healthFetcher} />);

    await screen.findByText(en.health.unreachable);
    expect(screen.queryByText(/Network offline/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: en.health.retryAction }));
    await screen.findByText(en.health.healthy);
    expect(screen.getByText(BACKEND_SERVICE_NAME)).toBeInTheDocument();
    expect(healthFetcher).toHaveBeenCalledTimes(2);
  });

  it('transitions to error state when fetcher rejects with a non-cancelled AbortError', async () => {
    const healthFetcher = vi
      .fn<HealthFetcher>()
      .mockRejectedValueOnce(new DOMException('Timeout abort', 'AbortError'));
    render(<HealthBadgeHarness healthFetcher={healthFetcher} />);

    await screen.findByText(en.health.unreachable);
    expect(screen.queryByText(/Timeout abort/i)).not.toBeInTheDocument();
  });

  it('aborts an in-flight health request when unmounted', async () => {
    let capturedSignal: AbortSignal | undefined;
    const { unmount } = render(
      <HealthBadgeHarness
        healthFetcher={vi.fn((signal) => {
          capturedSignal = signal;
          return new Promise<HealthResponse>(() => {});
        })}
      />,
    );

    await waitFor(() => expect(capturedSignal).toBeDefined());
    expect(capturedSignal?.aborted).toBe(false);
    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });
});

describe('fetchHealthStatus contract and abort behavior', () => {
  it('parses valid health responses and rejects non-2xx or invalid payloads', async () => {
    const okFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify(SAMPLE_HEALTH), { status: 200 }));
    await expect(fetchHealthStatus(undefined, okFetch)).resolves.toEqual(SAMPLE_HEALTH);

    const errFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    await expect(fetchHealthStatus(undefined, errFetch)).rejects.toThrow();

    const extraFieldFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ ...SAMPLE_HEALTH, version: '1.0.0' }), { status: 200 }),
      );
    await expect(fetchHealthStatus(undefined, extraFieldFetch)).rejects.toThrow();
  });

  it('aborts cleanly when the caller signal aborts', async () => {
    const callerController = new AbortController();
    let forwardedSignal: AbortSignal | undefined;
    const hangingFetch = createAbortAwareFetch((signal) => {
      forwardedSignal = signal;
    });

    const pending = fetchHealthStatus(callerController.signal, hangingFetch);
    expect(forwardedSignal?.aborted).toBe(false);
    callerController.abort();

    await expect(pending).rejects.toThrow(/aborted/i);
    expect(forwardedSignal?.aborted).toBe(true);
  });

  it('aborts cleanly and rejects with a timeout error when request exceeds timeout', async () => {
    vi.useFakeTimers();
    try {
      let forwardedSignal: AbortSignal | undefined;
      const hangingFetch = createAbortAwareFetch((signal) => {
        forwardedSignal = signal;
      });

      const pending = fetchHealthStatus(undefined, hangingFetch);
      const assertion = expect(pending).rejects.toThrow('Health request timed out');
      await vi.advanceTimersByTimeAsync(HEALTH_REQUEST_TIMEOUT_MS);
      await assertion;
      expect(forwardedSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Auth, verification, and routing flows', () => {
  const btn = (n: string | RegExp) => screen.getByRole('button', { name: n });
  const lbl = (n: string) => screen.getByLabelText(n);
  const lnk = (n: string) => screen.getByRole('link', { name: n });

  it('omits Sign out from header on /, keeps Sign out on /profile, and preserves safe returnTo', async () => {
    const user = userEvent.setup();
    const dash = renderApp({ path: '/', signedIn: true });
    await screen.findByText(en.dashboard.emptyTitle);
    expect(screen.getByText('Welcome, Alice')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.nav.signOut })).not.toBeInTheDocument();
    await user.click(lnk(en.nav.profile));
    expect(await screen.findByText(en.profile.heading)).toBeInTheDocument();
    await user.click(btn(en.nav.signOut));
    expect(await screen.findByText(en.auth.signInHeading)).toBeInTheDocument();
    dash.unmount();

    const first = renderApp({ path: '/profile' });
    expect(await screen.findByText(en.auth.signInHeading)).toBeInTheDocument();
    const googleBtn = btn(en.auth.googleSignIn);
    expect(googleBtn.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    await user.click(googleBtn);
    expect(await screen.findByText(en.profile.heading)).toBeInTheDocument();
    await user.click(btn(en.nav.signOut));
    expect(await screen.findByText(en.auth.signInHeading)).toBeInTheDocument();
    first.unmount();

    renderApp({ path: '/auth?returnTo=https://evil.com' });
    await user.click(await screen.findByRole('button', { name: en.auth.googleSignIn }));
    await screen.findByText(en.dashboard.emptyTitle);
    expect(screen.getByText('Welcome, Alice')).toBeInTheDocument();
  });

  it('registers with displayName, gates unverified user, allows /profile, and unlocks on verify', async () => {
    const user = userEvent.setup();
    const { authClient, setProfile } = renderApp({ path: '/' });
    await user.click(await screen.findByRole('tab', { name: en.auth.registerTab }));
    await user.click(btn(en.auth.registerSubmit));
    expect(screen.getByText(en.auth.validation.displayNameRequired)).toBeInTheDocument();
    await user.type(lbl(en.auth.displayNameLabel), 'Santa');
    await user.type(lbl(en.auth.emailLabel), 'santa@example.com');
    await user.type(lbl(en.auth.passwordLabel), 'secret123');
    await user.click(btn(en.auth.registerSubmit));
    expect(await screen.findByText('santa@example.com')).toBeInTheDocument();
    expect(authClient.registerWithEmail).toHaveBeenCalledWith(
      'santa@example.com',
      'secret123',
      'Santa',
    );
    await user.click(btn(en.verification.resendButton));
    expect(await screen.findByText(en.verification.resentNotice)).toBeInTheDocument();
    expect(btn(/Resend available in \d+s/)).toBeDisabled();
    await user.click(btn(en.verification.checkStatusButton));
    expect(await screen.findByText(en.verification.stillUnverifiedNotice)).toBeInTheDocument();
    await user.click(lnk(en.verification.goToProfileLink));
    expect(await screen.findByText(en.verification.bannerTitle)).toBeInTheDocument();
    expect(screen.getByText('Santa')).toBeInTheDocument();
    await user.click(lnk(en.verification.bannerAction));
    setProfile({ emailVerified: true });
    await user.click(
      await screen.findByRole('button', { name: en.verification.checkStatusButton }),
    );
    await screen.findByText(en.dashboard.emptyTitle);
    expect(screen.getByText('Welcome, Santa')).toBeInTheDocument();
  });

  it('handles password reset, localized Firebase errors, and profile-error recovery on /auth', async () => {
    const user = userEvent.setup();
    const { authClient, meApiClient } = renderApp({ path: '/auth' });
    await user.click(await screen.findByRole('button', { name: en.auth.forgotPasswordLink }));
    await user.type(lbl(en.auth.emailLabel), 'alice@example.com');
    await user.click(btn(en.auth.sendResetSubmit));
    expect(authClient.sendPasswordReset).toHaveBeenCalledWith('alice@example.com');
    expect(await screen.findByText(en.auth.resetSentNotice)).toBeInTheDocument();
    await user.click(btn(en.auth.backToSignIn));
    vi.mocked(authClient.signInWithEmail).mockRejectedValueOnce(
      new AuthClientError('invalid-credentials'),
    );
    await user.type(lbl(en.auth.emailLabel), 'alice@example.com');
    await user.type(lbl(en.auth.passwordLabel), 'wrongpass');
    await user.click(btn(en.auth.signInSubmit));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en.auth.errors.invalidCredentials);
    expect(alert.textContent).not.toMatch(/auth\//);
    const err = new ApiClientError(503, 'INTERNAL_ERROR', 'common.profileLoadError');
    vi.mocked(meApiClient.getMyProfile)
      .mockRejectedValueOnce(err)
      .mockResolvedValueOnce(makeProfile());
    await user.click(btn(en.auth.signInSubmit));
    expect(await screen.findByText(en.common.profileLoadError)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: en.nav.signOut })).toHaveLength(1);
    await user.click(btn(en.common.retry));
    await screen.findByText(en.dashboard.emptyTitle);
    expect(screen.getByText('Welcome, Alice')).toBeInTheDocument();
  });
});

describe('Google redirect error alert on AuthPage', () => {
  it('displays redirect-failed alert on AuthPage and clears it on tab switch or retry', async () => {
    const user = userEvent.setup();
    const first = renderApp({
      path: '/auth',
      consumeRedirectResult: vi.fn(async () => {
        throw new AuthClientError('redirect-failed');
      }),
    });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en.auth.errors.redirectFailed);

    await user.click(screen.getByRole('tab', { name: en.auth.registerTab }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    first.unmount();

    const second = renderApp({
      path: '/auth',
      consumeRedirectResult: vi.fn(async () => {
        throw new AuthClientError('redirect-failed');
      }),
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(en.auth.errors.redirectFailed);
    vi.mocked(second.authClient.signInWithGoogle).mockResolvedValueOnce(null);
    await user.click(screen.getByRole('button', { name: en.auth.googleSignIn }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
