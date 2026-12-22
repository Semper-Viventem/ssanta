import * as Shared from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import * as Errors from '../application/app-error.js';
import { InviteCodeCollisionError } from '../ports/group-repository.js';
import type * as Repo from '../ports/group-repository.js';
import * as M from './firestore-group-mappers.js';

const C = Shared.FIRESTORE_COLLECTIONS;
const MIN_GROUP_MEMBERS = 1;
const ADMIN_PARTICIPATING_DEDUCTION = 0;
const ADMIN_NON_PARTICIPATING_DEDUCTION = 1;

type Ref<D, Q> = M.DocRefLike<D, Q>;
type Qry<D, Q> = M.QueryLike<D, Q>;
type Tx<D, Q> = M.TxLike<D, Q>;
type Group = M.StoredGroupDocument;

export interface GroupRepoContext<D extends Ref<D, Q>, Q extends Qry<D, Q>> {
  readonly firestore: M.GroupFirestoreClient<D, Q>;
  readonly runAdminTx: <T>(
    id: string,
    uid: string,
    fn: (tx: Tx<D, Q>, ref: D, group: Group) => Promise<T>,
  ) => Promise<T>;
}
interface DrawInvalidation<D> {
  readonly drawRef: D | null;
  readonly pendingDigests: ReadonlyArray<M.DocSnap<D>>;
}

const snapData = <D>(s: M.DocSnap<D>) => (s.exists ? s.data() : undefined);
interface InviteLookupStrategy {
  readonly collection: Shared.FirestoreCollectionName;
  readonly extractGroupId: (raw: Record<string, unknown>) => string | null;
  readonly matchesGroup: (group: Group, hash: string) => boolean;
  readonly notFoundKey: Shared.I18nMessageKey;
}
export const TOKEN_LOOKUP: InviteLookupStrategy = {
  collection: C.inviteTokens,
  extractGroupId: (raw) => {
    const tok = M.parseStoredInviteToken(raw);
    return tok.active ? tok.groupId : null;
  },
  matchesGroup: (g, hash) => g.inviteTokenHash === hash,
  notFoundKey: 'errors.notFound',
};
export const CODE_LOOKUP: InviteLookupStrategy = {
  collection: C.inviteCodes,
  extractGroupId: (raw) => M.parseStoredInviteCode(raw).groupId,
  matchesGroup: (g, hash) => g.inviteCodeHash === hash,
  notFoundKey: 'errors.invalidInvite',
};
export async function runWithInviteCodeCollisionRetry<C, T>(
  generate: () => C,
  runAttempt: (getCandidate: () => C) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; attempt < Shared.MAX_INVITE_CODE_GENERATION_ATTEMPTS; attempt += 1) {
    let candidate: C | undefined;
    const getCandidate = (): C => {
      if (candidate === undefined) candidate = generate();
      return candidate;
    };
    try {
      return await runAttempt(getCandidate);
    } catch (error: unknown) {
      if (!(error instanceof InviteCodeCollisionError)) throw error;
    }
  }
  throw new Error('Failed to allocate unique invite code');
}
const participatingCountOf = (count: number, adminIn: boolean) =>
  count - (adminIn ? ADMIN_PARTICIPATING_DEDUCTION : ADMIN_NON_PARTICIPATING_DEDUCTION);
const readMemberExclusions = <D extends Ref<D, Q>, Q extends Qry<D, Q>>(
  tx: Tx<D, Q>,
  ref: D,
  uid: string,
) => tx.get(ref.collection(C.exclusions).where('participantUids', 'array-contains', uid));

function deleteMemberArtifacts<D extends Ref<D, Q>, Q extends Qry<D, Q>>(
  tx: Tx<D, Q>,
  memberRef: D,
  wishlistSnap: M.DocSnap<D>,
  exclusionsSnap: M.QuerySnap<D>,
): void {
  tx.delete(memberRef);
  if (wishlistSnap.exists) tx.delete(wishlistSnap.ref);
  for (const doc of exclusionsSnap.docs) tx.delete(doc.ref);
}

