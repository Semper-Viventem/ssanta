import { z } from 'zod';

export const DEFAULT_SERVER_PORT = 3001;
export const MIN_SERVER_PORT = 1;
export const MAX_SERVER_PORT = 65535;
export const DEFAULT_SERVER_HOST = '0.0.0.0';
export const DEFAULT_FIREBASE_PROJECT_ID = 'ssanta-local-dev';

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
});

export interface ServerConfig {
  readonly port: number;
  readonly host: string;
  readonly nodeEnv: NodeEnv;
  readonly logLevel: LogLevel;
  readonly firebaseProjectId?: string;
  readonly firebaseAuthEmulatorHost?: string;
  readonly firestoreEmulatorHost?: string;
}

export function loadServerConfig(
  rawEnv: Readonly<Record<string, string | undefined>> = process.env,
): ServerConfig {
  const parsed = RawServerEnvSchema.parse(rawEnv);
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
    ...(firebaseProjectId !== undefined ? { firebaseProjectId } : {}),
    ...(parsed.FIREBASE_AUTH_EMULATOR_HOST !== undefined
      ? { firebaseAuthEmulatorHost: parsed.FIREBASE_AUTH_EMULATOR_HOST }
      : {}),
    ...(parsed.FIRESTORE_EMULATOR_HOST !== undefined
      ? { firestoreEmulatorHost: parsed.FIRESTORE_EMULATOR_HOST }
      : {}),
  };
}
