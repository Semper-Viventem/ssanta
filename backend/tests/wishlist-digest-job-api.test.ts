import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { FirestoreWishlistDigestRepository } from '../src/adapters/firestore-wishlist-digest-repository.js';
import {
  GoogleOidcTokenVerifier,
  type GoogleOidcClient,
  type GoogleOidcTokenPayload,
} from '../src/adapters/google-oidc-token-verifier.js';
import { loadServerConfig } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { buildServer } from '../src/http/build-server.js';
import type { InternalJobOidcVerifier } from '../src/ports/internal-job-oidc-verifier.js';
import type { NotificationSender, OutboundEmailMessage } from '../src/ports/notification-sender.js';
import type { WishlistDigestSweeperRepository } from '../src/ports/wishlist-digest-sweeper-repository.js';
import { createFakeFirestore } from './support/fake-firestore.js';
import { InMemoryWishlistDigestRepository } from './support/in-memory-wishlist-digest-repository.js';
import { createMemoryLogCapture } from './support/memory-log-capture.js';

const NOW = new Date('2026-12-12T15:00:00.000Z');
const BASE_URL = 'https://santa.kulikov.software';
const SECRET = 'super-strong-internal-job-secret-value-32+';
const AUDIENCE = 'https://ssanta-backend-xyz.run.app';
const SERVICE_ACCOUNT = 'scheduler@ssanta-7d0b4.iam.gserviceaccount.com';
const JOB_PATH = S.INTERNAL_FLUSH_WISHLIST_DIGESTS_PATH;

function createJobServer(options: {
  readonly env?: Record<string, string>;
  readonly repo?: WishlistDigestSweeperRepository;
  readonly oidcVerifier?: InternalJobOidcVerifier;
  readonly failEmails?: readonly string[];
}) {
  const sent: OutboundEmailMessage[] = [];
  const failSet = new Set(options.failEmails ?? []);
  const sender: NotificationSender = {
    sendEmail: (msg) => {
      if (failSet.has(msg.to)) return Promise.reject(new Error('Provider error'));
      sent.push(msg);
      return Promise.resolve();
    },
  };
  const capture = createMemoryLogCapture();
  const repo = options.repo ?? new InMemoryWishlistDigestRepository();
  const server = buildServer({
    config: loadServerConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      APP_BASE_URL: BASE_URL,
      ...options.env,
    }),
    clock: { now: () => NOW },
    wishlistDigestSweeperRepository: repo,
    notificationSender: sender,
    ...(options.oidcVerifier !== undefined
      ? { internalJobOidcVerifier: options.oidcVerifier }
      : {}),
    logger: createLogger('info', capture.stream),
  });
  return { server, repo, sent, capture };
}

