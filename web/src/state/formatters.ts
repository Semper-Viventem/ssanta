import { isValidIsoCalendarDate, type Locale } from '@ssanta/shared';

const UTC_TIME_ZONE = 'UTC';
const UTC_MIDNIGHT_SUFFIX = 'T00:00:00.000Z';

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
