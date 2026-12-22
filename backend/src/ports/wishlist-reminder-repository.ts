import type * as S from '@ssanta/shared';

export interface NoMissingWishlistsClaim {
  readonly outcome: 'no_missing_wishlists';
  readonly lastSentAt: string | null;
  readonly nextAvailableAt: null;
}

export interface ClaimedWishlistReminderBatch {
  readonly outcome: 'claimed';
  readonly groupId: string;
  readonly groupName: string;
  readonly previousLastSentAt: string | null;
  readonly stampedAtIso: string;
  readonly nextAvailableAt: string;
  readonly missingUids: readonly string[];
}

export type ClaimWishlistReminderBatchResult =
  NoMissingWishlistsClaim | ClaimedWishlistReminderBatch;

export interface WishlistReminderRecipient {
  readonly uid: string;
  readonly email: string;
  readonly locale: S.Locale;
}

export interface WishlistReminderRepository {
  claimWishlistReminderBatch(
    groupId: string,
    actorUid: string,
    now: Date,
  ): Promise<ClaimWishlistReminderBatchResult>;
  resolveReminderRecipients(uids: readonly string[]): Promise<readonly WishlistReminderRecipient[]>;
  rollbackWishlistReminderClaim(
    groupId: string,
    expectedStampedAtIso: string,
    previousLastSentAtIso: string | null,
    now: Date,
  ): Promise<void>;
}
