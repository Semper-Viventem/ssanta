import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertFails,
  initializeTestEnvironment,
  type RulesTestContext,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { FIRESTORE_COLLECTIONS, type FirestoreCollectionName } from '@ssanta/shared';
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  setLogLevel,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const EMULATOR_PROJECT_ID = 'ssanta-local-dev';
const DEFAULT_EMULATOR_HOST = '127.0.0.1';
const DEFAULT_EMULATOR_PORT = 8080;
const DECIMAL_RADIX = 10;

const ADMIN_UID = 'user-1';
const MEMBER_UID = 'user-2';
const OUTSIDER_UID = 'outsider-1';
const GROUP_ID = 'group-1';
const DRAW_ID = 'draw-1';
const THREAD_ID = 'thread-1';
const NEW_DOCUMENT_ID = 'probe-create-doc';

interface CollectionFixture {
  readonly collectionName: FirestoreCollectionName;
  readonly collectionPath: string;
  readonly existingDocId: string;
  readonly seedData: Record<string, unknown>;
}

interface ActorProfile {
  readonly label: string;
  readonly createContext: (env: RulesTestEnvironment) => RulesTestContext;
}

const COLLECTION_FIXTURES: readonly CollectionFixture[] = [
  {
    collectionName: FIRESTORE_COLLECTIONS.users,
    collectionPath: FIRESTORE_COLLECTIONS.users,
    existingDocId: ADMIN_UID,
    seedData: { uid: ADMIN_UID, displayName: 'Alice', locale: 'en' },
  },
  {
    collectionName: FIRESTORE_COLLECTIONS.groups,
    collectionPath: FIRESTORE_COLLECTIONS.groups,
    existingDocId: GROUP_ID,
    seedData: { id: GROUP_ID, adminUid: ADMIN_UID, status: 'DRAWN', activeDrawId: DRAW_ID },
  },
  {
    collectionName: FIRESTORE_COLLECTIONS.inviteTokens,
    collectionPath: FIRESTORE_COLLECTIONS.inviteTokens,
    existingDocId: 'hash-1',
    seedData: { groupId: GROUP_ID, active: true },
  },
  {
    collectionName: FIRESTORE_COLLECTIONS.inviteCodes,
    collectionPath: FIRESTORE_COLLECTIONS.inviteCodes,
    existingDocId: 'code-hash-1',
    seedData: { groupId: GROUP_ID },
  },
  {
    collectionName: FIRESTORE_COLLECTIONS.members,
    collectionPath: `${FIRESTORE_COLLECTIONS.groups}/${GROUP_ID}/${FIRESTORE_COLLECTIONS.members}`,
    existingDocId: ADMIN_UID,
    seedData: { uid: ADMIN_UID, groupId: GROUP_ID, role: 'ADMIN', isParticipating: true },
  },
  {
    collectionName: FIRESTORE_COLLECTIONS.exclusions,
    collectionPath: `${FIRESTORE_COLLECTIONS.groups}/${GROUP_ID}/${FIRESTORE_COLLECTIONS.exclusions}`,
    existingDocId: 'excl-1',
    seedData: {
      id: 'excl-1',
      sourceUid: ADMIN_UID,
      targetUid: MEMBER_UID,
      direction: 'BIDIRECTIONAL',
    },
  },
  {
    collectionName: FIRESTORE_COLLECTIONS.wishlists,
    collectionPath: `${FIRESTORE_COLLECTIONS.groups}/${GROUP_ID}/${FIRESTORE_COLLECTIONS.wishlists}`,
    existingDocId: ADMIN_UID,
    seedData: { uid: ADMIN_UID, groupId: GROUP_ID, visibility: 'SANTA_ONLY', items: [] },
  },
  {
    collectionName: FIRESTORE_COLLECTIONS.draws,
    collectionPath: `${FIRESTORE_COLLECTIONS.groups}/${GROUP_ID}/${FIRESTORE_COLLECTIONS.draws}`,
    existingDocId: DRAW_ID,
    seedData: { id: DRAW_ID, groupId: GROUP_ID, roundNumber: 1, status: 'ACTIVE' },
  },
  {
    collectionName: FIRESTORE_COLLECTIONS.assignments,
    collectionPath: `${FIRESTORE_COLLECTIONS.groups}/${GROUP_ID}/${FIRESTORE_COLLECTIONS.draws}/${DRAW_ID}/${FIRESTORE_COLLECTIONS.assignments}`,
    existingDocId: ADMIN_UID,
    seedData: {
      giverUid: ADMIN_UID,
      receiverUid: MEMBER_UID,
      drawId: DRAW_ID,
      qaThreadId: THREAD_ID,
    },
  },
  {
    collectionName: FIRESTORE_COLLECTIONS.qaThreads,
    collectionPath: `${FIRESTORE_COLLECTIONS.groups}/${GROUP_ID}/${FIRESTORE_COLLECTIONS.qaThreads}`,
    existingDocId: THREAD_ID,
    seedData: {
      id: THREAD_ID,
      groupId: GROUP_ID,
      drawId: DRAW_ID,
      santaUid: ADMIN_UID,
      gifteeUid: MEMBER_UID,
      status: 'ACTIVE',
    },
  },
  {
    collectionName: FIRESTORE_COLLECTIONS.messages,
    collectionPath: `${FIRESTORE_COLLECTIONS.groups}/${GROUP_ID}/${FIRESTORE_COLLECTIONS.qaThreads}/${THREAD_ID}/${FIRESTORE_COLLECTIONS.messages}`,
    existingDocId: 'msg-1',
    seedData: { id: 'msg-1', senderRole: 'SANTA', body: 'Do you like coffee?' },
  },
  {
    collectionName: FIRESTORE_COLLECTIONS.wishlistDigests,
    collectionPath: `${FIRESTORE_COLLECTIONS.groups}/${GROUP_ID}/${FIRESTORE_COLLECTIONS.wishlistDigests}`,
    existingDocId: `${DRAW_ID}_${MEMBER_UID}`,
    seedData: {
      id: `${DRAW_ID}_${MEMBER_UID}`,
      groupId: GROUP_ID,
      drawId: DRAW_ID,
      gifteeUid: MEMBER_UID,
      santaUid: ADMIN_UID,
      status: 'PENDING',
    },
  },
  {
    collectionName: FIRESTORE_COLLECTIONS.auditEvents,
    collectionPath: `${FIRESTORE_COLLECTIONS.groups}/${GROUP_ID}/${FIRESTORE_COLLECTIONS.auditEvents}`,
    existingDocId: 'evt-1',
    seedData: { id: 'evt-1', groupId: GROUP_ID, type: 'DRAW_EXECUTED', actorUid: ADMIN_UID },
  },
];

