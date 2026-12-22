import * as Shared from '@ssanta/shared';
import { computeWishlistReminderMeta } from '../../src/adapters/firestore-group-mappers.js';
import * as Errors from '../../src/application/app-error.js';
import type * as Repo from '../../src/ports/group-repository.js';

type GroupMeta = Omit<
  Shared.GroupDetail,
  | 'currentUser'
  | 'members'
  | 'participatingCount'
  | 'activeDrawRound'
  | 'invite'
  | 'wishlistReminder'
>;

export interface FakeGroupRecord {
  meta: GroupMeta;
  adminUid: string;
  inviteEnabled: boolean;
  inviteTokenHash: string | null;
  inviteTokenCiphertext: string | null;
  inviteCodeHash: string | null;
  inviteCodeCiphertext: string | null;
  inviteEmailCount: number;
  wishlistReminderLastSentAt: string | null;
  wishlistReadyUids: Set<string>;
  activeDrawRound: Shared.ActiveDrawRound | null;
  members: Map<string, Shared.GroupMember>;
  exclusions: Array<readonly [string, string]>;
}

const ok = <T>(v: T): Promise<T> => Promise.resolve(v);
const isDrawn = (m: GroupMeta) =>
  m.status === 'DRAWN' || (m.status === 'ARCHIVED' && m.preArchiveStatus === 'DRAWN');
const countParticipating = (g: FakeGroupRecord) =>
  [...g.members.values()].filter((m) => m.isParticipating).length;
const purgeMemberExclusions = (g: FakeGroupRecord, uid: string): number => {
  const before = g.exclusions.length;
  g.exclusions = g.exclusions.filter(([a, b]) => a !== uid && b !== uid);
  return before - g.exclusions.length;
};

function toDetail(g: FakeGroupRecord, c: Shared.GroupMember, now: Date): Shared.GroupDetail {
  const isAdmin = c.role === 'ADMIN';
  const members = [...g.members.values()]
    .sort((a, b) =>
      a.role !== b.role ? (a.role === 'ADMIN' ? -1 : 1) : a.joinedAt.localeCompare(b.joinedAt),
    )
    .map((m) => ({
      ...m,
      hasWishlist: !isAdmin || !m.isParticipating ? null : g.wishlistReadyUids.has(m.uid),
    }));
  const invite = isAdmin
    ? {
        inviteEnabled: g.inviteEnabled,
        hasActiveToken: g.inviteTokenHash !== null,
        inviteEmailCount: g.inviteEmailCount,
        inviteEmailCap: Shared.MAX_INVITE_EMAILS_PER_GROUP,
      }
    : null;
  const wishlistReminder = isAdmin
    ? computeWishlistReminderMeta(g.wishlistReminderLastSentAt, now)
    : null;
  return {
    ...g.meta,
    currentUser: { uid: c.uid, role: c.role, isParticipating: c.isParticipating },
    members,
    participatingCount: members.filter((m) => m.isParticipating).length,
    activeDrawRound: isDrawn(g.meta) ? g.activeDrawRound : null,
    invite,
    wishlistReminder,
  };
}

export class InMemoryGroupRepository implements Repo.GroupRepository {
  public readonly groups = new Map<string, FakeGroupRecord>();
  public readonly tokenIndex = new Map<string, string>();
  public readonly codeIndex = new Map<string, string>();
  public callCount = 0;

  public seedMember(groupId: string, member: Shared.GroupMember): void {
    this.groups.get(groupId)?.members.set(member.uid, member);
  }

  public seedWishlistReady(groupId: string, uid: string, ready = true): void {
    const g = this.groups.get(groupId);
    if (!g) return;
    if (ready) g.wishlistReadyUids.add(uid);
    else g.wishlistReadyUids.delete(uid);
  }

  public seedWishlistReminderLastSentAt(groupId: string, iso: string | null): void {
    const g = this.groups.get(groupId);
    if (g) g.wishlistReminderLastSentAt = iso;
  }

  public seedExclusion(groupId: string, uidA: string, uidB: string): void {
    this.groups.get(groupId)?.exclusions.push([uidA, uidB]);
  }

