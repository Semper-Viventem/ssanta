import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FIREBASE_PROJECT_ID,
  DEFAULT_SERVER_HOST,
  DEFAULT_SERVER_PORT,
  loadServerConfig,
} from '../src/config/env.js';

describe('loadServerConfig', () => {
  it('applies documented defaults and leaves firebaseProjectId undefined without emulators', () => {
    const config = loadServerConfig({});
    expect(config).toEqual({
      port: DEFAULT_SERVER_PORT,
      host: DEFAULT_SERVER_HOST,
      nodeEnv: 'development',
      logLevel: 'info',
    });
    expect(config.firebaseProjectId).toBeUndefined();
    expect(
      loadServerConfig({ FIREBASE_PROJECT_ID: '   ', FIREBASE_AUTH_EMULATOR_HOST: '' })
        .firebaseProjectId,
    ).toBeUndefined();
  });

  it('defaults firebaseProjectId to ssanta-local-dev when an emulator host is configured', () => {
    expect(
      loadServerConfig({
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      }),
    ).toMatchObject({
      firebaseProjectId: DEFAULT_FIREBASE_PROJECT_ID,
      firebaseAuthEmulatorHost: '127.0.0.1:9099',
    });

    expect(
      loadServerConfig({
        FIREBASE_PROJECT_ID: '   ',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      }),
    ).toMatchObject({
      firebaseProjectId: DEFAULT_FIREBASE_PROJECT_ID,
      firestoreEmulatorHost: '127.0.0.1:8080',
    });
  });

  it('preserves explicit FIREBASE_PROJECT_ID in both non-emulator and emulator modes', () => {
    expect(
      loadServerConfig({
        PORT: '8080',
        HOST: '127.0.0.1',
        NODE_ENV: 'production',
        LOG_LEVEL: 'warn',
        FIREBASE_PROJECT_ID: 'ssanta-7d0b4',
      }),
    ).toEqual({
      port: 8080,
      host: '127.0.0.1',
      nodeEnv: 'production',
      logLevel: 'warn',
      firebaseProjectId: 'ssanta-7d0b4',
    });

    expect(
      loadServerConfig({
        PORT: '8080',
        HOST: '127.0.0.1',
        NODE_ENV: 'production',
        LOG_LEVEL: 'warn',
        FIREBASE_PROJECT_ID: 'ssanta-7d0b4',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      }),
    ).toEqual({
      port: 8080,
      host: '127.0.0.1',
      nodeEnv: 'production',
      logLevel: 'warn',
      firebaseProjectId: 'ssanta-7d0b4',
      firebaseAuthEmulatorHost: '127.0.0.1:9099',
      firestoreEmulatorHost: '127.0.0.1:8080',
    });
  });

  it.each(['0', '-1', '65536', '3001.5', 'not-a-port', ''])(
    'rejects invalid PORT value "%s"',
    (invalidPort) => {
      expect(() => loadServerConfig({ PORT: invalidPort })).toThrow();
    },
  );

  it('rejects blank HOST values', () => {
    expect(() => loadServerConfig({ HOST: '   ' })).toThrow();
  });

  it('rejects unsupported NODE_ENV values', () => {
    expect(() => loadServerConfig({ NODE_ENV: 'staging' })).toThrow();
  });

  it('rejects unsupported LOG_LEVEL values', () => {
    expect(() => loadServerConfig({ LOG_LEVEL: 'verbose' })).toThrow();
  });
});
