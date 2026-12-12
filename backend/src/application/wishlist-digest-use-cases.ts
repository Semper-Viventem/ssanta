import * as S from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';
import type { NotificationSender } from '../ports/notification-sender.js';
import type { WishlistDigestSweeperRepository } from '../ports/wishlist-digest-sweeper-repository.js';
import {
  buildGroupUrl,
  hashIdempotencyComponent,
  type NotificationDispatchLogger,
} from './email-batch-dispatcher.js';
import { assertResponseSchema } from './group-lifecycle-use-cases.js';

const WISHLIST_DIGEST_IDEMPOTENCY_PREFIX = 'wishlist-digest';

export interface FlushDueWishlistDigestsParams {
  readonly appBaseUrl: string;
  readonly clock: Clock;
  readonly wishlistDigestSweeperRepository: WishlistDigestSweeperRepository;
  readonly notificationSender: NotificationSender;
  readonly logger?: NotificationDispatchLogger;
}

export async function flushDueWishlistDigests(
  params: FlushDueWishlistDigestsParams,
): Promise<S.FlushWishlistDigestsResponse> {
  const now = params.clock.now();
  const candidates = await params.wishlistDigestSweeperRepository.listDueWishlistDigests(
    now,
    S.MAX_WISHLIST_DIGEST_SWEEP_BATCH,
  );
  let sentCount = 0;
  let cancelledCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (const candidate of candidates) {
    try {
      const claim = await params.wishlistDigestSweeperRepository.claimDueWishlistDigest(
        candidate.groupId,
        candidate.digestId,
        now,
      );
      if (claim.outcome === 'skipped') {
        skippedCount += 1;
        continue;
      }
      if (claim.outcome === 'cancelled') {
        cancelledCount += 1;
        continue;
      }
      const { payload } = claim;
      const rendered = S.renderWishlistUpdatedEmail({
        locale: payload.santaLocale,
        groupName: payload.groupName,
        gifteeDisplayName: payload.gifteeDisplayName,
        gifteeAdminLabel: payload.gifteeAdminLabel,
        changeCount: payload.changeCount,
        groupUrl: buildGroupUrl(params.appBaseUrl, payload.groupId),
      });
      const digestHash = hashIdempotencyComponent(`${payload.groupId}:${payload.digestId}`);
      await params.notificationSender.sendEmail({
        category: 'WISHLIST_UPDATED',
        to: payload.santaEmail,
        locale: payload.santaLocale,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        idempotencyKey: `${WISHLIST_DIGEST_IDEMPOTENCY_PREFIX}:${digestHash}:${payload.claimedAtIso}`,
      });
      sentCount += 1;
    } catch (error: unknown) {
      failedCount += 1;
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      params.logger?.error(
        { groupId: candidate.groupId, errorName },
        'Failed to process due wishlist digest',
      );
    }
  }

  const summary = assertResponseSchema(
    S.FlushWishlistDigestsResponseSchema,
    {
      scannedCount: candidates.length,
      sentCount,
      cancelledCount,
      skippedCount,
      failedCount,
    },
    'flush wishlist digests',
  );
  params.logger?.info(summary, 'Completed wishlist digest sweep');
  return summary;
}
