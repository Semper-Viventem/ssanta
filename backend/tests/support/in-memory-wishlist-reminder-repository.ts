import * as S from '@ssanta/shared';
import * as E from '../../src/application/app-error.js';
import type {
  ClaimWishlistReminderBatchResult,
  WishlistReminderRecipient,
  WishlistReminderRepository,
} from '../../src/ports/wishlist-reminder-repository.js';

const MS_PER_SECOND = 1000;
const MIN_RETRY_AFTER_SECONDS = 1;

export interface InMemoryWishlistReminderGroupState {
  groupId: string;
  groupName: string;
  adminUid: string;
  status: S.GroupStatus;
  wishlistReminderLastSentAt: string | null;
  participatingUids: string[];
  publishedWishlistUids: Set<string>;
}

export class InMemoryWishlistReminderRepository implements WishlistReminderRepository {
  public readonly groups = new Map<string, InMemoryWishlistReminderGroupState>();
  public readonly users = new Map<string, { readonly email: string; readonly locale: S.Locale }>();
  public readonly auditEvents: Array<{
    groupId: string;
    actorUid: string;
    recipientCount: number;
  }> = [];
  public rollbackCalls = 0;
  public nextResolveError: Error | null = null;
  public nextRollbackError: Error | null = null;

  public seedGroup(group: InMemoryWishlistReminderGroupState): void {
    this.groups.set(group.groupId, {
      ...group,
      participatingUids: [...group.participatingUids],
      publishedWishlistUids: new Set(group.publishedWishlistUids),
    });
  }

  public seedUser(uid: string, email: string, locale: S.Locale = S.DEFAULT_LOCALE): void {
    this.users.set(uid, { email, locale });
  }

  public claimWishlistReminderBatch(
    groupId: string,
    actorUid: string,
    now: Date,
  ): Promise<ClaimWishlistReminderBatchResult> {
    const group = this.groups.get(groupId);
    if (group === undefined) return Promise.reject(E.notFoundError());
    if (group.adminUid !== actorUid) return Promise.reject(E.forbiddenError());
    if (group.status === 'ARCHIVED') return Promise.reject(E.groupArchivedError());

    const nowMs = now.getTime();
    if (group.wishlistReminderLastSentAt !== null) {
      const nextAvailableMs =
        Date.parse(group.wishlistReminderLastSentAt) + S.WISHLIST_REMINDER_COOLDOWN_MS;
      if (Number.isFinite(nextAvailableMs) && nowMs < nextAvailableMs) {
        const retryAfterSeconds = Math.max(
          MIN_RETRY_AFTER_SECONDS,
          Math.ceil((nextAvailableMs - nowMs) / MS_PER_SECOND),
        );
        return Promise.reject(
          E.wishlistReminderCooldownError(
            retryAfterSeconds,
            new Date(nextAvailableMs).toISOString(),
          ),
        );
      }
    }

    const missingUids = group.participatingUids.filter(
      (uid) => !group.publishedWishlistUids.has(uid),
    );
    if (missingUids.length === 0) {
      return Promise.resolve({
        outcome: 'no_missing_wishlists',
        lastSentAt: group.wishlistReminderLastSentAt,
        nextAvailableAt: null,
      });
    }

    const previousLastSentAt = group.wishlistReminderLastSentAt;
    const stampedAtIso = now.toISOString();
    const nextAvailableAt = new Date(nowMs + S.WISHLIST_REMINDER_COOLDOWN_MS).toISOString();
    group.wishlistReminderLastSentAt = stampedAtIso;
    this.auditEvents.push({ groupId: group.groupId, actorUid, recipientCount: missingUids.length });
    return Promise.resolve({
      outcome: 'claimed',
      groupId: group.groupId,
      groupName: group.groupName,
      previousLastSentAt,
      stampedAtIso,
      nextAvailableAt,
      missingUids,
    });
  }

  public resolveReminderRecipients(
    uids: readonly string[],
  ): Promise<readonly WishlistReminderRecipient[]> {
    if (this.nextResolveError !== null) {
      const err = this.nextResolveError;
      this.nextResolveError = null;
      return Promise.reject(err);
    }
    const recipients: WishlistReminderRecipient[] = [];
    for (const uid of uids) {
      const user = this.users.get(uid);
      if (user !== undefined) recipients.push({ uid, email: user.email, locale: user.locale });
    }
    return Promise.resolve(recipients);
  }

  public rollbackWishlistReminderClaim(
    groupId: string,
    expectedStampedAtIso: string,
    previousLastSentAtIso: string | null,
  ): Promise<void> {
    this.rollbackCalls += 1;
    if (this.nextRollbackError !== null) {
      const err = this.nextRollbackError;
      this.nextRollbackError = null;
      return Promise.reject(err);
    }
    const group = this.groups.get(groupId);
    if (group !== undefined && group.wishlistReminderLastSentAt === expectedStampedAtIso) {
      group.wishlistReminderLastSentAt = previousLastSentAtIso;
    }
    return Promise.resolve();
  }
}
