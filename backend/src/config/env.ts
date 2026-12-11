import { createHash } from 'node:crypto';
import { z } from 'zod';

export const DEFAULT_SERVER_PORT = 3001;
export const MIN_SERVER_PORT = 1;
export const MAX_SERVER_PORT = 65535;
export const DEFAULT_SERVER_HOST = '0.0.0.0';
export const DEFAULT_FIREBASE_PROJECT_ID = 'ssanta-local-dev';
export const DEFAULT_APP_BASE_URL = 'http://localhost:5173';
export const INVITE_CIPHER_KEY_BYTES = 32;

const HEX_KEY_PATTERN = /^[0-9a-fA-F]{64}$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const BASE64_QUANTUM = 4;
const TRAILING_SLASHES = /\/+$/;
const DEV_FALLBACK_KEY_SEED = 'ssanta-dev-only-invite-token-key';

export const NODE_ENVS = ['development', 'test', 'production'] as const;
export type NodeEnv = (typeof NODE_ENVS)[number];

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

const OptionalNonEmptyStringSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).optional(),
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
  APP_BASE_URL: OptionalNonEmptyStringSchema,
  INVITE_TOKEN_ENCRYPTION_KEY: OptionalNonEmptyStringSchema,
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

export function loadServerConfig(
  rawEnv: Readonly<Record<string, string | undefined>> = process.env,
): ServerConfig {
  const parsed = RawServerEnvSchema.parse(rawEnv);
  const appBaseUrl = parseAppBaseUrl(parsed.APP_BASE_URL, parsed.NODE_ENV);
  const { key, usedDevFallback } = resolveEncryptionKey(
    parsed.INVITE_TOKEN_ENCRYPTION_KEY,
    parsed.NODE_ENV,
  );
  const usingEmulators =
    parsed.FIREBASE_AUTH_EMULATOR_HOST !== undefined ||
    parsed.FIRESTORE_EMULATOR_HOST !== undefined;
  const firebaseProjectId =
    parsed.FIREBASE_PROJECT_ID ?? (usingEmulators ? DEFAULT_FIREBASE_PROJECT_ID : undefined);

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
  };
}
