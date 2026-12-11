import type { DrawFeasibilityDiagnostic, FeasibilitySummary } from '../contracts/draw.js';
import { MAX_REJECTION_SAMPLING_ATTEMPTS, MIN_PARTICIPANTS_FOR_DRAW } from './constants.js';
import type { ExclusionDirection } from './enums.js';

const [UNMATCHED, INF_DIST, ALLOWED, BLOCKED, FREE, FIXED] = [-1, 0x3fffffff, 0, 1, 0, 1];
const [BIDIR_SEP, ONE_WAY_SEP] = ['::', '->'];

export type RandomIntFn = (maxExclusive: number) => number;
export type ExclusionEdgeInput = {
  readonly sourceUid: string;
  readonly targetUid: string;
  readonly direction: ExclusionDirection;
};
export type NormalizedExclusionRule = ExclusionEdgeInput & { readonly canonicalPairKey: string };
export type SecretSantaAssignmentPair = { readonly giverUid: string; readonly receiverUid: string };
export type DrawFeasibilityInput = {
  readonly participantUids: readonly string[];
  readonly exclusions: readonly ExclusionEdgeInput[];
};
export type GenerateAssignmentsInput = DrawFeasibilityInput & { readonly randomInt: RandomIntFn };
export type GenerateAssignmentsResult =
  | { readonly ok: true; readonly assignments: readonly SecretSantaAssignmentPair[] }
  | { readonly ok: false; readonly feasibility: FeasibilitySummary };

type AdjList = readonly (readonly number[])[];
type MatchState = { adj: AdjList; matchL: Int32Array; matchR: Int32Array };

export function normalizeExclusionRule(
  sourceUid: string,
  targetUid: string,
  direction: ExclusionDirection,
): NormalizedExclusionRule {
  if (direction === 'ONE_WAY') {
    const canonicalPairKey = `${sourceUid}${ONE_WAY_SEP}${targetUid}`;
    return { sourceUid, targetUid, direction, canonicalPairKey };
  }
  const [a, b] = sourceUid <= targetUid ? [sourceUid, targetUid] : [targetUid, sourceUid];
  return { sourceUid: a, targetUid: b, direction, canonicalPairKey: `${a}${BIDIR_SEP}${b}` };
}

function buildAllowedGraph(uids: readonly string[], exclusions: readonly ExclusionEdgeInput[]) {
  const indexByUid = new Map<string, number>();
  uids.forEach((uid, i) => {
    if (uid.trim().length === 0) throw new RangeError('Participant UID must be non-empty');
    if (indexByUid.has(uid)) throw new RangeError('Participant UIDs must be unique');
    indexByUid.set(uid, i);
  });
  const n = uids.length;
  const [blocked, inDegree] = [new Uint8Array(n * n), new Int32Array(n)];
  for (let i = 0; i < n; i += 1) blocked[i * n + i] = BLOCKED;
  for (const r of exclusions) {
    const [u, v] = [indexByUid.get(r.sourceUid), indexByUid.get(r.targetUid)];
    if (u === undefined || v === undefined) continue;
    blocked[u * n + v] = BLOCKED;
    if (r.direction === 'BIDIRECTIONAL') blocked[v * n + u] = BLOCKED;
  }
  const adj = Array.from({ length: n }, (_, u) => {
    const row: number[] = [];
    for (let v = 0; v < n; v += 1) {
      if (blocked[u * n + v] !== ALLOWED) continue;
      row.push(v);
      inDegree[v] = (inDegree[v] ?? 0) + 1;
    }
    return row;
  });
  return { n, indexByUid, adj, blocked, inDegree };
}

function findMaximumBipartiteMatching(adj: AdjList, n: number) {
  const [matchL, matchR] = [new Int32Array(n).fill(UNMATCHED), new Int32Array(n).fill(UNMATCHED)];
  const [dist, queue] = [new Int32Array(n), new Int32Array(n)];
  const bfs = (): number => {
    let [head, tail, nilDist] = [0, 0, INF_DIST];
    for (let u = 0; u < n; u += 1) {
      dist[u] = matchL[u] === UNMATCHED ? 0 : INF_DIST;
      if (matchL[u] === UNMATCHED) queue[tail++] = u;
    }
    while (head < tail) {
      const u = queue[head++] ?? UNMATCHED;
      const next = (dist[u] ?? INF_DIST) + 1;
      if (next > nilDist) continue;
      for (const v of adj[u] ?? []) {
        const nextU = matchR[v] ?? UNMATCHED;
        if (nextU === UNMATCHED) nilDist = next;
        else if (dist[nextU] === INF_DIST && next < nilDist) {
          dist[nextU] = next;
          queue[tail++] = nextU;
        }
      }
    }
    return nilDist;
  };
  const dfs = (u: number, nilDist: number): boolean => {
    const next = (dist[u] ?? INF_DIST) + 1;
    for (const v of adj[u] ?? []) {
      const nextU = matchR[v] ?? UNMATCHED;
      const hit = nextU === UNMATCHED && next === nilDist;
      if (hit || (nextU !== UNMATCHED && dist[nextU] === next && dfs(nextU, nilDist))) {
        [matchL[u], matchR[v]] = [v, u];
        return true;
      }
    }
    dist[u] = INF_DIST;
    return false;
  };
  let matchedCount = 0;
  for (let d = bfs(); d !== INF_DIST; d = bfs()) {
    for (let u = 0; u < n; u += 1) if (matchL[u] === UNMATCHED && dfs(u, d)) matchedCount += 1;
  }
  return { matchedCount, matchL, matchR };
}

