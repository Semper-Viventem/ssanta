import * as S from '@ssanta/shared';
import type { FastifyInstance, preParsingAsyncHookHandler } from 'fastify';
import * as E from '../application/app-error.js';
import * as UC from '../application/wishlist-photo-use-cases.js';
import type { Clock } from '../ports/clock.js';
import type { ObjectStorage } from '../ports/object-storage.js';
import type { RateLimiter } from '../ports/rate-limiter.js';
import type { TokenVerifier } from '../ports/token-verifier.js';
import type { WishlistPhotoImageProcessor } from '../ports/wishlist-photo-image-processor.js';
import type { WishlistRepository } from '../ports/wishlist-repository.js';
import { createRequireAuthenticatedUser, requireVerifiedEmail } from './auth-hook.js';
import {
  mapErrorToHttpResponse,
  sendMappedHttpError,
  type MappedHttpError,
} from './error-mapper.js';
import { requireAuthUser } from './groups-route.js';

const [HTTP_OK, HTTP_CREATED, HTTP_TOO_LARGE, HTTP_UNSUPPORTED, HTTP_UNAVAILABLE] = [
  200, 201, 413, 415, 503,
];
const [CACHE_HDR, PRIVATE_NO_STORE] = ['Cache-Control', 'private, no-store'];
const [CT_HDR, WEBP_CT] = ['Content-Type', 'image/webp'];
const [CSP_HDR, SANDBOX_CSP] = ['Content-Security-Policy', "default-src 'none'; sandbox"];
const RATE_LIMIT_PREFIX = 'wishlist-photo-upload';
const DIGITS_RE = /^\d+$/;
const ALLOWED_CT: ReadonlySet<string> = new Set(S.WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES);

export interface WishlistPhotosRouteDependencies {
  readonly clock: Clock;
  readonly tokenVerifier: TokenVerifier;
  readonly wishlistRepository: WishlistRepository;
  readonly wishlistPhotoProcessor: WishlistPhotoImageProcessor;
  readonly objectStorage?: ObjectStorage;
  readonly rateLimiter: RateLimiter;
  readonly generatePhotoId?: () => string;
}

type UploadParams = { readonly groupId?: string; readonly itemId?: string };
type DeleteParams = UploadParams & { readonly photoId?: string };
type GetParams = {
  readonly groupId?: string;
  readonly ownerUid?: string;
  readonly photoId?: string;
};

function assertUploadHeaders(
  d: WishlistPhotosRouteDependencies,
  ct: string | string[] | undefined,
  cl: string | string[] | undefined,
): void {
  if (d.objectStorage === undefined) {
    throw new E.AppError(
      HTTP_UNAVAILABLE,
      'INTERNAL_ERROR',
      'errors.wishlistPhotoStorageNotConfigured',
    );
  }
  const base = typeof ct === 'string' ? (ct.split(';', 1)[0]?.trim().toLowerCase() ?? '') : '';
  if (!base || !ALLOWED_CT.has(base)) {
    throw E.unsupportedMediaTypeError('errors.wishlistPhotoUnsupportedType');
  }
  const len = typeof cl === 'string' ? cl.trim() : '';
  if (DIGITS_RE.test(len) && Number(len) > S.MAX_WISHLIST_PHOTO_UPLOAD_BYTES) {
    throw E.payloadTooLargeError('errors.wishlistPhotoTooLarge');
  }
}

function mapUploadError(error: unknown): MappedHttpError {
  const m = mapErrorToHttpResponse(error);
  if (m.statusCode === HTTP_TOO_LARGE) {
    const err = {
      code: 'PAYLOAD_TOO_LARGE' as const,
      messageKey: 'errors.wishlistPhotoTooLarge' as const,
    };
    return { statusCode: HTTP_TOO_LARGE, envelope: { error: err } };
  }
  if (m.statusCode === HTTP_UNSUPPORTED) {
    const err = {
      code: 'UNSUPPORTED_MEDIA_TYPE' as const,
      messageKey: 'errors.wishlistPhotoUnsupportedType' as const,
    };
    return { statusCode: HTTP_UNSUPPORTED, envelope: { error: err } };
  }
  return m;
}

