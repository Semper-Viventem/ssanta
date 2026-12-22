import * as S from '@ssanta/shared';
import { describe, expect, it } from 'vitest';
import { unauthenticatedError } from '../src/application/app-error.js';
import { loadServerConfig } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { buildServer } from '../src/http/build-server.js';
import type { NotificationSender, OutboundEmailMessage } from '../src/ports/notification-sender.js';
import type { TokenVerifier, VerifiedAuthUser } from '../src/ports/token-verifier.js';
import { InMemoryDrawRepository } from './support/in-memory-draw-repository.js';
import { InMemoryGroupRepository } from './support/in-memory-group-repository.js';
import { InMemoryNotificationTargetRepository } from './support/in-memory-notification-target-repository.js';
import { InMemoryQaRepository } from './support/in-memory-qa-repository.js';
import { createMemoryLogCapture } from './support/memory-log-capture.js';

const NOW = new Date('2026-12-12T12:00:00.000Z');
const BASE_URL = 'https://santa.kulikov.software';
const USERS: Readonly<Record<string, VerifiedAuthUser>> = {
  'tok-admin': {
    uid: 'uid-admin',
    email: 'admin.observer@secret.test',
    emailVerified: true,
    displayName: 'Admin Observer',
    avatarUrl: null,
  },
  'tok-alice': {
    uid: 'uid-alice',
    email: 'alice.santa@secret.test',
    emailVerified: true,
    displayName: 'Alice Wonderland',
    avatarUrl: null,
  },
  'tok-bob': {
    uid: 'uid-bob',
    email: 'bob.giftee@secret.test',
    emailVerified: true,
    displayName: 'Bob Builder',
    avatarUrl: null,
  },
  'tok-carol': {
    uid: 'uid-carol',
    email: 'carol.giftee@secret.test',
    emailVerified: true,
    displayName: 'Carol Singer',
    avatarUrl: null,
  },
};
const verifier: TokenVerifier = {
  verifyIdToken: (t) =>
    USERS[t] ? Promise.resolve(USERS[t]) : Promise.reject(unauthenticatedError()),
};
const authHeader = (token: string) => ({ authorization: `Bearer ${token}` });

function seedDrawGroup(groupRepo: InMemoryGroupRepository, adminParticipating: boolean): void {
  const iso = NOW.toISOString();
  const makeMember = (
    uid: string,
    displayName: string,
    role: S.MemberRole,
    isParticipating: boolean,
  ): S.GroupMember => ({
    uid,
    displayName,
    adminLabel: null,
    avatarUrl: null,
    role,
    isParticipating,
    hasWishlist: null,
    joinedAt: iso,
  });
  const members = new Map<string, S.GroupMember>([
    ['uid-admin', makeMember('uid-admin', 'Admin Observer', 'ADMIN', adminParticipating)],
    ['uid-alice', makeMember('uid-alice', 'Alice Wonderland', 'MEMBER', true)],
    ['uid-bob', makeMember('uid-bob', 'Bob Builder', 'MEMBER', true)],
    ['uid-carol', makeMember('uid-carol', 'Carol Singer', 'MEMBER', true)],
  ]);
  const meta: S.GroupDetail = {
    id: 'grp-draw',
    name: 'Holiday Party',
    description: null,
    status: 'OPEN',
    preArchiveStatus: null,
    budgetAmount: 50,
    budgetCurrency: 'USD',
    exchangeDate: '2026-12-24',
    createdAt: iso,
    updatedAt: iso,
    currentUser: { uid: 'uid-admin', role: 'ADMIN', isParticipating: adminParticipating },
    members: [],
    participatingCount: adminParticipating ? 4 : 3,
    activeDrawRound: null,
    invite: { inviteEnabled: true, hasActiveToken: true, inviteEmailCount: 0, inviteEmailCap: 100 },
    wishlistReminder: null,
  };
  groupRepo.groups.set('grp-draw', {
    meta,
    adminUid: 'uid-admin',
    inviteEnabled: true,
    inviteTokenHash: 'hash',
    inviteTokenCiphertext: 'ct',
    inviteCodeHash: null,
    inviteCodeCiphertext: null,
    inviteEmailCount: 0,
    wishlistReminderLastSentAt: null,
    wishlistReadyUids: new Set(),
    activeDrawRound: null,
    members,
    exclusions: [],
  });
}

