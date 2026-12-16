const INITIAL_CLOCK_MS = 0;
const MIN_SLEEP_MS = 0;
const INITIAL_ORDER = 0;
const ORDER_INCREMENT = 1;

interface ScheduledWakeup {
  readonly wakeAtMs: number;
  readonly order: number;
  readonly resolve: () => void;
}

export interface VirtualClock {
  readonly now: () => number;
  readonly sleep: (delayMs: number) => Promise<void>;
  readonly sleeps: number[];
}

export function createVirtualClock(initialMs = INITIAL_CLOCK_MS): VirtualClock {
  let currentMs = initialMs;
  let nextOrder = INITIAL_ORDER;
  let flushScheduled = false;
  const sleeps: number[] = [];
  const queue: ScheduledWakeup[] = [];

  const flushNext = (): void => {
    flushScheduled = false;
    if (queue.length === 0) {
      return;
    }
    queue.sort((a, b) => a.wakeAtMs - b.wakeAtMs || a.order - b.order);
    const next = queue.shift();
    if (next === undefined) {
      return;
    }
    currentMs = Math.max(currentMs, next.wakeAtMs);
    next.resolve();
    scheduleFlush();
  };

  const scheduleFlush = (): void => {
    if (flushScheduled || queue.length === 0) {
      return;
    }
    flushScheduled = true;
    setImmediate(flushNext);
  };

  return {
    now: (): number => currentMs,
    sleep: (delayMs: number): Promise<void> => {
      sleeps.push(delayMs);
      const wakeAtMs = currentMs + Math.max(MIN_SLEEP_MS, delayMs);
      return new Promise<void>((resolve) => {
        queue.push({ wakeAtMs, order: nextOrder, resolve });
        nextOrder += ORDER_INCREMENT;
        scheduleFlush();
      });
    },
    sleeps,
  };
}