function extractHallConflictSubset(s: MatchState, uids: readonly string[]): string[] {
  const startU = s.matchL.indexOf(UNMATCHED);
  if (startU === UNMATCHED) return [];
  const [visL, visR, queue] = [new Uint8Array(uids.length), new Uint8Array(uids.length), [startU]];
  visL[startU] = FIXED;
  for (let head = 0; head < queue.length; head += 1) {
    for (const v of s.adj[queue[head] ?? UNMATCHED] ?? []) {
      if (visR[v] === FIXED) continue;
      visR[v] = FIXED;
      const nextU = s.matchR[v] ?? UNMATCHED;
      if (nextU !== UNMATCHED && visL[nextU] === FREE)
        [visL[nextU], queue[queue.length]] = [FIXED, nextU];
    }
  }
  return uids.filter((_, i) => visL[i] === FIXED).sort();
}

function sampleRandomIndex(randomInt: RandomIntFn, maxExclusive: number): number {
  const value = randomInt(maxExclusive);
  if (!Number.isInteger(value) || value < 0 || value >= maxExclusive) {
    throw new RangeError(`randomInt must return an integer in [0, ${maxExclusive - 1}]`);
  }
  return value;
}

function shuffleInPlace(items: number[], randomInt: RandomIntFn): void {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = sampleRandomIndex(randomInt, i + 1);
    [items[i], items[j]] = [items[j] ?? 0, items[i] ?? 0];
  }
}

function tryRejectionSampling(n: number, blocked: Uint8Array, randomInt: RandomIntFn) {
  const perm = Array.from({ length: n }, (_, i) => i);
  for (let a = 0; a < MAX_REJECTION_SAMPLING_ATTEMPTS; a += 1) {
    shuffleInPlace(perm, randomInt);
    if (perm.every((v, u) => blocked[u * n + v] === ALLOWED)) return Int32Array.from(perm);
  }
  return null;
}

function tryAugmentExcludingPair(u: number, v: number, m: MatchState, fixedR: Uint8Array): boolean {
  const [vPrime, uPrime] = [m.matchL[u] ?? UNMATCHED, m.matchR[v] ?? UNMATCHED];
  const parentL = new Int32Array(m.adj.length).fill(UNMATCHED);
  const [visL, queue] = [new Uint8Array(m.adj.length), [uPrime]];
  visL[uPrime] = FIXED;
  for (let head = 0; head < queue.length; head += 1) {
    const curU = queue[head] ?? UNMATCHED;
    for (const r of m.adj[curU] ?? []) {
      if (fixedR[r] === FIXED || r === v || parentL[r] !== UNMATCHED) continue;
      parentL[r] = curU;
      if (r === vPrime) {
        for (let curR = vPrime; ;) {
          const prevU = parentL[curR] ?? UNMATCHED;
          const oldR = m.matchL[prevU] ?? UNMATCHED;
          [m.matchL[prevU], m.matchR[curR]] = [curR, prevU];
          if (prevU === uPrime) break;
          curR = oldR;
        }
        [m.matchL[u], m.matchR[v]] = [v, u];
        return true;
      }
      const nextU = m.matchR[r] ?? UNMATCHED;
      if (visL[nextU] === FREE) [visL[nextU], queue[queue.length]] = [FIXED, nextU];
    }
  }
  return false;
}

