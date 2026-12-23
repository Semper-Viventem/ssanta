import * as S from '@ssanta/shared';

const [ORDER_BEFORE, ORDER_AFTER, ORDER_EQUAL] = [-1, 1, 0];

export type ComparableWishlistItem = Pick<
  S.WishlistItem,
  'title' | 'url' | 'notes' | 'approxPrice' | 'currency'
> & {
  readonly photos: readonly Pick<S.WishlistItemPhoto, 'id'>[];
};

function compareCodePoints(a: string, b: string): number {
  return a < b ? ORDER_BEFORE : a > b ? ORDER_AFTER : ORDER_EQUAL;
}

function areWishlistPhotoListsEqual(
  a: readonly Pick<S.WishlistItemPhoto, 'id'>[],
  b: readonly Pick<S.WishlistItemPhoto, 'id'>[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]?.id !== b[i]?.id) return false;
  }
  return true;
}

export function areWishlistItemContentsEqual(
  a: ComparableWishlistItem,
  b: ComparableWishlistItem,
): boolean {
  return (
    a.title === b.title &&
    a.url === b.url &&
    a.notes === b.notes &&
    a.approxPrice === b.approxPrice &&
    a.currency === b.currency &&
    areWishlistPhotoListsEqual(a.photos, b.photos)
  );
}

export function sortOtherWishlists(list: readonly S.OtherWishlist[]): S.OtherWishlist[] {
  return [...list].sort((a, b) => {
    if (a.isAssignedGiftee !== b.isAssignedGiftee) {
      return a.isAssignedGiftee ? ORDER_BEFORE : ORDER_AFTER;
    }
    return (
      compareCodePoints(
        S.formatMemberDisplayName(a.owner.displayName, a.owner.adminLabel),
        S.formatMemberDisplayName(b.owner.displayName, b.owner.adminLabel),
      ) || compareCodePoints(a.owner.uid, b.owner.uid)
    );
  });
}
