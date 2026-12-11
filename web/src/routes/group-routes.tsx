import type { Locale } from '@ssanta/shared';
import type { ReactElement } from 'react';
import type { GroupsApiClient } from '../adapters/groups-client';
import { useGroupsList } from '../state/use-groups-list';
import { useHealthCheck, type HealthFetcher } from '../state/use-health-check';
import { DashboardPage } from '../ui/DashboardPage';
import type { TranslateFn } from '../ui/types';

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
