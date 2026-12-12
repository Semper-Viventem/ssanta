import * as S from '@ssanta/shared';
import { z } from 'zod';
import * as E from '../application/app-error.js';
import * as M from './firestore-group-mappers.js';

const EXCLUSION_PAIR_SIZE = 2;
const [Str, Ts] = [z.string().min(1), M.FirestoreTimestampIsoSchema];

const StoredExclusionSchema = z.object({
  id: Str,
  sourceUid: Str,
  targetUid: Str,
  direction: S.ExclusionDirectionSchema,
  canonicalPairKey: Str,
  participantUids: z.array(Str).length(EXCLUSION_PAIR_SIZE),
  createdByUid: Str,
  createdAt: Ts,
});
const StoredAssignmentSchema = z.object({
  giverUid: Str,
  receiverUid: Str,
  drawId: Str,
  qaThreadId: Str,
  createdAt: Ts,
});
const StoredWishlistSummarySchema = z.object({
  visibility: S.WishlistVisibilitySchema,
  items: z.array(z.unknown()),
  updatedAt: Ts,
});

export type StoredExclusionDocument = z.output<typeof StoredExclusionSchema>;
export type StoredAssignmentDocument = z.output<typeof StoredAssignmentSchema>;

function parseStored<T>(s: z.ZodType<T, z.ZodTypeDef, unknown>, raw: unknown, label: string) {
  const res = s.safeParse(raw);
  if (!res.success) throw new Error(`Invalid stored ${label} document`);
  return res.data;
}

export const parseStoredExclusion = (r: unknown) =>
  parseStored(StoredExclusionSchema, r, 'exclusion');
export const parseStoredAssignment = (r: unknown) =>
  parseStored(StoredAssignmentSchema, r, 'assignment');
export const parseStoredWishlistSummary = (r: unknown) =>
  parseStored(StoredWishlistSummarySchema, r, 'wishlist');

export const toExclusionRule = (d: StoredExclusionDocument): S.ExclusionRule => ({
  id: d.id,
  sourceUid: d.sourceUid,
  targetUid: d.targetUid,
  direction: d.direction,
  createdAt: d.createdAt,
});

export const sortExclusionRules = (docs: readonly StoredExclusionDocument[]) =>
  [...docs]
    .sort((a, b) => M.compareLex(a.createdAt, b.createdAt) || M.compareLex(a.id, b.id))
    .map(toExclusionRule);

export const hasOverlappingExclusion = (
  existing: readonly StoredExclusionDocument[],
  n: S.NormalizedExclusionRule,
) =>
  existing.some((r) => {
    const exactMatch = r.sourceUid === n.sourceUid && r.targetUid === n.targetUid;
    const reversedMatch = r.sourceUid === n.targetUid && r.targetUid === n.sourceUid;
    const bi = r.direction === 'BIDIRECTIONAL' || n.direction === 'BIDIRECTIONAL';
    return exactMatch || (reversedMatch && bi);
  });

export const toFeasibilityAppError = (f: S.FeasibilitySummary) =>
  f.reasonCode === 'MIN_PARTICIPANTS_NOT_MET'
    ? E.minParticipantsNotMetError(f.participatingCount)
    : E.drawInfeasibleError(f.diagnostic);

export function sortMatchGraphPairs(
  assignments: readonly StoredAssignmentDocument[],
  members: readonly M.StoredMemberDocument[],
): S.MatchGraphPair[] {
  const byUid = new Map(members.map((m) => [m.uid, m]));
  return assignments
    .map((a) => {
      const [g, r] = [byUid.get(a.giverUid), byUid.get(a.receiverUid)];
      if (!g || !r) throw new Error('Assignment references missing member');
      return {
        giver: { uid: g.uid, displayName: g.displayNameSnapshot, adminLabel: g.adminLabel },
        receiver: { uid: r.uid, displayName: r.displayNameSnapshot, adminLabel: r.adminLabel },
      };
    })
    .sort(
      (a, b) =>
        M.compareLex(
          S.formatMemberDisplayName(a.giver.displayName, a.giver.adminLabel),
          S.formatMemberDisplayName(b.giver.displayName, b.giver.adminLabel),
        ) || M.compareLex(a.giver.uid, b.giver.uid),
    );
}
