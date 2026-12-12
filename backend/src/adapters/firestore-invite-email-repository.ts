import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import * as E from '../application/app-error.js';
import type {
  InviteEmailRepository,
  ReserveInviteEmailBatchInput,
  ReservedInviteEmailBatch,
} from '../ports/invite-email-repository.js';
import * as M from './firestore-group-mappers.js';

const C = S.FIRESTORE_COLLECTIONS;
const MIN_INVITE_EMAIL_COUNT = 0;

const snapData = <D>(snap: M.DocSnap<D>) => (snap.exists ? snap.data() : undefined);

function parseUserLocaleOrDefault(rawUser: Record<string, unknown> | undefined): S.Locale {
  if (rawUser === undefined) return S.DEFAULT_LOCALE;
  const parsed = S.LocaleSchema.safeParse(rawUser['locale']);
  return parsed.success ? parsed.data : S.DEFAULT_LOCALE;
}

export class FirestoreInviteEmailRepository<
  D extends M.DocRefLike<D, Q>,
  Q extends M.QueryLike<D, Q>,
> implements InviteEmailRepository {
  public constructor(private readonly firestore: M.GroupFirestoreClient<D, Q>) {}

  public reserveInviteEmailBatch(
    input: ReserveInviteEmailBatchInput,
  ): Promise<ReservedInviteEmailBatch> {
    const groupRef = this.firestore.collection(C.groups).doc(input.groupId);
    const memberRef = groupRef.collection(C.members).doc(input.actorUid);
    const userRef = this.firestore.collection(C.users).doc(input.actorUid);

    return this.firestore.runTransaction(async (tx) => {
      const [gSnap, mSnap, uSnap] = await Promise.all([
        tx.get(groupRef),
        tx.get(memberRef),
        tx.get(userRef),
      ]);
      const gRaw = snapData(gSnap);
      if (gRaw === undefined) throw E.notFoundError();
      const group = M.parseStoredGroup(gRaw);
      if (group.adminUid !== input.actorUid) throw E.forbiddenError();

      const mRaw = snapData(mSnap);
      if (mRaw === undefined) throw E.forbiddenError();
      const member = M.parseStoredMember(mRaw);

      if (group.status === 'ARCHIVED') throw E.groupArchivedError();
      const invitesAvailable =
        group.inviteEnabled &&
        group.inviteTokenHash !== null &&
        group.inviteTokenCiphertext !== null &&
        group.status !== 'DRAWN';
      if (!invitesAvailable || group.inviteTokenCiphertext === null) {
        throw E.inviteDisabledError();
      }

      const decrypted = input.decryptCredentials(
        group.inviteTokenCiphertext,
        group.inviteCodeCiphertext,
        group.id,
      );

      const nextCount = group.inviteEmailCount + input.recipientCount;
      if (nextCount > S.MAX_INVITE_EMAILS_PER_GROUP) {
        throw E.inviteEmailLimitReachedError(
          S.MAX_INVITE_EMAILS_PER_GROUP,
          group.inviteEmailCount,
          input.recipientCount,
        );
      }

      const organizerLocale = parseUserLocaleOrDefault(snapData(uSnap));
      tx.update(groupRef, {
        inviteEmailCount: nextCount,
        updatedAt: Timestamp.fromDate(input.now),
      });
      M.queueAuditEvent(
        tx,
        groupRef,
        group.id,
        'INVITE_EMAILS_SENT',
        input.actorUid,
        { recipientCount: input.recipientCount },
        input.now,
      );

      return {
        groupId: group.id,
        groupName: group.name,
        organizerDisplayName: member.displayNameSnapshot,
        organizerLocale,
        budgetAmount: group.budgetAmount,
        budgetCurrency: group.budgetCurrency,
        exchangeDate: group.exchangeDate,
        rawInviteToken: decrypted.rawToken,
        inviteCode: decrypted.formattedInviteCode,
        inviteEmailCount: nextCount,
        inviteEmailCap: S.MAX_INVITE_EMAILS_PER_GROUP,
        reservedAtIso: input.now.toISOString(),
      };
    });
  }

  public async refundInviteEmailBatch(
    groupId: string,
    recipientCount: number,
    now: Date,
  ): Promise<void> {
    const groupRef = this.firestore.collection(C.groups).doc(groupId);
    await this.firestore.runTransaction(async (tx) => {
      const gRaw = snapData(await tx.get(groupRef));
      if (gRaw === undefined) return;
      const group = M.parseStoredGroup(gRaw);
      const nextCount = Math.max(MIN_INVITE_EMAIL_COUNT, group.inviteEmailCount - recipientCount);
      tx.update(groupRef, {
        inviteEmailCount: nextCount,
        updatedAt: Timestamp.fromDate(now),
      });
    });
  }
}
