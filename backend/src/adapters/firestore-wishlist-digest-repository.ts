import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import type {
  ClaimWishlistDigestResult,
  DueWishlistDigestRef,
  WishlistDigestSweeperRepository,
} from '../ports/wishlist-digest-sweeper-repository.js';
import * as M from './firestore-group-mappers.js';
import * as WM from './firestore-wishlist-mappers.js';

const C = S.FIRESTORE_COLLECTIONS;
const GROUP_ID_PATH_SEGMENT_INDEX = 1;

const snapData = <D>(snap: M.DocSnap<D>) => (snap.exists ? snap.data() : undefined);

interface ParsedSantaDigestTarget {
  readonly email: string;
  readonly locale: S.Locale;
  readonly wishlistUpdatesEnabled: boolean;
}

function parseSantaDigestTarget(
  rawUser: Record<string, unknown> | undefined,
): ParsedSantaDigestTarget | null {
  if (rawUser === undefined) return null;
  const emailParsed = S.NormalizedEmailAddressSchema.safeParse(rawUser['email']);
  if (!emailParsed.success) return null;
  const localeParsed = S.LocaleSchema.safeParse(rawUser['locale']);
  const prefs = rawUser['notificationPrefs'];
  const wishlistUpdatesEnabled =
    typeof prefs === 'object' && prefs !== null && 'wishlistUpdates' in prefs
      ? (prefs as { wishlistUpdates?: unknown }).wishlistUpdates !== false
      : true;
  return {
    email: emailParsed.data,
    locale: localeParsed.success ? localeParsed.data : S.DEFAULT_LOCALE,
    wishlistUpdatesEnabled,
  };
}

function extractDigestGroupId(path: string, raw: Record<string, unknown> | undefined): string {
  const fromField = raw?.['groupId'];
  if (typeof fromField === 'string' && fromField.length > 0) {
    return fromField;
  }
  const segment = path.split('/')[GROUP_ID_PATH_SEGMENT_INDEX];
  if (segment !== undefined && segment.length > 0) {
    return segment;
  }
  throw new Error('Unable to resolve groupId for wishlist digest document');
}

export class FirestoreWishlistDigestRepository<
  D extends M.DocRefLike<D, Q>,
  Q extends M.QueryLike<D, Q>,
> implements WishlistDigestSweeperRepository {
  public constructor(private readonly firestore: M.GroupFirestoreClient<D, Q>) {}

  public async listDueWishlistDigests(
    now: Date,
    limit: number,
  ): Promise<readonly DueWishlistDigestRef[]> {
    const snap = await this.firestore
      .collectionGroup(C.wishlistDigests)
      .where('status', '==', 'PENDING')
      .where('sendAfterAt', '<=', Timestamp.fromDate(now))
      .orderBy('sendAfterAt', 'asc')
      .limit(limit)
      .get();

    return snap.docs.map((doc) => ({
      groupId: extractDigestGroupId(doc.ref.path, doc.data()),
      digestId: doc.id,
    }));
  }

  public claimDueWishlistDigest(
    groupId: string,
    digestId: string,
    now: Date,
  ): Promise<ClaimWishlistDigestResult> {
    const groupRef = this.firestore.collection(C.groups).doc(groupId);
    const digestRef = groupRef.collection(C.wishlistDigests).doc(digestId);

    return this.firestore.runTransaction(async (tx) => {
      const [dSnap, gSnap] = await Promise.all([tx.get(digestRef), tx.get(groupRef)]);
      const dRaw = snapData(dSnap);
      if (dRaw === undefined) return { outcome: 'skipped' };

      const digest = WM.parseStoredWishlistDigest(dRaw);
      if (digest.status !== 'PENDING' || new Date(digest.sendAfterAt).getTime() > now.getTime()) {
        return { outcome: 'skipped' };
      }

      const membersCol = groupRef.collection(C.members);
      const santaMemberRef = membersCol.doc(digest.santaUid);
      const gifteeMemberRef = membersCol.doc(digest.gifteeUid);
      const santaUserRef = this.firestore.collection(C.users).doc(digest.santaUid);
      const [santaMemberSnap, gifteeMemberSnap, santaUserSnap] = await Promise.all([
        tx.get(santaMemberRef),
        tx.get(gifteeMemberRef),
        tx.get(santaUserRef),
      ]);

      const gRaw = snapData(gSnap);
      const santaMemberRaw = snapData(santaMemberSnap);
      const gifteeMemberRaw = snapData(gifteeMemberSnap);
      const santaUser = parseSantaDigestTarget(snapData(santaUserSnap));
      const group = gRaw !== undefined ? M.parseStoredGroup(gRaw) : null;
      const santaMember = santaMemberRaw !== undefined ? M.parseStoredMember(santaMemberRaw) : null;
      const gifteeMember =
        gifteeMemberRaw !== undefined ? M.parseStoredMember(gifteeMemberRaw) : null;

      const isDeliverable =
        group !== null &&
        group.status === 'DRAWN' &&
        group.activeDrawId === digest.drawId &&
        santaMember !== null &&
        santaMember.isParticipating &&
        gifteeMember !== null &&
        gifteeMember.isParticipating &&
        santaUser !== null &&
        santaUser.wishlistUpdatesEnabled;

      const ts = Timestamp.fromDate(now);
      if (!isDeliverable) {
        tx.update(digestRef, { status: 'CANCELLED', updatedAt: ts });
        return { outcome: 'cancelled' };
      }

      tx.update(digestRef, { status: 'SENT', sentAt: ts, updatedAt: ts });
      return {
        outcome: 'claimed',
        payload: {
          groupId: group.id,
          digestId: digest.id,
          groupName: group.name,
          gifteeDisplayName: gifteeMember.displayNameSnapshot,
          gifteeAdminLabel: gifteeMember.adminLabel,
          changeCount: digest.changeCount,
          santaEmail: santaUser.email,
          santaLocale: santaUser.locale,
          claimedAtIso: now.toISOString(),
        },
      };
    });
  }
}
