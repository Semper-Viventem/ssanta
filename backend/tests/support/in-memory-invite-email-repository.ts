import * as S from '@ssanta/shared';
import * as E from '../../src/application/app-error.js';
import type {
  InviteEmailRepository,
  ReserveInviteEmailBatchInput,
  ReservedInviteEmailBatch,
} from '../../src/ports/invite-email-repository.js';

export interface InMemoryInviteEmailGroupState {
  groupId: string;
  groupName: string;
  adminUid: string;
  organizerDisplayName: string;
  organizerLocale: S.Locale;
  status: S.GroupStatus;
  inviteEnabled: boolean;
  inviteTokenHash: string | null;
  inviteTokenCiphertext: string | null;
  inviteCodeCiphertext: string | null;
  inviteEmailCount: number;
  budgetAmount: number | null;
  budgetCurrency: string | null;
  exchangeDate: string | null;
}

export class InMemoryInviteEmailRepository implements InviteEmailRepository {
  public readonly groups = new Map<string, InMemoryInviteEmailGroupState>();
  public readonly auditEvents: Array<{
    groupId: string;
    actorUid: string;
    recipientCount: number;
  }> = [];
  public refundCalls = 0;

  public seed(group: InMemoryInviteEmailGroupState): void {
    this.groups.set(group.groupId, { ...group });
  }

  public reserveInviteEmailBatch(
    input: ReserveInviteEmailBatchInput,
  ): Promise<ReservedInviteEmailBatch> {
    const group = this.groups.get(input.groupId);
    if (group === undefined) return Promise.reject(E.notFoundError());
    if (group.adminUid !== input.actorUid) return Promise.reject(E.forbiddenError());
    if (group.status === 'ARCHIVED') return Promise.reject(E.groupArchivedError());
    const available =
      group.inviteEnabled &&
      group.inviteTokenHash !== null &&
      group.inviteTokenCiphertext !== null &&
      group.status !== 'DRAWN';
    if (!available || group.inviteTokenCiphertext === null) {
      return Promise.reject(E.inviteDisabledError());
    }

    let decrypted: ReturnType<ReserveInviteEmailBatchInput['decryptCredentials']>;
    try {
      decrypted = input.decryptCredentials(
        group.inviteTokenCiphertext,
        group.inviteCodeCiphertext,
        group.groupId,
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error('Decrypt failed'));
    }

    const nextCount = group.inviteEmailCount + input.recipientCount;
    if (nextCount > S.MAX_INVITE_EMAILS_PER_GROUP) {
      return Promise.reject(
        E.inviteEmailLimitReachedError(
          S.MAX_INVITE_EMAILS_PER_GROUP,
          group.inviteEmailCount,
          input.recipientCount,
        ),
      );
    }

    group.inviteEmailCount = nextCount;
    this.auditEvents.push({
      groupId: group.groupId,
      actorUid: input.actorUid,
      recipientCount: input.recipientCount,
    });
    return Promise.resolve({
      groupId: group.groupId,
      groupName: group.groupName,
      organizerDisplayName: group.organizerDisplayName,
      organizerLocale: group.organizerLocale,
      budgetAmount: group.budgetAmount,
      budgetCurrency: group.budgetCurrency,
      exchangeDate: group.exchangeDate,
      rawInviteToken: decrypted.rawToken,
      inviteCode: decrypted.formattedInviteCode,
      inviteEmailCount: group.inviteEmailCount,
      inviteEmailCap: S.MAX_INVITE_EMAILS_PER_GROUP,
      reservedAtIso: input.now.toISOString(),
    });
  }

  public refundInviteEmailBatch(groupId: string, recipientCount: number): Promise<void> {
    this.refundCalls += 1;
    const group = this.groups.get(groupId);
    if (group !== undefined) {
      group.inviteEmailCount = Math.max(0, group.inviteEmailCount - recipientCount);
    }
    return Promise.resolve();
  }
}