describe('POST /internal/jobs/flush-wishlist-digests auth & body compatibility (T-16)', () => {
  it('fails closed with 503 when unconfigured, 401 on invalid auth, and accepts secret or OIDC', async () => {
    const unconfigured = createJobServer({});
    try {
      const res = await unconfigured.server.inject({ method: 'POST', url: JOB_PATH });
      expect(res.statusCode).toBe(503);
      expect(res.json().error).toEqual({
        code: 'INTERNAL_ERROR',
        messageKey: 'errors.internalJobAuthNotConfigured',
      });
    } finally {
      await unconfigured.server.close();
    }

    const oidcVerifier: InternalJobOidcVerifier = {
      verifyIdToken: (token, aud, sa) =>
        Promise.resolve(token === 'valid-oidc-jwt' && aud === AUDIENCE && sa === SERVICE_ACCOUNT),
    };
    const configured = createJobServer({
      env: {
        INTERNAL_JOB_SECRET: SECRET,
        INTERNAL_JOB_OIDC_AUDIENCE: AUDIENCE,
        INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL: SERVICE_ACCOUNT,
      },
      oidcVerifier,
    });
    try {
      expect((await configured.server.inject({ method: 'POST', url: JOB_PATH })).statusCode).toBe(
        401,
      );
      expect(
        (
          await configured.server.inject({
            method: 'POST',
            url: JOB_PATH,
            headers: { 'x-internal-job-secret': 'wrong-secret' },
          })
        ).statusCode,
      ).toBe(401);
      expect(
        (
          await configured.server.inject({
            method: 'POST',
            url: JOB_PATH,
            headers: { authorization: 'Bearer bad-jwt' },
          })
        ).statusCode,
      ).toBe(401);

      // Bare empty POST with omitted Content-Type
      const bareRes = await configured.server.inject({
        method: 'POST',
        url: JOB_PATH,
        headers: { 'x-internal-job-secret': SECRET },
      });
      expect(bareRes.statusCode).toBe(200);
      expect(bareRes.headers['cache-control']).toBe('no-store');

      // JSON {} body with OIDC Bearer
      const jsonEmptyRes = await configured.server.inject({
        method: 'POST',
        url: JOB_PATH,
        headers: { authorization: 'Bearer valid-oidc-jwt', 'content-type': 'application/json' },
        payload: '{}',
      });
      expect(jsonEmptyRes.statusCode).toBe(200);

      // Empty body with Content-Type: application/json
      const jsonBlankRes = await configured.server.inject({
        method: 'POST',
        url: JOB_PATH,
        headers: { 'x-internal-job-secret': SECRET, 'content-type': 'application/json' },
        payload: '',
      });
      expect(jsonBlankRes.statusCode).toBe(200);

      // Unknown body / malformed JSON rejected with 400 VALIDATION_ERROR
      const extraRes = await configured.server.inject({
        method: 'POST',
        url: JOB_PATH,
        headers: { 'x-internal-job-secret': SECRET },
        payload: { unexpected: true },
      });
      expect(extraRes.statusCode).toBe(400);
      expect(extraRes.json().error.code).toBe('VALIDATION_ERROR');

      const badJsonRes = await configured.server.inject({
        method: 'POST',
        url: JOB_PATH,
        headers: { 'x-internal-job-secret': SECRET, 'content-type': 'application/json' },
        payload: '{malformed',
      });
      expect(badJsonRes.statusCode).toBe(400);
      expect(badJsonRes.json().error.code).toBe('VALIDATION_ERROR');
    } finally {
      await configured.server.close();
    }
  });
});

function seedMixedDigestSweepRepository(): {
  readonly repo: InMemoryWishlistDigestRepository;
  readonly rawDigestIds: readonly string[];
} {
  const repo = new InMemoryWishlistDigestRepository();
  const [id1, id2, idFailClaim, idFailSend] = [
    'draw1_uidGifteeSecret1',
    'draw1_uidGifteeSecret2',
    'draw1_uidGifteeFailClaim',
    'draw1_uidGifteeFailSend',
  ];
  repo.dueRefs = [
    { groupId: 'grp-1', digestId: id1 },
    { groupId: 'grp-2', digestId: id2 },
    { groupId: 'grp-3', digestId: 'draw1_cancelled' },
    { groupId: 'grp-4', digestId: 'draw1_skipped' },
    { groupId: 'grp-5', digestId: idFailClaim },
    { groupId: 'grp-6', digestId: idFailSend },
  ];
  repo.setClaimResult('grp-1', id1, () =>
    Promise.resolve({
      outcome: 'claimed',
      payload: {
        groupId: 'grp-1',
        digestId: id1,
        groupName: 'Office Santa',
        gifteeDisplayName: 'Bob',
        gifteeAdminLabel: null,
        changeCount: 1,
        santaEmail: 'santa.en@secret.test',
        santaLocale: 'en',
        claimedAtIso: NOW.toISOString(),
      },
    }),
  );
  repo.setClaimResult('grp-2', id2, () =>
    Promise.resolve({
      outcome: 'claimed',
      payload: {
        groupId: 'grp-2',
        digestId: id2,
        groupName: 'Family Santa',
        gifteeDisplayName: 'Carol',
        gifteeAdminLabel: 'Carol (Design)',
        changeCount: 4,
        santaEmail: 'santa.ru@secret.test',
        santaLocale: 'ru',
        claimedAtIso: NOW.toISOString(),
      },
    }),
  );
  repo.setClaimResult('grp-3', 'draw1_cancelled', () => Promise.resolve({ outcome: 'cancelled' }));
  repo.setClaimResult('grp-4', 'draw1_skipped', () => Promise.resolve({ outcome: 'skipped' }));
  repo.setClaimResult('grp-5', idFailClaim, () =>
    Promise.reject(new Error(`Malformed digest ${idFailClaim}`)),
  );
  repo.setClaimResult('grp-6', idFailSend, () =>
    Promise.resolve({
      outcome: 'claimed',
      payload: {
        groupId: 'grp-6',
        digestId: idFailSend,
        groupName: 'Failing Group',
        gifteeDisplayName: 'Dave',
        gifteeAdminLabel: null,
        changeCount: 2,
        santaEmail: 'failing.santa@secret.test',
        santaLocale: 'en',
        claimedAtIso: NOW.toISOString(),
      },
    }),
  );
  return { repo, rawDigestIds: [id1, id2, idFailClaim, idFailSend] };
}

