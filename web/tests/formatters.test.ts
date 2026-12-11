import { describe, expect, it } from 'vitest';
import { formatBudget, formatExchangeDate, formatIsoTimestamp } from '../src/state/formatters';

const TS = '2026-12-10T18:00:00.000Z';

describe('formatters locale currency, UTC exchange date, and ISO timestamps', () => {
  it('formats budgets for en/ru, handles nulls, and falls back safely on invalid currency', () => {
    expect(formatBudget(null, 'USD', 'en')).toBeNull();
    expect(formatBudget(50, null, 'en')).toBeNull();
    expect(formatBudget(Number.NaN, 'USD', 'en')).toBeNull();
    expect(formatBudget(50, '   ', 'en')).toBeNull();
    expect(formatBudget(50, 'USD', 'en')).toBe(
      new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' }).format(50),
    );
    expect(formatBudget(1500.5, 'RUB', 'ru')).toBe(
      new Intl.NumberFormat('ru', { style: 'currency', currency: 'RUB' }).format(1500.5),
    );
    expect(formatBudget(50, 'INVALID', 'en')).toBe('50 INVALID');
  });

  it('formats YYYY-MM-DD strictly in UTC without timezone shift and formats ISO timestamps', () => {
    expect(formatExchangeDate(null, 'en')).toBeNull();
    expect(formatExchangeDate('2026-02-30', 'en')).toBeNull();
    const enFmt = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });
    const ruFmt = new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeZone: 'UTC' });
    expect(formatExchangeDate('2026-12-25', 'en')).toBe(
      enFmt.format(new Date('2026-12-25T00:00:00.000Z')),
    );
    expect(formatExchangeDate('2026-12-25', 'en')).toContain('25');
    expect(formatExchangeDate('2026-12-25', 'en')).not.toContain('24');
    expect(formatExchangeDate('2026-12-25', 'ru')).toBe(
      ruFmt.format(new Date('2026-12-25T00:00:00.000Z')),
    );
    expect(formatExchangeDate('2026-12-25', 'ru')).toContain('25');
    const tsFmt = new Intl.DateTimeFormat('en', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    });
    expect(formatIsoTimestamp(TS, 'en', 'UTC')).toBe(tsFmt.format(new Date(TS)));
    expect(formatIsoTimestamp('not-a-timestamp', 'en')).toBe('not-a-timestamp');
  });
});
