import type { ReactElement } from 'react';
import { Link } from 'react-router';
import type { TranslateFn } from './types';

const CLS =
  'ui-msg flex flex-col gap-3 border-amber-300 bg-amber-50 text-amber-950 medium:flex-row medium:items-center medium:justify-between';

export function EmailVerificationBanner({ t }: { readonly t: TranslateFn }): ReactElement {
  return (
    <div role="status" aria-live="polite" className={CLS}>
      <p>{t('verification.bannerTitle')}</p>
      <Link to="/verify-email" className="ui-b1 inline-flex items-center bg-amber-900">
        {t('verification.bannerAction')}
      </Link>
    </div>
  );
}
