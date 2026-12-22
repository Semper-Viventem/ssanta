import { createHash } from 'node:crypto';
import { formatInviteCode } from '@ssanta/shared';
import { describe, expect, it } from 'vitest';
import * as Lib from '../scripts/seed-group-members-lib.js';
import type * as ProfileRepo from '../src/ports/user-profile-repository.js';
import { InMemoryGroupRepository } from './support/in-memory-group-repository.js';

const CODE = 'ABCD2345';
const TOKEN = 'test-invite-token-xyz123';
const GROUP_ID = 'grp-1';
const ADMIN_UID = 'admin-1';
const NOW = new Date('2026-12-11T10:00:00.000Z');
const sha256 = (v: string) => createHash('sha256').update(v, 'utf8').digest('hex');

function createHarness() {
  const authUsers = new Map<string, { uid: string; email: string }>();
  const profiles = new Map<string, ProfileRepo.StoredUserProfile>();
  const groupRepository = new InMemoryGroupRepository();
  let seq = 0;

  const auth: Lib.TestAuthAdminClient = {
    createVerifiedUser: async ({ email }) => {
      const uid = `uid-${(seq += 1)}`;
      authUsers.set(uid, { uid, email });
      return { uid };
    },
    listUsersByEmailPrefix: async (prefix) =>
      [...authUsers.values()].filter((u) => u.email.toLowerCase().startsWith(prefix.toLowerCase())),
    deleteUser: async (uid) => {
      authUsers.delete(uid);
    },
  };
  const userProfileRepository: ProfileRepo.UserProfileRepository = {
    findByUid: async (uid) => profiles.get(uid) ?? null,
    createIfAbsent: async (p) =>
      profiles.has(p.uid) ? profiles.get(p.uid)! : (profiles.set(p.uid, p), p),
    updateWithMemberSnapshotFanout: async (uid, patch) => {
      const prev = profiles.get(uid);
      return prev ? (profiles.set(uid, { ...prev, ...patch }), profiles.get(uid)!) : null;
    },
  };
  const deps: Lib.SeedMembersDeps = {
    auth,
    userProfileRepository,
    groupRepository,
    hashCredential: sha256,
    clock: { now: () => new Date(NOW) },
    deleteUserProfileDoc: async (uid) => void profiles.delete(uid),
  };
  const createGroup = () =>
    groupRepository.createGroup({
      groupId: GROUP_ID,
      name: 'Winter Exchange',
      description: null,
      budgetAmount: 50,
      budgetCurrency: 'USD',
      exchangeDate: '2026-12-25',
      admin: { uid: ADMIN_UID, displayName: 'Organizer', avatarUrl: null },
      isParticipating: true,
      generateInvite: () => ({
        tokenHash: sha256(TOKEN),
        tokenCiphertext: 'ct-t',
        codeHash: sha256(CODE),
        codeCiphertext: 'ct-c',
      }),
      now: NOW,
    });
  return { authUsers, profiles, groupRepository, deps, createGroup };
}

describe('assertNonProductionSeedEnv & CLI arg parsing', () => {
  it('blocks production env and allows non-production values', () => {
    expect(() => Lib.assertNonProductionSeedEnv('production')).toThrow(/production/i);
    for (const ok of ['development', 'test', undefined]) {
      expect(() => Lib.assertNonProductionSeedEnv(ok)).not.toThrow();
    }
  });

  it('parses URLs, seed/cleanup/help args, and rejects invalid arguments', () => {
    expect(Lib.extractTokenFromInviteUrl(`https://ssanta.app/invite/${TOKEN}?a=1`)).toBe(TOKEN);
    expect(Lib.extractTokenFromInviteUrl(`/invite/${TOKEN}/`)).toBe(TOKEN);
    expect(() => Lib.extractTokenFromInviteUrl('ftp://ssanta.app/invite/abc')).toThrow();
    expect(() => Lib.extractTokenFromInviteUrl('https://ssanta.app/groups/abc')).toThrow();
    expect(Lib.parseSeedMembersArgs(['--help'])).toEqual({ mode: 'help' });
    expect(Lib.parseSeedMembersArgs(['-h'])).toEqual({ mode: 'help' });

    const byCode = Lib.parseSeedMembersArgs(['--code', formatInviteCode(CODE)]);
    expect(byCode.mode).toBe('seed');
    if (byCode.mode === 'seed') {
      expect(byCode.invite).toEqual({ kind: 'code', code: 'ABCD-2345' });
      expect([byCode.count, byCode.locale, byCode.password.length]).toEqual([5, 'en', 16]);
      expect(byCode.runId).toMatch(/^[0-9a-f]{6}$/);
    }
    const tokCmd = Lib.parseSeedMembersArgs(
      `--token ${TOKEN} --count=3 --locale ru --password Secret1! --run-id e2e_1`.split(' '),
    );
    expect(tokCmd).toEqual({
      mode: 'seed',
      invite: { kind: 'token', token: TOKEN },
      count: 3,
      locale: 'ru',
      password: 'Secret1!',
      runId: 'e2e_1',
    });
    const byUrl = Lib.parseSeedMembersArgs(['--url', `http://localhost:5173/invite/${TOKEN}`]);
    expect(byUrl.mode === 'seed' && byUrl.invite).toEqual({ kind: 'token', token: TOKEN });
    expect(Lib.parseSeedMembersArgs(['--cleanup', 'abc123', '--group', GROUP_ID])).toEqual({
      mode: 'cleanup',
      runId: 'abc123',
      groupId: GROUP_ID,
    });
    const badCases = [
      '',
      `--code ${CODE} --token ${TOKEN}`,
      `--code ${CODE} --count 0`,
      `--code ${CODE} --count 100`,
      `--code ${CODE} --locale de`,
      `--cleanup abc --code ${CODE}`,
      `--code ${CODE} --group ${GROUP_ID}`,
      '--bad x',
    ];
    for (const c of badCases) {
      expect(() => Lib.parseSeedMembersArgs(c ? c.split(' ') : [])).toThrow();
    }
  });
});

