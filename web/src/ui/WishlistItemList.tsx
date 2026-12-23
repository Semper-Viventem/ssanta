import {
  isValidHttpOrHttpsUrl,
  type Locale,
  type WishlistItem,
  type WishlistItemPhoto,
} from '@ssanta/shared';
import type { ReactElement } from 'react';
import { formatWishlistPrice } from '../state/formatters';
import type { WishlistPhotoBlobFetcher, WishlistPhotoCache } from '../state/wishlist-photo-cache';
import type { TranslateFn } from './types';
import { WishlistPhotoThumbnails } from './WishlistPhotoThumbnails';

export type WishlistDisplayItem = Pick<
  WishlistItem,
  'id' | 'title' | 'url' | 'notes' | 'approxPrice' | 'currency'
> & {
  readonly photos?: readonly WishlistItemPhoto[];
};

export interface WishlistItemListProps {
  readonly items: readonly WishlistDisplayItem[];
  readonly groupBudgetCurrency: string | null;
  readonly locale: Locale;
  readonly groupId?: string;
  readonly ownerUid?: string;
  readonly fetchPhotoBlob?: WishlistPhotoBlobFetcher;
  readonly photoCache?: WishlistPhotoCache;
  readonly onOpenPhotoGallery?: (item: WishlistDisplayItem, photoIndex: number) => void;
  readonly editable?: boolean;
  readonly disabled?: boolean;
  readonly onEdit?: (itemId: string) => void;
  readonly onRemove?: (itemId: string) => void;
  readonly t: TranslateFn;
}

const ITEM_CARD =
  'flex flex-col gap-3 rounded-xl border border-stone-200 bg-white/95 p-3.5 shadow-2xs medium:flex-row medium:items-start medium:justify-between';
const PRICE_PILL =
  'inline-flex shrink-0 items-center rounded-full border border-amber-300/70 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-950';
const LINK_CLS =
  'inline-flex min-h-12 items-center text-sm font-semibold text-emerald-800 underline decoration-emerald-700/50 underline-offset-2 hover:text-emerald-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800';
const REMOVE_BTN =
  'min-h-12 shrink-0 cursor-pointer rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700';

export function WishlistItemList({
  items,
  groupBudgetCurrency,
  locale,
  groupId,
  ownerUid,
  fetchPhotoBlob,
  photoCache,
  onOpenPhotoGallery,
  editable = false,
  disabled = false,
  onEdit,
  onRemove,
  t,
}: WishlistItemListProps): ReactElement {
  return (
    <ul className="space-y-2.5">
      {items.map((item) => {
        const formattedPrice = formatWishlistPrice(
          item.approxPrice,
          item.currency,
          groupBudgetCurrency,
          locale,
        );
        const safeUrl = item.url !== null && isValidHttpOrHttpsUrl(item.url) ? item.url : null;
        return (
          <li key={item.id} data-wishlist-item-id={item.id} className={ITEM_CARD}>
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <p className="break-words text-sm font-semibold text-stone-900">{item.title}</p>
                {formattedPrice && <span className={PRICE_PILL}>{formattedPrice}</span>}
              </div>
              {item.notes && (
                <p className="whitespace-pre-wrap break-words text-sm text-stone-700">
                  {item.notes}
                </p>
              )}
              {safeUrl && (
                <a href={safeUrl} target="_blank" rel="noopener noreferrer" className={LINK_CLS}>
                  {t('wishlists.openLinkLabel')}
                </a>
              )}
              {item.photos &&
                item.photos.length > 0 &&
                groupId &&
                ownerUid &&
                fetchPhotoBlob &&
                onOpenPhotoGallery && (
                  <WishlistPhotoThumbnails
                    groupId={groupId}
                    ownerUid={ownerUid}
                    itemTitle={item.title}
                    photos={item.photos}
                    fetchPhotoBlob={fetchPhotoBlob}
                    {...(photoCache ? { photoCache } : {})}
                    onSelectPhoto={(photoIndex) => onOpenPhotoGallery(item, photoIndex)}
                    t={t}
                  />
                )}
            </div>
            {editable && (
              <div className="flex flex-wrap gap-2 shrink-0">
                {onEdit && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onEdit(item.id)}
                    className="ui-b2"
                  >
                    {t('wishlists.editItemButton')}
                  </button>
                )}
                {onRemove && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onRemove(item.id)}
                    className={REMOVE_BTN}
                  >
                    {t('wishlists.removeItemButton')}
                  </button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
