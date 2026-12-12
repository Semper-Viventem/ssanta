import {
  FIRESTORE_BATCH_LIMIT,
  FIRESTORE_COLLECTIONS,
  LocaleSchema,
  NotificationPrefsSchema,
} from '@ssanta/shared';
import { Timestamp, type DocumentReference } from 'firebase-admin/firestore';
import { z } from 'zod';
import type {
  StoredUserProfile,
  UpdateUserProfilePatch,
  UserProfileRepository,
} from '../ports/user-profile-repository.js';

const GRPC_ALREADY_EXISTS_CODE = 6;
const FIRESTORE_ALREADY_EXISTS_CODE = 'already-exists';
const USER_DOC_WRITE_OPS = 1;
const MEMBER_UID_FIELD = 'uid';

export interface FirestoreDocumentRef {
  get(): Promise<{ readonly exists: boolean; data(): Record<string, unknown> | undefined }>;
  create(data: Record<string, unknown>): Promise<unknown>;
  update(data: Record<string, unknown>): Promise<unknown>;
}

export interface FirestoreClient<TDocRef extends FirestoreDocumentRef = DocumentReference> {
  collection(collectionPath: string): { doc(docId: string): TDocRef };
  collectionGroup(collectionId: string): {
    where(
      fieldPath: string,
      opStr: '==',
      value: unknown,
    ): { get(): Promise<{ readonly docs: ReadonlyArray<{ readonly ref: TDocRef }> }> };
  };
  batch(): {
    update(docRef: TDocRef, data: Record<string, unknown>): unknown;
    commit(): Promise<unknown>;
  };
}

function normalizeTimestampInput(value: unknown): unknown {
  const hasToDate =
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate?: unknown }).toDate === 'function';
  const candidate = hasToDate ? (value as { toDate: () => unknown }).toDate() : value;
  const date = typeof candidate === 'string' ? new Date(candidate) : candidate;
  return date instanceof Date && !Number.isNaN(date.getTime()) ? date.toISOString() : value;
}

const FirestoreTimestampIsoSchema = z.preprocess(normalizeTimestampInput, z.string().datetime());

const StoredUserProfileDocumentSchema = z.object({
  uid: z.string().min(1),
  email: z.string().email(),
  displayName: z.string().trim().min(1),
  avatarUrl: z.string().nullable(),
  avatarStoragePath: z.string().min(1).nullable().optional().default(null),
  locale: LocaleSchema,
  notificationPrefs: NotificationPrefsSchema,
  createdAt: FirestoreTimestampIsoSchema,
  updatedAt: FirestoreTimestampIsoSchema,
});

function toFirestoreTimestamp(isoString: string): Timestamp {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) throw new Error('Invalid ISO timestamp for Firestore write');
  return Timestamp.fromDate(date);
}

function isAlreadyExistsError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  const code = (error as { code?: unknown }).code;
  return code === GRPC_ALREADY_EXISTS_CODE || code === FIRESTORE_ALREADY_EXISTS_CODE;
}

function pickPatchFields(patch: UpdateUserProfilePatch): Partial<StoredUserProfile> {
  return {
    ...(patch.email !== undefined ? { email: patch.email } : {}),
    ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
    ...(patch.avatarUrl !== undefined ? { avatarUrl: patch.avatarUrl } : {}),
    ...(patch.avatarStoragePath !== undefined
      ? { avatarStoragePath: patch.avatarStoragePath }
      : {}),
    ...(patch.locale !== undefined ? { locale: patch.locale } : {}),
    ...(patch.notificationPrefs !== undefined
      ? { notificationPrefs: patch.notificationPrefs }
      : {}),
  };
}

export class FirestoreUserProfileRepository<
  TDocRef extends FirestoreDocumentRef = DocumentReference,
