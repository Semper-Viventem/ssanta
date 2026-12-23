import * as S from '@ssanta/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGroupsApiClient } from '../src/adapters/groups-client';
import {
  WISHLIST_PHOTO_FETCH_TIMEOUT_MS,
  WISHLIST_PHOTO_UPLOAD_TIMEOUT_MS,
} from '../src/adapters/http-client';
import { formatWishlistPrice } from '../src/state/formatters';

const TS = '2026-12-14T12:00:00.000Z';
const TOKEN = async () => 'jwt-token';
const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const ITEM: S.WishlistItem = {
  id: 'itm_1',
  title: 'Pour-over kettle',
  url: 'https://shop.example/kettle',
  notes: 'Matte black',
  approxPrice: 45.5,
  currency: 'USD',
  photos: [],
};
const OWN: S.OwnWishlist = {
  ownerUid: 'u_a',
  visibility: 'SANTA_ONLY',
  items: [ITEM],
  updatedAt: TS,
};
const WISHLISTS: S.GetGroupWishlistsResponse = {
  ownWishlist: OWN,
  otherWishlists: [
    {
      owner: { uid: 'u_b', displayName: 'Bob', adminLabel: null, avatarUrl: null },
      visibility: 'SANTA_ONLY',
      isAssignedGiftee: true,
      items: [ITEM],
      updatedAt: TS,
    },
  ],
};
const THREADS: S.ListQaThreadsResponse = {
  asSanta: {
    threadId: 'thr_s',
    role: 'SANTA',
    giftee: { uid: 'u_b', displayName: 'Bob', adminLabel: null, avatarUrl: null },
    status: 'ACTIVE',
    lastMessageAt: TS,
  },
  asGiftee: {
    threadId: 'thr_g',
    role: 'GIFTEE',
    counterpartAliasKey: 'qa.yourSecretSanta',
    status: 'ACTIVE',
    lastMessageAt: null,
  },
};
const MSG: S.QaMessage = {
  id: 'msg_1',
  senderRole: 'SANTA',
  isOwnMessage: true,
  body: 'What coffee roast do you like?',
  createdAt: TS,
};
const MSG_PAGE: S.ListQaMessagesResponse = {
  threadId: 'thr_s',
  viewerRole: 'SANTA',
  status: 'ACTIVE',
  messages: [MSG],
  nextCursor: 'cur_2',
};

function makeRecorder(responses: readonly Response[]) {
  let idx = 0;
  const calls: Array<{ readonly url: string; readonly init: RequestInit | undefined }> = [];
  const fetcher: typeof fetch = vi.fn(async (input, init) => {
    calls.push({ url: typeof input === 'string' ? input : String(input), init });
    const res = responses[idx++];
    if (!res) throw new Error('Unexpected fetch call');
    return res;
  });
  return { fetcher, calls };
}