function constructRandomizedMatching(initial: MatchState, randomInt: RandomIntFn): Int32Array {
  const n = initial.adj.length;
  const m = {
    adj: initial.adj,
    matchL: new Int32Array(initial.matchL),
    matchR: new Int32Array(initial.matchR),
  };
  const [fixedL, fixedR] = [new Uint8Array(n), new Uint8Array(n)];
  for (let step = 0; step < n; step += 1) {
    let [u, minDeg, ties] = [UNMATCHED, INF_DIST, 0];
    for (let i = 0; i < n; i += 1) {
      if (fixedL[i] === FIXED) continue;
      let deg = 0;
      for (const v of m.adj[i] ?? []) if (fixedR[v] === FREE) deg += 1;
      if (deg < minDeg) [u, minDeg, ties] = [i, deg, 1];
      else if (deg === minDeg && sampleRandomIndex(randomInt, ++ties) === 0) u = i;
    }
    const candidates = (m.adj[u] ?? []).filter((v) => fixedR[v] === FREE);
    shuffleInPlace(candidates, randomInt);
    for (const v of candidates) {
      if (m.matchL[u] === v || tryAugmentExcludingPair(u, v, m, fixedR)) {
        [fixedL[u], fixedR[v]] = [FIXED, FIXED];
        break;
      }
    }
  }
  return m.matchL;
}

function assertValidAssignmentSet(
  n: number,
  indexByUid: ReadonlyMap<string, number>,
  blocked: Uint8Array,
  assignments: readonly SecretSantaAssignmentPair[],
): void {
  const [givers, receivers] = [new Set<string>(), new Set<string>()];
  for (const { giverUid, receiverUid } of assignments) {
    const [u, v] = [indexByUid.get(giverUid), indexByUid.get(receiverUid)];
    const bad = u === undefined || v === undefined || giverUid === receiverUid;
    if (bad || blocked[u * n + v] === BLOCKED) throw new Error('Assignment violated invariants');
    givers.add(giverUid);
    receivers.add(receiverUid);
  }
  if (assignments.length !== n || givers.size !== n || receivers.size !== n) {
    throw new Error('Assignment is not a complete bijection');
  }
}

function prepareFeasibility(input: DrawFeasibilityInput) {
  const uids = input.participantUids;
  const graph = buildAllowedGraph(uids, input.exclusions);
  const minRequired = MIN_PARTICIPANTS_FOR_DRAW;
  const make = (
    reasonCode: FeasibilitySummary['reasonCode'],
    diagnostic: DrawFeasibilityDiagnostic | null,
  ): FeasibilitySummary => ({
    feasible: reasonCode === null,
    participatingCount: graph.n,
    minRequired,
    reasonCode,
    diagnostic,
  });
  const fail = (
    r: FeasibilitySummary['reasonCode'],
    kind: DrawFeasibilityDiagnostic['kind'],
    affectedMemberUids: string[],
  ) => ({ graph, matching: null, feasibility: make(r, { kind, affectedMemberUids }) });
  if (graph.n < minRequired)
    return fail('MIN_PARTICIPANTS_NOT_MET', 'MIN_PARTICIPANTS_NOT_MET', []);
  const blocked = uids.filter((_, i) => (graph.adj[i]?.length ?? 0) === 0).sort();
  if (blocked.length > 0) return fail('DRAW_INFEASIBLE', 'NO_VALID_RECIPIENT', blocked);
  const unreachable = uids.filter((_, j) => (graph.inDegree[j] ?? 0) === 0).sort();
  if (unreachable.length > 0) return fail('DRAW_INFEASIBLE', 'NO_VALID_GIVER', unreachable);
  const m = findMaximumBipartiteMatching(graph.adj, graph.n);
  if (m.matchedCount === graph.n) return { graph, matching: m, feasibility: make(null, null) };
  const conflict = extractHallConflictSubset({ ...m, adj: graph.adj }, uids);
  return fail('DRAW_INFEASIBLE', 'EXCLUSION_CONFLICT', conflict);
}

export function checkDrawFeasibility(input: DrawFeasibilityInput): FeasibilitySummary {
  return prepareFeasibility(input).feasibility;
}

export function generateSecretSantaAssignments(
  input: GenerateAssignmentsInput,
): GenerateAssignmentsResult {
  const { graph, feasibility, matching } = prepareFeasibility(input);
  if (!feasibility.feasible || matching === null) return { ok: false, feasibility };
  const map =
    tryRejectionSampling(graph.n, graph.blocked, input.randomInt) ??
    constructRandomizedMatching({ ...matching, adj: graph.adj }, input.randomInt);
  const assignments = input.participantUids.map((giverUid, u) => ({
    giverUid,
    receiverUid: input.participantUids[map[u] ?? 0] ?? '',
  }));
  assertValidAssignmentSet(graph.n, graph.indexByUid, graph.blocked, assignments);
  return { ok: true, assignments };
}
