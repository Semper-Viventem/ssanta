import * as S from '@ssanta/shared';
import type {
  DrawNotificationContext,
  DrawNotificationRecipient,
  NotificationTargetRepository,
  QaNotificationContext,
} from '../ports/notification-target-repository.js';
import * as M from './firestore-group-mappers.js';
import * as QM from './firestore-qa-mappers.js';

const C = S.FIRESTORE_COLLECTIONS;

const snapData = <D>(snap: M.DocSnap<D>) => (snap.exists ? snap.data() : undefined);

interface ParsedUserNotificationTarget {
  readonly email: string;
  readonly locale: S.Locale;
  readonly anonymousQaEnabled: boolean;
}

function parseUserNotificationTarget(
  rawUser: Record<string, unknown> | undefined,
): ParsedUserNotificationTarget | null {
  if (rawUser === undefined) return null;
  const emailParsed = S.NormalizedEmailAddressSchema.safeParse(rawUser['email']);
  if (!emailParsed.success) return null;
  const localeParsed = S.LocaleSchema.safeParse(rawUser['locale']);
  const prefs = rawUser['notificationPrefs'];
  const anonymousQaEnabled =
    typeof prefs === 'object' && prefs !== null && 'anonymousQa' in prefs
      ? (prefs as { anonymousQa?: unknown }).anonymousQa !== false
      : true;
  return {
    email: emailParsed.data,
    locale: localeParsed.success ? localeParsed.data : S.DEFAULT_LOCALE,
    anonymousQaEnabled,
  };
}

export class FirestoreNotificationTargetRepository<
  D extends M.DocRefLike<D, Q>,
  Q extends M.QueryLike<D, Q>,
> implements NotificationTargetRepository {
  public constructor(private readonly firestore: M.GroupFirestoreClient<D, Q>) {}

  public async findDrawNotificationContext(
    groupId: string,
    drawId: string,
  ): Promise<DrawNotificationContext | null> {
    const groupRef = this.firestore.collection(C.groups).doc(groupId);
    const membersQuery = groupRef.collection(C.members).where('isParticipating', '==', true);
    const [gSnap, mSnap] = await Promise.all([groupRef.get(), membersQuery.get()]);
    const gRaw = snapData(gSnap);
    if (gRaw === undefined) return null;
    const group = M.parseStoredGroup(gRaw);

    const memberUids = mSnap.docs.map((doc) => M.parseStoredMember(doc.data()).uid);
    if (memberUids.length === 0) {
      return { groupId: group.id, groupName: group.name, drawId, recipients: [] };
    }

    const usersCol = this.firestore.collection(C.users);
    const userRefs = memberUids.map((uid) => usersCol.doc(uid));
    const userSnaps = await this.firestore.getAll(...userRefs);
    const recipients: DrawNotificationRecipient[] = [];
    for (let i = 0; i < memberUids.length; i += 1) {
      const uid = memberUids[i];
      const uSnap = userSnaps[i];
      if (uid === undefined || uSnap === undefined) continue;
      const target = parseUserNotificationTarget(snapData(uSnap));
      if (target === null) continue;
      recipients.push({ uid, email: target.email, locale: target.locale });
    }
    return { groupId: group.id, groupName: group.name, drawId, recipients };
  }

  public async findQaNotificationContext(
    groupId: string,
    threadId: string,
    senderRole: S.QaParticipantRole,
  ): Promise<QaNotificationContext | null> {
    const groupRef = this.firestore.collection(C.groups).doc(groupId);
    const threadRef = groupRef.collection(C.qaThreads).doc(threadId);
    const [gSnap, tSnap] = await Promise.all([groupRef.get(), threadRef.get()]);
    const [gRaw, tRaw] = [snapData(gSnap), snapData(tSnap)];
    if (gRaw === undefined || tRaw === undefined) return null;
    const group = M.parseStoredGroup(gRaw);
    const thread = QM.parseStoredQaThread(tRaw);

    if (senderRole === 'SANTA') {
      const gifteeUserSnap = await this.firestore.collection(C.users).doc(thread.gifteeUid).get();
      const target = parseUserNotificationTarget(snapData(gifteeUserSnap));
      if (target === null) return null;
      return {
        recipientRole: 'GIFTEE',
        groupId: group.id,
        groupName: group.name,
        recipientEmail: target.email,
        recipientLocale: target.locale,
        anonymousQaEnabled: target.anonymousQaEnabled,
      };
    }

    const [santaUserSnap, gifteeMemberSnap] = await Promise.all([
      this.firestore.collection(C.users).doc(thread.santaUid).get(),
      groupRef.collection(C.members).doc(thread.gifteeUid).get(),
    ]);
    const target = parseUserNotificationTarget(snapData(santaUserSnap));
    const gmRaw = snapData(gifteeMemberSnap);
    if (target === null || gmRaw === undefined) return null;
    const gifteeMember = M.parseStoredMember(gmRaw);
    return {
      recipientRole: 'SANTA',
      groupId: group.id,
      groupName: group.name,
      recipientEmail: target.email,
      recipientLocale: target.locale,
      anonymousQaEnabled: target.anonymousQaEnabled,
      gifteeDisplayName: gifteeMember.displayNameSnapshot,
      gifteeAdminLabel: gifteeMember.adminLabel,
    };
  }
}
