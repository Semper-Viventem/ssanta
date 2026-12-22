import { randomUUID } from 'node:crypto';
import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import * as E from '../application/app-error.js';
import type { DrawRepository } from '../ports/draw-repository.js';
import * as DM from './firestore-draw-mappers.js';
import * as M from './firestore-group-mappers.js';

const C = S.FIRESTORE_COLLECTIONS;
const INITIAL_DRAW_ROUND_NUMBER = 1;
const snapData = <D>(s: M.DocSnap<D>) => (s.exists ? s.data() : undefined);
const partUids = (docs: ReadonlyArray<M.DocSnap<unknown>>) =>
  docs
    .map((d) => M.parseStoredMember(d.data()))
    .filter((m) => m.isParticipating)
    .map((m) => m.uid);

interface WriteRoundInput {
  readonly groupId: string;
  readonly actorUid: string;
  readonly roundNumber: number;
  readonly assignments: readonly S.SecretSantaAssignmentPair[];
  readonly auditType: Extract<S.AuditEventType, 'DRAW_EXECUTED' | 'REDRAW_EXECUTED'>;
  readonly now: Date;
}

function writeDrawRound<D extends M.DocRefLike<D, Q>, Q extends M.QueryLike<D, Q>>(
  tx: M.TxLike<D, Q>,
  groupRef: D,
  i: WriteRoundInput,
): S.DrawRoundSummary {
  const [drawId, ts, n] = [randomUUID(), Timestamp.fromDate(i.now), i.assignments.length];
  const drawRef = groupRef.collection(C.draws).doc(drawId);
  const [assignCol, threadCol] = [
    drawRef.collection(C.assignments),
    groupRef.collection(C.qaThreads),
  ];
  const base = { id: drawId, groupId: i.groupId, roundNumber: i.roundNumber, status: 'ACTIVE' };
  const meta = { participantCount: n, createdByUid: i.actorUid, createdAt: ts };
  tx.set(drawRef, { ...base, ...meta, invalidatedAt: null, supersededAt: null });
  for (const { giverUid, receiverUid } of i.assignments) {
    const qaThreadId = randomUUID();
    tx.set(assignCol.doc(giverUid), { giverUid, receiverUid, drawId, qaThreadId, createdAt: ts });
    const t = {
      id: qaThreadId,
      groupId: i.groupId,
      drawId,
      santaUid: giverUid,
      gifteeUid: receiverUid,
    };
    tx.set(threadCol.doc(qaThreadId), {
      ...t,
      status: 'ACTIVE',
      lastMessageAt: null,
      createdAt: ts,
    });
  }
  const gPatch = {
    status: 'DRAWN',
    activeDrawId: drawId,
    drawCount: i.roundNumber,
    inviteEnabled: false,
  };
  tx.update(groupRef, { ...gPatch, updatedAt: ts });
  const auditMeta = { drawId, roundNumber: i.roundNumber, participantCount: n };
  M.queueAuditEvent(tx, groupRef, i.groupId, i.auditType, i.actorUid, auditMeta, i.now);
  const f = { status: 'DRAWN' as const, inviteEnabled: false as const };
  return {
    drawId,
    roundNumber: i.roundNumber,
    ...f,
    participatingCount: n,
    drawnAt: i.now.toISOString(),
  };
}

export class FirestoreDrawRepository<
  D extends M.DocRefLike<D, Q>,
  Q extends M.QueryLike<D, Q>,
