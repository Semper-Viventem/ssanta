import * as S from '@ssanta/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { GroupsApiClient } from '../adapters/groups-client';
import { ApiClientError } from '../adapters/http-client';
import { resolveAuthErrorMessageKey } from './auth-error-keys';

const [HTTP_FORBIDDEN, HTTP_NOT_FOUND] = [403, 404] as const;
export type InitialInviteCredentials = {
  readonly inviteToken: string;
  readonly inviteUrl: string;
  readonly inviteCode: string | null;
};
export type GroupDetailStatus = 'loading' | 'ready' | 'not-found' | 'forbidden' | 'error';
export type InviteLoadStatus = 'idle' | 'loading' | 'ready' | 'error';
export type GroupActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly errorKey: S.I18nMessageKey; readonly code?: S.ApiErrorCode };
export type UpdateMemberLabelActionResult =
  | { readonly ok: true; readonly member: S.GroupMember }
  | { readonly ok: false; readonly errorKey: S.I18nMessageKey; readonly code?: S.ApiErrorCode };
export type SendInviteEmailsActionResult =
  | {
      readonly ok: true;
      readonly sentCount: number;
      readonly requestedCount: number;
      readonly inviteEmailCount: number;
      readonly inviteEmailCap: number;
    }
  | {
      readonly ok: false;
      readonly errorKey: S.I18nMessageKey;
      readonly code?: S.ApiErrorCode;
      readonly retryAfterSeconds?: number;
    };
export type WishlistReminderActionResult =
  | { readonly ok: true; readonly result: S.SendWishlistRemindersResponse }
  | {
      readonly ok: false;
      readonly errorKey: S.I18nMessageKey;
      readonly code?: S.ApiErrorCode;
      readonly retryAfterSeconds?: number;
      readonly nextAvailableAt?: string;
    };
export interface UseGroupDetailOptions {
  readonly groupId: string;
  readonly groupsApiClient: GroupsApiClient;
  readonly initialInvite?: InitialInviteCredentials | null;
  readonly onClearInitialInvite?: () => void;
  readonly onGroupDeletedOrLeft?: () => void;
}
interface Snap {
  readonly status: GroupDetailStatus;
  readonly group: S.GroupDetail | null;
  readonly errorKey: S.I18nMessageKey | null;
  readonly inviteStatus: InviteLoadStatus;
  readonly inviteCredentials: S.InviteCredentials | null;
  readonly inviteErrorKey: S.I18nMessageKey | null;
}
type InvFields = Pick<
  S.InviteCredentials,
  'inviteEnabled' | 'hasActiveToken' | 'inviteToken' | 'inviteUrl' | 'inviteCode'
