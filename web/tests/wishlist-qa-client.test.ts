import * as S from '@ssanta/shared';
import { describe, expect, it, vi } from 'vitest';
import { createGroupsApiClient } from '../src/adapters/groups-client';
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
