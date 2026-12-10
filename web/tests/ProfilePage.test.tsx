import {
  I18N_RESOURCES,
  MAX_DISPLAY_NAME_LENGTH,
  type UpdateProfileRequest,
  type UserProfile,
} from '@ssanta/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

describe('ProfilePage avatar and validation', () => {
  it('renders initials fallback for null/Cyrillic names and switches to initials on img error', async () => {
    expect(deriveInitials('Иван Петров')).toBe('ИП');
    expect(deriveInitials('  ')).toBe('?');
    const first = renderProfileRoute({ displayName: 'Иван Петров', avatarUrl: null });
    expect(await screen.findByText('ИП')).toBeInTheDocument();
    expect(screen.getByText(en.profile.verifiedBadge)).toBeInTheDocument();
    first.unmount();

    const user = userEvent.setup();
    renderProfileRoute({ avatarUrl: 'https://cdn.example.com/broken.png' });
    const img = await screen.findByRole('img', { name: 'Alice Wonderland' });
    expect(img.tagName).toBe('IMG');
    fireEvent.error(img);
    expect(screen.getByRole('img', { name: 'Alice Wonderland' })).toHaveTextContent('AW');

    const urlIn = lbl(en.profile.avatarUrlLabel);
    await user.clear(urlIn);
    await user.type(urlIn, 'https://cdn.example.com/recovered.png');
    const recoveredImg = screen.getByRole('img', { name: 'Alice Wonderland' });
    expect(recoveredImg.tagName).toBe('IMG');
    expect(recoveredImg).toHaveAttribute('src', 'https://cdn.example.com/recovered.png');
  });

  it('validates empty/overlong displayName and non-HTTPS avatar URLs without calling API', async () => {
    const user = userEvent.setup();
    const { meApiClient } = renderProfileRoute();
    const nameIn = await screen.findByLabelText(en.profile.displayNameLabel);
    const urlIn = lbl(en.profile.avatarUrlLabel);
    expect(btn(en.profile.saveButton)).toBeDisabled();

    await user.clear(nameIn);
    await user.type(urlIn, 'http://example.com/a.png');
    await user.click(btn(en.profile.saveButton));
    expect(screen.getByText(en.profile.validation.displayNameRequired)).toBeInTheDocument();
    expect(screen.getByText(en.profile.validation.avatarUrlInvalid)).toBeInTheDocument();

    await user.clear(urlIn);
    await user.type(urlIn, 'javascript:alert(1)');
    await user.type(nameIn, 'a'.repeat(MAX_DISPLAY_NAME_LENGTH + 1));
    await user.click(btn(en.profile.saveButton));
    expect(screen.getByText(en.profile.validation.displayNameTooLong)).toBeInTheDocument();
    expect(screen.getByText(en.profile.validation.avatarUrlInvalid)).toBeInTheDocument();
    expect(meApiClient.updateMyProfile).not.toHaveBeenCalled();
  });
});

describe('ProfilePage save, locale sync, and verification states', () => {
  it('saves edits, toggles notifications, switches to Russian live, and syncs header switcher', async () => {
    const user = userEvent.setup();
    const { meApiClient } = renderProfileRoute();
    const nameIn = await screen.findByLabelText(en.profile.displayNameLabel);
    await user.clear(nameIn);
    await user.type(nameIn, '  Bob Frost  ');
    await user.type(lbl(en.profile.avatarUrlLabel), 'https://cdn.example.com/bob.png');
    await user.selectOptions(lbl(en.profile.localeLabel), 'ru');
    await user.click(lbl(new RegExp(en.profile.wishlistUpdatesLabel)));
    await user.click(lbl(new RegExp(en.profile.anonymousQaLabel)));
    await user.click(btn(en.profile.saveButton));

    expect(meApiClient.updateMyProfile).toHaveBeenCalledWith({
      displayName: 'Bob Frost',
      avatarUrl: 'https://cdn.example.com/bob.png',
      locale: 'ru',
      notificationPrefs: { wishlistUpdates: false, anonymousQa: false },
    });
    expect(await screen.findByText(ru.profile.savedNotice)).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('ru');

    await user.click(btn(ru.language.en));
    await waitFor(() => expect(document.documentElement.lang).toBe('en'));
    expect(lbl(en.profile.localeLabel)).toHaveValue('en');
  });

  it('clears avatarUrl to null and allows saving when unverified with banner/badge shown', async () => {
    const user = userEvent.setup();
    const first = renderProfileRoute({ avatarUrl: 'https://cdn.example.com/old.png' });
    await user.clear(await screen.findByLabelText(en.profile.avatarUrlLabel));
    await user.click(btn(en.profile.saveButton));
    expect(first.meApiClient.updateMyProfile).toHaveBeenCalledWith({ avatarUrl: null });
    first.unmount();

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
