import { createHash } from 'node:crypto';
import {
  ASCII_CONTROL_CHAR_PATTERN,
  NormalizedEmailAddressSchema,
  WHITESPACE_CHAR_PATTERN,
} from '@ssanta/shared';
import { z } from 'zod';

export const DEFAULT_SERVER_PORT = 3001;
export const MIN_SERVER_PORT = 1;
export const MAX_SERVER_PORT = 65535;
export const DEFAULT_SERVER_HOST = '0.0.0.0';
export const DEFAULT_FIREBASE_PROJECT_ID = 'ssanta-local-dev';
export const DEFAULT_APP_BASE_URL = 'http://localhost:5173';
export const INVITE_CIPHER_KEY_BYTES = 32;
export const MIN_PROD_INTERNAL_JOB_SECRET_LENGTH = 32;

const HEX_KEY_PATTERN = /^[0-9a-fA-F]{64}$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const BASE64_QUANTUM = 4;
const TRAILING_SLASHES = /\/+$/;
const DEV_FALLBACK_KEY_SEED = 'ssanta-dev-only-invite-token-key';
const GCS_BUCKET_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/;
const EMULATOR_HOST_PORT_PATTERN = /^(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+):(\d{1,5})$/;
const LEADING_ZERO_PORT_PATTERN = /^0\d/;

export const NODE_ENVS = ['development', 'test', 'production'] as const;
export type NodeEnv = (typeof NODE_ENVS)[number];

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

const OptionalNonEmptyStringSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).optional(),
);

const OptionalRawConfigStringSchema = z.preprocess(
  (value) =>
    typeof value === 'string' && value.trim() === '' && !ASCII_CONTROL_CHAR_PATTERN.test(value)
      ? undefined
      : value,
  z.string().optional(),
);

const RawServerEnvSchema = z.object({
  PORT: z.coerce
    .number()
    .int()
    .min(MIN_SERVER_PORT)
    .max(MAX_SERVER_PORT)
    .default(DEFAULT_SERVER_PORT),
  HOST: z.string().trim().min(1).default(DEFAULT_SERVER_HOST),
  NODE_ENV: z.enum(NODE_ENVS).default('development'),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  FIREBASE_PROJECT_ID: OptionalNonEmptyStringSchema,
  FIREBASE_AUTH_EMULATOR_HOST: OptionalNonEmptyStringSchema,
  FIRESTORE_EMULATOR_HOST: OptionalNonEmptyStringSchema,
  FIREBASE_STORAGE_BUCKET: OptionalRawConfigStringSchema,
  FIREBASE_STORAGE_EMULATOR_HOST: OptionalRawConfigStringSchema,
  APP_BASE_URL: OptionalNonEmptyStringSchema,
  INVITE_TOKEN_ENCRYPTION_KEY: OptionalNonEmptyStringSchema,
  RESEND_API_KEY: OptionalRawConfigStringSchema,
  EMAIL_FROM_ADDRESS: OptionalRawConfigStringSchema,
  INTERNAL_JOB_SECRET: OptionalRawConfigStringSchema,
  INTERNAL_JOB_OIDC_AUDIENCE: OptionalRawConfigStringSchema,
  INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL: OptionalRawConfigStringSchema,
});

export interface ServerConfig {
  readonly port: number;
  readonly host: string;
  readonly nodeEnv: NodeEnv;
  readonly logLevel: LogLevel;
  readonly appBaseUrl: string;
  readonly inviteTokenEncryptionKey: Buffer;
  readonly usedDevFallbackEncryptionKey: boolean;
  readonly firebaseProjectId?: string;
  readonly firebaseAuthEmulatorHost?: string;
  readonly firestoreEmulatorHost?: string;
  readonly firebaseStorageBucket?: string;
  readonly firebaseStorageEmulatorHost?: string;
  readonly resendApiKey?: string;
  readonly emailFromAddress?: string;
  readonly internalJobSecret?: string;
  readonly internalJobOidcAudience?: string;
  readonly internalJobOidcServiceAccountEmail?: string;
}

