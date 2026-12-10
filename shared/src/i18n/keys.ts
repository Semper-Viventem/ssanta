import { z } from 'zod';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from '../domain/enums.js';
import enMessages from './locales/en.json' with { type: 'json' };
import ruMessages from './locales/ru.json' with { type: 'json' };

type TranslationNode = string | { readonly [key: string]: TranslationNode };
export type TranslationTree = { readonly [key: string]: TranslationNode };

type DotNestedKeys<Tree, Prefix extends string = ''> = {
  [Key in keyof Tree & string]: Tree[Key] extends string
    ? `${Prefix}${Key}`
    : DotNestedKeys<Tree[Key], `${Prefix}${Key}.`>;
}[keyof Tree & string];

export type TranslationBundle = typeof enMessages;
export type I18nMessageKey = DotNestedKeys<TranslationBundle>;
type LocaleResourceMap = Readonly<Record<Locale, { readonly translation: TranslationBundle }>>;

export const I18N_RESOURCES: LocaleResourceMap = {
  en: { translation: enMessages },
  ru: { translation: ruMessages },
};

export function flattenTranslationKeys(bundle: TranslationTree, prefix = ''): readonly string[] {
  const keys: string[] = [];
  for (const [segment, value] of Object.entries(bundle)) {
    const fullKey = prefix === '' ? segment : `${prefix}.${segment}`;
    if (typeof value === 'string') {
      keys.push(fullKey);
    } else {
      keys.push(...flattenTranslationKeys(value, fullKey));
    }
  }
  return keys.sort();
}

export const I18N_MESSAGE_KEYS: readonly I18nMessageKey[] = flattenTranslationKeys(
  enMessages,
) as readonly I18nMessageKey[];

const KNOWN_I18N_KEY_SET: ReadonlySet<string> = new Set(I18N_MESSAGE_KEYS);

export function isI18nMessageKey(value: string): value is I18nMessageKey {
  return KNOWN_I18N_KEY_SET.has(value);
}

export const I18nMessageKeySchema: z.ZodType<I18nMessageKey, z.ZodTypeDef, string> = z
  .string()
  .refine(isI18nMessageKey, { message: 'Unknown i18n message key' });

export function resolveSupportedLocale(input?: string | null): Locale {
  if (!input) {
    return DEFAULT_LOCALE;
  }
  const normalized = input.trim().toLowerCase();
  if (normalized === '') {
    return DEFAULT_LOCALE;
  }
  const [primaryTag] = normalized.split(/[-_]/);
  return SUPPORTED_LOCALES.find((locale) => locale === primaryTag) ?? DEFAULT_LOCALE;
}
