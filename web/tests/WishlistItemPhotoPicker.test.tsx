import * as S from '@ssanta/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWebI18n } from '../src/adapters/i18n';
import { WishlistPhotoCache } from '../src/state/wishlist-photo-cache';
import type { TranslateFn } from '../src/ui/types';
import { WishlistItemEditor } from '../src/ui/WishlistItemEditor';
import { WishlistItemPhotoPicker } from '../src/ui/WishlistItemPhotoPicker';

const en = S.I18N_RESOURCES.en.translation;
const i18n = createWebI18n('en');
const tr: TranslateFn = (k, p) => (p ? i18n.t(k, p) : i18n.t(k));
const P1: S.WishlistItemPhoto = {
  id: '123e4567-e89b-42d3-a456-426614174000',
  width: 800,
  height: 600,
};
const P2: S.WishlistItemPhoto = {
  id: '223e4567-e89b-42d3-a456-426614174000',
  width: 800,
  height: 600,
};

let seq = 0;
let createSpy: ReturnType<typeof vi.fn>;
let revokeSpy: ReturnType<typeof vi.fn>;
const origCreate = URL.createObjectURL;
const origRevoke = URL.revokeObjectURL;

const mkFile = (name: string, type = 'image/jpeg', size = 1024): File => {
  const f = new File([new Uint8Array(Math.min(size, 4))], name, { type });
  if (size > 4) Object.defineProperty(f, 'size', { value: size });
  return f;
};

beforeEach(() => {
  seq = 0;
  createSpy = vi.fn(() => `blob:preview-${++seq}`);
  revokeSpy = vi.fn();
  URL.createObjectURL = createSpy as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = revokeSpy as unknown as typeof URL.revokeObjectURL;
});

afterEach(() => {
  cleanup();
  URL.createObjectURL = origCreate;
  URL.revokeObjectURL = origRevoke;
});

