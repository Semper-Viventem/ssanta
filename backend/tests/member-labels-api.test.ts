import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import { afterEach, describe, expect, it } from 'vitest';
import { sortMatchGraphPairs } from '../src/adapters/firestore-draw-mappers.js';
import { FirestoreDrawRepository } from '../src/adapters/firestore-draw-repository.js';
import type { StoredMemberDocument } from '../src/adapters/firestore-group-mappers.js';
import { FirestoreGroupRepository } from '../src/adapters/firestore-group-repository.js';
import { FirestoreNotificationTargetRepository } from '../src/adapters/firestore-notification-target-repository.js';
import { FirestoreQaRepository } from '../src/adapters/firestore-qa-repository.js';
import { FirestoreWishlistDigestRepository } from '../src/adapters/firestore-wishlist-digest-repository.js';
import { FirestoreWishlistRepository } from '../src/adapters/firestore-wishlist-repository.js';
import { unauthenticatedError } from '../src/application/app-error.js';
import { sortOtherWishlists } from '../src/application/wishlist-ordering.js';
import { loadServerConfig } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { buildServer } from '../src/http/build-server.js';
import type { OutboundEmailMessage } from '../src/ports/notification-sender.js';
import type { VerifiedAuthUser } from '../src/ports/token-verifier.js';
import type { StoredUserProfile } from '../src/ports/user-profile-repository.js';
import { createFakeFirestore } from './support/fake-firestore.js';
import { createMemoryLogCapture } from './support/memory-log-capture.js';

const C = S.FIRESTORE_COLLECTIONS;
const G = S.GROUPS_ENDPOINT_PATH;
const BASE_URL = 'https://santa.kulikov.software';
const JOB_SECRET = 'super-strong-internal-job-secret-value-32+';
const T1 = new Date('2026-12-10T10:00:00.000Z');
const T2 = new Date('2026-12-10T11:00:00.000Z');
const T_FLUSH = new Date('2026-12-10T12:00:00.000Z');
const MAX_LABEL_OVERFLOW = S.MAX_MEMBER_ADMIN_LABEL_LENGTH + 1;

const mkUser = (uid: string, name: string, emailVerified = true): VerifiedAuthUser => ({
  uid,
  email: `${uid}@secret.test`,
  emailVerified,
  displayName: name,
  avatarUrl: null,
});
const USERS: Readonly<Record<string, VerifiedAuthUser>> = {
  admin: mkUser('uid-admin', 'AdminAlias'),
  bob: mkUser('uid-bob', 'Fukidid'),
  carol: mkUser('uid-carol', 'ZedHandle'),
  outsider: mkUser('uid-out', 'Outsider'),
  unverified: mkUser('uid-unv', 'Unverified', false),
};

let activeServer: ReturnType<typeof buildServer> | null = null;
afterEach(async () => {
  await activeServer?.close();
  activeServer = null;
});

function seedUserProfiles(
  fake: ReturnType<typeof createFakeFirestore>,
): Map<string, StoredUserProfile> {
  const profiles = new Map<string, StoredUserProfile>();
  const iso = T1.toISOString();
  for (const user of Object.values(USERS)) {
    const profile: StoredUserProfile = {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName ?? user.uid,
      avatarUrl: null,
      avatarStoragePath: null,
      locale: 'en',
      notificationPrefs: { wishlistUpdates: true, anonymousQa: true },
      createdAt: iso,
      updatedAt: iso,
    };
    profiles.set(user.uid, profile);
    fake.docs.set(`${C.users}/${user.uid}`, { ...profile });
  }
  return profiles;
}