export function decodeEncryptionKey(raw: string): Buffer {
  if (HEX_KEY_PATTERN.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  if (BASE64_PATTERN.test(raw) && raw.length % BASE64_QUANTUM === 0) {
    const decoded = Buffer.from(raw, 'base64');
    if (decoded.length === INVITE_CIPHER_KEY_BYTES && decoded.toString('base64') === raw) {
      return decoded;
    }
  }
  throw new Error('Invalid INVITE_TOKEN_ENCRYPTION_KEY: expected 32-byte hex or base64');
}

export function deriveDevFallbackEncryptionKey(): Buffer {
  return createHash('sha256').update(DEV_FALLBACK_KEY_SEED, 'utf8').digest();
}

export function parseEmailFromAddress(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (ASCII_CONTROL_CHAR_PATTERN.test(raw)) {
    throw new Error('Invalid EMAIL_FROM_ADDRESS: must not contain control characters');
  }
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.includes(',') || trimmed.includes(';')) {
    throw new Error('Invalid EMAIL_FROM_ADDRESS');
  }
  const openIdx = trimmed.indexOf('<');
  const closeIdx = trimmed.indexOf('>');
  if (openIdx === -1 && closeIdx === -1) {
    if (!NormalizedEmailAddressSchema.safeParse(trimmed).success) {
      throw new Error('Invalid EMAIL_FROM_ADDRESS');
    }
    return trimmed;
  }
  const hasMultipleBrackets =
    trimmed.indexOf('<', openIdx + 1) !== -1 || trimmed.indexOf('>', closeIdx + 1) !== -1;
  if (
    openIdx <= 0 ||
    closeIdx !== trimmed.length - 1 ||
    openIdx > closeIdx ||
    hasMultipleBrackets
  ) {
    throw new Error('Invalid EMAIL_FROM_ADDRESS');
  }
  const displayName = trimmed.slice(0, openIdx).trim();
  const address = trimmed.slice(openIdx + 1, closeIdx);
  if (
    displayName === '' ||
    address !== address.trim() ||
    !NormalizedEmailAddressSchema.safeParse(address).success
  ) {
    throw new Error('Invalid EMAIL_FROM_ADDRESS');
  }
  return trimmed;
}

function parseResendApiKey(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (ASCII_CONTROL_CHAR_PATTERN.test(raw)) {
    throw new Error('Invalid RESEND_API_KEY: must not contain control characters');
  }
  const trimmed = raw.trim();
  if (trimmed === '' || WHITESPACE_CHAR_PATTERN.test(trimmed)) {
    throw new Error('Invalid RESEND_API_KEY: must not contain whitespace');
  }
  return trimmed;
}

function parseInternalJobSecret(raw: string | undefined, nodeEnv: NodeEnv): string | undefined {
  if (raw === undefined) return undefined;
  if (ASCII_CONTROL_CHAR_PATTERN.test(raw)) {
    throw new Error('Invalid INTERNAL_JOB_SECRET: must not contain control characters');
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    throw new Error('Invalid INTERNAL_JOB_SECRET');
  }
  if (nodeEnv === 'production' && trimmed.length < MIN_PROD_INTERNAL_JOB_SECRET_LENGTH) {
    throw new Error('Invalid INTERNAL_JOB_SECRET: must be at least 32 characters in production');
  }
  return trimmed;
}

function parseInternalJobOidcAudience(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (ASCII_CONTROL_CHAR_PATTERN.test(raw)) {
    throw new Error('Invalid INTERNAL_JOB_OIDC_AUDIENCE');
  }
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid INTERNAL_JOB_OIDC_AUDIENCE');
  }
  const hasForbiddenParts =
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== '';
  if (hasForbiddenParts) {
    throw new Error('Invalid INTERNAL_JOB_OIDC_AUDIENCE: expected clean https URL');
  }
  const cleanPath = parsed.pathname.replace(TRAILING_SLASHES, '');
  return cleanPath === '' ? parsed.origin : `${parsed.origin}${cleanPath}`;
}