>;
type Updater = (prev: Snap) => Snap;
interface TaskOutcome {
  readonly updater?: Updater;
  readonly after?: () => void;
}
interface LiveRefs {
  mounted: boolean;
  activeGroupId: string;
  groupGen: number;
  busy: boolean;
  sendingInviteEmails: boolean;
  sendingWishlistReminders: boolean;
  updatingMemberLabel: boolean;
  inviteUrl: string | null;
  ctrl: AbortController | null;
  req: number;
  o: UseGroupDetailOptions;
  seed: { readonly groupId: string; readonly invite: InitialInviteCredentials } | null;
  scrubbed: InitialInviteCredentials | null;
}
const INIT: Snap = {
  status: 'loading',
  group: null,
  errorKey: null,
  inviteStatus: 'idle',
  inviteCredentials: null,
  inviteErrorKey: null,
};
const REVOKED: InvFields = {
  inviteEnabled: false,
  hasActiveToken: false,
  inviteToken: null,
  inviteUrl: null,
  inviteCode: null,
};
const seedCreds = (inv: S.GroupAdminMeta, seed: InitialInviteCredentials): S.InviteCredentials => ({
  ...inv,
  ...seed,
});
const rnd = (g: S.GroupDetail, st: S.GroupStatus) => (st === 'DRAWN' ? g.activeDrawRound : null);
function loadFailure(e: unknown): Pick<Snap, 'status' | 'errorKey'> {
  const errorKey = resolveAuthErrorMessageKey(e, 'common.unexpectedError');
  if (e instanceof ApiClientError) {
    if (e.statusCode === HTTP_NOT_FOUND || e.code === 'NOT_FOUND')
      return { status: 'not-found', errorKey };
    if (e.statusCode === HTTP_FORBIDDEN || e.code === 'FORBIDDEN')
      return { status: 'forbidden', errorKey };
  }
  return { status: 'error', errorKey };
}
function patchInv(prev: Snap, p: InvFields, nextSt?: S.GroupStatus): Snap {
  const g = prev.group;
  const b = prev.inviteCredentials ?? g?.invite;
  const keep =
    p.hasActiveToken && p.inviteToken === null && p.inviteUrl === null && p.inviteCode === null;
  const inviteToken = keep ? (prev.inviteCredentials?.inviteToken ?? null) : p.inviteToken;
  const inviteUrl = keep ? (prev.inviteCredentials?.inviteUrl ?? null) : p.inviteUrl;
  const inviteCode = keep ? (prev.inviteCredentials?.inviteCode ?? null) : p.inviteCode;
  const inviteCredentials: S.InviteCredentials = {
    inviteEmailCount: b?.inviteEmailCount ?? 0,
    inviteEmailCap: b?.inviteEmailCap ?? 1,
    inviteEnabled: p.inviteEnabled,
    hasActiveToken: p.hasActiveToken,
    inviteToken,
    inviteUrl,
    inviteCode,
  };
  const st = nextSt ?? g?.status;
  const inv = g?.invite
    ? { ...g.invite, inviteEnabled: p.inviteEnabled, hasActiveToken: p.hasActiveToken }
    : null;
  const group = g && st ? { ...g, status: st, activeDrawRound: rnd(g, st), invite: inv } : null;
  return { ...prev, group, inviteStatus: 'ready', inviteCredentials, inviteErrorKey: null };
}

function patchDrawCompleted(prev: Snap, s: S.DrawRoundSummary): Snap {
  if (!prev.group) return prev;
  const invite = prev.group.invite ? { ...prev.group.invite, inviteEnabled: false } : null;
  const activeDrawRound = { drawId: s.drawId, roundNumber: s.roundNumber, drawnAt: s.drawnAt };
  const group: S.GroupDetail = {
    ...prev.group,
    status: 'DRAWN',
    participatingCount: s.participatingCount,
    activeDrawRound,
    invite,
  };
  const inviteCredentials = prev.inviteCredentials
    ? { ...prev.inviteCredentials, inviteEnabled: false }
    : null;
  return { ...prev, group, inviteCredentials };
}

function patchInviteEmailCount(prev: Snap, res: S.SendInviteEmailsResponse): Snap {
  const invite = prev.group?.invite
    ? {
        ...prev.group.invite,
        inviteEmailCount: res.inviteEmailCount,
        inviteEmailCap: res.inviteEmailCap,
      }
    : null;
  const group = prev.group ? { ...prev.group, invite } : null;
  const inviteCredentials = prev.inviteCredentials
    ? {
        ...prev.inviteCredentials,
        inviteEmailCount: res.inviteEmailCount,
        inviteEmailCap: res.inviteEmailCap,
      }
    : null;
  return { ...prev, group, inviteCredentials };
}

