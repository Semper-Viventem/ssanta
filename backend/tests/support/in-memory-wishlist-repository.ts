import * as S from '@ssanta/shared';
import * as WM from '../../src/adapters/firestore-wishlist-mappers.js';
import * as E from '../../src/application/app-error.js';
import { sortOtherWishlists } from '../../src/application/wishlist-ordering.js';
import type * as WR from '../../src/ports/wishlist-repository.js';
import type { InMemoryDrawRepository } from './in-memory-draw-repository.js';
import type { FakeGroupRecord, InMemoryGroupRepository } from './in-memory-group-repository.js';

interface MemWishlistRecord {
  readonly ownerUid: string;
  readonly visibility: S.WishlistVisibility;
  readonly items: readonly WM.StoredWishlistItem[];
  readonly updatedAt: string;
}

const ok = <T>(v: T): Promise<T> => Promise.resolve(v);
const isEffectivelyDrawn = (g: FakeGroupRecord): boolean =>
  g.meta.status === 'DRAWN' ||
  (g.meta.status === 'ARCHIVED' && g.meta.preArchiveStatus === 'DRAWN');
const toOwn = (r: MemWishlistRecord): S.OwnWishlist => ({
  ownerUid: r.ownerUid,
  visibility: r.visibility,
  items: r.items.map(WM.toPublicWishlistItem),
  updatedAt: r.updatedAt,
});

export class InMemoryWishlistRepository implements WR.WishlistRepository {
  public readonly wishlists = new Map<string, MemWishlistRecord>();
  public callCount = 0;
  public nextAddPhotoError: Error | null = null;

  public constructor(
    private readonly groupRepo: InMemoryGroupRepository,
    private readonly drawRepo: InMemoryDrawRepository,
  ) {}

  private key = (groupId: string, uid: string): string => `${groupId}:${uid}`;

  private requireItem(groupId: string, uid: string, itemId: string) {
    const g = this.groupRepo.groups.get(groupId);
    if (!g) throw E.notFoundError();
    const caller = g.members.get(uid);
    if (!caller || !caller.isParticipating) throw E.forbiddenError();
    if (g.meta.status === 'ARCHIVED') throw E.groupArchivedError();
    const rec = this.wishlists.get(this.key(groupId, uid));
    const item = rec?.items.find((e) => e.id === itemId);
    if (!rec || !item) throw E.notFoundError();
    return { rec, item };
  }

  private resolveAssignedGifteeUid(g: FakeGroupRecord, callerUid: string): string | null {
    const draw = this.drawRepo.drawsByGroup.get(g.meta.id);
    if (!isEffectivelyDrawn(g) || draw === undefined || draw.status !== 'ACTIVE') return null;
    return draw.assignments.get(callerUid)?.receiverUid ?? null;
  }

  public listWishlists(groupId: string, callerUid: string): Promise<S.GetGroupWishlistsResponse> {
    this.callCount += 1;
    const g = this.groupRepo.groups.get(groupId);
    if (!g) throw E.notFoundError();
    const caller = g.members.get(callerUid);
    if (!caller) throw E.forbiddenError();

    const assignedGifteeUid = caller.isParticipating
      ? this.resolveAssignedGifteeUid(g, callerUid)
      : null;
    const ownRec = caller.isParticipating ? this.wishlists.get(this.key(groupId, callerUid)) : null;
    const ownWishlist = ownRec && ownRec.items.length > 0 ? toOwn(ownRec) : null;

    const otherWishlists: S.OtherWishlist[] = [];
    for (const member of g.members.values()) {
      if (member.uid === callerUid || !member.isParticipating) continue;
      const rec = this.wishlists.get(this.key(groupId, member.uid));
      if (!rec || rec.items.length === 0) continue;
      const isAssignedGiftee = assignedGifteeUid === member.uid;
      if (rec.visibility === 'EVERYONE' || isAssignedGiftee) {
        otherWishlists.push({
          owner: {
            uid: member.uid,
            displayName: member.displayName,
            adminLabel: member.adminLabel,
            avatarUrl: member.avatarUrl,
          },
          visibility: rec.visibility,
          isAssignedGiftee,
          items: rec.items.map(WM.toPublicWishlistItem),
          updatedAt: rec.updatedAt,
        });
      }
    }
    return ok({ ownWishlist, otherWishlists: sortOtherWishlists(otherWishlists) });
  }