const ACTOR_PROFILES: readonly ActorProfile[] = [
  {
    label: 'unauthenticated visitor',
    createContext: (env) => env.unauthenticatedContext(),
  },
  {
    label: 'authenticated group admin',
    createContext: (env) =>
      env.authenticatedContext(ADMIN_UID, { email: 'alice@example.com', email_verified: true }),
  },
  {
    label: 'authenticated participating member',
    createContext: (env) =>
      env.authenticatedContext(MEMBER_UID, { email: 'bob@example.com', email_verified: true }),
  },
  {
    label: 'authenticated non-member',
    createContext: (env) =>
      env.authenticatedContext(OUTSIDER_UID, {
        email: 'outsider@example.com',
        email_verified: true,
      }),
  },
];

function resolveEmulatorConfig(): { host: string; port: number } {
  const rawHost = process.env['FIRESTORE_EMULATOR_HOST'];
  if (!rawHost) {
    return { host: DEFAULT_EMULATOR_HOST, port: DEFAULT_EMULATOR_PORT };
  }
  const separatorIndex = rawHost.lastIndexOf(':');
  if (separatorIndex <= 0) {
    return { host: DEFAULT_EMULATOR_HOST, port: DEFAULT_EMULATOR_PORT };
  }
  const host = rawHost.slice(0, separatorIndex);
  const port = Number.parseInt(rawHost.slice(separatorIndex + 1), DECIMAL_RADIX);
  if (!Number.isInteger(port) || port <= 0) {
    return { host: DEFAULT_EMULATOR_HOST, port: DEFAULT_EMULATOR_PORT };
  }
  return { host, port };
}