  public seedDrawRound(groupId: string, round: Shared.ActiveDrawRound): void {
    const g = this.groups.get(groupId);
    if (!g) return;
    Object.assign(g.meta, { status: 'DRAWN', preArchiveStatus: null });
    Object.assign(g, { inviteEnabled: false, activeDrawRound: round });
  }

  private requireAdmin(id: string, actorUid: string): FakeGroupRecord {
    const g = this.groups.get(id);
    if (!g) throw Errors.notFoundError();
    if (g.adminUid !== actorUid) throw Errors.forbiddenError();
    return g;
  }

  public listUserGroups(uid: string): Promise<readonly Shared.GroupSummary[]> {
    this.callCount += 1;
    const rows = [...this.groups.values()]
      .filter((g) => g.members.has(uid))
      .sort((a, b) => b.members.get(uid)!.joinedAt.localeCompare(a.members.get(uid)!.joinedAt))
      .map((g): Shared.GroupSummary => {
        const { role, isParticipating } = g.members.get(uid)!;
        const { id, name, status, exchangeDate, budgetAmount, budgetCurrency } = g.meta;
        return {
          id,
          name,
          status,
          role,
          isParticipating,
          memberCount: g.members.size,
          exchangeDate,
          budgetAmount,
          budgetCurrency,
          hasActiveAssignment: isParticipating && isDrawn(g.meta),
        };
      });
    return Promise.resolve(rows);
  }

  public findGroupDetail(
    id: string,
    callerUid: string,
    now: Date = new Date(),
  ): Promise<Repo.FindGroupDetailResult> {
    this.callCount += 1;
    const g = this.groups.get(id);
    if (!g) return Promise.resolve({ kind: 'not-found' });
    const caller = g.members.get(callerUid);
    return Promise.resolve(
      caller ? { kind: 'ok', detail: toDetail(g, caller, now) } : { kind: 'forbidden' },
    );
  }

  public createGroup(i: Repo.CreateGroupRecordInput): Promise<Shared.GroupDetail> {
    this.callCount += 1;
    const creds = this.allocateInvite(i.generateInvite, null);
    const now = i.now.toISOString();
    const admin: Shared.GroupMember = {
      ...i.admin,
      adminLabel: null,
      role: 'ADMIN',
      isParticipating: i.isParticipating,
      hasWishlist: null,
      joinedAt: now,
    };
    const record: FakeGroupRecord = {
      meta: {
        id: i.groupId,
        name: i.name,
        description: i.description,
        status: 'OPEN',
        preArchiveStatus: null,
        budgetAmount: i.budgetAmount,
        budgetCurrency: i.budgetCurrency,
        exchangeDate: i.exchangeDate,
        createdAt: now,
        updatedAt: now,
      },
      adminUid: i.admin.uid,
      inviteEnabled: true,
      inviteTokenHash: creds.tokenHash,
      inviteTokenCiphertext: creds.tokenCiphertext,
      inviteCodeHash: creds.codeHash,
      inviteCodeCiphertext: creds.codeCiphertext,
      inviteEmailCount: 0,
      wishlistReminderLastSentAt: null,
      wishlistReadyUids: new Set(),
      activeDrawRound: null,
      members: new Map([[admin.uid, admin]]),
      exclusions: [],
    };
    this.groups.set(i.groupId, record);
    this.tokenIndex.set(creds.tokenHash, i.groupId);
    this.codeIndex.set(creds.codeHash, i.groupId);
    return Promise.resolve(toDetail(record, admin, i.now));
  }

  public updateGroup(
    id: string,
    actorUid: string,
    patch: Repo.UpdateGroupRecordPatch,
    now: Date,
  ): Promise<Shared.GroupDetail> {
    this.callCount += 1;
    const g = this.requireAdmin(id, actorUid);
    if (g.meta.status === 'ARCHIVED') throw Errors.groupArchivedError();
    const budgetAmount =
      patch.budgetAmount !== undefined ? patch.budgetAmount : g.meta.budgetAmount;
    const budgetCurrency =
      patch.budgetCurrency !== undefined ? patch.budgetCurrency : g.meta.budgetCurrency;
    if (!Shared.validateBudgetPair(budgetAmount, budgetCurrency)) {
      throw Errors.validationError('errors.budgetPairInvalid', {
        fields: [{ path: 'budgetAmount', messageKey: 'errors.budgetPairInvalid' }],
      });
    }
    Object.assign(g.meta, patch, { budgetAmount, budgetCurrency, updatedAt: now.toISOString() });
    return Promise.resolve(toDetail(g, g.members.get(actorUid)!, now));
  }