function runActiveAdminTx<D extends Ref<D, Q>, Q extends Qry<D, Q>, T>(
  ctx: GroupRepoContext<D, Q>,
  id: string,
  uid: string,
  fn: (tx: Tx<D, Q>, ref: D, g: Group) => Promise<T>,
): Promise<T> {
  return ctx.runAdminTx(id, uid, (tx, ref, g) => {
    if (g.status === 'ARCHIVED') throw Errors.groupArchivedError();
    return fn(tx, ref, g);
  });
}

async function readInvalidationIfDrawn<D extends Ref<D, Q>, Q extends Qry<D, Q>>(
  tx: Tx<D, Q>,
  ref: D,
  g: Group,
  confirmRedraw: boolean,
): Promise<DrawInvalidation<D> | null> {
  if (g.status !== 'DRAWN') return null;
  if (!confirmRedraw) throw Errors.conflictError('errors.redrawConfirmationRequired');
  if (g.activeDrawId === null) return { drawRef: null, pendingDigests: [] };
  const drawRef = ref.collection(C.draws).doc(g.activeDrawId);
  const digestsQ = ref
    .collection(C.wishlistDigests)
    .where('drawId', '==', g.activeDrawId)
    .where('status', '==', 'PENDING');
  const [drawSnap, digestsSnap] = await Promise.all([tx.get(drawRef), tx.get(digestsQ)]);
  return { drawRef: drawSnap.exists ? drawSnap.ref : null, pendingDigests: digestsSnap.docs };
}

function applyDrawInvalidation<D extends Ref<D, Q>, Q extends Qry<D, Q>>(
  tx: Tx<D, Q>,
  ref: D,
  gid: string,
  uid: string,
  data: DrawInvalidation<D>,
  now: Date,
): void {
  const ts = Timestamp.fromDate(now);
  if (data.drawRef) tx.update(data.drawRef, { status: 'INVALIDATED', invalidatedAt: ts });
  for (const doc of data.pendingDigests) tx.update(doc.ref, { status: 'CANCELLED', updatedAt: ts });
  M.queueAuditEvent(tx, ref, gid, 'DRAW_INVALIDATED', uid, { previousStatus: 'DRAWN' }, now);
}

export async function findInvitePreviewByHash<D extends Ref<D, Q>, Q extends Qry<D, Q>>(
  ctx: GroupRepoContext<D, Q>,
  strategy: InviteLookupStrategy,
  hash: string,
  callerUid: string,
): Promise<Shared.InvitePreview | null> {
  const lookupRaw = snapData(await ctx.firestore.collection(strategy.collection).doc(hash).get());
  const groupId = lookupRaw === undefined ? null : strategy.extractGroupId(lookupRaw);
  if (groupId === null) return null;

  const ref = ctx.firestore.collection(C.groups).doc(groupId);
  const mCol = ref.collection(C.members);
  const [gSnap, cSnap] = await Promise.all([ref.get(), mCol.doc(callerUid).get()]);
  const gRaw = snapData(gSnap);
  if (gRaw === undefined) return null;
  const g = M.parseStoredGroup(gRaw);
  if (!strategy.matchesGroup(g, hash)) return null;

  const aSnap = g.adminUid === callerUid ? cSnap : await mCol.doc(g.adminUid).get();
  const aRaw = snapData(aSnap);
  if (aRaw === undefined) return null;
  const alreadyMember = snapData(cSnap) !== undefined;
  const open = g.status === 'OPEN' || g.status === 'REDRAW_REQUIRED';
  const canJoin =
    !alreadyMember && g.inviteEnabled && open && g.memberCount < Shared.MAX_GROUP_MEMBERS;
  const organizerDisplayName = M.parseStoredMember(aRaw).displayNameSnapshot;
  const core = { groupId: g.id, name: g.name, organizerDisplayName, description: g.description };
  const sched = {
    budgetAmount: g.budgetAmount,
    budgetCurrency: g.budgetCurrency,
    exchangeDate: g.exchangeDate,
  };
  const flags = { status: g.status, inviteEnabled: g.inviteEnabled, alreadyMember, canJoin };
  return { ...core, ...sched, ...flags };
}

