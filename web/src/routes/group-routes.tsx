import type { CreateGroupResponse, Locale, OwnWishlist } from '@ssanta/shared';
import { useCallback, useMemo, type ReactElement } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router';
import type { GroupsApiClient } from '../adapters/groups-client';
import { useAuth } from '../state/AuthContext';
import {
  buildMemberLabelMap,
  reconcileAssignmentMemberLabel,
  reconcileDrawMemberLabels,
  reconcileQaMemberLabels,
  reconcileWishlistsMemberLabels,
} from '../state/reconcile-member-labels';
import { buildAuthRedirectUrl } from '../state/return-to';
import { useCreateGroupForm } from '../state/use-create-group-form';
import { useGroupDetail, type InitialInviteCredentials } from '../state/use-group-detail';
import { useGroupDraw } from '../state/use-group-draw';
import { useGroupExclusions } from '../state/use-group-exclusions';
import { useGroupQa } from '../state/use-group-qa';
import { useGroupWishlists } from '../state/use-group-wishlists';
import { useGroupsList } from '../state/use-groups-list';
import { useInvitePreview } from '../state/use-invite-preview';
import { useJoinByCode } from '../state/use-join-by-code';
import { isGroupEffectivelyDrawn, useMyAssignment } from '../state/use-my-assignment';
import { CreateGroupPage } from '../ui/CreateGroupPage';
import { DashboardPage } from '../ui/DashboardPage';
import { GroupDetailPage } from '../ui/GroupDetailPage';
import { InvitePage, type InvitePageAuthMode } from '../ui/InvitePage';
import { JoinByCodePage } from '../ui/JoinByCodePage';
import type { TranslateFn } from '../ui/types';

export interface InitialInviteNavState {
  readonly initialInvite: InitialInviteCredentials;
}

function readInitialInvite(state: unknown): InitialInviteCredentials | null {
  const inv = (state as Partial<InitialInviteNavState> | null)?.initialInvite;
  if (!inv || typeof inv !== 'object') return null;
  const { inviteToken: tok, inviteUrl: url, inviteCode: code } = inv as Record<string, unknown>;
  const inviteCode = typeof code === 'string' && code ? code : null;
  return typeof tok === 'string' && tok && typeof url === 'string' && url
    ? { inviteToken: tok, inviteUrl: url, inviteCode }
    : null;
}

export function DashboardRoute(p: {
  readonly name: string;
  readonly locale: Locale;
  readonly groupsApiClient: GroupsApiClient;
  readonly t: TranslateFn;
}): ReactElement {
  const groupsState = useGroupsList(p.groupsApiClient);
  return <DashboardPage name={p.name} locale={p.locale} groupsState={groupsState} t={p.t} />;
}

export function CreateGroupRoute({
  groupsApiClient,
  locale,
  t,
}: {
  readonly groupsApiClient: GroupsApiClient;
  readonly locale?: Locale;
  readonly t: TranslateFn;
}): ReactElement {
  const navigate = useNavigate();
  const onCreated = useCallback(
    ({ group, inviteToken, inviteUrl, inviteCode }: CreateGroupResponse): void => {
      const state: InitialInviteNavState = {
        initialInvite: { inviteToken, inviteUrl, inviteCode },
      };
      void navigate(`/groups/${encodeURIComponent(group.id)}`, { state });
    },
    [navigate],
  );
  return (
    <CreateGroupPage
      form={useCreateGroupForm(groupsApiClient, onCreated)}
      {...(locale ? { locale } : {})}
      t={t}
    />
  );
}

