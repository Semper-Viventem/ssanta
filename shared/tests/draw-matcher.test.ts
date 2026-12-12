import { describe, expect, it } from 'vitest';
import type { ZodTypeAny } from 'zod';
import * as S from '../src/index.js';

const TS = '2026-12-10T20:00:00.000Z';
const MAX_CI_MATCHER_RUNTIME_MS = 1000;
const e = (s: string, t: string, d: S.ExclusionDirection = 'ONE_WAY'): S.ExclusionEdgeInput => ({
  sourceUid: s,
  targetUid: t,
  direction: d,
});
const b = (s: string, t: string) => e(s, t, 'BIDIRECTIONAL');
const createRng = (seed: number): S.RandomIntFn => {
  let s = seed >>> 0;
  return (max: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 0x100000000) * max);
  };
};

function assertValid(
  uids: readonly string[],
  exclusions: readonly S.ExclusionEdgeInput[],
  pairs: readonly S.SecretSantaAssignmentPair[],
): void {
  const blocked = new Set<string>();
  for (const r of exclusions) {
    blocked.add(`${r.sourceUid}->${r.targetUid}`);
    if (r.direction === 'BIDIRECTIONAL') blocked.add(`${r.targetUid}->${r.sourceUid}`);
  }
  expect(pairs).toHaveLength(uids.length);
  expect(new Set(pairs.map((p) => p.giverUid))).toEqual(new Set(uids));
  expect(new Set(pairs.map((p) => p.receiverUid))).toEqual(new Set(uids));
  for (const { giverUid, receiverUid } of pairs) {
    expect(giverUid !== receiverUid && !blocked.has(`${giverUid}->${receiverUid}`)).toBe(true);
  }
}

describe('normalizeExclusionRule & checkDrawFeasibility', () => {
  it('normalizes pairs, validates UIDs, and classifies feasibility diagnostics', () => {
    const f = (participantUids: string[], exclusions: S.ExclusionEdgeInput[] = []) =>
      S.checkDrawFeasibility({ participantUids, exclusions });
    const diag = (
      u: string[],
      r: S.ExclusionEdgeInput[],
      k: S.FeasibilityDiagnosticKind,
      m: string[],
    ) => expect(f(u, r).diagnostic).toEqual({ kind: k, affectedMemberUids: m });
    expect(S.normalizeExclusionRule('u2', 'u1', 'BIDIRECTIONAL').canonicalPairKey).toBe('u1::u2');
    expect(S.normalizeExclusionRule('u2', 'u1', 'ONE_WAY').canonicalPairKey).toBe('u2->u1');
    expect(() => f(['u1', 'u1'])).toThrow(RangeError);
    expect(() => f(['u1', ' '])).toThrow(RangeError);
    for (const u of [[], ['u1'], ['u1', 'u2']]) {
      expect(f(u).reasonCode).toBe('MIN_PARTICIPANTS_NOT_MET');
      diag(u, [], 'MIN_PARTICIPANTS_NOT_MET', []);
    }
    const trio = ['a', 'b', 'c'];
    const ok =
      f(trio).feasible && f(trio, [e('a', 'b')]).feasible && f(trio, [b('a', 'x')]).feasible;
    expect(ok).toBe(true);
    diag(trio, [e('a', 'b'), e('a', 'c')], 'NO_VALID_RECIPIENT', ['a']);
    diag(trio, [e('a', 'c'), e('b', 'c')], 'NO_VALID_GIVER', ['c']);
    const hall = [b('u1', 'u2'), b('u1', 'u3'), b('u2', 'u3')];
    diag(['u1', 'u2', 'u3', 'u4', 'u5'], hall, 'EXCLUSION_CONFLICT', ['u1', 'u2', 'u3']);
  });
});

describe('generateSecretSantaAssignments', () => {
  it('solves infeasible, sparse, forced, dense N=100 graphs, and uniform trials', () => {
    const rng = createRng(42);
    const run = (uids: string[], exclusions: S.ExclusionEdgeInput[], randomInt = rng) =>
      S.generateSecretSantaAssignments({ participantUids: uids, exclusions, randomInt });
    expect(run(['a', 'b'], []).ok).toBe(false);
    expect(() => run(['a', 'b', 'c'], [], () => 99)).toThrow(RangeError);
    for (const n of [3, 4, 5, 10, 50]) {
      const uids = Array.from({ length: n }, (_, i) => `u${i}`);
      const rules = n >= 4 ? [b('u0', 'u1')] : [];
      const res = run(uids, rules);
      expect(res.ok).toBe(true);
      if (res.ok) assertValid(uids, rules, res.assignments);
    }
    const forced = run(['a', 'b', 'c'], [e('a', 'b')]);
    const forcedIds = forced.ok
      ? forced.assignments.map((p) => `${p.giverUid}>${p.receiverUid}`)
      : [];
    expect(forcedIds).toEqual(['a>c', 'b>a', 'c>b']);
    const n100 = 100;
    const uids100 = Array.from({ length: n100 }, (_, i) => `p${String(i).padStart(3, '0')}`);
    const dense: S.ExclusionEdgeInput[] = [];
    for (let i = 0; i < n100; i += 1) {
      for (let j = 0; j < n100; j += 1) {
        const keep = j === i || j === (i + 1) % n100 || j === (i + 2) % n100;
        if (!keep) dense.push(e(uids100[i]!, uids100[j]!));
      }
    }
    const t0 = performance.now();
    const res100 = run(uids100, dense, createRng(2026));
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(MAX_CI_MATCHER_RUNTIME_MS);
    expect(res100.ok).toBe(true);
    if (res100.ok) assertValid(uids100, dense, res100.assignments);
    const [statRng, seen4, seen5] = [createRng(1337), new Set<string>(), new Set<string>()];
    const countsA = new Map<string, number>();
    for (let t = 0; t < 1000; t += 1) {
      const r4 = run(['a', 'b', 'c', 'd'], [], statRng);
      if (r4.ok) {
        seen4.add(r4.assignments.map((p) => p.receiverUid).join(''));
        const rec = r4.assignments[0]!.receiverUid;
        countsA.set(rec, (countsA.get(rec) ?? 0) + 1);
      }
      const r5 = run(['a', 'b', 'c', 'd', 'e'], [], statRng);
      if (r5.ok) seen5.add(r5.assignments.map((p) => p.receiverUid).join(''));
    }
    expect([seen4.size, seen5.size]).toEqual([9, 44]);
    ['b', 'c', 'd'].forEach((k) => expect(countsA.get(k)).toBeGreaterThan(250));
    ['b', 'c', 'd'].forEach((k) => expect(countsA.get(k)).toBeLessThan(420));
  });
});