function buildLabelTestServer(
  fake: ReturnType<typeof createFakeFirestore>,
  profiles: Map<string, StoredUserProfile>,
  sent: OutboundEmailMessage[],
  capture: ReturnType<typeof createMemoryLogCapture>,
  getNow: () => Date,
) {
  return buildServer({
    config: loadServerConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      APP_BASE_URL: BASE_URL,
      INTERNAL_JOB_SECRET: JOB_SECRET,
    }),
    clock: { now: getNow },
    tokenVerifier: {
      verifyIdToken: (t) =>
        USERS[t] ? Promise.resolve(USERS[t]) : Promise.reject(unauthenticatedError()),
    },
    userProfileRepository: {
      findByUid: (uid) => Promise.resolve(profiles.get(uid) ?? null),
      createIfAbsent: (p) =>
        Promise.resolve(profiles.get(p.uid) ?? profiles.set(p.uid, p).get(p.uid)!),
      updateWithMemberSnapshotFanout: () => Promise.resolve(null),
    },
    groupRepository: new FirestoreGroupRepository(fake.client),
    drawRepository: new FirestoreDrawRepository(fake.client),
    wishlistRepository: new FirestoreWishlistRepository(fake.client),
    qaRepository: new FirestoreQaRepository(fake.client),
    notificationTargetRepository: new FirestoreNotificationTargetRepository(fake.client),
    wishlistDigestSweeperRepository: new FirestoreWishlistDigestRepository(fake.client),
    notificationSender: {
      sendEmail: (msg) => {
        sent.push(msg);
        return Promise.resolve();
      },
    },
    randomInt: () => 0,
    logger: createLogger('info', capture.stream),
  });
}

function createLabelFixture() {
  let now = T1;
  const fake = createFakeFirestore();
  const profiles = seedUserProfiles(fake);
  const sent: OutboundEmailMessage[] = [];
  const capture = createMemoryLogCapture();
  const server = buildLabelTestServer(fake, profiles, sent, capture, () => now);
  activeServer = server;
  const req = (
    method: 'GET' | 'POST' | 'PATCH' | 'PUT',
    url: string,
    tok?: string,
    payload?: object,
    headers?: Record<string, string>,
  ) =>
    server.inject({
      method,
      url,
      headers: { ...(tok ? { authorization: `Bearer ${tok}` } : {}), ...headers },
      ...(payload !== undefined ? { payload } : {}),
    });
  const seedThreeMemberGroup = async () => {
    const created = S.CreateGroupResponseSchema.parse(
      (await req('POST', G, 'admin', { name: 'Office Exchange' })).json(),
    );
    await req('POST', `${S.INVITES_ENDPOINT_PATH}/${created.inviteToken}/join`, 'bob');
    await req('POST', `${S.INVITES_ENDPOINT_PATH}/${created.inviteToken}/join`, 'carol');
    return created;
  };
  const seedLabeledGroup = async () => {
    const created = await seedThreeMemberGroup();
    const gid = created.group.id;
    for (const [uid, adminLabel] of [
      ['uid-admin', 'Zeta Admin'],
      ['uid-bob', 'Beta Bob'],
      ['uid-carol', 'Alpha Carol'],
    ] as const) {
      await req('PATCH', `${G}/${gid}/members/${uid}/label`, 'admin', { adminLabel });
    }
    return created;
  };
  const labelAudits = (gid: string) =>
    [...fake.docs.entries()]
      .filter(
        ([p, d]) =>
          p.startsWith(`${C.groups}/${gid}/${C.auditEvents}/`) &&
          d['type'] === 'MEMBER_LABEL_UPDATED',
      )
      .map(([, d]) => d);
  const setNow = (d: Date) => {
    now = d;
  };
  return { fake, sent, capture, req, seedThreeMemberGroup, seedLabeledGroup, labelAudits, setNow };
}

