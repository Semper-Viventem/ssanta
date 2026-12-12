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
