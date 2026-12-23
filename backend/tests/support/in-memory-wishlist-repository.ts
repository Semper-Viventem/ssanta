import { randomUUID } from 'node:crypto';
import * as S from '@ssanta/shared';
import * as E from '../../src/application/app-error.js';
import {
  areWishlistItemContentsEqual,
  sortOtherWishlists,
} from '../../src/application/wishlist-ordering.js';
import type { WishlistRepository } from '../../src/ports/wishlist-repository.js';
import type { InMemoryDrawRepository } from './in-memory-draw-repository.js';
import type { FakeGroupRecord, InMemoryGroupRepository } from './in-memory-group-repository.js';

interface MemWishlistItem extends S.WishlistItem {
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface MemWishlistRecord {
  readonly ownerUid: string;
  readonly visibility: S.WishlistVisibility;
  readonly items: readonly MemWishlistItem[];
  readonly updatedAt: string;
}

const ok = <T>(v: T): Promise<T> => Promise.resolve(v);
const isEffectivelyDrawn = (g: FakeGroupRecord): boolean =>
  g.meta.status === 'DRAWN' ||
  (g.meta.status === 'ARCHIVED' && g.meta.preArchiveStatus === 'DRAWN');
const stripItemTimestamps = ({
  createdAt: _c,
  updatedAt: _u,
  ...rest
}: MemWishlistItem): S.WishlistItem => (void [_c, _u], rest);

export class InMemoryWishlistRepository implements WishlistRepository {
  public readonly wishlists = new Map<string, MemWishlistRecord>();
  public callCount = 0;

  public constructor(
    private readonly groupRepo: InMemoryGroupRepository,
    private readonly drawRepo: InMemoryDrawRepository,
  ) {}

  private key = (groupId: string, uid: string): string => `${groupId}:${uid}`;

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
    const ownWishlist: S.OwnWishlist | null =
      ownRec !== undefined && ownRec !== null && ownRec.items.length > 0
        ? {
            ownerUid: ownRec.ownerUid,
            visibility: ownRec.visibility,
            items: ownRec.items.map(stripItemTimestamps),
            updatedAt: ownRec.updatedAt,
          }
        : null;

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
          items: rec.items.map(stripItemTimestamps),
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
  ): Promise<S.OwnWishlist> {
    this.callCount += 1;
    const g = this.groupRepo.groups.get(groupId);
    if (!g) throw E.notFoundError();
    const caller = g.members.get(callerUid);
    if (!caller || !caller.isParticipating) throw E.forbiddenError();
    if (g.meta.status === 'ARCHIVED') throw E.groupArchivedError();

    const existing = this.wishlists.get(this.key(groupId, callerUid));
    const nowIso = now.toISOString();
    if (input.items.length === 0) {
      if (existing === undefined || existing.items.length === 0) {
        throw E.wishlistEmptyNotAllowedError();
      }
      this.wishlists.delete(this.key(groupId, callerUid));
      this.groupRepo.seedWishlistReady(groupId, callerUid, false);
      return ok({
        ownerUid: callerUid,
        visibility: input.visibility,
        items: [],
        updatedAt: nowIso,
      });
    }

    const byId = new Map((existing?.items ?? []).map((i) => [i.id, i]));
    const items: MemWishlistItem[] = input.items.map((item) => {
      const prev = item.id !== undefined ? byId.get(item.id) : undefined;
      const unchanged = prev !== undefined && areWishlistItemContentsEqual(prev, item);
      return {
        id: prev ? prev.id : randomUUID(),
        title: item.title,
        url: item.url,
        notes: item.notes,
        approxPrice: item.approxPrice,
        currency: item.currency,
        photos: prev ? prev.photos : [],
        createdAt: prev ? prev.createdAt : nowIso,
        updatedAt: unchanged ? prev.updatedAt : nowIso,
      };
    });
    const record: MemWishlistRecord = {
      ownerUid: callerUid,
      visibility: input.visibility,
      items,
      updatedAt: nowIso,
    };
    this.wishlists.set(this.key(groupId, callerUid), record);
    this.groupRepo.seedWishlistReady(groupId, callerUid, true);
    return ok({
      ownerUid: callerUid,
      visibility: input.visibility,
      items: items.map(stripItemTimestamps),
      updatedAt: nowIso,
    });
  }
}
