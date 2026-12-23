import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import * as E from '../application/app-error.js';
import type * as WR from '../ports/wishlist-repository.js';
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

function assertWritable(
  gRaw: Record<string, unknown> | undefined,
  mRaw: Record<string, unknown> | undefined,
): M.StoredGroupDocument {
  if (gRaw === undefined) throw E.notFoundError();
  if (mRaw === undefined) throw E.forbiddenError();
  const [group, member] = [M.parseStoredGroup(gRaw), M.parseStoredMember(mRaw)];
  if (!member.isParticipating) throw E.forbiddenError();
  if (group.status === 'ARCHIVED') throw E.groupArchivedError();
  return group;
}

export class FirestoreWishlistRepository<D extends M.DocRefLike<D, Q>, Q extends M.QueryLike<D, Q>>
  implements WR.WishlistRepository
{
  public constructor(private readonly firestore: M.GroupFirestoreClient<D, Q>) {}

  private groupRef = (id: string): D => this.firestore.collection(C.groups).doc(id);

  private writeDigest(
    tx: M.TxLike<D, Q>,
    groupId: string,
    gifteeUid: string,
    t: PendingDigestTarget<D> | null,
    now: Date,
  ): void {
    if (t !== null) {
      tx.set(t.digestRef, WM.buildWishlistDigestRecord({ groupId, gifteeUid, ...t, now }));
    }
  }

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
  ): Promise<WR.PutMyWishlistResult> {
    const ref = this.groupRef(groupId);
    const memberRef = ref.collection(C.members).doc(callerUid);
    const wishlistRef = ref.collection(C.wishlists).doc(callerUid);
    return this.firestore.runTransaction(async (tx) => {
      const [gSnap, mSnap, wSnap] = await Promise.all([
        tx.get(ref),
        tx.get(memberRef),
        tx.get(wishlistRef),
      ]);
      const group = assertWritable(snapData(gSnap), snapData(mSnap));
      const wRaw = snapData(wSnap);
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
        const wishlist = {
          ownerUid: callerUid,
          visibility: input.visibility,
          items: [],
          updatedAt: nowIso,
        };
        return {
          wishlist,
          removedPhotoStoragePaths: WM.collectWishlistPhotoStoragePaths(existingItems),
        };
      }

      const merged = WM.mergeWishlistItems(existingItems, input.items, nowIso);
      const digest = merged.changed
        ? await this.readDigestTargetInTx(tx, ref, group, callerUid)
        : null;
      tx.set(wishlistRef, {
        uid: callerUid,
        groupId,
        visibility: input.visibility,
        items: merged.items.map(WM.toFirestoreWishlistItem),
        updatedAt: ts,
      });
      this.writeDigest(tx, groupId, callerUid, digest, now);
      const items = merged.items.map(WM.toPublicWishlistItem);
      return {
        wishlist: { ownerUid: callerUid, visibility: input.visibility, items, updatedAt: nowIso },
        removedPhotoStoragePaths: merged.removedPhotoStoragePaths,
      };
    });
  }

  public async assertCanUploadWishlistItemPhoto(
    g: string,
    uid: string,
    itemId: string,
  ): Promise<void> {
    const ref = this.groupRef(g);
    const [gSnap, mSnap, wSnap] = await Promise.all([
      ref.get(),
      ref.collection(C.members).doc(uid).get(),
      ref.collection(C.wishlists).doc(uid).get(),
    ]);
    assertWritable(snapData(gSnap), snapData(mSnap));
    const wRaw = snapData(wSnap);
    const item = wRaw ? WM.parseStoredWishlist(wRaw).items.find((e) => e.id === itemId) : undefined;
    if (!item) throw E.notFoundError();
    if (item.photos.length >= S.MAX_WISHLIST_ITEM_PHOTOS) {
      throw E.validationError('errors.wishlistPhotoLimitReached');
    }
  }

  private mutatePhotos<T>(
    gid: string,
    uid: string,
    itemId: string,
    now: Date,
    fn: (
      item: WM.StoredWishlistItem,
      nowIso: string,
    ) => { photos: WM.StoredWishlistItemPhoto[]; extra: T },
  ): Promise<{ wishlist: S.OwnWishlist; extra: T }> {
    const ref = this.groupRef(gid);
    const [mRef, wRef] = [ref.collection(C.members).doc(uid), ref.collection(C.wishlists).doc(uid)];
    return this.firestore.runTransaction(async (tx) => {
      const [gSnap, mSnap, wSnap] = await Promise.all([tx.get(ref), tx.get(mRef), tx.get(wRef)]);
      const group = assertWritable(snapData(gSnap), snapData(mSnap));
      const wRaw = snapData(wSnap);
      if (!wRaw) throw E.notFoundError();
      const w = WM.parseStoredWishlist(wRaw);
      const target = w.items.find((e) => e.id === itemId);
      if (!target) throw E.notFoundError();
      const nowIso = now.toISOString();
      const { photos, extra } = fn(target, nowIso);
      const digest = await this.readDigestTargetInTx(tx, ref, group, uid);
      const items = w.items.map((e) => (e.id === itemId ? { ...e, photos, updatedAt: nowIso } : e));
      tx.set(wRef, {
        uid,
        groupId: gid,
        visibility: w.visibility,
        items: items.map(WM.toFirestoreWishlistItem),
        updatedAt: Timestamp.fromDate(now),
      });
      this.writeDigest(tx, gid, uid, digest, now);
      const wishlist = {
        ownerUid: uid,
        visibility: w.visibility,
        items: items.map(WM.toPublicWishlistItem),
        updatedAt: nowIso,
      };
      return { wishlist, extra };
    });
  }

  public async addWishlistItemPhoto(p: WR.AddWishlistItemPhotoParams) {
    const now = p.now ?? new Date();
    const res = await this.mutatePhotos(p.groupId, p.callerUid, p.itemId, now, (item, nowIso) => {
      if (item.photos.length >= S.MAX_WISHLIST_ITEM_PHOTOS) {
        throw E.validationError('errors.wishlistPhotoLimitReached');
      }
      const photo = {
        id: p.photoId,
        storagePath: p.storagePath,
        width: p.width,
        height: p.height,
        createdAt: nowIso,
      };
      return { photos: [...item.photos, photo], extra: WM.toPublicWishlistPhoto(photo) };
    });
    return { photo: res.extra, wishlist: res.wishlist };
  }

  public async deleteWishlistItemPhoto(p: WR.DeleteWishlistItemPhotoParams) {
    const now = p.now ?? new Date();
    const res = await this.mutatePhotos(p.groupId, p.callerUid, p.itemId, now, (item) => {
      const target = item.photos.find((e) => e.id === p.photoId);
      if (!target) throw E.notFoundError('errors.wishlistPhotoNotFound');
      return { photos: item.photos.filter((e) => e.id !== p.photoId), extra: target.storagePath };
    });
    return { wishlist: res.wishlist, removedStoragePath: res.extra };
  }

  public async getAuthorizedWishlistPhotoStoragePath(
    p: WR.GetAuthorizedWishlistPhotoStoragePathParams,
  ) {
    const ref = this.groupRef(p.groupId);
    const [gSnap, cSnap, oSnap, wSnap] = await Promise.all([
      ref.get(),
      ref.collection(C.members).doc(p.callerUid).get(),
      ref.collection(C.members).doc(p.ownerUid).get(),
      ref.collection(C.wishlists).doc(p.ownerUid).get(),
    ]);
    const [gRaw, cRaw, oRaw, wRaw] = [
      snapData(gSnap),
      snapData(cSnap),
      snapData(oSnap),
      snapData(wSnap),
    ];
    if (!gRaw) throw E.notFoundError();
    if (!cRaw) throw E.forbiddenError();
    if (!oRaw || !wRaw || !M.parseStoredMember(oRaw).isParticipating) return null;
    const w = WM.parseStoredWishlist(wRaw);
    const photo = w.items.flatMap((i) => i.photos).find((e) => e.id === p.photoId);
    if (w.items.length === 0 || !photo) return null;
    if (p.callerUid === p.ownerUid || w.visibility === 'EVERYONE') return photo.storagePath;
    const giftee = await this.resolveAssignedGifteeUid(
      ref,
      M.parseStoredGroup(gRaw),
      M.parseStoredMember(cRaw),
    );
    return giftee === p.ownerUid ? photo.storagePath : null;
  }
}
