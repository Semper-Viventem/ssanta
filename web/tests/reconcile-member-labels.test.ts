import type * as S from '@ssanta/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  buildMemberLabelMap,
  reconcileAssignmentMemberLabel,
  reconcileAssignmentMemberLabels,
  reconcileDrawMemberLabels,
  reconcileQaMemberLabels,
  reconcileWishlistsMemberLabels,
} from '../src/state/reconcile-member-labels';
import type { GroupDrawState } from '../src/state/use-group-draw';
import type { GroupQaState } from '../src/state/use-group-qa';
import { WishlistPhotoCache } from '../src/state/wishlist-photo-cache';
import type { GroupWishlistsState } from '../src/state/use-group-wishlists';
import type { MyAssignmentState } from '../src/state/use-my-assignment';
import type { QaThreadMessagesState } from '../src/state/use-qa-thread-messages';

const TS = '2026-12-12T18:00:00.000Z';

const mkMember = (
  uid: string,
  displayName: string,
  adminLabel: string | null = null,
): S.GroupMember => ({
  uid,
  displayName,
  adminLabel,
  avatarUrl: null,
  role: 'MEMBER',
  isParticipating: true,
  hasWishlist: null,
  joinedAt: TS,
});

const mkAssignmentState = (adminLabel: string | null = null): MyAssignmentState => ({
  status: 'ready',
  assignment: {
    drawId: 'd1',
    roundNumber: 1,
    giftee: { uid: 'u-b', displayName: 'Fukidid', adminLabel, avatarUrl: null },
    gifteeWishlistSummary: null,
    qaThreadId: 't1',
  },
  errorKey: null,
  reload: vi.fn(),
});

const mkWishlist = (
  uid: string,
  displayName: string,
  adminLabel: string | null,
  isAssignedGiftee = false,
): S.OtherWishlist => ({
  owner: { uid, displayName, adminLabel, avatarUrl: null },
  visibility: 'EVERYONE',
  isAssignedGiftee,
  items: [],
  updatedAt: TS,
});

const mkWishlistsState = (otherWishlists: readonly S.OtherWishlist[]): GroupWishlistsState => ({
  status: 'ready',
  ownWishlist: null,
  otherWishlists,
  isSaving: false,
  errorKey: null,
  saveErrorKey: null,
  saveWishlist: vi.fn(),
  saveWishlistWithPhotoUploads: vi.fn(),
  uploadItemPhoto: vi.fn(),
  deleteItemPhoto: vi.fn(),
  fetchPhotoBlob: vi.fn(),
  photoCache: new WishlistPhotoCache(),
  clearSaveError: vi.fn(),
  reload: vi.fn(),
});

const mkMessages = (): QaThreadMessagesState => ({
  status: 'ready',
  threadStatus: 'ACTIVE',
  messages: [],
  nextCursor: null,
  isLoadingMore: false,
  isSending: false,
  errorKey: null,
  sendErrorKey: null,
  loadMore: vi.fn(),
  refresh: vi.fn(),
  sendMessage: vi.fn(),
  clearSendError: vi.fn(),
});

const mkQaState = (adminLabel: string | null = null): GroupQaState => ({
  status: 'ready',
  asSanta: {
    threadId: 'ts1',
    role: 'SANTA',
    giftee: { uid: 'u-b', displayName: 'Fukidid', adminLabel, avatarUrl: null },
    status: 'ACTIVE',
    lastMessageAt: TS,
  },
  asGiftee: {
    threadId: 'tg1',
    role: 'GIFTEE',
    counterpartAliasKey: 'qa.yourSecretSanta',
    status: 'ACTIVE',
    lastMessageAt: TS,
  },
  errorKey: null,
  activeTab: 'SANTA',
  setActiveTab: vi.fn(),
  santaMessages: mkMessages(),
  gifteeMessages: mkMessages(),
  reloadThreads: vi.fn(),
});