describe('WishlistItemPhotoPicker', () => {
  it('validates MIME, empty, >10MiB, and >10 total limit, updates counter, and revokes preview URLs', async () => {
    const u = userEvent.setup();
    const cache = new WishlistPhotoCache();
    const fetchPhotoBlob = vi.fn(async () => new Blob(['webp'], { type: 'image/webp' }));

    function Harness() {
      const [existing, setExisting] = useState<readonly S.WishlistItemPhoto[]>([P1]);
      const [pending, setPending] = useState<readonly File[]>([]);
      return (
        <WishlistItemPhotoPicker
          groupId="g1"
          ownerUid="u1"
          itemTitle="Kettle"
          existingPhotos={existing}
          pendingFiles={pending}
          disabled={false}
          fetchPhotoBlob={fetchPhotoBlob}
          photoCache={cache}
          onAddFiles={(fs) => setPending((prev) => [...prev, ...fs])}
          onRemoveExisting={(id) => setExisting((prev) => prev.filter((p) => p.id !== id))}
          onRemovePending={(idx) => setPending((prev) => prev.filter((_, i) => i !== idx))}
          t={tr}
        />
      );
    }

    const { unmount } = render(<Harness />);
    const input = screen.getByTestId('wishlist-photo-input');
    expect(screen.getByTestId('wishlist-photo-count')).toHaveTextContent('1 / 10 photos');
    await waitFor(() =>
      expect(screen.getByAltText('Photo 1 of Kettle')).toHaveAttribute('src', 'blob:preview-1'),
    );

    fireEvent.change(input, { target: { files: [mkFile('bad.svg', 'image/svg+xml', 10)] } });
    expect(screen.getByRole('alert')).toHaveTextContent(en.errors.wishlistPhotoUnsupportedType);

    fireEvent.change(input, { target: { files: [mkFile('empty.png', 'image/png', 0)] } });
    expect(screen.getByRole('alert')).toHaveTextContent(en.errors.wishlistPhotoInvalidImage);

    fireEvent.change(input, {
      target: { files: [mkFile('huge.jpg', 'image/jpeg', S.MAX_WISHLIST_PHOTO_UPLOAD_BYTES + 1)] },
    });
    expect(screen.getByRole('alert')).toHaveTextContent(en.errors.wishlistPhotoTooLarge);

    const tenFiles = Array.from({ length: 10 }, (_, i) => mkFile(`p${i}.webp`, 'image/webp', 512));
    fireEvent.change(input, { target: { files: tenFiles } });
    expect(screen.getByRole('alert')).toHaveTextContent(en.errors.wishlistPhotoLimitReached);

    const [f1, f2] = [mkFile('a.jpg'), mkFile('b.png', 'image/png')];
    fireEvent.change(input, { target: { files: [f1, f2] } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('wishlist-photo-count')).toHaveTextContent('3 / 10 photos');
    await waitFor(() =>
      expect(screen.getByAltText('Photo 2 of Kettle')).toHaveAttribute('src', 'blob:preview-2'),
    );

    await u.click(screen.getByRole('button', { name: 'Remove photo 2' }));
    expect(revokeSpy).toHaveBeenCalledWith('blob:preview-2');
    expect(screen.getByTestId('wishlist-photo-count')).toHaveTextContent('2 / 10 photos');

    await u.click(screen.getByRole('button', { name: 'Remove photo 1' }));
    expect(screen.getByTestId('wishlist-photo-count')).toHaveTextContent('1 / 10 photos');

    unmount();
    expect(revokeSpy).toHaveBeenCalledWith('blob:preview-3');
    cache.clear();
  });
});

describe('WishlistItemEditor multi-photo integration', () => {
  it('displays upload progress and integrates multi-photo submit + retry state in WishlistItemEditor', async () => {
    const u = userEvent.setup();
    const cache = new WishlistPhotoCache();
    const onSubmitWithPhotos = vi.fn();
    const retryFile = mkFile('retry.jpg');
    const fetchPhotoBlob = vi.fn(async () => new Blob(['w'], { type: 'image/webp' }));

    const { rerender } = render(
      <WishlistItemEditor
        mode="edit"
        initialItem={{
          title: 'Book',
          url: null,
          notes: null,
          approxPrice: null,
          currency: null,
          photos: [P1, P2],
        }}
        initialPendingFiles={[retryFile]}
        photoUploadErrorKey="wishlists.photoPartialUploadNotice"
        groupBudgetCurrency="USD"
        groupId="g1"
        ownerUid="u1"
        fetchPhotoBlob={fetchPhotoBlob}
        photoCache={cache}
        disabled={false}
        locale="en"
        onSubmitWithPhotos={onSubmitWithPhotos}
        onCancel={vi.fn()}
        t={tr}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(en.wishlists.photoPartialUploadNotice);
    expect(screen.getByTestId('wishlist-photo-count')).toHaveTextContent('3 / 10 photos');
    await u.click(screen.getByRole('button', { name: 'Remove photo 1' }));
    await u.click(screen.getByRole('button', { name: en.wishlists.updateItemConfirm }));

    expect(onSubmitWithPhotos).toHaveBeenCalledWith({
      item: { title: 'Book', url: null, notes: null, approxPrice: null, currency: null },
      keptPhotoIds: [P2.id],
      pendingFiles: [retryFile],
    });

    rerender(
      <WishlistItemEditor
        mode="edit"
        initialItem={{
          title: 'Book',
          url: null,
          notes: null,
          approxPrice: null,
          currency: null,
          photos: [P2],
        }}
        initialPendingFiles={[retryFile]}
        uploadProgress={{ current: 1, total: 2 }}
        groupBudgetCurrency="USD"
        groupId="g1"
        ownerUid="u1"
        fetchPhotoBlob={fetchPhotoBlob}
        photoCache={cache}
        disabled={false}
        locale="en"
        onSubmitWithPhotos={onSubmitWithPhotos}
        onCancel={vi.fn()}
        t={tr}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Uploading photo 1 of 2...');
    expect(screen.getByRole('button', { name: 'Uploading photo 1 of 2...' })).toBeDisabled();
    expect(screen.getByRole('button', { name: en.wishlists.photosAddButton })).toBeDisabled();
    cache.clear();
  });
});

describe('WishlistItemEditor StrictMode pending file previews', () => {
  it('keeps initialPendingFiles preview URLs active across StrictMode double-mount and revokes cleanly on unmount', async () => {
    const cache = new WishlistPhotoCache();
    const pendingFile = mkFile('strict-retry.jpg');
    const fetchPhotoBlob = vi.fn(async () => new Blob(['w'], { type: 'image/webp' }));

    const { unmount } = render(
      <WishlistItemEditor
        mode="edit"
        initialItem={{
          title: 'Strict Book',
          url: null,
          notes: null,
          approxPrice: null,
          currency: null,
          photos: [],
        }}
        initialPendingFiles={[pendingFile]}
        groupBudgetCurrency="USD"
        groupId="g1"
        ownerUid="u1"
        fetchPhotoBlob={fetchPhotoBlob}
        photoCache={cache}
        disabled={false}
        locale="en"
        onSubmitWithPhotos={vi.fn()}
        onCancel={vi.fn()}
        t={tr}
      />,
      { wrapper: StrictMode },
    );

    const img = await screen.findByAltText('Photo 1 of Strict Book');
    const activeSrc = img.getAttribute('src');
    expect(activeSrc).toMatch(/^blob:preview-\d+$/);
    expect(revokeSpy).not.toHaveBeenCalledWith(activeSrc);

    unmount();
    expect(revokeSpy).toHaveBeenCalledWith(activeSrc);
    expect(revokeSpy).toHaveBeenCalledTimes(createSpy.mock.calls.length);
    cache.clear();
  });
});
