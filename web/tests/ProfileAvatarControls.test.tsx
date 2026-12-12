import { I18N_RESOURCES, MAX_AVATAR_UPLOAD_BYTES, type UserProfile } from '@ssanta/shared';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '../src/adapters/api-client';
import { createWebI18n } from '../src/adapters/i18n';
import {
  useAvatarUpload,
  validateAvatarFile,
  type AvatarUploadState,
} from '../src/state/use-avatar-upload';
import { ProfileAvatarControls } from '../src/ui/ProfileAvatarControls';
import type { TranslateFn } from '../src/ui/types';

const en = I18N_RESOURCES.en.translation;
const ru = I18N_RESOURCES.ru.translation;
const UPLOADED_URL = '/api/v1/avatars/123e4567-e89b-42d3-a456-426614174000';
const PROFILE: UserProfile = {
  uid: 'u1',
  email: 'alice@example.com',
  emailVerified: true,
  displayName: 'Alice',
  avatarUrl: UPLOADED_URL,
  locale: 'en',
  notificationPrefs: { wishlistUpdates: true, anonymousQa: true },
  createdAt: '2026-12-10T18:00:00.000Z',
  updatedAt: '2026-12-11T10:00:00.000Z',
};

const makeTranslator = (locale: 'en' | 'ru' = 'en'): TranslateFn => {
  const i18n = createWebI18n(locale);
  return (key, params) => (params ? i18n.t(key, params) : i18n.t(key));
};

const makeFile = (name: string, type: string, size: number): File => {
  const file = new File([new Uint8Array(Math.min(size, 16))], name, { type });
  if (size > 16) {
    Object.defineProperty(file, 'size', { value: size });
  }
  return file;
};

describe('validateAvatarFile & useAvatarUpload state machine', () => {
  it('validates MIME type, non-empty size, and 5 MiB ceiling client-side', () => {
    expect(validateAvatarFile(makeFile('a.jpg', 'image/jpeg', 128))).toBeNull();
    expect(validateAvatarFile(makeFile('a.png', 'image/png', MAX_AVATAR_UPLOAD_BYTES))).toBeNull();
    expect(validateAvatarFile(makeFile('a.webp', 'image/webp', 1))).toBeNull();
    expect(validateAvatarFile(makeFile('a.svg', 'image/svg+xml', 100))).toBe(
      'errors.avatarUnsupportedType',
    );
    expect(validateAvatarFile(makeFile('a.gif', 'image/gif', 100))).toBe(
      'errors.avatarUnsupportedType',
    );
    expect(validateAvatarFile(makeFile('empty.jpg', 'image/jpeg', 0))).toBe(
      'errors.avatarInvalidImage',
    );
    expect(validateAvatarFile(makeFile('big.png', 'image/png', MAX_AVATAR_UPLOAD_BYTES + 1))).toBe(
      'errors.avatarTooLarge',
    );
  });

  it('guards synchronous double-submits, maps API errors, and supports clearFeedback under StrictMode', async () => {
    let resolveFirst: ((p: UserProfile) => void) | undefined;
    const onUpload = vi
      .fn<(file: File) => Promise<UserProfile>>()
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockRejectedValueOnce(new ApiClientError(413, 'PAYLOAD_TOO_LARGE', 'errors.avatarTooLarge'));
    const onRemove = vi.fn(async () => ({ ...PROFILE, avatarUrl: null }));
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <StrictMode>{children}</StrictMode>
    );

    const { result } = renderHook(() => useAvatarUpload('u1', onUpload, onRemove), { wrapper });
    const file = makeFile('photo.jpg', 'image/jpeg', 256);

    let firstPromise: Promise<boolean> | undefined;
    let secondPromise: Promise<boolean> | undefined;
    let removePromise: Promise<boolean> | undefined;
    act(() => {
      firstPromise = result.current.uploadFile(file);
      secondPromise = result.current.uploadFile(file);
      removePromise = result.current.removeAvatar();
    });
    expect(result.current.busyAction).toBe('upload');
    expect(onUpload).toHaveBeenCalledTimes(1);
    expect(onRemove).not.toHaveBeenCalled();
    expect(await secondPromise).toBe(false);
    expect(await removePromise).toBe(false);

    await act(async () => {
      resolveFirst?.(PROFILE);
      expect(await firstPromise).toBe(true);
    });
    expect(result.current.busyAction).toBeNull();
    expect(result.current.successKey).toBe('profile.avatarUploadedNotice');
    expect(result.current.errorKey).toBeNull();

    await act(async () => {
      expect(await result.current.uploadFile(file)).toBe(false);
    });
    expect(result.current.errorKey).toBe('errors.avatarTooLarge');
    expect(result.current.successKey).toBeNull();

    act(() => result.current.clearFeedback());
    expect(result.current.errorKey).toBeNull();
    expect(result.current.successKey).toBeNull();
  });
});