const mkDrawState = (pairs: readonly S.MatchGraphPair[]): GroupDrawState => ({
  isDrawing: false,
  isDisclosing: false,
  drawErrorKey: null,
  disclosedGraph: { drawId: 'd1', roundNumber: 1, pairs: [...pairs] },
  runDraw: vi.fn(),
  runRedraw: vi.fn(),
  discloseMatchGraph: vi.fn(),
  hideMatchGraph: vi.fn(),
  clearError: vi.fn(),
});

describe('buildMemberLabelMap & reconcileAssignmentMemberLabel', () => {
  it('builds uid->adminLabel map, updates/clears giftee label, and preserves references when unchanged or unknown', () => {
    const map = buildMemberLabelMap([
      mkMember('u-a', 'Alice', 'Alice (HR)'),
      mkMember('u-b', 'Fukidid', null),
    ]);
    expect(map.get('u-a')).toBe('Alice (HR)');
    expect(map.get('u-b')).toBeNull();
    expect(reconcileAssignmentMemberLabels).toBe(reconcileAssignmentMemberLabel);

    const idle: MyAssignmentState = {
      status: 'idle',
      assignment: null,
      errorKey: null,
      reload: vi.fn(),
    };
    expect(reconcileAssignmentMemberLabel(idle, map)).toBe(idle);

    const stNull = mkAssignmentState(null);
    expect(reconcileAssignmentMemberLabel(stNull, map)).toBe(stNull);

    const stSet = reconcileAssignmentMemberLabel(stNull, new Map([['u-b', 'Alexey']]));
    expect(stSet.assignment?.giftee.adminLabel).toBe('Alexey');

    const stUnknown = reconcileAssignmentMemberLabel(stSet, new Map([['u-other', 'Zoe']]));
    expect(stUnknown).toBe(stSet);
    expect(stUnknown.assignment?.giftee.adminLabel).toBe('Alexey');

    const stCleared = reconcileAssignmentMemberLabel(stSet, new Map([['u-b', null]]));
    expect(stCleared.assignment?.giftee.adminLabel).toBeNull();
  });
});

describe('reconcileWishlistsMemberLabels', () => {
  it('updates/clears owner labels, preserves references when unchanged/unknown, and re-sorts deterministically', () => {
    const base = mkWishlistsState([
      mkWishlist('u-giftee', 'Zara', null, true),
      mkWishlist('u-2', 'Bob', null, false),
      mkWishlist('u-3', 'Charlie', null, false),
      mkWishlist('u-1', 'Dave', null, false),
    ]);
    expect(
      reconcileWishlistsMemberLabels(
        base,
        new Map([
          ['u-giftee', null],
          ['u-2', null],
          ['u-3', null],
          ['u-1', null],
        ]),
      ),
    ).toBe(base);
    expect(reconcileWishlistsMemberLabels(base, new Map([['u-unknown', 'Alpha']]))).toBe(base);

    const updated = reconcileWishlistsMemberLabels(
      base,
      new Map([
        ['u-1', 'Aaron'],
        ['u-2', 'Aaron'],
      ]),
    );
    expect(updated.otherWishlists.map((w) => w.owner.uid)).toEqual([
      'u-giftee',
      'u-2',
      'u-1',
      'u-3',
    ]);
    expect(updated.otherWishlists[1]?.owner.adminLabel).toBe('Aaron');
    expect(updated.otherWishlists[2]?.owner.adminLabel).toBe('Aaron');

    const tiedNames = mkWishlistsState([
      mkWishlist('u-z', 'Same', null, false),
      mkWishlist('u-a', 'Same', null, false),
    ]);
    const sortedByUid = reconcileWishlistsMemberLabels(
      tiedNames,
      new Map([
        ['u-z', 'Alex'],
        ['u-a', 'Alex'],
      ]),
    );
    expect(sortedByUid.otherWishlists.map((w) => w.owner.uid)).toEqual(['u-a', 'u-z']);

    const cleared = reconcileWishlistsMemberLabels(updated, new Map([['u-1', null]]));
    expect(cleared.otherWishlists.find((w) => w.owner.uid === 'u-1')?.owner.adminLabel).toBeNull();
    expect(cleared.otherWishlists.map((w) => w.owner.uid)).toEqual([
      'u-giftee',
      'u-2',
      'u-3',
      'u-1',
    ]);
  });
});