> implements DrawRepository {
  public constructor(private readonly firestore: M.GroupFirestoreClient<D, Q>) {}

  private groupRef = (id: string): D => this.firestore.collection(C.groups).doc(id);

  private runAdminTx<T>(
    gid: string,
    uid: string,
    fn: (tx: M.TxLike<D, Q>, ref: D, g: M.StoredGroupDocument) => Promise<T>,
    mutable = false,
  ): Promise<T> {
    const ref = this.groupRef(gid);
    return this.firestore.runTransaction(async (tx) => {
      const raw = snapData(await tx.get(ref));
      if (raw === undefined) throw E.notFoundError();
      const g = M.parseStoredGroup(raw);
      if (g.adminUid !== uid) throw E.forbiddenError();
      if (mutable && g.status === 'ARCHIVED') throw E.groupArchivedError();
      return fn(tx, ref, g);
    });
  }

  private async readRosterAndRules(tx: M.TxLike<D, Q>, ref: D) {
    const [mSnap, eSnap] = await Promise.all([
      tx.get(ref.collection(C.members)),
      tx.get(ref.collection(C.exclusions)),
    ]);
    return {
      participantUids: partUids(mSnap.docs),
      exclusions: eSnap.docs.map((d) => DM.parseStoredExclusion(d.data())),
      exclusionDocs: eSnap.docs,
    };
  }

  public async listExclusions(groupId: string, actorUid: string) {
    const ref = this.groupRef(groupId);
    const raw = snapData(await ref.get());
    if (raw === undefined) throw E.notFoundError();
    if (M.parseStoredGroup(raw).adminUid !== actorUid) throw E.forbiddenError();
    const [mSnap, eSnap] = await Promise.all([
      ref.collection(C.members).get(),
      ref.collection(C.exclusions).get(),
    ]);
    const participantUids = partUids(mSnap.docs);
    const rawEx = eSnap.docs.map((d) => DM.parseStoredExclusion(d.data()));
    const exclusions = DM.sortExclusionRules(rawEx);
    return { exclusions, feasibility: S.checkDrawFeasibility({ participantUids, exclusions }) };
  }

  public createExclusion(gid: string, uid: string, i: S.CreateExclusionRequest, now: Date) {
    return this.runAdminTx(
      gid,
      uid,
      async (tx, ref) => {
        if (i.sourceUid === i.targetUid) throw E.validationError('errors.selfExclusionNotAllowed');
        const { participantUids, exclusions: existing } = await this.readRosterAndRules(tx, ref);
        const active = new Set(participantUids);
        if (!active.has(i.sourceUid) || !active.has(i.targetUid))
          throw E.validationError('errors.exclusionMemberInvalid');
        if (existing.length >= S.MAX_EXCLUSIONS_PER_GROUP)
          throw E.conflictError('errors.exclusionLimitReached');
        const n = S.normalizeExclusionRule(i.sourceUid, i.targetUid, i.direction);
        if (DM.hasOverlappingExclusion(existing, n))
          throw E.conflictError('errors.exclusionDuplicate');
        const [id, createdAt] = [randomUUID(), now.toISOString()];
        const doc = {
          id,
          ...n,
          participantUids: [n.sourceUid, n.targetUid],
          createdByUid: uid,
          createdAt: Timestamp.fromDate(now),
        };
        tx.set(ref.collection(C.exclusions).doc(id), doc);
        const { sourceUid, targetUid, direction } = n;
        const exclusion: S.ExclusionRule = { id, sourceUid, targetUid, direction, createdAt };
        const all = [...existing.map(DM.toExclusionRule), exclusion];
        const feasibility = S.checkDrawFeasibility({ participantUids, exclusions: all });
        return { exclusion, feasibility };
      },
      true,
    );
  }

  public deleteExclusion(gid: string, uid: string, exclusionId: string) {
    return this.runAdminTx(
      gid,
      uid,
      async (tx, ref) => {
        const { participantUids, exclusions, exclusionDocs } = await this.readRosterAndRules(
          tx,
          ref,
        );
        const target = exclusionDocs.find((d) => d.id === exclusionId);
        if (target === undefined) throw E.notFoundError();
        const remaining = exclusions.filter((e) => e.id !== exclusionId).map(DM.toExclusionRule);
        tx.delete(target.ref);
        const feasibility = S.checkDrawFeasibility({ participantUids, exclusions: remaining });
        return { deletedId: exclusionId, feasibility };
      },
      true,
    );
  }

  public executeDraw(gid: string, uid: string, randomInt: S.RandomIntFn, now: Date) {
    return this.runAdminTx(
      gid,
      uid,
      async (tx, ref, g) => {
        if (g.status !== 'OPEN') throw E.conflictError('errors.drawAlreadyRun');
        const { participantUids, exclusions } = await this.readRosterAndRules(tx, ref);
        const gen = S.generateSecretSantaAssignments({ participantUids, exclusions, randomInt });
        if (!gen.ok) throw DM.toFeasibilityAppError(gen.feasibility);
        return writeDrawRound(tx, ref, {
          groupId: gid,
          actorUid: uid,
          roundNumber: INITIAL_DRAW_ROUND_NUMBER,
          assignments: gen.assignments,
          auditType: 'DRAW_EXECUTED',
          now,
        });
      },
      true,
    );
  }

  public executeRedraw(gid: string, uid: string, randomInt: S.RandomIntFn, now: Date) {
    return this.runAdminTx(
      gid,
      uid,
      async (tx, ref, g) => {
        if (g.status !== 'DRAWN' && g.status !== 'REDRAW_REQUIRED') {
          throw E.conflictError('errors.drawNotRunYet');
        }
        const prev = g.activeDrawId;
        const thCol = ref.collection(C.qaThreads);
        const dgCol = ref.collection(C.wishlistDigests);
        const [roster, prevDraw, prevThreads, prevDigests] = await Promise.all([
          this.readRosterAndRules(tx, ref),
          prev ? tx.get(ref.collection(C.draws).doc(prev)) : Promise.resolve(null),
          prev ? tx.get(thCol.where('drawId', '==', prev).where('status', '==', 'ACTIVE')) : null,
          prev ? tx.get(dgCol.where('drawId', '==', prev).where('status', '==', 'PENDING')) : null,
        ]);
        const gen = S.generateSecretSantaAssignments({ ...roster, randomInt });
        if (!gen.ok) throw DM.toFeasibilityAppError(gen.feasibility);
        const ts = Timestamp.fromDate(now);
        if (prevDraw?.exists) tx.update(prevDraw.ref, { status: 'SUPERSEDED', supersededAt: ts });
        for (const d of prevThreads?.docs ?? []) tx.update(d.ref, { status: 'ARCHIVED' });
        for (const d of prevDigests?.docs ?? [])
          tx.update(d.ref, { status: 'CANCELLED', updatedAt: ts });
        return writeDrawRound(tx, ref, {
          groupId: gid,
          actorUid: uid,
          roundNumber: g.drawCount + 1,
          assignments: gen.assignments,
          auditType: 'REDRAW_EXECUTED',
          now,
        });
      },
      true,
    );
  }

  public async getMyAssignment(groupId: string, callerUid: string) {
    const ref = this.groupRef(groupId);
    const [gSnap, cSnap] = await Promise.all([
      ref.get(),
      ref.collection(C.members).doc(callerUid).get(),
    ]);
    const [gRaw, cRaw] = [snapData(gSnap), snapData(cSnap)];
    if (gRaw === undefined) throw E.notFoundError();
    if (cRaw === undefined) throw E.forbiddenError();

    const [group, caller] = [M.parseStoredGroup(gRaw), M.parseStoredMember(cRaw)];
    if (!caller.isParticipating) throw E.notFoundError();
    if (!M.isEffectivelyDrawn(group) || group.activeDrawId === null) {
      throw E.conflictError('errors.assignmentUnavailable');
    }
    const drawRef = ref.collection(C.draws).doc(group.activeDrawId);
    const [dSnap, aSnap] = await Promise.all([
      drawRef.get(),
      drawRef.collection(C.assignments).doc(callerUid).get(),
    ]);
    const [dRaw, aRaw] = [snapData(dSnap), snapData(aSnap)];
    const draw = dRaw !== undefined ? M.parseStoredDrawRound(dRaw) : null;
    if (draw === null || draw.status !== 'ACTIVE') {
      throw E.conflictError('errors.assignmentUnavailable');
    }
    if (aRaw === undefined) throw E.notFoundError();
    const assignment = DM.parseStoredAssignment(aRaw);

    const [gfSnap, wSnap] = await Promise.all([
      ref.collection(C.members).doc(assignment.receiverUid).get(),
      ref.collection(C.wishlists).doc(assignment.receiverUid).get(),
    ]);
    const [gfRaw, wRaw] = [snapData(gfSnap), snapData(wSnap)];
    if (gfRaw === undefined) throw E.notFoundError();
    const gf = M.parseStoredMember(gfRaw);
    const w = wRaw !== undefined ? DM.parseStoredWishlistSummary(wRaw) : null;
    const gifteeWishlistSummary =
      w !== null && w.items.length > 0
        ? { itemCount: w.items.length, visibility: w.visibility, updatedAt: w.updatedAt }
        : null;
    const giftee = {
      uid: gf.uid,
      displayName: gf.displayNameSnapshot,
      adminLabel: gf.adminLabel,
      avatarUrl: gf.avatarUrlSnapshot,
    };
    return {
      drawId: draw.id,
      roundNumber: draw.roundNumber,
      giftee,
      gifteeWishlistSummary,
      qaThreadId: assignment.qaThreadId,
    };
  }

  public discloseMatchGraph(gid: string, uid: string, confirmed: boolean, now: Date) {
    return this.runAdminTx(gid, uid, async (tx, ref, g) => {
      if (!confirmed) throw E.spoilerConfirmationRequiredError();
      if (!M.isEffectivelyDrawn(g) || g.activeDrawId === null) {
        throw E.conflictError('errors.assignmentUnavailable');
      }
      const drawRef = ref.collection(C.draws).doc(g.activeDrawId);
      const [dSnap, aSnap, mSnap] = await Promise.all([
        tx.get(drawRef),
        tx.get(drawRef.collection(C.assignments)),
        tx.get(ref.collection(C.members)),
      ]);
      const dRaw = snapData(dSnap);
      const draw = dRaw !== undefined ? M.parseStoredDrawRound(dRaw) : null;
      if (draw === null || draw.status !== 'ACTIVE') {
        throw E.conflictError('errors.assignmentUnavailable');
      }
      const pairs = DM.sortMatchGraphPairs(
        aSnap.docs.map((d) => DM.parseStoredAssignment(d.data())),
        mSnap.docs.map((d) => M.parseStoredMember(d.data())),
      );
      const meta = { drawId: draw.id, roundNumber: draw.roundNumber };
      M.queueAuditEvent(tx, ref, gid, 'MATCH_GRAPH_DISCLOSED', uid, meta, now);
      return { drawId: draw.id, roundNumber: draw.roundNumber, pairs };
    });
  }
}
