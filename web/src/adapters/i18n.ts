import {
  DEFAULT_LOCALE,
  I18N_RESOURCES,
  SUPPORTED_LOCALES,
  resolveSupportedLocale,
  type Locale,
} from '@ssanta/shared';
import i18next, { type i18n as I18nInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';

function syncDocumentLocale(instance: I18nInstance, locale: Locale): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
    document.title = instance.t('app.title');
  }
}

export function createWebI18n(initialLocale?: string): I18nInstance {
  const browserLocale = typeof navigator !== 'undefined' ? navigator.language : undefined;
  const resolvedLocale = resolveSupportedLocale(initialLocale ?? browserLocale);
  const instance = i18next.createInstance();

  void instance.use(initReactI18next).init({
    lng: resolvedLocale,
    fallbackLng: DEFAULT_LOCALE,
    supportedLngs: [...SUPPORTED_LOCALES],
    resources: {
      en: { translation: I18N_RESOURCES.en.translation },
      ru: { translation: I18N_RESOURCES.ru.translation },
    },
    interpolation: { escapeValue: false },
    initImmediate: false,
  });

  syncDocumentLocale(instance, resolvedLocale);
  instance.on('languageChanged', (nextLanguage) => {
    syncDocumentLocale(instance, resolveSupportedLocale(nextLanguage));
  });

  return instance;
}

export const webI18n: I18nInstance = createWebI18n();