describe('PATCH /api/v1/groups/:groupId/members/:memberUid/label auth, guards & validation (T-18)', () => {
  it('enforces 401, 403, 404, 409 GROUP_ARCHIVED, and strict 400 validation envelopes', async () => {
    const { req, seedThreeMemberGroup } = createLabelFixture();
    const { group } = await seedThreeMemberGroup();
    const bobPath = `${G}/${group.id}/members/uid-bob/label`;

    expect((await req('PATCH', bobPath, undefined, { adminLabel: 'Alex' })).statusCode).toBe(401);
    const unv = await req('PATCH', bobPath, 'unverified', { adminLabel: 'Alex' });
    expect([unv.statusCode, unv.json().error.code]).toEqual([403, 'EMAIL_NOT_VERIFIED']);
    expect((await req('PATCH', bobPath, 'bob', { adminLabel: 'Alex' })).statusCode).toBe(403);
    expect((await req('PATCH', bobPath, 'outsider', { adminLabel: 'Alex' })).statusCode).toBe(403);
    expect(
      (await req('PATCH', `${G}/missing-group/members/uid-bob/label`, 'admin', { adminLabel: 'A' }))
        .statusCode,
    ).toBe(404);
    expect(
      (
        await req('PATCH', `${G}/${group.id}/members/uid-missing/label`, 'admin', {
          adminLabel: 'A',
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await req('PATCH', `${G}/${group.id}/members/__reserved__/label`, 'admin', {
          adminLabel: 'A',
        })
      ).statusCode,
    ).toBe(400);

    const invalidPayloads: object[] = [
      {},
      { adminLabel: 42 },
      { adminLabel: 'a'.repeat(MAX_LABEL_OVERFLOW) },
      { adminLabel: '\n' },
      { adminLabel: 'Alex\tPetrov' },
      { adminLabel: 'Alex\u0000' },
    ];
    for (const payload of invalidPayloads) {
      const res = await req('PATCH', bobPath, 'admin', payload);
      expect(res.statusCode).toBe(400);
      expect(S.ApiErrorEnvelopeSchema.parse(res.json()).error).toEqual({
        code: 'VALIDATION_ERROR',
        messageKey: 'errors.memberAdminLabelInvalid',
        details: { fields: [{ path: 'adminLabel', messageKey: 'errors.memberAdminLabelInvalid' }] },
      });
    }
    const extraKey = await req('PATCH', bobPath, 'admin', { adminLabel: 'Alex', extra: true });
    expect([extraKey.statusCode, extraKey.json().error.messageKey]).toEqual([
      400,
      'errors.validationFailed',
    ]);

    await req('POST', `${G}/${group.id}/archive`, 'admin');
    const archived = await req('PATCH', bobPath, 'admin', { adminLabel: 'Alex' });
    expect([archived.statusCode, archived.json().error.code]).toEqual([409, 'GROUP_ARCHIVED']);
  });
});

describe('PATCH member label persistence, idempotency, self-label & post-draw stability (T-18)', () => {
  it('sets, edits, clears (whitespace & null), and deduplicates idempotent no-ops', async () => {
    const f = createLabelFixture();
    const { group } = await f.seedThreeMemberGroup();
    const bobPath = `${G}/${group.id}/members/uid-bob/label`;

    // Simulate legacy pre-009 member doc lacking adminLabel field
    const legacyBob = { ...f.fake.docs.get(`${C.groups}/${group.id}/${C.members}/uid-bob`) };
    delete legacyBob['adminLabel'];
    f.fake.docs.set(`${C.groups}/${group.id}/${C.members}/uid-bob`, legacyBob);
    const detailBefore = S.GroupDetailSchema.parse(
      (await f.req('GET', `${G}/${group.id}`, 'admin')).json(),
    );
    expect(detailBefore.members.find((m) => m.uid === 'uid-bob')?.adminLabel).toBeNull();

    f.setNow(T2);
    const setRes = await f.req('PATCH', bobPath, 'admin', { adminLabel: '  Alexey Petrov  ' });
    expect([setRes.statusCode, setRes.headers['cache-control']]).toEqual([200, 'no-store']);
    expect(S.UpdateMemberLabelResponseSchema.parse(setRes.json()).member.adminLabel).toBe(
      'Alexey Petrov',
    );
    expect(f.sent).toHaveLength(0);
    expect(f.fake.docs.get(`${C.users}/uid-bob`)?.['displayName']).toBe('Fukidid');

    const auditsAfterSet = f.labelAudits(group.id);
    expect(auditsAfterSet).toHaveLength(1);
    expect(auditsAfterSet[0]?.['metadata']).toEqual({ hasLabel: true });
    expect(JSON.stringify(auditsAfterSet[0])).not.toContain('Alexey Petrov');

    // Idempotent no-op produces zero extra audit events
    const noopRes = await f.req('PATCH', bobPath, 'admin', { adminLabel: 'Alexey Petrov' });
    expect(noopRes.statusCode).toBe(200);
    expect(f.labelAudits(group.id)).toHaveLength(1);

    // Clear with whitespace-only string -> null + zero-PII { hasLabel: false }
    const clearRes = await f.req('PATCH', bobPath, 'admin', { adminLabel: '   ' });
    expect(S.UpdateMemberLabelResponseSchema.parse(clearRes.json()).member.adminLabel).toBeNull();
    expect(f.labelAudits(group.id).map((a) => a['metadata'])).toEqual([
      { hasLabel: true },
      { hasLabel: false },
    ]);

    // Explicit null clear + null -> null idempotent no-op
    await f.req('PATCH', bobPath, 'admin', { adminLabel: 'Temp Label' });
    const nullClear = await f.req('PATCH', bobPath, 'admin', { adminLabel: null });
    expect(S.UpdateMemberLabelResponseSchema.parse(nullClear.json()).member.adminLabel).toBeNull();
    const auditsAfterNullClear = f.labelAudits(group.id);
    expect(auditsAfterNullClear.map((a) => a['metadata'])).toEqual([
      { hasLabel: true },
      { hasLabel: false },
      { hasLabel: true },
      { hasLabel: false },
    ]);
    const nullNoop = await f.req('PATCH', bobPath, 'admin', { adminLabel: null });
    expect(S.UpdateMemberLabelResponseSchema.parse(nullNoop.json()).member.adminLabel).toBeNull();
    expect(f.labelAudits(group.id)).toHaveLength(auditsAfterNullClear.length);
  });

  it('supports Admin self-label (participating & non-participating) and preserves DRAWN rounds', async () => {
    const f = createLabelFixture();
    const { group, inviteToken } = await f.seedThreeMemberGroup();
    const bobPath = `${G}/${group.id}/members/uid-bob/label`;
    const adminPath = `${G}/${group.id}/members/uid-admin/label`;

    // Admin self-label works and never leaks into pre-join invite preview
    const selfRes = await f.req('PATCH', adminPath, 'admin', { adminLabel: 'Lead Organizer' });
    expect(S.UpdateMemberLabelResponseSchema.parse(selfRes.json()).member.adminLabel).toBe(
      'Lead Organizer',
    );
    const preview = S.InvitePreviewSchema.parse(
      (await f.req('GET', `${S.INVITES_ENDPOINT_PATH}/${inviteToken}`, 'outsider')).json(),
    );
    expect(preview.organizerDisplayName).toBe('AdminAlias');

    // Draw, then edit label post-draw -> zero draw invalidation, zero emails
    await f.req('POST', `${G}/${group.id}/draw`, 'admin');
    f.sent.length = 0;
    const drawBefore = f.fake.docs.get(`${C.groups}/${group.id}`);
    const postDrawRes = await f.req('PATCH', bobPath, 'admin', { adminLabel: 'Alex (Design)' });
    expect(postDrawRes.statusCode).toBe(200);
    expect(f.sent).toHaveLength(0);
    const drawAfter = f.fake.docs.get(`${C.groups}/${group.id}`);
    expect([drawAfter?.['status'], drawAfter?.['activeDrawId'], drawAfter?.['drawCount']]).toEqual([
      'DRAWN',
      drawBefore?.['activeDrawId'],
      drawBefore?.['drawCount'],
    ]);

    // Non-participating Admin (REDRAW_REQUIRED) can still self-label
    await f.req('PATCH', `${G}/${group.id}/admin-participation`, 'admin', {
      isParticipating: false,
      confirmRedrawRequired: true,
    });
    const nonPartRes = await f.req('PATCH', adminPath, 'admin', { adminLabel: 'Host Observer' });
    expect(S.UpdateMemberLabelResponseSchema.parse(nonPartRes.json()).member.adminLabel).toBe(
      'Host Observer',
    );
  });
});

describe('Deterministic sorting & Santa wishlist digest email formatting (T-18)', () => {
  it('sorts match graph & wishlists by formatted name and formats Santa digest emails', async () => {
    const f = createLabelFixture();
    const { group } = await f.seedLabeledGroup();

    await f.req('POST', `${G}/${group.id}/draw`, 'admin');
    expect(f.sent).toHaveLength(3);
    for (const drawEmail of f.sent) {
      for (const secret of ['Zeta Admin', 'Beta Bob', 'Alpha Carol']) {
        expect(drawEmail.subject).not.toContain(secret);
        expect(drawEmail.html).not.toContain(secret);
        expect(drawEmail.text).not.toContain(secret);
      }
    }
    f.sent.length = 0;

    // Disclosed match graph sorted by formatted giver name (Alpha Carol < Beta Bob < Zeta Admin)
    const graph = S.DiscloseMatchGraphResponseSchema.parse(
      (
        await f.req('POST', `${G}/${group.id}/draw/disclose`, 'admin', {
          confirmSpoilSurprise: true,
        })
      ).json(),
    );
    expect(graph.pairs.map((p) => p.giver.adminLabel)).toEqual([
      'Alpha Carol',
      'Beta Bob',
      'Zeta Admin',
    ]);

    for (const [tok, title] of [
      ['admin', 'Mug'],
      ['bob', 'Book'],
      ['carol', 'Scarf'],
    ] as const) {
      await f.req('PUT', `${G}/${group.id}/wishlists/me`, tok, {
        visibility: 'EVERYONE',
        items: [{ title, url: null, notes: null, approxPrice: null, currency: null }],
      });
    }
    const adminAssign = S.MyAssignmentResponseSchema.parse(
      (await f.req('GET', `${G}/${group.id}/my-assignment`, 'admin')).json(),
    );
    expect(adminAssign.giftee.adminLabel).not.toBeNull();
    const adminWishlists = S.GetGroupWishlistsResponseSchema.parse(
      (await f.req('GET', `${G}/${group.id}/wishlists`, 'admin')).json(),
    );
    expect(adminWishlists.otherWishlists[0]?.isAssignedGiftee).toBe(true);
    expect(adminWishlists.otherWishlists[0]?.owner.uid).toBe(adminAssign.giftee.uid);

    for (const [path, doc] of f.fake.docs.entries()) {
      if (path.includes(`/${C.wishlistDigests}/`)) {
        f.fake.docs.set(path, { ...doc, sendAfterAt: Timestamp.fromDate(T1) });
      }
    }
    f.setNow(T_FLUSH);
    const flushRes = await f.req(
      'POST',
      S.INTERNAL_FLUSH_WISHLIST_DIGESTS_PATH,
      undefined,
      {},
      {
        'x-internal-job-secret': JOB_SECRET,
      },
    );
    expect(flushRes.statusCode).toBe(200);
    expect(f.sent.length).toBeGreaterThanOrEqual(1);
    const bobDigest = f.sent.find((m) => m.text.includes('Beta Bob (Fukidid)'));
    expect(bobDigest?.category).toBe('WISHLIST_UPDATED');
  });
});

describe('Deterministic formatted-name sorting helpers (T-18)', () => {
  it('orders non-giftee wishlists deterministically by formatMemberDisplayName then uid', () => {
    const mk = (
      uid: string,
      displayName: string,
      adminLabel: string | null,
      isAssignedGiftee = false,
    ): S.OtherWishlist => ({
      owner: { uid, displayName, adminLabel, avatarUrl: null },
      visibility: 'EVERYONE',
      isAssignedGiftee,
      items: [],
      updatedAt: T1.toISOString(),
    });
    const sorted = sortOtherWishlists([
      mk('uid-2', 'Aaron', 'Zeta', false),
      mk('uid-b', 'Same', 'Alex', false),
      mk('uid-a', 'Same', 'Alex', false),
      mk('uid-3', 'Zara', 'Bravo', false),
      mk('uid-giftee', 'Zed', 'Zulu', true),
    ]);
    expect(sorted.map((w) => w.owner.uid)).toEqual([
      'uid-giftee',
      'uid-a',
      'uid-b',
      'uid-3',
      'uid-2',
    ]);
  });

  it('orders match graph pairs by formatted giver name with giver.uid tiebreaker', () => {
    const iso = T1.toISOString();
    const mkMember = (
      uid: string,
      displayNameSnapshot: string,
      adminLabel: string | null,
    ): StoredMemberDocument => ({
      uid,
      groupId: 'grp-1',
      displayNameSnapshot,
      adminLabel,
      avatarUrlSnapshot: null,
      role: 'MEMBER',
      isParticipating: true,
      joinedAt: iso,
      updatedAt: iso,
    });
    const pairs = sortMatchGraphPairs(
      [
        { giverUid: 'uid-c', receiverUid: 'uid-b', drawId: 'd1', qaThreadId: 'q1', createdAt: iso },
        { giverUid: 'uid-b', receiverUid: 'uid-a', drawId: 'd1', qaThreadId: 'q2', createdAt: iso },
        { giverUid: 'uid-a', receiverUid: 'uid-c', drawId: 'd1', qaThreadId: 'q3', createdAt: iso },
      ],
      [
        mkMember('uid-c', 'Aaron', 'Zeta'),
        mkMember('uid-b', 'Same', 'Alex'),
        mkMember('uid-a', 'Same', 'Alex'),
      ],
    );
    expect(pairs.map((p) => p.giver.uid)).toEqual(['uid-a', 'uid-b', 'uid-c']);
  });
});

describe('Anonymous Q&A Santa formatting, GIFTEE anonymity & Pino log redaction (T-18)', () => {
  it('formats giftee label for Santa while stripping Santa identity on GIFTEE paths & logs', async () => {
    const f = createLabelFixture();
    const { group } = await f.seedLabeledGroup();

    await f.req('POST', `${G}/${group.id}/draw`, 'admin');
    const graph = S.DiscloseMatchGraphResponseSchema.parse(
      (
        await f.req('POST', `${G}/${group.id}/draw/disclose`, 'admin', {
          confirmSpoilSurprise: true,
        })
      ).json(),
    );

    f.sent.length = 0;
    const bobQa = S.ListQaThreadsResponseSchema.parse(
      (await f.req('GET', `${G}/${group.id}/qa/threads`, 'bob')).json(),
    );
    expect(bobQa.asSanta?.giftee.adminLabel).not.toBeNull();
    const bobSantaUid = graph.pairs.find((p) => p.receiver.uid === 'uid-bob')!.giver.uid;
    const bobSantaTok = bobSantaUid === 'uid-admin' ? 'admin' : 'carol';
    const bobSantaLabel = bobSantaUid === 'uid-admin' ? 'Zeta Admin' : 'Alpha Carol';
    const bobSantaName = bobSantaUid === 'uid-admin' ? 'AdminAlias' : 'ZedHandle';
    expect(JSON.stringify(bobQa.asGiftee)).not.toContain(bobSantaLabel);
    expect(JSON.stringify(bobQa.asGiftee)).not.toContain(bobSantaName);

    const santaMsgRes = await f.req(
      'POST',
      `${G}/${group.id}/qa/threads/${bobQa.asGiftee!.threadId}/messages`,
      bobSantaTok,
      { body: 'Favorite color?' },
    );
    expect(santaMsgRes.statusCode).toBe(201);
    expect(f.sent).toHaveLength(1);
    for (const secret of [bobSantaLabel, bobSantaName]) {
      expect(f.sent[0]!.subject).not.toContain(secret);
      expect(f.sent[0]!.html).not.toContain(secret);
      expect(f.sent[0]!.text).not.toContain(secret);
    }

    f.sent.length = 0;
    const gifteeReplyRes = await f.req(
      'POST',
      `${G}/${group.id}/qa/threads/${bobQa.asGiftee!.threadId}/messages`,
      'bob',
      { body: 'Forest green!' },
    );
    expect(gifteeReplyRes.statusCode).toBe(201);
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.text).toContain('Beta Bob (Fukidid)');

    const rawLogs = f.capture.readRaw();
    for (const secret of ['Zeta Admin', 'Beta Bob', 'Alpha Carol']) {
      expect(rawLogs).not.toContain(secret);
    }
  });
});

describe('PATCH member label — hasWishlist preservation', () => {
  it('preserves accurate hasWishlist on PATCH member label for ready, missing & non-participating members', async () => {
    const f = createLabelFixture();
    const { group } = await f.seedThreeMemberGroup();

    await f.req('PUT', `${G}/${group.id}/wishlists/me`, 'bob', {
      visibility: 'SANTA_ONLY',
      items: [{ title: 'Private Watch' }],
    });
    await f.req('PATCH', `${G}/${group.id}/admin-participation`, 'admin', {
      isParticipating: false,
    });

    const bobLabeled = S.UpdateMemberLabelResponseSchema.parse(
      (
        await f.req('PATCH', `${G}/${group.id}/members/uid-bob/label`, 'admin', {
          adminLabel: 'Bob Ready',
        })
      ).json(),
    );
    expect(bobLabeled.member.hasWishlist).toBe(true);

    const bobNoop = S.UpdateMemberLabelResponseSchema.parse(
      (
        await f.req('PATCH', `${G}/${group.id}/members/uid-bob/label`, 'admin', {
          adminLabel: 'Bob Ready',
        })
      ).json(),
    );
    expect(bobNoop.member.hasWishlist).toBe(true);

    const carolLabeled = S.UpdateMemberLabelResponseSchema.parse(
      (
        await f.req('PATCH', `${G}/${group.id}/members/uid-carol/label`, 'admin', {
          adminLabel: 'Carol Missing',
        })
      ).json(),
    );
    expect(carolLabeled.member.hasWishlist).toBe(false);

    const adminLabeled = S.UpdateMemberLabelResponseSchema.parse(
      (
        await f.req('PATCH', `${G}/${group.id}/members/uid-admin/label`, 'admin', {
          adminLabel: 'Organizer',
        })
      ).json(),
    );
    expect(adminLabeled.member.hasWishlist).toBeNull();
  });
});
