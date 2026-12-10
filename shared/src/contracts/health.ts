import { z } from 'zod';
import { BACKEND_SERVICE_NAME } from '../domain/constants.js';

export const HealthResponseSchema = z
  .object({
    status: z.literal('ok'),
    service: z.literal(BACKEND_SERVICE_NAME),
    timestamp: z.string().datetime(),
  })
  .strict();

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
