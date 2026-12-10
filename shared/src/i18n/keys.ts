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

const DEFAULT_QUALITY = 1;
const MIN_QUALITY = 0;
const MAX_QUALITY = 1;
const QUALITY_PARAM_PATTERN = /^q\s*=\s*(\d+(?:\.\d+)?)$/i;

interface WeightedLocaleCandidate {
  readonly locale: Locale;
  readonly quality: number;
  readonly index: number;
}

function parseAcceptLanguageQuality(params: readonly string[]): number | null {
  for (const rawParam of params) {
    const trimmed = rawParam.trim();
    if (!trimmed.toLowerCase().startsWith('q')) {
      continue;
    }
    const match = QUALITY_PARAM_PATTERN.exec(trimmed);
    if (!match?.[1]) {
      return null;
    }
    const parsed = Number(match[1]);
    if (!Number.isFinite(parsed) || parsed < MIN_QUALITY || parsed > MAX_QUALITY) {
      return null;
    }
    return parsed;
  }
  return DEFAULT_QUALITY;
}

function parseAcceptLanguageEntry(entry: string, index: number): WeightedLocaleCandidate | null {
  const parts = entry.split(';');
  const rawTag = parts[0]?.trim().toLowerCase() ?? '';
  if (rawTag === '' || rawTag === '*') {
    return null;
  }
  const quality = parseAcceptLanguageQuality(parts.slice(1));
  if (quality === null || quality <= MIN_QUALITY) {
    return null;
  }
  const [primaryTag] = rawTag.split(/[-_]/);
  const locale = SUPPORTED_LOCALES.find((supported) => supported === primaryTag);
  if (!locale) {
    return null;
  }
  return { locale, quality, index };
}

export function resolveAcceptLanguageLocale(header?: string | null): Locale {
  if (!header || header.trim() === '') {
    return DEFAULT_LOCALE;
  }

  let bestCandidate: WeightedLocaleCandidate | null = null;
  const entries = header.split(',');

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry) {
      continue;
    }
    const candidate = parseAcceptLanguageEntry(entry, index);
    if (!candidate) {
      continue;
    }
    if (
      bestCandidate === null ||
      candidate.quality > bestCandidate.quality ||
      (candidate.quality === bestCandidate.quality && candidate.index < bestCandidate.index)
    ) {
      bestCandidate = candidate;
    }
  }

  return bestCandidate?.locale ?? DEFAULT_LOCALE;
}