  public archiveGroup(id: string, actorUid: string, now: Date) {
    this.callCount += 1;
    const g = this.requireAdmin(id, actorUid);
    if (g.meta.status === 'ARCHIVED') throw Errors.groupArchivedError();
    const preArchiveStatus: Shared.PreArchiveGroupStatus = g.meta.status;
    const updatedAt = now.toISOString();
    Object.assign(g.meta, { status: 'ARCHIVED', preArchiveStatus, updatedAt });
    return Promise.resolve({ id, status: 'ARCHIVED' as const, preArchiveStatus, updatedAt });
  }

  public unarchiveGroup(id: string, actorUid: string, now: Date) {
    this.callCount += 1;
    const g = this.requireAdmin(id, actorUid);
    if (g.meta.status !== 'ARCHIVED' || !g.meta.preArchiveStatus) throw Errors.conflictError();
    const status = g.meta.preArchiveStatus;
    const updatedAt = now.toISOString();
    Object.assign(g.meta, { status, preArchiveStatus: null, updatedAt });
    return Promise.resolve({ id, status, preArchiveStatus: null, updatedAt });
  }

  public deleteGroup(id: string, actorUid: string): Promise<void> {
    this.callCount += 1;
    const g = this.requireAdmin(id, actorUid);
    if (g.inviteTokenHash !== null) this.tokenIndex.delete(g.inviteTokenHash);
    if (g.inviteCodeHash !== null) this.codeIndex.delete(g.inviteCodeHash);
    this.groups.delete(id);
    return Promise.resolve();
  }

  private mutable(id: string, uid: string): FakeGroupRecord {
    const g = this.requireAdmin(id, uid);
    if (g.meta.status === 'ARCHIVED') throw Errors.groupArchivedError();
    return g;
  }
  private allocateInvite(
    generate: () => Repo.GeneratedInviteCredentials,
    disallowedCodeHash: string | null,
  ): Repo.GeneratedInviteCredentials {
    for (let attempt = 0; attempt < Shared.MAX_INVITE_CODE_GENERATION_ATTEMPTS; attempt += 1) {
      const next = generate();
      if (next.codeHash !== disallowedCodeHash && !this.codeIndex.has(next.codeHash)) {
        return next;
      }
    }
    throw new Error('Failed to allocate unique invite code');
  }
  private setInvite(g: FakeGroupRecord, creds: Repo.GeneratedInviteCredentials | null): void {
    if (g.inviteTokenHash !== null) this.tokenIndex.delete(g.inviteTokenHash);
    if (g.inviteCodeHash !== null) this.codeIndex.delete(g.inviteCodeHash);
    g.inviteTokenHash = creds?.tokenHash ?? null;
    g.inviteTokenCiphertext = creds?.tokenCiphertext ?? null;
    g.inviteCodeHash = creds?.codeHash ?? null;
    g.inviteCodeCiphertext = creds?.codeCiphertext ?? null;
    if (creds) {
      this.tokenIndex.set(creds.tokenHash, g.meta.id);
      this.codeIndex.set(creds.codeHash, g.meta.id);
    }
  }
  private postDraw(g: FakeGroupRecord, confirm: boolean, now: Date): Shared.GroupStatus {
    const status = g.meta.status === 'DRAWN' ? 'REDRAW_REQUIRED' : g.meta.status;
    if (g.meta.status === 'DRAWN' && !confirm)
      throw Errors.conflictError('errors.redrawConfirmationRequired');
    g.meta = { ...g.meta, status, updatedAt: now.toISOString() };
    return status;
  }

