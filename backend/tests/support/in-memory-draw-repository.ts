import { randomUUID } from 'node:crypto';
import * as S from '@ssanta/shared';
import * as E from '../../src/application/app-error.js';
import type { DrawRepository } from '../../src/ports/draw-repository.js';
import type { FakeGroupRecord, InMemoryGroupRepository } from './in-memory-group-repository.js';

type MemExcl = S.ExclusionRule & { readonly key: string };
type MemAssign = S.SecretSantaAssignmentPair & { readonly qaThreadId: string };
type MemDraw = {
  drawId: string;
  roundNumber: number;
  status: S.DrawStatus;
  assignments: Map<string, MemAssign>;
};
export interface RecordedAuditEvent {
  readonly groupId: string;
  readonly type: S.AuditEventType;
  readonly actorUid: string;
  readonly metadata: Readonly<Record<string, string | number | boolean>>;
}

const ok = <T>(v: T) => Promise.resolve(v);
const compareCodePoints = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const isDrawn = (g: FakeGroupRecord) =>
  g.meta.status === 'DRAWN' ||
  (g.meta.status === 'ARCHIVED' && g.meta.preArchiveStatus === 'DRAWN');
const pub = ({ key: _k, ...rest }: MemExcl): S.ExclusionRule => (void _k, rest);
const sameUnordered = (a: S.ExclusionEdgeInput, b: S.ExclusionEdgeInput) =>
  (a.sourceUid === b.sourceUid && a.targetUid === b.targetUid) ||
  (a.sourceUid === b.targetUid && a.targetUid === b.sourceUid);
const overlaps = (list: readonly MemExcl[], n: S.NormalizedExclusionRule) =>
  list.some((r) => {
    const bi = r.direction === 'BIDIRECTIONAL' || n.direction === 'BIDIRECTIONAL';
    return r.key === n.canonicalPairKey || (sameUnordered(r, n) && bi);
  });

export class InMemoryDrawRepository implements DrawRepository {
  public readonly exclusionsByGroup = new Map<string, MemExcl[]>();
  public readonly drawsByGroup = new Map<string, MemDraw>();
  public readonly wishlists = new Map<string, S.GifteeWishlistSummary>();
  public readonly auditEvents: RecordedAuditEvent[] = [];
  public callCount = 0;
  public constructor(private readonly groupRepo: InMemoryGroupRepository) {}

  public seedWishlistSummary(gid: string, uid: string, s: S.GifteeWishlistSummary) {
    this.wishlists.set(`${gid}:${uid}`, s);
  }
  private admin(gid: string, uid: string, mutable = false) {
    this.callCount += 1;
    const g = this.groupRepo.groups.get(gid);
    if (!g) throw E.notFoundError();
    if (g.adminUid !== uid) throw E.forbiddenError();
    if (mutable && g.meta.status === 'ARCHIVED') throw E.groupArchivedError();
    return g;
  }
  private uids = (g: FakeGroupRecord) =>
    [...g.members.values()].filter((m) => m.isParticipating).map((m) => m.uid);
  private rules = (gid: string) =>
    this.exclusionsByGroup.get(gid) ?? this.exclusionsByGroup.set(gid, []).get(gid)!;
  private feas = (g: FakeGroupRecord, exclusions: readonly S.ExclusionEdgeInput[]) =>
    S.checkDrawFeasibility({ participantUids: this.uids(g), exclusions });
  private activeDraw(g: FakeGroupRecord) {
    const d = this.drawsByGroup.get(g.meta.id);
    if (!isDrawn(g) || !d || d.status !== 'ACTIVE')
      throw E.conflictError('errors.assignmentUnavailable');
    return d;
  }
  private runRound(
    g: FakeGroupRecord,
    actorUid: string,
    roundNumber: number,
    type: 'DRAW_EXECUTED' | 'REDRAW_EXECUTED',
    randomInt: S.RandomIntFn,
    now: Date,
  ): S.DrawRoundSummary {
    const participantUids = this.uids(g);
    const exclusions = this.rules(g.meta.id);
    const gen = S.generateSecretSantaAssignments({ participantUids, exclusions, randomInt });
    if (!gen.ok) {
      const f = gen.feasibility;
      throw f.reasonCode === 'MIN_PARTICIPANTS_NOT_MET'
        ? E.minParticipantsNotMetError(f.participatingCount)
        : E.drawInfeasibleError(f.diagnostic);
    }
    const prev = this.drawsByGroup.get(g.meta.id);
    if (prev) prev.status = 'SUPERSEDED';
    const [drawId, drawnAt] = [randomUUID(), now.toISOString()];
    const pairs = gen.assignments.map(
      (a) => [a.giverUid, { ...a, qaThreadId: randomUUID() }] as const,
    );
    const assignments = new Map(pairs);
    this.drawsByGroup.set(g.meta.id, { drawId, roundNumber, status: 'ACTIVE', assignments });
    g.meta = { ...g.meta, status: 'DRAWN', preArchiveStatus: null, updatedAt: drawnAt };
    Object.assign(g, { inviteEnabled: false, activeDrawRound: { drawId, roundNumber, drawnAt } });
    const meta = { drawId, roundNumber, participantCount: participantUids.length };
    this.auditEvents.push({ groupId: g.meta.id, type, actorUid, metadata: meta });
    const f = { status: 'DRAWN' as const, inviteEnabled: false as const };
    return { drawId, roundNumber, ...f, participatingCount: participantUids.length, drawnAt };
  }

