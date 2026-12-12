import * as S from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';
import type {
  DecryptedInviteEmailCredentials,
  InviteEmailRepository,
} from '../ports/invite-email-repository.js';
import type { InviteTokenCipher } from '../ports/invite-token-cipher.js';
import type { NotificationSender } from '../ports/notification-sender.js';
import type { RateLimiter } from '../ports/rate-limiter.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import {
  emailDeliveryFailedError,
  inviteRotateRequiredError,
  rateLimitedError,
  validationError,
} from './app-error.js';
import {
  dispatchBoundedEmailBatch,
  hashIdempotencyComponent,
  type NotificationDispatchLogger,
} from './email-batch-dispatcher.js';
import { assertResponseSchema, buildInviteUrl } from './group-lifecycle-use-cases.js';

const INVITE_EMAILS_RATE_LIMIT_PREFIX = 'invite-emails:';
const INVITE_IDEMPOTENCY_PREFIX = 'invite';

export interface SendGroupInviteEmailsParams {
  readonly appBaseUrl: string;
  readonly authUser: VerifiedAuthUser;
  readonly groupId: string;
  readonly input: unknown;
  readonly clock: Clock;
  readonly inviteEmailRepository: InviteEmailRepository;
  readonly inviteTokenCipher: InviteTokenCipher;
  readonly notificationSender: NotificationSender;
  readonly rateLimiter: RateLimiter;
  readonly logger?: NotificationDispatchLogger;
}

export function parseSendInviteEmailsRequest(input: unknown): readonly string[] {
  const parsed = S.SendInviteEmailsRequestSchema.safeParse(input);
  if (parsed.success) return parsed.data.emails;

  const emailsIssue = parsed.error.issues.find((issue) => issue.path[0] === 'emails');
  if (
    emailsIssue !== undefined &&
    S.isI18nMessageKey(emailsIssue.message) &&
    emailsIssue.message !== 'errors.validationFailed'
  ) {
    const fields = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      messageKey: S.isI18nMessageKey(issue.message) ? issue.message : 'errors.validationFailed',
    }));
    throw validationError(emailsIssue.message, { fields });
  }
  throw parsed.error;
}

function decryptInviteCredentialsForEmail(
  cipher: InviteTokenCipher,
  tokenCiphertext: string,
  codeCiphertext: string | null,
  groupId: string,
): DecryptedInviteEmailCredentials {
  let rawToken: string;
  try {
    rawToken = cipher.decryptToken(tokenCiphertext, groupId);
  } catch {
    throw inviteRotateRequiredError();
  }
  if (codeCiphertext === null) {
    return { rawToken, formattedInviteCode: null };
  }
  try {
    const rawCode = cipher.decryptInviteCode(codeCiphertext, groupId);
    return { rawToken, formattedInviteCode: S.formatInviteCode(rawCode) };
  } catch {
    throw inviteRotateRequiredError();
  }
}

async function tryRefundInviteEmailQuota(
  repo: InviteEmailRepository,
  groupId: string,
  recipientCount: number,
  now: Date,
  logger?: NotificationDispatchLogger,
): Promise<void> {
  try {
    await repo.refundInviteEmailBatch(groupId, recipientCount, now);
  } catch (error: unknown) {
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    logger?.error(
      { groupId, errorName },
      'Failed to refund invite email quota after delivery error',
    );
  }
}

export async function sendGroupInviteEmails(
  params: SendGroupInviteEmailsParams,
): Promise<S.SendInviteEmailsResponse> {
  const bucketKey = `${INVITE_EMAILS_RATE_LIMIT_PREFIX}${params.authUser.uid}:${params.groupId}`;
  const decision = params.rateLimiter.consume(
    bucketKey,
    S.INVITE_EMAILS_RATE_LIMIT_MAX,
    S.INVITE_EMAILS_RATE_LIMIT_WINDOW_MS,
  );
  if (!decision.allowed) {
    throw rateLimitedError(decision.retryAfterSeconds);
  }

  const uniqueEmails = parseSendInviteEmailsRequest(params.input);
  const now = params.clock.now();
  const reserved = await params.inviteEmailRepository.reserveInviteEmailBatch({
    groupId: params.groupId,
    actorUid: params.authUser.uid,
    recipientCount: uniqueEmails.length,
    decryptCredentials: (tokenCt, codeCt, groupId) =>
      decryptInviteCredentialsForEmail(params.inviteTokenCipher, tokenCt, codeCt, groupId),
    now,
  });

  const inviteUrl = buildInviteUrl(params.appBaseUrl, reserved.rawInviteToken);
  const rendered = S.renderGroupInviteEmail({
    locale: reserved.organizerLocale,
    groupName: reserved.groupName,
    organizerDisplayName: reserved.organizerDisplayName,
    inviteUrl,
    inviteCode: reserved.inviteCode,
    budgetAmount: reserved.budgetAmount,
    budgetCurrency: reserved.budgetCurrency,
    exchangeDate: reserved.exchangeDate,
  });

  const summary = await dispatchBoundedEmailBatch(uniqueEmails, (recipientEmail) =>
    params.notificationSender.sendEmail({
      category: 'GROUP_INVITE',
      to: recipientEmail,
      locale: reserved.organizerLocale,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      idempotencyKey: `${INVITE_IDEMPOTENCY_PREFIX}:${reserved.groupId}:${reserved.reservedAtIso}:${hashIdempotencyComponent(recipientEmail)}`,
    }),
  );

  params.logger?.info(
    { groupId: reserved.groupId, category: 'GROUP_INVITE', ...summary },
    'Completed group invite email dispatch',
  );

  if (summary.deliveredCount === 0) {
    await tryRefundInviteEmailQuota(
      params.inviteEmailRepository,
      reserved.groupId,
      uniqueEmails.length,
      params.clock.now(),
      params.logger,
    );
    throw emailDeliveryFailedError();
  }

  return assertResponseSchema(
    S.SendInviteEmailsResponseSchema,
    {
      sentCount: summary.deliveredCount,
      inviteEmailCount: reserved.inviteEmailCount,
      inviteEmailCap: reserved.inviteEmailCap,
    },
    'send invite emails',
  );
}
