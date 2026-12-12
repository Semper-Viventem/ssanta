import { FIRESTORE_BATCH_LIMIT, FIRESTORE_COLLECTIONS } from '@ssanta/shared';
import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  FirestoreUserProfileRepository,
  type FirestoreClient,
  type FirestoreDocumentRef,
} from '../src/adapters/firestore-user-profile-repository.js';
import type { StoredUserProfile } from '../src/ports/user-profile-repository.js';

interface FakeDocRef extends FirestoreDocumentRef {
  readonly path: string;
}

function createFakeFirestore() {
  const docs = new Map<string, Record<string, unknown>>();
  const committedBatchSizes: number[] = [];
  let collectionGroupQueries = 0;
  let nextCreateError: unknown = null;

  const applyUpdate = (path: string, data: Record<string, unknown>): void => {
    const existing = docs.get(path);
    if (!existing) throw new Error(`Missing doc: ${path}`);
    docs.set(path, { ...existing, ...data });
  };

  const docRef = (path: string): FakeDocRef => ({
    path,
    get: async () => {
      const data = docs.get(path);
      return { exists: data !== undefined, data: () => (data ? { ...data } : undefined) };
    },
    create: async (data) => {
      if (nextCreateError !== null) {
        const err = nextCreateError;
        nextCreateError = null;
        throw err;
      }
      if (docs.has(path)) throw Object.assign(new Error('Already exists'), { code: 6 });
      docs.set(path, { ...data });
    },
    update: async (data) => applyUpdate(path, data),
  });

  const client: FirestoreClient<FakeDocRef> = {
    collection: (name) => ({ doc: (id) => docRef(`${name}/${id}`) }),
    collectionGroup: (collectionId) => {
      collectionGroupQueries += 1;
      return {
        where: (field, _op, value) => ({
          get: async () => ({
            docs: [...docs.entries()]
              .filter(([p, d]) => p.split('/').at(-2) === collectionId && d[field] === value)
              .map(([p]) => ({ ref: docRef(p) })),
          }),
        }),
      };
    },
    batch: () => {
      const ops: Array<{ path: string; data: Record<string, unknown> }> = [];
      return {
        update: (ref, data) => ops.push({ path: ref.path, data }),
        commit: async () => {
          committedBatchSizes.push(ops.length);
          ops.forEach((op) => applyUpdate(op.path, op.data));
        },
      };
    },
  };

  return {
    client,
    docs,
    committedBatchSizes,
    getCollectionGroupQueries: () => collectionGroupQueries,
    setNextCreateError: (error: unknown) => {
      nextCreateError = error;
    },
    seedMember: (groupId: string, uid: string, displayNameSnapshot: string) => {
      const path = `groups/${groupId}/${FIRESTORE_COLLECTIONS.members}/${uid}`;
      docs.set(path, { uid, groupId, displayNameSnapshot, avatarUrlSnapshot: null });
      return path;
    },
  };
}