function useInviteEmailAction(
  id: string,
  c: GroupsApiClient,
  liveRef: { current: LiveRefs },
  setSnap: Dispatch<SetStateAction<Snap>>,
) {
  const [trackedId, setTrackedId] = useState(id);
  const [isSendingInviteEmails, setIsSendingInviteEmails] = useState(false);
  if (trackedId !== id) {
    setTrackedId(id);
    setIsSendingInviteEmails(false);
  }
  const sendInviteEmails = useCallback(
    async (emails: readonly string[]): Promise<SendInviteEmailsActionResult> => {
      if (liveRef.current.sendingInviteEmails) {
        return { ok: false, errorKey: 'errors.conflict' };
      }
      const normalizedEmails = S.deduplicateEmails(
        emails.map((email) => email.trim().toLowerCase()),
      );
      const [actionGroupId, actionGen] = [id, liveRef.current.groupGen];
      const isCurrent = () =>
        liveRef.current.mounted &&
        liveRef.current.activeGroupId === actionGroupId &&
        liveRef.current.groupGen === actionGen;
      liveRef.current.sendingInviteEmails = true;
      setIsSendingInviteEmails(true);
      try {
        const res = await c.sendInviteEmails(id, { emails: normalizedEmails });
        if (!isCurrent()) return { ok: false, errorKey: 'common.unexpectedError' };
        setSnap((prev) => patchInviteEmailCount(prev, res));
        return {
          ok: true,
          sentCount: res.sentCount,
          requestedCount: normalizedEmails.length,
          inviteEmailCount: res.inviteEmailCount,
          inviteEmailCap: res.inviteEmailCap,
        };
      } catch (e: unknown) {
        const errorKey = resolveAuthErrorMessageKey(e, 'common.unexpectedError');
        if (e instanceof ApiClientError) {
          return {
            ok: false,
            errorKey,
            code: e.code,
            ...(e.retryAfterSeconds !== undefined
              ? { retryAfterSeconds: e.retryAfterSeconds }
              : {}),
          };
        }
        return { ok: false, errorKey };
      } finally {
        if (isCurrent()) {
          liveRef.current.sendingInviteEmails = false;
          setIsSendingInviteEmails(false);
        }
      }
    },
    [c, id, liveRef, setSnap],
  );
  return { isSendingInviteEmails, sendInviteEmails };
}

function patchUpdatedMember(prev: Snap, member: S.GroupMember): Snap {
  if (!prev.group) return prev;
  return {
    ...prev,
    group: {
      ...prev.group,
      members: prev.group.members.map((m) => (m.uid === member.uid ? member : m)),
    },
  };
}

function useMemberLabelAction(
  id: string,
  c: GroupsApiClient,
  liveRef: { current: LiveRefs },
  setSnap: Dispatch<SetStateAction<Snap>>,
) {
  const [trackedId, setTrackedId] = useState(id);
  const [updatingMemberLabelUid, setUpdatingMemberLabelUid] = useState<string | null>(null);
  if (trackedId !== id) {
    setTrackedId(id);
    setUpdatingMemberLabelUid(null);
  }
  const updateMemberLabel = useCallback(
    async (
      memberUid: string,
      input: S.UpdateMemberLabelRequestInput,
    ): Promise<UpdateMemberLabelActionResult> => {
      if (liveRef.current.updatingMemberLabel || liveRef.current.busy) {
        return { ok: false, errorKey: 'errors.conflict' };
      }
      const [actionGroupId, actionGen] = [id, liveRef.current.groupGen];
      const isCurrent = () =>
        liveRef.current.mounted &&
        liveRef.current.activeGroupId === actionGroupId &&
        liveRef.current.groupGen === actionGen;
      liveRef.current.updatingMemberLabel = true;
      setUpdatingMemberLabelUid(memberUid);
      try {
        const res = await c.updateMemberLabel(id, memberUid, input);
        if (!isCurrent()) return { ok: false, errorKey: 'common.unexpectedError' };
        setSnap((prev) => patchUpdatedMember(prev, res.member));
        return { ok: true, member: res.member };
      } catch (e: unknown) {
        const errorKey = resolveAuthErrorMessageKey(e, 'common.unexpectedError');
        return e instanceof ApiClientError
          ? { ok: false, errorKey, code: e.code }
          : { ok: false, errorKey };
      } finally {
        if (isCurrent()) {
          liveRef.current.updatingMemberLabel = false;
          setUpdatingMemberLabelUid(null);
        }
      }
    },
    [c, id, liveRef, setSnap],
  );
  return { updatingMemberLabelUid, updateMemberLabel };
}

