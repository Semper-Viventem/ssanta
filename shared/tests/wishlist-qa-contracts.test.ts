import { describe, expect, it } from 'vitest';
import * as shared from '../src/index.js';

const ISO_TS = '2026-12-07T20:10:00.000Z';
type ParseRes = { success: boolean; error?: { issues: readonly { message: string }[] } };
const firstErr = (res: ParseRes) => (res.success ? undefined : res.error?.issues[0]?.message);

describe('M4 constants, enums, and i18n keys', () => {
  it('exports wishlist/Q&A bounds, rate limits, enums, and required i18n keys', () => {
    expect([
      shared.MAX_WISHLIST_ITEM_TITLE_LENGTH,
      shared.MAX_WISHLIST_ITEM_URL_LENGTH,
      shared.MAX_QA_CURSOR_LENGTH,
      shared.QA_MESSAGE_RATE_LIMIT_MAX,
      shared.QA_MESSAGE_RATE_LIMIT_WINDOW_MS,
    ]).toEqual([160, 2048, 256, 30, 600_000]);
    expect(shared.QA_PARTICIPANT_ROLES).toEqual(['SANTA', 'GIFTEE']);
    expect(shared.QA_THREAD_DOCUMENT_STATUSES).toEqual(['ACTIVE', 'ARCHIVED']);
    expect(shared.QA_THREAD_STATUSES).toEqual(['ACTIVE', 'PAUSED', 'ARCHIVED']);
    expect(shared.WISHLIST_DIGEST_STATUSES).toEqual(['PENDING', 'SENT', 'CANCELLED']);
    const keys = [
      'qa.yourSecretSanta',
      'assignment.wishlistItemsCount',
      'assignment.wishlistEmptySummary',
      'errors.wishlistTooManyItems',
      'errors.wishlistItemTitleInvalid',
      'errors.wishlistItemUrlInvalid',
      'errors.wishlistItemNotesInvalid',
      'errors.wishlistItemPriceInvalid',
      'errors.wishlistItemCurrencyInvalid',
      'errors.wishlistItemPriceCurrencyInvalid',
      'errors.wishlistDuplicateItemId',
      'errors.qaMessageBodyInvalid',
      'errors.qaThreadPaused',
      'errors.invalidPaginationCursor',
    ];
    for (const k of keys) expect(shared.I18nMessageKeySchema.safeParse(k).success).toBe(true);
  });
});

describe('isValidHttpOrHttpsUrl', () => {
  it('accepts valid http(s) URLs up to 2048 chars and rejects unsafe schemes or control chars', () => {
    const prefix = 'https://example.com/';
    const maxUrl = `${prefix}${'a'.repeat(shared.MAX_WISHLIST_ITEM_URL_LENGTH - prefix.length)}`;
    const valid = [
      'https://example.com/kettle?color=black#top',
      'http://shop.example.org:8080/item',
      '  https://example.com/item  ',
      maxUrl,
    ];
    for (const u of valid) expect(shared.isValidHttpOrHttpsUrl(u)).toBe(true);
    const bad = [
      '',
      '   ',
      `${maxUrl}x`,
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'ftp://example.com/file',
      '/relative/path',
      'example.com/item',
      'https://',
      'https://example.com/item\n',
      '\thttps://example.com/item',
      'https://example.com/\x00item',
    ];
    for (const u of bad) expect(shared.isValidHttpOrHttpsUrl(u)).toBe(false);
  });
});

