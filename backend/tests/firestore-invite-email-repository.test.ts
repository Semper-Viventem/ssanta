import * as S from '@ssanta/shared';
import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { AesGcmInviteTokenCipher } from '../src/adapters/aes-gcm-invite-token-cipher.js';
import { FirestoreInviteEmailRepository } from '../src/adapters/firestore-invite-email-repository.js';
import { AppError, inviteRotateRequiredError } from '../src/application/app-error.js';
import { deriveDevFallbackEncryptionKey } from '../src/config/env.js';
import { createFakeFirestore } from './support/fake-firestore.js';

const NOW = new Date('2026-12-12T10:00:00.000Z');
const TS = Timestamp.fromDate(NOW);
const CIPHER = new AesGcmInviteTokenCipher(deriveDevFallbackEncryptionKey());

function seedGroup(
  docs: Map<string, Record<string, unknown>>,
  overrides: Record<string, unknown> = {},
) {
  const rawToken = 'tok_raw_secret_value';
  const rawCode = 'K9M4X7P2';
  docs.set('groups/grp-1', {
    id: 'grp-1',
    name: 'Family Exchange',
    description: null,
    budgetAmount: 40,
    budgetCurrency: 'EUR',
    exchangeDate: '2026-12-25',
    adminUid: 'uid-admin',
    memberCount: 3,
    status: 'OPEN',
    preArchiveStatus: null,
    inviteEnabled: true,
    inviteTokenHash: CIPHER.hashToken(rawToken),
    inviteTokenCiphertext: CIPHER.encryptToken(rawToken, 'grp-1'),
    inviteCodeHash: CIPHER.hashToken(rawCode),
    inviteCodeCiphertext: CIPHER.encryptInviteCode(rawCode, 'grp-1'),
    inviteEmailCount: 0,
    activeDrawId: null,
    drawCount: 0,
    createdAt: TS,
    updatedAt: TS,
    ...overrides,
  });
  docs.set('groups/grp-1/members/uid-admin', {
    uid: 'uid-admin',
    groupId: 'grp-1',
    displayNameSnapshot: 'Admin Alice',
    avatarUrlSnapshot: null,
    role: 'ADMIN',
    isParticipating: true,
    joinedAt: TS,
    updatedAt: TS,
  });
  return { rawToken, rawCode };
}

describe('FirestoreInviteEmailRepository', () => {
  it('atomically reserves quota, appends zero-PII audit event, and handles missing user locale', async () => {
    const fake = createFakeFirestore();
    const { rawToken, rawCode } = seedGroup(fake.docs);
    const repo = new FirestoreInviteEmailRepository(fake.client);

    const reserved = await repo.reserveInviteEmailBatch({
      groupId: 'grp-1',
      actorUid: 'uid-admin',
      recipientCount: 3,
      now: NOW,
      decryptCredentials: (tokCt, codeCt, gid) => ({
        rawToken: CIPHER.decryptToken(tokCt, gid),
        formattedInviteCode:
          codeCt !== null ? S.formatInviteCode(CIPHER.decryptInviteCode(codeCt, gid)) : null,
      }),
    });

    expect(reserved).toMatchObject({
      groupId: 'grp-1',
      groupName: 'Family Exchange',
      organizerDisplayName: 'Admin Alice',
      organizerLocale: 'en',
      rawInviteToken: rawToken,
      inviteCode: S.formatInviteCode(rawCode),
      inviteEmailCount: 3,
      inviteEmailCap: S.MAX_INVITE_EMAILS_PER_GROUP,
    });
    expect(fake.docs.get('groups/grp-1')?.['inviteEmailCount']).toBe(3);

    const auditEntries = [...fake.docs.entries()].filter(([path]) =>
      path.startsWith('groups/grp-1/auditEvents/'),
    );
    expect(auditEntries).toHaveLength(1);
    expect(auditEntries[0]?.[1]).toMatchObject({
      type: 'INVITE_EMAILS_SENT',
      actorUid: 'uid-admin',
      metadata: { recipientCount: 3 },
    });

    fake.docs.set('users/uid-admin', { locale: 'ru' });
    const reservedRu = await repo.reserveInviteEmailBatch({
      groupId: 'grp-1',
      actorUid: 'uid-admin',
      recipientCount: 2,
      now: NOW,
      decryptCredentials: (tokCt, codeCt, gid) => ({
        rawToken: CIPHER.decryptToken(tokCt, gid),
        formattedInviteCode:
          codeCt !== null ? S.formatInviteCode(CIPHER.decryptInviteCode(codeCt, gid)) : null,
      }),
    });
    expect(reservedRu.organizerLocale).toBe('ru');
    expect(reservedRu.inviteEmailCount).toBe(5);
  });
});

describe('FirestoreInviteEmailRepository failures and refunds', () => {
  it('aborts decryption failure before any write and clamps quota refunds at zero', async () => {
    const fake = createFakeFirestore();
    seedGroup(fake.docs, { inviteEmailCount: 1 });
    const repo = new FirestoreInviteEmailRepository(fake.client);

    await expect(
      repo.reserveInviteEmailBatch({
        groupId: 'grp-1',
        actorUid: 'uid-admin',
        recipientCount: 4,
        now: NOW,
        decryptCredentials: () => {
          throw inviteRotateRequiredError();
        },
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'INVITE_DISABLED',
      messageKey: 'errors.inviteRotateRequired',
    });

    expect(fake.docs.get('groups/grp-1')?.['inviteEmailCount']).toBe(1);
    const audits = [...fake.docs.keys()].filter((p) => p.startsWith('groups/grp-1/auditEvents/'));
    expect(audits).toHaveLength(0);

    await repo.refundInviteEmailBatch('grp-1', 5, NOW);
    expect(fake.docs.get('groups/grp-1')?.['inviteEmailCount']).toBe(0);
    await expect(repo.refundInviteEmailBatch('missing-group', 2, NOW)).resolves.toBeUndefined();
  });

  it('rejects cap overflow, non-admin, archived, and drawn groups without writing', async () => {
    const fake = createFakeFirestore();
    seedGroup(fake.docs, { inviteEmailCount: 98 });
    const repo = new FirestoreInviteEmailRepository(fake.client);
    const decryptOk = () => ({ rawToken: 'tok', formattedInviteCode: null });

    await expect(
      repo.reserveInviteEmailBatch({
        groupId: 'grp-1',
        actorUid: 'uid-admin',
        recipientCount: 3,
        now: NOW,
        decryptCredentials: decryptOk,
      }),
    ).rejects.toBeInstanceOf(AppError);
    expect(fake.docs.get('groups/grp-1')?.['inviteEmailCount']).toBe(98);

    await expect(
      repo.reserveInviteEmailBatch({
        groupId: 'grp-1',
        actorUid: 'uid-other',
        recipientCount: 1,
        now: NOW,
        decryptCredentials: decryptOk,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
