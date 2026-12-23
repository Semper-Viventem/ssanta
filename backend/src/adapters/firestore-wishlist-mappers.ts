import { randomUUID } from 'node:crypto';
import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import {
  areWishlistItemContentsEqual,
  sortOtherWishlists,
  type ComparableWishlistItem,
} from '../application/wishlist-ordering.js';
import * as M from './firestore-group-mappers.js';

export { areWishlistItemContentsEqual, sortOtherWishlists };

const MS_PER_MINUTE = 60_000;
const INITIAL_DIGEST_CHANGE_COUNT = 1;
const [Str, Ts] = [z.string().min(1), M.FirestoreTimestampIsoSchema];

const StoredWishlistItemSchema = z.object({
  id: Str,
  title: z.string().trim().min(1).max(S.MAX_WISHLIST_ITEM_TITLE_LENGTH),
  url: S.HttpOrHttpsUrlSchema.nullable(),
  notes: z.string().trim().min(1).max(S.MAX_WISHLIST_ITEM_NOTES_LENGTH).nullable(),
  approxPrice: S.WishlistApproxPriceSchema.nullable(),
  currency: S.WishlistCurrencySchema.nullable(),
  createdAt: Ts,
  updatedAt: Ts,
});

const StoredWishlistDocumentSchema = z.object({
  uid: Str,
  groupId: Str,
  visibility: S.WishlistVisibilitySchema,
  items: z.array(StoredWishlistItemSchema).max(S.MAX_WISHLIST_ITEMS),
  updatedAt: Ts,
});

const StoredWishlistDigestSchema = z.object({
  id: Str,
  groupId: Str,
  drawId: Str,
  gifteeUid: Str,
  santaUid: Str,
  status: S.WishlistDigestStatusSchema,
  changeCount: z.number().int().min(1),
  sendAfterAt: Ts,
  sentAt: Ts.nullable(),
  updatedAt: Ts,
});

const StoredUserNotificationPrefsSchema = z.object({
  notificationPrefs: z.object({ wishlistUpdates: z.boolean().optional() }).optional(),
});

const StoredQaThreadSantaSchema = z
  .object({
    status: S.QaThreadDocumentStatusSchema,
    santaUid: Str,
  })
  .passthrough();

export type StoredWishlistItem = z.output<typeof StoredWishlistItemSchema>;
export type StoredWishlistDocument = z.output<typeof StoredWishlistDocumentSchema>;
export type StoredWishlistDigestDocument = z.output<typeof StoredWishlistDigestSchema>;

function parseStored<T>(s: z.ZodType<T, z.ZodTypeDef, unknown>, raw: unknown, label: string): T {
  const res = s.safeParse(raw);
  if (!res.success) throw new Error(`Invalid stored ${label} document`);
  return res.data;
}

export const parseStoredWishlist = (raw: unknown): StoredWishlistDocument =>
  parseStored(StoredWishlistDocumentSchema, raw, 'wishlist');

export const parseStoredWishlistDigest = (raw: unknown): StoredWishlistDigestDocument =>
  parseStored(StoredWishlistDigestSchema, raw, 'wishlist digest');

export function parseActiveQaThreadSanta(raw: unknown): string | null {
  const parsed = parseStored(StoredQaThreadSantaSchema, raw, 'qa thread');
  return parsed.status === 'ACTIVE' ? parsed.santaUid : null;
}

export function isWishlistDigestEnabledForUser(rawUser: unknown): boolean {
  if (rawUser === undefined) return true;
  const parsed = StoredUserNotificationPrefsSchema.safeParse(rawUser);
  if (!parsed.success) return true;
  return parsed.data.notificationPrefs?.wishlistUpdates !== false;
}

export function haveWishlistItemsChanged(
  previous: readonly ComparableWishlistItem[],
  next: readonly ComparableWishlistItem[],
): boolean {
  if (previous.length !== next.length) return true;
  for (let i = 0; i < previous.length; i += 1) {
    const prev = previous[i];
    const curr = next[i];
    if (prev === undefined || curr === undefined || !areWishlistItemContentsEqual(prev, curr)) {
      return true;
    }
  }
  return false;
}

