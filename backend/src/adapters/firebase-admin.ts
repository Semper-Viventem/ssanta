import {
  applicationDefault,
  getApps,
  initializeApp,
  type App,
  type AppOptions,
} from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { DEFAULT_FIREBASE_PROJECT_ID, type ServerConfig } from '../config/env.js';

const DEFAULT_FIREBASE_APP_NAME = '[DEFAULT]';

export type FirebaseAdminConfig = Pick<
  ServerConfig,
  'firebaseProjectId' | 'firebaseAuthEmulatorHost' | 'firestoreEmulatorHost'
>;

export interface FirebaseAdminClients {
  readonly auth: Auth;
  readonly firestore: Firestore;
}

function hasNonEmptyValue(value: string | undefined): boolean {
  return value !== undefined && value.trim().length > 0;
}

function resolveFirebaseApp(config: FirebaseAdminConfig, appName?: string): App {
  const targetName = appName ?? DEFAULT_FIREBASE_APP_NAME;
  const existing = getApps().find((candidate) => candidate.name === targetName);
  if (existing !== undefined) return existing;

  const usingEmulators =
    hasNonEmptyValue(config.firebaseAuthEmulatorHost) ||
    hasNonEmptyValue(config.firestoreEmulatorHost) ||
    hasNonEmptyValue(process.env['FIREBASE_AUTH_EMULATOR_HOST']) ||
    hasNonEmptyValue(process.env['FIRESTORE_EMULATOR_HOST']);

  const options: AppOptions = usingEmulators
    ? { projectId: config.firebaseProjectId ?? DEFAULT_FIREBASE_PROJECT_ID }
    : {
        ...(config.firebaseProjectId !== undefined ? { projectId: config.firebaseProjectId } : {}),
        credential: applicationDefault(),
      };
  return appName !== undefined ? initializeApp(options, appName) : initializeApp(options);
}

export function createFirebaseAdminClients(
  config: FirebaseAdminConfig,
  appName?: string,
): FirebaseAdminClients {
  if (config.firebaseAuthEmulatorHost !== undefined) {
    process.env['FIREBASE_AUTH_EMULATOR_HOST'] = config.firebaseAuthEmulatorHost;
  }
  if (config.firestoreEmulatorHost !== undefined) {
    process.env['FIRESTORE_EMULATOR_HOST'] = config.firestoreEmulatorHost;
  }
  const app = resolveFirebaseApp(config, appName);
  return { auth: getAuth(app), firestore: getFirestore(app) };
}
