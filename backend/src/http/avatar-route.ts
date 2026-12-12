import {
  AVATARS_ENDPOINT_PATH,
  AVATAR_ALLOWED_CONTENT_TYPES,
  AVATAR_CACHE_MAX_AGE_SECONDS,
  AVATAR_UPLOAD_RATE_LIMIT_MAX,
  AVATAR_UPLOAD_RATE_LIMIT_WINDOW_MS,
  MAX_AVATAR_UPLOAD_BYTES,
  ME_AVATAR_ENDPOINT_PATH,
} from '@ssanta/shared';
import type { FastifyInstance, FastifyRequest, preParsingAsyncHookHandler } from 'fastify';
import {
  avatarInvalidImageError,
  avatarStorageNotConfiguredError,
  payloadTooLargeError,
  rateLimitedError,
  unauthenticatedError,
  unsupportedMediaTypeError,
} from '../application/app-error.js';
import {
  deleteUserAvatar,
  getUploadedAvatar,
  uploadUserAvatar,
} from '../application/avatar-use-cases.js';
import type { AvatarImageProcessor } from '../ports/avatar-image-processor.js';
import type { AvatarStorage } from '../ports/avatar-storage.js';
import type { Clock } from '../ports/clock.js';
import type { RateLimiter } from '../ports/rate-limiter.js';
import type { TokenVerifier, VerifiedAuthUser } from '../ports/token-verifier.js';
import type { UserProfileRepository } from '../ports/user-profile-repository.js';
import { createRequireAuthenticatedUser } from './auth-hook.js';
import {
  mapErrorToHttpResponse,
  sendMappedHttpError,
  type MappedHttpError,
} from './error-mapper.js';

const HTTP_STATUS_OK = 200;
const HTTP_STATUS_PAYLOAD_TOO_LARGE = 413;
const HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE = 415;
const CACHE_CONTROL_HEADER = 'Cache-Control';
const CACHE_CONTROL_PRIVATE_NO_CACHE = 'private, no-cache';
const CACHE_CONTROL_PUBLIC_IMMUTABLE = `public, max-age=${AVATAR_CACHE_MAX_AGE_SECONDS}, immutable`;
const CONTENT_TYPE_HEADER = 'Content-Type';
const AVATAR_OUTPUT_CONTENT_TYPE = 'image/webp';
const CSP_HEADER = 'Content-Security-Policy';
const AVATAR_SANDBOX_CSP = "default-src 'none'; sandbox";
const AVATAR_UPLOAD_RATE_LIMIT_PREFIX = 'avatar-upload';
const CONTENT_LENGTH_DIGITS_PATTERN = /^\d+$/;
const ALLOWED_MEDIA_TYPES: ReadonlySet<string> = new Set(AVATAR_ALLOWED_CONTENT_TYPES);

export interface AvatarRouteDependencies {
  readonly clock: Clock;
  readonly tokenVerifier: TokenVerifier;
  readonly userProfileRepository: UserProfileRepository;
  readonly avatarImageProcessor: AvatarImageProcessor;
  readonly avatarStorage?: AvatarStorage;
  readonly rateLimiter: RateLimiter;
  readonly generateAvatarId: () => string;
}

interface AvatarParams {
  readonly avatarId?: string;
}

function getAuthenticatedUser(request: FastifyRequest): VerifiedAuthUser {
  if (!request.authUser) throw unauthenticatedError();
  return request.authUser;
}

function getAcceptLanguage(request: FastifyRequest): string | null {
  const header = request.headers['accept-language'];
  return typeof header === 'string' ? header : null;
}

function extractBaseMediaType(headerValue: string | string[] | undefined): string | null {
  if (typeof headerValue !== 'string') return null;
  const base = headerValue.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return base.length > 0 ? base : null;
}

function assertAllowedUploadContentType(headerValue: string | string[] | undefined): void {
  const mediaType = extractBaseMediaType(headerValue);
  if (mediaType === null || !ALLOWED_MEDIA_TYPES.has(mediaType)) {
    throw unsupportedMediaTypeError('errors.avatarUnsupportedType');
  }
}

function assertContentLengthWithinLimit(headerValue: string | string[] | undefined): void {
  if (typeof headerValue !== 'string') return;
  const trimmed = headerValue.trim();
  if (!CONTENT_LENGTH_DIGITS_PATTERN.test(trimmed)) return;
  if (Number(trimmed) > MAX_AVATAR_UPLOAD_BYTES) {
    throw payloadTooLargeError('errors.avatarTooLarge');
  }
}

function mapAvatarUploadError(error: unknown): MappedHttpError {
  const mapped = mapErrorToHttpResponse(error);
  if (mapped.statusCode === HTTP_STATUS_PAYLOAD_TOO_LARGE) {
    return {
      statusCode: HTTP_STATUS_PAYLOAD_TOO_LARGE,
      envelope: { error: { code: 'PAYLOAD_TOO_LARGE', messageKey: 'errors.avatarTooLarge' } },
    };
  }
  if (mapped.statusCode === HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE) {
    return {
      statusCode: HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
      envelope: {
        error: { code: 'UNSUPPORTED_MEDIA_TYPE', messageKey: 'errors.avatarUnsupportedType' },
      },
    };
  }
  return mapped;
}