describe('Feature 005 strict draw & exclusion contracts', () => {
  it('validates enums, params, exclusions, feasibility, draw, assignment, and match-graph DTOs', () => {
    const strictOk = (s: ZodTypeAny, v: Record<string, unknown>) =>
      expect([s.safeParse(v).success, s.safeParse({ ...v, extra: true }).success]).toEqual([
        true,
        false,
      ]);
    const err = (s: ZodTypeAny, v: unknown, msg: string) => {
      const r = s.safeParse(v);
      expect(!r.success && r.error.issues[0]?.message).toBe(msg);
    };
    const rule = { id: 'e1', ...b('u1', 'u2'), createdAt: TS };
    const feas = {
      feasible: true,
      participatingCount: 4,
      minRequired: 3,
      reasonCode: null,
      diagnostic: null,
    };
    const giftee = { uid: 'u2', displayName: 'Bob', adminLabel: null, avatarUrl: null };
    const assign = { drawId: 'd1', roundNumber: 1, giftee, qaThreadId: 'thr_1' };
    const wl = { itemCount: 3, visibility: 'SANTA_ONLY', updatedAt: TS };
    const sum = {
      drawId: 'd1',
      roundNumber: 1,
      status: 'DRAWN',
      participatingCount: 4,
      inviteEnabled: false,
      drawnAt: TS,
    };
    const pair = {
      giver: { uid: 'u1', displayName: 'Alice', adminLabel: null },
      receiver: { uid: 'u2', displayName: 'Bob', adminLabel: null },
    };
    expect(S.MAX_REJECTION_SAMPLING_ATTEMPTS).toBe(256);
    S.DRAW_STATUSES.forEach((v) => expect(S.DrawStatusSchema.safeParse(v).success).toBe(true));
    S.FEASIBILITY_DIAGNOSTIC_KINDS.forEach((v) =>
      expect(S.FeasibilityDiagnosticKindSchema.safeParse(v).success).toBe(true),
    );
    expect(
      S.GroupExclusionParamsSchema.safeParse({ groupId: 'g1', exclusionId: 'a/b' }).success,
    ).toBe(false);
    expect(
      S.CreateExclusionRequestSchema.parse({ sourceUid: 'u1', targetUid: 'u2' }).direction,
    ).toBe('BIDIRECTIONAL');
    err(
      S.CreateExclusionRequestSchema,
      { sourceUid: 'u1', targetUid: 'u1' },
      'errors.selfExclusionNotAllowed',
    );
    err(S.ExecuteRedrawRequestSchema, { confirmRedraw: false }, 'errors.confirmRedrawRequired');
    err(
      S.DiscloseMatchGraphRequestSchema,
      { confirmSpoilSurprise: false },
      'errors.spoilerConfirmationRequired',
    );
    strictOk(S.GroupExclusionParamsSchema, { groupId: 'g1', exclusionId: 'e1' });
    strictOk(S.FeasibilitySummarySchema, feas);
    strictOk(S.ListExclusionsResponseSchema, { exclusions: [rule], feasibility: feas });
    strictOk(S.CreateExclusionResponseSchema, { exclusion: rule, feasibility: feas });
    strictOk(S.DeleteExclusionResponseSchema, { deletedId: 'e1', feasibility: feas });
    strictOk(S.ExecuteRedrawRequestSchema, { confirmRedraw: true });
    strictOk(S.DrawRoundSummarySchema, sum);
    strictOk(S.MyAssignmentResponseSchema, { ...assign, gifteeWishlistSummary: null });
    strictOk(S.MyAssignmentResponseSchema, {
      ...assign,
      giftee: { ...giftee, avatarUrl: 'https://a.co/b.png' },
      gifteeWishlistSummary: wl,
    });
    strictOk(S.DiscloseMatchGraphRequestSchema, { confirmSpoilSurprise: true });
    strictOk(S.DiscloseMatchGraphResponseSchema, { drawId: 'd1', roundNumber: 1, pairs: [pair] });
  });
});
