import type { HealthResponse } from '@ssanta/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchHealthStatus, type HealthFetcher } from '../adapters/health-client';

export type { HealthFetcher } from '../adapters/health-client';

export type HealthCheckState =
  | { readonly status: 'loading' }
  | { readonly status: 'healthy'; readonly data: HealthResponse }
  | { readonly status: 'error' };

export interface UseHealthCheckResult {
  readonly state: HealthCheckState;
  readonly retry: () => void;
}

export function useHealthCheck(
  healthFetcher: HealthFetcher = fetchHealthStatus,
): UseHealthCheckResult {
  const [state, setState] = useState<HealthCheckState>({ status: 'loading' });
  const controllerRef = useRef<AbortController | null>(null);

  const retry = useCallback((): void => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ status: 'loading' });
    void healthFetcher(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setState({ status: 'healthy', data });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState({ status: 'error' });
        }
      });
  }, [healthFetcher]);

  useEffect(() => {
    retry();
    return () => {
      controllerRef.current?.abort();
    };
  }, [retry]);

  return { state, retry };
}
