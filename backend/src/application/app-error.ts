import type { ApiErrorCode, I18nMessageKey } from '@ssanta/shared';

const STATUS_BAD_REQUEST = 400;
const STATUS_UNAUTHORIZED = 401;
const STATUS_FORBIDDEN = 403;
const STATUS_NOT_FOUND = 404;

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ApiErrorCode;
  public readonly messageKey: I18nMessageKey;
  public readonly details?: Readonly<Record<string, unknown>>;

  public constructor(
    statusCode: number,
    code: ApiErrorCode,
    messageKey: I18nMessageKey,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(messageKey);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.messageKey = messageKey;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

export const unauthenticatedError = (): AppError =>
  new AppError(STATUS_UNAUTHORIZED, 'UNAUTHENTICATED', 'errors.unauthenticated');

export const emailNotVerifiedError = (): AppError =>
  new AppError(STATUS_FORBIDDEN, 'EMAIL_NOT_VERIFIED', 'errors.emailNotVerified');

export const notFoundError = (): AppError =>
  new AppError(STATUS_NOT_FOUND, 'NOT_FOUND', 'errors.notFound');

export const validationError = (
  messageKey: I18nMessageKey = 'errors.validationFailed',
  details?: Readonly<Record<string, unknown>>,
): AppError => new AppError(STATUS_BAD_REQUEST, 'VALIDATION_ERROR', messageKey, details);
