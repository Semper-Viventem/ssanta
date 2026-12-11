import * as Shared from '@ssanta/shared';
import * as Errors from '../../src/application/app-error.js';
import type * as Repo from '../../src/ports/group-repository.js';

type GroupMeta = Omit<
  Shared.GroupDetail,
  'currentUser' | 'members' | 'participatingCount' | 'activeDrawRound' | 'invite'
>;

export interface FakeGroupRecord {
  meta: GroupMeta;
  adminUid: string;
  inviteEnabled: boolean;
  inviteTokenHash: string | null;
  inviteTokenCiphertext: string | null;
  inviteEmailCount: number;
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

function toDetail(g: FakeGroupRecord, c: Shared.GroupMember): Shared.GroupDetail {
  const members = [...g.members.values()].sort((a, b) =>
    a.role !== b.role ? (a.role === 'ADMIN' ? -1 : 1) : a.joinedAt.localeCompare(b.joinedAt),
  );
  const invite =
    c.role === 'ADMIN'
      ? {
          inviteEnabled: g.inviteEnabled,
          hasActiveToken: g.inviteTokenHash !== null,
          inviteEmailCount: g.inviteEmailCount,
          inviteEmailCap: Shared.MAX_INVITE_EMAILS_PER_GROUP,
        }
      : null;
  return {
    ...g.meta,
    currentUser: { uid: c.uid, role: c.role, isParticipating: c.isParticipating },
    members,
    participatingCount: members.filter((m) => m.isParticipating).length,
    activeDrawRound: isDrawn(g.meta) ? g.activeDrawRound : null,
    invite,
  };
}

export class InMemoryGroupRepository implements Repo.GroupRepository {
  public readonly groups = new Map<string, FakeGroupRecord>();
  public readonly tokenIndex = new Map<string, string>();
  public callCount = 0;

  public seedMember(groupId: string, member: Shared.GroupMember): void {
    this.groups.get(groupId)?.members.set(member.uid, member);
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

  public findGroupDetail(id: string, callerUid: string): Promise<Repo.FindGroupDetailResult> {
    this.callCount += 1;
    const g = this.groups.get(id);
    if (!g) return Promise.resolve({ kind: 'not-found' });
    const caller = g.members.get(callerUid);
    return Promise.resolve(
      caller ? { kind: 'ok', detail: toDetail(g, caller) } : { kind: 'forbidden' },
    );
  }

  public createGroup(i: Repo.CreateGroupRecordInput): Promise<Shared.GroupDetail> {
    this.callCount += 1;
    const now = i.now.toISOString();
    const admin: Shared.GroupMember = {
      ...i.admin,
      role: 'ADMIN',
      isParticipating: i.isParticipating,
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
      inviteTokenHash: i.inviteToken.tokenHash,
      inviteTokenCiphertext: i.inviteToken.tokenCiphertext,
      inviteEmailCount: 0,
      activeDrawRound: null,
      members: new Map([[admin.uid, admin]]),
      exclusions: [],
    };
    this.groups.set(i.groupId, record);
    this.tokenIndex.set(i.inviteToken.tokenHash, i.groupId);
    return Promise.resolve(toDetail(record, admin));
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
    return Promise.resolve(toDetail(g, g.members.get(actorUid)!));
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
    this.groups.delete(id);
    return Promise.resolve();
  }

  private mutable(id: string, uid: string): FakeGroupRecord {
    const g = this.requireAdmin(id, uid);
    if (g.meta.status === 'ARCHIVED') throw Errors.groupArchivedError();
    return g;
  }
  private setToken(g: FakeGroupRecord, tok: Repo.GeneratedInviteToken | null): void {
    if (g.inviteTokenHash !== null) this.tokenIndex.delete(g.inviteTokenHash);
    g.inviteTokenHash = tok?.tokenHash ?? null;
    g.inviteTokenCiphertext = tok?.tokenCiphertext ?? null;
    if (tok) this.tokenIndex.set(tok.tokenHash, g.meta.id);
  }
  private postDraw(g: FakeGroupRecord, confirm: boolean, now: Date): Shared.GroupStatus {
    const status = g.meta.status === 'DRAWN' ? 'REDRAW_REQUIRED' : g.meta.status;
    if (g.meta.status === 'DRAWN' && !confirm)
      throw Errors.conflictError('errors.redrawConfirmationRequired');
    g.meta = { ...g.meta, status, updatedAt: now.toISOString() };
    return status;
  }

  public findInvitePreviewByTokenHash(hash: string, uid: string) {
    this.callCount += 1;
    const g = this.groups.get(this.tokenIndex.get(hash) ?? '');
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
  public joinGroupByTokenHash(hash: string, m: Repo.MemberSnapshotInput, now: Date) {
    this.callCount += 1;
    const g = this.groups.get(this.tokenIndex.get(hash) ?? '');
    if (!g) throw Errors.notFoundError();
    const groupId = g.meta.id;
    if (g.members.has(m.uid)) return ok({ groupId, joined: false, alreadyMember: true });
    if (g.meta.status === 'ARCHIVED') throw Errors.groupArchivedError();
    if (!g.inviteEnabled || g.meta.status === 'DRAWN') throw Errors.inviteDisabledError();
    if (g.members.size >= Shared.MAX_GROUP_MEMBERS) throw Errors.conflictError('errors.groupFull');
    const joinedAt = now.toISOString();
    g.meta = { ...g.meta, updatedAt: joinedAt };
    g.members.set(m.uid, { ...m, role: 'MEMBER', isParticipating: true, joinedAt });
    return ok({ groupId, joined: true, alreadyMember: false });
  }
  public getGroupInviteRecord(id: string, uid: string) {
    this.callCount += 1;
    const { meta, inviteEnabled, inviteTokenCiphertext, inviteEmailCount } = this.requireAdmin(
      id,
      uid,
    );
    const inviteEmailCap = Shared.MAX_INVITE_EMAILS_PER_GROUP;
    const a = { groupId: meta.id, inviteEnabled, inviteTokenCiphertext };
    return ok({ ...a, inviteEmailCount, inviteEmailCap });
  }
  public rotateGroupInvite(id: string, uid: string, next: Repo.GeneratedInviteToken, now: Date) {
    this.callCount += 1;
    const g = this.mutable(id, uid);
    this.setToken(g, next);
    const rotatedAt = now.toISOString();
    g.meta = { ...g.meta, updatedAt: rotatedAt };
    return ok({ inviteEnabled: g.inviteEnabled, rotatedAt });
  }
  public revokeGroupInvite(id: string, uid: string, now: Date) {
    this.callCount += 1;
    const g = this.mutable(id, uid);
    this.setToken(g, null);
    g.inviteEnabled = false;
    g.meta = { ...g.meta, updatedAt: now.toISOString() };
    const off = { inviteEnabled: false as const, hasActiveToken: false as const };
    return ok({ groupId: g.meta.id, ...off });
  }
  public updateGroupInviteEnabled(
    id: string,
    uid: string,
    i: Repo.UpdateInviteEnabledInput,
    gen: () => Repo.GeneratedInviteToken,
    now: Date,
  ) {
    this.callCount += 1;
    const g = this.mutable(id, uid);
    const status = i.inviteEnabled ? this.postDraw(g, i.confirmRedrawRequired, now) : g.meta.status;
    if (!i.inviteEnabled) g.meta = { ...g.meta, updatedAt: now.toISOString() };
    const generatedFreshToken = i.inviteEnabled && g.inviteTokenHash === null;
    if (generatedFreshToken) this.setToken(g, gen());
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
}