function parseInternalJobOidcServiceAccountEmail(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (ASCII_CONTROL_CHAR_PATTERN.test(raw)) {
    throw new Error('Invalid INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL');
  }
  const parsed = NormalizedEmailAddressSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Invalid INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL');
  }
  return parsed.data;
}

function parseAppBaseUrl(rawUrl: string | undefined, nodeEnv: NodeEnv): string {
  if (rawUrl === undefined) {
    if (nodeEnv === 'production') throw new Error('APP_BASE_URL is required in production');
    return DEFAULT_APP_BASE_URL;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid APP_BASE_URL');
  }
  const validProtocol =
    nodeEnv === 'production'
      ? parsed.protocol === 'https:'
      : parsed.protocol === 'http:' || parsed.protocol === 'https:';
  const hasExtraParts =
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    parsed.pathname.replace(TRAILING_SLASHES, '') !== '';
  if (!validProtocol || hasExtraParts) {
    throw new Error('Invalid APP_BASE_URL: expected clean origin (https required in production)');
  }
  return parsed.origin;
}

function resolveEncryptionKey(rawKey: string | undefined, nodeEnv: NodeEnv) {
  if (rawKey !== undefined) {
    return { key: decodeEncryptionKey(rawKey), usedDevFallback: false };
  }
  if (nodeEnv === 'production') {
    throw new Error('INVITE_TOKEN_ENCRYPTION_KEY is required in production');
  }
  return { key: deriveDevFallbackEncryptionKey(), usedDevFallback: true };
}

function parseFirebaseStorageBucket(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (
    ASCII_CONTROL_CHAR_PATTERN.test(raw) ||
    !GCS_BUCKET_NAME_PATTERN.test(raw) ||
    raw.includes('..')
  ) {
    throw new Error('Invalid FIREBASE_STORAGE_BUCKET: expected valid GCS bucket name');
  }
  return raw;
}

function parseFirebaseStorageEmulatorHost(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (ASCII_CONTROL_CHAR_PATTERN.test(raw) || WHITESPACE_CHAR_PATTERN.test(raw)) {
    throw new Error('Invalid FIREBASE_STORAGE_EMULATOR_HOST: expected clean host:port');
  }
  const match = EMULATOR_HOST_PORT_PATTERN.exec(raw);
  if (match === null) {
    throw new Error('Invalid FIREBASE_STORAGE_EMULATOR_HOST: expected clean host:port');
  }
  const [, host, portRaw] = match;
  if (
    host === undefined ||
    portRaw === undefined ||
    host === '.' ||
    host === '..' ||
    LEADING_ZERO_PORT_PATTERN.test(portRaw)
  ) {
    throw new Error('Invalid FIREBASE_STORAGE_EMULATOR_HOST: expected clean host:port');
  }
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < MIN_SERVER_PORT || port > MAX_SERVER_PORT) {
    throw new Error('Invalid FIREBASE_STORAGE_EMULATOR_HOST: port out of range');
  }
  try {
    const parsed = new URL(`http://${host}:${MIN_SERVER_PORT}`);
    if (parsed.hostname.length === 0) {
      throw new Error('Invalid FIREBASE_STORAGE_EMULATOR_HOST: expected clean host:port');
    }
  } catch {
    throw new Error('Invalid FIREBASE_STORAGE_EMULATOR_HOST: expected clean host:port');
  }
  return raw;
}

function resolveEmailConfig(parsed: z.output<typeof RawServerEnvSchema>) {
  const resendApiKey = parseResendApiKey(parsed.RESEND_API_KEY);
  const emailFromAddress = parseEmailFromAddress(parsed.EMAIL_FROM_ADDRESS);
  if (resendApiKey !== undefined && emailFromAddress === undefined) {
    throw new Error('EMAIL_FROM_ADDRESS is required when RESEND_API_KEY is configured');
  }
  return {
    ...(resendApiKey !== undefined ? { resendApiKey } : {}),
    ...(emailFromAddress !== undefined ? { emailFromAddress } : {}),
  };
}

