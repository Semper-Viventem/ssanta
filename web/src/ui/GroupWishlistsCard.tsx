import {
  resolveMemberNameParts,
  type GroupDetail,
  type Locale,
  type OtherWishlist,
} from '@ssanta/shared';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from 'react';
import { formatIsoTimestamp } from '../state/formatters';
import type { GroupWishlistsState } from '../state/use-group-wishlists';
import type { WishlistPhotoBlobFetcher, WishlistPhotoCache } from '../state/wishlist-photo-cache';
import type { TranslateFn } from './types';
import { WishlistItemList } from './WishlistItemList';
import { WishlistPhotoGalleryModal } from './WishlistPhotoGalleryModal';

interface GroupGalleryTarget {
  readonly securityKey: string;
  readonly ownerUid: string;
  readonly itemId: string;
  readonly initialIndex: number;
}

export interface GroupWishlistsCardProps {
  readonly group: GroupDetail;
  readonly wishlistsState: GroupWishlistsState;
  readonly locale: Locale;
  readonly t: TranslateFn;
}

const COLLAPSE_THRESHOLD_WISHLISTS = 1;
const COLLAPSE_THRESHOLD_ITEMS = 4;
const COLLAPSED_MAX_HEIGHT_REM = 32;
const DEFAULT_ROOT_FONT_SIZE_PX = 16;

const COLLAPSED_CONTAINER_CLS = 'relative max-h-[32rem] overflow-clip';
const EXPANDED_CONTAINER_CLS = 'relative';
const FADE_OVERLAY_CLS =
  'pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-white via-white/85 to-transparent';

const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const GIFTEE_BOX =
  'space-y-3 rounded-xl border-2 border-emerald-300 bg-gradient-to-br from-emerald-50/90 via-amber-50/40 to-white p-4 shadow-xs';
const OTHER_BOX = 'space-y-3 rounded-xl border border-stone-200 bg-stone-50/60 p-4';
const GIFTEE_BADGE =
  'inline-flex items-center rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-950';
const VIS_SANTA =
  'inline-flex items-center rounded-full border border-emerald-200 bg-emerald-100/80 px-2.5 py-0.5 text-xs font-semibold text-emerald-950';
const VIS_EVERYONE =
  'inline-flex items-center rounded-full border border-stone-300 bg-white px-2.5 py-0.5 text-xs font-medium text-stone-700';

export function orderWishlistsGifteeFirst(
  list: readonly OtherWishlist[],
): readonly OtherWishlist[] {
  const giftees: OtherWishlist[] = [];
  const others: OtherWishlist[] = [];
  for (const entry of list) {
    if (entry.isAssignedGiftee) giftees.push(entry);
    else others.push(entry);
  }
  return [...giftees, ...others];
}

function resolveCollapsedMaxHeightPx(): number {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return COLLAPSED_MAX_HEIGHT_REM * DEFAULT_ROOT_FONT_SIZE_PX;
  }
  const fontSize = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize);
  const rootPx = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : DEFAULT_ROOT_FONT_SIZE_PX;
  return COLLAPSED_MAX_HEIGHT_REM * rootPx;
}

interface DomOverflowResult {
  readonly measured: boolean;
  readonly overflows: boolean;
}

interface OverflowState extends DomOverflowResult {
  readonly groupId: string;
}

function measureElementOverflow(el: HTMLDivElement): DomOverflowResult {
  const innerEl = el.firstElementChild;
  const contentHeight = Math.max(el.scrollHeight, innerEl?.scrollHeight ?? 0);
  const hasRealLayout = contentHeight > 0 || el.clientHeight > 0;
  if (!hasRealLayout) return { measured: false, overflows: false };
  const maxHeightPx = resolveCollapsedMaxHeightPx();
  const overflows = el.scrollHeight > el.clientHeight || contentHeight > maxHeightPx;
  return { measured: true, overflows };
}

