import type { I18nMessageKey } from '@ssanta/shared';
import type { ReactElement } from 'react';
import type { TranslateFn } from './types';

export interface AuthStatusFeedbackProps {
  readonly kind: 'loading' | 'error';
  readonly errorKey?: I18nMessageKey | null;
  readonly onRetry?: () => void;
  readonly onSignOut?: () => void;
  readonly t: TranslateFn;
}

export function AuthStatusFeedback(p: AuthStatusFeedbackProps): ReactElement {
  const t = p.t;
  if (p.kind === 'loading') {
    return (
      <section
        role="status"
        aria-live="polite"
        className="ui-card mx-auto w-full max-w-2xl text-center text-sm"
      >
        {t('common.loading')}
      </section>
    );
  }
  const r = p.onRetry && (
    <button type="button" onClick={p.onRetry} className="ui-b1">
      {t('common.retry')}
    </button>
  );
  const o = p.onSignOut && (
    <button type="button" onClick={p.onSignOut} className="ui-b2">
      {t('nav.signOut')}
    </button>
  );
  return (
    <section role="alert" className="ui-card mx-auto w-full max-w-2xl space-y-4 border-rose-200">
      <p className="text-sm font-medium text-rose-900">
        {t(p.errorKey ?? 'common.profileLoadError')}
      </p>
      <div className="flex flex-wrap gap-3">
        {r}
        {o}
      </div>
    </section>
  );
}