describe('GroupsApiClient M4 wishlist & Q&A endpoints', () => {
  it('calls all 5 M4 endpoints with exact HTTP methods, encoding, query params, and AbortSignal', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const { fetcher, calls } = makeRecorder([
      jsonRes(WISHLISTS),
      jsonRes(OWN),
      jsonRes(THREADS),
      jsonRes(MSG_PAGE),
      jsonRes(MSG_PAGE),
      jsonRes(MSG, 201),
    ]);
    const api = createGroupsApiClient(TOKEN, fetcher);
    const [gid, tid] = ['grp/m4 1', 'thr/a+b'];
    const gUrl = `${S.GROUPS_ENDPOINT_PATH}/${encodeURIComponent(gid)}`;
    const tUrl = `${gUrl}/qa/threads/${encodeURIComponent(tid)}/messages`;
    const putBody: S.PutMyWishlistRequestInput = {
      visibility: 'SANTA_ONLY',
      items: [
        { title: 'Kettle', url: 'https://shop.example/k', approxPrice: 45.5, currency: 'USD' },
      ],
    };

    expect(await api.getGroupWishlists(gid, ctrl.signal)).toEqual(WISHLISTS);
    expect(await api.putMyWishlist(gid, putBody)).toEqual(OWN);
    expect(await api.listQaThreads(gid, ctrl.signal)).toEqual(THREADS);
    expect(await api.listQaMessages(gid, tid)).toEqual(MSG_PAGE);
    expect(await api.listQaMessages(gid, tid, { limit: 25, cursor: 'cur_1' })).toEqual(MSG_PAGE);
    expect(await api.sendQaMessage(gid, tid, { body: 'Hello!' })).toEqual(MSG);

    expect(calls.map((c) => [c.init?.method, c.url, c.init?.body])).toEqual([
      ['GET', `${gUrl}/wishlists`, undefined],
      ['PUT', `${gUrl}/wishlists/me`, JSON.stringify(putBody)],
      ['GET', `${gUrl}/qa/threads`, undefined],
      ['GET', tUrl, undefined],
      ['GET', `${tUrl}?limit=25&cursor=cur_1`, undefined],
      ['POST', tUrl, JSON.stringify({ body: 'Hello!' })],
    ]);
    expect([calls[0]?.init?.signal?.aborted, calls[2]?.init?.signal?.aborted]).toEqual([
      true,
      true,
    ]);
    expect(calls[1]?.init?.headers).toHaveProperty('Content-Type', 'application/json');
    expect(calls[5]?.init?.headers).toHaveProperty('Content-Type', 'application/json');
  });

  it('rejects strict-schema violations such as leaked santaUid in Q&A responses', async () => {
    const leakedThread = {
      ...THREADS,
      asGiftee: { ...THREADS.asGiftee!, santaUid: 'u_secret' },
    };
    const leakedMsg = { ...MSG, senderUid: 'u_secret' };
    const { fetcher } = makeRecorder([jsonRes(leakedThread), jsonRes(leakedMsg, 201)]);
    const api = createGroupsApiClient(TOKEN, fetcher);

    await expect(api.listQaThreads('g1')).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      messageKey: 'common.unexpectedError',
    });
    await expect(api.sendQaMessage('g1', 'thr_g', { body: 'Hi' })).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      messageKey: 'common.unexpectedError',
    });
  });

  it('calls POST /groups/:groupId/wishlists/reminders with empty JSON body, AbortSignal, and strict schema validation', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const okRes: S.SendWishlistRemindersResponse = {
      attemptedCount: 3,
      sentCount: 2,
      failedCount: 1,
      lastSentAt: TS,
      nextAvailableAt: '2026-12-15T12:00:00.000Z',
    };
    const badRes = { ...okRes, extraLeakedField: 'nope' };
    const { fetcher, calls } = makeRecorder([jsonRes(okRes), jsonRes(badRes)]);
    const api = createGroupsApiClient(TOKEN, fetcher);
    const gid = 'grp/rem 1';
    const expectedUrl = `${S.GROUPS_ENDPOINT_PATH}/${encodeURIComponent(gid)}/wishlists/reminders`;

    expect(await api.sendWishlistReminders(gid, ctrl.signal)).toEqual(okRes);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.url).toBe(expectedUrl);
    expect(calls[0]?.init?.body).toBe('{}');
    expect(calls[0]?.init?.headers).toHaveProperty('Content-Type', 'application/json');
    expect(calls[0]?.init?.signal?.aborted).toBe(true);

    await expect(api.sendWishlistReminders(gid)).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      messageKey: 'common.unexpectedError',
    });
  });
});

const PHOTO_SAMPLE: S.WishlistItemPhoto = {
  id: '123e4567-e89b-42d3-a456-426614174000',
  width: 1200,
  height: 900,
};
const OWN_WITH_PHOTO: S.OwnWishlist = {
  ...OWN,
  items: [{ ...ITEM, photos: [PHOTO_SAMPLE] }],
};

