import { pino, type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import type { LogLevel } from './env.js';

export const REDACTED_LOG_CENSOR = '[REDACTED]';

const SENSITIVE_HEADER_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  '*.headers.authorization',
  '*.headers.cookie',
  'headers.authorization',
  'headers.cookie',
] as const;

export const SENSITIVE_LOG_FIELDS = [
  'email',
  'emails',
  'displayName',
  'displayNameSnapshot',
  'avatarUrl',
  'avatarUrlSnapshot',
  'idToken',
  'inviteToken',
  'inviteUrl',
  'inviteTokenHash',
  'inviteTokenCiphertext',
  'assignments',
  'pairs',
  'giverUid',
  'receiverUid',
  'santaUid',
  'gifteeUid',
  'password',
  'token',
] as const;

export const REDACTED_LOG_PATHS: readonly string[] = [
  ...SENSITIVE_HEADER_PATHS,
  ...SENSITIVE_LOG_FIELDS.flatMap((field) => [field, `*.${field}`, `*.*.${field}`]),
];

export function createLoggerOptions(level: LogLevel): LoggerOptions {
  return { level, redact: { paths: [...REDACTED_LOG_PATHS], censor: REDACTED_LOG_CENSOR } };
}

export function createLogger(level: LogLevel, destination?: DestinationStream): Logger {
  const options = createLoggerOptions(level);
  return destination ? pino(options, destination) : pino(options);
}
