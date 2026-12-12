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
  parseEmailFromAddress,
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

describe('email and internal job env validation', () => {
  const validProdBase = {
    NODE_ENV: 'production',
    APP_BASE_URL: PROD_URL,
    INVITE_TOKEN_ENCRYPTION_KEY: VALID_HEX_KEY,
  };

  it('parses valid Resend, EMAIL_FROM_ADDRESS, and internal job settings', () => {
    expect(parseEmailFromAddress('noreply@santa.kulikov.software')).toBe(
      'noreply@santa.kulikov.software',
    );
    expect(parseEmailFromAddress('Secret Santa <noreply@santa.kulikov.software>')).toBe(
      'Secret Santa <noreply@santa.kulikov.software>',
    );
    const config = loadServerConfig({
      ...validProdBase,
      RESEND_API_KEY: 're_live_token_123456',
      EMAIL_FROM_ADDRESS: 'Secret Santa <noreply@santa.kulikov.software>',
      INTERNAL_JOB_SECRET: 'a'.repeat(32),
      INTERNAL_JOB_OIDC_AUDIENCE: 'https://ssanta-backend-xyz.run.app/',
      INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL: 'Scheduler@ssanta.iam.gserviceaccount.com',
    });
    expect(config).toMatchObject({
      resendApiKey: 're_live_token_123456',
      emailFromAddress: 'Secret Santa <noreply@santa.kulikov.software>',
      internalJobSecret: 'a'.repeat(32),
      internalJobOidcAudience: 'https://ssanta-backend-xyz.run.app',
      internalJobOidcServiceAccountEmail: 'scheduler@ssanta.iam.gserviceaccount.com',
    });
  });

  it('rejects misconfigured Resend, EMAIL_FROM_ADDRESS, and internal job settings', () => {
    expect(() => loadServerConfig({ RESEND_API_KEY: 're_test_123' })).toThrow(
      /EMAIL_FROM_ADDRESS is required/,
    );
    expect(() =>
      loadServerConfig({
        RESEND_API_KEY: 're_test_123\r\n',
        EMAIL_FROM_ADDRESS: 'noreply@example.com',
      }),
    ).toThrow(/RESEND_API_KEY/);
    expect(() =>
      loadServerConfig({
        RESEND_API_KEY: 're_test 123',
        EMAIL_FROM_ADDRESS: 'noreply@example.com',
      }),
    ).toThrow(/RESEND_API_KEY/);

    for (const badFrom of [
      'noreply@example.com\r\nBcc: attacker@evil.test',
      'Secret Santa <noreply@example.com>\n',
      'a@example.com, b@example.com',
      'a@example.com; b@example.com',
      'Secret Santa <<noreply@example.com>>',
      'Secret Santa <noreply@example.com',
      'Secret Santa noreply@example.com>',
      '<noreply@example.com>',
      'Secret Santa <not-an-email>',
      'not-an-email',
    ]) {
      expect(() => parseEmailFromAddress(badFrom)).toThrow(/EMAIL_FROM_ADDRESS/);
    }

    expect(() =>
      loadServerConfig({ ...validProdBase, INTERNAL_JOB_SECRET: 'short-prod-secret' }),
    ).toThrow(/at least 32 characters/);
    expect(() => loadServerConfig({ INTERNAL_JOB_SECRET: 'dev-secret\nline2' })).toThrow(
      /INTERNAL_JOB_SECRET/,
    );
    expect(loadServerConfig({ INTERNAL_JOB_SECRET: 'dev-short-secret' }).internalJobSecret).toBe(
      'dev-short-secret',
    );
    expect(() =>
      loadServerConfig({
        INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL: 'svc@ssanta.iam.gserviceaccount.com',
      }),
    ).toThrow(/INTERNAL_JOB_OIDC_AUDIENCE is required/);
    expect(() =>
      loadServerConfig({ INTERNAL_JOB_OIDC_AUDIENCE: 'http://insecure.example.com' }),
    ).toThrow(/INTERNAL_JOB_OIDC_AUDIENCE/);
    expect(() =>
      loadServerConfig({
        INTERNAL_JOB_OIDC_AUDIENCE: 'https://ssanta.run.app',
        INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL: 'not-an-email',
      }),
    ).toThrow(/INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL/);
  });
});

