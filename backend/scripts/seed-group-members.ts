import { createHash } from 'node:crypto';
import { FIRESTORE_COLLECTIONS } from '@ssanta/shared';
import type { Auth } from 'firebase-admin/auth';
import * as Admin from '../src/adapters/firebase-admin.js';
import { FirestoreGroupRepository } from '../src/adapters/firestore-group-repository.js';
import { FirestoreUserProfileRepository } from '../src/adapters/firestore-user-profile-repository.js';
import { DEFAULT_FIREBASE_PROJECT_ID } from '../src/config/env.js';
import { SystemClock } from '../src/ports/clock.js';
import * as Lib from './seed-group-members-lib.js';

const [EXIT_FAILURE, LIST_PAGE_SIZE, COL_GAP] = [1, 1000, 2] as const;
const USAGE = [
  'Usage: npm run seed:members -- (--code <XXXX-XXXX> | --token <tok> | --url <url>) [options]',
  '       npm run seed:members -- --cleanup <runId> [--group <groupId>]',
  `Opts:  --count <1..${Lib.MAX_SEED_COUNT}> (${Lib.DEFAULT_SEED_COUNT}), --locale <en|ru> (${Lib.DEFAULT_LOCALE}), --password <pw>, --run-id <slug>, -h|--help`,
].join('\n');

const envOf = (k: string): string | undefined => process.env[k]?.trim() || undefined;
const sha256 = (v: string): string => createHash('sha256').update(v, 'utf8').digest('hex');

function resolveTarget(): { config: Admin.FirebaseAdminConfig; banner: string } {
  const [authH, fsH] = [envOf('FIREBASE_AUTH_EMULATOR_HOST'), envOf('FIRESTORE_EMULATOR_HOST')];
  const emu = authH !== undefined || fsH !== undefined;
  const proj = envOf('FIREBASE_PROJECT_ID') ?? (emu ? DEFAULT_FIREBASE_PROJECT_ID : undefined);
  const config: Admin.FirebaseAdminConfig = {
    ...(proj !== undefined ? { firebaseProjectId: proj } : {}),
    ...(authH !== undefined ? { firebaseAuthEmulatorHost: authH } : {}),
    ...(fsH !== undefined ? { firestoreEmulatorHost: fsH } : {}),
  };
  const label = proj ?? '(ADC default)';
  const banner = emu
    ? `Target: Firebase Emulators (project=${label}, auth=${authH ?? '-'}, firestore=${fsH ?? '-'})`
    : `Target: LIVE Firebase project (${label})`;
  return { config, banner };
}

function createAuthClient(auth: Auth): Lib.TestAuthAdminClient {
  return {
    createVerifiedUser: async ({ email, password, displayName }) => ({
      uid: (await auth.createUser({ email, password, displayName, emailVerified: true })).uid,
    }),
    async listUsersByEmailPrefix(prefix) {
      const lower = prefix.toLowerCase();
      const matched: Array<{ uid: string; email: string }> = [];
      let token: string | undefined;
      do {
        const page = await auth.listUsers(LIST_PAGE_SIZE, token);
        for (const u of page.users) {
          if (u.email?.toLowerCase().startsWith(lower))
            matched.push({ uid: u.uid, email: u.email });
        }
        token = page.pageToken;
      } while (token !== undefined);
      return matched;
    },
    deleteUser: async (uid) => {
      await auth.deleteUser(uid);
    },
  };
}

function formatTable(rows: ReadonlyArray<readonly string[]>): string {
  const widths = rows[0]!.map((_, c) => Math.max(...rows.map((r) => (r[c] ?? '').length)));
  return rows
    .map((r) => r.map((v, c) => (c < r.length - 1 ? v.padEnd(widths[c]! + COL_GAP) : v)).join(''))
    .join('\n');
}

async function main(): Promise<void> {
  Lib.assertNonProductionSeedEnv(process.env['NODE_ENV']);
  const cmd = Lib.parseSeedMembersArgs(process.argv.slice(2));
  if (cmd.mode === 'help') {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  const { config, banner } = resolveTarget();
  const { auth, firestore } = Admin.createFirebaseAdminClients(config);
  const deps: Lib.SeedMembersDeps = {
    auth: createAuthClient(auth),
    userProfileRepository: new FirestoreUserProfileRepository(firestore),
    groupRepository: new FirestoreGroupRepository(firestore),
    hashCredential: sha256,
    clock: new SystemClock(),
    deleteUserProfileDoc: async (uid) => {
      await firestore.collection(FIRESTORE_COLLECTIONS.users).doc(uid).delete();
    },
  };
  if (cmd.mode === 'cleanup') {
    const r = await Lib.cleanupSeededMembers(deps, {
      runId: cmd.runId,
      ...(cmd.groupId !== undefined ? { groupId: cmd.groupId } : {}),
    });
    const skip = r.skippedNonTestEmails.length;
    const summary = `Cleanup runId=${r.runId}: matched=${r.matchedCount}, leftGroup=${r.leftGroupCount}, profiles=${r.deletedProfileCount}, auth=${r.deletedAuthCount}${skip > 0 ? `, skippedNonTest=${skip}` : ''}`;
    process.stdout.write(`${banner}\n${summary}\n`);
    return;
  }
  const res = await Lib.seedTestMembers(deps, cmd);
  const rows: Array<readonly string[]> = [
    ['Display Name', 'Email', 'Password', 'UID'],
    ...res.users.map((u) => [u.displayName, u.email, u.password, u.uid] as const),
  ];
  const out = [
    banner,
    `Seeded ${res.users.length} test member(s) into group ${res.groupId} (runId=${res.runId}):`,
    formatTable(rows),
    `Cleanup: npm run seed:members -- --cleanup ${res.runId} --group ${res.groupId}`,
  ].join('\n');
  process.stdout.write(`${out}\n`);
}

main().catch((err: unknown) => {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(EXIT_FAILURE);
});
