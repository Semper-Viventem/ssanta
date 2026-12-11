import { randomBytes } from 'node:crypto';
import * as Shared from '@ssanta/shared';
import { AppError } from '../src/application/app-error.js';
import { getOrBootstrapUserProfile } from '../src/application/get-or-bootstrap-user-profile.js';
import type { Clock } from '../src/ports/clock.js';
import type { GroupRepository } from '../src/ports/group-repository.js';
import type { UserProfileRepository } from '../src/ports/user-profile-repository.js';

export const TEST_USER_EMAIL_DOMAIN = 'ssanta.test';
export const DEFAULT_SEED_COUNT = 5;
export const MAX_SEED_COUNT = 99;
export const DEFAULT_LOCALE: Shared.Locale = 'en';
const TEST_USER_EMAIL_PREFIX = 'test-santa-';
const MIN_SEED_COUNT = 1;
const MIN_PW_LEN = 6;
const PW_BYTES = 12;
const RUN_ID_BYTES = 3;
const PAD_WIDTH = 2;
const INVITE_SEGS = 2;
const RUN_ID_RE = /^[a-zA-Z0-9_-]{1,32}$/;
const INT_RE = /^\d+$/;
const SEED_FLAGS = '--code,--token,--url,--count,--locale,--password,--run-id'.split(',');
const VALUE_FLAGS = new Set([...SEED_FLAGS, '--cleanup', '--group']);

export const FESTIVE_DISPLAY_NAMES: readonly string[] = (
  'Holly Frost|Nicholas Pine|Clara Bell|Jack Winter|Noelle Star|Robin Hearth|' +
  'Ivy Garland|Felix Evergreen|Ruby Mistletoe|Arthur Chimney|Mina Snow|Leo Gingerbread|' +
  'Sora Tinsel|Oskar Sleigh|Nora Candle|Toby Nutcracker'
).split('|');

export interface TestAuthAdminClient {
  createVerifiedUser(i: {
    email: string;
    password: string;
    displayName: string;
  }): Promise<{ uid: string }>;
  listUsersByEmailPrefix(prefix: string): Promise<readonly { uid: string; email: string }[]>;
  deleteUser(uid: string): Promise<void>;
}
export interface SeedMembersDeps {
  readonly auth: TestAuthAdminClient;
  readonly userProfileRepository: UserProfileRepository;
  readonly groupRepository: GroupRepository;
  readonly hashCredential: (value: string) => string;
  readonly clock: Clock;
  readonly deleteUserProfileDoc?: (uid: string) => Promise<void>;
}
export type SeedInviteTarget =
  | { readonly kind: 'code'; readonly code: string }
  | { readonly kind: 'token'; readonly token: string };
export interface SeedTestMembersOptions {
  readonly invite: SeedInviteTarget;
  readonly count?: number;
  readonly locale?: Shared.Locale;
  readonly password?: string;
  readonly runId?: string;
}
export interface CleanupSeededMembersOptions {
  readonly runId: string;
  readonly groupId?: string;
}
export type SeedMembersCliCommand =
  | { readonly mode: 'help' }
  | ({ readonly mode: 'cleanup' } & CleanupSeededMembersOptions)
  | ({ readonly mode: 'seed' } & Required<SeedTestMembersOptions>);
export interface SeededTestUser {
  readonly uid: string;
  readonly email: string;
  readonly password: string;
  readonly displayName: string;
  readonly locale: Shared.Locale;
}
export interface SeedTestMembersResult {
  readonly runId: string;
  readonly groupId: string;
  readonly users: readonly SeededTestUser[];
}
export interface CleanupSeededMembersResult {
  readonly runId: string;
  readonly matchedCount: number;
  readonly leftGroupCount: number;
  readonly deletedProfileCount: number;
  readonly deletedAuthCount: number;
  readonly skippedNonTestEmails: readonly string[];
}

const genPassword = () => randomBytes(PW_BYTES).toString('base64url');
const genRunId = () => randomBytes(RUN_ID_BYTES).toString('hex');
export const buildTestUserEmailPrefix = (runId: string) => `${TEST_USER_EMAIL_PREFIX}${runId}-`;
export const buildTestUserEmail = (runId: string, i: number) =>
  `${buildTestUserEmailPrefix(runId)}${String(i).padStart(PAD_WIDTH, '0')}@${TEST_USER_EMAIL_DOMAIN}`;
export const isTestUserEmail = (email: string) =>
  email.trim().toLowerCase().endsWith(`@${TEST_USER_EMAIL_DOMAIN}`);

export function formatFestiveDisplayName(oneBasedIndex: number): string {
  const zero = oneBasedIndex - 1;
  const base = FESTIVE_DISPLAY_NAMES[zero % FESTIVE_DISPLAY_NAMES.length]!;
  const cycle = Math.floor(zero / FESTIVE_DISPLAY_NAMES.length) + 1;
  return cycle === 1 ? base : `${base} #${cycle}`;
}

