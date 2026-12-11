import type { CreateGroupResponse, Locale } from '@ssanta/shared';
import { useCallback, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import type { GroupsApiClient } from '../adapters/groups-client';
import { useCreateGroupForm } from '../state/use-create-group-form';
import { useGroupsList } from '../state/use-groups-list';
import { useHealthCheck, type HealthFetcher } from '../state/use-health-check';
import { CreateGroupPage } from '../ui/CreateGroupPage';
import { DashboardPage } from '../ui/DashboardPage';
import type { TranslateFn } from '../ui/types';

export interface InitialInviteNavState {
  readonly initialInvite: { readonly inviteToken: string; readonly inviteUrl: string };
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