describe('useAvatarUpload uid-switch & unmount race guards', () => {
  it('discards stale resolution and resets inFlightRef on uid switch, and guards unmount', async () => {
    let resolveU1: ((p: UserProfile) => void) | undefined;
    let resolveU2: ((p: UserProfile) => void) | undefined;
    const onUpload = vi
      .fn<(file: File) => Promise<UserProfile>>()
      .mockImplementationOnce(() => new Promise((r) => (resolveU1 = r)))
      .mockImplementationOnce(() => new Promise((r) => (resolveU2 = r)));
    const onRemove = vi.fn(async () => ({ ...PROFILE, avatarUrl: null }));

    const { result, rerender, unmount } = renderHook(
      ({ uid }: { readonly uid: string }) => useAvatarUpload(uid, onUpload, onRemove),
      { initialProps: { uid: 'u1' } },
    );
    const file = makeFile('photo.png', 'image/png', 128);

    let u1Promise: Promise<boolean> | undefined;
    act(() => {
      u1Promise = result.current.uploadFile(file);
    });
    expect(result.current.busyAction).toBe('upload');

    rerender({ uid: 'u2' });
    expect(result.current.busyAction).toBeNull();
    expect(result.current.successKey).toBeNull();

    let u2Promise: Promise<boolean> | undefined;
    act(() => {
      u2Promise = result.current.uploadFile(file);
    });
    expect(onUpload).toHaveBeenCalledTimes(2);
    expect(result.current.busyAction).toBe('upload');

    await act(async () => {
      resolveU1?.(PROFILE);
      expect(await u1Promise).toBe(false);
    });
    expect(result.current.busyAction).toBe('upload');
    expect(result.current.successKey).toBeNull();

    unmount();
    await act(async () => {
      resolveU2?.({ ...PROFILE, uid: 'u2' });
      expect(await u2Promise).toBe(false);
    });
  });
});

describe('ProfileAvatarControls presentation & file-input reset', () => {
  const baseState = (overrides: Partial<AvatarUploadState> = {}): AvatarUploadState => ({
    busyAction: null,
    errorKey: null,
    successKey: null,
    uploadFile: vi.fn(async () => true),
    removeAvatar: vi.fn(async () => true),
    clearFeedback: vi.fn(),
    ...overrides,
  });

  it('shows Upload photo (no Remove) when hasAvatar=false, Change + Remove when true, and >=48px targets', async () => {
    const user = userEvent.setup();
    const state = baseState();
    const { rerender } = render(
      <ProfileAvatarControls hasAvatar={false} avatarUpload={state} t={makeTranslator('en')} />,
    );
    const uploadBtn = screen.getByRole('button', { name: en.profile.avatarUploadButton });
    expect(uploadBtn.className).toContain('min-h-12');
    expect(screen.queryByRole('button', { name: en.profile.avatarRemoveButton })).toBeNull();
    expect(screen.getByText(en.profile.avatarUploadHint)).toBeInTheDocument();

    const fileInput = screen.getByTestId('avatar-file-input') as HTMLInputElement;
    expect(fileInput).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');

    rerender(
      <ProfileAvatarControls hasAvatar={true} avatarUpload={state} t={makeTranslator('en')} />,
    );
    const changeBtn = screen.getByRole('button', { name: en.profile.avatarChangeButton });
    const removeBtn = screen.getByRole('button', { name: en.profile.avatarRemoveButton });
    expect(changeBtn.className).toContain('min-h-12');
    expect(removeBtn.className).toContain('min-h-12');

    await user.click(removeBtn);
    expect(state.removeAvatar).toHaveBeenCalledTimes(1);
  });

  it('resets file input value after selection and renders busy/status/error states in en and ru', () => {
    const state = baseState();
    const { rerender } = render(
      <ProfileAvatarControls hasAvatar={false} avatarUpload={state} t={makeTranslator('en')} />,
    );
    const input = screen.getByTestId('avatar-file-input') as HTMLInputElement;
    const sameFile = makeFile('avatar.webp', 'image/webp', 512);

    fireEvent.change(input, { target: { files: [sameFile] } });
    expect(input.value).toBe('');
    fireEvent.change(input, { target: { files: [sameFile] } });
    expect(state.uploadFile).toHaveBeenCalledTimes(2);

    rerender(
      <ProfileAvatarControls
        hasAvatar={true}
        avatarUpload={baseState({
          busyAction: 'upload',
          errorKey: 'errors.avatarUnsupportedType',
        })}
        t={makeTranslator('ru')}
      />,
    );
    expect(screen.getByRole('button', { name: ru.profile.avatarUploadingButton })).toBeDisabled();
    expect(screen.getByRole('button', { name: ru.profile.avatarRemoveButton })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(ru.errors.avatarUnsupportedType);

    rerender(
      <ProfileAvatarControls
        hasAvatar={true}
        avatarUpload={baseState({ busyAction: 'remove' })}
        t={makeTranslator('ru')}
      />,
    );
    expect(screen.getByRole('button', { name: ru.profile.avatarChangeButton })).toBeDisabled();
    expect(screen.getByRole('button', { name: ru.profile.avatarRemovingButton })).toBeDisabled();

    rerender(
      <ProfileAvatarControls
        hasAvatar={false}
        avatarUpload={baseState({ successKey: 'profile.avatarRemovedNotice' })}
        t={makeTranslator('ru')}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(ru.profile.avatarRemovedNotice);
  });
});
