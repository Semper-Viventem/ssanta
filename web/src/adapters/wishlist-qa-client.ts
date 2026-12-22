import * as S from '@ssanta/shared';
import type { HttpMethod, ResponseSchema } from './http-client';

export type JsonRequestFn = <T>(
  method: HttpMethod,
  path: string,
  schema: ResponseSchema<T>,
  signal?: AbortSignal,
  body?: unknown,
) => Promise<T>;

export interface ListQaMessagesQueryOptions {
  readonly limit?: number;
  readonly cursor?: string;
}

export interface WishlistQaApiClient {
  getGroupWishlists(groupId: string, signal?: AbortSignal): Promise<S.GetGroupWishlistsResponse>;
  putMyWishlist(
    groupId: string,
    input: S.PutMyWishlistRequestInput,
    signal?: AbortSignal,
  ): Promise<S.OwnWishlist>;
  sendWishlistReminders(
    groupId: string,
    signal?: AbortSignal,
  ): Promise<S.SendWishlistRemindersResponse>;
  listQaThreads(groupId: string, signal?: AbortSignal): Promise<S.ListQaThreadsResponse>;
  listQaMessages(
    groupId: string,
    threadId: string,
    query?: ListQaMessagesQueryOptions,
    signal?: AbortSignal,
  ): Promise<S.ListQaMessagesResponse>;
  sendQaMessage(
    groupId: string,
    threadId: string,
    input: S.SendQaMessageRequest,
    signal?: AbortSignal,
  ): Promise<S.SendQaMessageResponse>;
}

const EMPTY_REQUEST_BODY: Readonly<Record<string, never>> = {};
const groupPath = (groupId: string): string =>
  `${S.GROUPS_ENDPOINT_PATH}/${encodeURIComponent(groupId)}`;

function buildQaMessagesPath(
  groupId: string,
  threadId: string,
  query?: ListQaMessagesQueryOptions,
): string {
  const base = `${groupPath(groupId)}/qa/threads/${encodeURIComponent(threadId)}/messages`;
  if (!query) return base;
  const params = new URLSearchParams();
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.cursor !== undefined) params.set('cursor', query.cursor);
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export function createWishlistQaClientMethods(json: JsonRequestFn): WishlistQaApiClient {
  return {
    getGroupWishlists: (groupId, signal) =>
      json('GET', `${groupPath(groupId)}/wishlists`, S.GetGroupWishlistsResponseSchema, signal),
    putMyWishlist: (groupId, input, signal) =>
      json('PUT', `${groupPath(groupId)}/wishlists/me`, S.OwnWishlistSchema, signal, input),
    sendWishlistReminders: (groupId, signal) =>
      json(
        'POST',
        `${groupPath(groupId)}/wishlists/reminders`,
        S.SendWishlistRemindersResponseSchema,
        signal,
        EMPTY_REQUEST_BODY,
      ),
    listQaThreads: (groupId, signal) =>
      json('GET', `${groupPath(groupId)}/qa/threads`, S.ListQaThreadsResponseSchema, signal),
    listQaMessages: (groupId, threadId, query, signal) =>
      json(
        'GET',
        buildQaMessagesPath(groupId, threadId, query),
        S.ListQaMessagesResponseSchema,
        signal,
      ),
    sendQaMessage: (groupId, threadId, input, signal) =>
      json(
        'POST',
        `${groupPath(groupId)}/qa/threads/${encodeURIComponent(threadId)}/messages`,
        S.SendQaMessageResponseSchema,
        signal,
        input,
      ),
  };
}