export function assertNonProductionSeedEnv(nodeEnv: string | undefined): void {
  if (nodeEnv?.trim().toLowerCase() === 'production') {
    throw new Error('Refusing to run test member seeding/cleanup when NODE_ENV=production');
  }
}

function assertRunId(runId: string): string {
  const trimmed = runId.trim();
  if (!RUN_ID_RE.test(trimmed)) throw new Error('Invalid run ID: expected 1-32 [a-zA-Z0-9_-]');
  return trimmed;
}

function resolveSeedConfig(opts: Omit<SeedTestMembersOptions, 'invite'>) {
  const count = opts.count ?? DEFAULT_SEED_COUNT;
  if (!Number.isInteger(count) || count < MIN_SEED_COUNT || count > MAX_SEED_COUNT) {
    throw new Error(`Invalid seed count: expected ${MIN_SEED_COUNT}..${MAX_SEED_COUNT}`);
  }
  const loc = Shared.LocaleSchema.safeParse(opts.locale ?? DEFAULT_LOCALE);
  if (!loc.success) throw new Error('Invalid locale: expected en or ru');
  const password = opts.password ?? genPassword();
  if (password.length < MIN_PW_LEN) throw new Error(`Password must be >= ${MIN_PW_LEN} chars`);
  return { count, locale: loc.data, password, runId: assertRunId(opts.runId ?? genRunId()) };
}

export function extractTokenFromInviteUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const isRel = trimmed.startsWith('/');
  let url: URL;
  try {
    url = isRel ? new URL(trimmed, 'http://localhost') : new URL(trimmed);
  } catch {
    throw new Error('Invalid invite URL: expected http(s)://.../invite/<token>');
  }
  const validProto = isRel || url.protocol === 'http:' || url.protocol === 'https:';
  const segs = url.pathname.split('/').filter(Boolean);
  if (!validProto || segs.length !== INVITE_SEGS || segs[0] !== 'invite') {
    throw new Error('Invalid invite URL: expected http(s)://.../invite/<token>');
  }
  let token: string;
  try {
    token = decodeURIComponent(segs[1]!);
  } catch {
    throw new Error('Invalid invite URL: malformed token encoding');
  }
  const res = Shared.InviteTokenParamsSchema.safeParse({ token });
  if (!res.success) throw new Error('Invalid invite token in URL');
  return res.data.token;
}

function collectFlags(argv: readonly string[]): { help: boolean; flags: Map<string, string> } {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i]!;
    if (raw === '--help' || raw === '-h') return { help: true, flags };
    const eq = raw.indexOf('=');
    const flag = eq >= 0 ? raw.slice(0, eq) : raw;
    if (!VALUE_FLAGS.has(flag)) throw new Error(`Unknown argument: ${raw}`);
    if (flags.has(flag)) throw new Error(`Duplicate flag: ${flag}`);
    const val = eq >= 0 ? raw.slice(eq + 1) : argv[(i += 1)];
    if (!val?.trim()) throw new Error(`Missing value for ${flag}`);
    flags.set(flag, val);
  }
  return { help: false, flags };
}

function parseInviteTarget(flags: ReadonlyMap<string, string>): SeedInviteTarget {
  const [code, token, url] = [flags.get('--code'), flags.get('--token'), flags.get('--url')];
  if ([code, token, url].filter((v) => v !== undefined).length !== 1) {
    throw new Error('Exactly one of --code, --token, or --url must be provided');
  }
  if (code !== undefined) {
    if (Shared.normalizeInviteCode(code) === null) throw new Error('Invalid --code value');
    return { kind: 'code', code };
  }
  if (token !== undefined) {
    const res = Shared.InviteTokenParamsSchema.safeParse({ token });
    if (!res.success) throw new Error('Invalid --token value');
    return { kind: 'token', token: res.data.token };
  }
  return { kind: 'token', token: extractTokenFromInviteUrl(url!) };
}

