import * as S from '@ssanta/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { validationError } from '../application/app-error.js';
import {
  authorizeInternalJobRequest,
  type InternalJobAuthConfig,
} from '../application/internal-job-auth.js';
import { flushDueWishlistDigests } from '../application/wishlist-digest-use-cases.js';
import type { Clock } from '../ports/clock.js';
import type { NotificationSender } from '../ports/notification-sender.js';
import type { WishlistDigestSweeperRepository } from '../ports/wishlist-digest-sweeper-repository.js';
import { CACHE_NO_STORE, EMPTY_BODY_SCHEMA, HTTP_OK, sendJson } from './groups-route.js';

const INTERNAL_JOB_SECRET_HEADER = 'x-internal-job-secret';

export interface InternalJobsRouteDependencies extends InternalJobAuthConfig {
  readonly appBaseUrl: string;
  readonly clock: Clock;
  readonly wishlistDigestSweeperRepository: WishlistDigestSweeperRepository;
  readonly notificationSender: NotificationSender;
}

function readSingleHeader(request: FastifyRequest, headerName: string): string | undefined {
  const value = request.headers[headerName];
  return typeof value === 'string' ? value : undefined;
}

function parseOptionalEmptyJsonBody(
  _req: FastifyRequest,
  body: string,
  done: (err: Error | null, parsed?: unknown) => void,
): void {
  if (body.trim() === '') {
    done(null, {});
    return;
  }
  try {
    done(null, JSON.parse(body));
  } catch {
    done(validationError());
  }
}

export function registerInternalJobRoutes(
  server: FastifyInstance,
  deps: InternalJobsRouteDependencies,
): void {
  void server.register((scoped, _opts, done) => {
    scoped.addContentTypeParser(
      'application/json',
      { parseAs: 'string' },
      parseOptionalEmptyJsonBody,
    );

    const onRequest = async (req: FastifyRequest): Promise<void> => {
      const secretHeader = readSingleHeader(req, INTERNAL_JOB_SECRET_HEADER);
      const authorizationHeader = readSingleHeader(req, 'authorization');
      await authorizeInternalJobRequest(deps, {
        ...(secretHeader !== undefined ? { secretHeader } : {}),
        ...(authorizationHeader !== undefined ? { authorizationHeader } : {}),
      });
    };

    scoped.post(S.INTERNAL_FLUSH_WISHLIST_DIGESTS_PATH, { onRequest }, async (req, reply) => {
      const normalizedBody =
        req.body === undefined || req.body === null || req.body === '' ? {} : req.body;
      EMPTY_BODY_SCHEMA.parse(normalizedBody);
      const res = await flushDueWishlistDigests({
        appBaseUrl: deps.appBaseUrl,
        clock: deps.clock,
        wishlistDigestSweeperRepository: deps.wishlistDigestSweeperRepository,
        notificationSender: deps.notificationSender,
        logger: req.log,
      });
      return sendJson(reply, HTTP_OK, res, CACHE_NO_STORE);
    });

    done();
  });
}