  public putMyWishlist(
    groupId: string,
    callerUid: string,
    input: S.PutMyWishlistRequest,
    now: Date,
  ): Promise<WR.PutMyWishlistResult> {
    this.callCount += 1;
    const g = this.groupRepo.groups.get(groupId);
    if (!g) throw E.notFoundError();
    const caller = g.members.get(callerUid);
    if (!caller || !caller.isParticipating) throw E.forbiddenError();
    if (g.meta.status === 'ARCHIVED') throw E.groupArchivedError();

    const existingItems = this.wishlists.get(this.key(groupId, callerUid))?.items ?? [];
    const nowIso = now.toISOString();
    if (input.items.length === 0) {
      if (existingItems.length === 0) throw E.wishlistEmptyNotAllowedError();
      this.wishlists.delete(this.key(groupId, callerUid));
      this.groupRepo.seedWishlistReady(groupId, callerUid, false);
      return ok({
        wishlist: {
          ownerUid: callerUid,
          visibility: input.visibility,
          items: [],
          updatedAt: nowIso,
        },
        removedPhotoStoragePaths: WM.collectWishlistPhotoStoragePaths(existingItems),
      });
    }
    const merged = WM.mergeWishlistItems(existingItems, input.items, nowIso);
    const rec: MemWishlistRecord = {
      ownerUid: callerUid,
      visibility: input.visibility,
      items: merged.items,
      updatedAt: nowIso,
    };
    this.wishlists.set(this.key(groupId, callerUid), rec);
    this.groupRepo.seedWishlistReady(groupId, callerUid, true);
    return ok({ wishlist: toOwn(rec), removedPhotoStoragePaths: merged.removedPhotoStoragePaths });
  }

  public assertCanUploadWishlistItemPhoto(g: string, uid: string, itemId: string): Promise<void> {
    this.callCount += 1;
    if (this.requireItem(g, uid, itemId).item.photos.length >= S.MAX_WISHLIST_ITEM_PHOTOS) {
      throw E.validationError('errors.wishlistPhotoLimitReached');
    }
    return ok(undefined);
  }

  public addWishlistItemPhoto(p: WR.AddWishlistItemPhotoParams) {
    this.callCount += 1;
    if (this.nextAddPhotoError) {
      const err = this.nextAddPhotoError;
      this.nextAddPhotoError = null;
      return Promise.reject(err);
    }
    const { rec, item } = this.requireItem(p.groupId, p.callerUid, p.itemId);
    if (item.photos.length >= S.MAX_WISHLIST_ITEM_PHOTOS) {
      throw E.validationError('errors.wishlistPhotoLimitReached');
    }
    const nowIso = (p.now ?? new Date()).toISOString();
    const photo = {
      id: p.photoId,
      storagePath: p.storagePath,
      width: p.width,
      height: p.height,
      createdAt: nowIso,
    };
    const items = rec.items.map((e) =>
      e.id === p.itemId ? { ...e, photos: [...e.photos, photo], updatedAt: nowIso } : e,
    );
    const next = { ...rec, items, updatedAt: nowIso };
    this.wishlists.set(this.key(p.groupId, p.callerUid), next);
    return ok({ photo: WM.toPublicWishlistPhoto(photo), wishlist: toOwn(next) });
  }

  public deleteWishlistItemPhoto(p: WR.DeleteWishlistItemPhotoParams) {
    this.callCount += 1;
    const { rec, item } = this.requireItem(p.groupId, p.callerUid, p.itemId);
    const target = item.photos.find((e) => e.id === p.photoId);
    if (!target) throw E.notFoundError('errors.wishlistPhotoNotFound');
    const nowIso = (p.now ?? new Date()).toISOString();
    const items = rec.items.map((e) =>
      e.id === p.itemId
        ? { ...e, photos: e.photos.filter((x) => x.id !== p.photoId), updatedAt: nowIso }
        : e,
    );
    const next = { ...rec, items, updatedAt: nowIso };
    this.wishlists.set(this.key(p.groupId, p.callerUid), next);
    return ok({ wishlist: toOwn(next), removedStoragePath: target.storagePath });
  }

  public getAuthorizedWishlistPhotoStoragePath(p: WR.GetAuthorizedWishlistPhotoStoragePathParams) {
    this.callCount += 1;
    const g = this.groupRepo.groups.get(p.groupId);
    if (!g) throw E.notFoundError();
    const caller = g.members.get(p.callerUid);
    if (!caller) throw E.forbiddenError();
    const owner = g.members.get(p.ownerUid);
    const rec = this.wishlists.get(this.key(p.groupId, p.ownerUid));
    if (!owner?.isParticipating || !rec || rec.items.length === 0) return ok(null);
    const photo = rec.items.flatMap((i) => i.photos).find((x) => x.id === p.photoId);
    if (!photo) return ok(null);
    if (p.callerUid === p.ownerUid || rec.visibility === 'EVERYONE') return ok(photo.storagePath);
    return ok(
      caller.isParticipating && this.resolveAssignedGifteeUid(g, p.callerUid) === p.ownerUid
        ? photo.storagePath
        : null,
    );
  }
}
