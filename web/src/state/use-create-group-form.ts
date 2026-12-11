import * as S from '@ssanta/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GroupsApiClient } from '../adapters/groups-client';
import { resolveAuthErrorMessageKey } from './auth-error-keys';

export type CreateGroupTextField =
  'name' | 'description' | 'budgetAmount' | 'budgetCurrency' | 'exchangeDate';
export type CreateGroupDraft = Readonly<Record<CreateGroupTextField, string>> & {
  readonly adminParticipates: boolean;
};
export type CreateGroupFieldErrors = Readonly<
  Record<CreateGroupTextField, S.I18nMessageKey | null>
>;
export interface CreateGroupFormState {
  readonly draft: CreateGroupDraft;
  readonly fieldErrors: CreateGroupFieldErrors;
  readonly submitting: boolean;
  readonly errorKey: S.I18nMessageKey | null;
  readonly setField: <K extends keyof CreateGroupDraft>(k: K, v: CreateGroupDraft[K]) => void;
  readonly submit: () => Promise<boolean>;
}

const TEXT_KEYS: readonly CreateGroupTextField[] = [
  'name',
  'description',
  'budgetAmount',
  'budgetCurrency',
  'exchangeDate',
];
const EMPTY_TEXT = Object.fromEntries(TEXT_KEYS.map((k) => [k, ''])) as Record<
  CreateGroupTextField,
  string
>;
const INITIAL: CreateGroupDraft = {
  ...EMPTY_TEXT,
  budgetCurrency: S.DEFAULT_BUDGET_CURRENCY,
  adminParticipates: true,
};
const NO_ERR = Object.fromEntries(TEXT_KEYS.map((k) => [k, null])) as CreateGroupFieldErrors;

export function buildBudgetPatch(
  budgetAmount: string,
  budgetCurrency: string,
): { readonly budgetAmount: number | null; readonly budgetCurrency: string | null } {
  const amt = budgetAmount.trim();
  if (!amt) return { budgetAmount: null, budgetCurrency: null };
  return {
    budgetAmount: Number(amt),
    budgetCurrency: budgetCurrency.trim().toUpperCase() || S.DEFAULT_BUDGET_CURRENCY,
  };
}

export function validateGroupFields(
  d: Readonly<Record<CreateGroupTextField, string>>,
): CreateGroupFieldErrors {
  const [name, desc, dt, rawAmt] = [
    d.name.trim(),
    d.description.trim(),
    d.exchangeDate.trim(),
    d.budgetAmount.trim(),
  ];
  let budgetAmount: S.I18nMessageKey | null = null;
  let budgetCurrency: S.I18nMessageKey | null = null;
  if (rawAmt !== '') {
    const amt = Number(rawAmt);
    const cur = d.budgetCurrency.trim().toUpperCase() || S.DEFAULT_BUDGET_CURRENCY;
    budgetAmount = !S.isValidBudgetAmount(amt) ? 'errors.budgetAmountInvalid' : null;
    budgetCurrency = !S.ISO_CURRENCY_CODE_PATTERN.test(cur) ? 'errors.budgetCurrencyInvalid' : null;
  }
  return {
    name: !name || name.length > S.MAX_GROUP_NAME_LENGTH ? 'errors.groupNameInvalid' : null,
    description:
      desc.length > S.MAX_GROUP_DESCRIPTION_LENGTH ? 'errors.groupDescriptionInvalid' : null,
    budgetAmount,
    budgetCurrency,
    exchangeDate: dt && !S.isValidIsoCalendarDate(dt) ? 'errors.exchangeDateInvalid' : null,
  };
}

export function useCreateGroupForm(
  groupsApiClient: GroupsApiClient,
  onCreated: (result: S.CreateGroupResponse) => void,
): CreateGroupFormState {
  const [draft, setDraft] = useState(INITIAL);
  const [fieldErrors, setFieldErrors] = useState(NO_ERR);
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<S.I18nMessageKey | null>(null);
  const busyRef = useRef(false);
  const aliveRef = useRef(true);
  useEffect(() => ((aliveRef.current = true), () => void (aliveRef.current = false)), []);

  const setField = useCallback(<K extends keyof CreateGroupDraft>(k: K, v: CreateGroupDraft[K]) => {
    const next = k === 'budgetCurrency' ? (String(v).toUpperCase() as CreateGroupDraft[K]) : v;
    setDraft((c) => ({ ...c, [k]: next }));
    setErrorKey(null);
    if (k === 'adminParticipates') return;
    setFieldErrors((c) => ({
      ...c,
      [k]: null,
      ...(k === 'budgetAmount' && String(v).trim() === '' ? { budgetCurrency: null } : {}),
    }));
  }, []);

  const submit = useCallback(async (): Promise<boolean> => {
    if (busyRef.current) return false;
    const errors = validateGroupFields(draft);
    setFieldErrors(errors);
    if (Object.values(errors).some(Boolean)) return false;
    busyRef.current = true;
    setSubmitting(true);
    setErrorKey(null);
    try {
      const { budgetAmount, budgetCurrency } = buildBudgetPatch(
        draft.budgetAmount,
        draft.budgetCurrency,
      );
      const res = await groupsApiClient.createGroup({
        name: draft.name.trim(),
        description: draft.description.trim() || null,
        budgetAmount,
        budgetCurrency,
        exchangeDate: draft.exchangeDate.trim() || null,
        isParticipating: draft.adminParticipates,
      });
      if (aliveRef.current) onCreated(res);
      return true;
    } catch (e: unknown) {
      if (aliveRef.current) setErrorKey(resolveAuthErrorMessageKey(e, 'common.unexpectedError'));
      return false;
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setSubmitting(false);
    }
  }, [draft, groupsApiClient, onCreated]);

  return { draft, fieldErrors, submitting, errorKey, setField, submit };
}