function patchOwnWishlistStatus(prev: Snap, hasWishlist: boolean): Snap {
  const g = prev.group;
  if (!g || g.currentUser.role !== 'ADMIN' || !g.currentUser.isParticipating) return prev;
  const uid = g.currentUser.uid;
  let changed = false;
  const members = g.members.map((m) => {
    if (m.uid !== uid) return m;
    const nextHasWishlist = m.isParticipating ? hasWishlist : null;
    if (m.hasWishlist === nextHasWishlist) return m;
    changed = true;
    return { ...m, hasWishlist: nextHasWishlist };
  });
  return changed ? { ...prev, group: { ...g, members } } : prev;
}

function patchWishlistReminderMeta(prev: Snap, res: S.SendWishlistRemindersResponse): Snap {
  if (!prev.group) return prev;
  return {
    ...prev,
    group: {
      ...prev.group,
      wishlistReminder: { lastSentAt: res.lastSentAt, nextAvailableAt: res.nextAvailableAt },
    },
  };
}

function patchWishlistReminderCooldown(prev: Snap, nextAvailableAt: string): Snap {
  if (!prev.group) return prev;
  return {
    ...prev,
    group: {
      ...prev.group,
      wishlistReminder: {
        lastSentAt: prev.group.wishlistReminder?.lastSentAt ?? null,
        nextAvailableAt,
      },
    },
  };
}

function extractValidNextAvailableAt(
  details?: Readonly<Record<string, unknown>>,
): string | undefined {
  const raw = details?.['nextAvailableAt'];
  return typeof raw === 'string' && Number.isFinite(Date.parse(raw)) ? raw : undefined;
}

function useWishlistReminderAction(
  id: string,
  c: GroupsApiClient,
  liveRef: { current: LiveRefs },
  setSnap: Dispatch<SetStateAction<Snap>>,
) {
  const [trackedId, setTrackedId] = useState(id);
  const [isSendingWishlistReminders, setIsSendingWishlistReminders] = useState(false);
  if (trackedId !== id) {
    setTrackedId(id);
    setIsSendingWishlistReminders(false);
  }
  const sendWishlistReminders = useCallback(async (): Promise<WishlistReminderActionResult> => {
    if (liveRef.current.sendingWishlistReminders || liveRef.current.busy) {
      return { ok: false, errorKey: 'errors.conflict' };
    }
    const [actionGroupId, actionGen] = [id, liveRef.current.groupGen];
    const isCurrent = () =>
      liveRef.current.mounted &&
      liveRef.current.activeGroupId === actionGroupId &&
      liveRef.current.groupGen === actionGen;
    liveRef.current.sendingWishlistReminders = true;
    setIsSendingWishlistReminders(true);
    try {
      const res = await c.sendWishlistReminders(id);
      if (!isCurrent()) return { ok: false, errorKey: 'common.unexpectedError' };
      setSnap((prev) => patchWishlistReminderMeta(prev, res));
      return { ok: true, result: res };
    } catch (e: unknown) {
      if (e instanceof ApiClientError) {
        const nextAvailableAt =
          e.code === 'WISHLIST_REMINDER_COOLDOWN'
            ? extractValidNextAvailableAt(e.details)
            : undefined;
        if (nextAvailableAt !== undefined && isCurrent()) {
          setSnap((prev) => patchWishlistReminderCooldown(prev, nextAvailableAt));
        }
        return {
          ok: false,
          errorKey: e.messageKey,
          code: e.code,
          ...(e.retryAfterSeconds !== undefined ? { retryAfterSeconds: e.retryAfterSeconds } : {}),
          ...(nextAvailableAt !== undefined ? { nextAvailableAt } : {}),
        };
      }
      return {
        ok: false,
        errorKey: resolveAuthErrorMessageKey(e, 'errors.wishlistReminderDeliveryFailed'),
      };
    } finally {
      if (isCurrent()) {
        liveRef.current.sendingWishlistReminders = false;
        setIsSendingWishlistReminders(false);
      }
    }
  }, [c, id, liveRef, setSnap]);
  return { isSendingWishlistReminders, sendWishlistReminders };
}

