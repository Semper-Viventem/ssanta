import * as Shared from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import * as Errors from '../application/app-error.js';
import { InviteCodeCollisionError } from '../ports/group-repository.js';
import type * as Repo from '../ports/group-repository.js';
import * as Ops from './firestore-group-invite-member-ops.js';
import * as M from './firestore-group-mappers.js';

const C = Shared.FIRESTORE_COLLECTIONS;
const INITIAL_COUNTS = { memberCount: 1, inviteEmailCount: 0, drawCount: 0 };
const INITIAL_FLAGS = {
  status: 'OPEN' as const,
  preArchiveStatus: null,
  inviteEnabled: true,
  activeDrawId: null,
  wishlistReminderLastSentAt: null,
};
export interface PurgeErrorLogger {
  error(payload: Record<string, unknown>, message: string): void;
}
const parseOptDraw = <D>(s: M.DocSnap<D> | null) =>
  s?.exists && s.data() !== undefined ? M.parseStoredDrawRound(s.data()) : null;
const collectPublishedWishlistUids = <D>(snap: M.QuerySnap<D>): ReadonlySet<string> =>
  new Set(snap.docs.filter((d) => M.hasPublishedWishlistDoc(d.data())).map((d) => d.id));
const pickDefinedPatch = (p: Repo.UpdateGroupRecordPatch): Partial<M.StoredGroupDocument> =>
  Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined));

