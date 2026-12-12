import { createHash } from 'node:crypto';
import * as S from '@ssanta/shared';

const IDEMPOTENCY_HASH_ALGORITHM = 'sha256';
const IDEMPOTENCY_HASH_HEX_LENGTH = 16;

export interface NotificationDispatchLogger {
  info(bindings: Readonly<Record<string, unknown>>, message: string): void;
  error(bindings: Readonly<Record<string, unknown>>, message: string): void;
}

export interface BatchDispatchSummary {
  readonly attemptedCount: number;
  readonly deliveredCount: number;
  readonly failedCount: number;
}

export function hashIdempotencyComponent(raw: string): string {
  return createHash(IDEMPOTENCY_HASH_ALGORITHM)
    .update(raw, 'utf8')
    .digest('hex')
    .slice(0, IDEMPOTENCY_HASH_HEX_LENGTH);
}

export function buildGroupUrl(appBaseUrl: string, groupId: string): string {
  return `${appBaseUrl}/groups/${encodeURIComponent(groupId)}`;
}

export async function dispatchBoundedEmailBatch<T>(
  items: readonly T[],
  sendOne: (item: T) => Promise<void>,
  concurrency: number = S.EMAIL_DISPATCH_CONCURRENCY,
): Promise<BatchDispatchSummary> {
  if (items.length === 0) {
    return { attemptedCount: 0, deliveredCount: 0, failedCount: 0 };
  }
  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  let nextIndex = 0;
  let deliveredCount = 0;
  let failedCount = 0;

  const runWorker = async (): Promise<void> => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      const item = items[currentIndex];
      if (item === undefined) {
        return;
      }
      try {
        await sendOne(item);
        deliveredCount += 1;
      } catch {
        failedCount += 1;
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return { attemptedCount: items.length, deliveredCount, failedCount };
}