type RunFn = (task: () => Promise<TaskOutcome | Updater | void>) => Promise<GroupActionResult>;
function buildActions(
  id: string,
  c: GroupsApiClient,
  liveRef: { current: LiveRefs },
  run: RunFn,
  reloadInvite: () => void,
) {
  const upd =
    (fn: (g: S.GroupDetail) => S.GroupDetail): Updater =>
    (s) =>
      s.group ? { ...s, group: fn(s.group) } : s;
  const merge = (r: Partial<S.GroupDetail>) => upd((g) => ({ ...g, ...r }));
  const inv =
    (p: InvFields, st?: S.GroupStatus): Updater =>
    (s) =>
      patchInv(s, p, st);
  const exit = () => liveRef.current.o.onGroupDeletedOrLeft?.();
  const setRos = (
    { status, participatingCount }: { status: S.GroupStatus; participatingCount: number },
    fn: (g: S.GroupDetail) => Partial<S.GroupDetail>,
  ) =>
    upd((g) => ({ ...g, status, participatingCount, activeDrawRound: rnd(g, status), ...fn(g) }));
  return {
    updateGroup: (p: S.UpdateGroupRequest) =>
      run(async () => ((g) => (s: Snap) => ({ ...s, group: g }))(await c.updateGroup(id, p))),
    archiveGroup: () => run(async () => merge(await c.archiveGroup(id))),
    unarchiveGroup: () => run(async () => merge(await c.unarchiveGroup(id))),
    deleteGroup: () => run(async () => (await c.deleteGroup(id), { after: exit })),
    leaveGroup: () => run(async () => (await c.leaveGroup(id), { after: exit })),
    updateInviteSettings: (i: S.UpdateInviteSettingsRequest) =>
      run(async () => {
        const r = await c.updateGroupInviteSettings(id, i);
        const after = () => {
          if (r.inviteUrl !== null) liveRef.current.inviteUrl = r.inviteUrl;
          else if (!r.hasActiveToken) liveRef.current.inviteUrl = null;
          else if (liveRef.current.inviteUrl === null) reloadInvite();
        };
        return { updater: inv(r, r.status), after };
      }),
    rotateInvite: () =>
      run(async () => {
        const r = await c.rotateGroupInvite(id);
        return {
          updater: inv({ ...r, hasActiveToken: true }),
          after: () => void (liveRef.current.inviteUrl = r.inviteUrl),
        };
      }),
    revokeInvite: () =>
      run(async () => {
        await c.revokeGroupInvite(id);
        return {
          updater: inv(REVOKED),
          after: () => void (liveRef.current.inviteUrl = null),
        };
      }),
    updateAdminParticipation: (i: S.UpdateAdminParticipationRequest) =>
      run(async () => {
        const r = await c.updateAdminParticipation(id, i);
        const p = r.isParticipating;
        return setRos(r, (g) => ({
          currentUser: { ...g.currentUser, isParticipating: p },
          members: g.members.map((m) =>
            m.uid === g.currentUser.uid
              ? {
                  ...m,
                  isParticipating: p,
                  hasWishlist: p && m.isParticipating ? m.hasWishlist : null,
                }
              : m,
          ),
        }));
      }),
    removeMember: (u: string, i?: S.RemoveMemberRequest) =>
      run(async () => {
        const r = await c.removeMember(id, u, i);
        return setRos(r, (g) => ({ members: g.members.filter((m) => m.uid !== r.removedUid) }));
      }),
  };
}

