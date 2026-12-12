import * as S from '@ssanta/shared';
import type {
  DrawNotificationContext,
  NotificationTargetRepository,
  QaNotificationContext,
} from '../../src/ports/notification-target-repository.js';
import type { InMemoryGroupRepository } from './in-memory-group-repository.js';
import type { InMemoryQaRepository } from './in-memory-qa-repository.js';

export interface NotificationTargetUserSeed {
  readonly email: string;
  readonly locale: S.Locale;
  readonly wishlistUpdates?: boolean;
  readonly anonymousQa?: boolean;
}

export class InMemoryNotificationTargetRepository implements NotificationTargetRepository {
  public readonly users = new Map<string, NotificationTargetUserSeed>();
  public failNextLookup = false;

  public constructor(
    private readonly groupRepo: InMemoryGroupRepository,
    private readonly qaRepo: InMemoryQaRepository,
  ) {}

  public seedUser(uid: string, user: NotificationTargetUserSeed): void {
    this.users.set(uid, user);
  }

  public findDrawNotificationContext(
    groupId: string,
    drawId: string,
  ): Promise<DrawNotificationContext | null> {
    if (this.failNextLookup) {
      this.failNextLookup = false;
      return Promise.reject(new Error('Simulated notification target lookup failure'));
    }
    const group = this.groupRepo.groups.get(groupId);
    if (group === undefined) return Promise.resolve(null);
    const recipients = [...group.members.values()]
      .filter((member) => member.isParticipating)
      .flatMap((member) => {
        const user = this.users.get(member.uid);
        return user !== undefined
          ? [{ uid: member.uid, email: user.email, locale: user.locale }]
          : [];
      });
    return Promise.resolve({
      groupId: group.meta.id,
      groupName: group.meta.name,
      drawId,
      recipients,
    });
  }

  public findQaNotificationContext(
    groupId: string,
    threadId: string,
    senderRole: S.QaParticipantRole,
  ): Promise<QaNotificationContext | null> {
    if (this.failNextLookup) {
      this.failNextLookup = false;
      return Promise.reject(new Error('Simulated notification target lookup failure'));
    }
    const group = this.groupRepo.groups.get(groupId);
    const thread = this.qaRepo.threads.get(threadId);
    if (group === undefined || thread === undefined) return Promise.resolve(null);

    if (senderRole === 'SANTA') {
      const giftee = this.users.get(thread.gifteeUid);
      if (giftee === undefined) return Promise.resolve(null);
      return Promise.resolve({
        recipientRole: 'GIFTEE',
        groupId: group.meta.id,
        groupName: group.meta.name,
        recipientEmail: giftee.email,
        recipientLocale: giftee.locale,
        anonymousQaEnabled: giftee.anonymousQa !== false,
      });
    }

    const santa = this.users.get(thread.santaUid);
    const gifteeMember = group.members.get(thread.gifteeUid);
    if (santa === undefined || gifteeMember === undefined) return Promise.resolve(null);
    return Promise.resolve({
      recipientRole: 'SANTA',
      groupId: group.meta.id,
      groupName: group.meta.name,
      recipientEmail: santa.email,
      recipientLocale: santa.locale,
      anonymousQaEnabled: santa.anonymousQa !== false,
      gifteeDisplayName: gifteeMember.displayName,
      gifteeAdminLabel: gifteeMember.adminLabel,
    });
  }
}