describe('seedTestMembers & cleanupSeededMembers', () => {
  it('seeds @ssanta.test members via code (normalized) & token, and hints cleanup on error', async () => {
    const { authUsers, profiles, groupRepository, deps, createGroup } = createHarness();
    await createGroup();
    const byCode = await Lib.seedTestMembers(deps, {
      invite: { kind: 'code', code: 'abcd2345' },
      count: 4,
      locale: 'ru',
      runId: 'dev01',
      password: 'TestPassword1!',
    });
    expect([byCode.groupId, byCode.users.length]).toEqual([GROUP_ID, 4]);
    expect(byCode.users[0]?.email).toBe(`test-santa-dev01-01@${Lib.TEST_USER_EMAIL_DOMAIN}`);
    expect(byCode.users[0]?.displayName).toBe(Lib.FESTIVE_DISPLAY_NAMES[0]);
    expect(Lib.formatFestiveDisplayName(17)).toBe(`${Lib.FESTIVE_DISPLAY_NAMES[0]} #2`);
    expect(profiles.get(byCode.users[0]!.uid)?.locale).toBe('ru');

    const byTok = await Lib.seedTestMembers(deps, {
      invite: { kind: 'token', token: TOKEN },
      count: 2,
      runId: 'tok01',
    });
    expect([byTok.users.length, authUsers.size]).toEqual([2, 6]);
    const d = await groupRepository.findGroupDetail(GROUP_ID, ADMIN_UID);
    expect(d.kind === 'ok' && [d.detail.members.length, d.detail.participatingCount]).toEqual([
      7, 7,
    ]);
    const bad = { invite: { kind: 'token' as const, token: 'bad' }, count: 2, runId: 'f9' };
    await expect(Lib.seedTestMembers(deps, bad)).rejects.toThrow(/0 succeeded.*--cleanup f9/);
  });

  it('cleans up seeded users and refuses to delete non-@ssanta.test accounts', async () => {
    const { authUsers, profiles, groupRepository, deps, createGroup } = createHarness();
    await createGroup();
    const s = await Lib.seedTestMembers(deps, {
      invite: { kind: 'code', code: CODE },
      count: 2,
      runId: 'c1',
    });
    await groupRepository.leaveGroup(GROUP_ID, s.users[0]!.uid, NOW);

    const [realUid, realEmail, iso] = ['real-1', 'test-santa-c1-99@gmail.com', NOW.toISOString()];
    authUsers.set(realUid, { uid: realUid, email: realEmail });
    const base = { uid: realUid, displayName: 'Real User', avatarUrl: null };
    const prefs = { wishlistUpdates: true, anonymousQa: true };
    const profile = {
      ...base,
      avatarStoragePath: null,
      email: realEmail,
      locale: 'en' as const,
      notificationPrefs: prefs,
    };
    profiles.set(realUid, { ...profile, createdAt: iso, updatedAt: iso });
    const member = {
      ...base,
      adminLabel: null,
      role: 'MEMBER' as const,
      isParticipating: true,
      hasWishlist: null,
      joinedAt: iso,
    };
    groupRepository.seedMember(GROUP_ID, member);

    const res = await Lib.cleanupSeededMembers(deps, { runId: 'c1', groupId: GROUP_ID });
    expect([
      res.matchedCount,
      res.leftGroupCount,
      res.deletedProfileCount,
      res.deletedAuthCount,
    ]).toEqual([2, 1, 2, 2]);
    expect(res.skippedNonTestEmails).toEqual([realEmail]);
    expect([authUsers.has(realUid), profiles.has(realUid)]).toEqual([true, true]);
    const d = await groupRepository.findGroupDetail(GROUP_ID, ADMIN_UID);
    expect(d.kind === 'ok' && d.detail.members.map((m) => m.uid)).toEqual([ADMIN_UID, realUid]);
  });
});