export function parseSeedMembersArgs(argv: readonly string[]): SeedMembersCliCommand {
  const { help, flags } = collectFlags(argv);
  if (help) return { mode: 'help' };
  const cleanupRunId = flags.get('--cleanup');
  if (cleanupRunId !== undefined) {
    for (const f of SEED_FLAGS) {
      if (flags.has(f)) throw new Error(`Flag ${f} cannot be combined with --cleanup`);
    }
    const groupId = flags.get('--group')?.trim();
    return { mode: 'cleanup', runId: assertRunId(cleanupRunId), ...(groupId ? { groupId } : {}) };
  }
  if (flags.has('--group')) throw new Error('Flag --group can only be used with --cleanup');
  const rawCount = flags.get('--count');
  if (rawCount !== undefined && !INT_RE.test(rawCount)) {
    throw new Error(`Invalid --count: expected ${MIN_SEED_COUNT}..${MAX_SEED_COUNT}`);
  }
  const count = rawCount === undefined ? DEFAULT_SEED_COUNT : Number.parseInt(rawCount, 10);
  const cfg = resolveSeedConfig({
    count,
    locale: (flags.get('--locale') ?? DEFAULT_LOCALE) as Shared.Locale,
    ...(flags.has('--password') ? { password: flags.get('--password')! } : {}),
    ...(flags.has('--run-id') ? { runId: flags.get('--run-id')! } : {}),
  });
  return { mode: 'seed', invite: parseInviteTarget(flags), ...cfg };
}

function hashInvite(invite: SeedInviteTarget, hashFn: (v: string) => string) {
  if (invite.kind === 'code') {
    const canonical = Shared.normalizeInviteCode(invite.code);
    if (canonical === null) throw new Error('Invalid invite code');
    return { kind: 'code' as const, hash: hashFn(canonical) };
  }
  const res = Shared.InviteTokenParamsSchema.safeParse({ token: invite.token });
  if (!res.success) throw new Error('Invalid invite token');
  return { kind: 'token' as const, hash: hashFn(res.data.token) };
}

export async function seedTestMembers(
  deps: SeedMembersDeps,
  options: SeedTestMembersOptions,
): Promise<SeedTestMembersResult> {
  const { count, locale, password, runId } = resolveSeedConfig(options);
  const cred = hashInvite(options.invite, deps.hashCredential);
  const users: SeededTestUser[] = [];
  let groupId: string | null = null;

  for (let i = 1; i <= count; i += 1) {
    const [displayName, email] = [formatFestiveDisplayName(i), buildTestUserEmail(runId, i)];
    try {
      const { uid } = await deps.auth.createVerifiedUser({ email, password, displayName });
      const p = await getOrBootstrapUserProfile({
        authUser: { uid, email, emailVerified: true, displayName, avatarUrl: null },
        acceptLanguageHeader: locale,
        userProfileRepository: deps.userProfileRepository,
        clock: deps.clock,
      });
      const member = { uid: p.uid, displayName: p.displayName, avatarUrl: p.avatarUrl };
      const joined = await (cred.kind === 'code'
        ? deps.groupRepository.joinGroupByCodeHash(cred.hash, member, deps.clock.now())
        : deps.groupRepository.joinGroupByTokenHash(cred.hash, member, deps.clock.now()));
      groupId = joined.groupId;
      users.push({ uid, email, password, displayName: p.displayName, locale: p.locale });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      const grp = groupId !== null ? ` --group ${groupId}` : '';
      const cleanup = `npm run seed:members -- --cleanup ${runId}${grp}`;
      throw new Error(
        `Seeding failed on user ${i}/${count} (${users.length} succeeded): ${msg}. Clean up with: ${cleanup}`,
      );
    }
  }
  return { runId, groupId: groupId!, users };
}

export async function cleanupSeededMembers(
  deps: SeedMembersDeps,
  options: CleanupSeededMembersOptions,
): Promise<CleanupSeededMembersResult> {
  const runId = assertRunId(options.runId);
  const prefix = buildTestUserEmailPrefix(runId);
  const lowerPrefix = prefix.toLowerCase();
  const candidates = await deps.auth.listUsersByEmailPrefix(prefix);
  const skippedNonTestEmails: string[] = [];
  let [matchedCount, leftGroupCount, deletedProfileCount, deletedAuthCount] = [0, 0, 0, 0];

  for (const user of candidates) {
    const email = user.email.trim().toLowerCase();
    if (!isTestUserEmail(email) || !email.startsWith(lowerPrefix)) {
      skippedNonTestEmails.push(user.email);
      continue;
    }
    matchedCount += 1;
    if (options.groupId !== undefined) {
      try {
        await deps.groupRepository.leaveGroup(options.groupId, user.uid, deps.clock.now());
        leftGroupCount += 1;
      } catch (err: unknown) {
        const ignore =
          err instanceof AppError && (err.code === 'NOT_FOUND' || err.code === 'FORBIDDEN');
        if (!ignore) throw err;
      }
    }
    if (deps.deleteUserProfileDoc !== undefined) {
      await deps.deleteUserProfileDoc(user.uid);
      deletedProfileCount += 1;
    }
    await deps.auth.deleteUser(user.uid);
    deletedAuthCount += 1;
  }
  const counts = { matchedCount, leftGroupCount, deletedProfileCount, deletedAuthCount };
  return { runId, ...counts, skippedNonTestEmails };
}