export function joinGroupByHash<D extends Ref<D, Q>, Q extends Qry<D, Q>>(
  ctx: GroupRepoContext<D, Q>,
  strategy: InviteLookupStrategy,
  hash: string,
  member: Repo.MemberSnapshotInput,
  now: Date,
) {
  const lookupRef = ctx.firestore.collection(strategy.collection).doc(hash);
  return ctx.firestore.runTransaction(async (tx) => {
    const lookupRaw = snapData(await tx.get(lookupRef));
    const groupId = lookupRaw === undefined ? null : strategy.extractGroupId(lookupRaw);
    if (groupId === null) throw Errors.notFoundError(strategy.notFoundKey);

    const ref = ctx.firestore.collection(C.groups).doc(groupId);
    const mRef = ref.collection(C.members).doc(member.uid);
    const [gSnap, mSnap] = await Promise.all([tx.get(ref), tx.get(mRef)]);
    const gRaw = snapData(gSnap);
    if (gRaw === undefined) throw Errors.notFoundError(strategy.notFoundKey);
    const g = M.parseStoredGroup(gRaw);
    if (!strategy.matchesGroup(g, hash)) throw Errors.notFoundError(strategy.notFoundKey);

    if (snapData(mSnap) !== undefined) return { groupId: g.id, joined: false, alreadyMember: true };
    if (g.status === 'ARCHIVED') throw Errors.groupArchivedError();
    if (!g.inviteEnabled || g.status === 'DRAWN') throw Errors.inviteDisabledError();
    if (g.memberCount >= Shared.MAX_GROUP_MEMBERS) throw Errors.conflictError('errors.groupFull');

    const [ts, memberCount] = [Timestamp.fromDate(now), g.memberCount + 1];
    const snap = {
      displayNameSnapshot: member.displayName,
      adminLabel: null,
      avatarUrlSnapshot: member.avatarUrl,
    };
    const doc = { uid: member.uid, groupId: g.id, ...snap, role: 'MEMBER', isParticipating: true };
    tx.set(mRef, { ...doc, joinedAt: ts, updatedAt: ts });
    tx.update(ref, { memberCount, updatedAt: ts });
    M.queueAuditEvent(tx, ref, g.id, 'MEMBER_JOINED', member.uid, { memberCount }, now);
    return { groupId: g.id, joined: true, alreadyMember: false };
  });
}

export async function getGroupInviteRecord<D extends Ref<D, Q>, Q extends Qry<D, Q>>(
  ctx: GroupRepoContext<D, Q>,
  groupId: string,
  actorUid: string,
) {
  const raw = snapData(await ctx.firestore.collection(C.groups).doc(groupId).get());
  if (raw === undefined) throw Errors.notFoundError();
  const g = M.parseStoredGroup(raw);
  if (g.adminUid !== actorUid) throw Errors.forbiddenError();
  const { id: gid, inviteEnabled, inviteTokenCiphertext, inviteCodeCiphertext } = g;
  const inviteEmailCap = Shared.MAX_INVITE_EMAILS_PER_GROUP;
  const creds = { inviteTokenCiphertext, inviteCodeCiphertext };
  return {
    groupId: gid,
    inviteEnabled,
    ...creds,
    inviteEmailCount: g.inviteEmailCount,
    inviteEmailCap,
  };
}

