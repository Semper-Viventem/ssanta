import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockCredential,
  mockApplicationDefault,
  mockGetApps,
  mockInitializeApp,
  mockGetAuth,
  mockGetFirestore,
  mockGetStorage,
} = vi.hoisted(() => {
  const credential = { getAccessToken: vi.fn() };
  return {
    mockCredential: credential,
    mockApplicationDefault: vi.fn(() => credential),
    mockGetApps: vi.fn<() => Array<{ readonly name: string }>>(() => []),
    mockInitializeApp: vi.fn((_options: unknown, name?: string) => ({
      name: name ?? '[DEFAULT]',
    })),
    mockGetAuth: vi.fn((app: { readonly name: string }) => ({ kind: 'auth', app })),
    mockGetFirestore: vi.fn((app: { readonly name: string }) => ({ kind: 'firestore', app })),
    mockGetStorage: vi.fn((app: { readonly name: string }) => ({ kind: 'storage', app })),
  };
});

vi.mock('firebase-admin/app', () => ({
  applicationDefault: mockApplicationDefault,
  getApps: mockGetApps,
  initializeApp: mockInitializeApp,
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: mockGetAuth,
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: mockGetFirestore,
}));

vi.mock('firebase-admin/storage', () => ({
  getStorage: mockGetStorage,
}));

import { createFirebaseAdminClients } from '../src/adapters/firebase-admin.js';
import { DEFAULT_FIREBASE_PROJECT_ID } from '../src/config/env.js';

describe('createFirebaseAdminClients', () => {
  const originalAuthEmulator = process.env['FIREBASE_AUTH_EMULATOR_HOST'];
  const originalFirestoreEmulator = process.env['FIRESTORE_EMULATOR_HOST'];
  const originalStorageEmulator = process.env['FIREBASE_STORAGE_EMULATOR_HOST'];

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetApps.mockReturnValue([]);
    delete process.env['FIREBASE_AUTH_EMULATOR_HOST'];
    delete process.env['FIRESTORE_EMULATOR_HOST'];
    delete process.env['FIREBASE_STORAGE_EMULATOR_HOST'];
  });

  afterEach(() => {
    if (originalAuthEmulator === undefined) {
      delete process.env['FIREBASE_AUTH_EMULATOR_HOST'];
    } else {
      process.env['FIREBASE_AUTH_EMULATOR_HOST'] = originalAuthEmulator;
    }
    if (originalFirestoreEmulator === undefined) {
      delete process.env['FIRESTORE_EMULATOR_HOST'];
    } else {
      process.env['FIRESTORE_EMULATOR_HOST'] = originalFirestoreEmulator;
    }
    if (originalStorageEmulator === undefined) {
      delete process.env['FIREBASE_STORAGE_EMULATOR_HOST'];
    } else {
      process.env['FIREBASE_STORAGE_EMULATOR_HOST'] = originalStorageEmulator;
    }
  });

  it('initializes emulator mode with default ssanta-local-dev projectId and omits credential', () => {
    const clients = createFirebaseAdminClients({
      firebaseAuthEmulatorHost: '127.0.0.1:9099',
      firestoreEmulatorHost: '127.0.0.1:8080',
      firebaseStorageEmulatorHost: '127.0.0.1:9199',
      firebaseStorageBucket: 'ssanta-local-avatars',
    });

    expect(process.env['FIREBASE_AUTH_EMULATOR_HOST']).toBe('127.0.0.1:9099');
    expect(process.env['FIRESTORE_EMULATOR_HOST']).toBe('127.0.0.1:8080');
    expect(process.env['FIREBASE_STORAGE_EMULATOR_HOST']).toBe('127.0.0.1:9199');
    expect(mockApplicationDefault).not.toHaveBeenCalled();
    expect(mockInitializeApp).toHaveBeenCalledWith({
      projectId: DEFAULT_FIREBASE_PROJECT_ID,
      storageBucket: 'ssanta-local-avatars',
    });
    expect(clients).toEqual({
      auth: { kind: 'auth', app: { name: '[DEFAULT]' } },
      firestore: { kind: 'firestore', app: { name: '[DEFAULT]' } },
      storage: { kind: 'storage', app: { name: '[DEFAULT]' } },
    });
  });

  it('initializes live mode without firebaseProjectId using ADC only without overriding projectId', () => {
    createFirebaseAdminClients({});

    expect(mockApplicationDefault).toHaveBeenCalledTimes(1);
    expect(mockInitializeApp).toHaveBeenCalledWith({ credential: mockCredential });
    const passedOptions = mockInitializeApp.mock.calls[0]?.[0] as Record<string, unknown>;
    expect('projectId' in passedOptions).toBe(false);
  });

  it('initializes live mode with explicit firebaseProjectId, storageBucket, and ADC credential', () => {
    createFirebaseAdminClients({
      firebaseProjectId: 'ssanta-7d0b4',
      firebaseStorageBucket: 'ssanta-7d0b4-avatars',
    });

    expect(mockApplicationDefault).toHaveBeenCalledTimes(1);
    expect(mockInitializeApp).toHaveBeenCalledWith({
      projectId: 'ssanta-7d0b4',
      storageBucket: 'ssanta-7d0b4-avatars',
      credential: mockCredential,
    });
  });

  it('reuses an existing named app idempotently without re-initializing', () => {
    const existingApp = { name: 'named-admin-app' };
    mockGetApps.mockReturnValue([existingApp]);

    const clients = createFirebaseAdminClients(
      { firebaseProjectId: 'ssanta-7d0b4' },
      'named-admin-app',
    );

    expect(mockInitializeApp).not.toHaveBeenCalled();
    expect(mockApplicationDefault).not.toHaveBeenCalled();
    expect(mockGetAuth).toHaveBeenCalledWith(existingApp);
    expect(mockGetFirestore).toHaveBeenCalledWith(existingApp);
    expect(mockGetStorage).toHaveBeenCalledWith(existingApp);
    expect(clients).toEqual({
      auth: { kind: 'auth', app: existingApp },
      firestore: { kind: 'firestore', app: existingApp },
      storage: { kind: 'storage', app: existingApp },
    });
  });
});