> implements UserProfileRepository {
  public constructor(private readonly firestore: FirestoreClient<TDocRef>) {}

  private userDocRef(uid: string): TDocRef {
    return this.firestore.collection(FIRESTORE_COLLECTIONS.users).doc(uid);
  }

  public async findByUid(uid: string): Promise<StoredUserProfile | null> {
    const snapshot = await this.userDocRef(uid).get();
    const rawData = snapshot.exists ? snapshot.data() : undefined;
    if (rawData === undefined) return null;
    const parsed = StoredUserProfileDocumentSchema.safeParse(rawData);
    if (!parsed.success) throw new Error('Invalid stored user profile document');
    return parsed.data;
  }

  public async createIfAbsent(profile: StoredUserProfile): Promise<StoredUserProfile> {
    try {
      await this.userDocRef(profile.uid).create({
        ...profile,
        createdAt: toFirestoreTimestamp(profile.createdAt),
        updatedAt: toFirestoreTimestamp(profile.updatedAt),
      });
      return profile;
    } catch (error: unknown) {
      if (!isAlreadyExistsError(error)) throw error;
      const existing = await this.findByUid(profile.uid);
      if (existing === null) throw new Error('User profile conflict could not be resolved');
      return existing;
    }
  }

  public async updateWithMemberSnapshotFanout(
    uid: string,
    patch: UpdateUserProfilePatch,
  ): Promise<StoredUserProfile | null> {
    const existing = await this.findByUid(uid);
    if (existing === null) return null;

    const patchFields = pickPatchFields(patch);
    const nextProfile: StoredUserProfile = {
      ...existing,
      ...patchFields,
      updatedAt: patch.updatedAt,
    };
    const userRef = this.userDocRef(uid);

    if (!patch.syncMemberSnapshots) {
      await userRef.update({ ...patchFields, updatedAt: toFirestoreTimestamp(patch.updatedAt) });
      return nextProfile;
    }

    const memberRefs = await this.listMemberDocumentRefs(uid);
    await this.commitProfileFanoutBatches(userRef, nextProfile, memberRefs);
    return nextProfile;
  }

  private async listMemberDocumentRefs(uid: string): Promise<readonly TDocRef[]> {
    const memberSnap = await this.firestore
      .collectionGroup(FIRESTORE_COLLECTIONS.members)
      .where(MEMBER_UID_FIELD, '==', uid)
      .get();
    return memberSnap.docs.map((doc) => doc.ref);
  }

  private async commitProfileFanoutBatches(
    userRef: TDocRef,
    nextProfile: StoredUserProfile,
    memberRefs: readonly TDocRef[],
  ): Promise<void> {
    const updatedAtTs = toFirestoreTimestamp(nextProfile.updatedAt);
    const userPayload: Record<string, unknown> = {
      email: nextProfile.email,
      displayName: nextProfile.displayName,
      avatarUrl: nextProfile.avatarUrl,
      avatarStoragePath: nextProfile.avatarStoragePath,
      locale: nextProfile.locale,
      notificationPrefs: nextProfile.notificationPrefs,
      updatedAt: updatedAtTs,
    };
    const memberSnapshotPayload: Record<string, unknown> = {
      displayNameSnapshot: nextProfile.displayName,
      avatarUrlSnapshot: nextProfile.avatarUrl,
      updatedAt: updatedAtTs,
    };
    const firstCapacity = FIRESTORE_BATCH_LIMIT - USER_DOC_WRITE_OPS;

    const firstBatch = this.firestore.batch();
    firstBatch.update(userRef, userPayload);
    for (const ref of memberRefs.slice(0, firstCapacity)) {
      firstBatch.update(ref, memberSnapshotPayload);
    }
    await firstBatch.commit();

    for (let offset = firstCapacity; offset < memberRefs.length; offset += FIRESTORE_BATCH_LIMIT) {
      const batch = this.firestore.batch();
      for (const ref of memberRefs.slice(offset, offset + FIRESTORE_BATCH_LIMIT)) {
        batch.update(ref, memberSnapshotPayload);
      }
      await batch.commit();
    }
  }
}