function useDetailActions(
  id: string,
  c: GroupsApiClient,
  liveRef: { current: LiveRefs },
  setSnap: Dispatch<SetStateAction<Snap>>,
  reloadInvite: () => void,
) {
  const [isBusy, setIsBusy] = useState(false);
  const [actionErrorKey, setActionErrorKey] = useState<S.I18nMessageKey | null>(null);
  useEffect(() => {
    setActionErrorKey(null);
    setIsBusy(false);
  }, [id]);
  const run: RunFn = useCallback(
    async (task) => {
      if (liveRef.current.busy) return { ok: false, errorKey: 'errors.conflict' };
      const [actionGroupId, actionGen] = [id, liveRef.current.groupGen];
      const isCurrent = () =>
        liveRef.current.mounted &&
        liveRef.current.activeGroupId === actionGroupId &&
        liveRef.current.groupGen === actionGen;
      liveRef.current.busy = true;
      setIsBusy(true);
      setActionErrorKey(null);
      try {
        const res = await task();
        if (!isCurrent()) return { ok: false, errorKey: 'common.unexpectedError' };
        if (typeof res === 'function') setSnap(res);
        else {
          if (res?.updater) setSnap(res.updater);
          res?.after?.();
        }
        return { ok: true };
      } catch (e: unknown) {
        const errorKey = resolveAuthErrorMessageKey(e, 'common.unexpectedError');
        if (isCurrent()) setActionErrorKey(errorKey);
        return e instanceof ApiClientError
          ? { ok: false, errorKey, code: e.code }
          : { ok: false, errorKey };
      } finally {
        if (isCurrent()) {
          liveRef.current.busy = false;
          setIsBusy(false);
        }
      }
    },
    [id, liveRef, setSnap],
  );
  const actions = useMemo(
    () => buildActions(id, c, liveRef, run, reloadInvite),
    [c, id, liveRef, reloadInvite, run],
  );
  const clearActionError = useCallback(() => setActionErrorKey(null), []);
  const applyDrawCompleted = useCallback(
    (summary: S.DrawRoundSummary): void => {
      setSnap((prev) => patchDrawCompleted(prev, summary));
    },
    [setSnap],
  );
  const applyOwnWishlistSaved = useCallback(
    (hasWishlist: boolean): void => {
      setSnap((prev) => patchOwnWishlistStatus(prev, hasWishlist));
    },
    [setSnap],
  );
  const inviteEmail = useInviteEmailAction(id, c, liveRef, setSnap);
  const wishlistReminder = useWishlistReminderAction(id, c, liveRef, setSnap);
  const memberLabel = useMemberLabelAction(id, c, liveRef, setSnap);
  return {
    isBusy,
    actionErrorKey,
    clearActionError,
    applyDrawCompleted,
    applyOwnWishlistSaved,
    ...actions,
    ...inviteEmail,
    ...wishlistReminder,
    ...memberLabel,
  };
}

export type GroupDetailState = Snap &
  ReturnType<typeof useDetailActions> & {
    readonly reload: () => void;
    readonly reloadInvite: () => void;
  };

function reconcileFetchedInvite(c: Snap, v: S.InviteCredentials): Snap {
  const inviteCredentials =
    c.group?.status === 'DRAWN' && c.group.invite?.inviteEnabled === false
      ? { ...v, inviteEnabled: false }
      : v;
  return { ...c, inviteStatus: 'ready', inviteCredentials, inviteErrorKey: null };
}

function createLiveRefs(
  gid: string,
  o: UseGroupDetailOptions,
  initialInvite: InitialInviteCredentials | null,
): LiveRefs {
  return {
    mounted: true,
    activeGroupId: gid,
    groupGen: 0,
    busy: false,
    sendingInviteEmails: false,
    sendingWishlistReminders: false,
    updatingMemberLabel: false,
    inviteUrl: null,
    ctrl: null,
    req: 0,
    o,
    seed: initialInvite ? { groupId: gid, invite: initialInvite } : null,
    scrubbed: null,
  };
}

