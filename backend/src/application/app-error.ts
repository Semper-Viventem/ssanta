import {
  MIN_PARTICIPANTS_FOR_DRAW,
  type ApiErrorCode,
  type DrawFeasibilityDiagnostic,
  type I18nMessageKey,
} from '@ssanta/shared';

const STATUS_BAD_REQUEST = 400;
const STATUS_UNAUTHORIZED = 401;
const STATUS_FORBIDDEN = 403;
const STATUS_NOT_FOUND = 404;
const STATUS_CONFLICT = 409;
const STATUS_PAYLOAD_TOO_LARGE = 413;
const STATUS_UNSUPPORTED_MEDIA_TYPE = 415;
const STATUS_UNPROCESSABLE_ENTITY = 422;
const STATUS_TOO_MANY_REQUESTS = 429;
const STATUS_INTERNAL_SERVER_ERROR = 500;
const STATUS_SERVICE_UNAVAILABLE = 503;
const MIN_RETRY_AFTER_SECONDS = 1;

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ApiErrorCode;
  public readonly messageKey: I18nMessageKey;
  public readonly details?: Readonly<Record<string, unknown>>;
  public readonly retryAfterSeconds?: number;

  public constructor(
    statusCode: number,
    code: ApiErrorCode,
    messageKey: I18nMessageKey,
    details?: Readonly<Record<string, unknown>>,
    retryAfterSeconds?: number,
  ) {
    super(messageKey);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.messageKey = messageKey;
    if (details !== undefined) {
      this.details = details;
    }
    if (retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = retryAfterSeconds;
    }
  }
}

export const unauthenticatedError = (): AppError =>
  new AppError(STATUS_UNAUTHORIZED, 'UNAUTHENTICATED', 'errors.unauthenticated');

export const emailNotVerifiedError = (): AppError =>
  new AppError(STATUS_FORBIDDEN, 'EMAIL_NOT_VERIFIED', 'errors.emailNotVerified');

export const forbiddenError = (messageKey: I18nMessageKey = 'errors.forbidden'): AppError =>
  new AppError(STATUS_FORBIDDEN, 'FORBIDDEN', messageKey);

export const notFoundError = (messageKey: I18nMessageKey = 'errors.notFound'): AppError =>
  new AppError(STATUS_NOT_FOUND, 'NOT_FOUND', messageKey);

export const validationError = (
  messageKey: I18nMessageKey = 'errors.validationFailed',
  details?: Readonly<Record<string, unknown>>,
): AppError => new AppError(STATUS_BAD_REQUEST, 'VALIDATION_ERROR', messageKey, details);

export const conflictError = (
  messageKey: I18nMessageKey = 'errors.conflict',
  details?: Readonly<Record<string, unknown>>,
): AppError => new AppError(STATUS_CONFLICT, 'CONFLICT', messageKey, details);

export const inviteDisabledError = (): AppError =>
  new AppError(STATUS_CONFLICT, 'INVITE_DISABLED', 'errors.inviteDisabled');

export const inviteRotateRequiredError = (): AppError =>
  new AppError(STATUS_CONFLICT, 'INVITE_DISABLED', 'errors.inviteRotateRequired');

export const inviteEmailLimitReachedError = (
  cap: number,
  sentCount: number,
  requestedCount: number,
): AppError =>
  new AppError(STATUS_CONFLICT, 'INVITE_EMAIL_LIMIT_REACHED', 'errors.inviteEmailLimitReached', {
    cap,
    sentCount,
    requestedCount,
  });

export const emailDeliveryFailedError = (): AppError =>
  new AppError(STATUS_INTERNAL_SERVER_ERROR, 'INTERNAL_ERROR', 'errors.emailDeliveryFailed');

export const internalJobAuthNotConfiguredError = (): AppError =>
  new AppError(STATUS_SERVICE_UNAVAILABLE, 'INTERNAL_ERROR', 'errors.internalJobAuthNotConfigured');

export const payloadTooLargeError = (
  messageKey: I18nMessageKey = 'errors.payloadTooLarge',
): AppError => new AppError(STATUS_PAYLOAD_TOO_LARGE, 'PAYLOAD_TOO_LARGE', messageKey);

