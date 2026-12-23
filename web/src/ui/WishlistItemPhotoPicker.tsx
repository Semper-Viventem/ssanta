import {
  MAX_WISHLIST_ITEM_PHOTOS,
  MAX_WISHLIST_PHOTO_UPLOAD_BYTES,
  WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES,
  type I18nMessageKey,
  type WishlistItemPhoto,
} from '@ssanta/shared';
import { useEffect, useRef, useState, type ChangeEvent, type ReactElement } from 'react';
import type { WishlistPhotoUploadProgress } from '../state/use-group-wishlists';
import { useWishlistPhotoUrl, type WishlistPhotoLoadStatus } from '../state/use-wishlist-photo-url';
import type { WishlistPhotoBlobFetcher, WishlistPhotoCache } from '../state/wishlist-photo-cache';
import type { TranslateFn } from './types';

const ACCEPT_ATTR = WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES.join(',');
const ALLOWED_MIME_TYPES: ReadonlySet<string> = new Set(WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES);
const TILE_CLS =
  'relative h-16 w-16 overflow-hidden rounded-lg border border-stone-200 bg-stone-100 medium:h-20 medium:w-20';
const REMOVE_BTN_CLS =
  'absolute top-1 right-1 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-stone-900/80 text-xs font-bold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white';

export type PendingPhotoValidationResult =
  | { readonly ok: true; readonly files: readonly File[] }
  | { readonly ok: false; readonly errorKey: I18nMessageKey };

export function validatePendingPhotoFiles(
  selectedFiles: readonly File[],
  currentTotal: number,
): PendingPhotoValidationResult {
  if (selectedFiles.length === 0) return { ok: true, files: [] };
  if (currentTotal + selectedFiles.length > MAX_WISHLIST_ITEM_PHOTOS) {
    return { ok: false, errorKey: 'errors.wishlistPhotoLimitReached' };
  }
  for (const file of selectedFiles) {
    const mime = file.type.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!ALLOWED_MIME_TYPES.has(mime)) {
      return { ok: false, errorKey: 'errors.wishlistPhotoUnsupportedType' };
    }
    if (file.size === 0) return { ok: false, errorKey: 'errors.wishlistPhotoInvalidImage' };
    if (file.size > MAX_WISHLIST_PHOTO_UPLOAD_BYTES) {
      return { ok: false, errorKey: 'errors.wishlistPhotoTooLarge' };
    }
  }
  return { ok: true, files: selectedFiles };
}

function usePendingFilePreviews(files: readonly File[]): ReadonlyMap<File, string> {
  const mapRef = useRef<Map<File, string>>(new Map());
  const [snapshot, setSnapshot] = useState<ReadonlyMap<File, string>>(() => new Map());

  useEffect(() => {
    const cur = mapRef.current;
    const wanted = new Set(files);
    let changed = false;
    for (const [file, url] of cur.entries()) {
      if (!wanted.has(file)) {
        URL.revokeObjectURL(url);
        cur.delete(file);
        changed = true;
      }
    }
    for (const file of files) {
      if (!cur.has(file)) {
        cur.set(file, URL.createObjectURL(file));
        changed = true;
      }
    }
    if (changed) setSnapshot(new Map(cur));
  }, [files]);

  useEffect(
    () => () => {
      for (const url of mapRef.current.values()) URL.revokeObjectURL(url);
      mapRef.current.clear();
    },
    [],
  );
  return snapshot;
}

