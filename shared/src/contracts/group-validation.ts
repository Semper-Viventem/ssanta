import { z } from 'zod';
import * as C from '../domain/constants.js';

const MIN_MONTH = 1;
const MAX_MONTH = 12;
const MIN_BUDGET = 0;
const VALIDATION_KEY = 'errors.validationFailed';

export const NonEmptyId = z.string().min(1);
export const IsoTimestamp = z.string().datetime();
export const NonNegativeInt = z.number().int().min(0);
export const PositiveInt = z.number().int().min(1);

export function isValidIsoCalendarDate(value: string): boolean {
  const m = C.ISO_DATE_PATTERN.exec(value);
  if (!m) return false;
  const [, yearText, monthText, dayText] = m;
  const [y, mo, day] = [Number(yearText), Number(monthText), Number(dayText)];
  if (mo < MIN_MONTH || mo > MAX_MONTH) return false;
  const d = new Date(0);
  d.setUTCFullYear(y, mo - 1, day);
  return d.getUTCFullYear() === y && d.getUTCMonth() === mo - 1 && d.getUTCDate() === day;
}

export function isValidBudgetAmount(v: number): boolean {
  const scaled = Math.round(v * C.BUDGET_DECIMAL_FACTOR) / C.BUDGET_DECIMAL_FACTOR;
  return Number.isFinite(v) && v > MIN_BUDGET && v <= C.MAX_BUDGET_AMOUNT && scaled === v;
}

export function validateBudgetPair(amount: number | null, currency: string | null): boolean {
  return (amount === null) === (currency === null);
}

export function normalizeOptionalDescription(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? null : value;
}

export function isValidFirestoreDocId(v: string): boolean {
  const bad =
    v.includes('/') ||
    v === '.' ||
    v === '..' ||
    C.FIRESTORE_RESERVED_DOC_ID_PATTERN.test(v) ||
    C.ASCII_CONTROL_CHAR_PATTERN.test(v);
  return v.length > 0 && v.length <= C.MAX_FIRESTORE_DOC_ID_LENGTH && !bad;
}

export const GroupNameSchema = z
  .string()
  .trim()
  .min(1, 'errors.groupNameInvalid')
  .max(C.MAX_GROUP_NAME_LENGTH, 'errors.groupNameInvalid');
const RawDesc = z
  .string()
  .trim()
  .min(1, 'errors.groupDescriptionInvalid')
  .max(C.MAX_GROUP_DESCRIPTION_LENGTH, 'errors.groupDescriptionInvalid')
  .nullable();
export const NullableGroupDescriptionSchema = z.preprocess(normalizeOptionalDescription, RawDesc);
export const BudgetAmountSchema = z
  .number({ invalid_type_error: 'errors.budgetAmountInvalid' })
  .refine(isValidBudgetAmount, 'errors.budgetAmountInvalid');
export const BudgetCurrencySchema = z
  .string({ invalid_type_error: 'errors.budgetCurrencyInvalid' })
  .trim()
  .length(C.ISO_CURRENCY_CODE_LENGTH, 'errors.budgetCurrencyInvalid')
  .regex(C.ISO_CURRENCY_CODE_PATTERN, 'errors.budgetCurrencyInvalid');
export const IsoCalendarDateSchema = z
  .string({ invalid_type_error: 'errors.exchangeDateInvalid' })
  .refine(isValidIsoCalendarDate, 'errors.exchangeDateInvalid');
const TrimmedDocId = z
  .string()
  .trim()
  .min(1, VALIDATION_KEY)
  .max(C.MAX_FIRESTORE_DOC_ID_LENGTH, VALIDATION_KEY)
  .refine(isValidFirestoreDocId, VALIDATION_KEY);
export const FirestoreDocIdSchema = z
  .string()
  .refine((v) => !C.ASCII_CONTROL_CHAR_PATTERN.test(v), VALIDATION_KEY)
  .pipe(TrimmedDocId);
export const GROUP_NULLABLE_SCHEDULE_FIELDS = {
  budgetAmount: BudgetAmountSchema.nullable(),
  budgetCurrency: BudgetCurrencySchema.nullable(),
  exchangeDate: IsoCalendarDateSchema.nullable(),
} as const;
