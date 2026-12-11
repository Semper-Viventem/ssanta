import { isValidIsoCalendarDate, type Locale } from '@ssanta/shared';

const UTC_TIME_ZONE = 'UTC';
const UTC_MIDNIGHT_SUFFIX = 'T00:00:00.000Z';
const SAMPLE_CURRENCY_AMOUNT = 0;
const CURRENCY_PART_TYPE = 'currency';
const CURRENCY_LABEL_SEPARATOR = ' — ';
const MAX_PRICE_FRACTION_DIGITS = 2;

export function formatCurrencyOptionLabel(code: string, locale: Locale): string {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return code;
  try {
    const displayNames = new Intl.DisplayNames([locale], { type: 'currency' });
    const name = displayNames.of(normalized);
    const parts = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: normalized,
      currencyDisplay: 'narrowSymbol',
    }).formatToParts(SAMPLE_CURRENCY_AMOUNT);
    const symbol = parts.find((part) => part.type === CURRENCY_PART_TYPE)?.value;
    if (name && name !== normalized) {
      return symbol && symbol !== normalized
        ? `${symbol}${CURRENCY_LABEL_SEPARATOR}${name} (${normalized})`
        : `${name} (${normalized})`;
    }
    return normalized;
  } catch {
    return normalized;
  }
}

export function formatBudget(
  amount: number | null,
  currency: string | null,
  locale: Locale,
): string | null {
  if (amount === null || currency === null || !Number.isFinite(amount)) return null;
  const normalizedCurrency = currency.trim().toUpperCase();
  if (!normalizedCurrency) return null;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: normalizedCurrency,
    }).format(amount);
  } catch {
    return `${new Intl.NumberFormat(locale).format(amount)} ${normalizedCurrency}`;
  }
}

export function formatWishlistPrice(
  approxPrice: number | null,
  itemCurrency: string | null,
  groupBudgetCurrency: string | null,
  locale: Locale,
): string | null {
  if (approxPrice === null || !Number.isFinite(approxPrice)) return null;
  const rawCurrency = itemCurrency?.trim() || groupBudgetCurrency?.trim() || null;
  if (!rawCurrency) {
    return new Intl.NumberFormat(locale, {
      style: 'decimal',
      maximumFractionDigits: MAX_PRICE_FRACTION_DIGITS,
    }).format(approxPrice);
  }
  const normalizedCurrency = rawCurrency.toUpperCase();
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: normalizedCurrency,
    }).format(approxPrice);
  } catch {
    const formatted = new Intl.NumberFormat(locale, {
      style: 'decimal',
      maximumFractionDigits: MAX_PRICE_FRACTION_DIGITS,
    }).format(approxPrice);
    return `${formatted} ${normalizedCurrency}`;
  }
}

export function formatExchangeDate(isoDate: string | null, locale: Locale): string | null {
  if (isoDate === null || !isValidIsoCalendarDate(isoDate)) return null;
  const utcDate = new Date(`${isoDate}${UTC_MIDNIGHT_SUFFIX}`);
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeZone: UTC_TIME_ZONE,
  }).format(utcDate);
}

export function formatIsoTimestamp(
  isoTimestamp: string,
  locale: Locale,
  timeZone?: string,
): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return isoTimestamp;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...(timeZone ? { timeZone } : {}),
  }).format(parsed);
}