  private previewByGroup(g: FakeGroupRecord | undefined, uid: string) {
    if (!g) return ok(null);
    const alreadyMember = g.members.has(uid);
    const open = g.meta.status === 'OPEN' || g.meta.status === 'REDRAW_REQUIRED';
    const { id: groupId, createdAt: _c, updatedAt: _u, preArchiveStatus: _p, ...rest } = g.meta;
    void [_c, _u, _p];
    const organizerDisplayName = g.members.get(g.adminUid)?.displayName ?? '';
    const canJoin =
      !alreadyMember && g.inviteEnabled && open && g.members.size < Shared.MAX_GROUP_MEMBERS;
    const info = { organizerDisplayName, inviteEnabled: g.inviteEnabled, alreadyMember, canJoin };
    return ok({ groupId, ...rest, ...info });
  }
  private joinByGroup(
    g: FakeGroupRecord | undefined,
    m: Repo.MemberSnapshotInput,
    now: Date,
    notFoundKey: Shared.I18nMessageKey,
  ) {
    if (!g) throw Errors.notFoundError(notFoundKey);
    const groupId = g.meta.id;
    if (g.members.has(m.uid)) return ok({ groupId, joined: false, alreadyMember: true });
    if (g.meta.status === 'ARCHIVED') throw Errors.groupArchivedError();
    if (!g.inviteEnabled || g.meta.status === 'DRAWN') throw Errors.inviteDisabledError();
    if (g.members.size >= Shared.MAX_GROUP_MEMBERS) throw Errors.conflictError('errors.groupFull');
    const joinedAt = now.toISOString();
    g.meta = { ...g.meta, updatedAt: joinedAt };
    g.members.set(m.uid, {
      ...m,
      adminLabel: null,
      role: 'MEMBER',
      isParticipating: true,
      hasWishlist: null,
      joinedAt,
    });
    return ok({ groupId, joined: true, alreadyMember: false });
  }

