import type { WishlistItemPhoto } from '@ssanta/shared';
import type { ReactElement } from 'react';
import { useWishlistPhotoUrl } from '../state/use-wishlist-photo-url';
import type { WishlistPhotoBlobFetcher, WishlistPhotoCache } from '../state/wishlist-photo-cache';
import type { TranslateFn } from './types';

export interface WishlistPhotoThumbnailsProps {
  readonly groupId: string;
  readonly ownerUid: string;
  readonly itemTitle: string;
  readonly photos: readonly WishlistItemPhoto[];
  readonly fetchPhotoBlob: WishlistPhotoBlobFetcher;
  readonly photoCache?: WishlistPhotoCache;
  readonly onSelectPhoto: (photoIndex: number) => void;
  readonly t: TranslateFn;
}

const STRIP_CLS = 'flex flex-wrap gap-2 pt-1';
const THUMB_BTN_CLS =
  'group relative h-16 w-16 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-stone-200 bg-stone-100 transition hover:border-emerald-500 hover:shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800 medium:h-20 medium:w-20';
const THUMB_IMG_CLS =
  'h-full w-full object-cover transition-transform duration-150 group-hover:scale-105';
const THUMB_ERR_CLS =
  'flex h-full w-full items-center justify-center p-1 text-center text-[10px] font-medium leading-tight text-rose-700';

function WishlistPhotoThumbnailButton(p: {
  readonly groupId: string;
  readonly ownerUid: string;
  readonly itemTitle: string;
  readonly photo: WishlistItemPhoto;
  readonly index: number;
  readonly total: number;
  readonly fetchPhotoBlob: WishlistPhotoBlobFetcher;
  readonly photoCache?: WishlistPhotoCache | undefined;
  readonly onSelect: (photoIndex: number) => void;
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
  return (
    <button
      type="button"
      data-testid={`wishlist-photo-thumb-${p.photo.id}`}
      aria-label={p.t('wishlists.photoOpenGalleryAriaLabel', {
        index: displayIndex,
        total: p.total,
        title: p.itemTitle,
      })}
      aria-busy={status === 'loading' ? true : undefined}
      onClick={() => p.onSelect(p.index)}
      className={THUMB_BTN_CLS}
    >
      {status === 'ready' && objectUrl ? (
        <img
          src={objectUrl}
          alt={p.t('wishlists.photoThumbAlt', { index: displayIndex, title: p.itemTitle })}
          className={THUMB_IMG_CLS}
        />
      ) : status === 'error' ? (
        <span className={THUMB_ERR_CLS}>{p.t('wishlists.photoLoadError')}</span>
      ) : (
        <span className="block h-full w-full animate-pulse bg-stone-200" aria-hidden="true" />
      )}
    </button>
  );
}

export function WishlistPhotoThumbnails(p: WishlistPhotoThumbnailsProps): ReactElement | null {
  if (p.photos.length === 0) return null;
  return (
    <div className={STRIP_CLS} data-testid="wishlist-photo-thumbnails">
      {p.photos.map((photo, index) => (
        <WishlistPhotoThumbnailButton
          key={photo.id}
          groupId={p.groupId}
          ownerUid={p.ownerUid}
          itemTitle={p.itemTitle}
          photo={photo}
          index={index}
          total={p.photos.length}
          fetchPhotoBlob={p.fetchPhotoBlob}
          photoCache={p.photoCache}
          onSelect={p.onSelectPhoto}
          t={p.t}
        />
      ))}
    </div>
  );
}