function resolveInternalJobConfig(parsed: z.output<typeof RawServerEnvSchema>) {
  const internalJobSecret = parseInternalJobSecret(parsed.INTERNAL_JOB_SECRET, parsed.NODE_ENV);
  const internalJobOidcAudience = parseInternalJobOidcAudience(parsed.INTERNAL_JOB_OIDC_AUDIENCE);
  const internalJobOidcServiceAccountEmail = parseInternalJobOidcServiceAccountEmail(
    parsed.INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL,
  );
  if (internalJobOidcServiceAccountEmail !== undefined && internalJobOidcAudience === undefined) {
    throw new Error(
      'INTERNAL_JOB_OIDC_AUDIENCE is required when INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL is configured',
    );
  }
  if (
    parsed.NODE_ENV === 'production' &&
    internalJobOidcAudience !== undefined &&
    internalJobOidcServiceAccountEmail === undefined
  ) {
    throw new Error(
      'INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL is required when INTERNAL_JOB_OIDC_AUDIENCE is configured in production',
    );
  }
  return {
    ...(internalJobSecret !== undefined ? { internalJobSecret } : {}),
    ...(internalJobOidcAudience !== undefined ? { internalJobOidcAudience } : {}),
    ...(internalJobOidcServiceAccountEmail !== undefined
      ? { internalJobOidcServiceAccountEmail }
      : {}),
  };
}

export function loadServerConfig(
  rawEnv: Readonly<Record<string, string | undefined>> = process.env,
): ServerConfig {
  const parsed = RawServerEnvSchema.parse(rawEnv);
  const appBaseUrl = parseAppBaseUrl(parsed.APP_BASE_URL, parsed.NODE_ENV);
  const { key, usedDevFallback } = resolveEncryptionKey(
    parsed.INVITE_TOKEN_ENCRYPTION_KEY,
    parsed.NODE_ENV,
  );
  const firebaseStorageBucket = parseFirebaseStorageBucket(parsed.FIREBASE_STORAGE_BUCKET);
  const firebaseStorageEmulatorHost = parseFirebaseStorageEmulatorHost(
    parsed.FIREBASE_STORAGE_EMULATOR_HOST,
  );
  const usingEmulators =
    parsed.FIREBASE_AUTH_EMULATOR_HOST !== undefined ||
    parsed.FIRESTORE_EMULATOR_HOST !== undefined ||
    firebaseStorageEmulatorHost !== undefined;
  const firebaseProjectId =
    parsed.FIREBASE_PROJECT_ID ?? (usingEmulators ? DEFAULT_FIREBASE_PROJECT_ID : undefined);
  const emailConfig = resolveEmailConfig(parsed);
  const internalJobConfig = resolveInternalJobConfig(parsed);

  return {
    port: parsed.PORT,
    host: parsed.HOST,
    nodeEnv: parsed.NODE_ENV,
    logLevel: parsed.LOG_LEVEL,
    appBaseUrl,
    inviteTokenEncryptionKey: key,
    usedDevFallbackEncryptionKey: usedDevFallback,
    ...(firebaseProjectId !== undefined ? { firebaseProjectId } : {}),
    ...(parsed.FIREBASE_AUTH_EMULATOR_HOST !== undefined
      ? { firebaseAuthEmulatorHost: parsed.FIREBASE_AUTH_EMULATOR_HOST }
      : {}),
    ...(parsed.FIRESTORE_EMULATOR_HOST !== undefined
      ? { firestoreEmulatorHost: parsed.FIRESTORE_EMULATOR_HOST }
      : {}),
    ...(firebaseStorageBucket !== undefined ? { firebaseStorageBucket } : {}),
    ...(firebaseStorageEmulatorHost !== undefined ? { firebaseStorageEmulatorHost } : {}),
    ...emailConfig,
    ...internalJobConfig,
  };
}
