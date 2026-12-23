import type { WishlistItemPhoto } from '@ssanta/shared';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
  type RefObject,
  type TouchEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  useWishlistPhotoUrl,
  type UseWishlistPhotoUrlResult,
} from '../state/use-wishlist-photo-url';
import type { WishlistPhotoBlobFetcher, WishlistPhotoCache } from '../state/wishlist-photo-cache';
import type { TranslateFn } from './types';

export interface WishlistPhotoGalleryModalProps {
  readonly open: boolean;
  readonly groupId: string;
  readonly ownerUid: string;
  readonly itemTitle: string;
  readonly photos: readonly WishlistItemPhoto[];
  readonly initialIndex: number;
  readonly fetchPhotoBlob: WishlistPhotoBlobFetcher;
  readonly photoCache?: WishlistPhotoCache;
  readonly onClose: () => void;
  readonly t: TranslateFn;
}

const KEY_ESCAPE = 'Escape';
const KEY_TAB = 'Tab';
const KEY_ARROW_LEFT = 'ArrowLeft';
const KEY_ARROW_RIGHT = 'ArrowRight';
const SWIPE_THRESHOLD_PX = 48;
const MAX_DOWNLOAD_TITLE_CHARS = 60;
const FALLBACK_DOWNLOAD_TITLE = 'wishlist-item';
const PHOTO_DOWNLOAD_EXT = 'webp';
const UNSAFE_FILENAME_CHARS = /[^\p{L}\p{N}]+/gu;
const EDGE_HYPHENS = /^-+|-+$/g;
const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const BACKDROP_CLS =
  'fixed inset-0 z-50 flex flex-col bg-slate-950/95 text-white focus:outline-none';
const TOP_BAR_CLS =
  'flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3';
const ACTION_BTN_CLS =
  'min-h-12 shrink-0 cursor-pointer rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';
const NAV_BTN_CLS =
  'flex min-h-12 min-w-12 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/25 bg-slate-900/80 px-3 text-lg font-bold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';
const STRIP_BTN_BASE =
  'h-14 w-14 shrink-0 cursor-pointer overflow-hidden rounded-lg border-2 bg-slate-900 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

export function buildWishlistPhotoDownloadFilename(itemTitle: string, index: number): string {
  const normalized = itemTitle
    .normalize('NFC')
    .replace(UNSAFE_FILENAME_CHARS, '-')
    .replace(EDGE_HYPHENS, '');
  const truncated = Array.from(normalized)
    .slice(0, MAX_DOWNLOAD_TITLE_CHARS)
    .join('')
    .replace(EDGE_HYPHENS, '');
  const slug = truncated.length > 0 ? truncated : FALLBACK_DOWNLOAD_TITLE;
  return `${slug}-photo-${index + 1}.${PHOTO_DOWNLOAD_EXT}`;
}

function triggerPhotoDownload(objectUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
}

function clampPhotoIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(Math.max(0, index), count - 1);
}

function trapFocusWithin(event: KeyboardEvent, container: HTMLElement | null): void {
  if (!container) return;
  const focusable = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  if (focusable.length === 0) {
    event.preventDefault();
    container.focus();
    return;
  }
  const first = focusable[0]!;
  const last = focusable[focusable.length - 1]!;
  const active = document.activeElement;
  const inside = active instanceof HTMLElement && container.contains(active);
  if (event.shiftKey) {
    if (active === first || !inside) {
      event.preventDefault();
      last.focus();
    }
  } else if (active === last || !inside) {
    event.preventDefault();
    first.focus();
  }
}