describe('Wishlist schemas', () => {
  it('normalizes blanks, enforces 0..50 items, duplicate IDs, field bounds, and price/currency', () => {
    const put = (payload: unknown) => shared.PutMyWishlistRequestSchema.safeParse(payload);
    const parsed = shared.PutMyWishlistRequestSchema.parse({
      visibility: 'SANTA_ONLY',
      items: [
        { title: '  Coffee kettle  ', url: '   ', notes: '  ', approxPrice: 45, currency: '   ' },
        { title: 'Wool scarf' },
      ],
    });
    expect(parsed.items).toEqual([
      { title: 'Coffee kettle', url: null, notes: null, approxPrice: 45, currency: null },
      { title: 'Wool scarf', url: null, notes: null, approxPrice: null, currency: null },
    ]);

    const fifty = Array.from({ length: 50 }, (_, i) => ({ title: `Item ${i + 1}` }));
    expect(put({ visibility: 'EVERYONE', items: [] }).success).toBe(true);
    expect(put({ visibility: 'EVERYONE', items: fifty }).success).toBe(true);
    expect(firstErr(put({ visibility: 'EVERYONE', items: [...fifty, { title: 'X' }] }))).toBe(
      'errors.wishlistTooManyItems',
    );
    expect(
      firstErr(
        put({
          visibility: 'SANTA_ONLY',
          items: [
            { id: 'itm_1', title: 'One' },
            { id: 'itm_1', title: 'Two' },
          ],
        }),
      ),
    ).toBe('errors.wishlistDuplicateItemId');

    const badItems: readonly [Record<string, unknown>, string][] = [
      [{ title: '   ' }, 'errors.wishlistItemTitleInvalid'],
      [{ title: 'a'.repeat(161) }, 'errors.wishlistItemTitleInvalid'],
      [{ title: 'Book', url: 'javascript:alert(1)' }, 'errors.wishlistItemUrlInvalid'],
      [{ title: 'Book', notes: 'n'.repeat(1001) }, 'errors.wishlistItemNotesInvalid'],
      [{ title: 'Book', approxPrice: 0 }, 'errors.wishlistItemPriceInvalid'],
      [{ title: 'Book', approxPrice: 12.345 }, 'errors.wishlistItemPriceInvalid'],
      [{ title: 'Book', approxPrice: 20, currency: 'usd' }, 'errors.wishlistItemCurrencyInvalid'],
      [
        { title: 'Book', approxPrice: null, currency: 'USD' },
        'errors.wishlistItemPriceCurrencyInvalid',
      ],
    ];
    for (const [item, key] of badItems) {
      expect(firstErr(put({ visibility: 'SANTA_ONLY', items: [item] }))).toBe(key);
    }
  });
});

describe('Wishlist strict response DTOs', () => {
  it('strictly rejects purchase-claiming and unknown fields on request and response DTOs', () => {
    expect(
      shared.PutMyWishlistRequestSchema.safeParse({
        visibility: 'SANTA_ONLY',
        items: [{ title: 'Scarf', claimedBy: 'usr_bob', isPurchased: true }],
      }).success,
    ).toBe(false);
    const item = {
      id: 'itm_1',
      title: 'Kettle',
      url: 'https://example.com/kettle',
      notes: 'Matte black',
      approxPrice: 45,
      currency: 'USD',
      photos: [],
    };
    const other = {
      owner: { uid: 'usr_carol', displayName: 'Carol', adminLabel: null, avatarUrl: null },
      visibility: 'EVERYONE',
      isAssignedGiftee: true,
      items: [],
      updatedAt: ISO_TS,
    };
    const valid = {
      ownWishlist: {
        ownerUid: 'usr_alice',
        visibility: 'SANTA_ONLY',
        items: [item],
        updatedAt: ISO_TS,
      },
      otherWishlists: [other],
    };
    expect(shared.GetGroupWishlistsResponseSchema.safeParse(valid).success).toBe(true);
    expect(
      shared.GetGroupWishlistsResponseSchema.safeParse({
        ...valid,
        otherWishlists: [{ ...other, santaUid: 'usr_alice' }],
      }).success,
    ).toBe(false);
  });
});