describe('reconcileQaMemberLabels & reconcileDrawMemberLabels', () => {
  it('updates/clears only asSanta giftee label and never touches asGiftee', () => {
    const qa = mkQaState(null);
    expect(reconcileQaMemberLabels(qa, new Map([['u-b', null]]))).toBe(qa);
    expect(reconcileQaMemberLabels(qa, new Map([['u-unknown', 'Secret']]))).toBe(qa);

    const updated = reconcileQaMemberLabels(
      qa,
      new Map([
        ['u-a', 'Santa Secret Label'],
        ['u-b', 'Alexey Petrov'],
      ]),
    );
    expect(updated.asSanta?.giftee.adminLabel).toBe('Alexey Petrov');
    expect(updated.asGiftee).toBe(qa.asGiftee);
    expect(JSON.stringify(updated.asGiftee)).not.toContain('Santa Secret Label');

    const cleared = reconcileQaMemberLabels(updated, new Map([['u-b', null]]));
    expect(cleared.asSanta?.giftee.adminLabel).toBeNull();
    expect(cleared.asGiftee).toBe(qa.asGiftee);
  });

  it('updates/clears giver & receiver labels in open match graph, preserves references when unchanged, and re-sorts by formatted giver + uid', () => {
    const draw = mkDrawState([
      {
        giver: { uid: 'u-2', displayName: 'Alice', adminLabel: null },
        receiver: { uid: 'u-1', displayName: 'Bob', adminLabel: null },
      },
      {
        giver: { uid: 'u-1', displayName: 'Bob', adminLabel: null },
        receiver: { uid: 'u-2', displayName: 'Alice', adminLabel: null },
      },
    ]);
    expect(
      reconcileDrawMemberLabels(
        draw,
        new Map([
          ['u-1', null],
          ['u-2', null],
        ]),
      ),
    ).toBe(draw);
    expect(reconcileDrawMemberLabels(draw, new Map([['u-other', 'Zed']]))).toBe(draw);

    const updated = reconcileDrawMemberLabels(
      draw,
      new Map([
        ['u-1', 'Aaron'],
        ['u-2', 'Zoe'],
      ]),
    );
    expect(updated.disclosedGraph?.pairs).toEqual([
      {
        giver: { uid: 'u-1', displayName: 'Bob', adminLabel: 'Aaron' },
        receiver: { uid: 'u-2', displayName: 'Alice', adminLabel: 'Zoe' },
      },
      {
        giver: { uid: 'u-2', displayName: 'Alice', adminLabel: 'Zoe' },
        receiver: { uid: 'u-1', displayName: 'Bob', adminLabel: 'Aaron' },
      },
    ]);

    const tie = reconcileDrawMemberLabels(
      mkDrawState([
        {
          giver: { uid: 'u-9', displayName: 'Alias', adminLabel: null },
          receiver: { uid: 'u-1', displayName: 'Other', adminLabel: null },
        },
        {
          giver: { uid: 'u-1', displayName: 'Alias', adminLabel: null },
          receiver: { uid: 'u-9', displayName: 'Other', adminLabel: null },
        },
      ]),
      new Map([
        ['u-9', 'Alex'],
        ['u-1', 'Alex'],
      ]),
    );
    expect(tie.disclosedGraph?.pairs.map((p) => p.giver.uid)).toEqual(['u-1', 'u-9']);

    const cleared = reconcileDrawMemberLabels(
      updated,
      new Map([
        ['u-1', null],
        ['u-2', null],
      ]),
    );
    expect(cleared.disclosedGraph?.pairs.map((p) => p.giver.uid)).toEqual(['u-2', 'u-1']);
    expect(cleared.disclosedGraph?.pairs[0]?.giver.adminLabel).toBeNull();
    expect(cleared.disclosedGraph?.pairs[0]?.receiver.adminLabel).toBeNull();
  });
});