function useGalleryEffects(p: {
  readonly isVisible: boolean;
  readonly photoCount: number;
  readonly activeIndex: number;
  readonly dialogRef: RefObject<HTMLDivElement | null>;
  readonly closeBtnRef: RefObject<HTMLButtonElement | null>;
  readonly onClose: () => void;
  readonly onChangeIndex: (next: number) => void;
}): void {
  const { isVisible, photoCount, activeIndex, dialogRef, closeBtnRef, onClose, onChangeIndex } = p;
  useEffect(() => {
    if (!isVisible) return;
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (closeBtnRef.current && !closeBtnRef.current.disabled) closeBtnRef.current.focus();
    else dialogRef.current?.focus();
    return () => {
      document.body.style.overflow = prevOverflow;
      if (prevFocus?.isConnected) prevFocus.focus();
    };
  }, [closeBtnRef, dialogRef, isVisible]);

  useEffect(() => {
    if (!isVisible) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === KEY_ESCAPE) {
        event.preventDefault();
        onClose();
      } else if (event.key === KEY_TAB) {
        trapFocusWithin(event, dialogRef.current);
      } else if (event.key === KEY_ARROW_LEFT && photoCount > 1 && activeIndex > 0) {
        event.preventDefault();
        onChangeIndex(activeIndex - 1);
      } else if (event.key === KEY_ARROW_RIGHT && photoCount > 1 && activeIndex < photoCount - 1) {
        event.preventDefault();
        onChangeIndex(activeIndex + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, dialogRef, isVisible, onChangeIndex, onClose, photoCount]);
}

interface TouchOrigin {
  readonly x: number;
  readonly y: number;
  multiTouch: boolean;
}

function useGalleryTouchSwipe(
  photoCount: number,
  activeIndex: number,
  onChangeIndex: (next: number) => void,
) {
  const originRef = useRef<TouchOrigin | null>(null);
  return {
    onTouchStart: (event: TouchEvent<HTMLDivElement>): void => {
      if (event.touches.length !== 1) {
        originRef.current = { x: 0, y: 0, multiTouch: true };
        return;
      }
      const t = event.touches[0];
      if (t) originRef.current = { x: t.clientX, y: t.clientY, multiTouch: false };
    },
    onTouchMove: (event: TouchEvent<HTMLDivElement>): void => {
      if (event.touches.length > 1 && originRef.current) originRef.current.multiTouch = true;
    },
    onTouchEnd: (event: TouchEvent<HTMLDivElement>): void => {
      const start = originRef.current;
      originRef.current = null;
      if (
        !start ||
        start.multiTouch ||
        photoCount <= 1 ||
        event.touches.length > 0 ||
        event.changedTouches.length !== 1
      ) {
        return;
      }
      const t = event.changedTouches[0];
      if (!t) return;
      const [dx, dy] = [t.clientX - start.x, t.clientY - start.y];
      if (Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) <= Math.abs(dy)) return;
      if (dx < 0 && activeIndex < photoCount - 1) onChangeIndex(activeIndex + 1);
      else if (dx > 0 && activeIndex > 0) onChangeIndex(activeIndex - 1);
    },
    onTouchCancel: (): void => {
      originRef.current = null;
    },
  };
}

function GalleryTopBar(p: {
  readonly titleId: string;
  readonly itemTitle: string;
  readonly current: number;
  readonly total: number;
  readonly canSave: boolean;
  readonly closeBtnRef: RefObject<HTMLButtonElement | null>;
  readonly onSave: () => void;
  readonly onClose: () => void;
  readonly t: TranslateFn;
}): ReactElement {
  return (
    <div className={TOP_BAR_CLS}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <h2 id={p.titleId} className="sr-only">
          {p.t('wishlists.galleryDialogAriaLabel', { title: p.itemTitle })}
        </h2>
        <p className="min-w-0 truncate text-sm font-semibold text-white medium:text-base">
          {p.itemTitle}
        </p>
        <span
          data-testid="gallery-counter"
          className="shrink-0 rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-xs font-semibold text-white"
        >
          {p.t('wishlists.galleryCounter', { current: p.current, total: p.total })}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" disabled={!p.canSave} onClick={p.onSave} className={ACTION_BTN_CLS}>
          {p.t('wishlists.gallerySaveButton')}
        </button>
        <button ref={p.closeBtnRef} type="button" onClick={p.onClose} className={ACTION_BTN_CLS}>
          {p.t('wishlists.galleryCloseButton')}
        </button>
      </div>
    </div>
  );
}

