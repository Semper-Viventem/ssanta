import { SUPPORTED_LOCALES, type I18nMessageKey, type Locale } from '@ssanta/shared';
import type { ReactElement } from 'react';

const LOCALE_LABEL_KEYS: Readonly<Record<Locale, I18nMessageKey>> = {
  en: 'language.en',
  ru: 'language.ru',
};

export interface LanguageSwitcherProps {
  readonly currentLocale: Locale;
  readonly onSelectLocale: (locale: Locale) => void;
  readonly translate: (key: I18nMessageKey) => string;
}

export function LanguageSwitcher({
  currentLocale,
  onSelectLocale,
  translate,
}: LanguageSwitcherProps): ReactElement {
  return (
    <div
      role="group"
      aria-label={translate('language.label')}
      className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-1 shadow-xs"
    >
      {SUPPORTED_LOCALES.map((locale) => {
        const isActive = locale === currentLocale;
        const tone = isActive
          ? 'bg-emerald-700 text-white shadow-xs'
          : 'bg-transparent text-slate-700 hover:bg-slate-100';
        return (
          <button
            key={locale}
            type="button"
            aria-pressed={isActive}
            onClick={() => onSelectLocale(locale)}
            className={`min-h-12 min-w-12 cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 ${tone}`}
          >
            {translate(LOCALE_LABEL_KEYS[locale])}
          </button>
        );
      })}
    </div>
  );
}
