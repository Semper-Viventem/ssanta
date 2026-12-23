import { randomUUID } from 'node:crypto';
import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import * as E from '../application/app-error.js';
import {
  areWishlistItemContentsEqual,
  sortOtherWishlists,
  type ComparableWishlistItem,
} from '../application/wishlist-ordering.js';
import * as M from './firestore-group-mappers.js';

export { areWishlistItemContentsEqual, sortOtherWishlists };

const MS_PER_MINUTE = 60_000;
const INITIAL_DIGEST_CHANGE_COUNT = 1;
const MIN_PHOTO_PX = 1;
const [Str, Ts] = [z.string().min(1), M.FirestoreTimestampIsoSchema];

const StoredWishlistItemPhotoSchema = z.object({
  id: S.WishlistPhotoIdSchema,
  storagePath: Str,
  width: z.number().int().min(MIN_PHOTO_PX).max(S.WISHLIST_PHOTO_MAX_DIMENSION_PX),
  height: z.number().int().min(MIN_PHOTO_PX).max(S.WISHLIST_PHOTO_MAX_DIMENSION_PX),
  createdAt: Ts,
});

const StoredWishlistItemSchema = z.object({
  id: Str,
  title: z.string().trim().min(1).max(S.MAX_WISHLIST_ITEM_TITLE_LENGTH),
  url: S.HttpOrHttpsUrlSchema.nullable(),
  notes: z.string().trim().min(1).max(S.MAX_WISHLIST_ITEM_NOTES_LENGTH).nullable(),
  approxPrice: S.WishlistApproxPriceSchema.nullable(),
  currency: S.WishlistCurrencySchema.nullable(),
  photos: z
    .array(StoredWishlistItemPhotoSchema)
    .max(S.MAX_WISHLIST_ITEM_PHOTOS)
    .optional()
    .default([]),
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

export type StoredWishlistItemPhoto = z.output<typeof StoredWishlistItemPhotoSchema>;
export type StoredWishlistItem = z.output<typeof StoredWishlistItemSchema>;
export type StoredWishlistDocument = z.output<typeof StoredWishlistDocumentSchema>;
export type StoredWishlistDigestDocument = z.output<typeof StoredWishlistDigestSchema>;
export interface MergeWishlistItemsResult {
  readonly items: readonly StoredWishlistItem[];
  readonly changed: boolean;
  readonly removedPhotoStoragePaths: readonly string[];
}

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

export const collectWishlistPhotoStoragePaths = (items: readonly StoredWishlistItem[]): string[] =>
  items.flatMap((item) => item.photos.map((photo) => photo.storagePath));

function resolveMergedItemPhotos(
  existing: StoredWishlistItem | undefined,
  photoIds: readonly string[] | undefined,
): StoredWishlistItemPhoto[] {
  if (existing === undefined) {
    if (photoIds !== undefined && photoIds.length > 0) {
      throw E.validationError('errors.wishlistPhotoNotFound');
    }
    return [];
  }
  if (photoIds === undefined) return [...existing.photos];
  const byId = new Map(existing.photos.map((photo) => [photo.id, photo]));
  return photoIds.map((id) => {
    const found = byId.get(id);
    if (found === undefined) throw E.validationError('errors.wishlistPhotoNotFound');
    return found;
  });
}

export function mergeWishlistItems(
  existingItems: readonly StoredWishlistItem[],
  incomingItems: readonly S.NormalizedWishlistItemInput[],
  nowIso: string,
): MergeWishlistItemsResult {
  const existingById = new Map(existingItems.map((item) => [item.id, item]));
  const items: StoredWishlistItem[] = incomingItems.map((incoming) => {
    const existing = incoming.id !== undefined ? existingById.get(incoming.id) : undefined;
    const photos = resolveMergedItemPhotos(existing, incoming.photoIds);
    const unchanged =
      existing !== undefined && areWishlistItemContentsEqual(existing, { ...incoming, photos });
    return {
      id: existing ? existing.id : randomUUID(),
      title: incoming.title,
      url: incoming.url,
      notes: incoming.notes,
      approxPrice: incoming.approxPrice,
      currency: incoming.currency,
      photos,
      createdAt: existing ? existing.createdAt : nowIso,
      updatedAt: unchanged ? existing.updatedAt : nowIso,
    };
  });
  const retained = new Set(items.flatMap((item) => item.photos.map((p) => p.id)));
  const removedPhotoStoragePaths = existingItems.flatMap((item) =>
    item.photos.filter((p) => !retained.has(p.id)).map((p) => p.storagePath),
  );
  return {
    items,
    changed: haveWishlistItemsChanged(existingItems, items),
    removedPhotoStoragePaths,
  };
}

export const toPublicWishlistPhoto = (p: StoredWishlistItemPhoto): S.WishlistItemPhoto => ({
  id: p.id,
  width: p.width,
  height: p.height,
});

export function toFirestoreWishlistItem(item: StoredWishlistItem): Record<string, unknown> {
  return {
    id: item.id,
    title: item.title,
    url: item.url,
    notes: item.notes,
    approxPrice: item.approxPrice,
    currency: item.currency,
    photos: item.photos.map((p) => ({
      id: p.id,
      storagePath: p.storagePath,
      width: p.width,
      height: p.height,
      createdAt: Timestamp.fromDate(new Date(p.createdAt)),
    })),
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
    photos: item.photos.map(toPublicWishlistPhoto),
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
