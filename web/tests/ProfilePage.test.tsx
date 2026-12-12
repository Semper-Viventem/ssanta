import {
  I18N_RESOURCES,
  MAX_DISPLAY_NAME_LENGTH,
  type UpdateProfileRequest,
  type UserProfile,
} from '@ssanta/shared';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { ApiClientError, type MeApiClient } from '../src/adapters/api-client';
import type { AuthClient, AuthSessionUser } from '../src/adapters/firebase-auth';
import { createWebI18n } from '../src/adapters/i18n';
import { deriveInitials } from '../src/ui/ProfileAvatarPreview';

const en = I18N_RESOURCES.en.translation;
const ru = I18N_RESOURCES.ru.translation;
const BASE: UserProfile = {
  uid: 'u1',
  email: 'alice@example.com',
  emailVerified: true,
  displayName: 'Alice Wonderland',
  avatarUrl: null,
  locale: 'en',
  notificationPrefs: { wishlistUpdates: true, anonymousQa: true },
  createdAt: '2026-12-10T18:00:00.000Z',
  updatedAt: '2026-12-10T18:00:00.000Z',
};
const lbl = (name: string | RegExp) => screen.getByLabelText(name);
const btn = (name: string) => screen.getByRole('button', { name });

function renderProfileRoute(overrides: Partial<UserProfile> = {}) {
  let p: UserProfile = { ...BASE, ...overrides };
  let cbRef: ((u: AuthSessionUser | null) => void) | null = null;
  const u: AuthSessionUser = {
    uid: p.uid,
    email: p.email,
    emailVerified: p.emailVerified,
    displayName: p.displayName,
  };
  const noop = vi.fn(async () => undefined);
  const authClient: AuthClient = {
    onAuthStateChanged: vi.fn((cb) => ((cbRef = cb), cb(u), () => (cbRef = null))),
    signInWithGoogle: vi.fn(async () => u),
    signInWithEmail: vi.fn(async () => u),
    registerWithEmail: vi.fn(async () => u),
    sendVerificationEmail: noop,
    sendPasswordReset: noop,
    reloadCurrentUser: vi.fn(async () => u),
    getIdToken: vi.fn(async () => 'token'),
    signOut: vi.fn(async () => act(() => cbRef?.(null))),
  };
  const meApiClient: MeApiClient = {
    getMyProfile: vi.fn(async () => p),
    updateMyProfile: vi.fn(async (patch: UpdateProfileRequest) => {
      const np = patch.notificationPrefs;
      p = {
        ...p,
        ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
        ...(patch.avatarUrl !== undefined ? { avatarUrl: patch.avatarUrl } : {}),
        ...(patch.locale !== undefined ? { locale: patch.locale } : {}),
        notificationPrefs: {
          wishlistUpdates: np?.wishlistUpdates ?? p.notificationPrefs.wishlistUpdates,
          anonymousQa: np?.anonymousQa ?? p.notificationPrefs.anonymousQa,
        },
      };
      return p;
    }),
    uploadMyAvatar: vi.fn(async () => p),
    deleteMyAvatar: vi.fn(async () => p),
  };
  const view = render(
    <I18nextProvider i18n={createWebI18n(p.locale)}>
      <MemoryRouter initialEntries={['/profile']}>
        <App authClient={authClient} meApiClient={meApiClient} />
      </MemoryRouter>
    </I18nextProvider>,
  );
  return { ...view, authClient, meApiClient };
}

describe('ProfilePage avatar, layout, and validation', () => {
  it('renders initials/avatar fallback and omits Avatar URL input and profile subtitle', async () => {
    expect(deriveInitials('Иван Петров')).toBe('ИП');
    expect(deriveInitials('  ')).toBe('?');
    const first = renderProfileRoute({ displayName: 'Иван Петров', avatarUrl: null });
    expect(await screen.findByText('ИП')).toBeInTheDocument();
    expect(screen.getByText(en.profile.verifiedBadge)).toBeInTheDocument();
    expect(screen.queryByLabelText(en.profile.avatarUrlLabel)).not.toBeInTheDocument();
    expect(screen.queryByText(en.profile.avatarUrlHint)).not.toBeInTheDocument();
    expect(screen.queryByText(en.profile.subtitle)).not.toBeInTheDocument();
    first.unmount();

    renderProfileRoute({ avatarUrl: 'https://cdn.example.com/broken.png' });
    const img = await screen.findByRole('img', { name: 'Alice Wonderland' });
    expect(img.tagName).toBe('IMG');
    expect(img).toHaveAttribute('src', 'https://cdn.example.com/broken.png');
    fireEvent.error(img);
    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'Alice Wonderland' })).toHaveTextContent('AW'),
    );
  });

  it('validates empty and overlong displayName without calling API', async () => {
    const user = userEvent.setup();
    const { meApiClient } = renderProfileRoute();
    const nameIn = await screen.findByLabelText(en.profile.displayNameLabel);
    expect(btn(en.profile.saveButton)).toBeDisabled();

    await user.clear(nameIn);
    await user.click(btn(en.profile.saveButton));
    expect(screen.getByText(en.profile.validation.displayNameRequired)).toBeInTheDocument();

    await user.type(nameIn, 'a'.repeat(MAX_DISPLAY_NAME_LENGTH + 1));
    await user.click(btn(en.profile.saveButton));
    expect(screen.getByText(en.profile.validation.displayNameTooLong)).toBeInTheDocument();
    expect(meApiClient.updateMyProfile).not.toHaveBeenCalled();
  });
});

