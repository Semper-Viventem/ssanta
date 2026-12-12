import type { Locale } from '@ssanta/shared';

export interface DueWishlistDigestRef {
  readonly groupId: string;
  readonly digestId: string;
}

export interface ClaimedWishlistDigestPayload {
  readonly groupId: string;
  readonly digestId: string;
  readonly groupName: string;
  readonly gifteeDisplayName: string;
  readonly gifteeAdminLabel: string | null;
  readonly changeCount: number;
  readonly santaEmail: string;
  readonly santaLocale: Locale;
  readonly claimedAtIso: string;
}

export type ClaimWishlistDigestResult =
  | { readonly outcome: 'skipped' }
  | { readonly outcome: 'cancelled' }
  | { readonly outcome: 'claimed'; readonly payload: ClaimedWishlistDigestPayload };

export interface WishlistDigestSweeperRepository {
  listDueWishlistDigests(now: Date, limit: number): Promise<readonly DueWishlistDigestRef[]>;
  claimDueWishlistDigest(
    groupId: string,
    digestId: string,
    now: Date,
  ): Promise<ClaimWishlistDigestResult>;
}