export function mergeWishlistItems(
  existingItems: readonly StoredWishlistItem[],
  incomingItems: readonly S.NormalizedWishlistItemInput[],
  nowIso: string,
): StoredWishlistItem[] {
  const existingById = new Map(existingItems.map((item) => [item.id, item]));
  return incomingItems.map((incoming) => {
    const existing = incoming.id !== undefined ? existingById.get(incoming.id) : undefined;
    if (existing !== undefined) {
      const unchanged = areWishlistItemContentsEqual(existing, incoming);
      return {
        id: existing.id,
        title: incoming.title,
        url: incoming.url,
        notes: incoming.notes,
        approxPrice: incoming.approxPrice,
        currency: incoming.currency,
        createdAt: existing.createdAt,
        updatedAt: unchanged ? existing.updatedAt : nowIso,
      };
    }
    return {
      id: randomUUID(),
      title: incoming.title,
      url: incoming.url,
      notes: incoming.notes,
      approxPrice: incoming.approxPrice,
      currency: incoming.currency,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  });
}

export function toFirestoreWishlistItem(item: StoredWishlistItem): Record<string, unknown> {
  return {
    id: item.id,
    title: item.title,
    url: item.url,
    notes: item.notes,
    approxPrice: item.approxPrice,
    currency: item.currency,
    createdAt: Timestamp.fromDate(new Date(item.createdAt)),
    updatedAt: Timestamp.fromDate(new Date(item.updatedAt)),
  };
}

export function toPublicWishlistItem(item: StoredWishlistItem): S.WishlistItem {
  return {
    id: item.id,
    title: item.title,
    url: item.url,
    notes: item.notes,
    approxPrice: item.approxPrice,
    currency: item.currency,
    photos: [],
  };
}

export function toOwnWishlist(doc: StoredWishlistDocument): S.OwnWishlist {
  return {
    ownerUid: doc.uid,
    visibility: doc.visibility,
    items: doc.items.map(toPublicWishlistItem),
    updatedAt: doc.updatedAt,
  };
}

export function toOtherWishlist(
  doc: StoredWishlistDocument,
  owner: M.StoredMemberDocument,
  isAssignedGiftee: boolean,
): S.OtherWishlist {
  return {
    owner: {
      uid: owner.uid,
      displayName: owner.displayNameSnapshot,
      adminLabel: owner.adminLabel,
      avatarUrl: owner.avatarUrlSnapshot,
    },
    visibility: doc.visibility,
    isAssignedGiftee,
    items: doc.items.map(toPublicWishlistItem),
    updatedAt: doc.updatedAt,
  };
}

export interface DigestUpsertInput {
  readonly groupId: string;
  readonly drawId: string;
  readonly gifteeUid: string;
  readonly santaUid: string;
  readonly existingDigest: StoredWishlistDigestDocument | null;
  readonly now: Date;
}

export function buildWishlistDigestRecord(input: DigestUpsertInput): Record<string, unknown> {
  const { groupId, drawId, gifteeUid, santaUid, existingDigest, now } = input;
  const changeCount =
    existingDigest !== null && existingDigest.status === 'PENDING'
      ? existingDigest.changeCount + 1
      : INITIAL_DIGEST_CHANGE_COUNT;
  const sendAfterMs = now.getTime() + S.WISHLIST_DIGEST_DEBOUNCE_MINUTES * MS_PER_MINUTE;
  return {
    id: `${drawId}_${gifteeUid}`,
    groupId,
    drawId,
    gifteeUid,
    santaUid,
    status: 'PENDING',
    changeCount,
    sendAfterAt: Timestamp.fromDate(new Date(sendAfterMs)),
    sentAt: null,
    updatedAt: Timestamp.fromDate(now),
  };
}
