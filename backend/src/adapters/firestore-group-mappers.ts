import { randomUUID } from 'node:crypto';
import * as Shared from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';

const [ORDER_BEFORE, ORDER_AFTER, ORDER_EQUAL] = [-1, 1, 0];

export type FirestoreWhereOp = '==' | '<=' | 'array-contains';
export type FirestoreOrderDirection = 'asc' | 'desc';
export type DocSnap<D> = {
  readonly exists: boolean;
  readonly id: string;
  readonly ref: D;
  data(): Record<string, unknown> | undefined;
};
export type QuerySnap<D> = { readonly empty: boolean; readonly docs: ReadonlyArray<DocSnap<D>> };
export type QueryLike<D, Q> = {
  where(f: string, op: FirestoreWhereOp, v: unknown): Q;
  orderBy(f: string, dir?: FirestoreOrderDirection): Q;
  limit(limit: number): Q;
  startAfter(snapshot: DocSnap<D>): Q;
  get(): Promise<QuerySnap<D>>;
};
export type DocRefLike<D, Q> = {
  readonly id: string;
  readonly path: string;
  collection(path: string): Q & { doc(id: string): D };
  get(): Promise<DocSnap<D>>;
};
export type TxLike<D, Q> = {
  get(ref: D): Promise<DocSnap<D>>;
  get(query: Q): Promise<QuerySnap<D>>;
  set(ref: D, data: Record<string, unknown>): unknown;
  update(ref: D, data: Record<string, unknown>): unknown;
  delete(ref: D): unknown;
};
export interface GroupFirestoreClient<D, Q> {
  collection(path: string): Q & { doc(id: string): D };
  collectionGroup(id: string): { where(f: string, op: FirestoreWhereOp, v: unknown): Q };
  getAll(...refs: NoInfer<D>[]): Promise<Array<DocSnap<NoInfer<D>>>>;
  runTransaction<T>(fn: (tx: TxLike<NoInfer<D>, NoInfer<Q>>) => Promise<T>): Promise<T>;
  recursiveDelete(ref: NoInfer<D>): Promise<void>;
}

function normalizeTs(v: unknown): unknown {
  const ts = v as { toDate?: () => unknown } | null;
  const raw = typeof v === 'object' && ts && typeof ts.toDate === 'function' ? ts.toDate() : v;
  const d = typeof raw === 'string' ? new Date(raw) : raw;
  return d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString() : v;
}

export const FirestoreTimestampIsoSchema = z.preprocess(normalizeTs, z.string().datetime());
const [Str, NullStr] = [z.string().min(1), z.string().nullable()];
const [NonNeg, PosInt] = [z.number().int().min(0), z.number().int().min(1)];
const Ts = FirestoreTimestampIsoSchema;
const OptTs = Ts.nullable().optional().default(null);

const StoredGroupSchema = z.object({
  id: Str,
  name: z.string().trim().min(1),
  description: NullStr,
  budgetAmount: z.number().nullable(),
  budgetCurrency: NullStr,
  exchangeDate: NullStr,
  adminUid: Str,
  memberCount: PosInt.max(Shared.MAX_GROUP_MEMBERS),
  status: Shared.GroupStatusSchema,
  preArchiveStatus: Shared.PreArchiveGroupStatusSchema.nullable(),
  inviteEnabled: z.boolean(),
  inviteTokenHash: Str.nullable(),
  inviteTokenCiphertext: Str.nullable(),
  inviteCodeHash: Str.nullable().optional().default(null),
  inviteCodeCiphertext: Str.nullable().optional().default(null),
  inviteEmailCount: NonNeg,
  activeDrawId: Str.nullable(),
  drawCount: NonNeg,
  wishlistReminderLastSentAt: OptTs,
  createdAt: Ts,
  updatedAt: Ts,
});
const StoredMemberSchema = z.object({
  uid: Str,
  groupId: Str,
  displayNameSnapshot: z.string().trim().min(1),
  adminLabel: Shared.MemberAdminLabelSchema.nullable().optional().default(null),
  avatarUrlSnapshot: NullStr,
  role: Shared.MemberRoleSchema,
  isParticipating: z.boolean(),
  joinedAt: Ts,
  updatedAt: Ts,
});
const StoredDrawRoundSchema = z.object({
  id: Str,
  groupId: Str,
  roundNumber: PosInt,
  status: z.enum(['ACTIVE', 'SUPERSEDED', 'INVALIDATED']),
  participantCount: PosInt,
  createdByUid: Str,
  createdAt: Ts,
  invalidatedAt: OptTs,
  supersededAt: OptTs,
});
const StoredInviteTokenSchema = z.object({ groupId: Str, active: z.boolean(), createdAt: Ts });
const StoredInviteCodeSchema = z.object({ groupId: Str, createdAt: Ts });

