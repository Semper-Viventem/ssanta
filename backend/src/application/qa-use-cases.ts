import * as S from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';
import type { NotificationSender } from '../ports/notification-sender.js';
import type { NotificationTargetRepository } from '../ports/notification-target-repository.js';
import type { ListQaMessagesOptions, QaRepository } from '../ports/qa-repository.js';
import type { RateLimiter } from '../ports/rate-limiter.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import { invalidPaginationCursorError, rateLimitedError } from './app-error.js';
import type { NotificationDispatchLogger } from './email-batch-dispatcher.js';
import { assertResponseSchema } from './group-lifecycle-use-cases.js';
import { dispatchQaNotification } from './notification-dispatch.js';

export { decodeQaCursor, encodeQaCursor } from './qa-cursor.js';

const QA_MESSAGE_RATE_LIMIT_BUCKET = 'qa-message:';

export interface QaBaseParams {
  readonly authUser: VerifiedAuthUser;
  readonly groupId: string;
  readonly qaRepository: QaRepository;
}

export interface QaThreadParams extends QaBaseParams {
  readonly threadId: string;
}

function parseQaMessagesQuery(query: unknown): ListQaMessagesOptions {
  const parsed = S.ListQaMessagesQuerySchema.safeParse(query);
  if (parsed.success) {
    return parsed.data.cursor !== undefined
      ? { limit: parsed.data.limit, cursor: parsed.data.cursor }
      : { limit: parsed.data.limit };
  }
  const hasCursorIssue = parsed.error.issues.some((issue) => issue.path[0] === 'cursor');
  if (hasCursorIssue) {
    throw invalidPaginationCursorError();
  }
  throw parsed.error;
}

export async function listQaThreads(p: QaBaseParams): Promise<S.ListQaThreadsResponse> {
  const res = await p.qaRepository.listQaThreads(p.groupId, p.authUser.uid);
  return assertResponseSchema(S.ListQaThreadsResponseSchema, res, 'list qa threads');
}

export async function listQaMessages(
  p: QaThreadParams & { readonly query: unknown },
): Promise<S.ListQaMessagesResponse> {
  const options = parseQaMessagesQuery(p.query);
  const res = await p.qaRepository.listQaMessages(p.groupId, p.authUser.uid, p.threadId, options);
  return assertResponseSchema(S.ListQaMessagesResponseSchema, res, 'list qa messages');
}

export async function sendQaMessage(
  p: QaThreadParams & {
    readonly input: unknown;
    readonly clock: Clock;
    readonly rateLimiter: RateLimiter;
    readonly appBaseUrl?: string;
    readonly notificationTargetRepository?: NotificationTargetRepository;
    readonly notificationSender?: NotificationSender;
    readonly logger?: NotificationDispatchLogger;
  },
): Promise<S.QaMessage> {
  const decision = p.rateLimiter.consume(
    `${QA_MESSAGE_RATE_LIMIT_BUCKET}${p.authUser.uid}`,
    S.QA_MESSAGE_RATE_LIMIT_MAX,
    S.QA_MESSAGE_RATE_LIMIT_WINDOW_MS,
  );
  if (!decision.allowed) {
    throw rateLimitedError(decision.retryAfterSeconds);
  }
  const { body } = S.SendQaMessageRequestSchema.parse(p.input);
  const res = await p.qaRepository.sendQaMessage(
    p.groupId,
    p.authUser.uid,
    p.threadId,
    body,
    p.clock.now(),
  );
  const validated = assertResponseSchema(S.SendQaMessageResponseSchema, res, 'send qa message');
  if (
    p.notificationTargetRepository !== undefined &&
    p.notificationSender !== undefined &&
    p.appBaseUrl !== undefined
  ) {
    await dispatchQaNotification(
      {
        appBaseUrl: p.appBaseUrl,
        notificationTargetRepository: p.notificationTargetRepository,
        notificationSender: p.notificationSender,
        ...(p.logger !== undefined ? { logger: p.logger } : {}),
      },
      {
        groupId: p.groupId,
        threadId: p.threadId,
        messageId: validated.id,
        senderRole: validated.senderRole,
      },
    );
  }
  return validated;
}
