import { HEALTH_ENDPOINT_PATH, HealthResponseSchema, type HealthResponse } from '@ssanta/shared';

export const HEALTH_REQUEST_TIMEOUT_MS = 5_000;
export type HealthFetcher = (signal?: AbortSignal) => Promise<HealthResponse>;

function createTimedSignal(externalSignal?: AbortSignal) {
  const controller = new AbortController();
  let timedOut = false;
  const forwardAbort = (): void => {
    controller.abort();
  };
  if (externalSignal?.aborted) {
    forwardAbort();
  } else {
    externalSignal?.addEventListener('abort', forwardAbort, { once: true });
  }
  const timerId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, HEALTH_REQUEST_TIMEOUT_MS);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timerId);
      externalSignal?.removeEventListener('abort', forwardAbort);
    },
  };
}

export async function fetchHealthStatus(
  signal?: AbortSignal,
  fetcher?: typeof fetch,
): Promise<HealthResponse> {
  const executeFetch: typeof fetch = fetcher ?? ((input, init) => globalThis.fetch(input, init));
  const timed = createTimedSignal(signal);
  try {
    const response = await executeFetch(HEALTH_ENDPOINT_PATH, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: timed.signal,
    });
    if (!response.ok) {
      throw new Error(`Health endpoint responded with status ${String(response.status)}`);
    }
    const payload: unknown = await response.json();
    return HealthResponseSchema.parse(payload);
  } catch (error: unknown) {
    if (timed.didTimeout()) {
      throw new Error('Health request timed out');
    }
    throw error;
  } finally {
    timed.cleanup();
  }
}