const makeProfile = (overrides: Partial<StoredUserProfile> = {}): StoredUserProfile => ({
  uid: 'uid-1',
  email: 'alice@example.com',
  displayName: 'Alice',
  avatarUrl: 'https://cdn.example.com/a.png',
  avatarStoragePath: null,
  locale: 'en',
  notificationPrefs: { wishlistUpdates: true, anonymousQa: true },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('FirestoreUserProfileRepository createIfAbsent & findByUid', () => {
  it('creates a profile and converts both Firestore Timestamps and ISO strings on read', async () => {
    const fake = createFakeFirestore();
    const repo = new FirestoreUserProfileRepository(fake.client);
    await expect(repo.createIfAbsent(makeProfile())).resolves.toEqual(makeProfile());
    await expect(repo.findByUid('uid-1')).resolves.toEqual(makeProfile());
    await expect(repo.findByUid('missing-uid')).resolves.toBeNull();

    fake.docs.set(`${FIRESTORE_COLLECTIONS.users}/uid-iso`, { ...makeProfile({ uid: 'uid-iso' }) });
    await expect(repo.findByUid('uid-iso')).resolves.toEqual(makeProfile({ uid: 'uid-iso' }));

    const legacyDoc = { ...makeProfile({ uid: 'uid-legacy' }) } as Record<string, unknown>;
    delete legacyDoc['avatarStoragePath'];
    fake.docs.set(`${FIRESTORE_COLLECTIONS.users}/uid-legacy`, legacyDoc);
    await expect(repo.findByUid('uid-legacy')).resolves.toEqual(
      makeProfile({ uid: 'uid-legacy', avatarStoragePath: null }),
    );
  });

  it.each([
    { label: 'numeric gRPC code 6', code: 6 },
    { label: 'string already-exists', code: 'already-exists' },
  ])('returns existing profile on create conflict ($label)', async ({ code }) => {
    const fake = createFakeFirestore();
    const repo = new FirestoreUserProfileRepository(fake.client);
    const existing = makeProfile({ displayName: 'First Writer' });
    await repo.createIfAbsent(existing);
    fake.setNextCreateError(Object.assign(new Error('conflict'), { code }));

    await expect(repo.createIfAbsent(makeProfile({ displayName: 'Second' }))).resolves.toEqual(
      existing,
    );
  });

  it('throws a sanitized non-ZodError when a stored Firestore document is malformed', async () => {
    const fake = createFakeFirestore();
    fake.docs.set(`${FIRESTORE_COLLECTIONS.users}/uid-corrupt`, {
      uid: 'uid-corrupt',
      email: 'not-an-email-secret-pii',
      displayName: 'Corrupt User',
    });
    const repo = new FirestoreUserProfileRepository(fake.client);

    const caught = await repo.findByUid('uid-corrupt').catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(ZodError);
    expect((caught as Error).message).toBe('Invalid stored user profile document');
    expect((caught as Error).message).not.toContain('not-an-email-secret-pii');
  });

  it('rethrows unexpected create errors', async () => {
    const fake = createFakeFirestore();
    fake.setNextCreateError(Object.assign(new Error('permission denied'), { code: 7 }));
    const repo = new FirestoreUserProfileRepository(fake.client);
    await expect(repo.createIfAbsent(makeProfile())).rejects.toThrow('permission denied');
  });
});

describe('FirestoreUserProfileRepository updateWithMemberSnapshotFanout', () => {
  it('returns null when updating a nonexistent user profile', async () => {
    const repo = new FirestoreUserProfileRepository(createFakeFirestore().client);
    await expect(
      repo.updateWithMemberSnapshotFanout('ghost', {
        locale: 'ru',
        updatedAt: '2026-01-02T00:00:00.000Z',
        syncMemberSnapshots: false,
      }),
    ).resolves.toBeNull();
  });

  it('skips collectionGroup query when syncMemberSnapshots is false', async () => {
    const fake = createFakeFirestore();
    const repo = new FirestoreUserProfileRepository(fake.client);
    await repo.createIfAbsent(makeProfile());
    fake.seedMember('g-1', 'uid-1', 'Alice');

    const updated = await repo.updateWithMemberSnapshotFanout('uid-1', {
      locale: 'ru',
      updatedAt: '2026-01-02T00:00:00.000Z',
      syncMemberSnapshots: false,
    });
    expect(updated?.locale).toBe('ru');
    expect(fake.getCollectionGroupQueries()).toBe(0);
    expect(fake.committedBatchSizes).toEqual([]);
  });

  it('commits 1 batch of 1 op for 0 members and 1 batch of 4 ops for 3 members', async () => {
    const fake = createFakeFirestore();
    const repo = new FirestoreUserProfileRepository(fake.client);
    await repo.createIfAbsent(makeProfile());

    await repo.updateWithMemberSnapshotFanout('uid-1', {
      displayName: 'Alice 0',
      updatedAt: '2026-01-02T00:00:00.000Z',
      syncMemberSnapshots: true,
    });
    expect(fake.committedBatchSizes).toEqual([1]);

    const paths = ['g-1', 'g-2', 'g-3'].map((gid) => fake.seedMember(gid, 'uid-1', 'Alice 0'));
    const otherPath = fake.seedMember('g-1', 'uid-other', 'Bob');
    await repo.updateWithMemberSnapshotFanout('uid-1', {
      displayName: 'Alice 3',
      updatedAt: '2026-01-03T00:00:00.000Z',
      syncMemberSnapshots: true,
    });
    expect(fake.committedBatchSizes).toEqual([1, 4]);
    for (const path of paths) {
      expect(fake.docs.get(path)).toMatchObject({
        displayNameSnapshot: 'Alice 3',
        avatarUrlSnapshot: 'https://cdn.example.com/a.png',
      });
    }
    expect(fake.docs.get(otherPath)?.['displayNameSnapshot']).toBe('Bob');
  });

  it('chunks 1,050 member snapshots into 3 batches of [500, 500, 51]', async () => {
    const fake = createFakeFirestore();
    const repo = new FirestoreUserProfileRepository(fake.client);
    await repo.createIfAbsent(makeProfile());
    const paths = Array.from({ length: 1_050 }, (_, i) =>
      fake.seedMember(`group-${i}`, 'uid-1', 'Alice'),
    );

    await repo.updateWithMemberSnapshotFanout('uid-1', {
      displayName: 'Alice Fanout',
      avatarUrl: null,
      updatedAt: '2026-01-04T00:00:00.000Z',
      syncMemberSnapshots: true,
    });

    expect(fake.committedBatchSizes).toEqual([500, 500, 51]);
    expect(Math.max(...fake.committedBatchSizes)).toBeLessThanOrEqual(FIRESTORE_BATCH_LIMIT);
    expect(
      paths.every(
        (p) =>
          fake.docs.get(p)?.['displayNameSnapshot'] === 'Alice Fanout' &&
          fake.docs.get(p)?.['avatarUrlSnapshot'] === null,
      ),
    ).toBe(true);
  });
});

describe('FirestoreUserProfileRepository avatarStoragePath isolation', () => {
  it('persists avatarStoragePath on users/{uid} only and never writes it to members/{uid}', async () => {
    const fake = createFakeFirestore();
    const repo = new FirestoreUserProfileRepository(fake.client);
    await repo.createIfAbsent(makeProfile());
    const memberPath = fake.seedMember('g-1', 'uid-1', 'Alice');

    const updated = await repo.updateWithMemberSnapshotFanout('uid-1', {
      avatarUrl: '/api/v1/avatars/11111111-2222-4333-8444-555555555555',
      avatarStoragePath: 'avatars/11111111-2222-4333-8444-555555555555.webp',
      updatedAt: '2026-01-05T00:00:00.000Z',
      syncMemberSnapshots: true,
    });

    expect(updated?.avatarStoragePath).toBe('avatars/11111111-2222-4333-8444-555555555555.webp');
    expect(fake.docs.get(`${FIRESTORE_COLLECTIONS.users}/uid-1`)?.['avatarStoragePath']).toBe(
      'avatars/11111111-2222-4333-8444-555555555555.webp',
    );
    const memberDoc = fake.docs.get(memberPath);
    expect(memberDoc?.['avatarUrlSnapshot']).toBe(
      '/api/v1/avatars/11111111-2222-4333-8444-555555555555',
    );
    expect(memberDoc).not.toHaveProperty('avatarStoragePath');
  });

  it('preserves group-scoped adminLabel on members/{uid} during global profile fan-out', async () => {
    const fake = createFakeFirestore();
    const repo = new FirestoreUserProfileRepository(fake.client);
    await repo.createIfAbsent(makeProfile({ displayName: 'Fukidid' }));
    const pathA = fake.seedMember('g-1', 'uid-1', 'Fukidid');
    const pathB = fake.seedMember('g-2', 'uid-1', 'Fukidid');
    fake.docs.set(pathA, { ...fake.docs.get(pathA), adminLabel: 'Alexey Petrov' });
    fake.docs.set(pathB, { ...fake.docs.get(pathB), adminLabel: null });

    await repo.updateWithMemberSnapshotFanout('uid-1', {
      displayName: 'NewAlias',
      avatarUrl: null,
      updatedAt: '2026-01-06T00:00:00.000Z',
      syncMemberSnapshots: true,
    });

    expect(fake.docs.get(pathA)).toMatchObject({
      displayNameSnapshot: 'NewAlias',
      avatarUrlSnapshot: null,
      adminLabel: 'Alexey Petrov',
    });
    expect(fake.docs.get(pathB)).toMatchObject({
      displayNameSnapshot: 'NewAlias',
      avatarUrlSnapshot: null,
      adminLabel: null,
    });
  });
});