  public listExclusions(gid: string, uid: string) {
    const g = this.admin(gid, uid);
    const exclusions = this.rules(gid).map(pub);
    return ok({ exclusions, feasibility: this.feas(g, exclusions) });
  }
  public createExclusion(gid: string, uid: string, i: S.CreateExclusionRequest, now: Date) {
    const g = this.admin(gid, uid, true);
    if (i.sourceUid === i.targetUid) throw E.validationError('errors.selfExclusionNotAllowed');
    const active = new Set(this.uids(g));
    if (!active.has(i.sourceUid) || !active.has(i.targetUid))
      throw E.validationError('errors.exclusionMemberInvalid');
    const list = this.rules(gid);
    if (list.length >= S.MAX_EXCLUSIONS_PER_GROUP)
      throw E.conflictError('errors.exclusionLimitReached');
    const n = S.normalizeExclusionRule(i.sourceUid, i.targetUid, i.direction);
    if (overlaps(list, n)) throw E.conflictError('errors.exclusionDuplicate');
    const { sourceUid, targetUid, direction, canonicalPairKey: key } = n;
    const r: MemExcl = {
      id: randomUUID(),
      sourceUid,
      targetUid,
      direction,
      key,
      createdAt: now.toISOString(),
    };
    list.push(r);
    return ok({ exclusion: pub(r), feasibility: this.feas(g, list) });
  }
  public deleteExclusion(gid: string, uid: string, id: string) {
    const g = this.admin(gid, uid, true);
    const list = this.rules(gid);
    const idx = list.findIndex((r) => r.id === id);
    if (idx === -1) throw E.notFoundError();
    list.splice(idx, 1);
    return ok({ deletedId: id, feasibility: this.feas(g, list) });
  }
  public executeDraw(gid: string, uid: string, rnd: S.RandomIntFn, now: Date) {
    const g = this.admin(gid, uid, true);
    if (g.meta.status !== 'OPEN') throw E.conflictError('errors.drawAlreadyRun');
    return ok(this.runRound(g, uid, 1, 'DRAW_EXECUTED', rnd, now));
  }
  public executeRedraw(gid: string, uid: string, rnd: S.RandomIntFn, now: Date) {
    const g = this.admin(gid, uid, true);
    if (g.meta.status !== 'DRAWN' && g.meta.status !== 'REDRAW_REQUIRED')
      throw E.conflictError('errors.drawNotRunYet');
    const round = (this.drawsByGroup.get(gid)?.roundNumber ?? 0) + 1;
    return ok(this.runRound(g, uid, round, 'REDRAW_EXECUTED', rnd, now));
  }
  public getMyAssignment(gid: string, callerUid: string) {
    this.callCount += 1;
    const g = this.groupRepo.groups.get(gid);
    if (!g) throw E.notFoundError();
    const caller = g.members.get(callerUid);
    if (!caller) throw E.forbiddenError();
    if (!caller.isParticipating) throw E.notFoundError();
    const { drawId, roundNumber, assignments } = this.activeDraw(g);
    const a = assignments.get(callerUid);
    const gf = a ? g.members.get(a.receiverUid) : undefined;
    if (!a || !gf) throw E.notFoundError();
    const giftee = {
      uid: gf.uid,
      displayName: gf.displayName,
      adminLabel: gf.adminLabel,
      avatarUrl: gf.avatarUrl,
    };
    const w = this.wishlists.get(`${gid}:${gf.uid}`) ?? null;
    return ok({ drawId, roundNumber, giftee, gifteeWishlistSummary: w, qaThreadId: a.qaThreadId });
  }
  public discloseMatchGraph(gid: string, uid: string, confirmed: boolean) {
    const g = this.admin(gid, uid);
    if (!confirmed) throw E.spoilerConfirmationRequiredError();
    const { drawId, roundNumber, assignments } = this.activeDraw(g);
    const m = (id: string) => {
      const member = g.members.get(id)!;
      return { uid: id, displayName: member.displayName, adminLabel: member.adminLabel };
    };
    const pairs = [...assignments.values()]
      .map((a) => ({ giver: m(a.giverUid), receiver: m(a.receiverUid) }))
      .sort(
        (a, b) =>
          compareCodePoints(
            S.formatMemberDisplayName(a.giver.displayName, a.giver.adminLabel),
            S.formatMemberDisplayName(b.giver.displayName, b.giver.adminLabel),
          ) || compareCodePoints(a.giver.uid, b.giver.uid),
      );
    const meta = { drawId, roundNumber };
    this.auditEvents.push({
      groupId: gid,
      type: 'MATCH_GRAPH_DISCLOSED',
      actorUid: uid,
      metadata: meta,
    });
    return ok({ drawId, roundNumber, pairs });
  }
}
