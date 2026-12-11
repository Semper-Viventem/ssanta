import { describe, expect, it } from 'vitest';
import {
  DEFAULT_APP_BASE_URL,
  DEFAULT_FIREBASE_PROJECT_ID,
  DEFAULT_SERVER_HOST,
  DEFAULT_SERVER_PORT,
  INVITE_CIPHER_KEY_BYTES,
  decodeEncryptionKey,
  deriveDevFallbackEncryptionKey,
  loadServerConfig,
} from '../src/config/env.js';

const VALID_HEX_KEY = '0123456789abcdef'.repeat(4);
const VALID_KEY_BUFFER = Buffer.from(VALID_HEX_KEY, 'hex');
const VALID_BASE64_KEY = VALID_KEY_BUFFER.toString('base64');
const PROD_URL = 'https://ssanta.example';

describe('decodeEncryptionKey', () => {
  it('decodes canonical 64-char hex and strict RFC 4648 base64 into 32-byte Buffers', () => {
    expect(decodeEncryptionKey(VALID_HEX_KEY.toUpperCase()).equals(VALID_KEY_BUFFER)).toBe(true);
    expect(decodeEncryptionKey(VALID_BASE64_KEY).length).toBe(INVITE_CIPHER_KEY_BYTES);
    expect(decodeEncryptionKey(VALID_BASE64_KEY).equals(VALID_KEY_BUFFER)).toBe(true);
  });

  it.each([
    '',
    'short',
    '0123456789abcdef',
    'z'.repeat(64),
    VALID_BASE64_KEY.slice(0, -1),
    `${VALID_BASE64_KEY.slice(0, -2)}B=`,
    Buffer.alloc(31, 1).toString('base64'),
    Buffer.alloc(33, 1).toString('base64'),
    VALID_KEY_BUFFER.toString('base64url'),
    ` ${VALID_HEX_KEY} `,
  ])('rejects malformed key "%s"', (invalidKey) => {
    expect(() => decodeEncryptionKey(invalidKey)).toThrow(/INVITE_TOKEN_ENCRYPTION_KEY/);
  });
});

describe('loadServerConfig', () => {
  it('applies defaults with deterministic dev fallback key and handles emulator projectId', () => {
    expect(loadServerConfig({})).toEqual({
      port: DEFAULT_SERVER_PORT,
      host: DEFAULT_SERVER_HOST,
      nodeEnv: 'development',
      logLevel: 'info',
      appBaseUrl: DEFAULT_APP_BASE_URL,
      inviteTokenEncryptionKey: deriveDevFallbackEncryptionKey(),
      usedDevFallbackEncryptionKey: true,
    });
    expect(
      loadServerConfig({ FIREBASE_PROJECT_ID: '   ', FIREBASE_AUTH_EMULATOR_HOST: '' })
        .firebaseProjectId,
    ).toBeUndefined();
    expect(loadServerConfig({ FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' })).toMatchObject({
      firebaseProjectId: DEFAULT_FIREBASE_PROJECT_ID,
      firebaseAuthEmulatorHost: '127.0.0.1:9099',
    });
    expect(
      loadServerConfig({ FIREBASE_PROJECT_ID: '   ', FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' }),
    ).toMatchObject({
      firebaseProjectId: DEFAULT_FIREBASE_PROJECT_ID,
      firestoreEmulatorHost: '127.0.0.1:8080',
    });
  });

  it('preserves explicit production config with HTTPS APP_BASE_URL and 32-byte key', () => {
    const prodBase = {
      PORT: '8080',
      HOST: '127.0.0.1',
      NODE_ENV: 'production',
      LOG_LEVEL: 'warn',
      FIREBASE_PROJECT_ID: 'ssanta-7d0b4',
      APP_BASE_URL: `${PROD_URL}/`,
      INVITE_TOKEN_ENCRYPTION_KEY: VALID_HEX_KEY,
    };
    const expected = {
      port: 8080,
      host: '127.0.0.1',
      nodeEnv: 'production',
      logLevel: 'warn',
      appBaseUrl: PROD_URL,
      inviteTokenEncryptionKey: VALID_KEY_BUFFER,
      usedDevFallbackEncryptionKey: false,
      firebaseProjectId: 'ssanta-7d0b4',
    };
    expect(loadServerConfig(prodBase)).toEqual(expected);
    expect(
      loadServerConfig({
        ...prodBase,
        INVITE_TOKEN_ENCRYPTION_KEY: VALID_BASE64_KEY,
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      }),
    ).toEqual({
      ...expected,
      firebaseAuthEmulatorHost: '127.0.0.1:9099',
      firestoreEmulatorHost: '127.0.0.1:8080',
    });
  });
});

describe('loadServerConfig validation', () => {
  it('enforces fail-closed APP_BASE_URL, encryption key, and server env validation', () => {
    expect(() =>
      loadServerConfig({ NODE_ENV: 'production', INVITE_TOKEN_ENCRYPTION_KEY: VALID_HEX_KEY }),
    ).toThrow(/APP_BASE_URL/);
    expect(() =>
      loadServerConfig({
        NODE_ENV: 'production',
        APP_BASE_URL: 'http://ssanta.example',
        INVITE_TOKEN_ENCRYPTION_KEY: VALID_HEX_KEY,
      }),
    ).toThrow(/APP_BASE_URL/);
    expect(() => loadServerConfig({ NODE_ENV: 'production', APP_BASE_URL: PROD_URL })).toThrow(
      /INVITE_TOKEN_ENCRYPTION_KEY/,
    );
    expect(loadServerConfig({ APP_BASE_URL: 'http://127.0.0.1:5173///' }).appBaseUrl).toBe(
      'http://127.0.0.1:5173',
    );
    expect(loadServerConfig({ NODE_ENV: 'test', APP_BASE_URL: PROD_URL }).appBaseUrl).toBe(
      PROD_URL,
    );
    for (const badUrl of [
      'not-a-url',
      'ftp://ssanta.example',
      'https://ssanta.example/path',
      'https://ssanta.example/?a=1',
      'https://ssanta.example/#h',
      'https://user:pass@ssanta.example',
    ]) {
      expect(() => loadServerConfig({ APP_BASE_URL: badUrl })).toThrow(/APP_BASE_URL/);
    }
    for (const nodeEnv of ['development', 'test', 'production'] as const) {
      expect(() =>
        loadServerConfig({
          NODE_ENV: nodeEnv,
          APP_BASE_URL: PROD_URL,
          INVITE_TOKEN_ENCRYPTION_KEY: 'malformed-key',
        }),
      ).toThrow(/INVITE_TOKEN_ENCRYPTION_KEY/);
    }
    for (const invalidPort of ['0', '-1', '65536', '3001.5', 'not-a-port', '']) {
      expect(() => loadServerConfig({ PORT: invalidPort })).toThrow();
    }
    expect(() => loadServerConfig({ HOST: '   ' })).toThrow();
    expect(() => loadServerConfig({ NODE_ENV: 'staging' })).toThrow();
    expect(() => loadServerConfig({ LOG_LEVEL: 'verbose' })).toThrow();
  });
});