function createDrawQaFixture(adminParticipating = false) {
  const groupRepo = new InMemoryGroupRepository();
  const drawRepo = new InMemoryDrawRepository(groupRepo);
  const qaRepo = new InMemoryQaRepository(groupRepo, drawRepo);
  const targetRepo = new InMemoryNotificationTargetRepository(groupRepo, qaRepo);
  seedDrawGroup(groupRepo, adminParticipating);

  targetRepo.seedUser('uid-admin', { email: 'admin.observer@secret.test', locale: 'en' });
  targetRepo.seedUser('uid-alice', {
    email: 'alice.santa@secret.test',
    locale: 'en',
    wishlistUpdates: false,
    anonymousQa: false,
  });
  targetRepo.seedUser('uid-bob', {
    email: 'bob.giftee@secret.test',
    locale: 'ru',
    wishlistUpdates: false,
    anonymousQa: true,
  });
  targetRepo.seedUser('uid-carol', {
    email: 'carol.giftee@secret.test',
    locale: 'en',
    anonymousQa: true,
  });

  const sent: OutboundEmailMessage[] = [];
  let failAllSends = false;
  const sender: NotificationSender = {
    sendEmail: (msg) => {
      if (failAllSends) return Promise.reject(new Error('Provider offline'));
      sent.push(msg);
      return Promise.resolve();
    },
  };
  const capture = createMemoryLogCapture();
  const server = buildServer({
    config: loadServerConfig({ NODE_ENV: 'test', LOG_LEVEL: 'info', APP_BASE_URL: BASE_URL }),
    clock: { now: () => NOW },
    tokenVerifier: verifier,
    groupRepository: groupRepo,
    drawRepository: drawRepo,
    qaRepository: qaRepo,
    notificationTargetRepository: targetRepo,
    notificationSender: sender,
    randomInt: () => 0,
    logger: createLogger('info', capture.stream),
  });
  return {
    server,
    sent,
    capture,
    targetRepo,
    qaRepo,
    drawRepo,
    setFailAllSends: (v: boolean) => {
      failAllSends = v;
    },
  };
}

describe('Draw & Re-Draw post-commit notifications (T-15)', () => {
  it('sends mandatory localized DRAW_READY and REDRAW_READY with zero giftee secrecy leaks', async () => {
    const f = createDrawQaFixture(false);
    try {
      const drawRes = await f.server.inject({
        method: 'POST',
        url: '/api/v1/groups/grp-draw/draw',
        headers: authHeader('tok-admin'),
      });
      expect(drawRes.statusCode).toBe(201);
      expect(f.sent).toHaveLength(3);
      expect(f.sent.map((m) => m.to).sort()).toEqual([
        'alice.santa@secret.test',
        'bob.giftee@secret.test',
        'carol.giftee@secret.test',
      ]);
      const bobEmail = f.sent.find((m) => m.to === 'bob.giftee@secret.test')!;
      expect(bobEmail.category).toBe('DRAW_READY');
      expect(bobEmail.locale).toBe('ru');
      expect(bobEmail.html).toContain(`${BASE_URL}/groups/grp-draw`);
      for (const msg of f.sent) {
        for (const forbidden of [
          'Alice Wonderland',
          'Bob Builder',
          'Carol Singer',
          'uid-alice',
          'uid-bob',
          'uid-carol',
        ]) {
          expect(msg.subject).not.toContain(forbidden);
          expect(msg.html).not.toContain(forbidden);
          expect(msg.text).not.toContain(forbidden);
        }
        expect(msg.idempotencyKey).toMatch(/^draw:/);
      }

      f.sent.length = 0;
      const redrawRes = await f.server.inject({
        method: 'POST',
        url: '/api/v1/groups/grp-draw/redraw',
        headers: authHeader('tok-admin'),
        payload: { confirmRedraw: true },
      });
      expect(redrawRes.statusCode).toBe(201);
      expect(f.sent).toHaveLength(3);
      expect(
        f.sent.every(
          (m) => m.category === 'REDRAW_READY' && m.idempotencyKey.startsWith('redraw:'),
        ),
      ).toBe(true);

      const rawLogs = f.capture.readRaw();
      for (const secret of [
        'alice.santa@secret.test',
        'bob.giftee@secret.test',
        'Alice Wonderland',
      ]) {
        expect(rawLogs).not.toContain(secret);
      }
    } finally {
      await f.server.close();
    }
  });

  it('never fails HTTP 201 draw or redraw when email provider or target lookup fails', async () => {
    const f = createDrawQaFixture(false);
    try {
      f.setFailAllSends(true);
      const drawRes = await f.server.inject({
        method: 'POST',
        url: '/api/v1/groups/grp-draw/draw',
        headers: authHeader('tok-admin'),
      });
      expect(drawRes.statusCode).toBe(201);

      f.targetRepo.failNextLookup = true;
      const redrawRes = await f.server.inject({
        method: 'POST',
        url: '/api/v1/groups/grp-draw/redraw',
        headers: authHeader('tok-admin'),
        payload: { confirmRedraw: true },
      });
      expect(redrawRes.statusCode).toBe(201);
    } finally {
      await f.server.close();
    }
  });
});