export function rotateGroupInvite<D extends Ref<D, Q>, Q extends Qry<D, Q>>(
  ctx: GroupRepoContext<D, Q>,
  groupId: string,
  actorUid: string,
  generateNextInvite: () => Repo.GeneratedInviteCredentials,
  now: Date,
) {
  return runWithInviteCodeCollisionRetry(generateNextInvite, (getNext) =>
    runActiveAdminTx(ctx, groupId, actorUid, async (tx, ref, g) => {
      const next = getNext();
      const codeCol = ctx.firestore.collection(C.inviteCodes);
      const nextCodeRef = codeCol.doc(next.codeHash);
      if (next.codeHash === g.inviteCodeHash || (await tx.get(nextCodeRef)).exists) {
        throw new InviteCodeCollisionError();
      }
      const [ts, tokCol] = [Timestamp.fromDate(now), ctx.firestore.collection(C.inviteTokens)];
      if (g.inviteTokenHash !== null && g.inviteTokenHash !== next.tokenHash) {
        tx.delete(tokCol.doc(g.inviteTokenHash));
      }
      if (g.inviteCodeHash !== null) tx.delete(codeCol.doc(g.inviteCodeHash));
      tx.set(tokCol.doc(next.tokenHash), { groupId: g.id, active: true, createdAt: ts });
      tx.set(nextCodeRef, { groupId: g.id, createdAt: ts });
      const fields = {
        inviteTokenHash: next.tokenHash,
        inviteTokenCiphertext: next.tokenCiphertext,
        inviteCodeHash: next.codeHash,
        inviteCodeCiphertext: next.codeCiphertext,
      };
      tx.update(ref, { ...fields, updatedAt: ts });
      const meta = { inviteEnabled: g.inviteEnabled };
      M.queueAuditEvent(tx, ref, g.id, 'INVITE_LINK_ROTATED', actorUid, meta, now);
      return { inviteEnabled: g.inviteEnabled, rotatedAt: now.toISOString() };
    }),
  );
}

export function revokeGroupInvite<D extends Ref<D, Q>, Q extends Qry<D, Q>>(
  ctx: GroupRepoContext<D, Q>,
  groupId: string,
  actorUid: string,
  now: Date,
) {
  return runActiveAdminTx(ctx, groupId, actorUid, (tx, ref, g) => {
    if (g.inviteTokenHash !== null) {
      tx.delete(ctx.firestore.collection(C.inviteTokens).doc(g.inviteTokenHash));
    }
    if (g.inviteCodeHash !== null) {
      tx.delete(ctx.firestore.collection(C.inviteCodes).doc(g.inviteCodeHash));
    }
    const cleared = {
      inviteEnabled: false,
      inviteTokenHash: null,
      inviteTokenCiphertext: null,
      inviteCodeHash: null,
      inviteCodeCiphertext: null,
    };
    tx.update(ref, { ...cleared, updatedAt: Timestamp.fromDate(now) });
    const meta = { hadActiveToken: g.inviteTokenHash !== null };
    M.queueAuditEvent(tx, ref, g.id, 'INVITE_LINK_REVOKED', actorUid, meta, now);
    const off = { inviteEnabled: false as const, hasActiveToken: false as const };
    return Promise.resolve({ groupId: g.id, ...off });
  });
}

export function updateGroupInviteEnabled<D extends Ref<D, Q>, Q extends Qry<D, Q>>(
  ctx: GroupRepoContext<D, Q>,
  groupId: string,
  actorUid: string,
  input: Repo.UpdateInviteEnabledInput,
  generateFreshInvite: () => Repo.GeneratedInviteCredentials,
  now: Date,
) {
  return runWithInviteCodeCollisionRetry(generateFreshInvite, (getFresh) =>
    runActiveAdminTx(ctx, groupId, actorUid, async (tx, ref, g) => {
      const invalidation = input.inviteEnabled
        ? await readInvalidationIfDrawn(tx, ref, g, input.confirmRedrawRequired)
        : null;
      const generatedFreshToken = input.inviteEnabled && g.inviteTokenHash === null;
      const fresh = generatedFreshToken ? getFresh() : null;
      const codeCol = ctx.firestore.collection(C.inviteCodes);
      if (fresh !== null && (await tx.get(codeCol.doc(fresh.codeHash))).exists) {
        throw new InviteCodeCollisionError();
      }
      const ts = Timestamp.fromDate(now);
      const status: Shared.GroupStatus = invalidation !== null ? 'REDRAW_REQUIRED' : g.status;
      const patch: Record<string, unknown> = { inviteEnabled: input.inviteEnabled, updatedAt: ts };
      if (fresh !== null) {
        const tokRef = ctx.firestore.collection(C.inviteTokens).doc(fresh.tokenHash);
        tx.set(tokRef, { groupId: g.id, active: true, createdAt: ts });
        tx.set(codeCol.doc(fresh.codeHash), { groupId: g.id, createdAt: ts });
        patch['inviteTokenHash'] = fresh.tokenHash;
        patch['inviteTokenCiphertext'] = fresh.tokenCiphertext;
        patch['inviteCodeHash'] = fresh.codeHash;
        patch['inviteCodeCiphertext'] = fresh.codeCiphertext;
      }
      if (invalidation !== null) {
        patch['status'] = status;
        applyDrawInvalidation(tx, ref, g.id, actorUid, invalidation, now);
      }
      tx.update(ref, patch);
      const hasActiveToken = g.inviteTokenHash !== null || generatedFreshToken;
      const base = { groupId: g.id, status, inviteEnabled: input.inviteEnabled };
      return { ...base, hasActiveToken, generatedFreshToken };
    }),
  );
}

