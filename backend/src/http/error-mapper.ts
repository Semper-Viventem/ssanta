import { isI18nMessageKey, type ApiErrorEnvelope, type I18nMessageKey } from '@ssanta/shared';
import type { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { AppError } from '../application/app-error.js';

const HTTP_STATUS_BAD_REQUEST = 400;
const HTTP_STATUS_NOT_FOUND = 404;
const HTTP_STATUS_INTERNAL_SERVER_ERROR = 500;
const RETRY_AFTER_HEADER = 'Retry-After';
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

export function registerErrorHandling(server: FastifyInstance): void {
  server.setNotFoundHandler((_request, reply) =>
    reply.code(HTTP_STATUS_NOT_FOUND).send(createNotFoundEnvelope()),
  );

  server.setErrorHandler((error, request, reply) => {
    const { statusCode, envelope, retryAfterSeconds } = mapErrorToHttpResponse(error);
    if (retryAfterSeconds !== undefined) {
      reply.header(RETRY_AFTER_HEADER, String(retryAfterSeconds));
    }
    if (statusCode >= HTTP_STATUS_INTERNAL_SERVER_ERROR) {
      request.log.error(
        {
          statusCode,
          errorCode: envelope.error.code,
          errorName: error instanceof Error ? error.name : 'UnknownError',
        },
        'Unhandled backend error',
      );
    }
    return reply.code(statusCode).send(envelope);
  });
}