describe('GroupsApiClient Feature 011 wishlist photo endpoints', () => {
  it('calls POST/DELETE/GET wishlist photo endpoints with headers, encoding, and strict schema validation', async () => {
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'gift.jpg', { type: 'image/jpeg' });
    const webpRes = new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), {
      status: 200,
      headers: { 'Content-Type': 'image/webp' },
    });
    const leaked = {
      photo: { ...PHOTO_SAMPLE, storagePath: 'wishlist-photos/g/u/p.webp' },
      wishlist: OWN_WITH_PHOTO,
    };
    const { fetcher, calls } = makeRecorder([
      jsonRes({ photo: PHOTO_SAMPLE, wishlist: OWN_WITH_PHOTO }, 201),
      jsonRes({ wishlist: OWN }, 200),
      webpRes,
      jsonRes(leaked, 201),
    ]);
    const api = createGroupsApiClient(TOKEN, fetcher, () => 'ru');
    const [gid, iid, uid] = ['grp/1', 'itm/1', 'u/a'];

    expect(await api.uploadWishlistItemPhoto(gid, iid, file)).toEqual({
      photo: PHOTO_SAMPLE,
      wishlist: OWN_WITH_PHOTO,
    });
    expect(await api.deleteWishlistItemPhoto(gid, iid, PHOTO_SAMPLE.id)).toEqual({ wishlist: OWN });
    const blob = await api.fetchWishlistItemPhotoBlob(gid, uid, PHOTO_SAMPLE.id);
    expect(blob.size).toBe(4);
    expect(blob.type).toBe('image/webp');
    expect(typeof blob.arrayBuffer).toBe('function');
    await expect(api.uploadWishlistItemPhoto(gid, iid, file)).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      messageKey: 'common.unexpectedError',
    });

    const gUrl = `${S.GROUPS_ENDPOINT_PATH}/${encodeURIComponent(gid)}`;
    expect(calls[0]?.url).toBe(`${gUrl}/wishlists/me/items/${encodeURIComponent(iid)}/photos`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body).toBe(file);
    expect(calls[0]?.init?.headers).toMatchObject({
      Accept: 'application/json',
      Authorization: 'Bearer jwt-token',
      'Accept-Language': 'ru',
      'Content-Type': 'image/jpeg',
    });
    expect(calls[1]?.url).toBe(
      `${gUrl}/wishlists/me/items/${encodeURIComponent(iid)}/photos/${PHOTO_SAMPLE.id}`,
    );
    expect(calls[1]?.init?.method).toBe('DELETE');
    expect(calls[2]?.url).toBe(S.buildWishlistPhotoApiPath(gid, uid, PHOTO_SAMPLE.id));
    expect(calls[2]?.init?.method).toBe('GET');
    expect(calls[2]?.init?.headers).toMatchObject({
      Accept: 'image/webp',
      Authorization: 'Bearer jwt-token',
    });
  });
});

describe('GroupsApiClient Feature 011 wishlist photo timeouts & errors', () => {
  afterEach(() => vi.useRealTimers());

  it('enforces upload/fetch timeouts and maps photo API error envelopes', async () => {
    const errRes = jsonRes({ error: { code: 'NOT_FOUND', messageKey: 'errors.notFound' } }, 404);
    const { fetcher: errFetch } = makeRecorder([errRes]);
    await expect(
      createGroupsApiClient(TOKEN, errFetch).fetchWishlistItemPhotoBlob(
        'g1',
        'u1',
        PHOTO_SAMPLE.id,
      ),
    ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND', messageKey: 'errors.notFound' });

    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const hangingFetch: typeof fetch = vi.fn<typeof fetch>(
      (_in, init) =>
        new Promise<Response>((_res, rej) => {
          const s = init?.signal;
          if (s) {
            signals.push(s);
            s.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')));
          }
        }),
    );
    const api = createGroupsApiClient(TOKEN, hangingFetch);
    const up = api.uploadWishlistItemPhoto(
      'g1',
      'i1',
      new Blob([new Uint8Array([1])], { type: 'image/png' }),
    );
    const upCheck = expect(up).rejects.toThrow('Aborted');
    await vi.advanceTimersByTimeAsync(WISHLIST_PHOTO_UPLOAD_TIMEOUT_MS - 1);
    expect(signals[0]?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signals[0]?.aborted).toBe(true);
    await upCheck;

    const dl = api.fetchWishlistItemPhotoBlob('g1', 'u1', PHOTO_SAMPLE.id);
    const dlCheck = expect(dl).rejects.toThrow('Aborted');
    await vi.advanceTimersByTimeAsync(WISHLIST_PHOTO_FETCH_TIMEOUT_MS - 1);
    expect(signals[1]?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signals[1]?.aborted).toBe(true);
    await dlCheck;
  });
});

describe('formatWishlistPrice', () => {
  it('formats explicit item currency, falls back to group currency, and handles plain decimals', () => {
    expect(formatWishlistPrice(null, 'USD', 'EUR', 'en')).toBeNull();
    expect(formatWishlistPrice(Number.NaN, 'USD', 'EUR', 'en')).toBeNull();
    expect(formatWishlistPrice(49.5, 'EUR', 'USD', 'en')).toBe(
      new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(49.5),
    );
    expect(formatWishlistPrice(1200, null, 'RUB', 'ru')).toBe(
      new Intl.NumberFormat('ru', { style: 'currency', currency: 'RUB' }).format(1200),
    );
    expect(formatWishlistPrice(35.25, null, null, 'en')).toBe(
      new Intl.NumberFormat('en', { style: 'decimal', maximumFractionDigits: 2 }).format(35.25),
    );
    expect(formatWishlistPrice(35.25, null, null, 'ru')).toBe(
      new Intl.NumberFormat('ru', { style: 'decimal', maximumFractionDigits: 2 }).format(35.25),
    );
    expect(formatWishlistPrice(20, 'INVALID', null, 'en')).toBe('20 INVALID');
  });
});
