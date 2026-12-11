import { SUPPORTED_LOCALES, type I18nMessageKey, type Locale } from '@ssanta/shared';
import { useEffect, useRef, useState, type ReactElement } from 'react';

const LOCALE_LABEL_KEYS: Readonly<Record<Locale, I18nMessageKey>> = {
  en: 'language.en',
  ru: 'language.ru',
};

export interface LanguageSwitcherProps {
  readonly currentLocale: Locale;
  readonly onSelectLocale: (locale: Locale) => void;
  readonly translate: (key: I18nMessageKey) => string;
}

function GlobeIcon(): ReactElement {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
      className="h-4 w-4 shrink-0 text-emerald-800"
    >
      <circle cx="10" cy="10" r="7.5" />
      <path d="M2.8 10h14.4M10 2.5c2.2 2.1 3.3 4.6 3.3 7.5S12.2 15.4 10 17.5C7.8 15.4 6.7 12.9 6.7 10S7.8 4.6 10 2.5Z" />
    </svg>
  );
}

function ChevronIcon({ open }: { readonly open: boolean }): ReactElement {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
      className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`}
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="m5.5 7.75 4.5 4.5 4.5-4.5" />
    </svg>
  );
}

function CheckIcon(): ReactElement {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      aria-hidden="true"
      className="h-4 w-4 shrink-0 text-emerald-700"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 10.5 3.5 3.5 7.5-8" />
    </svg>
  );
}

export function LanguageSwitcher({
  currentLocale,
  onSelectLocale,
  translate,
}: LanguageSwitcherProps): ReactElement {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const label = translate('language.label');
  const handleSelect = (locale: Locale): void => {
    setOpen(false);
    onSelectLocale(locale);
  };

  return (
    <div ref={rootRef} className="relative inline-block text-left">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex min-h-12 min-w-12 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white/95 px-3.5 py-2 text-sm font-semibold text-slate-800 shadow-xs transition hover:border-emerald-300 hover:bg-emerald-50/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
      >
        <GlobeIcon />
        <span>{translate(LOCALE_LABEL_KEYS[currentLocale])}</span>
        <ChevronIcon open={open} />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-label={label}
          className="absolute right-0 z-30 mt-2 max-h-64 min-w-44 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg"
        >
          {SUPPORTED_LOCALES.map((locale) => {
            const isActive = locale === currentLocale;
            const tone = isActive
              ? 'bg-emerald-50 font-semibold text-emerald-900'
              : 'font-medium text-slate-700 hover:bg-slate-100';
            return (
              <li key={locale} role="presentation">
                <button
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  onClick={() => handleSelect(locale)}
                  className={`flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 ${tone}`}
                >
                  <span>{translate(LOCALE_LABEL_KEYS[locale])}</span>
                  {isActive && <CheckIcon />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