describe('POST /internal/jobs/flush-wishlist-digests sweep accounting & secrecy (T-14, T-16)', () => {
  it('delivers localized digests, isolates per-item failures, and logs zero digestId or PII', async () => {
    const { repo, rawDigestIds } = seedMixedDigestSweepRepository();
    const f = createJobServer({
      env: { INTERNAL_JOB_SECRET: SECRET },
      repo,
      failEmails: ['failing.santa@secret.test'],
    });
    try {
      const res = await f.server.inject({
        method: 'POST',
        url: JOB_PATH,
        headers: { 'x-internal-job-secret': SECRET },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        scannedCount: 6,
        sentCount: 2,
        cancelledCount: 1,
        skippedCount: 1,
        failedCount: 2,
      });

      expect(f.sent).toHaveLength(2);
      for (const msg of f.sent) {
        expect(msg.category).toBe('WISHLIST_UPDATED');
        expect(msg.idempotencyKey).toMatch(/^wishlist-digest:[0-9a-f]{16}:/);
        expect(msg.idempotencyKey).not.toContain('uidGifteeSecret');
      }
      expect(f.sent[0]?.locale).toBe('en');
      expect(f.sent[1]?.locale).toBe('ru');

      const rawLogs = f.capture.readRaw();
      for (const secret of [
        SECRET,
        ...rawDigestIds,
        'santa.en@secret.test',
        'santa.ru@secret.test',
        'failing.santa@secret.test',
      ]) {
        expect(rawLogs).not.toContain(secret);
      }
    } finally {
      await f.server.close();
    }
  });
});

const PRIVATE_WISHLIST_ITEM = {
  id: 'item-secret-1',
  title: 'Private Espresso Grinder X9000',
  url: 'https://shop.secret.test/grinder-x9000',
  notes: 'Only matte black finish please',
  approxPrice: 149.99,
  currency: 'USD',
} as const;

function seedPrivateWishlistDigestFixture(docs: Map<string, Record<string, unknown>>): void {
  const pastTs = Timestamp.fromDate(new Date('2026-12-12T14:40:00.000Z'));
  docs.set('groups/grp-privacy', {
    id: 'grp-privacy',
    name: 'Office Santa',
    description: null,
    budgetAmount: 150,
    budgetCurrency: 'USD',
    exchangeDate: '2026-12-24',
    adminUid: 'uid-santa',
    memberCount: 3,
    status: 'DRAWN',
    preArchiveStatus: null,
    inviteEnabled: false,
    inviteTokenHash: null,
    inviteTokenCiphertext: null,
    inviteEmailCount: 0,
    activeDrawId: 'draw-1',
    drawCount: 1,
    createdAt: pastTs,
    updatedAt: pastTs,
  });
  docs.set('groups/grp-privacy/members/uid-santa', {
    uid: 'uid-santa',
    groupId: 'grp-privacy',
    displayNameSnapshot: 'Alice Santa',
    avatarUrlSnapshot: null,
    role: 'ADMIN',
    isParticipating: true,
    joinedAt: pastTs,
    updatedAt: pastTs,
  });
  docs.set('groups/grp-privacy/members/uid-giftee', {
    uid: 'uid-giftee',
    groupId: 'grp-privacy',
    displayNameSnapshot: 'Bob Giftee',
    avatarUrlSnapshot: null,
    role: 'MEMBER',
    isParticipating: true,
    joinedAt: pastTs,
    updatedAt: pastTs,
  });
  docs.set('users/uid-santa', {
    email: 'santa.privacy@secret.test',
    locale: 'en',
    notificationPrefs: { wishlistUpdates: true, anonymousQa: true },
  });
  docs.set('groups/grp-privacy/wishlists/uid-giftee', {
    ownerUid: 'uid-giftee',
    visibility: 'SANTA_ONLY',
    items: [{ ...PRIVATE_WISHLIST_ITEM, createdAt: pastTs, updatedAt: pastTs }],
    updatedAt: pastTs,
  });
  docs.set('groups/grp-privacy/wishlistDigests/draw-1_uid-giftee', {
    id: 'draw-1_uid-giftee',
    groupId: 'grp-privacy',
    drawId: 'draw-1',
    gifteeUid: 'uid-giftee',
    santaUid: 'uid-santa',
    status: 'PENDING',
    changeCount: 2,
    sendAfterAt: pastTs,
    sentAt: null,
    updatedAt: pastTs,
  });
}