  private lookup(index: Map<string, string>, hash: string, match: (g: FakeGroupRecord) => boolean) {
    this.callCount += 1;
    const g = this.groups.get(index.get(hash) ?? '');
    return g && match(g) ? g : undefined;
  }
  public findInvitePreviewByTokenHash(hash: string, uid: string) {
    return this.previewByGroup(
      this.lookup(this.tokenIndex, hash, (g) => g.inviteTokenHash === hash),
      uid,
    );
  }
  public joinGroupByTokenHash(hash: string, m: Repo.MemberSnapshotInput, now: Date) {
    const g = this.lookup(this.tokenIndex, hash, (x) => x.inviteTokenHash === hash);
    return this.joinByGroup(g, m, now, 'errors.notFound');
  }
  public findInvitePreviewByCodeHash(hash: string, uid: string) {
    return this.previewByGroup(
      this.lookup(this.codeIndex, hash, (g) => g.inviteCodeHash === hash),
      uid,
    );
  }
  public joinGroupByCodeHash(hash: string, m: Repo.MemberSnapshotInput, now: Date) {
    const g = this.lookup(this.codeIndex, hash, (x) => x.inviteCodeHash === hash);
    return this.joinByGroup(g, m, now, 'errors.invalidInvite');
  }
  public getGroupInviteRecord(id: string, uid: string) {
    this.callCount += 1;
    const r = this.requireAdmin(id, uid);
    const creds = {
      inviteTokenCiphertext: r.inviteTokenCiphertext,
      inviteCodeCiphertext: r.inviteCodeCiphertext,
    };
    const meta = {
      groupId: r.meta.id,
      inviteEnabled: r.inviteEnabled,
      inviteEmailCount: r.inviteEmailCount,
      inviteEmailCap: Shared.MAX_INVITE_EMAILS_PER_GROUP,
    };
    return ok({ ...meta, ...creds });
  }
  public rotateGroupInvite(
    id: string,
    uid: string,
    gen: () => Repo.GeneratedInviteCredentials,
    now: Date,
  ) {
    this.callCount += 1;
    const g = this.mutable(id, uid);
    this.setInvite(g, this.allocateInvite(gen, g.inviteCodeHash));
    const rotatedAt = now.toISOString();
    g.meta = { ...g.meta, updatedAt: rotatedAt };
    return ok({ inviteEnabled: g.inviteEnabled, rotatedAt });
  }
  public revokeGroupInvite(id: string, uid: string, now: Date) {
    this.callCount += 1;
    const g = this.mutable(id, uid);
    this.setInvite(g, null);
    g.inviteEnabled = false;
    g.meta = { ...g.meta, updatedAt: now.toISOString() };
    const off = { inviteEnabled: false as const, hasActiveToken: false as const };
    return ok({ groupId: g.meta.id, ...off });
  }
  public updateGroupInviteEnabled(
    id: string,
    uid: string,
    i: Repo.UpdateInviteEnabledInput,
    gen: () => Repo.GeneratedInviteCredentials,
    now: Date,
  ) {
    this.callCount += 1;
    const g = this.mutable(id, uid);
    const status = i.inviteEnabled ? this.postDraw(g, i.confirmRedrawRequired, now) : g.meta.status;
    if (!i.inviteEnabled) g.meta = { ...g.meta, updatedAt: now.toISOString() };
    const generatedFreshToken = i.inviteEnabled && g.inviteTokenHash === null;
    if (generatedFreshToken) this.setInvite(g, this.allocateInvite(gen, null));
    g.inviteEnabled = i.inviteEnabled;
    const base = { groupId: g.meta.id, status, inviteEnabled: g.inviteEnabled };
    return ok({ ...base, hasActiveToken: g.inviteTokenHash !== null, generatedFreshToken });
  }
  public leaveGroup(id: string, uid: string, now: Date): Promise<void> {
    this.callCount += 1;
    const g = this.groups.get(id);
    if (!g) throw Errors.notFoundError();
    const m = g.members.get(uid);
    if (!m) throw Errors.forbiddenError();
    if (m.role === 'ADMIN') throw Errors.conflictError('errors.adminCannotLeave');
    if (g.meta.status === 'ARCHIVED') throw Errors.groupArchivedError();
    if (g.meta.status !== 'OPEN') throw Errors.conflictError('errors.cannotLeaveAfterDraw');
    g.members.delete(uid);
    purgeMemberExclusions(g, uid);
    g.meta = { ...g.meta, updatedAt: now.toISOString() };
    return ok(undefined);
  }
  public removeMember(id: string, uid: string, targetUid: string, confirm: boolean, now: Date) {
    this.callCount += 1;
    const g = this.mutable(id, uid);
    if (targetUid === uid) throw Errors.validationError('errors.cannotRemoveAdmin');
    if (!g.members.has(targetUid)) throw Errors.notFoundError();
    const status = this.postDraw(g, confirm, now);
    g.members.delete(targetUid);
    const removedExclusionsCount = purgeMemberExclusions(g, targetUid);
    const base = { groupId: g.meta.id, removedUid: targetUid, status };
    return ok({ ...base, participatingCount: countParticipating(g), removedExclusionsCount });
  }
  public updateAdminParticipation(
    id: string,
    uid: string,
    isParticipating: boolean,
    confirm: boolean,
    now: Date,
  ) {
    this.callCount += 1;
    const g = this.mutable(id, uid);
    const admin = g.members.get(uid)!;
    const changed = admin.isParticipating !== isParticipating;
    const status = changed ? this.postDraw(g, confirm, now) : g.meta.status;
    if (changed) g.members.set(uid, { ...admin, isParticipating });
    const removedExclusionsCount = changed && !isParticipating ? purgeMemberExclusions(g, uid) : 0;
    const base = { groupId: g.meta.id, status, isParticipating };
    return ok({ ...base, participatingCount: countParticipating(g), removedExclusionsCount });
  }
  public updateMemberLabel(input: Repo.UpdateMemberLabelRepoInput): Promise<Shared.GroupMember> {
    this.callCount += 1;
    const g = this.mutable(input.groupId, input.actorUid);
    const existing = g.members.get(input.targetUid);
    if (!existing) throw Errors.notFoundError();
    const hasWishlist = existing.isParticipating ? g.wishlistReadyUids.has(existing.uid) : null;
    if (existing.adminLabel === input.adminLabel) return ok({ ...existing, hasWishlist });
    const updated: Shared.GroupMember = {
      ...existing,
      adminLabel: input.adminLabel,
      hasWishlist,
    };
    g.members.set(input.targetUid, updated);
    return ok(updated);
  }
}
