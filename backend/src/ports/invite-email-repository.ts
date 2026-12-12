import type { Locale } from '@ssanta/shared';

export interface DecryptedInviteEmailCredentials {
  readonly rawToken: string;
  readonly formattedInviteCode: string | null;
}

export type DecryptInviteCredentialsFn = (
  tokenCiphertext: string,
  codeCiphertext: string | null,
  groupId: string,
) => DecryptedInviteEmailCredentials;

export interface ReserveInviteEmailBatchInput {
  readonly groupId: string;
  readonly actorUid: string;
  readonly recipientCount: number;
  readonly decryptCredentials: DecryptInviteCredentialsFn;
  readonly now: Date;
}

export interface ReservedInviteEmailBatch {
  readonly groupId: string;
  readonly groupName: string;
  readonly organizerDisplayName: string;
  readonly organizerLocale: Locale;
  readonly budgetAmount: number | null;
  readonly budgetCurrency: string | null;
  readonly exchangeDate: string | null;
  readonly rawInviteToken: string;
  readonly inviteCode: string | null;
  readonly inviteEmailCount: number;
  readonly inviteEmailCap: number;
  readonly reservedAtIso: string;
}

export interface InviteEmailRepository {
  reserveInviteEmailBatch(input: ReserveInviteEmailBatchInput): Promise<ReservedInviteEmailBatch>;
  refundInviteEmailBatch(groupId: string, recipientCount: number, now: Date): Promise<void>;
}
