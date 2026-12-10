import { HEALTH_ENDPOINT_PATH } from '@ssanta/shared';
import type { FastifyInstance } from 'fastify';
import { getHealthStatus } from '../application/get-health-status.js';
import type { Clock } from '../ports/clock.js';

const HTTP_STATUS_OK = 200;
const CACHE_CONTROL_HEADER = 'Cache-Control';
const CACHE_CONTROL_NO_STORE = 'no-store';

export function registerHealthRoute(server: FastifyInstance, clock: Clock): void {
  server.get(HEALTH_ENDPOINT_PATH, (_request, reply) => {
    const payload = getHealthStatus(clock);
    return reply
      .code(HTTP_STATUS_OK)
      .header(CACHE_CONTROL_HEADER, CACHE_CONTROL_NO_STORE)
      .send(payload);
  });
}