function useGroupDetailModules(
  detail: ReturnType<typeof useGroupDetail>,
  groupsApiClient: GroupsApiClient,
) {
  const g = detail.status === 'ready' ? detail.group : null;
  const gid = g?.id ?? null;
  const isAdmin = g?.currentUser.role === 'ADMIN';
  const isParticipating = g?.currentUser.isParticipating ?? false;
  const activeDrawId = g?.activeDrawRound?.drawId ?? null;
  const isEffectivelyDrawn = g ? isGroupEffectivelyDrawn(g.status, g.preArchiveStatus) : false;
  const memberSyncKey = g
    ? `${g.members.length}:${g.participatingCount}:${g.members
        .filter((m) => m.isParticipating)
        .map((m) => m.uid)
        .join(',')}`
    : '';
  const exclusionsState = useGroupExclusions({
    groupId: gid,
    isAdmin,
    memberSyncKey,
    groupsApiClient,
  });
  const rawDrawState = useGroupDraw({
    groupId: gid,
    isAdmin,
    activeDrawId,
    isEffectivelyDrawn,
    groupsApiClient,
    onDrawCompleted: detail.applyDrawCompleted,
  });
  const rawAssignmentState = useMyAssignment({
    groupId: gid,
    groupStatus: g?.status ?? null,
    preArchiveStatus: g?.preArchiveStatus ?? null,
    isParticipating,
    activeDrawId,
    groupsApiClient,
  });
  const onWishlistSaved = useCallback(
    (wishlist: OwnWishlist) => detail.applyOwnWishlistSaved(wishlist.items.length > 0),
    [detail.applyOwnWishlistSaved],
  );
  const rawWishlistsState = useGroupWishlists({
    groupId: gid,
    groupStatus: g?.status ?? null,
    preArchiveStatus: g?.preArchiveStatus ?? null,
    isParticipating,
    activeDrawId,
    memberSyncKey,
    groupsApiClient,
    onWishlistSaved,
    onOwnWishlistSynced: detail.applyOwnWishlistSaved,
  });
  const rawQaState = useGroupQa({
    groupId: gid,
    groupStatus: g?.status ?? null,
    preArchiveStatus: g?.preArchiveStatus ?? null,
    isParticipating,
    activeDrawId,
    groupsApiClient,
  });
  const members = g?.members;
  const memberLabels = useMemo(() => buildMemberLabelMap(members ?? []), [members]);
  const drawState = useMemo(
    () => reconcileDrawMemberLabels(rawDrawState, memberLabels),
    [rawDrawState, memberLabels],
  );
  const assignmentState = useMemo(
    () => reconcileAssignmentMemberLabel(rawAssignmentState, memberLabels),
    [rawAssignmentState, memberLabels],
  );
  const wishlistsState = useMemo(
    () => reconcileWishlistsMemberLabels(rawWishlistsState, memberLabels),
    [rawWishlistsState, memberLabels],
  );
  const qaState = useMemo(
    () => reconcileQaMemberLabels(rawQaState, memberLabels),
    [rawQaState, memberLabels],
  );
  return { exclusionsState, drawState, assignmentState, wishlistsState, qaState };
}

export function GroupDetailRoute(p: {
  readonly locale: Locale;
  readonly groupsApiClient: GroupsApiClient;
  readonly t: TranslateFn;
}): ReactElement {
  const { groupId = '' } = useParams();
  const loc = useLocation();
  const navigate = useNavigate();
  const onClearInitialInvite = useCallback(
    () => void navigate(loc.pathname, { replace: true, state: null }),
    [navigate, loc.pathname],
  );
  const onGroupDeletedOrLeft = useCallback(() => void navigate('/', { replace: true }), [navigate]);
  const detail = useGroupDetail({
    groupId,
    groupsApiClient: p.groupsApiClient,
    initialInvite: readInitialInvite(loc.state),
    onClearInitialInvite,
    onGroupDeletedOrLeft,
  });
  const modules = useGroupDetailModules(detail, p.groupsApiClient);
  return <GroupDetailPage state={detail} {...modules} locale={p.locale} t={p.t} />;
}

export function InviteRoute(p: {
  readonly locale: Locale;
  readonly groupsApiClient: GroupsApiClient;
  readonly t: TranslateFn;
}): ReactElement {
  const { token = '' } = useParams();
  const auth = useAuth();
  const navigate = useNavigate();
  const invitePath = `/invite/${encodeURIComponent(token)}`;
  const isBusy = auth.status === 'initializing' || auth.status === 'loading-profile';
  const isAuth = auth.status === 'authenticated' && auth.profile !== null;
  const isVerified = isAuth && auth.profile.emailVerified;
  const toGroup = useCallback(
    (gid: string) => void navigate(`/groups/${encodeURIComponent(gid)}`, { replace: true }),
    [navigate],
  );
  const previewState = useInvitePreview({
    token,
    isVerified,
    groupsApiClient: p.groupsApiClient,
    onAlreadyMember: toGroup,
    onJoined: toGroup,
  });
  if (isAuth && !auth.profile.emailVerified) {
    return <Navigate to={buildAuthRedirectUrl(invitePath, '', '/verify-email')} replace />;
  }
  const authMode: InvitePageAuthMode = isBusy
    ? 'auth-loading'
    : isVerified
      ? 'verified'
      : 'unauthenticated';
  return (
    <InvitePage
      {...{ authMode, previewState, locale: p.locale, t: p.t }}
      signInUrl={buildAuthRedirectUrl(invitePath)}
    />
  );
}

export function JoinByCodeRoute(p: {
  readonly locale: Locale;
  readonly groupsApiClient: GroupsApiClient;
  readonly t: TranslateFn;
}): ReactElement {
  const nav = useNavigate();
  const onLinkToken = useCallback(
    (tok: string) => void nav(`/invite/${encodeURIComponent(tok)}`),
    [nav],
  );
  const toGroup = useCallback(
    (gid: string) => void nav(`/groups/${encodeURIComponent(gid)}`, { replace: true }),
    [nav],
  );
  const state = useJoinByCode({
    groupsApiClient: p.groupsApiClient,
    onLinkToken,
    onAlreadyMember: toGroup,
    onJoined: toGroup,
  });
  return <JoinByCodePage state={state} locale={p.locale} t={p.t} />;
}