function getModularFirestore(context: RulesTestContext): Firestore {
  return context.firestore() as unknown as Firestore;
}

async function seedCanonicalDocuments(env: RulesTestEnvironment): Promise<void> {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = getModularFirestore(context);
    for (const fixture of COLLECTION_FIXTURES) {
      await setDoc(doc(db, fixture.collectionPath, fixture.existingDocId), fixture.seedData);
    }
    const memberDocPath = `${FIRESTORE_COLLECTIONS.groups}/${GROUP_ID}/${FIRESTORE_COLLECTIONS.members}`;
    await setDoc(doc(db, memberDocPath, MEMBER_UID), {
      uid: MEMBER_UID,
      groupId: GROUP_ID,
      role: 'MEMBER',
      isParticipating: true,
    });
  });
}

async function assertCrudDeniedForCollection(
  db: Firestore,
  fixture: CollectionFixture,
): Promise<void> {
  const existingDocRef = doc(db, fixture.collectionPath, fixture.existingDocId);
  const newDocRef = doc(db, fixture.collectionPath, NEW_DOCUMENT_ID);

  await assertFails(getDoc(existingDocRef));
  await assertFails(getDocs(collection(db, fixture.collectionPath)));
  await assertFails(setDoc(newDocRef, fixture.seedData));
  await assertFails(updateDoc(existingDocRef, { probed: true }));
  await assertFails(deleteDoc(existingDocRef));
}

describe('Firestore default-deny security rules', () => {
  let testEnv: RulesTestEnvironment | undefined;

  beforeAll(async () => {
    setLogLevel('error');
    const currentDir = dirname(fileURLToPath(import.meta.url));
    const rules = readFileSync(resolve(currentDir, '..', 'firestore.rules'), 'utf8');
    const { host, port } = resolveEmulatorConfig();

    testEnv = await initializeTestEnvironment({
      projectId: EMULATOR_PROJECT_ID,
      firestore: { host, port, rules },
    });
    await testEnv.clearFirestore();
    await seedCanonicalDocuments(testEnv);
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  it('covers all 13 canonical Firestore collections from @ssanta/shared', () => {
    const testedCollections = new Set(COLLECTION_FIXTURES.map((fixture) => fixture.collectionName));
    expect(testedCollections).toEqual(new Set(Object.values(FIRESTORE_COLLECTIONS)));
  });

  for (const actor of ACTOR_PROFILES) {
    describe(`as ${actor.label}`, () => {
      for (const fixture of COLLECTION_FIXTURES) {
        it(`denies get, list, create, update, and delete on ${fixture.collectionName}`, async () => {
          if (!testEnv) {
            throw new Error('Firestore rules test environment failed to initialize');
          }
          const db = getModularFirestore(actor.createContext(testEnv));
          await assertCrudDeniedForCollection(db, fixture);
        });
      }

      it('denies collectionGroup queries on members and wishlistDigests', async () => {
        if (!testEnv) {
          throw new Error('Firestore rules test environment failed to initialize');
        }
        const db = getModularFirestore(actor.createContext(testEnv));
        const membersQuery = query(
          collectionGroup(db, FIRESTORE_COLLECTIONS.members),
          where('uid', '==', ADMIN_UID),
        );
        const digestsQuery = query(
          collectionGroup(db, FIRESTORE_COLLECTIONS.wishlistDigests),
          where('status', '==', 'PENDING'),
        );

        await assertFails(getDocs(membersQuery));
        await assertFails(getDocs(digestsQuery));
      });
    });
  }
});
