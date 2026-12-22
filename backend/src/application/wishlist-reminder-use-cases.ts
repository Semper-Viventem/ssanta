import * as S from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';
import type { NotificationSender } from '../ports/notification-sender.js';
import type { RateLimiter } from '../ports/rate-limiter.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import type {
  WishlistReminderRecipient,
  WishlistReminderRepository,
} from '../ports/wishlist-reminder-repository.js';
import { rateLimitedError, wishlistReminderDeliveryFailedError } from './app-error.js';
import {
  buildGroupUrl,
  dispatchBoundedEmailBatch,
  hashIdempotencyComponent,
  type BatchDispatchSummary,
  type NotificationDispatchLogger,
} from './email-batch-dispatcher.js';
import { assertResponseSchema } from './group-lifecycle-use-cases.js';

const WISHLIST_REMINDER_RATE_LIMIT_PREFIX = 'wishlist-reminders:';
const WISHLIST_REMINDER_IDEMPOTENCY_PREFIX = 'wishlist-reminder';
const ZERO_COUNT = 0;

export interface SendWishlistRemindersDependencies {
  readonly appBaseUrl: string;
  readonly clock: Clock;
  readonly wishlistReminderRepository: WishlistReminderRepository;
  readonly notificationSender: NotificationSender;
  readonly rateLimiter: RateLimiter;
  readonly logger?: NotificationDispatchLogger;
}

export interface SendWishlistRemindersInput {
  readonly authUser: VerifiedAuthUser;
  readonly groupId: string;
}

interface RollbackTarget {
  readonly groupId: string;
  readonly stampedAtIso: string;
  readonly previousLastSentAt: string | null;
}

async function tryRollbackWishlistReminderClaim(
  deps: SendWishlistRemindersDependencies,
  target: RollbackTarget,
): Promise<void> {
  try {
    await deps.wishlistReminderRepository.rollbackWishlistReminderClaim(
      target.groupId,
      target.stampedAtIso,
      target.previousLastSentAt,
      deps.clock.now(),
    );
  } catch (error: unknown) {
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    deps.logger?.error(
      { groupId: target.groupId, errorName },
      'Failed to roll back wishlist reminder cooldown after delivery error',
    );
  }
}

function buildZeroRemindersResponse(lastSentAt: string | null): S.SendWishlistRemindersResponse {
  return assertResponseSchema(
    S.SendWishlistRemindersResponseSchema,
    {
      attemptedCount: ZERO_COUNT,
      sentCount: ZERO_COUNT,
      failedCount: ZERO_COUNT,
      lastSentAt,
      nextAvailableAt: null,
    },
    'send wishlist reminders',
  );
}

async function resolveRecipientsOrRollback(
  deps: SendWishlistRemindersDependencies,
  target: RollbackTarget,
  missingUids: readonly string[],
): Promise<readonly WishlistReminderRecipient[]> {
  try {
    return await deps.wishlistReminderRepository.resolveReminderRecipients(missingUids);
  } catch (error: unknown) {
    await tryRollbackWishlistReminderClaim(deps, target);
    throw error;
  }
}

async function dispatchReminderEmails(
  deps: SendWishlistRemindersDependencies,
  groupId: string,
  groupName: string,
  stampedMs: number,
  recipients: readonly WishlistReminderRecipient[],
): Promise<BatchDispatchSummary> {
  const groupUrl = buildGroupUrl(deps.appBaseUrl, groupId);
  const summary = await dispatchBoundedEmailBatch(recipients, (recipient) => {
    const rendered = S.renderWishlistReminderEmail({
      locale: recipient.locale,
      groupName,
      groupUrl,
    });
    return deps.notificationSender.sendEmail({
      category: 'WISHLIST_REMINDER',
      to: recipient.email,
      locale: recipient.locale,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      idempotencyKey: `${WISHLIST_REMINDER_IDEMPOTENCY_PREFIX}:${groupId}:${stampedMs}:${hashIdempotencyComponent(recipient.uid)}`,
    });
  });

  deps.logger?.info(
    {
      groupId,
      category: 'WISHLIST_REMINDER',
      attemptedCount: summary.attemptedCount,
      deliveredCount: summary.deliveredCount,
      failedCount: summary.failedCount,
    },
    'Completed wishlist reminder email dispatch',
  );
  return summary;
}

export async function sendWishlistReminders(
  deps: SendWishlistRemindersDependencies,
  input: SendWishlistRemindersInput,
): Promise<S.SendWishlistRemindersResponse> {
  const bucketKey = `${WISHLIST_REMINDER_RATE_LIMIT_PREFIX}${input.authUser.uid}:${input.groupId}`;
  const decision = deps.rateLimiter.consume(
    bucketKey,
    S.WISHLIST_REMINDER_RATE_LIMIT_MAX,
    S.WISHLIST_REMINDER_RATE_LIMIT_WINDOW_MS,
  );
  if (!decision.allowed) throw rateLimitedError(decision.retryAfterSeconds);

  const now = deps.clock.now();
  const claimed = await deps.wishlistReminderRepository.claimWishlistReminderBatch(
    input.groupId,
    input.authUser.uid,
    now,
  );
  if (claimed.outcome === 'no_missing_wishlists') {
    return buildZeroRemindersResponse(claimed.lastSentAt);
  }

  const recipients = await resolveRecipientsOrRollback(deps, claimed, claimed.missingUids);
  if (recipients.length === ZERO_COUNT) {
    await tryRollbackWishlistReminderClaim(deps, claimed);
    return buildZeroRemindersResponse(claimed.previousLastSentAt);
  }

  const summary = await dispatchReminderEmails(
    deps,
    claimed.groupId,
    claimed.groupName,
    now.getTime(),
    recipients,
  );
  if (summary.deliveredCount === ZERO_COUNT && summary.attemptedCount > ZERO_COUNT) {
    await tryRollbackWishlistReminderClaim(deps, claimed);
    throw wishlistReminderDeliveryFailedError();
  }

  return assertResponseSchema(
    S.SendWishlistRemindersResponseSchema,
    {
      attemptedCount: summary.attemptedCount,
      sentCount: summary.deliveredCount,
      failedCount: summary.failedCount,
      lastSentAt: claimed.stampedAtIso,
      nextAvailableAt: claimed.nextAvailableAt,
    },
    'send wishlist reminders',
  );
}
