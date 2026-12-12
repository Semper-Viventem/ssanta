import {
  resolveMemberNameParts,
  type GroupDetail,
  type Locale,
  type OtherWishlist,
} from '@ssanta/shared';
import type { ReactElement } from 'react';
import { formatIsoTimestamp } from '../state/formatters';
import type { GroupWishlistsState } from '../state/use-group-wishlists';
import type { TranslateFn } from './types';
import { WishlistItemList } from './WishlistItemList';

export interface GroupWishlistsCardProps {
  readonly group: GroupDetail;
  readonly wishlistsState: GroupWishlistsState;
  readonly locale: Locale;
  readonly t: TranslateFn;
}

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

function OtherWishlistEntry(p: {
  readonly wishlist: OtherWishlist;
  readonly groupBudgetCurrency: string | null;
  readonly locale: Locale;
  readonly t: TranslateFn;
}): ReactElement {
  const { wishlist: w, groupBudgetCurrency, locale, t } = p;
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
          t={t}
        />
      )}
    </article>
  );
}

export function GroupWishlistsCard({
  group,
  wishlistsState: ws,
  locale,
  t,
}: GroupWishlistsCardProps): ReactElement {
  const hasItems = ws.otherWishlists.length > 0;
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
        <div className="space-y-3">
          {ws.otherWishlists.map((w) => (
            <OtherWishlistEntry
              key={w.owner.uid}
              wishlist={w}
              groupBudgetCurrency={group.budgetCurrency}
              locale={locale}
              t={t}
            />
          ))}
        </div>
      )}
    </section>
  );
}
