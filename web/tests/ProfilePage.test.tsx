import {
  I18N_RESOURCES,
  MAX_AVATAR_UPLOAD_BYTES,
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
const UPLOADED_AVATAR_1 = '/api/v1/avatars/123e4567-e89b-42d3-a456-426614174000';
const UPLOADED_AVATAR_2 = '/api/v1/avatars/987fcdeb-51a2-43d7-9b10-426614174999';
const makeFile = (name: string, type: string, size = 128): File => {
  const file = new File([new Uint8Array(Math.min(size, 16))], name, { type });
  if (size > 16) Object.defineProperty(file, 'size', { value: size });
  return file;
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
    uploadMyAvatar: vi.fn(async () => {
      p = { ...p, avatarUrl: UPLOADED_AVATAR_1, updatedAt: '2026-12-11T12:00:00.000Z' };
      return p;
    }),
    deleteMyAvatar: vi.fn(async () => {
      p = { ...p, avatarUrl: null, updatedAt: '2026-12-11T12:05:00.000Z' };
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

describe('ProfilePage avatar upload, replace, removal & unsaved draft preservation', () => {
  it('uploads, replaces, and removes an avatar while preserving unsaved form edits', async () => {
    const user = userEvent.setup();
    const { meApiClient } = renderProfileRoute({ avatarUrl: null, emailVerified: false });
    const nameIn = await screen.findByLabelText(en.profile.displayNameLabel);
    expect(btn(en.profile.avatarUploadButton)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.profile.avatarRemoveButton })).toBeNull();

    await user.clear(nameIn);
    await user.type(nameIn, 'Draft Nickname');
    await user.selectOptions(lbl(en.profile.localeLabel), 'ru');
    await user.click(lbl(new RegExp(en.profile.wishlistUpdatesLabel)));

    const fileInput = screen.getByTestId('avatar-file-input') as HTMLInputElement;
    const firstFile = makeFile('holiday.jpg', 'image/jpeg', 512);
    fireEvent.change(fileInput, { target: { files: [firstFile] } });

    expect(meApiClient.uploadMyAvatar).toHaveBeenCalledWith(firstFile);
    const uploadedStatus = await screen.findByText(en.profile.avatarUploadedNotice);
    expect(uploadedStatus).toHaveAttribute('role', 'status');
    const img1 = screen.getByRole('img', { name: 'Draft Nickname' });
    expect(img1.tagName).toBe('IMG');
    expect(img1).toHaveAttribute('src', UPLOADED_AVATAR_1);
    expect(btn(en.profile.avatarChangeButton)).toBeInTheDocument();
    expect(btn(en.profile.avatarRemoveButton)).toBeInTheDocument();

    expect(nameIn).toHaveValue('Draft Nickname');
    expect(lbl(en.profile.localeLabel)).toHaveValue('ru');
    expect(lbl(new RegExp(en.profile.wishlistUpdatesLabel))).not.toBeChecked();
    expect(btn(en.profile.saveButton)).toBeEnabled();

    vi.mocked(meApiClient.uploadMyAvatar).mockResolvedValueOnce({
      ...BASE,
      emailVerified: false,
      avatarUrl: UPLOADED_AVATAR_2,
    });
    fireEvent.change(fileInput, { target: { files: [makeFile('next.webp', 'image/webp', 256)] } });
    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'Draft Nickname' })).toHaveAttribute(
        'src',
        UPLOADED_AVATAR_2,
      ),
    );

    await user.click(btn(en.profile.avatarRemoveButton));
    expect(meApiClient.deleteMyAvatar).toHaveBeenCalledTimes(1);
    const removedStatus = await screen.findByText(en.profile.avatarRemovedNotice);
    expect(removedStatus).toHaveAttribute('role', 'status');
    expect(screen.getByRole('img', { name: 'Draft Nickname' })).toHaveTextContent('DN');
    expect(screen.queryByRole('button', { name: en.profile.avatarRemoveButton })).toBeNull();
    expect(nameIn).toHaveValue('Draft Nickname');
    expect(lbl(en.profile.localeLabel)).toHaveValue('ru');
    expect(lbl(new RegExp(en.profile.wishlistUpdatesLabel))).not.toBeChecked();
  });

  it('rejects invalid files client-side and surfaces localized backend errors in Russian', async () => {
    const { meApiClient } = renderProfileRoute({ locale: 'ru' });
    await screen.findByRole('button', { name: ru.profile.avatarUploadButton });
    const fileInput = screen.getByTestId('avatar-file-input') as HTMLInputElement;

    fireEvent.change(fileInput, { target: { files: [makeFile('x.svg', 'image/svg+xml', 64)] } });
    expect(screen.getByRole('alert')).toHaveTextContent(ru.errors.avatarUnsupportedType);
    expect(meApiClient.uploadMyAvatar).not.toHaveBeenCalled();

    fireEvent.change(fileInput, {
      target: { files: [makeFile('big.png', 'image/png', MAX_AVATAR_UPLOAD_BYTES + 1)] },
    });
    expect(screen.getByRole('alert')).toHaveTextContent(ru.errors.avatarTooLarge);
    expect(meApiClient.uploadMyAvatar).not.toHaveBeenCalled();

    vi.mocked(meApiClient.uploadMyAvatar).mockRejectedValueOnce(
      new ApiClientError(503, 'INTERNAL_ERROR', 'errors.avatarStorageNotConfigured'),
    );
    fireEvent.change(fileInput, { target: { files: [makeFile('ok.png', 'image/png', 128)] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      ru.errors.avatarStorageNotConfigured,
    );
  });
});