function GalleryThumbItem(p: {
  readonly groupId: string;
  readonly ownerUid: string;
  readonly itemTitle: string;
  readonly photo: WishlistItemPhoto;
  readonly index: number;
  readonly isActive: boolean;
  readonly fetchPhotoBlob: WishlistPhotoBlobFetcher;
  readonly photoCache?: WishlistPhotoCache | undefined;
  readonly onSelect: (index: number) => void;
  readonly t: TranslateFn;
}): ReactElement {
  const { status, objectUrl } = useWishlistPhotoUrl({
    groupId: p.groupId,
    ownerUid: p.ownerUid,
    photoId: p.photo.id,
    fetchPhotoBlob: p.fetchPhotoBlob,
    ...(p.photoCache ? { cache: p.photoCache } : {}),
  });
  const displayIndex = p.index + 1;
  const activeBorder = p.isActive
    ? 'border-emerald-400 opacity-100'
    : 'border-white/20 opacity-65 hover:opacity-100';
  return (
    <button
      type="button"
      aria-label={p.t('wishlists.galleryThumbnailAriaLabel', { index: displayIndex })}
      aria-current={p.isActive ? 'true' : undefined}
      onClick={() => p.onSelect(p.index)}
      className={`${STRIP_BTN_BASE} ${activeBorder}`}
    >
      {status === 'ready' && objectUrl ? (
        <img
          src={objectUrl}
          alt={p.t('wishlists.photoThumbAlt', { index: displayIndex, title: p.itemTitle })}
          className="h-full w-full object-cover"
        />
      ) : status === 'error' ? (
        <span
          aria-hidden="true"
          className="flex h-full w-full items-center justify-center bg-rose-950/60 text-xs text-rose-200"
        >
          !
        </span>
      ) : (
        <span className="block h-full w-full animate-pulse bg-slate-800" aria-hidden="true" />
      )}
    </button>
  );
}

function GalleryStage(p: {
  readonly itemTitle: string;
  readonly activeIndex: number;
  readonly photoCount: number;
  readonly photoState: UseWishlistPhotoUrlResult;
  readonly swipeHandlers: ReturnType<typeof useGalleryTouchSwipe>;
  readonly onChangeIndex: (next: number) => void;
  readonly onClose: () => void;
  readonly t: TranslateFn;
}): ReactElement {
  const {
    itemTitle,
    activeIndex,
    photoCount,
    photoState,
    swipeHandlers,
    onChangeIndex,
    onClose,
    t,
  } = p;
  const handleBackdropClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (event.target === event.currentTarget) onClose();
  };
  return (
    <div
      data-testid="gallery-stage"
      onClick={handleBackdropClick}
      {...swipeHandlers}
      className="relative flex min-h-0 flex-1 items-center justify-center gap-3 px-3 py-4"
    >
      {photoCount > 1 && (
        <button
          type="button"
          disabled={activeIndex === 0}
          aria-label={t('wishlists.galleryPrevButton')}
          onClick={() => onChangeIndex(activeIndex - 1)}
          className={NAV_BTN_CLS}
        >
          <span aria-hidden="true">‹</span>
        </button>
      )}
      <div
        onClick={handleBackdropClick}
        className="flex min-h-0 min-w-0 flex-1 items-center justify-center"
      >
        {photoState.status === 'ready' && photoState.objectUrl ? (
          <img
            data-testid="gallery-active-image"
            src={photoState.objectUrl}
            alt={t('wishlists.photoThumbAlt', { index: activeIndex + 1, title: itemTitle })}
            className="max-h-[75vh] max-w-[92vw] rounded-lg object-contain select-none"
          />
        ) : photoState.status === 'error' ? (
          <div className="flex flex-col items-center gap-3 text-center">
            <p role="alert" className="text-sm font-medium text-rose-200">
              {t('wishlists.photoLoadError')}
            </p>
            <button type="button" onClick={photoState.retry} className={ACTION_BTN_CLS}>
              {t('common.retry')}
            </button>
          </div>
        ) : (
          <p role="status" aria-live="polite" className="text-sm font-medium text-stone-200">
            {t('wishlists.galleryLoading')}
          </p>
        )}
      </div>
      {photoCount > 1 && (
        <button
          type="button"
          disabled={activeIndex >= photoCount - 1}
          aria-label={t('wishlists.galleryNextButton')}
          onClick={() => onChangeIndex(activeIndex + 1)}
          className={NAV_BTN_CLS}
        >
          <span aria-hidden="true">›</span>
        </button>
      )}
    </div>
  );
}

