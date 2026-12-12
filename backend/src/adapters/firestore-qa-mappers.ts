import * as S from '@ssanta/shared';
import { z } from 'zod';
import * as E from '../application/app-error.js';
import * as M from './firestore-group-mappers.js';

export const QA_SECRET_SANTA_ALIAS_KEY = 'qa.yourSecretSanta' as const;

const [Str, Ts] = [z.string().min(1), M.FirestoreTimestampIsoSchema];

const StoredQaThreadSchema = z.object({
  id: Str,
  groupId: Str,
  drawId: Str,
  santaUid: Str,
  gifteeUid: Str,
  status: S.QaThreadDocumentStatusSchema,
  lastMessageAt: Ts.nullable(),
  createdAt: Ts,
});

const StoredQaMessageSchema = z.object({
  id: Str,
  senderRole: S.QaParticipantRoleSchema,
  body: z.string().trim().min(1).max(S.MAX_QA_MESSAGE_LENGTH),
  createdAt: Ts,
});

export type StoredQaThreadDocument = z.output<typeof StoredQaThreadSchema>;
export type StoredQaMessageDocument = z.output<typeof StoredQaMessageSchema>;

function parseStored<T>(s: z.ZodType<T, z.ZodTypeDef, unknown>, raw: unknown, label: string): T {
  const res = s.safeParse(raw);
  if (!res.success) throw new Error(`Invalid stored ${label} document`);
  return res.data;
}

export const parseStoredQaThread = (raw: unknown): StoredQaThreadDocument =>
  parseStored(StoredQaThreadSchema, raw, 'qa thread');

export const parseStoredQaMessage = (raw: unknown): StoredQaMessageDocument =>
  parseStored(StoredQaMessageSchema, raw, 'qa message');

export function deriveQaThreadWireStatus(
  group: Pick<M.StoredGroupDocument, 'status'>,
): S.QaThreadStatus {
  if (group.status === 'DRAWN') return 'ACTIVE';
  if (group.status === 'ARCHIVED') return 'ARCHIVED';
  return 'PAUSED';
}

export function assertActiveRoundParticipant(
  group: M.StoredGroupDocument,
  member: M.StoredMemberDocument,
  thread: StoredQaThreadDocument | null,
  callerUid: string,
): S.QaParticipantRole {
  const isValidThread =
    member.isParticipating &&
    thread !== null &&
    thread.groupId === group.id &&
    group.activeDrawId !== null &&
    thread.drawId === group.activeDrawId &&
    thread.status === 'ACTIVE';
  if (!isValidThread) {
    throw E.notFoundError();
  }
  if (callerUid === thread.santaUid) return 'SANTA';
  if (callerUid === thread.gifteeUid) return 'GIFTEE';
  throw E.notFoundError();
}

export function toSantaQaThreadSummary(
  thread: StoredQaThreadDocument,
  gifteeMember: M.StoredMemberDocument,
  status: S.QaThreadStatus,
): S.SantaQaThreadSummary {
  return {
    threadId: thread.id,
    role: 'SANTA',
    giftee: {
      uid: gifteeMember.uid,
      displayName: gifteeMember.displayNameSnapshot,
      adminLabel: gifteeMember.adminLabel,
      avatarUrl: gifteeMember.avatarUrlSnapshot,
    },
    status,
    lastMessageAt: thread.lastMessageAt,
  };
}

export function toGifteeQaThreadSummary(
  thread: StoredQaThreadDocument,
  status: S.QaThreadStatus,
): S.GifteeQaThreadSummary {
  return {
    threadId: thread.id,
    role: 'GIFTEE',
    counterpartAliasKey: QA_SECRET_SANTA_ALIAS_KEY,
    status,
    lastMessageAt: thread.lastMessageAt,
  };
}

export function toPublicQaMessage(
  doc: StoredQaMessageDocument,
  viewerRole: S.QaParticipantRole,
): S.QaMessage {
  return {
    id: doc.id,
    senderRole: doc.senderRole,
    isOwnMessage: doc.senderRole === viewerRole,
    body: doc.body,
    createdAt: doc.createdAt,
  };
}
