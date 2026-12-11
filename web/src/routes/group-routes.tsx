import type { CreateGroupResponse, Locale } from '@ssanta/shared';
import { useCallback, type ReactElement } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import type { GroupsApiClient } from '../adapters/groups-client';
import { useCreateGroupForm } from '../state/use-create-group-form';
import { useGroupDetail, type InitialInviteCredentials } from '../state/use-group-detail';
import { useGroupsList } from '../state/use-groups-list';
import { useHealthCheck, type HealthFetcher } from '../state/use-health-check';
import { CreateGroupPage } from '../ui/CreateGroupPage';
import { DashboardPage } from '../ui/DashboardPage';
import { GroupDetailPage } from '../ui/GroupDetailPage';
import type { TranslateFn } from '../ui/types';

export interface InitialInviteNavState {
  readonly initialInvite: InitialInviteCredentials;
}

function readInitialInvite(state: unknown): InitialInviteCredentials | null {
  const inv = (state as Partial<InitialInviteNavState> | null)?.initialInvite;
  if (!inv || typeof inv !== 'object') return null;
  const { inviteToken: tok, inviteUrl: url } = inv as Record<string, unknown>;
  return typeof tok === 'string' && tok && typeof url === 'string' && url
    ? { inviteToken: tok, inviteUrl: url }
    : null;
}

export function DashboardRoute(p: {
  readonly name: string;
  readonly locale: Locale;
  readonly groupsApiClient: GroupsApiClient;
  readonly healthFetcher?: HealthFetcher;
  readonly t: TranslateFn;
}): ReactElement {
  const groupsState = useGroupsList(p.groupsApiClient);
  const { state: health, retry: onRetryHealth } = useHealthCheck(p.healthFetcher);
  return (
    <DashboardPage
      {...{ name: p.name, locale: p.locale, groupsState, health, onRetryHealth, t: p.t }}
    />
  );
}

export function CreateGroupRoute({
  groupsApiClient,
  t,
}: {
  readonly groupsApiClient: GroupsApiClient;
  readonly t: TranslateFn;
}): ReactElement {
  const navigate = useNavigate();
  const onCreated = useCallback(
    ({ group, inviteToken, inviteUrl }: CreateGroupResponse): void => {
      const state: InitialInviteNavState = { initialInvite: { inviteToken, inviteUrl } };
      void navigate(`/groups/${encodeURIComponent(group.id)}`, { state });
    },
    [navigate],
  );
  return <CreateGroupPage form={useCreateGroupForm(groupsApiClient, onCreated)} t={t} />;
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
  return <GroupDetailPage state={detail} locale={p.locale} t={p.t} />;
}
