import { BACKEND_SERVICE_NAME, HealthResponseSchema, type HealthResponse } from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';

export function getHealthStatus(clock: Clock): HealthResponse {
  return HealthResponseSchema.parse({
    status: 'ok',
    service: BACKEND_SERVICE_NAME,
    timestamp: clock.now().toISOString(),
  });
}