function createPreParsingGate(d: WishlistPhotosRouteDependencies): preParsingAsyncHookHandler {
  return (req, _reply, payload) => {
    let uid: string;
    try {
      uid = requireAuthUser(req).uid;
      assertUploadHeaders(d, req.headers['content-type'], req.headers['content-length']);
    } catch (err: unknown) {
      return Promise.reject(err instanceof Error ? err : new Error('Invalid upload headers'));
    }
    const res = d.rateLimiter.consume(
      `${RATE_LIMIT_PREFIX}:${uid}`,
      S.WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_MAX,
      S.WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_WINDOW_MS,
    );
    return res.allowed
      ? Promise.resolve(payload)
      : Promise.reject(E.rateLimitedError(res.retryAfterSeconds));
  };
}

const extractParams = (req: { params: Record<string, string | undefined> }, key: string): string =>
  req.params[key] ?? '';

function registerUploadRoute(
  server: FastifyInstance,
  d: WishlistPhotosRouteDependencies,
  base: string,
): void {
  const onRequest = [createRequireAuthenticatedUser(d.tokenVerifier), requireVerifiedEmail];
  const preParsing = [createPreParsingGate(d)];
  const storageOpt = d.objectStorage !== undefined ? { objectStorage: d.objectStorage } : {};
  const idOpt = d.generatePhotoId !== undefined ? { generatePhotoId: d.generatePhotoId } : {};

  void server.register((scope, _opts, done) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser(
      [...S.WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES],
      { parseAs: 'buffer', bodyLimit: S.MAX_WISHLIST_PHOTO_UPLOAD_BYTES },
      (_req, body, parserDone) => parserDone(null, body),
    );
    scope.setErrorHandler((err, req, reply) =>
      sendMappedHttpError(mapUploadError(err), err, req, reply),
    );
    scope.post<{ Params: UploadParams }>(
      `${base}/me/items/:itemId/photos`,
      { onRequest, preParsing },
      async (req, reply) => {
        if (!Buffer.isBuffer(req.body)) throw E.validationError('errors.wishlistPhotoInvalidImage');
        const deps = {
          wishlistRepository: d.wishlistRepository,
          photoProcessor: d.wishlistPhotoProcessor,
          clock: d.clock,
          logger: req.log,
          ...storageOpt,
          ...idOpt,
        };
        const res = await UC.uploadWishlistItemPhoto(deps, {
          groupId: extractParams(req, 'groupId'),
          callerUid: requireAuthUser(req).uid,
          itemId: extractParams(req, 'itemId'),
          rawImage: req.body,
        });
        return reply.code(HTTP_CREATED).header(CACHE_HDR, PRIVATE_NO_STORE).send(res);
      },
    );
    done();
  });
}

export function registerWishlistPhotoRoutes(
  server: FastifyInstance,
  d: WishlistPhotosRouteDependencies,
): void {
  const preHandler = [createRequireAuthenticatedUser(d.tokenVerifier), requireVerifiedEmail];
  const base = `${S.GROUPS_ENDPOINT_PATH}/:groupId/wishlists`;
  const storageOpt = d.objectStorage !== undefined ? { objectStorage: d.objectStorage } : {};

  registerUploadRoute(server, d, base);

  server.delete<{ Params: DeleteParams }>(
    `${base}/me/items/:itemId/photos/:photoId`,
    { preHandler },
    async (req, reply) => {
      const res = await UC.deleteWishlistItemPhoto(
        {
          wishlistRepository: d.wishlistRepository,
          clock: d.clock,
          logger: req.log,
          ...storageOpt,
        },
        {
          groupId: extractParams(req, 'groupId'),
          callerUid: requireAuthUser(req).uid,
          itemId: extractParams(req, 'itemId'),
          photoId: extractParams(req, 'photoId'),
        },
      );
      return reply.code(HTTP_OK).header(CACHE_HDR, PRIVATE_NO_STORE).send(res);
    },
  );

  server.get<{ Params: GetParams }>(
    `${base}/:ownerUid/photos/:photoId`,
    { preHandler },
    async (req, reply) => {
      const bytes = await UC.getWishlistItemPhoto(
        { wishlistRepository: d.wishlistRepository, ...storageOpt },
        {
          groupId: extractParams(req, 'groupId'),
          callerUid: requireAuthUser(req).uid,
          ownerUid: extractParams(req, 'ownerUid'),
          photoId: extractParams(req, 'photoId'),
        },
      );
      return reply
        .code(HTTP_OK)
        .header(CT_HDR, WEBP_CT)
        .header(CACHE_HDR, PRIVATE_NO_STORE)
        .header(CSP_HDR, SANDBOX_CSP)
        .send(bytes);
    },
  );
}