function GalleryThumbnailStrip(
  p: Pick<
    WishlistPhotoGalleryModalProps,
    'groupId' | 'ownerUid' | 'itemTitle' | 'photos' | 'fetchPhotoBlob' | 'photoCache' | 't'
  > & { readonly activeIndex: number; readonly onSelect: (index: number) => void },
): ReactElement | null {
  if (p.photos.length <= 1) return null;
  return (
    <div
      data-testid="gallery-thumbnail-strip"
      className="flex items-center justify-center gap-2 overflow-x-auto border-t border-white/10 px-4 py-3"
    >
      {p.photos.map((photo, index) => (
        <GalleryThumbItem
          key={photo.id}
          {...p}
          photo={photo}
          index={index}
          isActive={index === p.activeIndex}
        />
      ))}
    </div>
  );
}

export function WishlistPhotoGalleryModal(p: WishlistPhotoGalleryModalProps): ReactElement | null {
  const { open, groupId, ownerUid, itemTitle, photos, initialIndex, fetchPhotoBlob, onClose, t } =
    p;
  const isVisible = open && photos.length > 0;
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(() =>
    clampPhotoIndex(initialIndex, photos.length),
  );

  useEffect(() => {
    if (open) setActiveIndex(clampPhotoIndex(initialIndex, photos.length));
  }, [initialIndex, open, photos.length]);

  const safeIndex = clampPhotoIndex(activeIndex, photos.length);
  const activePhoto = isVisible ? (photos[safeIndex] ?? null) : null;
  const photoState = useWishlistPhotoUrl({
    groupId: activePhoto ? groupId : null,
    ownerUid: activePhoto ? ownerUid : null,
    photoId: activePhoto?.id ?? null,
    fetchPhotoBlob,
    ...(p.photoCache ? { cache: p.photoCache } : {}),
  });

  useGalleryEffects({
    isVisible,
    photoCount: photos.length,
    activeIndex: safeIndex,
    dialogRef,
    closeBtnRef,
    onClose,
    onChangeIndex: setActiveIndex,
  });
  const swipeHandlers = useGalleryTouchSwipe(photos.length, safeIndex, setActiveIndex);

  if (!isVisible || !activePhoto) return null;

  const canSave = photoState.status === 'ready' && photoState.objectUrl !== null;
  const handleSave = (): void => {
    if (!photoState.objectUrl) return;
    triggerPhotoDownload(
      photoState.objectUrl,
      buildWishlistPhotoDownloadFilename(itemTitle, safeIndex),
    );
  };

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="wishlist-photo-gallery-modal"
      className={BACKDROP_CLS}
    >
      <GalleryTopBar
        titleId={titleId}
        itemTitle={itemTitle}
        current={safeIndex + 1}
        total={photos.length}
        canSave={canSave}
        closeBtnRef={closeBtnRef}
        onSave={handleSave}
        onClose={onClose}
        t={t}
      />
      <GalleryStage
        itemTitle={itemTitle}
        activeIndex={safeIndex}
        photoCount={photos.length}
        photoState={photoState}
        swipeHandlers={swipeHandlers}
        onChangeIndex={setActiveIndex}
        onClose={onClose}
        t={t}
      />
      <GalleryThumbnailStrip {...p} activeIndex={safeIndex} onSelect={setActiveIndex} />
    </div>,
    document.body,
  );
}