export class FirestoreGroupRepository<D extends M.DocRefLike<D, Q>, Q extends M.QueryLike<D, Q>>
  implements Repo.GroupRepository
{
  public constructor(
    private readonly firestore: M.GroupFirestoreClient<D, Q>,
    private readonly logger?: PurgeErrorLogger,
  ) {}

  private groupRef = (id: string): D => this.firestore.collection(C.groups).doc(id);

  private runAdminTx<T>(
    groupId: string,
    actorUid: string,
    fn: (tx: M.TxLike<D, Q>, ref: D, group: M.StoredGroupDocument) => Promise<T>,
  ): Promise<T> {
    const ref = this.groupRef(groupId);
    return this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const raw = snap.exists ? snap.data() : undefined;
      if (raw === undefined) throw Errors.notFoundError();
      const group = M.parseStoredGroup(raw);
      if (group.adminUid !== actorUid) throw Errors.forbiddenError();
      return fn(tx, ref, group);
    });
  }

  public async listUserGroups(uid: string): Promise<readonly Shared.GroupSummary[]> {
    const q = this.firestore.collectionGroup(C.members).where('uid', '==', uid);
    const memberSnap = await q.orderBy('joinedAt', 'desc').get();
    if (memberSnap.empty || memberSnap.docs.length === 0) return [];

    const members = memberSnap.docs.map((doc) => M.parseStoredMember(doc.data()));
    const snaps = await this.firestore.getAll(...members.map((m) => this.groupRef(m.groupId)));
    const paired: Array<{ g: M.StoredGroupDocument; m: M.StoredMemberDocument }> = [];
    for (let i = 0; i < members.length; i += 1) {
      const raw = snaps[i]?.exists ? snaps[i]?.data() : undefined;
      if (raw !== undefined && members[i] !== undefined) {
        paired.push({ g: M.parseStoredGroup(raw), m: members[i]! });
      }
    }
    paired.sort((a, b) => M.compareLex(b.m.joinedAt, a.m.joinedAt) || M.compareLex(a.g.id, b.g.id));
    return paired.map(({ g, m }) => M.toGroupSummary(g, m));
  }

  public createGroup(i: Repo.CreateGroupRecordInput): Promise<Shared.GroupDetail> {
    const [ts, iso, ref] = [
      Timestamp.fromDate(i.now),
      i.now.toISOString(),
      this.groupRef(i.groupId),
    ];
    const { groupId: id, name, description, budgetAmount, budgetCurrency, exchangeDate } = i;
    const f = { id, name, description, budgetAmount, budgetCurrency, exchangeDate };
    const s = {
      displayNameSnapshot: i.admin.displayName,
      adminLabel: null,
      avatarUrlSnapshot: i.admin.avatarUrl,
    };
    const m = {
      role: 'ADMIN' as const,
      isParticipating: i.isParticipating,
      joinedAt: iso,
      updatedAt: iso,
    };
    const admin: M.StoredMemberDocument = { uid: i.admin.uid, groupId: id, ...s, ...m };
    const meta = { isParticipating: i.isParticipating };
    return Ops.runWithInviteCodeCollisionRetry(i.generateInvite, (getInvite) =>
      this.firestore.runTransaction(async (tx) => {
        const invite = getInvite();
        const codeRef = this.firestore.collection(C.inviteCodes).doc(invite.codeHash);
        if ((await tx.get(codeRef)).exists) throw new InviteCodeCollisionError();
        const creds = {
          adminUid: i.admin.uid,
          inviteTokenHash: invite.tokenHash,
          inviteTokenCiphertext: invite.tokenCiphertext,
          inviteCodeHash: invite.codeHash,
          inviteCodeCiphertext: invite.codeCiphertext,
        };
        const group: M.StoredGroupDocument = {
          ...INITIAL_COUNTS,
          ...INITIAL_FLAGS,
          ...f,
          ...creds,
          createdAt: iso,
          updatedAt: iso,
        };
        const tokRef = this.firestore.collection(C.inviteTokens).doc(invite.tokenHash);
        tx.set(ref, { ...group, createdAt: ts, updatedAt: ts });
        tx.set(ref.collection(C.members).doc(admin.uid), { ...admin, joinedAt: ts, updatedAt: ts });
        tx.set(tokRef, { groupId: id, active: true, createdAt: ts });
        tx.set(codeRef, { groupId: id, createdAt: ts });
        M.queueAuditEvent(tx, ref, id, 'GROUP_CREATED', admin.uid, meta, i.now);
        return M.toGroupDetail(group, admin, [admin], null, {
          wishlistReadyUids: new Set(),
          now: i.now,
        });
      }),
    );
  }

  public async findGroupDetail(
    groupId: string,
    uid: string,
    now: Date = new Date(),
  ): Promise<Repo.FindGroupDetailResult> {
    const ref = this.groupRef(groupId);
    const [gSnap, mSnap] = await Promise.all([ref.get(), ref.collection(C.members).doc(uid).get()]);
    if (!gSnap.exists || gSnap.data() === undefined) return { kind: 'not-found' };
    if (!mSnap.exists || mSnap.data() === undefined) return { kind: 'forbidden' };

    const [group, caller] = [M.parseStoredGroup(gSnap.data()), M.parseStoredMember(mSnap.data())];
    const drawId = M.isEffectivelyDrawn(group) ? group.activeDrawId : null;
    const isAdmin = caller.role === 'ADMIN';
    const [allSnap, drawSnap, wishlistsSnap] = await Promise.all([
      ref.collection(C.members).get(),
      drawId !== null ? ref.collection(C.draws).doc(drawId).get() : Promise.resolve(null),
      isAdmin ? ref.collection(C.wishlists).get() : Promise.resolve(null),
    ]);
    const members = allSnap.docs.map((doc) => M.parseStoredMember(doc.data()));
    const wishlistReadyUids =
      wishlistsSnap !== null ? collectPublishedWishlistUids(wishlistsSnap) : null;
    return {
      kind: 'ok',
      detail: M.toGroupDetail(group, caller, members, parseOptDraw(drawSnap), {
        wishlistReadyUids,
        now,
      }),
    };
  }

  public updateGroup(id: string, actorUid: string, patch: Repo.UpdateGroupRecordPatch, now: Date) {
    return this.runAdminTx(id, actorUid, async (tx, ref, group) => {
      if (group.status === 'ARCHIVED') throw Errors.groupArchivedError();
      const drawId = M.isEffectivelyDrawn(group) ? group.activeDrawId : null;
      const [allSnap, wishlistsSnap, drawSnap] = await Promise.all([
        tx.get(ref.collection(C.members)),
        tx.get(ref.collection(C.wishlists)),
        drawId !== null ? tx.get(ref.collection(C.draws).doc(drawId)) : Promise.resolve(null),
      ]);
      const members = allSnap.docs.map((doc) => M.parseStoredMember(doc.data()));
      const actor = members.find((m) => m.uid === actorUid);
      if (actor === undefined) throw Errors.forbiddenError();

      const defined = pickDefinedPatch(patch);
      const next: M.StoredGroupDocument = { ...group, ...defined, updatedAt: now.toISOString() };
      if (!Shared.validateBudgetPair(next.budgetAmount, next.budgetCurrency)) {
        const fields = [{ path: 'budgetAmount', messageKey: 'errors.budgetPairInvalid' }];
        throw Errors.validationError('errors.budgetPairInvalid', { fields });
      }
      tx.update(ref, { ...defined, updatedAt: Timestamp.fromDate(now) });
      return M.toGroupDetail(next, actor, members, parseOptDraw(drawSnap), {
        wishlistReadyUids: collectPublishedWishlistUids(wishlistsSnap),
        now,
      });
    });
  }

  public archiveGroup(id: string, actorUid: string, now: Date) {
    const [ts, updatedAt] = [Timestamp.fromDate(now), now.toISOString()];
    return this.runAdminTx(id, actorUid, async (tx, ref, group) => {
      if (group.status === 'ARCHIVED') throw Errors.groupArchivedError();
      const preArchiveStatus: Shared.PreArchiveGroupStatus = group.status;
      const dRef = ref.collection(C.wishlistDigests);
      const digests = group.activeDrawId
        ? await tx.get(
            dRef.where('drawId', '==', group.activeDrawId).where('status', '==', 'PENDING'),
          )
        : null;
      tx.update(ref, { status: 'ARCHIVED', preArchiveStatus, updatedAt: ts });
      for (const doc of digests?.docs ?? [])
        tx.update(doc.ref, { status: 'CANCELLED', updatedAt: ts });
      M.queueAuditEvent(tx, ref, id, 'GROUP_ARCHIVED', actorUid, { preArchiveStatus }, now);
      return { id, status: 'ARCHIVED' as const, preArchiveStatus, updatedAt };
    });
  }

  public unarchiveGroup(id: string, actorUid: string, now: Date) {
    const [ts, updatedAt] = [Timestamp.fromDate(now), now.toISOString()];
    return this.runAdminTx(id, actorUid, (tx, ref, group) => {
      if (group.status !== 'ARCHIVED' || group.preArchiveStatus === null)
        throw Errors.conflictError();
      const status = group.preArchiveStatus;
      tx.update(ref, { status, preArchiveStatus: null, updatedAt: ts });
      const meta = { restoredStatus: status };
      M.queueAuditEvent(tx, ref, id, 'GROUP_UNARCHIVED', actorUid, meta, now);
      return Promise.resolve({ id, status, preArchiveStatus: null, updatedAt });
    });
  }

  public async deleteGroup(groupId: string, actorUid: string): Promise<void> {
    await this.runAdminTx(groupId, actorUid, async (tx, ref, group) => {
      const membersSnap = await tx.get(ref.collection(C.members));
      if (group.inviteTokenHash !== null) {
        tx.delete(this.firestore.collection(C.inviteTokens).doc(group.inviteTokenHash));
      }
      if (group.inviteCodeHash !== null) {
        tx.delete(this.firestore.collection(C.inviteCodes).doc(group.inviteCodeHash));
      }
      for (const doc of membersSnap.docs) tx.delete(doc.ref);
      tx.delete(ref);
    });
    try {
      await this.firestore.recursiveDelete(this.groupRef(groupId));
    } catch (error: unknown) {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      this.logger?.error({ groupId, phase: 'purge', errorName }, 'Failed to purge subcollections');
    }
  }

  private opsCtx = (): Ops.GroupRepoContext<D, Q> => ({
    firestore: this.firestore,
    runAdminTx: (id, uid, fn) => this.runAdminTx(id, uid, fn),
  });

  public findInvitePreviewByTokenHash: Repo.GroupRepository['findInvitePreviewByTokenHash'] = (
    h,
    u,
  ) => Ops.findInvitePreviewByHash(this.opsCtx(), Ops.TOKEN_LOOKUP, h, u);

  public joinGroupByTokenHash: Repo.GroupRepository['joinGroupByTokenHash'] = (h, m, now) =>
    Ops.joinGroupByHash(this.opsCtx(), Ops.TOKEN_LOOKUP, h, m, now);

  public findInvitePreviewByCodeHash: Repo.GroupRepository['findInvitePreviewByCodeHash'] = (
    h,
    u,
  ) => Ops.findInvitePreviewByHash(this.opsCtx(), Ops.CODE_LOOKUP, h, u);

  public joinGroupByCodeHash: Repo.GroupRepository['joinGroupByCodeHash'] = (h, m, now) =>
    Ops.joinGroupByHash(this.opsCtx(), Ops.CODE_LOOKUP, h, m, now);

  public getGroupInviteRecord: Repo.GroupRepository['getGroupInviteRecord'] = (id, uid) =>
    Ops.getGroupInviteRecord(this.opsCtx(), id, uid);

  public rotateGroupInvite: Repo.GroupRepository['rotateGroupInvite'] = (id, uid, next, now) =>
    Ops.rotateGroupInvite(this.opsCtx(), id, uid, next, now);

  public revokeGroupInvite: Repo.GroupRepository['revokeGroupInvite'] = (id, uid, now) =>
    Ops.revokeGroupInvite(this.opsCtx(), id, uid, now);

  public updateGroupInviteEnabled: Repo.GroupRepository['updateGroupInviteEnabled'] = (
    id,
    uid,
    input,
    gen,
    now,
  ) => Ops.updateGroupInviteEnabled(this.opsCtx(), id, uid, input, gen, now);

  public leaveGroup: Repo.GroupRepository['leaveGroup'] = (id, uid, now) =>
    Ops.leaveGroup(this.opsCtx(), id, uid, now);

  public removeMember: Repo.GroupRepository['removeMember'] = (id, uid, target, confirm, now) =>
    Ops.removeMember(this.opsCtx(), id, uid, target, confirm, now);

  public updateAdminParticipation: Repo.GroupRepository['updateAdminParticipation'] = (
    id,
    uid,
    part,
    confirm,
    now,
  ) => Ops.updateAdminParticipation(this.opsCtx(), id, uid, part, confirm, now);

  public updateMemberLabel: Repo.GroupRepository['updateMemberLabel'] = (input) =>
    Ops.updateMemberLabel(this.opsCtx(), input);
}