function createAvatarUploadPreParsingGate(
  deps: AvatarRouteDependencies,
): preParsingAsyncHookHandler {
  return (request, _reply, payload) => {
    let authUser: VerifiedAuthUser;
    try {
      authUser = getAuthenticatedUser(request);
      if (deps.avatarStorage === undefined) {
        throw avatarStorageNotConfiguredError();
      }
      assertAllowedUploadContentType(request.headers['content-type']);
      assertContentLengthWithinLimit(request.headers['content-length']);
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error('Invalid upload headers'));
    }
    const decision = deps.rateLimiter.consume(
      `${AVATAR_UPLOAD_RATE_LIMIT_PREFIX}:${authUser.uid}`,
      AVATAR_UPLOAD_RATE_LIMIT_MAX,
      AVATAR_UPLOAD_RATE_LIMIT_WINDOW_MS,
    );
    if (!decision.allowed) {
      return Promise.reject(rateLimitedError(decision.retryAfterSeconds));
    }
    return Promise.resolve(payload);
  };
}

function registerAvatarUploadRoute(server: FastifyInstance, deps: AvatarRouteDependencies): void {
  const requireAuth = createRequireAuthenticatedUser(deps.tokenVerifier);
  const preParsingGate = createAvatarUploadPreParsingGate(deps);

  void server.register((uploadScope, _options, done) => {
    uploadScope.removeAllContentTypeParsers();
    uploadScope.addContentTypeParser(
      [...AVATAR_ALLOWED_CONTENT_TYPES],
      { parseAs: 'buffer', bodyLimit: MAX_AVATAR_UPLOAD_BYTES },
      (_request, body, parserDone) => {
        parserDone(null, body);
      },
    );
    uploadScope.setErrorHandler((error, request, reply) =>
      sendMappedHttpError(mapAvatarUploadError(error), error, request, reply),
    );
    uploadScope.put(
      ME_AVATAR_ENDPOINT_PATH,
      { onRequest: [requireAuth], preParsing: [preParsingGate] },
      async (request, reply) => {
        if (!Buffer.isBuffer(request.body)) throw avatarInvalidImageError();
        const result = await uploadUserAvatar({
          authUser: getAuthenticatedUser(request),
          acceptLanguageHeader: getAcceptLanguage(request),
          rawImage: request.body,
          userProfileRepository: deps.userProfileRepository,
          avatarImageProcessor: deps.avatarImageProcessor,
          ...(deps.avatarStorage !== undefined ? { avatarStorage: deps.avatarStorage } : {}),
          clock: deps.clock,
          generateAvatarId: deps.generateAvatarId,
          logger: request.log,
        });
        return reply
          .code(HTTP_STATUS_OK)
          .header(CACHE_CONTROL_HEADER, CACHE_CONTROL_PRIVATE_NO_CACHE)
          .send(result);
      },
    );
    done();
  });
}

export function registerAvatarRoutes(server: FastifyInstance, deps: AvatarRouteDependencies): void {
  const requireAuth = createRequireAuthenticatedUser(deps.tokenVerifier);
  registerAvatarUploadRoute(server, deps);

  server.delete(ME_AVATAR_ENDPOINT_PATH, { preHandler: [requireAuth] }, async (request, reply) => {
    const result = await deleteUserAvatar({
      authUser: getAuthenticatedUser(request),
      acceptLanguageHeader: getAcceptLanguage(request),
      userProfileRepository: deps.userProfileRepository,
      ...(deps.avatarStorage !== undefined ? { avatarStorage: deps.avatarStorage } : {}),
      clock: deps.clock,
      logger: request.log,
    });
    return reply
      .code(HTTP_STATUS_OK)
      .header(CACHE_CONTROL_HEADER, CACHE_CONTROL_PRIVATE_NO_CACHE)
      .send(result);
  });

  server.get<{ Params: AvatarParams }>(
    `${AVATARS_ENDPOINT_PATH}/:avatarId`,
    async (request, reply) => {
      const bytes = await getUploadedAvatar({
        avatarId: request.params.avatarId ?? '',
        ...(deps.avatarStorage !== undefined ? { avatarStorage: deps.avatarStorage } : {}),
      });
      return reply
        .code(HTTP_STATUS_OK)
        .header(CONTENT_TYPE_HEADER, AVATAR_OUTPUT_CONTENT_TYPE)
        .header(CACHE_CONTROL_HEADER, CACHE_CONTROL_PUBLIC_IMMUTABLE)
        .header(CSP_HEADER, AVATAR_SANDBOX_CSP)
        .send(bytes);
    },
  );
}
