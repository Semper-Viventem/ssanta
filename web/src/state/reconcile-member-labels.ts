import * as S from '@ssanta/shared';
import type { GroupDrawState } from './use-group-draw';
import type { GroupQaState } from './use-group-qa';
import type { GroupWishlistsState } from './use-group-wishlists';
import type { MyAssignmentState } from './use-my-assignment';

const [ORDER_BEFORE, ORDER_AFTER, ORDER_EQUAL] = [-1, 1, 0] as const;

function compareCodePoints(a: string, b: string): number {
  return a < b ? ORDER_BEFORE : a > b ? ORDER_AFTER : ORDER_EQUAL;
}

export function buildMemberLabelMap(
  members: readonly S.GroupMember[],
): ReadonlyMap<string, string | null> {
  return new Map(members.map((m) => [m.uid, m.adminLabel]));
}

export function reconcileAssignmentMemberLabel(
  state: MyAssignmentState,
  labels: ReadonlyMap<string, string | null>,
): MyAssignmentState {
  if (!state.assignment) return state;
  const { giftee } = state.assignment;
  if (!labels.has(giftee.uid)) return state;
  const nextLabel = labels.get(giftee.uid) ?? null;
  if (nextLabel === giftee.adminLabel) return state;
  return {
    ...state,
    assignment: {
      ...state.assignment,
      giftee: { ...giftee, adminLabel: nextLabel },
    },
  };
}

export const reconcileAssignmentMemberLabels = reconcileAssignmentMemberLabel;

export function reconcileWishlistsMemberLabels(
  state: GroupWishlistsState,
  labels: ReadonlyMap<string, string | null>,
): GroupWishlistsState {
  if (state.otherWishlists.length === 0) return state;
  let changed = false;
  const nextList = state.otherWishlists.map((w) => {
    if (!labels.has(w.owner.uid)) return w;
    const nextLabel = labels.get(w.owner.uid) ?? null;
    if (nextLabel === w.owner.adminLabel) return w;
    changed = true;
    return { ...w, owner: { ...w.owner, adminLabel: nextLabel } };
  });
  if (!changed) return state;
  nextList.sort((a, b) => {
    if (a.isAssignedGiftee !== b.isAssignedGiftee) {
      return a.isAssignedGiftee ? ORDER_BEFORE : ORDER_AFTER;
    }
    const aName = S.formatMemberDisplayName(a.owner.displayName, a.owner.adminLabel);
    const bName = S.formatMemberDisplayName(b.owner.displayName, b.owner.adminLabel);
    return compareCodePoints(aName, bName) || compareCodePoints(a.owner.uid, b.owner.uid);
  });
  return { ...state, otherWishlists: nextList };
}

export function reconcileQaMemberLabels(
  state: GroupQaState,
  labels: ReadonlyMap<string, string | null>,
): GroupQaState {
  if (!state.asSanta) return state;
  const { giftee } = state.asSanta;
  if (!labels.has(giftee.uid)) return state;
  const nextLabel = labels.get(giftee.uid) ?? null;
  if (nextLabel === giftee.adminLabel) return state;
  return {
    ...state,
    asSanta: {
      ...state.asSanta,
      giftee: { ...giftee, adminLabel: nextLabel },
    },
  };
}

function reconcileGraphMember(
  member: S.MatchGraphMember,
  labels: ReadonlyMap<string, string | null>,
): S.MatchGraphMember {
  if (!labels.has(member.uid)) return member;
  const nextLabel = labels.get(member.uid) ?? null;
  if (nextLabel === member.adminLabel) return member;
  return { ...member, adminLabel: nextLabel };
}

export function reconcileDrawMemberLabels(
  state: GroupDrawState,
  labels: ReadonlyMap<string, string | null>,
): GroupDrawState {
  if (!state.disclosedGraph || state.disclosedGraph.pairs.length === 0) return state;
  let changed = false;
  const nextPairs = state.disclosedGraph.pairs.map((pair) => {
    const giver = reconcileGraphMember(pair.giver, labels);
    const receiver = reconcileGraphMember(pair.receiver, labels);
    if (giver === pair.giver && receiver === pair.receiver) return pair;
    changed = true;
    return { giver, receiver };
  });
  if (!changed) return state;
  nextPairs.sort((a, b) => {
    const aName = S.formatMemberDisplayName(a.giver.displayName, a.giver.adminLabel);
    const bName = S.formatMemberDisplayName(b.giver.displayName, b.giver.adminLabel);
    return compareCodePoints(aName, bName) || compareCodePoints(a.giver.uid, b.giver.uid);
  });
  return {
    ...state,
    disclosedGraph: { ...state.disclosedGraph, pairs: nextPairs },
  };
}