function PhotoPreviewTile(p: {
  readonly status: WishlistPhotoLoadStatus;
  readonly src: string | null | undefined;
  readonly index: number;
  readonly itemTitle: string;
  readonly testId: string;
  readonly disabled: boolean;
  readonly onRemove: () => void;
  readonly t: TranslateFn;
}): ReactElement {
  return (
    <div className={TILE_CLS} data-testid={p.testId}>
      {p.status === 'ready' && p.src ? (
        <img
          src={p.src}
          alt={p.t('wishlists.photoThumbAlt', { index: p.index, title: p.itemTitle })}
          className="h-full w-full object-cover"
        />
      ) : p.status === 'error' ? (
        <span className="flex h-full w-full items-center justify-center p-1 text-center text-[10px] text-rose-700">
          {p.t('wishlists.photoLoadError')}
        </span>
      ) : (
        <span className="block h-full w-full animate-pulse bg-stone-200" aria-hidden="true" />
      )}
      <button
        type="button"
        disabled={p.disabled}
        aria-label={p.t('wishlists.photoRemoveAriaLabel', { index: p.index })}
        onClick={p.onRemove}
        className={REMOVE_BTN_CLS}
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}

function ExistingPhotoTile(p: {
  readonly groupId: string;
  readonly ownerUid: string;
  readonly photo: WishlistItemPhoto;
  readonly index: number;
  readonly itemTitle: string;
  readonly disabled: boolean;
  readonly fetchPhotoBlob: WishlistPhotoBlobFetcher;
  readonly photoCache?: WishlistPhotoCache | undefined;
  readonly onRemove: (photoId: string) => void;
  readonly t: TranslateFn;
}): ReactElement {
  const { status, objectUrl } = useWishlistPhotoUrl({
    groupId: p.groupId,
    ownerUid: p.ownerUid,
    photoId: p.photo.id,
    fetchPhotoBlob: p.fetchPhotoBlob,
    ...(p.photoCache ? { cache: p.photoCache } : {}),
  });
  return (
    <PhotoPreviewTile
      status={status}
      src={objectUrl}
      index={p.index}
      itemTitle={p.itemTitle}
      testId={`existing-photo-${p.photo.id}`}
      disabled={p.disabled}
      onRemove={() => p.onRemove(p.photo.id)}
      t={p.t}
    />
  );
}

export interface WishlistItemPhotoPickerProps {
  readonly groupId: string;
  readonly ownerUid: string;
  readonly itemTitle: string;
  readonly existingPhotos: readonly WishlistItemPhoto[];
  readonly pendingFiles: readonly File[];
  readonly disabled: boolean;
  readonly uploadProgress?: WishlistPhotoUploadProgress | null;
  readonly uploadErrorKey?: I18nMessageKey | null;
  readonly fetchPhotoBlob: WishlistPhotoBlobFetcher;
  readonly photoCache?: WishlistPhotoCache;
  readonly onAddFiles: (files: readonly File[]) => void;
  readonly onRemoveExisting: (photoId: string) => void;
  readonly onRemovePending: (index: number) => void;
  readonly t: TranslateFn;
}

function PhotoPreviewGrid(p: {
  readonly groupId: string;
  readonly ownerUid: string;
  readonly itemTitle: string;
  readonly existingPhotos: readonly WishlistItemPhoto[];
  readonly pendingFiles: readonly File[];
  readonly previewUrls: ReadonlyMap<File, string>;
  readonly disabled: boolean;
  readonly fetchPhotoBlob: WishlistPhotoBlobFetcher;
  readonly photoCache?: WishlistPhotoCache | undefined;
  readonly onRemoveExisting: (photoId: string) => void;
  readonly onRemovePending: (index: number) => void;
  readonly t: TranslateFn;
}): ReactElement {
  return (
    <div className="flex flex-wrap gap-2.5" data-testid="wishlist-photo-preview-grid">
      {p.existingPhotos.map((photo, idx) => (
        <ExistingPhotoTile
          key={photo.id}
          groupId={p.groupId}
          ownerUid={p.ownerUid}
          photo={photo}
          index={idx + 1}
          itemTitle={p.itemTitle}
          disabled={p.disabled}
          fetchPhotoBlob={p.fetchPhotoBlob}
          photoCache={p.photoCache}
          onRemove={p.onRemoveExisting}
          t={p.t}
        />
      ))}
      {p.pendingFiles.map((file, idx) => {
        const url = p.previewUrls.get(file);
        return (
          <PhotoPreviewTile
            key={`${file.name}-${file.size}-${idx}`}
            status={url ? 'ready' : 'loading'}
            src={url}
            index={p.existingPhotos.length + idx + 1}
            itemTitle={p.itemTitle}
            testId={`pending-photo-${p.existingPhotos.length + idx + 1}`}
            disabled={p.disabled}
            onRemove={() => p.onRemovePending(idx)}
            t={p.t}
          />
        );
      })}
    </div>
  );
}

export function WishlistItemPhotoPicker(p: WishlistItemPhotoPickerProps): ReactElement {
  const { existingPhotos, pendingFiles, disabled, t } = p;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [validationErrorKey, setValidationErrorKey] = useState<I18nMessageKey | null>(null);
  const previewUrls = usePendingFilePreviews(pendingFiles);
  const totalPhotos = existingPhotos.length + pendingFiles.length;
  const limitReached = totalPhotos >= MAX_WISHLIST_ITEM_PHOTOS;
  const resolvedTitle = p.itemTitle.trim() || t('wishlists.itemTitleLabel');
  const activeErrorKey = validationErrorKey ?? p.uploadErrorKey ?? null;

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = '';
    const result = validatePendingPhotoFiles(selected, totalPhotos);
    if (!result.ok) return setValidationErrorKey(result.errorKey);
    setValidationErrorKey(null);
    if (result.files.length > 0) p.onAddFiles(result.files);
  };

  return (
    <div className="space-y-2.5" data-testid="wishlist-photo-picker">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-stone-800">{t('wishlists.photosLabel')}</span>
        <span className="text-xs font-medium text-stone-600" data-testid="wishlist-photo-count">
          {t('wishlists.photosCount', { count: totalPhotos, max: MAX_WISHLIST_ITEM_PHOTOS })}
        </span>
      </div>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPT_ATTR}
        data-testid="wishlist-photo-input"
        aria-label={t('wishlists.photosAddButton')}
        aria-hidden="true"
        tabIndex={-1}
        disabled={disabled || limitReached}
        onChange={handleFileChange}
        className="sr-only"
      />
      <button
        type="button"
        disabled={disabled || limitReached}
        onClick={() => inputRef.current?.click()}
        className="ui-b2 min-h-12"
      >
        {t('wishlists.photosAddButton')}
      </button>
      <p className="text-xs text-stone-600">
        {limitReached
          ? t('wishlists.photosLimitReached', { max: MAX_WISHLIST_ITEM_PHOTOS })
          : t('wishlists.photosUploadHint')}
      </p>
      {p.uploadProgress && (
        <p role="status" aria-live="polite" className="text-xs font-medium text-emerald-900">
          {t('wishlists.photosUploadingProgress', {
            current: p.uploadProgress.current,
            total: p.uploadProgress.total,
          })}
        </p>
      )}
      {activeErrorKey && (
        <p role="alert" className="text-xs font-medium text-rose-700">
          {t(activeErrorKey)}
        </p>
      )}
      {totalPhotos > 0 && (
        <PhotoPreviewGrid
          groupId={p.groupId}
          ownerUid={p.ownerUid}
          itemTitle={resolvedTitle}
          existingPhotos={existingPhotos}
          pendingFiles={pendingFiles}
          previewUrls={previewUrls}
          disabled={disabled}
          fetchPhotoBlob={p.fetchPhotoBlob}
          photoCache={p.photoCache}
          onRemoveExisting={(id) => (setValidationErrorKey(null), p.onRemoveExisting(id))}
          onRemovePending={(idx) => (setValidationErrorKey(null), p.onRemovePending(idx))}
          t={t}
        />
      )}
    </div>
  );
}
