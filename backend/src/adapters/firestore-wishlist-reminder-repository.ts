import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import * as E from '../application/app-error.js';
import type {
  ClaimWishlistReminderBatchResult,
  WishlistReminderRecipient,
  WishlistReminderRepository,
} from '../ports/wishlist-reminder-repository.js';
import * as M from './firestore-group-mappers.js';

const C = S.FIRESTORE_COLLECTIONS;
const MS_PER_SECOND = 1000;
const MIN_RETRY_AFTER_SECONDS = 1;

const snapData = <D>(snap: M.DocSnap<D>) => (snap.exists ? snap.data() : undefined);

function parseReminderUserTarget(
  rawUser: Record<string, unknown> | undefined,
): { readonly email: string; readonly locale: S.Locale } | null {
  if (rawUser === undefined) return null;
  const emailParsed = S.NormalizedEmailAddressSchema.safeParse(rawUser['email']);
  if (!emailParsed.success) return null;
  const localeParsed = S.LocaleSchema.safeParse(rawUser['locale']);
  return {
    email: emailParsed.data,
    locale: localeParsed.success ? localeParsed.data : S.DEFAULT_LOCALE,
  };
}

function assertReminderCooldownElapsed(lastSentAt: string | null, nowMs: number): void {
  if (lastSentAt === null) return;
  const nextAvailableMs = Date.parse(lastSentAt) + S.WISHLIST_REMINDER_COOLDOWN_MS;
  if (!Number.isFinite(nextAvailableMs) || nowMs >= nextAvailableMs) return;
  const retryAfterSeconds = Math.max(
    MIN_RETRY_AFTER_SECONDS,
    Math.ceil((nextAvailableMs - nowMs) / MS_PER_SECOND),
  );
  throw E.wishlistReminderCooldownError(retryAfterSeconds, new Date(nextAvailableMs).toISOString());
}

export class FirestoreWishlistReminderRepository<
  D extends M.DocRefLike<D, Q>,
  Q extends M.QueryLike<D, Q>,
> implements WishlistReminderRepository {
  public constructor(private readonly firestore: M.GroupFirestoreClient<D, Q>) {}

  public claimWishlistReminderBatch(
    groupId: string,
    actorUid: string,
    now: Date,
  ): Promise<ClaimWishlistReminderBatchResult> {
    const groupRef = this.firestore.collection(C.groups).doc(groupId);
    const actorMemberRef = groupRef.collection(C.members).doc(actorUid);

    return this.firestore.runTransaction(async (tx) => {
      const [groupSnap, actorSnap] = await Promise.all([tx.get(groupRef), tx.get(actorMemberRef)]);
      const groupRaw = snapData(groupSnap);
      if (groupRaw === undefined) throw E.notFoundError();
      const group = M.parseStoredGroup(groupRaw);
      const actorRaw = snapData(actorSnap);
      if (group.adminUid !== actorUid || actorRaw === undefined) throw E.forbiddenError();
      if (M.parseStoredMember(actorRaw).role !== 'ADMIN') throw E.forbiddenError();
      if (group.status === 'ARCHIVED') throw E.groupArchivedError();

      const nowMs = now.getTime();
      assertReminderCooldownElapsed(group.wishlistReminderLastSentAt, nowMs);

      const [membersSnap, wishlistsSnap] = await Promise.all([
        tx.get(groupRef.collection(C.members).where('isParticipating', '==', true)),
        tx.get(groupRef.collection(C.wishlists)),
      ]);
      const publishedUids = new Set(
        wishlistsSnap.docs.filter((doc) => M.hasPublishedWishlistDoc(doc.data())).map((d) => d.id),
      );
      const missingUids = membersSnap.docs
        .map((doc) => M.parseStoredMember(doc.data()).uid)
        .filter((uid) => !publishedUids.has(uid));

      if (missingUids.length === 0) {
        return {
          outcome: 'no_missing_wishlists',
          lastSentAt: group.wishlistReminderLastSentAt,
          nextAvailableAt: null,
        };
      }

      const ts = Timestamp.fromDate(now);
      const stampedAtIso = now.toISOString();
      const nextAvailableAt = new Date(nowMs + S.WISHLIST_REMINDER_COOLDOWN_MS).toISOString();
      tx.update(groupRef, { wishlistReminderLastSentAt: ts, updatedAt: ts });
      M.queueAuditEvent(
        tx,
        groupRef,
        group.id,
        'WISHLIST_REMINDER_SENT',
        actorUid,
        { recipientCount: missingUids.length },
        now,
      );
      return {
        outcome: 'claimed',
        groupId: group.id,
        groupName: group.name,
        previousLastSentAt: group.wishlistReminderLastSentAt,
        stampedAtIso,
        nextAvailableAt,
        missingUids,
      };
    });
  }

  public async resolveReminderRecipients(
    uids: readonly string[],
  ): Promise<readonly WishlistReminderRecipient[]> {
    if (uids.length === 0) return [];
    const usersCol = this.firestore.collection(C.users);
    const snaps = await this.firestore.getAll(...uids.map((uid) => usersCol.doc(uid)));
    const recipients: WishlistReminderRecipient[] = [];
    for (let i = 0; i < uids.length; i += 1) {
      const uid = uids[i];
      const snap = snaps[i];
      if (uid === undefined || snap === undefined) continue;
      const target = parseReminderUserTarget(snapData(snap));
      if (target === null) continue;
      recipients.push({ uid, email: target.email, locale: target.locale });
    }
    return recipients;
  }

  public async rollbackWishlistReminderClaim(
    groupId: string,
    expectedStampedAtIso: string,
    previousLastSentAtIso: string | null,
    now: Date,
  ): Promise<void> {
    const groupRef = this.firestore.collection(C.groups).doc(groupId);
    await this.firestore.runTransaction(async (tx) => {
      const groupRaw = snapData(await tx.get(groupRef));
      if (groupRaw === undefined) return;
      const group = M.parseStoredGroup(groupRaw);
      if (group.wishlistReminderLastSentAt !== expectedStampedAtIso) return;
      tx.update(groupRef, {
        wishlistReminderLastSentAt:
          previousLastSentAtIso !== null
            ? Timestamp.fromDate(new Date(previousLastSentAtIso))
            : null,
        updatedAt: Timestamp.fromDate(now),
      });
    });
  }
}
