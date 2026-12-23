import { pino, type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import type { LogLevel } from './env.js';

export const REDACTED_LOG_CENSOR = '[REDACTED]';

const API_INVITE_URL_PATTERN = /\/api\/v1\/invites\/(?!code(?:\/|$))[^/?#]+/gi;
const API_AVATAR_URL_PATTERN = /\/api\/v1\/avatars\/[^/?#]+/gi;
const API_WISHLIST_PHOTO_DELETE_URL_PATTERN =
  /\/api\/v1\/groups\/([^/?#]+)\/wishlists\/me\/items\/[^/?#]+\/photos\/[^/?#]+/gi;
const API_WISHLIST_PHOTO_POST_URL_PATTERN =
  /\/api\/v1\/groups\/([^/?#]+)\/wishlists\/me\/items\/[^/?#]+\/photos(?=[/?#]|$)/gi;
const API_WISHLIST_PHOTO_GET_URL_PATTERN =
  /\/api\/v1\/groups\/([^/?#]+)\/wishlists\/(?!me(?:[/?#]|$))[^/?#]+\/photos\/[^/?#]+/gi;
const WEB_INVITE_URL_PATTERN = /\/invite\/[^/?#]+/gi;
const REDACTED_API_INVITE_URL = `/api/v1/invites/${REDACTED_LOG_CENSOR}`;
const REDACTED_API_AVATAR_URL = `/api/v1/avatars/${REDACTED_LOG_CENSOR}`;
const REDACTED_API_WISHLIST_PHOTO_DELETE_URL = `/api/v1/groups/$1/wishlists/me/items/${REDACTED_LOG_CENSOR}/photos/${REDACTED_LOG_CENSOR}`;
const REDACTED_API_WISHLIST_PHOTO_POST_URL = `/api/v1/groups/$1/wishlists/me/items/${REDACTED_LOG_CENSOR}/photos`;
const REDACTED_API_WISHLIST_PHOTO_GET_URL = `/api/v1/groups/$1/wishlists/${REDACTED_LOG_CENSOR}/photos/${REDACTED_LOG_CENSOR}`;
const REDACTED_WEB_INVITE_URL = `/invite/${REDACTED_LOG_CENSOR}`;

const SENSITIVE_HEADER_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers.referer',
  'req.headers.x-internal-job-secret',
  '*.headers.authorization',
  '*.headers.cookie',
  '*.headers.referer',
  '*.headers.x-internal-job-secret',
  'headers.authorization',
  'headers.cookie',
  'headers.referer',
  'headers.x-internal-job-secret',
] as const;

export const SENSITIVE_LOG_FIELDS = [
  'email',
  'emails',
  'displayName',
  'displayNameSnapshot',
  'adminLabel',
  'gifteeAdminLabel',
  'avatarUrl',
  'avatarUrlSnapshot',
  'avatarStoragePath',
  'storagePath',
  'photoStoragePath',
  'photo',
  'photos',
  'photoIds',
  'idToken',
  'inviteToken',
  'inviteUrl',
  'inviteTokenHash',
  'inviteTokenCiphertext',
  'inviteCode',
  'inviteCodeHash',
  'inviteCodeCiphertext',
  'inviteTokenEncryptionKey',
  'INVITE_TOKEN_ENCRYPTION_KEY',
  'referer',
  'assignments',
  'pairs',
  'giverUid',
  'receiverUid',
  'recipientUid',
  'santaUid',
  'gifteeUid',
  'exclusion',
  'exclusions',
  'sourceUid',
  'targetUid',
  'giftee',
  'giver',
  'receiver',
  'title',
  'body',
  'messages',
  'wishlist',
  'wishlists',
  'ownWishlist',
  'otherWishlists',
  'items',
  'notes',
  'asSanta',
  'asGiftee',
  'password',
  'token',
  'to',
  'recipient',
  'recipients',
  'missingUids',
  'html',
  'text',
  'subject',
  'digestId',
  'inviteEmail',
  'inviteEmails',
  'resendApiKey',
  'RESEND_API_KEY',
  'internalJobSecret',
  'INTERNAL_JOB_SECRET',
  'x-internal-job-secret',
] as const;

export const REDACTED_LOG_PATHS: readonly string[] = [
  ...SENSITIVE_HEADER_PATHS,
  ...SENSITIVE_LOG_FIELDS.flatMap((field) => [field, `*.${field}`, `*.*.${field}`]),
];

interface LoggableRequest {
  readonly method?: string;
  readonly url?: string;
  readonly hostname?: string;
  readonly ip?: string;
  readonly socket?: { readonly remoteAddress?: string; readonly remotePort?: number };
}

export function redactInviteUrl(url: string): string {
  return url
    .replace(API_INVITE_URL_PATTERN, REDACTED_API_INVITE_URL)
    .replace(WEB_INVITE_URL_PATTERN, REDACTED_WEB_INVITE_URL);
}

export function redactRequestUrl(url: string): string {
  return redactInviteUrl(url)
    .replace(API_AVATAR_URL_PATTERN, REDACTED_API_AVATAR_URL)
    .replace(API_WISHLIST_PHOTO_DELETE_URL_PATTERN, REDACTED_API_WISHLIST_PHOTO_DELETE_URL)
    .replace(API_WISHLIST_PHOTO_POST_URL_PATTERN, REDACTED_API_WISHLIST_PHOTO_POST_URL)
    .replace(API_WISHLIST_PHOTO_GET_URL_PATTERN, REDACTED_API_WISHLIST_PHOTO_GET_URL);
}

function serializeRequest(req: unknown) {
  if (typeof req !== 'object' || req === null) return undefined;
  const request = req as LoggableRequest;
  return {
    method: request.method,
    url: redactRequestUrl(request.url ?? ''),
    hostname: request.hostname,
    remoteAddress: request.ip ?? request.socket?.remoteAddress,
    remotePort: request.socket?.remotePort,
  };
}

export function createLoggerOptions(level: LogLevel): LoggerOptions {
  return {
    level,
    redact: { paths: [...REDACTED_LOG_PATHS], censor: REDACTED_LOG_CENSOR },
    serializers: { req: serializeRequest },
  };
}

export function createLogger(level: LogLevel, destination?: DestinationStream): Logger {
  const options = createLoggerOptions(level);
  return destination ? pino(options, destination) : pino(options);
}