describe('Anonymous Q&A post-commit notifications (T-15)', () => {
  it('masks Santa identity on Santa->Giftee, honors anonymousQa pref, and omits raw bodies', async () => {
    const f = createDrawQaFixture(false);
    try {
      await f.server.inject({
        method: 'POST',
        url: '/api/v1/groups/grp-draw/draw',
        headers: authHeader('tok-admin'),
      });
      f.sent.length = 0;
      f.qaRepo.syncGroupThreads('grp-draw');

      const aliceAsSantaThread = [...f.qaRepo.threads.values()].find(
        (t) => t.santaUid === 'uid-alice',
      )!;
      const gifteeToken = aliceAsSantaThread.gifteeUid === 'uid-bob' ? 'tok-bob' : 'tok-carol';
      const gifteeEmail =
        aliceAsSantaThread.gifteeUid === 'uid-bob'
          ? 'bob.giftee@secret.test'
          : 'carol.giftee@secret.test';

      const secretSantaMsg = 'Do you like espresso beans?';
      const sendBySanta = await f.server.inject({
        method: 'POST',
        url: `/api/v1/groups/grp-draw/qa/threads/${aliceAsSantaThread.id}/messages`,
        headers: authHeader('tok-alice'),
        payload: { body: secretSantaMsg },
      });
      expect(sendBySanta.statusCode).toBe(201);
      expect(f.sent).toHaveLength(1);
      const gifteeNotice = f.sent[0]!;
      expect(gifteeNotice.category).toBe('ANONYMOUS_QA_MESSAGE');
      expect(gifteeNotice.to).toBe(gifteeEmail);
      expect(gifteeNotice.idempotencyKey).toBe(`qa:${sendBySanta.json().id}`);
      for (const secret of [
        'Alice Wonderland',
        'uid-alice',
        'alice.santa@secret.test',
        secretSantaMsg,
      ]) {
        expect(gifteeNotice.subject).not.toContain(secret);
        expect(gifteeNotice.html).not.toContain(secret);
        expect(gifteeNotice.text).not.toContain(secret);
      }

      // Alice opted out (anonymousQa: false) -> Giftee reply must NOT email Alice
      f.sent.length = 0;
      const replyToOptedOut = await f.server.inject({
        method: 'POST',
        url: `/api/v1/groups/grp-draw/qa/threads/${aliceAsSantaThread.id}/messages`,
        headers: authHeader(gifteeToken),
        payload: { body: 'Yes dark roast please!' },
      });
      expect(replyToOptedOut.statusCode).toBe(201);
      expect(f.sent).toHaveLength(0);

      // Now enable Alice's anonymousQa and verify Giftee -> Santa includes gifteeDisplayName but zero body
      f.targetRepo.seedUser('uid-alice', {
        email: 'alice.santa@secret.test',
        locale: 'en',
        anonymousQa: true,
      });
      const replyBody = 'Actually medium roast!';
      const replyToOptedIn = await f.server.inject({
        method: 'POST',
        url: `/api/v1/groups/grp-draw/qa/threads/${aliceAsSantaThread.id}/messages`,
        headers: authHeader(gifteeToken),
        payload: { body: replyBody },
      });
      expect(replyToOptedIn.statusCode).toBe(201);
      expect(f.sent).toHaveLength(1);
      expect(f.sent[0]?.to).toBe('alice.santa@secret.test');
      expect(f.sent[0]?.html).not.toContain(replyBody);
      expect(f.sent[0]?.text).not.toContain(replyBody);

      // Provider failure never fails HTTP 201
      f.setFailAllSends(true);
      const resilientRes = await f.server.inject({
        method: 'POST',
        url: `/api/v1/groups/grp-draw/qa/threads/${aliceAsSantaThread.id}/messages`,
        headers: authHeader('tok-alice'),
        payload: { body: 'Got it!' },
      });
      expect(resilientRes.statusCode).toBe(201);

      const rawLogs = f.capture.readRaw();
      expect(rawLogs).not.toContain(secretSantaMsg);
      expect(rawLogs).not.toContain(replyBody);
      expect(rawLogs).not.toContain('alice.santa@secret.test');
    } finally {
      await f.server.close();
    }
  });
});
