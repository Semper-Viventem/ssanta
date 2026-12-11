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
}

const notImplemented = (): Promise<never> => Promise.reject(new Error('Not implemented in PR 3'));
const isDrawn = (m: GroupMeta) =>
  m.status === 'DRAWN' || (m.status === 'ARCHIVED' && m.preArchiveStatus === 'DRAWN');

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

  public findInvitePreviewByTokenHash = notImplemented;
  public joinGroupByTokenHash = notImplemented;
  public getGroupInviteRecord = notImplemented;
  public rotateGroupInvite = notImplemented;
  public revokeGroupInvite = notImplemented;
  public updateGroupInviteEnabled = notImplemented;
  public leaveGroup = notImplemented;
  public removeMember = notImplemented;
  public updateAdminParticipation = notImplemented;
}