export type StoredGroupDocument = z.output<typeof StoredGroupSchema>;
export type StoredMemberDocument = z.output<typeof StoredMemberSchema>;
export type StoredDrawRoundDocument = z.output<typeof StoredDrawRoundSchema>;
export type StoredInviteTokenDocument = z.output<typeof StoredInviteTokenSchema>;
export type StoredInviteCodeDocument = z.output<typeof StoredInviteCodeSchema>;

function parseDoc<T>(s: z.ZodType<T, z.ZodTypeDef, unknown>, raw: unknown, label: string): T {
  const parsed = s.safeParse(raw);
  if (!parsed.success) throw new Error(`Invalid stored ${label} document`);
  return parsed.data;
}
export const parseStoredGroup = (r: unknown) => parseDoc(StoredGroupSchema, r, 'group');
export const parseStoredMember = (r: unknown) => parseDoc(StoredMemberSchema, r, 'group member');
export const parseStoredDrawRound = (r: unknown) => parseDoc(StoredDrawRoundSchema, r, 'draw');
export const parseStoredInviteToken = (r: unknown) => parseDoc(StoredInviteTokenSchema, r, 'token');
export const parseStoredInviteCode = (r: unknown) =>
  parseDoc(StoredInviteCodeSchema, r, 'invite code');
export const compareLex = (a: string, b: string) =>
  a < b ? ORDER_BEFORE : a > b ? ORDER_AFTER : ORDER_EQUAL;
export const isEffectivelyDrawn = (g: Pick<StoredGroupDocument, 'status' | 'preArchiveStatus'>) =>
  g.status === 'DRAWN' || (g.status === 'ARCHIVED' && g.preArchiveStatus === 'DRAWN');

