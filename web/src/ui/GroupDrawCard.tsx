import {
  formatMemberDisplayName,
  MIN_PARTICIPANTS_FOR_DRAW,
  type DiscloseMatchGraphResponse,
  type FeasibilitySummary,
  type GroupDetail,
  type Locale,
} from '@ssanta/shared';
import type { ReactElement } from 'react';
import { formatIsoTimestamp } from '../state/formatters';
import type { GroupDrawState } from '../state/use-group-draw';
import { isGroupEffectivelyDrawn } from '../state/use-my-assignment';
import type { TranslateFn } from './types';

const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const WARN = 'ui-msg border-amber-200 bg-amber-50 text-amber-950';
const PANEL = 'space-y-3 rounded-xl border border-amber-300/80 bg-amber-50/50 p-4';
const P_HDR = 'flex flex-col gap-2 medium:flex-row medium:items-center medium:justify-between';
const TH = 'px-3 py-2.5';
const TD1 = 'break-words px-3 py-2.5 font-medium text-slate-900';
const TD2 = 'break-words px-3 py-2.5 text-slate-800';

export interface GroupDrawCardProps {
  readonly group: GroupDetail;
  readonly locale: Locale;
  readonly feasibility: FeasibilitySummary | null;
  readonly drawState: GroupDrawState;
  readonly isGroupBusy: boolean;
  readonly onRequestRunDraw: () => void;
  readonly onRequestRunRedraw: () => void;
  readonly onRequestDiscloseMatchGraph: () => void;
  readonly t: TranslateFn;
}

function MatchGraphPanel(p: {
  readonly graph: DiscloseMatchGraphResponse;
  readonly onHide: () => void;
  readonly t: TranslateFn;
}): ReactElement {
  const { graph, onHide, t } = p;
  return (
    <div data-testid="disclosed-match-graph" className={PANEL}>
      <div className={P_HDR}>
        <div className="space-y-0.5">
          <h4 className="text-base font-semibold text-slate-900">
            {t('draw.matchGraphHeading', { round: graph.roundNumber })}
          </h4>
          <p className="text-xs text-slate-600">{t('draw.matchGraphEphemeralNotice')}</p>
        </div>
        <button type="button" onClick={onHide} className="ui-b2 shrink-0">
          {t('draw.hideAssignmentsButton')}
        </button>
      </div>
      <div className="overflow-x-auto rounded-lg border border-amber-200 bg-white">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
              <th scope="col" className={TH}>
                {t('draw.matchGraphGiverColumn')}
              </th>
              <th scope="col" className={TH}>
                {t('draw.matchGraphReceiverColumn')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {graph.pairs.map((pair) => (
              <tr key={`${pair.giver.uid}->${pair.receiver.uid}`}>
                <td className={TD1}>
                  {formatMemberDisplayName(pair.giver.displayName, pair.giver.adminLabel)}
                </td>
                <td className={TD2}>
                  {formatMemberDisplayName(pair.receiver.displayName, pair.receiver.adminLabel)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function GroupDrawCard(p: GroupDrawCardProps): ReactElement {
  const { group: g, locale, feasibility, drawState: dr, isGroupBusy, t } = p;
  const drawn = isGroupEffectivelyDrawn(g.status, g.preArchiveStatus);
  const feasible = feasibility
    ? feasibility.feasible
    : g.participatingCount >= MIN_PARTICIPANTS_FOR_DRAW;
  const busy = isGroupBusy || dr.isDrawing || dr.isDisclosing;
  const canRun = g.status !== 'ARCHIVED' && !busy && feasible;
  const rnd = g.activeDrawRound;
  const date = rnd ? formatIsoTimestamp(rnd.drawnAt, locale) : '';
  const redrawCls = g.status === 'REDRAW_REQUIRED' ? 'ui-b1' : 'ui-b2';
  const showRunDraw = g.status === 'OPEN';
  const showRunRedraw = g.status === 'DRAWN' || g.status === 'REDRAW_REQUIRED';
  const showDisclose = drawn && Boolean(rnd) && dr.disclosedGraph === null;
  const hasActions = showRunDraw || showRunRedraw || showDisclose;
  return (
    <section data-testid="group-draw-card" className="ui-card flex h-full min-w-0 flex-col gap-4">
      <h3 className="text-lg font-semibold text-slate-900">{t('draw.sectionTitle')}</h3>
      {dr.drawErrorKey && (
        <p role="alert" className={ERR}>
          {t(dr.drawErrorKey)}
        </p>
      )}
      {g.status === 'OPEN' && (
        <p className="text-sm text-slate-700">
          {t('draw.openSummary', { count: g.participatingCount })}
        </p>
      )}
      {drawn && rnd && (
        <p className="text-sm text-slate-700">
          {t('draw.drawnSummary', { round: rnd.roundNumber, date })}
        </p>
      )}
      {g.status === 'REDRAW_REQUIRED' && (
        <p role="status" className={WARN}>
          {t('draw.redrawRequiredSummary')}
        </p>
      )}
      {g.status === 'ARCHIVED' && !drawn && (
        <p className="text-sm text-slate-600">{t('groups.archivedReadOnlyNotice')}</p>
      )}
      {hasActions && (
        <div className="flex flex-wrap gap-3">
          {showRunDraw && (
            <button type="button" disabled={!canRun} onClick={p.onRequestRunDraw} className="ui-b1">
              {t(dr.isDrawing ? 'draw.runningDrawButton' : 'draw.runDrawButton')}
            </button>
          )}
          {showRunRedraw && (
            <button
              type="button"
              disabled={!canRun}
              onClick={p.onRequestRunRedraw}
              className={redrawCls}
            >
              {t(dr.isDrawing ? 'draw.runningRedrawButton' : 'draw.runRedrawButton')}
            </button>
          )}
          {showDisclose && (
            <button
              type="button"
              disabled={busy}
              onClick={p.onRequestDiscloseMatchGraph}
              className="ui-b2"
            >
              {t(
                dr.isDisclosing ? 'draw.loadingAssignmentsButton' : 'draw.viewAllAssignmentsButton',
              )}
            </button>
          )}
        </div>
      )}
      {dr.disclosedGraph && (
        <MatchGraphPanel graph={dr.disclosedGraph} onHide={dr.hideMatchGraph} t={t} />
      )}
    </section>
  );
}