export function leaveGroup<D extends Ref<D, Q>, Q extends Qry<D, Q>>(
  ctx: GroupRepoContext<D, Q>,
  groupId: string,
  memberUid: string,
  now: Date,
) {
  const ref = ctx.firestore.collection(C.groups).doc(groupId);
  return ctx.firestore.runTransaction(async (tx) => {
    const mRef = ref.collection(C.members).doc(memberUid);
    const [gSnap, mSnap] = await Promise.all([tx.get(ref), tx.get(mRef)]);
    const [gRaw, mRaw] = [snapData(gSnap), snapData(mSnap)];
    if (gRaw === undefined) throw Errors.notFoundError();
    if (mRaw === undefined) throw Errors.forbiddenError();

    const [g, m] = [M.parseStoredGroup(gRaw), M.parseStoredMember(mRaw)];
    if (m.role === 'ADMIN' || g.adminUid === memberUid) {
      throw Errors.conflictError('errors.adminCannotLeave');
    }
    if (g.status === 'ARCHIVED') throw Errors.groupArchivedError();
    if (g.status !== 'OPEN') throw Errors.conflictError('errors.cannotLeaveAfterDraw');

    const wRef = ref.collection(C.wishlists).doc(memberUid);
    const [wSnap, exSnap] = await Promise.all([
      tx.get(wRef),
      readMemberExclusions(tx, ref, memberUid),
    ]);
    const memberCount = Math.max(MIN_GROUP_MEMBERS, g.memberCount - 1);
    deleteMemberArtifacts(tx, mRef, wSnap, exSnap);
    tx.update(ref, { memberCount, updatedAt: Timestamp.fromDate(now) });
    const meta = { removedExclusionsCount: exSnap.docs.length };
    M.queueAuditEvent(tx, ref, g.id, 'MEMBER_LEFT', memberUid, meta, now);
  });
}

export function removeMember<D extends Ref<D, Q>, Q extends Qry<D, Q>>(
  ctx: GroupRepoContext<D, Q>,
  groupId: string,
  actorUid: string,
  targetUid: string,
  confirmRedraw: boolean,
  now: Date,
) {
  return runActiveAdminTx(ctx, groupId, actorUid, async (tx, ref, g) => {
    if (targetUid === actorUid) throw Errors.validationError('errors.cannotRemoveAdmin');
    const mCol = ref.collection(C.members);
    const [aRef, tRef] = [mCol.doc(actorUid), mCol.doc(targetUid)];
    const [aSnap, tSnap] = await Promise.all([tx.get(aRef), tx.get(tRef)]);
    const aRaw = snapData(aSnap);
    if (aRaw === undefined) throw Errors.forbiddenError();
    if (snapData(tSnap) === undefined) throw Errors.notFoundError();

    const invalidation = await readInvalidationIfDrawn(tx, ref, g, confirmRedraw);
    const wRef = ref.collection(C.wishlists).doc(targetUid);
    const [wSnap, exSnap] = await Promise.all([
      tx.get(wRef),
      readMemberExclusions(tx, ref, targetUid),
    ]);

    const memberCount = Math.max(MIN_GROUP_MEMBERS, g.memberCount - 1);
    const status: Shared.GroupStatus = invalidation !== null ? 'REDRAW_REQUIRED' : g.status;
    deleteMemberArtifacts(tx, tRef, wSnap, exSnap);
    tx.update(ref, { memberCount, status, updatedAt: Timestamp.fromDate(now) });
    if (invalidation !== null) applyDrawInvalidation(tx, ref, g.id, actorUid, invalidation, now);
    const removedExclusionsCount = exSnap.docs.length;
    const meta = { removedExclusionsCount, invalidatedDraw: invalidation !== null };
    M.queueAuditEvent(tx, ref, g.id, 'MEMBER_REMOVED', actorUid, meta, now);
    const participatingCount = participatingCountOf(
      memberCount,
      M.parseStoredMember(aRaw).isParticipating,
    );
    const base = { groupId: g.id, removedUid: targetUid, status };
    return { ...base, participatingCount, removedExclusionsCount };
  });
}

