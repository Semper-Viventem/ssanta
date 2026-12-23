import * as S from '@ssanta/shared';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWebI18n } from '../src/adapters/i18n';
import { WishlistPhotoCache } from '../src/state/wishlist-photo-cache';
import type { TranslateFn } from '../src/ui/types';
import {
  buildWishlistPhotoDownloadFilename,
  WishlistPhotoGalleryModal,
} from '../src/ui/WishlistPhotoGalleryModal';

const en = S.I18N_RESOURCES.en.translation;
const i18n = createWebI18n('en');
const tr: TranslateFn = (k, p) => (p ? i18n.t(k, p) : i18n.t(k));

const PHOTOS: readonly S.WishlistItemPhoto[] = [
  { id: '123e4567-e89b-42d3-a456-426614174001', width: 1200, height: 900 },
  { id: '123e4567-e89b-42d3-a456-426614174002', width: 900, height: 1200 },
  { id: '123e4567-e89b-42d3-a456-426614174003', width: 1600, height: 1000 },
];

let seq = 0;
const origCreate = URL.createObjectURL;
const origRevoke = URL.revokeObjectURL;

beforeEach(() => {
  seq = 0;
  document.body.style.overflow = '';
  URL.createObjectURL = vi.fn(() => `blob:gallery-${++seq}`) as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn() as typeof URL.revokeObjectURL;
});

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
  URL.createObjectURL = origCreate;
  URL.revokeObjectURL = origRevoke;
  vi.restoreAllMocks();
});

function mkDeferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('buildWishlistPhotoDownloadFilename', () => {
  it('preserves English and Russian Cyrillic Unicode letters/digits and sanitizes unsafe characters', () => {
    expect(buildWishlistPhotoDownloadFilename('Pour-over coffee kettle', 0)).toBe(
      'Pour-over-coffee-kettle-photo-1.webp',
    );
    expect(buildWishlistPhotoDownloadFilename('Чайник для пуровера (белый) / 1л', 2)).toBe(
      'Чайник-для-пуровера-белый-1л-photo-3.webp',
    );
    expect(buildWishlistPhotoDownloadFilename('../secret<>:"|?*\0file', 1)).toBe(
      'secret-file-photo-2.webp',
    );
    expect(buildWishlistPhotoDownloadFilename('... /// ---', 0)).toBe('wishlist-item-photo-1.webp');
  });
});

describe('WishlistPhotoGalleryModal portal, focus & body overflow', () => {
  it('portals into document.body, locks/restores exact body overflow, traps focus, and restores trigger focus on Escape', async () => {
    const u = userEvent.setup();
    const cache = new WishlistPhotoCache();
    const fetchPhotoBlob = vi.fn(async () => new Blob(['webp'], { type: 'image/webp' }));
    document.body.style.overflow = 'scroll';

    function Harness(): ReactElement {
      const [open, setOpen] = useState(false);
      return (
        <div data-testid="clipped-wrapper" className="overflow-clip">
          <button type="button" onClick={() => setOpen(true)}>
            Open trigger
          </button>
          <WishlistPhotoGalleryModal
            open={open}
            groupId="g1"
            ownerUid="u1"
            itemTitle="Ceramic Mug"
            photos={PHOTOS}
            initialIndex={0}
            fetchPhotoBlob={fetchPhotoBlob}
            photoCache={cache}
            onClose={() => setOpen(false)}
            t={tr}
          />
        </div>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Open trigger' });
    trigger.focus();
    await u.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Photo gallery for Ceramic Mug' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.parentElement).toBe(document.body);
    expect(screen.getByTestId('clipped-wrapper').contains(dialog)).toBe(false);
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.activeElement).toBe(
      within(dialog).getByRole('button', { name: en.wishlists.galleryCloseButton }),
    );

    await waitFor(() => expect(screen.getByTestId('gallery-active-image')).toBeInTheDocument());

    await u.keyboard('{Shift>}{Tab}{/Shift}');
    expect(dialog.contains(document.activeElement)).toBe(true);
    await u.keyboard('{Tab}');
    expect(dialog.contains(document.activeElement)).toBe(true);

    await u.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.style.overflow).toBe('scroll');
    expect(document.activeElement).toBe(trigger);
    cache.clear();
  });
});