describe('POST /internal/jobs/flush-wishlist-digests private wishlist secrecy (T-16)', () => {
  it('never leaks private wishlist item title, URL, note, or price in rendered digest emails', async () => {
    const fake = createFakeFirestore();
    seedPrivateWishlistDigestFixture(fake.docs);
    const f = createJobServer({
      env: { INTERNAL_JOB_SECRET: SECRET },
      repo: new FirestoreWishlistDigestRepository(fake.client),
    });
    try {
      const res = await f.server.inject({
        method: 'POST',
        url: JOB_PATH,
        headers: { 'x-internal-job-secret': SECRET },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().sentCount).toBe(1);
      expect(f.sent).toHaveLength(1);
      const email = f.sent[0]!;
      expect(email.html).toContain(`${BASE_URL}/groups/grp-privacy`);
      for (const forbidden of [
        PRIVATE_WISHLIST_ITEM.title,
        PRIVATE_WISHLIST_ITEM.url,
        PRIVATE_WISHLIST_ITEM.notes,
        String(PRIVATE_WISHLIST_ITEM.approxPrice),
      ]) {
        expect(email.subject).not.toContain(forbidden);
        expect(email.html).not.toContain(forbidden);
        expect(email.text).not.toContain(forbidden);
      }
    } finally {
      await f.server.close();
    }
  });
});

describe('GoogleOidcTokenVerifier', () => {
  it('validates Google issuer, optional service account email, and fails closed on errors', async () => {
    const makeVerifier = (payload: GoogleOidcTokenPayload | undefined | 'throw') => {
      const client: GoogleOidcClient = {
        verifyIdToken: () =>
          payload === 'throw'
            ? Promise.reject(new Error('Invalid signature'))
            : Promise.resolve({ getPayload: () => payload }),
      };
      return new GoogleOidcTokenVerifier(client);
    };

    expect(
      await makeVerifier({
        iss: 'https://accounts.google.com',
        email: SERVICE_ACCOUNT,
        email_verified: true,
      }).verifyIdToken('tok', AUDIENCE, SERVICE_ACCOUNT),
    ).toBe(true);
    expect(
      await makeVerifier({
        iss: 'accounts.google.com',
      }).verifyIdToken('tok', AUDIENCE),
    ).toBe(true);
    expect(
      await makeVerifier({
        iss: 'https://evil.example.com',
        email: SERVICE_ACCOUNT,
        email_verified: true,
      }).verifyIdToken('tok', AUDIENCE, SERVICE_ACCOUNT),
    ).toBe(false);
    expect(
      await makeVerifier({
        iss: 'https://accounts.google.com',
        email: 'other@ssanta-7d0b4.iam.gserviceaccount.com',
        email_verified: true,
      }).verifyIdToken('tok', AUDIENCE, SERVICE_ACCOUNT),
    ).toBe(false);
    expect(
      await makeVerifier({
        iss: 'https://accounts.google.com',
        email: SERVICE_ACCOUNT,
        email_verified: false,
      }).verifyIdToken('tok', AUDIENCE, SERVICE_ACCOUNT),
    ).toBe(false);
    expect(await makeVerifier(undefined).verifyIdToken('tok', AUDIENCE)).toBe(false);
    expect(await makeVerifier('throw').verifyIdToken('tok', AUDIENCE)).toBe(false);
  });
});
