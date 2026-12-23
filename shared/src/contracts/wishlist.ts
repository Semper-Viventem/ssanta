import { z } from 'zod';
import * as C from '../domain/constants.js';
import { WishlistVisibilitySchema } from '../domain/enums.js';
import * as V from './group-validation.js';
import { MemberAdminLabelSchema } from './member.js';
import { AvatarUrlSchema } from './profile.js';

const TITLE_ERR = 'errors.wishlistItemTitleInvalid';
const URL_ERR = 'errors.wishlistItemUrlInvalid';
const NOTES_ERR = 'errors.wishlistItemNotesInvalid';
const PRICE_ERR = 'errors.wishlistItemPriceInvalid';
const CURRENCY_ERR = 'errors.wishlistItemCurrencyInvalid';
const PRICE_CURRENCY_ERR = 'errors.wishlistItemPriceCurrencyInvalid';
const DUPLICATE_ID_ERR = 'errors.wishlistDuplicateItemId';
const TOO_MANY_ITEMS_ERR = 'errors.wishlistTooManyItems';
const PHOTO_NOT_FOUND_ERR = 'errors.wishlistPhotoNotFound';
const PHOTO_LIMIT_ERR = 'errors.wishlistPhotoLimitReached';
const PHOTO_DUPLICATE_ID_ERR = 'errors.wishlistPhotoDuplicateId';

const strict = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();
const blankToNull = (v: unknown): unknown => (typeof v === 'string' && v.trim() === '' ? null : v);

export function isValidHttpOrHttpsUrl(value: string): boolean {
  if (C.ASCII_CONTROL_CHAR_PATTERN.test(value)) return false;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > C.MAX_WISHLIST_ITEM_URL_LENGTH) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

export const HttpOrHttpsUrlSchema = z
  .string({ invalid_type_error: URL_ERR })
  .refine((v) => !C.ASCII_CONTROL_CHAR_PATTERN.test(v), URL_ERR)
  .pipe(
    z
      .string()
      .trim()
      .min(1, URL_ERR)
      .max(C.MAX_WISHLIST_ITEM_URL_LENGTH, URL_ERR)
      .refine(isValidHttpOrHttpsUrl, URL_ERR),
  );
export const NullableWishlistUrlSchema = z.preprocess(blankToNull, HttpOrHttpsUrlSchema.nullable());

const WishlistNotesSchema = z
  .string({ invalid_type_error: NOTES_ERR })
  .trim()
  .min(1, NOTES_ERR)
  .max(C.MAX_WISHLIST_ITEM_NOTES_LENGTH, NOTES_ERR);
export const NullableWishlistNotesSchema = z.preprocess(
  blankToNull,
  WishlistNotesSchema.nullable(),
);

export const WishlistApproxPriceSchema = z
  .number({ invalid_type_error: PRICE_ERR })
  .refine(V.isValidBudgetAmount, PRICE_ERR);
export const WishlistCurrencySchema = z
  .string({ invalid_type_error: CURRENCY_ERR })
  .trim()
  .length(C.ISO_CURRENCY_CODE_LENGTH, CURRENCY_ERR)
  .regex(C.ISO_CURRENCY_CODE_PATTERN, CURRENCY_ERR);
export const NullableWishlistCurrencySchema = z.preprocess(
  blankToNull,
  WishlistCurrencySchema.nullable(),
);

export const WishlistPhotoIdSchema = z
  .string({ invalid_type_error: PHOTO_NOT_FOUND_ERR })
  .regex(C.WISHLIST_PHOTO_ID_UUID_V4_PATTERN, PHOTO_NOT_FOUND_ERR);

export const WishlistItemPhotoSchema = strict({
  id: WishlistPhotoIdSchema,
  width: V.PositiveInt.max(C.WISHLIST_PHOTO_MAX_DIMENSION_PX),
  height: V.PositiveInt.max(C.WISHLIST_PHOTO_MAX_DIMENSION_PX),
});

export function buildWishlistPhotoApiPath(
  groupId: string,
  ownerUid: string,
  photoId: string,
): string {
  return `${C.GROUPS_ENDPOINT_PATH}/${encodeURIComponent(groupId)}/wishlists/${encodeURIComponent(ownerUid)}/photos/${encodeURIComponent(photoId)}`;
}

const WishlistItemPhotoIdsSchema = z
  .array(WishlistPhotoIdSchema, { invalid_type_error: PHOTO_NOT_FOUND_ERR })
  .max(C.MAX_WISHLIST_ITEM_PHOTOS, PHOTO_LIMIT_ERR)
  .superRefine((photoIds, ctx) => {
    const seenIds = new Set<string>();
    for (let i = 0; i < photoIds.length; i += 1) {
      const photoId = photoIds[i];
      if (photoId === undefined) continue;
      if (seenIds.has(photoId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: PHOTO_DUPLICATE_ID_ERR,
          path: [i],
        });
      } else {
        seenIds.add(photoId);
      }
    }
  });