describe('internal job OIDC principal pinning', () => {
  const validProdBase = {
    NODE_ENV: 'production',
    APP_BASE_URL: PROD_URL,
    INVITE_TOKEN_ENCRYPTION_KEY: VALID_HEX_KEY,
  };

  it('requires INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL with OIDC audience in production only', () => {
    expect(() =>
      loadServerConfig({
        ...validProdBase,
        INTERNAL_JOB_OIDC_AUDIENCE: 'https://ssanta-backend-xyz.run.app',
      }),
    ).toThrow(
      'INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL is required when INTERNAL_JOB_OIDC_AUDIENCE is configured in production',
    );

    const prodPinned = loadServerConfig({
      ...validProdBase,
      INTERNAL_JOB_OIDC_AUDIENCE: 'https://ssanta-backend-xyz.run.app',
      INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL: 'scheduler@ssanta.iam.gserviceaccount.com',
    });
    expect(prodPinned.internalJobOidcAudience).toBe('https://ssanta-backend-xyz.run.app');
    expect(prodPinned.internalJobOidcServiceAccountEmail).toBe(
      'scheduler@ssanta.iam.gserviceaccount.com',
    );

    for (const nodeEnv of ['development', 'test'] as const) {
      const nonProd = loadServerConfig({
        NODE_ENV: nodeEnv,
        INTERNAL_JOB_OIDC_AUDIENCE: 'https://ssanta-backend-xyz.run.app',
      });
      expect(nonProd.internalJobOidcAudience).toBe('https://ssanta-backend-xyz.run.app');
      expect(nonProd.internalJobOidcServiceAccountEmail).toBeUndefined();
    }
  });
});

describe('Firebase Storage env validation', () => {
  it('parses valid FIREBASE_STORAGE_BUCKET and FIREBASE_STORAGE_EMULATOR_HOST', () => {
    const config = loadServerConfig({
      FIREBASE_STORAGE_BUCKET: 'ssanta-7d0b4-avatars',
      FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199',
    });
    expect(config).toMatchObject({
      firebaseProjectId: DEFAULT_FIREBASE_PROJECT_ID,
      firebaseStorageBucket: 'ssanta-7d0b4-avatars',
      firebaseStorageEmulatorHost: '127.0.0.1:9199',
    });

    expect(
      loadServerConfig({
        FIREBASE_STORAGE_BUCKET: '   ',
        FIREBASE_STORAGE_EMULATOR_HOST: '',
      }),
    ).not.toHaveProperty('firebaseStorageBucket');
    expect(
      loadServerConfig({ FIREBASE_STORAGE_EMULATOR_HOST: '[::1]:9199' })
        .firebaseStorageEmulatorHost,
    ).toBe('[::1]:9199');
  });

  it('rejects malformed FIREBASE_STORAGE_BUCKET and FIREBASE_STORAGE_EMULATOR_HOST values', () => {
    for (const badBucket of [
      'ab',
      'UpperCase-Bucket',
      'bucket with space',
      ' leading-space',
      'bucket/with/slash',
      'bucket..double.dot',
      '-starts-with-dash',
      'ends-with-dash-',
      'bucket\nline2',
      '\x00',
    ]) {
      expect(() => loadServerConfig({ FIREBASE_STORAGE_BUCKET: badBucket })).toThrow(
        /FIREBASE_STORAGE_BUCKET/,
      );
    }

    for (const badHost of [
      'http://127.0.0.1:9199',
      '127.0.0.1',
      '127.0.0.1:0',
      '127.0.0.1:65536',
      '127.0.0.1:09199',
      '127.0.0.1:9199/path',
      '127.0.0.1:9199\n',
      ' 127.0.0.1:9199',
      '..:9199',
    ]) {
      expect(() => loadServerConfig({ FIREBASE_STORAGE_EMULATOR_HOST: badHost })).toThrow(
        /FIREBASE_STORAGE_EMULATOR_HOST/,
      );
    }
  });
});