const pickSharedGroupFields = (g: StoredGroupDocument) => {
  const { id, name, status, budgetAmount, budgetCurrency, exchangeDate } = g;
  return { id, name, status, budgetAmount, budgetCurrency, exchangeDate };
};
export function toGroupSummary(
  g: StoredGroupDocument,
  m: StoredMemberDocument,
): Shared.GroupSummary {
  const { role, isParticipating } = m;
  const hasActiveAssignment = isParticipating && isEffectivelyDrawn(g);
  return {
    ...pickSharedGroupFields(g),
    role,
    isParticipating,
    memberCount: g.memberCount,
    hasActiveAssignment,
  };
}
export function hasPublishedWishlistDoc(raw: Record<string, unknown> | undefined): boolean {
  return raw !== undefined && Array.isArray(raw['items']) && raw['items'].length > 0;
}
export function computeWishlistReminderMeta(
  lastSentAt: string | null,
  now: Date,
): Shared.GroupWishlistReminderMeta {
  if (lastSentAt === null) return { lastSentAt: null, nextAvailableAt: null };
  const nextMs = Date.parse(lastSentAt) + Shared.WISHLIST_REMINDER_COOLDOWN_MS;
  const nextAvailableAt =
    Number.isFinite(nextMs) && now.getTime() < nextMs ? new Date(nextMs).toISOString() : null;
  return { lastSentAt, nextAvailableAt };
}
export function toGroupMember(
  m: StoredMemberDocument,
  hasWishlist: boolean | null = null,
): Shared.GroupMember {
  return {
    uid: m.uid,
    displayName: m.displayNameSnapshot,
    adminLabel: m.adminLabel,
    avatarUrl: m.avatarUrlSnapshot,
    role: m.role,
    isParticipating: m.isParticipating,
    hasWishlist,
    joinedAt: m.joinedAt,
  };
}
export function sortGroupMembers(
  members: readonly StoredMemberDocument[],
  wishlistReadyUids: ReadonlySet<string> | null = null,
): Shared.GroupMember[] {
  const cmp = (a: StoredMemberDocument, b: StoredMemberDocument) =>
    a.role !== b.role
      ? a.role === 'ADMIN'
        ? ORDER_BEFORE
        : ORDER_AFTER
      : compareLex(a.joinedAt, b.joinedAt) || compareLex(a.uid, b.uid);
  return [...members]
    .sort(cmp)
    .map((m) =>
      toGroupMember(
        m,
        wishlistReadyUids === null || !m.isParticipating ? null : wishlistReadyUids.has(m.uid),
      ),
    );
}
export interface ToGroupDetailOptions {
  readonly wishlistReadyUids?: ReadonlySet<string> | null;
  readonly now?: Date;
}
export function toGroupDetail(
  g: StoredGroupDocument,
  cur: StoredMemberDocument,
  members: readonly StoredMemberDocument[],
  draw: StoredDrawRoundDocument | null,
  options?: ToGroupDetailOptions,
): Shared.GroupDetail {
  const isAdmin = cur.role === 'ADMIN';
  const sorted = sortGroupMembers(
    members,
    isAdmin ? (options?.wishlistReadyUids ?? new Set<string>()) : null,
  );
  const activeDrawRound =
    isEffectivelyDrawn(g) && g.activeDrawId !== null && draw !== null
      ? { drawId: draw.id, roundNumber: draw.roundNumber, drawnAt: draw.createdAt }
      : null;
  const cap = Shared.MAX_INVITE_EMAILS_PER_GROUP;
  const invite = isAdmin
    ? {
        inviteEnabled: g.inviteEnabled,
        hasActiveToken: g.inviteTokenHash !== null,
        inviteEmailCount: g.inviteEmailCount,
        inviteEmailCap: cap,
      }
    : null;
  const wishlistReminder = isAdmin
    ? computeWishlistReminderMeta(g.wishlistReminderLastSentAt, options?.now ?? new Date())
    : null;
  const currentUser = { uid: cur.uid, role: cur.role, isParticipating: cur.isParticipating };
  const participatingCount = sorted.filter((m) => m.isParticipating).length;
  const d = { description: g.description, preArchiveStatus: g.preArchiveStatus };
  const t = { createdAt: g.createdAt, updatedAt: g.updatedAt };
  const rest = {
    currentUser,
    members: sorted,
    participatingCount,
    activeDrawRound,
    invite,
    wishlistReminder,
  };
  return { ...pickSharedGroupFields(g), ...d, ...t, ...rest };
}

export function queueAuditEvent<D extends { collection(p: string): { doc(id: string): D } }, Q>(
  tx: TxLike<D, Q>,
  groupRef: D,
  groupId: string,
  type: Shared.AuditEventType,
  actorUid: string,
  metadata: Readonly<Record<string, string | number | boolean>>,
  now: Date,
): void {
  const id = randomUUID();
  const ref = groupRef.collection(Shared.FIRESTORE_COLLECTIONS.auditEvents).doc(id);
  tx.set(ref, { id, groupId, type, actorUid, createdAt: Timestamp.fromDate(now), metadata });
}