describe('Q&A request, query, and secrecy schemas', () => {
  it('validates thread params, strict base-10 limit/cursor query, and SendQaMessageRequest', () => {
    const parseQuery = (q: unknown) => shared.ListQaMessagesQuerySchema.safeParse(q);
    const parseSend = (b: unknown) => shared.SendQaMessageRequestSchema.safeParse(b);
    expect(
      shared.GroupQaThreadParamsSchema.safeParse({ groupId: 'grp_1', threadId: 'thr_1' }).success,
    ).toBe(true);
    expect(
      shared.GroupQaThreadParamsSchema.safeParse({ groupId: 'grp_1', threadId: '__bad__' }).success,
    ).toBe(false);
    expect(shared.ListQaMessagesQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(shared.ListQaMessagesQuerySchema.parse({ limit: '1', cursor: 'abc_123-XYZ' })).toEqual({
      limit: 1,
      cursor: 'abc_123-XYZ',
    });
    expect(shared.ListQaMessagesQuerySchema.parse({ limit: 100 })).toEqual({ limit: 100 });
    const badLimits = [
      '0x10',
      '1e1',
      '10.0',
      '01',
      '',
      '  ',
      '0',
      '101',
      0,
      -5,
      101,
      10.5,
      true,
      null,
    ];
    for (const limit of badLimits) expect(parseQuery({ limit }).success).toBe(false);
    for (const cursor of ['', '   ', 'bad=pad', 'bad/slash', 'bad+plus', 'a'.repeat(257), 'ok\n']) {
      expect(firstErr(parseQuery({ cursor }))).toBe('errors.invalidPaginationCursor');
    }
    expect(shared.SendQaMessageRequestSchema.parse({ body: '  Coffee or tea?  ' })).toEqual({
      body: 'Coffee or tea?',
    });
    expect(firstErr(parseSend({ body: '   ' }))).toBe('errors.qaMessageBodyInvalid');
    expect(firstErr(parseSend({ body: 'x'.repeat(2001) }))).toBe('errors.qaMessageBodyInvalid');
    for (const k of ['senderRole', 'santaUid', 'gifteeUid', 'recipientUid']) {
      expect(parseSend({ body: 'Hi', [k]: 'SANTA' }).success).toBe(false);
    }
  });
});

describe('Q&A secrecy response DTOs', () => {
  it('enforces zero Santa identity fields in GifteeQaThreadSummarySchema and QaMessageSchema', () => {
    const asGiftee = {
      threadId: 'thr_g',
      role: 'GIFTEE',
      counterpartAliasKey: 'qa.yourSecretSanta',
      status: 'ACTIVE',
      lastMessageAt: null,
    };
    const validThreads = {
      asSanta: {
        threadId: 'thr_s',
        role: 'SANTA',
        giftee: { uid: 'usr_carol', displayName: 'Carol', adminLabel: null, avatarUrl: null },
        status: 'ACTIVE',
        lastMessageAt: ISO_TS,
      },
      asGiftee,
    };
    expect(shared.ListQaThreadsResponseSchema.safeParse(validThreads).success).toBe(true);
    expect(
      shared.ListQaThreadsResponseSchema.safeParse({ asSanta: null, asGiftee: null }).success,
    ).toBe(true);
    for (const k of ['santaUid', 'uid', 'displayName', 'adminLabel', 'email', 'avatarUrl']) {
      expect(shared.GifteeQaThreadSummarySchema.safeParse({ ...asGiftee, [k]: 'x' }).success).toBe(
        false,
      );
    }
    const msg = {
      id: 'm1',
      senderRole: 'SANTA',
      isOwnMessage: false,
      body: 'Dark roast?',
      createdAt: ISO_TS,
    };
    expect(shared.SendQaMessageResponseSchema.safeParse(msg).success).toBe(true);
    expect(
      shared.ListQaMessagesResponseSchema.safeParse({
        threadId: 'thr_g',
        viewerRole: 'GIFTEE',
        status: 'ACTIVE',
        messages: [msg],
        nextCursor: 'cursor_1',
      }).success,
    ).toBe(true);
    for (const k of ['senderUid', 'santaUid', 'gifteeUid', 'displayName', 'email']) {
      expect(shared.QaMessageSchema.safeParse({ ...msg, [k]: 'x' }).success).toBe(false);
    }
  });
});

const mkUuidV4 = (index: number): string =>
  `550e8400-e29b-41d4-a716-${String(index).padStart(12, '0')}`;

describe('Feature 011 wishlist photo constants, i18n keys, and URL helper', () => {
  it('exports wishlist photo bounds, MIME allowlist, rate limits, and all en/ru i18n keys', () => {
    expect([
      shared.MAX_WISHLIST_ITEM_PHOTOS,
      shared.MAX_WISHLIST_PHOTO_UPLOAD_BYTES,
      shared.WISHLIST_PHOTO_MAX_INPUT_PIXELS,
      shared.WISHLIST_PHOTO_MAX_DIMENSION_PX,
      shared.WISHLIST_PHOTO_OUTPUT_WEBP_QUALITY,
      shared.WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_MAX,
      shared.WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_WINDOW_MS,
    ]).toEqual([10, 10 * 1024 * 1024, 25_000_000, 1600, 80, 60, 600_000]);
    expect(shared.WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
    const keys = [
      'wishlists.photosLabel',
      'wishlists.photosAddButton',
      'wishlists.photosCount',
      'wishlists.photosUploadHint',
      'wishlists.photosLimitReached',
      'wishlists.photosUploadingProgress',
      'wishlists.photoRemoveAriaLabel',
      'wishlists.photoOpenGalleryAriaLabel',
      'wishlists.photoThumbAlt',
      'wishlists.photoLoadError',
      'wishlists.photoPartialUploadNotice',
      'wishlists.galleryDialogAriaLabel',
      'wishlists.galleryCounter',
      'wishlists.galleryPrevButton',
      'wishlists.galleryNextButton',
      'wishlists.gallerySaveButton',
      'wishlists.galleryCloseButton',
      'wishlists.galleryThumbnailAriaLabel',
      'wishlists.galleryLoading',
      'errors.wishlistPhotoTooLarge',
      'errors.wishlistPhotoUnsupportedType',
      'errors.wishlistPhotoInvalidImage',
      'errors.wishlistPhotoLimitReached',
      'errors.wishlistPhotoNotFound',
      'errors.wishlistPhotoDuplicateId',
      'errors.wishlistPhotoStorageNotConfigured',
    ];
    for (const k of keys) expect(shared.I18nMessageKeySchema.safeParse(k).success).toBe(true);
  });

  it('builds URL-encoded wishlist photo API paths cleanly', () => {
    const photoId = mkUuidV4(1);
    expect(shared.buildWishlistPhotoApiPath('grp_1', 'usr_alice', photoId)).toBe(
      `/api/v1/groups/grp_1/wishlists/usr_alice/photos/${photoId}`,
    );
    expect(shared.buildWishlistPhotoApiPath('grp/1 2', 'usr?a#b', 'id%2F+1')).toBe(
      '/api/v1/groups/grp%2F1%202/wishlists/usr%3Fa%23b/photos/id%252F%2B1',
    );
  });
});

describe('Feature 011 wishlist photo ID and item photo schemas', () => {
  it('validates strict untrimmed lowercase UUIDv4 photo IDs and WishlistItemPhotoSchema', () => {
    const validIds = [
      mkUuidV4(1),
      '11111111-2222-4333-8444-555555555555',
      'abcdef01-2345-4678-b9ab-cdef01234567',
    ];
    for (const id of validIds) {
      expect(shared.WishlistPhotoIdSchema.safeParse(id).success).toBe(true);
    }
    const invalidIds: readonly unknown[] = [
      '',
      ` ${mkUuidV4(1)}`,
      `${mkUuidV4(1)} `,
      mkUuidV4(1).toUpperCase(),
      '550e8400-e29b-11d4-a716-446655440000',
      '550e8400-e29b-41d4-0716-446655440000',
      '../etc/passwd',
      123,
      null,
    ];
    for (const bad of invalidIds) {
      expect(firstErr(shared.WishlistPhotoIdSchema.safeParse(bad))).toBe(
        'errors.wishlistPhotoNotFound',
      );
    }

    const validPhoto = { id: mkUuidV4(1), width: 1600, height: 1200 };
    expect(shared.WishlistItemPhotoSchema.safeParse(validPhoto).success).toBe(true);
    expect(
      shared.WishlistItemPhotoSchema.safeParse({ id: mkUuidV4(2), width: 1, height: 1 }).success,
    ).toBe(true);
    for (const badPhoto of [
      { ...validPhoto, width: 0 },
      { ...validPhoto, height: 0 },
      { ...validPhoto, width: 1601 },
      { ...validPhoto, height: 1601 },
      { ...validPhoto, width: 100.5 },
      { ...validPhoto, storagePath: 'wishlist-photos/g/u/p.webp' },
      { ...validPhoto, createdAt: ISO_TS },
    ]) {
      expect(shared.WishlistItemPhotoSchema.safeParse(badPhoto).success).toBe(false);
    }
  });
});

describe('Feature 011 wishlist photo list, photoIds, and upload/delete DTOs', () => {
  it('validates WishlistItemSchema.photos, WishlistItemInputSchema.photoIds, and upload/delete DTOs', () => {
    const tenIds = Array.from({ length: 10 }, (_, i) => mkUuidV4(i + 1));
    const tenPhotos = tenIds.map((id) => ({ id, width: 800, height: 600 }));
    const baseItem = {
      id: 'itm_1',
      title: 'Kettle',
      url: null,
      notes: null,
      approxPrice: null,
      currency: null,
    };

    expect(shared.WishlistItemSchema.safeParse({ ...baseItem, photos: [] }).success).toBe(true);
    expect(shared.WishlistItemSchema.safeParse({ ...baseItem, photos: tenPhotos }).success).toBe(
      true,
    );
    expect(shared.WishlistItemSchema.safeParse(baseItem).success).toBe(false);
    expect(
      shared.WishlistItemSchema.safeParse({
        ...baseItem,
        photos: [...tenPhotos, { id: mkUuidV4(11), width: 800, height: 600 }],
      }).success,
    ).toBe(false);

    const parsedWithoutIds = shared.WishlistItemInputSchema.parse({ title: 'Kettle' });
    expect(parsedWithoutIds.photoIds).toBeUndefined();
    expect(
      shared.WishlistItemInputSchema.safeParse({ title: 'Kettle', photoIds: [] }).success,
    ).toBe(true);
    expect(
      shared.WishlistItemInputSchema.safeParse({ title: 'Kettle', photoIds: tenIds }).success,
    ).toBe(true);
    expect(
      firstErr(
        shared.WishlistItemInputSchema.safeParse({
          title: 'Kettle',
          photoIds: [...tenIds, mkUuidV4(11)],
        }),
      ),
    ).toBe('errors.wishlistPhotoLimitReached');
    expect(
      firstErr(
        shared.WishlistItemInputSchema.safeParse({
          title: 'Kettle',
          photoIds: [mkUuidV4(1), mkUuidV4(2), mkUuidV4(1)],
        }),
      ),
    ).toBe('errors.wishlistPhotoDuplicateId');
    for (const badPhotoId of [mkUuidV4(1).toUpperCase(), ` ${mkUuidV4(1)}`, 'not-a-uuid']) {
      expect(
        firstErr(
          shared.WishlistItemInputSchema.safeParse({
            title: 'Kettle',
            photoIds: [badPhotoId],
          }),
        ),
      ).toBe('errors.wishlistPhotoNotFound');
    }

    const ownWishlist = {
      ownerUid: 'usr_alice',
      visibility: 'SANTA_ONLY',
      items: [{ ...baseItem, photos: [tenPhotos[0]] }],
      updatedAt: ISO_TS,
    };
    expect(
      shared.UploadWishlistItemPhotoResponseSchema.safeParse({
        photo: tenPhotos[0],
        wishlist: ownWishlist,
      }).success,
    ).toBe(true);
    expect(
      shared.UploadWishlistItemPhotoResponseSchema.safeParse({
        photo: tenPhotos[0],
        wishlist: ownWishlist,
        storagePath: 'wishlist-photos/g/u/p.webp',
      }).success,
    ).toBe(false);
    expect(
      shared.DeleteWishlistItemPhotoResponseSchema.safeParse({ wishlist: ownWishlist }).success,
    ).toBe(true);
    expect(
      shared.DeleteWishlistItemPhotoResponseSchema.safeParse({
        wishlist: ownWishlist,
        deletedId: mkUuidV4(1),
      }).success,
    ).toBe(false);
  });
});
