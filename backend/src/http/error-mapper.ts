import { isI18nMessageKey, type ApiErrorEnvelope, type I18nMessageKey } from '@ssanta/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { AppError } from '../application/app-error.js';

const HTTP_STATUS_BAD_REQUEST = 400;
const HTTP_STATUS_NOT_FOUND = 404;
const HTTP_STATUS_PAYLOAD_TOO_LARGE = 413;
const HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE = 415;
const HTTP_STATUS_INTERNAL_SERVER_ERROR = 500;
const CACHE_CONTROL_HEADER = 'Cache-Control';
const CACHE_CONTROL_NO_STORE = 'no-store';
const RETRY_AFTER_HEADER = 'Retry-After';
const FASTIFY_BODY_TOO_LARGE_CODE = 'FST_ERR_CTP_BODY_TOO_LARGE';
const FASTIFY_INVALID_MEDIA_TYPE_CODE = 'FST_ERR_CTP_INVALID_MEDIA_TYPE';
const DEFAULT_VALIDATION_MESSAGE_KEY: I18nMessageKey = 'errors.validationFailed';

export interface MappedHttpError {
  readonly statusCode: number;
  readonly envelope: ApiErrorEnvelope;
  readonly retryAfterSeconds?: number;
}

interface ValidationFieldIssue {
  readonly path: string;
  readonly messageKey: I18nMessageKey;
}

function mapZodIssuesToFields(error: ZodError): readonly ValidationFieldIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    messageKey: isI18nMessageKey(issue.message) ? issue.message : DEFAULT_VALIDATION_MESSAGE_KEY,
  }));
}

function isFastifyErrorMatching(
  error: unknown,
  fastifyCode: string,
  expectedStatusCode: number,
): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const candidate = error as { code?: unknown; statusCode?: unknown };
  return candidate.code === fastifyCode || candidate.statusCode === expectedStatusCode;
}

function isFastifyValidationError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const candidate = error as { validation?: unknown; statusCode?: unknown };
  return Array.isArray(candidate.validation) || candidate.statusCode === HTTP_STATUS_BAD_REQUEST;
}

export function createNotFoundEnvelope(): ApiErrorEnvelope {
  return { error: { code: 'NOT_FOUND', messageKey: 'errors.notFound' } };
}

export function mapErrorToHttpResponse(error: unknown): MappedHttpError {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      envelope: {
        error: {
          code: error.code,
          messageKey: error.messageKey,
          ...(error.details !== undefined ? { details: { ...error.details } } : {}),
        },
      },
      ...(error.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: error.retryAfterSeconds }
        : {}),
    };
  }
  if (error instanceof ZodError) {
    const fields = mapZodIssuesToFields(error);
    return {
      statusCode: HTTP_STATUS_BAD_REQUEST,
      envelope: {
        error: {
          code: 'VALIDATION_ERROR',
          messageKey: DEFAULT_VALIDATION_MESSAGE_KEY,
          ...(fields.length > 0 ? { details: { fields } } : {}),
        },
      },
    };
  }
  if (isFastifyErrorMatching(error, FASTIFY_BODY_TOO_LARGE_CODE, HTTP_STATUS_PAYLOAD_TOO_LARGE)) {
    return {
      statusCode: HTTP_STATUS_PAYLOAD_TOO_LARGE,
      envelope: { error: { code: 'PAYLOAD_TOO_LARGE', messageKey: 'errors.payloadTooLarge' } },
    };
  }
  if (
    isFastifyErrorMatching(
      error,
      FASTIFY_INVALID_MEDIA_TYPE_CODE,
      HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
    )
  ) {
    return {
      statusCode: HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
      envelope: {
        error: { code: 'UNSUPPORTED_MEDIA_TYPE', messageKey: 'errors.unsupportedMediaType' },
      },
    };
  }
  if (isFastifyValidationError(error)) {
    return {
      statusCode: HTTP_STATUS_BAD_REQUEST,
      envelope: { error: { code: 'VALIDATION_ERROR', messageKey: DEFAULT_VALIDATION_MESSAGE_KEY } },
    };
  }
  return {
    statusCode: HTTP_STATUS_INTERNAL_SERVER_ERROR,
    envelope: { error: { code: 'INTERNAL_ERROR', messageKey: 'errors.internalError' } },
  };
}

export function sendMappedHttpError(
  mapped: MappedHttpError,
  error: unknown,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply {
  reply.header(CACHE_CONTROL_HEADER, CACHE_CONTROL_NO_STORE);
  if (mapped.retryAfterSeconds !== undefined) {
    reply.header(RETRY_AFTER_HEADER, String(mapped.retryAfterSeconds));
  }
  if (mapped.statusCode >= HTTP_STATUS_INTERNAL_SERVER_ERROR) {
    request.log.error(
      {
        statusCode: mapped.statusCode,
        errorCode: mapped.envelope.error.code,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      },
      'Unhandled backend error',
    );
  }
  return reply.code(mapped.statusCode).send(mapped.envelope);
}

export function registerErrorHandling(server: FastifyInstance): void {
  server.setNotFoundHandler((request, reply) =>
    sendMappedHttpError(
      { statusCode: HTTP_STATUS_NOT_FOUND, envelope: createNotFoundEnvelope() },
      undefined,
      request,
      reply,
    ),
  );

  server.setErrorHandler((error, request, reply) =>
    sendMappedHttpError(mapErrorToHttpResponse(error), error, request, reply),
  );
}
