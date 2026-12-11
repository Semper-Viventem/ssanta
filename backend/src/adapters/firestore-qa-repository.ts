import { randomUUID } from 'node:crypto';
import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import * as E from '../application/app-error.js';
import { decodeQaCursor, encodeQaCursor } from '../application/qa-cursor.js';
import type { ListQaMessagesOptions, QaRepository } from '../ports/qa-repository.js';
import * as M from './firestore-group-mappers.js';
import * as QM from './firestore-qa-mappers.js';

const C = S.FIRESTORE_COLLECTIONS;
const PAGE_LOOKAHEAD = 1;
const snapData = <D>(s: M.DocSnap<D>) => (s.exists ? s.data() : undefined);

export class FirestoreQaRepository<
  D extends M.DocRefLike<D, Q>,
  Q extends M.QueryLike<D, Q>,
> implements QaRepository {
  public constructor(private readonly firestore: M.GroupFirestoreClient<D, Q>) {}

  private groupRef = (id: string): D => this.firestore.collection(C.groups).doc(id);

  public async listQaThreads(groupId: string, callerUid: string): Promise<S.ListQaThreadsResponse> {
    const ref = this.groupRef(groupId);
    const [gSnap, mSnap] = await Promise.all([
      ref.get(),
      ref.collection(C.members).doc(callerUid).get(),
    ]);
    const [gRaw, mRaw] = [snapData(gSnap), snapData(mSnap)];
    if (gRaw === undefined) throw E.notFoundError();
    if (mRaw === undefined) throw E.forbiddenError();

    const [group, member] = [M.parseStoredGroup(gRaw), M.parseStoredMember(mRaw)];
    if (!member.isParticipating) throw E.forbiddenError();
    if (!M.isEffectivelyDrawn(group) || group.activeDrawId === null) {
      return { asSanta: null, asGiftee: null };
    }
    const drawId = group.activeDrawId;
    const thCol = ref.collection(C.qaThreads);
    const [dSnap, santaSnap, gifteeSnap] = await Promise.all([
      ref.collection(C.draws).doc(drawId).get(),
      thCol.where('drawId', '==', drawId).where('santaUid', '==', callerUid).get(),
      thCol.where('drawId', '==', drawId).where('gifteeUid', '==', callerUid).get(),
    ]);
    const dRaw = snapData(dSnap);
    const draw = dRaw !== undefined ? M.parseStoredDrawRound(dRaw) : null;
    if (draw === null || draw.status !== 'ACTIVE') {
      return { asSanta: null, asGiftee: null };
    }
    const santaThread = santaSnap.docs
      .map((d) => QM.parseStoredQaThread(d.data()))
      .find((t) => t.status === 'ACTIVE');
    const gifteeThread = gifteeSnap.docs
      .map((d) => QM.parseStoredQaThread(d.data()))
      .find((t) => t.status === 'ACTIVE');

    const status = QM.deriveQaThreadWireStatus(group);
    let asSanta: S.SantaQaThreadSummary | null = null;
    if (santaThread !== undefined) {
      const gfRaw = snapData(await ref.collection(C.members).doc(santaThread.gifteeUid).get());
      if (gfRaw !== undefined) {
        asSanta = QM.toSantaQaThreadSummary(santaThread, M.parseStoredMember(gfRaw), status);
      }
    }
    const asGiftee =
      gifteeThread !== undefined ? QM.toGifteeQaThreadSummary(gifteeThread, status) : null;
    return { asSanta, asGiftee };
  }

  public async listQaMessages(
    groupId: string,
    callerUid: string,
    threadId: string,
    options: ListQaMessagesOptions,
  ): Promise<S.ListQaMessagesResponse> {
    const ref = this.groupRef(groupId);
    const threadRef = ref.collection(C.qaThreads).doc(threadId);
    const [gSnap, mSnap, tSnap] = await Promise.all([
      ref.get(),
      ref.collection(C.members).doc(callerUid).get(),
      threadRef.get(),
    ]);
    const [gRaw, mRaw, tRaw] = [snapData(gSnap), snapData(mSnap), snapData(tSnap)];
    if (gRaw === undefined) throw E.notFoundError();
    if (mRaw === undefined) throw E.forbiddenError();

    const [group, member] = [M.parseStoredGroup(gRaw), M.parseStoredMember(mRaw)];
    const thread = tRaw !== undefined ? QM.parseStoredQaThread(tRaw) : null;
    const viewerRole = QM.assertActiveRoundParticipant(group, member, thread, callerUid);

    const messagesCol = threadRef.collection(C.messages);
    let cursorSnap: M.DocSnap<D> | null = null;
    if (options.cursor !== undefined) {
      const cursorMessageId = decodeQaCursor(options.cursor);
      const fetchedCursor = await messagesCol.doc(cursorMessageId).get();
      if (!fetchedCursor.exists) throw E.invalidPaginationCursorError();
      cursorSnap = fetchedCursor;
    }

    let query = messagesCol.orderBy('createdAt', 'asc');
    if (cursorSnap !== null) {
      query = query.startAfter(cursorSnap);
    }
    const pageSnap = await query.limit(options.limit + PAGE_LOOKAHEAD).get();
    const hasMore = pageSnap.docs.length > options.limit;
    const pageDocs = hasMore ? pageSnap.docs.slice(0, options.limit) : pageSnap.docs;
    const messages = pageDocs.map((d) =>
      QM.toPublicQaMessage(QM.parseStoredQaMessage(d.data()), viewerRole),
    );
    const lastDoc = pageDocs.at(-1);
    const nextCursor = hasMore && lastDoc !== undefined ? encodeQaCursor(lastDoc.id) : null;
    return {
      threadId,
      viewerRole,
      status: QM.deriveQaThreadWireStatus(group),
      messages,
      nextCursor,
    };
  }

  public sendQaMessage(
    groupId: string,
    callerUid: string,
    threadId: string,
    body: string,
    now: Date,
  ): Promise<S.QaMessage> {
    const ref = this.groupRef(groupId);
    const memberRef = ref.collection(C.members).doc(callerUid);
    const threadRef = ref.collection(C.qaThreads).doc(threadId);
    return this.firestore.runTransaction(async (tx) => {
      const [gSnap, mSnap, tSnap] = await Promise.all([
        tx.get(ref),
        tx.get(memberRef),
        tx.get(threadRef),
      ]);
      const [gRaw, mRaw, tRaw] = [snapData(gSnap), snapData(mSnap), snapData(tSnap)];
      if (gRaw === undefined) throw E.notFoundError();
      if (mRaw === undefined) throw E.forbiddenError();

      const [group, member] = [M.parseStoredGroup(gRaw), M.parseStoredMember(mRaw)];
      const thread = tRaw !== undefined ? QM.parseStoredQaThread(tRaw) : null;
      const senderRole = QM.assertActiveRoundParticipant(group, member, thread, callerUid);

      if (group.status === 'ARCHIVED') throw E.groupArchivedError();
      if (group.status !== 'DRAWN') throw E.qaThreadPausedError();

      const messageId = randomUUID();
      const ts = Timestamp.fromDate(now);
      tx.set(threadRef.collection(C.messages).doc(messageId), {
        id: messageId,
        senderRole,
        body,
        createdAt: ts,
      });
      tx.update(threadRef, { lastMessageAt: ts });
      return {
        id: messageId,
        senderRole,
        isOwnMessage: true,
        body,
        createdAt: now.toISOString(),
      };
    });
  }
}
