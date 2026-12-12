import {
  formatMemberDisplayName,
  MAX_EXCLUSIONS_PER_GROUP,
  type ExclusionDirection,
  type FeasibilitySummary,
  type GroupDetail,
  type GroupMember,
  type I18nMessageKey,
} from '@ssanta/shared';
import { useEffect, useId, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import type { GroupExclusionsState } from '../state/use-group-exclusions';
import type { TranslateFn } from './types';

const MIN_EXCLUSION_MEMBERS = 2;
const [BI, ONE] = ['↔', '→'] as const;
const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const READY = 'ui-msg border-emerald-200 bg-emerald-50 text-emerald-900';
const WARN = 'ui-msg border-amber-200 bg-amber-50 text-amber-950';
const LBL = 'block text-sm font-medium text-slate-700';
const ROW =
  'flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 medium:flex-row medium:items-center medium:justify-between';
const RM =
  'min-h-12 shrink-0 cursor-pointer rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700';

export interface GroupExclusionsCardProps {
  readonly group: GroupDetail;
  readonly exclusionsState: GroupExclusionsState;
  readonly t: TranslateFn;
}

function formatFeasibility(
  f: FeasibilitySummary,
  byUid: ReadonlyMap<string, string>,
  t: TranslateFn,
): string {
  if (f.feasible) return t('exclusions.feasibilityReady', { count: f.participatingCount });
  const d = f.diagnostic;
  if (d?.kind === 'MIN_PARTICIPANTS_NOT_MET' || f.reasonCode === 'MIN_PARTICIPANTS_NOT_MET') {
    return t('exclusions.feasibilityMinParticipants', {
      min: f.minRequired,
      count: f.participatingCount,
    });
  }
  const names = d ? d.affectedMemberUids.map((u) => byUid.get(u) ?? u).join(', ') : '';
  const map: Partial<Record<string, I18nMessageKey>> = {
    NO_VALID_RECIPIENT: 'exclusions.feasibilityNoValidRecipient',
    NO_VALID_GIVER: 'exclusions.feasibilityNoValidGiver',
    EXCLUSION_CONFLICT: 'exclusions.feasibilityConflict',
  };
  const key = d && names ? map[d.kind] : undefined;
  return key ? t(key, { names }) : t('exclusions.feasibilityGenericInfeasible');
}

interface AddExclusionFormProps {
  readonly members: readonly GroupMember[];
  readonly disabled: boolean;
  readonly isBusy: boolean;
  readonly limitReached: boolean;
  readonly onAdd: GroupExclusionsState['addExclusion'];
  readonly t: TranslateFn;
}

function AddExclusionForm(p: AddExclusionFormProps): ReactElement {
  const { members, disabled, isBusy, limitReached, onAdd, t } = p;
  const [srcId, tgtId, dirId] = [useId(), useId(), useId()];
  const [src, setSrc] = useState('');
  const [tgt, setTgt] = useState('');
  const [dir, setDir] = useState<ExclusionDirection>('BIDIRECTIONAL');
  const [localErr, setLocalErr] = useState<I18nMessageKey | null>(null);
  useEffect(() => {
    const valid = new Set(members.map((m) => m.uid));
    if (src && !valid.has(src)) setSrc('');
    if (tgt && !valid.has(tgt)) setTgt('');
  }, [members, src, tgt]);
  const tooFew = members.length < MIN_EXCLUSION_MEMBERS;
  const selfPair = Boolean(src && tgt && src === tgt);
  const locked = disabled || isBusy || tooFew || limitReached;
  const canAdd = !locked && Boolean(src) && Boolean(tgt) && !selfPair;
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!src || !tgt) return;
    if (selfPair) return setLocalErr('errors.selfExclusionNotAllowed');
    if (!canAdd) return;
    setLocalErr(null);
    void onAdd({ sourceUid: src, targetUid: tgt, direction: dir }).then((r) => {
      if (r.ok) {
        setSrc('');
        setTgt('');
        setDir('BIDIRECTIONAL');
      }
    });
  };
  const picker = (id: string, lk: I18nMessageKey, val: string, set: (v: string) => void) => (
    <div className="space-y-1">
      <label htmlFor={id} className={LBL}>
        {t(lk)}
      </label>
      <select
        id={id}
        value={val}
        disabled={locked}
        onChange={(e) => (set(e.target.value), setLocalErr(null))}
        className="ui-in"
      >
        <option value="">{t('exclusions.selectPlaceholder')}</option>
        {members.map((m) => (
          <option key={m.uid} value={m.uid}>
            {formatMemberDisplayName(m.displayName, m.adminLabel)}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <form onSubmit={onSubmit} className="space-y-3 border-t border-slate-200 pt-4">
      {tooFew && <p className="text-xs text-slate-600">{t('exclusions.needTwoMembersHint')}</p>}
      {limitReached && (
        <p className="text-xs font-medium text-amber-900">
          {t('exclusions.limitNotice', { max: MAX_EXCLUSIONS_PER_GROUP })}
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 medium:grid-cols-2">
        {picker(srcId, 'exclusions.sourceLabel', src, setSrc)}
        {picker(tgtId, 'exclusions.targetLabel', tgt, setTgt)}
      </div>
      <div className="space-y-1">
        <label htmlFor={dirId} className={LBL}>
          {t('exclusions.directionLabel')}
        </label>
        <select
          id={dirId}
          value={dir}
          disabled={locked}
          onChange={(e) => setDir(e.target.value as ExclusionDirection)}
          className="ui-in"
        >
          <option value="BIDIRECTIONAL">{t('exclusions.directionBidirectional')}</option>
          <option value="ONE_WAY">{t('exclusions.directionOneWay')}</option>
        </select>
      </div>
      {(selfPair || localErr) && (
        <p role="alert" className={ERR}>
          {t(localErr ?? 'errors.selfExclusionNotAllowed')}
        </p>
      )}
      <button type="submit" disabled={!canAdd} className="ui-b1">
        {t(isBusy ? 'exclusions.addingButton' : 'exclusions.addButton')}
      </button>
    </form>
  );
}

export function GroupExclusionsCard({
  group: g,
  exclusionsState: ex,
  t,
}: GroupExclusionsCardProps): ReactElement {
  const byUid = useMemo(
    () =>
      new Map(g.members.map((m) => [m.uid, formatMemberDisplayName(m.displayName, m.adminLabel)])),
    [g.members],
  );
  const members = useMemo(() => g.members.filter((m) => m.isParticipating), [g.members]);
  const formDisabled = g.status === 'ARCHIVED' || ex.status !== 'ready';
  const f = ex.feasibility;
  const fProps = f
    ? {
        'data-testid': f.feasible ? 'feasibility-ready' : 'feasibility-warning',
        className: f.feasible ? READY : WARN,
      }
    : null;
  const formP = {
    members,
    disabled: formDisabled,
    isBusy: ex.isBusy,
    limitReached: ex.exclusions.length >= MAX_EXCLUSIONS_PER_GROUP,
    onAdd: ex.addExclusion,
    t,
  };
  return (
    <section
      data-testid="group-exclusions-card"
      className="ui-card flex h-full min-w-0 flex-col gap-4"
    >
      <div className="space-y-1">
        <h3 className="text-lg font-semibold text-slate-900">{t('exclusions.sectionTitle')}</h3>
        <p className="text-sm text-slate-600">{t('exclusions.subtitle')}</p>
        {g.status === 'DRAWN' && (
          <p className="text-xs font-medium text-slate-600">{t('exclusions.postDrawHint')}</p>
        )}
      </div>
      {ex.status === 'loading' && !f && (
        <p role="status" aria-live="polite" className="text-sm text-slate-600">
          {t('common.loading')}
        </p>
      )}
      {ex.status === 'error' && (
        <div className="space-y-3">
          <p role="alert" className={ERR}>
            {t(ex.errorKey ?? 'common.unexpectedError')}
          </p>
          <button type="button" onClick={ex.reload} className="ui-b2">
            {t('common.retry')}
          </button>
        </div>
      )}
      {ex.status !== 'error' && ex.errorKey && (
        <p role="alert" className={ERR}>
          {t(ex.errorKey)}
        </p>
      )}
      {f && fProps && (
        <p role="status" {...fProps}>
          {formatFeasibility(f, byUid, t)}
        </p>
      )}
      {ex.status === 'ready' && ex.exclusions.length === 0 && (
        <p className="text-sm text-slate-600">{t('exclusions.emptyHint')}</p>
      )}
      {ex.exclusions.length > 0 && (
        <ul className="space-y-2">
          {ex.exclusions.map((r) => (
            <li key={r.id} data-exclusion-id={r.id} className={ROW}>
              <span className="break-words text-sm font-medium text-slate-900">
                {byUid.get(r.sourceUid) ?? r.sourceUid} {r.direction === 'BIDIRECTIONAL' ? BI : ONE}{' '}
                {byUid.get(r.targetUid) ?? r.targetUid}
              </span>
              <button
                type="button"
                disabled={formDisabled || ex.isBusy}
                onClick={() => void ex.removeExclusion(r.id)}
                className={RM}
              >
                {t('exclusions.removeButton')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <AddExclusionForm {...formP} />
    </section>
  );
}
