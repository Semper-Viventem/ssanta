import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  I18N_MESSAGE_KEYS,
  I18N_RESOURCES,
  I18nMessageKeySchema,
  SUPPORTED_LOCALES,
  flattenTranslationKeys,
  resolveSupportedLocale,
  type TranslationTree,
} from '../src/index.js';

function collectTranslationValues(bundle: TranslationTree): readonly string[] {
  const values: string[] = [];

  for (const value of Object.values(bundle)) {
    if (typeof value === 'string') {
      values.push(value);
    } else {
      values.push(...collectTranslationValues(value));
    }
  }

  return values;
}

describe('i18n locale bundles and key parity', () => {
  it('maintains 1:1 key parity between en and ru bundles', () => {
    const englishKeys = flattenTranslationKeys(I18N_RESOURCES.en.translation);
    const russianKeys = flattenTranslationKeys(I18N_RESOURCES.ru.translation);

    expect(russianKeys).toEqual(englishKeys);
    expect(I18N_MESSAGE_KEYS).toEqual(englishKeys);
    expect(I18N_MESSAGE_KEYS).toContain('errors.validationFailed');
    expect(I18N_MESSAGE_KEYS).toContain('errors.notFound');
    expect(I18N_MESSAGE_KEYS).toContain('errors.internalError');
  });

  it('contains only non-empty trimmed translations across all supported locales', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const values = collectTranslationValues(I18N_RESOURCES[locale].translation);
      expect(values.length).toBeGreaterThan(0);
      for (const text of values) {
        expect(text.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('validates known keys and rejects unknown keys via I18nMessageKeySchema', () => {
    expect(I18nMessageKeySchema.safeParse('app.title').success).toBe(true);
    expect(I18nMessageKeySchema.safeParse('health.healthy').success).toBe(true);
    expect(I18nMessageKeySchema.safeParse('app.unknownKey').success).toBe(false);
  });
});

describe('resolveSupportedLocale', () => {
  it('resolves supported language tags case-insensitively and falls back to en', () => {
    expect(resolveSupportedLocale('en')).toBe('en');
    expect(resolveSupportedLocale('en-US')).toBe('en');
    expect(resolveSupportedLocale('ru')).toBe('ru');
    expect(resolveSupportedLocale('ru-RU')).toBe('ru');
    expect(resolveSupportedLocale('ru_RU')).toBe('ru');
    expect(resolveSupportedLocale('RU')).toBe('ru');
    expect(resolveSupportedLocale('fr')).toBe(DEFAULT_LOCALE);
    expect(resolveSupportedLocale('fr-FR')).toBe(DEFAULT_LOCALE);
    expect(resolveSupportedLocale('')).toBe(DEFAULT_LOCALE);
    expect(resolveSupportedLocale('   ')).toBe(DEFAULT_LOCALE);
    expect(resolveSupportedLocale(null)).toBe(DEFAULT_LOCALE);
    expect(resolveSupportedLocale(undefined)).toBe(DEFAULT_LOCALE);
  });
});
