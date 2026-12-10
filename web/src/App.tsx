import { resolveSupportedLocale, type I18nMessageKey, type Locale } from '@ssanta/shared';
import type { ReactElement } from 'react';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useHealthCheck, type HealthFetcher } from './state/use-health-check';
import { BootstrapShellPage } from './ui/BootstrapShellPage';

export interface AppProps {
  readonly healthFetcher?: HealthFetcher;
}

export function App({ healthFetcher }: AppProps): ReactElement {
  const { t, i18n } = useTranslation();
  const { state, retry } = useHealthCheck(healthFetcher);
  const currentLocale = resolveSupportedLocale(i18n.resolvedLanguage ?? i18n.language);

  const translate = useCallback((key: I18nMessageKey): string => t(key), [t]);
  const handleSelectLocale = useCallback(
    (locale: Locale): void => {
      void i18n.changeLanguage(locale);
    },
    [i18n],
  );

  return (
    <BootstrapShellPage
      currentLocale={currentLocale}
      healthState={state}
      onSelectLocale={handleSelectLocale}
      onRetryHealth={retry}
      translate={translate}
    />
  );
}