function useListDomOverflow(
  containerRef: RefObject<HTMLDivElement | null>,
  groupId: string,
  wishlists: readonly OtherWishlist[],
): DomOverflowResult {
  const [overflowState, setOverflowState] = useState<OverflowState | null>(null);
  const activeState: DomOverflowResult =
    overflowState !== null && overflowState.groupId === groupId
      ? { measured: overflowState.measured, overflows: overflowState.overflows }
      : { measured: false, overflows: false };

  useEffect(() => {
    if (wishlists.length === 0) return;
    const el = containerRef.current;
    if (!el) return;
    const measure = (): void => {
      const next = measureElementOverflow(el);
      setOverflowState((prev) =>
        prev !== null &&
        prev.groupId === groupId &&
        prev.measured === next.measured &&
        prev.overflows === next.overflows
          ? prev
          : { groupId, ...next },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [containerRef, groupId, wishlists]);

  return activeState;
}

function OtherWishlistEntry(p: {
  readonly groupId: string;
  readonly wishlist: OtherWishlist;
  readonly groupBudgetCurrency: string | null;
  readonly fetchPhotoBlob: WishlistPhotoBlobFetcher;
  readonly photoCache: WishlistPhotoCache;
  readonly onOpenPhotoGallery: (ownerUid: string, itemId: string, photoIndex: number) => void;
  readonly locale: Locale;
  readonly t: TranslateFn;
}): ReactElement {
  const {
    groupId,
    wishlist: w,
    groupBudgetCurrency,
    fetchPhotoBlob,
    photoCache,
    onOpenPhotoGallery,
    locale,
    t,
  } = p;
  const isGiftee = w.isAssignedGiftee;
  const ownerName = resolveMemberNameParts(w.owner.displayName, w.owner.adminLabel);
  const visKey =
    w.visibility === 'SANTA_ONLY' ? 'wishlists.badgeSantaOnly' : 'wishlists.badgeEveryone';
  const visCls = w.visibility === 'SANTA_ONLY' ? VIS_SANTA : VIS_EVERYONE;
  return (
    <article
      data-testid={isGiftee ? 'giftee-wishlist-card' : 'other-wishlist-card'}
      data-owner-uid={w.owner.uid}
      className={isGiftee ? GIFTEE_BOX : OTHER_BOX}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <h4 className="break-words text-base font-semibold text-stone-900">
            {ownerName.primary}
            {ownerName.secondary !== null && (
              <>
                {' '}
                <span className="text-xs font-normal text-stone-500">({ownerName.secondary})</span>
              </>
            )}
          </h4>
          <p className="text-xs text-stone-600">
            {t('wishlists.updatedAtLabel', { date: formatIsoTimestamp(w.updatedAt, locale) })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {isGiftee && <span className={GIFTEE_BADGE}>{t('wishlists.assignedGifteeBadge')}</span>}
          <span className={visCls}>{t(visKey)}</span>
        </div>
      </div>
      {w.items.length === 0 ? (
        <p className="text-sm text-stone-600">{t('wishlists.emptyOtherItems')}</p>
      ) : (
        <WishlistItemList
          items={w.items}
          groupBudgetCurrency={groupBudgetCurrency}
          locale={locale}
          groupId={groupId}
          ownerUid={w.owner.uid}
          fetchPhotoBlob={fetchPhotoBlob}
          photoCache={photoCache}
          onOpenPhotoGallery={(item, photoIndex) =>
            onOpenPhotoGallery(w.owner.uid, item.id, photoIndex)
          }
          t={t}
        />
      )}
    </article>
  );
}

interface CollapsibleWishlistsListProps {
  readonly group: GroupDetail;
  readonly wishlists: readonly OtherWishlist[];
  readonly fetchPhotoBlob: WishlistPhotoBlobFetcher;
  readonly photoCache: WishlistPhotoCache;
  readonly onOpenPhotoGallery: (ownerUid: string, itemId: string, photoIndex: number) => void;
  readonly locale: Locale;
  readonly t: TranslateFn;
}

function CollapsibleWishlistsList({
  group,
  wishlists,
  fetchPhotoBlob,
  photoCache,
  onOpenPhotoGallery,
  locale,
  t,
}: CollapsibleWishlistsListProps): ReactElement {
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  const isExpanded = expandedGroupId === group.id;
  const domOverflow = useListDomOverflow(listContainerRef, group.id, wishlists);
  const totalItemCount = wishlists.reduce((sum, w) => sum + w.items.length, 0);
  const exceedsCountThreshold =
    wishlists.length > COLLAPSE_THRESHOLD_WISHLISTS || totalItemCount > COLLAPSE_THRESHOLD_ITEMS;
  const isCollapsible = domOverflow.measured ? domOverflow.overflows : exceedsCountThreshold;
  const isCollapsed = isCollapsible && !isExpanded;

  return (
    <>
      <div
        id={listId}
        ref={listContainerRef}
        data-testid="group-wishlists-list-container"
        className={isCollapsed ? COLLAPSED_CONTAINER_CLS : EXPANDED_CONTAINER_CLS}
      >
        <div className="space-y-3">
          {wishlists.map((w) => (
            <OtherWishlistEntry
              key={w.owner.uid}
              groupId={group.id}
              wishlist={w}
              groupBudgetCurrency={group.budgetCurrency}
              fetchPhotoBlob={fetchPhotoBlob}
              photoCache={photoCache}
              onOpenPhotoGallery={onOpenPhotoGallery}
              locale={locale}
              t={t}
            />
          ))}
        </div>
        {isCollapsed && (
          <div aria-hidden="true" data-testid="group-wishlists-fade" className={FADE_OVERLAY_CLS} />
        )}
      </div>
      {isCollapsible && (
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-controls={listId}
          onClick={() => setExpandedGroupId(isExpanded ? null : group.id)}
          className="ui-b2 w-full"
        >
          {t(isExpanded ? 'wishlists.showLessButton' : 'wishlists.showAllButton')}
        </button>
      )}
    </>
  );
}

export function GroupWishlistsCard({
  group,
  wishlistsState: ws,
  locale,
  t,
}: GroupWishlistsCardProps): ReactElement {
  const [galleryTarget, setGalleryTarget] = useState<GroupGalleryTarget | null>(null);
  const securityKey = `${group.id}:${group.status}:${group.preArchiveStatus ?? ''}:${group.activeDrawRound?.drawId ?? ''}:${group.currentUser.isParticipating}`;
  useEffect(() => {
    setGalleryTarget(null);
  }, [securityKey]);
  const orderedWishlists = useMemo(
    () => orderWishlistsGifteeFirst(ws.otherWishlists),
    [ws.otherWishlists],
  );
  const hasItems = orderedWishlists.length > 0;
  const activeGallery =
    galleryTarget !== null && galleryTarget.securityKey === securityKey
      ? (() => {
          const ownerWishlist = orderedWishlists.find(
            (w) => w.owner.uid === galleryTarget.ownerUid,
          );
          const item = ownerWishlist?.items.find((i) => i.id === galleryTarget.itemId) ?? null;
          return item && item.photos.length > 0
            ? { ownerUid: galleryTarget.ownerUid, item, initialIndex: galleryTarget.initialIndex }
            : null;
        })()
      : null;

  return (
    <section
      id="group-wishlists-section"
      data-testid="group-wishlists-card"
      className="ui-card flex h-full min-w-0 flex-col gap-4"
    >
      <h3 className="text-lg font-semibold text-stone-900">{t('wishlists.groupSectionTitle')}</h3>
      {ws.status === 'loading' && !hasItems && (
        <p role="status" aria-live="polite" className="text-sm text-stone-600">
          {t('wishlists.loading')}
        </p>
      )}
      {ws.status === 'error' && (
        <div className="space-y-3">
          <p role="alert" className={ERR}>
            {t(ws.errorKey ?? 'wishlists.loadError')}
          </p>
          <button type="button" onClick={ws.reload} className="ui-b2">
            {t('common.retry')}
          </button>
        </div>
      )}
      {ws.status === 'ready' && !hasItems && (
        <p className="text-sm text-stone-600">{t('wishlists.emptyGroupBody')}</p>
      )}
      {hasItems && (
        <CollapsibleWishlistsList
          group={group}
          wishlists={orderedWishlists}
          fetchPhotoBlob={ws.fetchPhotoBlob}
          photoCache={ws.photoCache}
          onOpenPhotoGallery={(ownerUid, itemId, initialIndex) =>
            setGalleryTarget({ securityKey, ownerUid, itemId, initialIndex })
          }
          locale={locale}
          t={t}
        />
      )}
      {activeGallery && (
        <WishlistPhotoGalleryModal
          open={true}
          groupId={group.id}
          ownerUid={activeGallery.ownerUid}
          itemTitle={activeGallery.item.title}
          photos={activeGallery.item.photos}
          initialIndex={activeGallery.initialIndex}
          fetchPhotoBlob={ws.fetchPhotoBlob}
          photoCache={ws.photoCache}
          onClose={() => setGalleryTarget(null)}
          t={t}
        />
      )}
    </section>
  );
}