export function useGroupDetail(o: UseGroupDetailOptions): GroupDetailState {
  const { groupId: gid, groupsApiClient: client, initialInvite = null } = o;
  const [snap, setSnap] = useState<Snap>(INIT);
  const refs = useRef<LiveRefs>(createLiveRefs(gid, o, initialInvite));
  refs.current.o = o;
  if (refs.current.activeGroupId !== gid) {
    refs.current.activeGroupId = gid;
    refs.current.groupGen += 1;
    refs.current.busy = false;
    refs.current.sendingInviteEmails = false;
    refs.current.sendingWishlistReminders = false;
    refs.current.updatingMemberLabel = false;
    refs.current.inviteUrl = null;
  }
  useEffect(() => {
    if (!initialInvite) return;
    refs.current.seed = { groupId: gid, invite: initialInvite };
    if (refs.current.scrubbed !== initialInvite) {
      refs.current.scrubbed = initialInvite;
      refs.current.o.onClearInitialInvite?.();
    }
  }, [gid, initialInvite]);
  const start = useCallback(() => {
    refs.current.ctrl?.abort();
    const ctrl = (refs.current.ctrl = new AbortController());
    return [++refs.current.req, ctrl.signal] as const;
  }, []);
  const fetchInvite = useCallback(
    (id: number, sig: AbortSignal): void => {
      const set = (upd: Updater, url: string | null) => {
        if (refs.current.req !== id || sig.aborted) return;
        refs.current.inviteUrl = url;
        setSnap(upd);
      };
      setSnap((c) => ({ ...c, inviteStatus: 'loading', inviteErrorKey: null }));
      void client
        .getGroupInvite(gid, sig)
        .then((v) => set((c) => reconcileFetchedInvite(c, v), v.inviteUrl))
        .catch((e: unknown) => {
          const inviteErrorKey = resolveAuthErrorMessageKey(e);
          set((c) => ({ ...c, inviteStatus: 'error', inviteErrorKey }), null);
        });
    },
    [client, gid],
  );
  const loadGroup = useCallback(
    (useSeed: boolean): void => {
      const [id, sig] = start();
      const live = () => refs.current.req === id && !sig.aborted;
      setSnap((c) => ({ ...c, status: 'loading', errorKey: null }));
      void client
        .getGroupDetail(gid, sig)
        .then((group) => {
          if (!live()) return;
          const [isAdmin, seed] = [group.currentUser.role === 'ADMIN', refs.current.seed];
          const okSeed =
            useSeed && isAdmin && seed?.groupId === gid && group.invite?.hasActiveToken;
          const creds = okSeed && group.invite ? seedCreds(group.invite, seed.invite) : null;
          const inviteStatus: InviteLoadStatus = creds ? 'ready' : isAdmin ? 'loading' : 'idle';
          refs.current.inviteUrl = creds?.inviteUrl ?? null;
          setSnap({ ...INIT, status: 'ready', group, inviteStatus, inviteCredentials: creds });
          if (isAdmin && !creds) fetchInvite(id, sig);
        })
        .catch((e: unknown) => {
          if (!live()) return;
          refs.current.inviteUrl = null;
          setSnap({ ...INIT, ...loadFailure(e) });
        });
    },
    [client, fetchInvite, gid, start],
  );
  useEffect(() => {
    refs.current.mounted = true;
    loadGroup(true);
    return () => (
      (refs.current.mounted = false),
      (refs.current.req += 1),
      refs.current.ctrl?.abort()
    );
  }, [loadGroup]);
  const reload = useCallback(() => ((refs.current.seed = null), loadGroup(false)), [loadGroup]);
  const reloadInvite = useCallback(
    () => ((refs.current.seed = null), fetchInvite(...start())),
    [fetchInvite, start],
  );
  const actions = useDetailActions(gid, client, refs, setSnap, reloadInvite);
  return { ...snap, ...actions, reload, reloadInvite };
}
