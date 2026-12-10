import type { I18nMessageKey, Locale } from '@ssanta/shared';
import type { ReactElement } from 'react';
import type { HealthCheckState } from '../state/use-health-check';

export interface HealthStatusBadgeProps {
  readonly state: HealthCheckState;
  readonly locale: Locale;
  readonly onRetry: () => void;
  readonly translate: (key: I18nMessageKey) => string;
}

const BADGE_STYLES: Readonly<Record<HealthCheckState['status'], string>> = {
  loading: 'border-slate-200 bg-slate-100 text-slate-800',
  healthy: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  error: 'border-rose-200 bg-rose-50 text-rose-900',
};

const MESSAGE_KEYS: Readonly<Record<HealthCheckState['status'], I18nMessageKey>> = {
  loading: 'health.loading',
  healthy: 'health.healthy',
  error: 'health.unreachable',
};

function formatCheckedAt(isoTimestamp: string, locale: Locale): string {
  const parsed = new Date(isoTimestamp);
  return Number.isNaN(parsed.getTime())
    ? isoTimestamp
    : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(parsed);
}

export function HealthStatusBadge({
  state,
  locale,
  onRetry,
  translate,
}: HealthStatusBadgeProps): ReactElement {
  return (
    <section
      aria-labelledby="health-status-heading"
      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs medium:p-6"
    >
      <div className="flex flex-col gap-4 medium:flex-row medium:items-center medium:justify-between">
        <h2 id="health-status-heading" className="text-lg font-semibold text-slate-900">
          {translate('health.sectionTitle')}
        </h2>
        {state.status !== 'loading' ? (
          <button
            type="button"
            onClick={onRetry}
            className="min-h-12 min-w-12 cursor-pointer self-start rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 medium:self-auto"
          >
            {translate(state.status === 'error' ? 'health.retryAction' : 'health.refreshAction')}
          </button>
        ) : null}
      </div>
      <div
        role="status"
        aria-live="polite"
        className={`mt-4 rounded-xl border px-4 py-3 text-sm font-medium ${BADGE_STYLES[state.status]}`}
      >
        <p>{translate(MESSAGE_KEYS[state.status])}</p>
        {state.status === 'healthy' ? (
          <dl className="mt-3 grid grid-cols-1 gap-2 border-t border-emerald-200/80 pt-3 text-xs medium:grid-cols-2">
            <div>
              <dt className="font-semibold uppercase tracking-wide text-emerald-800/80">
                {translate('health.serviceLabel')}
              </dt>
              <dd className="mt-0.5 font-mono text-emerald-950">{state.data.service}</dd>
            </div>
            <div>
              <dt className="font-semibold uppercase tracking-wide text-emerald-800/80">
                {translate('health.checkedAtLabel')}
              </dt>
              <dd className="mt-0.5 text-emerald-950">
                {formatCheckedAt(state.data.timestamp, locale)}
              </dd>
            </div>
          </dl>
        ) : null}
      </div>
    </section>
  );
}