export const WishlistItemInputSchema = strict({
  id: V.FirestoreDocIdSchema.optional(),
  title: z
    .string({ required_error: TITLE_ERR, invalid_type_error: TITLE_ERR })
    .trim()
    .min(1, TITLE_ERR)
    .max(C.MAX_WISHLIST_ITEM_TITLE_LENGTH, TITLE_ERR),
  url: NullableWishlistUrlSchema.optional().default(null),
  notes: NullableWishlistNotesSchema.optional().default(null),
  approxPrice: WishlistApproxPriceSchema.nullable().optional().default(null),
  currency: NullableWishlistCurrencySchema.optional().default(null),
  photoIds: WishlistItemPhotoIdsSchema.optional(),
}).refine((item) => !(item.approxPrice === null && item.currency !== null), {
  message: PRICE_CURRENCY_ERR,
  path: ['currency'],
});

export const PutMyWishlistRequestSchema = strict({
  visibility: WishlistVisibilitySchema,
  items: z
    .array(WishlistItemInputSchema)
    .max(C.MAX_WISHLIST_ITEMS, TOO_MANY_ITEMS_ERR)
    .superRefine((items, ctx) => {
      const seenIds = new Set<string>();
      for (let i = 0; i < items.length; i += 1) {
        const id = items[i]?.id;
        if (id === undefined) continue;
        if (seenIds.has(id)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: DUPLICATE_ID_ERR, path: [i, 'id'] });
        } else {
          seenIds.add(id);
        }
      }
    }),
});

export const WishlistItemSchema = strict({
  id: V.NonEmptyId,
  title: z.string().trim().min(1).max(C.MAX_WISHLIST_ITEM_TITLE_LENGTH),
  url: HttpOrHttpsUrlSchema.nullable(),
  notes: WishlistNotesSchema.nullable(),
  approxPrice: WishlistApproxPriceSchema.nullable(),
  currency: WishlistCurrencySchema.nullable(),
  photos: z.array(WishlistItemPhotoSchema).max(C.MAX_WISHLIST_ITEM_PHOTOS),
});
export const OwnWishlistSchema = strict({
  ownerUid: V.NonEmptyId,
  visibility: WishlistVisibilitySchema,
  items: z.array(WishlistItemSchema).max(C.MAX_WISHLIST_ITEMS),
  updatedAt: V.IsoTimestamp,
});
export const WishlistOwnerSummarySchema = strict({
  uid: V.NonEmptyId,
  displayName: z.string().trim().min(1).max(C.MAX_DISPLAY_NAME_LENGTH),
  adminLabel: MemberAdminLabelSchema.nullable(),
  avatarUrl: AvatarUrlSchema.nullable(),
});
export const OtherWishlistSchema = strict({
  owner: WishlistOwnerSummarySchema,
  visibility: WishlistVisibilitySchema,
  isAssignedGiftee: z.boolean(),
  items: z.array(WishlistItemSchema).max(C.MAX_WISHLIST_ITEMS),
  updatedAt: V.IsoTimestamp,
});
export const GetGroupWishlistsResponseSchema = strict({
  ownWishlist: OwnWishlistSchema.nullable(),
  otherWishlists: z.array(OtherWishlistSchema),
});
export const UploadWishlistItemPhotoResponseSchema = strict({
  photo: WishlistItemPhotoSchema,
  wishlist: OwnWishlistSchema,
});
export const DeleteWishlistItemPhotoResponseSchema = strict({
  wishlist: OwnWishlistSchema,
});

export type WishlistPhotoId = z.infer<typeof WishlistPhotoIdSchema>;
export type WishlistItemPhoto = z.infer<typeof WishlistItemPhotoSchema>;
export type WishlistItemInput = z.input<typeof WishlistItemInputSchema>;
export type NormalizedWishlistItemInput = z.output<typeof WishlistItemInputSchema>;
export type PutMyWishlistRequestInput = z.input<typeof PutMyWishlistRequestSchema>;
export type PutMyWishlistRequest = z.output<typeof PutMyWishlistRequestSchema>;
export type WishlistItem = z.infer<typeof WishlistItemSchema>;
export type OwnWishlist = z.infer<typeof OwnWishlistSchema>;
export type WishlistOwnerSummary = z.infer<typeof WishlistOwnerSummarySchema>;
export type OtherWishlist = z.infer<typeof OtherWishlistSchema>;
export type GetGroupWishlistsResponse = z.infer<typeof GetGroupWishlistsResponseSchema>;
export type UploadWishlistItemPhotoResponse = z.infer<typeof UploadWishlistItemPhotoResponseSchema>;
export type DeleteWishlistItemPhotoResponse = z.infer<typeof DeleteWishlistItemPhotoResponseSchema>;
