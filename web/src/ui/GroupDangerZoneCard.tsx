import type { GroupStatus } from '@ssanta/shared';
import type { ReactElement } from 'react';
import type { TranslateFn } from './types';

export type DangerZoneAction = 'archive-group' | 'unarchive-group' | 'delete-group';
const DEL =
  'min-h-12 cursor-pointer rounded-xl bg-rose-700 px-5 py-2 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700';

export interface GroupDangerZoneCardProps {
  readonly status: GroupStatus;
  readonly isBusy: boolean;
  readonly onAction: (action: DangerZoneAction) => void;
  readonly t: TranslateFn;
}

export function GroupDangerZoneCard(p: GroupDangerZoneCardProps): ReactElement {
  const arch = p.status === 'ARCHIVED';
  const act: DangerZoneAction = arch ? 'unarchive-group' : 'archive-group';
  return (
    <section className="ui-card flex h-full min-w-0 flex-col gap-4 border-rose-200">
      <h3 className="text-lg font-semibold text-slate-900">{p.t('groups.dangerZoneHeading')}</h3>
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={p.isBusy} onClick={() => p.onAction(act)} className="ui-b2">
          {p.t(arch ? 'groups.unarchiveButton' : 'groups.archiveButton')}
        </button>
        <button
          type="button"
          disabled={p.isBusy}
          onClick={() => p.onAction('delete-group')}
          className={DEL}
        >
          {p.t('groups.deleteButton')}
        </button>
      </div>
    </section>
  );
}