describe('WishlistPhotoGalleryModal navigation & touch swipe', () => {
  it('navigates via buttons, keyboard arrows, thumbnail strip, and single-finger swipe while ignoring multi-touch pinch-zoom', async () => {
    const u = userEvent.setup();
    const cache = new WishlistPhotoCache();
    const fetchPhotoBlob = vi.fn(async () => new Blob(['webp'], { type: 'image/webp' }));

    render(
      <WishlistPhotoGalleryModal
        open={true}
        groupId="g1"
        ownerUid="u1"
        itemTitle="Board Game"
        photos={PHOTOS}
        initialIndex={0}
        fetchPhotoBlob={fetchPhotoBlob}
        photoCache={cache}
        onClose={vi.fn()}
        t={tr}
      />,
    );

    const prevBtn = screen.getByRole('button', { name: en.wishlists.galleryPrevButton });
    const nextBtn = screen.getByRole('button', { name: en.wishlists.galleryNextButton });
    const counter = screen.getByTestId('gallery-counter');

    expect(counter).toHaveTextContent('1 / 3');
    expect(prevBtn).toBeDisabled();
    expect(nextBtn).toBeEnabled();

    await u.click(nextBtn);
    expect(counter).toHaveTextContent('2 / 3');
    expect(prevBtn).toBeEnabled();
    expect(nextBtn).toBeEnabled();

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(counter).toHaveTextContent('3 / 3');
    expect(nextBtn).toBeDisabled();

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(counter).toHaveTextContent('2 / 3');

    const thumb1 = screen.getByRole('button', { name: 'View photo 1' });
    const thumb2 = screen.getByRole('button', { name: 'View photo 2' });
    expect(thumb2).toHaveAttribute('aria-current', 'true');
    await u.click(thumb1);
    expect(counter).toHaveTextContent('1 / 3');
    expect(thumb1).toHaveAttribute('aria-current', 'true');

    const stage = screen.getByTestId('gallery-stage');
    // Multi-touch pinch-zoom must NOT advance slide
    fireEvent.touchStart(stage, {
      touches: [
        { clientX: 250, clientY: 100 },
        { clientX: 120, clientY: 100 },
      ],
    });
    fireEvent.touchEnd(stage, {
      touches: [],
      changedTouches: [{ clientX: 100, clientY: 100 }],
    });
    expect(counter).toHaveTextContent('1 / 3');

    // Single-finger swipe left advances to photo 2
    fireEvent.touchStart(stage, { touches: [{ clientX: 220, clientY: 120 }] });
    fireEvent.touchEnd(stage, { touches: [], changedTouches: [{ clientX: 140, clientY: 125 }] });
    expect(counter).toHaveTextContent('2 / 3');

    // Single-finger swipe right returns to photo 1
    fireEvent.touchStart(stage, { touches: [{ clientX: 100, clientY: 120 }] });
    fireEvent.touchEnd(stage, { touches: [], changedTouches: [{ clientX: 190, clientY: 118 }] });
    expect(counter).toHaveTextContent('1 / 3');
    cache.clear();
  });
});

describe('WishlistPhotoGalleryModal Save/Download & retry', () => {
  it('downloads authenticated WebP blob with Unicode filename, disables Save while loading, and retries on load error', async () => {
    const u = userEvent.setup();
    const cache = new WishlistPhotoCache();
    const deferred = mkDeferred<Blob>();
    let attempt = 0;
    const fetchPhotoBlob = vi.fn(() => {
      attempt += 1;
      if (attempt === 1) return deferred.promise;
      return Promise.resolve(new Blob(['ok-webp'], { type: 'image/webp' }));
    });

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const downloaded: Array<{ readonly href: string; readonly download: string }> = [];
    const origAppend = document.body.append.bind(document.body);
    vi.spyOn(document.body, 'append').mockImplementation((...nodes) => {
      for (const node of nodes) {
        if (node instanceof HTMLAnchorElement) {
          downloaded.push({ href: node.getAttribute('href') ?? '', download: node.download });
        }
      }
      return origAppend(...nodes);
    });

    render(
      <WishlistPhotoGalleryModal
        open={true}
        groupId="g1"
        ownerUid="u1"
        itemTitle="Керамическая кружка ☕"
        photos={[PHOTOS[0]!]}
        initialIndex={0}
        fetchPhotoBlob={fetchPhotoBlob}
        photoCache={cache}
        onClose={vi.fn()}
        t={tr}
      />,
    );

    const saveBtn = screen.getByRole('button', { name: en.wishlists.gallerySaveButton });
    expect(saveBtn).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(en.wishlists.galleryLoading);

    deferred.reject(new Error('network error'));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.wishlists.photoLoadError);
    await u.click(screen.getByRole('button', { name: en.common.retry }));

    await waitFor(() => expect(saveBtn).toBeEnabled());
    await u.click(saveBtn);

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(downloaded).toEqual([
      { href: 'blob:gallery-1', download: 'Керамическая-кружка-photo-1.webp' },
    ]);
    cache.clear();
  });
});