export function updateAdminParticipation<D extends Ref<D, Q>, Q extends Qry<D, Q>>(
  ctx: GroupRepoContext<D, Q>,
  groupId: string,
  actorUid: string,
  isParticipating: boolean,
  confirmRedraw: boolean,
  now: Date,
) {
  return runActiveAdminTx(ctx, groupId, actorUid, async (tx, ref, g) => {
    const aRef = ref.collection(C.members).doc(actorUid);
    const aRaw = snapData(await tx.get(aRef));
    if (aRaw === undefined) throw Errors.forbiddenError();
    const participatingCount = participatingCountOf(g.memberCount, isParticipating);
    const base = { groupId: g.id, isParticipating, participatingCount };
    if (M.parseStoredMember(aRaw).isParticipating === isParticipating) {
      return { ...base, status: g.status, removedExclusionsCount: 0 };
    }

    const invalidation = await readInvalidationIfDrawn(tx, ref, g, confirmRedraw);
    const exSnap = !isParticipating ? await readMemberExclusions(tx, ref, actorUid) : null;
    const ts = Timestamp.fromDate(now);
    const status: Shared.GroupStatus = invalidation !== null ? 'REDRAW_REQUIRED' : g.status;
    tx.update(aRef, { isParticipating, updatedAt: ts });
    for (const doc of exSnap?.docs ?? []) tx.delete(doc.ref);
    tx.update(ref, { status, updatedAt: ts });
    if (invalidation !== null) applyDrawInvalidation(tx, ref, g.id, actorUid, invalidation, now);
    const removedExclusionsCount = exSnap?.docs.length ?? 0;
    const meta = { isParticipating, removedExclusionsCount };
    M.queueAuditEvent(tx, ref, g.id, 'ADMIN_PARTICIPATION_TOGGLED', actorUid, meta, now);
    return { ...base, status, removedExclusionsCount };
  });
}

export function updateMemberLabel<D extends Ref<D, Q>, Q extends Qry<D, Q>>(
  ctx: GroupRepoContext<D, Q>,
  input: Repo.UpdateMemberLabelRepoInput,
): Promise<Shared.GroupMember> {
  return runActiveAdminTx(ctx, input.groupId, input.actorUid, async (tx, ref, g) => {
    const mRef = ref.collection(C.members).doc(input.targetUid);
    const wRef = ref.collection(C.wishlists).doc(input.targetUid);
    const [mSnap, wSnap] = await Promise.all([tx.get(mRef), tx.get(wRef)]);
    const mRaw = snapData(mSnap);
    if (mRaw === undefined) throw Errors.notFoundError();
    const existing = M.parseStoredMember(mRaw);
    const hasWishlist = existing.isParticipating
      ? M.hasPublishedWishlistDoc(snapData(wSnap))
      : null;
    if (existing.adminLabel === input.adminLabel) return M.toGroupMember(existing, hasWishlist);

    const ts = Timestamp.fromDate(input.now);
    tx.update(mRef, { adminLabel: input.adminLabel, updatedAt: ts });
    const meta = { hasLabel: input.adminLabel !== null };
    M.queueAuditEvent(tx, ref, g.id, 'MEMBER_LABEL_UPDATED', input.actorUid, meta, input.now);
    return M.toGroupMember(
      {
        ...existing,
        adminLabel: input.adminLabel,
        updatedAt: input.now.toISOString(),
      },
      hasWishlist,
    );
  });
}
