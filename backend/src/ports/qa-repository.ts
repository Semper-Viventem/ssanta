import type * as S from '@ssanta/shared';

export interface ListQaMessagesOptions {
  readonly limit: number;
  readonly cursor?: string;
}

export interface QaRepository {
  listQaThreads(groupId: string, callerUid: string): Promise<S.ListQaThreadsResponse>;
  listQaMessages(
    groupId: string,
    callerUid: string,
    threadId: string,
    options: ListQaMessagesOptions,
  ): Promise<S.ListQaMessagesResponse>;
  sendQaMessage(
    groupId: string,
    callerUid: string,
    threadId: string,
    body: string,
    now: Date,
  ): Promise<S.QaMessage>;
}
