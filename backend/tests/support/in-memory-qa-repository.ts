import { randomUUID } from 'node:crypto';
import * as S from '@ssanta/shared';
import * as E from '../../src/application/app-error.js';
import { decodeQaCursor, encodeQaCursor } from '../../src/application/qa-cursor.js';
import type { ListQaMessagesOptions, QaRepository } from '../../src/ports/qa-repository.js';
import type { InMemoryDrawRepository } from './in-memory-draw-repository.js';
import type { FakeGroupRecord, InMemoryGroupRepository } from './in-memory-group-repository.js';

interface MemQaMessage {
  readonly id: string;
  readonly senderRole: S.QaParticipantRole;
  readonly body: string;
  readonly createdAt: string;
}

interface MemQaThread {
  readonly id: string;
  readonly groupId: string;
  readonly drawId: string;
  readonly santaUid: string;
  readonly gifteeUid: string;
  status: S.QaThreadDocumentStatus;
  lastMessageAt: string | null;
  readonly messages: MemQaMessage[];
}

const ok = <T>(v: T): Promise<T> => Promise.resolve(v);
const isEffectivelyDrawn = (g: FakeGroupRecord): boolean =>
  g.meta.status === 'DRAWN' ||
  (g.meta.status === 'ARCHIVED' && g.meta.preArchiveStatus === 'DRAWN');
const wireStatusOf = (g: FakeGroupRecord): S.QaThreadStatus =>
  g.meta.status === 'DRAWN' ? 'ACTIVE' : g.meta.status === 'ARCHIVED' ? 'ARCHIVED' : 'PAUSED';

export class InMemoryQaRepository implements QaRepository {
  public readonly threads = new Map<string, MemQaThread>();
  public callCount = 0;

  public constructor(
    private readonly groupRepo: InMemoryGroupRepository,
    private readonly drawRepo: InMemoryDrawRepository,
  ) {}

  public syncGroupThreads(groupId: string): void {
    const draw = this.drawRepo.drawsByGroup.get(groupId);
    if (!draw) return;
    for (const thread of this.threads.values()) {
      if (thread.groupId === groupId && thread.drawId !== draw.drawId) {
        thread.status = 'ARCHIVED';
      }
    }
    for (const a of draw.assignments.values()) {
      if (!this.threads.has(a.qaThreadId)) {
        this.threads.set(a.qaThreadId, {
          id: a.qaThreadId,
          groupId,
          drawId: draw.drawId,
          santaUid: a.giverUid,
          gifteeUid: a.receiverUid,
          status: 'ACTIVE',
          lastMessageAt: null,
          messages: [],
        });
      }
    }
  }

  private assertActiveParticipant(
    g: FakeGroupRecord,
    member: S.GroupMember,
    threadId: string,
    callerUid: string,
  ): { readonly thread: MemQaThread; readonly role: S.QaParticipantRole } {
    this.syncGroupThreads(g.meta.id);
    const activeDrawId = g.activeDrawRound?.drawId ?? null;
    const thread = this.threads.get(threadId);
    if (
      !member.isParticipating ||
      activeDrawId === null ||
      thread === undefined ||
      thread.groupId !== g.meta.id ||
      thread.drawId !== activeDrawId ||
      thread.status !== 'ACTIVE'
    ) {
      throw E.notFoundError();
    }
    if (callerUid === thread.santaUid) return { thread, role: 'SANTA' };
    if (callerUid === thread.gifteeUid) return { thread, role: 'GIFTEE' };
    throw E.notFoundError();
  }

  public listQaThreads(groupId: string, callerUid: string): Promise<S.ListQaThreadsResponse> {
    this.callCount += 1;
    const g = this.groupRepo.groups.get(groupId);
    if (!g) throw E.notFoundError();
    const caller = g.members.get(callerUid);
    if (!caller || !caller.isParticipating) throw E.forbiddenError();

    this.syncGroupThreads(groupId);
    const draw = this.drawRepo.drawsByGroup.get(groupId);
    if (!isEffectivelyDrawn(g) || !draw || draw.status !== 'ACTIVE') {
      return ok({ asSanta: null, asGiftee: null });
    }
    const status = wireStatusOf(g);
    const activeThreads = [...this.threads.values()].filter(
      (t) => t.groupId === groupId && t.drawId === draw.drawId && t.status === 'ACTIVE',
    );
    const santaTh = activeThreads.find((t) => t.santaUid === callerUid);
    const gifteeTh = activeThreads.find((t) => t.gifteeUid === callerUid);
    const gf = santaTh ? g.members.get(santaTh.gifteeUid) : undefined;
    return ok({
      asSanta:
        santaTh && gf
          ? {
              threadId: santaTh.id,
              role: 'SANTA',
              giftee: {
                uid: gf.uid,
                displayName: gf.displayName,
                adminLabel: gf.adminLabel,
                avatarUrl: gf.avatarUrl,
              },
              status,
              lastMessageAt: santaTh.lastMessageAt,
            }
          : null,
      asGiftee: gifteeTh
        ? {
            threadId: gifteeTh.id,
            role: 'GIFTEE',
            counterpartAliasKey: 'qa.yourSecretSanta',
            status,
            lastMessageAt: gifteeTh.lastMessageAt,
          }
        : null,
    });
  }

  public listQaMessages(
    groupId: string,
    callerUid: string,
    threadId: string,
    options: ListQaMessagesOptions,
  ): Promise<S.ListQaMessagesResponse> {
    this.callCount += 1;
    const g = this.groupRepo.groups.get(groupId);
    if (!g) throw E.notFoundError();
    const caller = g.members.get(callerUid);
    if (!caller) throw E.forbiddenError();

    const { thread, role } = this.assertActiveParticipant(g, caller, threadId, callerUid);
    const sorted = [...thread.messages].sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
    let startIdx = 0;
    if (options.cursor !== undefined) {
      const cursorId = decodeQaCursor(options.cursor);
      const idx = sorted.findIndex((m) => m.id === cursorId);
      if (idx === -1) throw E.invalidPaginationCursorError();
      startIdx = idx + 1;
    }
    const slice = sorted.slice(startIdx, startIdx + options.limit + 1);
    const hasMore = slice.length > options.limit;
    const page = hasMore ? slice.slice(0, options.limit) : slice;
    const last = page.at(-1);
    return ok({
      threadId,
      viewerRole: role,
      status: wireStatusOf(g),
      messages: page.map((m) => ({
        id: m.id,
        senderRole: m.senderRole,
        isOwnMessage: m.senderRole === role,
        body: m.body,
        createdAt: m.createdAt,
      })),
      nextCursor: hasMore && last !== undefined ? encodeQaCursor(last.id) : null,
    });
  }

  public sendQaMessage(
    groupId: string,
    callerUid: string,
    threadId: string,
    body: string,
    now: Date,
  ): Promise<S.QaMessage> {
    this.callCount += 1;
    const g = this.groupRepo.groups.get(groupId);
    if (!g) throw E.notFoundError();
    const caller = g.members.get(callerUid);
    if (!caller) throw E.forbiddenError();

    const { thread, role } = this.assertActiveParticipant(g, caller, threadId, callerUid);
    if (g.meta.status === 'ARCHIVED') throw E.groupArchivedError();
    if (g.meta.status !== 'DRAWN') throw E.qaThreadPausedError();

    const msg: MemQaMessage = {
      id: randomUUID(),
      senderRole: role,
      body,
      createdAt: now.toISOString(),
    };
    thread.messages.push(msg);
    thread.lastMessageAt = msg.createdAt;
    return ok({ ...msg, isOwnMessage: true });
  }
}