export const unsupportedMediaTypeError = (
  messageKey: I18nMessageKey = 'errors.unsupportedMediaType',
): AppError => new AppError(STATUS_UNSUPPORTED_MEDIA_TYPE, 'UNSUPPORTED_MEDIA_TYPE', messageKey);

export const avatarInvalidImageError = (): AppError => validationError('errors.avatarInvalidImage');

export const avatarStorageNotConfiguredError = (): AppError =>
  new AppError(STATUS_SERVICE_UNAVAILABLE, 'INTERNAL_ERROR', 'errors.avatarStorageNotConfigured');

export const wishlistPhotoStorageNotConfiguredError = (): AppError =>
  new AppError(
    STATUS_SERVICE_UNAVAILABLE,
    'INTERNAL_ERROR',
    'errors.wishlistPhotoStorageNotConfigured',
  );

export const groupArchivedError = (): AppError =>
  new AppError(STATUS_CONFLICT, 'GROUP_ARCHIVED', 'errors.groupArchived');

export const qaThreadPausedError = (): AppError => conflictError('errors.qaThreadPaused');

export const invalidPaginationCursorError = (): AppError =>
  validationError('errors.invalidPaginationCursor', {
    fields: [{ path: 'cursor', messageKey: 'errors.invalidPaginationCursor' }],
  });

export const unprocessableError = (
  code: Extract<ApiErrorCode, 'MIN_PARTICIPANTS_NOT_MET' | 'DRAW_INFEASIBLE'>,
  messageKey: I18nMessageKey,
  details?: Readonly<Record<string, unknown>>,
): AppError => new AppError(STATUS_UNPROCESSABLE_ENTITY, code, messageKey, details);

export const minParticipantsNotMetError = (participatingCount: number): AppError =>
  unprocessableError('MIN_PARTICIPANTS_NOT_MET', 'errors.minParticipantsNotMet', {
    participatingCount,
    minRequired: MIN_PARTICIPANTS_FOR_DRAW,
  });

export const drawInfeasibleError = (diagnostic?: DrawFeasibilityDiagnostic | null): AppError =>
  unprocessableError(
    'DRAW_INFEASIBLE',
    'errors.drawInfeasible',
    diagnostic ? { diagnostic } : undefined,
  );

export const spoilerConfirmationRequiredError = (): AppError =>
  new AppError(
    STATUS_BAD_REQUEST,
    'SPOILER_CONFIRMATION_REQUIRED',
    'errors.spoilerConfirmationRequired',
  );

export const rateLimitedError = (
  retryAfterSeconds: number,
  messageKey: I18nMessageKey = 'errors.rateLimited',
): AppError => {
  const clampedSeconds = Math.max(MIN_RETRY_AFTER_SECONDS, Math.ceil(retryAfterSeconds));
  return new AppError(
    STATUS_TOO_MANY_REQUESTS,
    'RATE_LIMITED',
    messageKey,
    { retryAfterSeconds: clampedSeconds },
    clampedSeconds,
  );
};

export const wishlistEmptyNotAllowedError = (): AppError =>
  validationError('errors.wishlistEmptyNotAllowed', {
    fields: [{ path: 'items', messageKey: 'errors.wishlistEmptyNotAllowed' }],
  });

export const wishlistReminderCooldownError = (
  retryAfterSeconds: number,
  nextAvailableAt: string,
): AppError => {
  const clampedSeconds = Math.max(MIN_RETRY_AFTER_SECONDS, Math.ceil(retryAfterSeconds));
  return new AppError(
    STATUS_TOO_MANY_REQUESTS,
    'WISHLIST_REMINDER_COOLDOWN',
    'errors.wishlistReminderCooldown',
    { nextAvailableAt },
    clampedSeconds,
  );
};

export const wishlistReminderDeliveryFailedError = (): AppError =>
  new AppError(
    STATUS_INTERNAL_SERVER_ERROR,
    'INTERNAL_ERROR',
    'errors.wishlistReminderDeliveryFailed',
  );