describe('ProfilePage save, locale sync, sign-out, and verification states', () => {
  it('saves edits without sending avatarUrl, switches to Russian live, and syncs dropdown', async () => {
    const user = userEvent.setup();
    const { meApiClient } = renderProfileRoute({
      avatarUrl: 'https://cdn.example.com/google-avatar.png',
    });
    const nameIn = await screen.findByLabelText(en.profile.displayNameLabel);
    await user.clear(nameIn);
    await user.type(nameIn, '  Bob Frost  ');
    await user.selectOptions(lbl(en.profile.localeLabel), 'ru');
    await user.click(lbl(new RegExp(en.profile.wishlistUpdatesLabel)));
    await user.click(lbl(new RegExp(en.profile.anonymousQaLabel)));
    await user.click(btn(en.profile.saveButton));

    expect(meApiClient.updateMyProfile).toHaveBeenCalledWith({
      displayName: 'Bob Frost',
      locale: 'ru',
      notificationPrefs: { wishlistUpdates: false, anonymousQa: false },
    });
    expect(await screen.findByText(ru.profile.savedNotice)).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('ru');

    await user.click(btn(ru.language.label));
    const listbox = screen.getByRole('listbox', { name: ru.language.label });
    await user.click(within(listbox).getByRole('option', { name: ru.language.en }));
    await waitFor(() => expect(document.documentElement.lang).toBe('en'));
    await waitFor(() => expect(lbl(en.profile.localeLabel)).toHaveValue('en'));
  });

  it('renders Sign out in bottom account section and invokes signOut cleanly', async () => {
    const user = userEvent.setup();
    const { authClient } = renderProfileRoute();
    expect(await screen.findByRole('heading', { name: en.profile.signOutHeading })).toBeVisible();
    const signOutButtons = screen.getAllByRole('button', { name: en.nav.signOut });
    expect(signOutButtons).toHaveLength(1);
    const signOutButton = signOutButtons[0]!;
    expect(signOutButton.closest('header')).toBeNull();
    expect(signOutButton.closest('form')).toBeNull();

    await user.click(signOutButton);
    expect(authClient.signOut).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(en.auth.signInHeading)).toBeInTheDocument();
  });

  it('allows saving when unverified with banner/badge shown', async () => {
    const user = userEvent.setup();
    const { meApiClient } = renderProfileRoute({ emailVerified: false });
    expect(await screen.findByText(en.verification.bannerTitle)).toBeInTheDocument();
    expect(screen.getByText(en.profile.unverifiedBadge)).toBeInTheDocument();
    await user.clear(lbl(en.profile.displayNameLabel));
    await user.type(lbl(en.profile.displayNameLabel), 'Unverified Santa');
    await user.click(btn(en.profile.saveButton));
    expect(meApiClient.updateMyProfile).toHaveBeenCalledWith({ displayName: 'Unverified Santa' });
    expect(await screen.findByText(en.profile.savedNotice)).toBeInTheDocument();
  });

  it('shows non-toggleable mandatory draw notice and localized API save error', async () => {
    const user = userEvent.setup();
    const { meApiClient } = renderProfileRoute();
    const notice = await screen.findByText(en.profile.mandatoryDrawNotice);
    expect(notice.closest('label')).toBeNull();
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);

    vi.mocked(meApiClient.updateMyProfile).mockRejectedValueOnce(
      new ApiClientError(500, 'INTERNAL_ERROR', 'errors.internalError'),
    );
    await user.click(lbl(new RegExp(en.profile.wishlistUpdatesLabel)));
    await user.click(btn(en.profile.saveButton));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.errors.internalError);
  });
});
