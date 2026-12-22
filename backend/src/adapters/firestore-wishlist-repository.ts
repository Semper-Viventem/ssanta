import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import * as E from '../application/app-error.js';
import type { WishlistRepository } from '../ports/wishlist-repository.js';
import * as DM from './firestore-draw-mappers.js';
import * as M from './firestore-group-mappers.js';
import * as WM from './firestore-wishlist-mappers.js';

const C = S.FIRESTORE_COLLECTIONS;
const snapData = <D>(s: M.DocSnap<D>) => (s.exists ? s.data() : undefined);

interface PendingDigestTarget<D> {
  readonly drawId: string;
  readonly santaUid: string;
  readonly digestRef: D;
  readonly existingDigest: WM.StoredWishlistDigestDocument | null;
}

export class FirestoreWishlistRepository<
  D extends M.DocRefLike<D, Q>,
  Q extends M.QueryLike<D, Q>,
> implements WishlistRepository {
  public constructor(private readonly firestore: M.GroupFirestoreClient<D, Q>) {}

  private groupRef = (id: string): D => this.firestore.collection(C.groups).doc(id);

  private async resolveAssignedGifteeUid(
    groupRef: D,
    group: M.StoredGroupDocument,
    caller: M.StoredMemberDocument,
  ): Promise<string | null> {
    if (!caller.isParticipating || !M.isEffectivelyDrawn(group) || group.activeDrawId === null) {
      return null;
    }
    const drawRef = groupRef.collection(C.draws).doc(group.activeDrawId);
    const [dSnap, aSnap] = await Promise.all([
      drawRef.get(),
      drawRef.collection(C.assignments).doc(caller.uid).get(),
    ]);
    const [dRaw, aRaw] = [snapData(dSnap), snapData(aSnap)];
    const draw = dRaw !== undefined ? M.parseStoredDrawRound(dRaw) : null;
    if (draw === null || draw.status !== 'ACTIVE' || aRaw === undefined) return null;
    return DM.parseStoredAssignment(aRaw).receiverUid;
  }

  private async readDigestTargetInTx(
    tx: M.TxLike<D, Q>,
    groupRef: D,
    group: M.StoredGroupDocument,
    callerUid: string,
  ): Promise<PendingDigestTarget<D> | null> {
    if (group.status !== 'DRAWN' || group.activeDrawId === null) return null;
    const drawId = group.activeDrawId;
    const drawRef = groupRef.collection(C.draws).doc(drawId);
    const threadQuery = groupRef
      .collection(C.qaThreads)
      .where('drawId', '==', drawId)
      .where('gifteeUid', '==', callerUid);
    const [dSnap, tSnap] = await Promise.all([tx.get(drawRef), tx.get(threadQuery)]);
    const dRaw = snapData(dSnap);
    const draw = dRaw !== undefined ? M.parseStoredDrawRound(dRaw) : null;
    if (draw === null || draw.status !== 'ACTIVE') return null;
    const activeSantaUid =
      tSnap.docs
        .map((d) => WM.parseActiveQaThreadSanta(d.data()))
        .find((uid): uid is string => uid !== null) ?? null;
    if (activeSantaUid === null) return null;

    const digestRef = groupRef.collection(C.wishlistDigests).doc(`${drawId}_${callerUid}`);
    const santaUserRef = this.firestore.collection(C.users).doc(activeSantaUid);
    const [santaSnap, digestSnap] = await Promise.all([tx.get(santaUserRef), tx.get(digestRef)]);
    if (!WM.isWishlistDigestEnabledForUser(snapData(santaSnap))) return null;
    const dgRaw = snapData(digestSnap);
    const existingDigest = dgRaw !== undefined ? WM.parseStoredWishlistDigest(dgRaw) : null;
    return { drawId, santaUid: activeSantaUid, digestRef, existingDigest };
  }

  public async listWishlists(
    groupId: string,
    callerUid: string,
  ): Promise<S.GetGroupWishlistsResponse> {
    const ref = this.groupRef(groupId);
    const [gSnap, cSnap] = await Promise.all([
      ref.get(),
      ref.collection(C.members).doc(callerUid).get(),
    ]);
    const [gRaw, cRaw] = [snapData(gSnap), snapData(cSnap)];
    if (gRaw === undefined) throw E.notFoundError();
    if (cRaw === undefined) throw E.forbiddenError();

    const [group, caller] = [M.parseStoredGroup(gRaw), M.parseStoredMember(cRaw)];
    const [mSnap, wSnap, assignedGifteeUid] = await Promise.all([
      ref.collection(C.members).get(),
      ref.collection(C.wishlists).get(),
      this.resolveAssignedGifteeUid(ref, group, caller),
    ]);
    const membersByUid = new Map(
      mSnap.docs.map((d) => {
        const m = M.parseStoredMember(d.data());
        return [m.uid, m] as const;
      }),
    );
    const storedWishlists = wSnap.docs
      .map((d) => WM.parseStoredWishlist(d.data()))
      .filter((w) => w.items.length > 0);
    const ownDoc = caller.isParticipating
      ? (storedWishlists.find((w) => w.uid === callerUid) ?? null)
      : null;
    const authorizedOthers: S.OtherWishlist[] = [];
    for (const w of storedWishlists) {
      if (w.uid === callerUid) continue;
      const owner = membersByUid.get(w.uid);
      if (owner === undefined || !owner.isParticipating) continue;
      const isAssignedGiftee = assignedGifteeUid !== null && w.uid === assignedGifteeUid;
      if (w.visibility === 'EVERYONE' || isAssignedGiftee) {
        authorizedOthers.push(WM.toOtherWishlist(w, owner, isAssignedGiftee));
      }
    }
    return {
      ownWishlist: ownDoc !== null ? WM.toOwnWishlist(ownDoc) : null,
      otherWishlists: WM.sortOtherWishlists(authorizedOthers),
    };
  }

  public putMyWishlist(
    groupId: string,
    callerUid: string,
    input: S.PutMyWishlistRequest,
    now: Date,
  ): Promise<S.OwnWishlist> {
    const ref = this.groupRef(groupId);
    const memberRef = ref.collection(C.members).doc(callerUid);
    const wishlistRef = ref.collection(C.wishlists).doc(callerUid);
    return this.firestore.runTransaction(async (tx) => {
      const [gSnap, mSnap, wSnap] = await Promise.all([
        tx.get(ref),
        tx.get(memberRef),
        tx.get(wishlistRef),
      ]);
      const [gRaw, mRaw, wRaw] = [snapData(gSnap), snapData(mSnap), snapData(wSnap)];
      if (gRaw === undefined) throw E.notFoundError();
      if (mRaw === undefined) throw E.forbiddenError();
      const [group, member] = [M.parseStoredGroup(gRaw), M.parseStoredMember(mRaw)];
      if (!member.isParticipating) throw E.forbiddenError();
      if (group.status === 'ARCHIVED') throw E.groupArchivedError();

      const existingItems = wRaw !== undefined ? WM.parseStoredWishlist(wRaw).items : [];
      const nowIso = now.toISOString();
      const ts = Timestamp.fromDate(now);
      if (input.items.length === 0) {
        if (existingItems.length === 0) throw E.wishlistEmptyNotAllowedError();
        const digestRef =
          group.activeDrawId !== null
            ? ref.collection(C.wishlistDigests).doc(`${group.activeDrawId}_${callerUid}`)
            : null;
        const digestSnap = digestRef !== null ? await tx.get(digestRef) : null;
        const digestRaw = digestSnap !== null ? snapData(digestSnap) : undefined;
        const shouldCancelDigest =
          digestRaw !== undefined && WM.parseStoredWishlistDigest(digestRaw).status === 'PENDING';
        tx.delete(wishlistRef);
        if (digestRef !== null && shouldCancelDigest) {
          tx.update(digestRef, { status: 'CANCELLED', updatedAt: ts });
        }
        return { ownerUid: callerUid, visibility: input.visibility, items: [], updatedAt: nowIso };
      }

      const mergedItems = WM.mergeWishlistItems(existingItems, input.items, nowIso);
      const itemsChanged = WM.haveWishlistItemsChanged(existingItems, mergedItems);
      const digestTarget = itemsChanged
        ? await this.readDigestTargetInTx(tx, ref, group, callerUid)
        : null;

      tx.set(wishlistRef, {
        uid: callerUid,
        groupId,
        visibility: input.visibility,
        items: mergedItems.map(WM.toFirestoreWishlistItem),
        updatedAt: ts,
      });
      if (digestTarget !== null) {
        tx.set(
          digestTarget.digestRef,
          WM.buildWishlistDigestRecord({
            groupId,
            drawId: digestTarget.drawId,
            gifteeUid: callerUid,
            santaUid: digestTarget.santaUid,
            existingDigest: digestTarget.existingDigest,
            now,
          }),
        );
      }
      return {
        ownerUid: callerUid,
        visibility: input.visibility,
        items: mergedItems.map(WM.toPublicWishlistItem),
        updatedAt: nowIso,
      };
    });
  }
}
