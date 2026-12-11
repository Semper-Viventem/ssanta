import {
  DEFAULT_BUDGET_CURRENCY,
  DEFAULT_LOCALE,
  type GroupDetail,
  type I18nMessageKey,
  type Locale,
  type UpdateGroupRequest,
} from '@ssanta/shared';
import { useState, type FormEvent, type ReactElement } from 'react';
import {
  buildBudgetPatch,
  validateGroupFields,
  type CreateGroupTextField as Field,
} from '../state/use-create-group-form';
import type { GroupActionResult } from '../state/use-group-detail';
import { GroupMetadataFields } from './CreateGroupPage';
import type { TranslateFn } from './types';

const CHECK_ROW =
  'flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4';
const CHECK_CLS = 'mt-1 h-5 w-5 rounded border-slate-300 accent-emerald-700';
const SAVED_BOX = 'ui-msg border-emerald-200 bg-emerald-50 text-emerald-900';
type Draft = Readonly<Record<Field, string>>;
type FieldErrors = Partial<Readonly<Record<Field, I18nMessageKey | null>>>;

export interface GroupAdminSettingsPanelProps {
  readonly group: GroupDetail;
  readonly isBusy: boolean;
  readonly locale?: Locale;
  readonly onSave: (patch: UpdateGroupRequest) => Promise<GroupActionResult>;
  readonly onToggleParticipation: (nextParticipating: boolean) => void;
  readonly t: TranslateFn;
}

type SettingsFields = Pick<
  GroupDetail,
  'name' | 'description' | 'budgetAmount' | 'budgetCurrency' | 'exchangeDate'
>;

const toDraft = (g: SettingsFields): Draft => ({
  name: g.name,
  description: g.description ?? '',
  budgetAmount: g.budgetAmount === null ? '' : String(g.budgetAmount),
  budgetCurrency: g.budgetCurrency ?? DEFAULT_BUDGET_CURRENCY,
  exchangeDate: g.exchangeDate ?? '',
});

export function GroupAdminSettingsPanel(p: GroupAdminSettingsPanelProps): ReactElement {
  const { group: g, isBusy, locale = DEFAULT_LOCALE, onSave, onToggleParticipation, t } = p;
  const { id, name, description, budgetAmount, budgetCurrency, exchangeDate, status } = g;
  const fieldsKey = JSON.stringify([
    id,
    name,
    description,
    budgetAmount,
    budgetCurrency,
    exchangeDate,
  ]);
  const statusKey = JSON.stringify([id, status]);
  const [prevFieldsKey, setPrevFieldsKey] = useState(fieldsKey);
  const [prevStatusKey, setPrevStatusKey] = useState(statusKey);
  const [draft, setDraft] = useState<Draft>(() => toDraft(g));
  const [errs, setErrs] = useState<FieldErrors>({});
  const [saved, setSaved] = useState(false);
  const off = status === 'ARCHIVED' || isBusy;
  if (prevFieldsKey !== fieldsKey) {
    setPrevFieldsKey(fieldsKey);
    setDraft(toDraft(g));
    setErrs({});
  }
  if (prevStatusKey !== statusKey) {
    setPrevStatusKey(statusKey);
    setSaved(false);
  }
  const set = (k: Field, raw: string): void => {
    setDraft((c) => ({ ...c, [k]: k === 'budgetCurrency' ? raw.toUpperCase() : raw }));
    setSaved(false);
    const clr = k.startsWith('budget') ? { budgetAmount: null, budgetCurrency: null } : {};
    setErrs((c) => ({ ...c, [k]: null, ...clr }));
  };
  const onSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (off) return;
    const next = validateGroupFields(draft);
    setErrs(next);
    if (Object.values(next).some(Boolean)) return;
    const budget = buildBudgetPatch(draft.budgetAmount, draft.budgetCurrency);
    const res = await onSave({
      name: draft.name.trim(),
      description: draft.description.trim() || null,
      budgetAmount: budget.budgetAmount,
      budgetCurrency: budget.budgetCurrency,
      exchangeDate: draft.exchangeDate.trim() || null,
    });
    setSaved(res.ok);
  };
  const fp = {
    idPrefix: 'edit',
    draft,
    fieldErrors: errs,
    disabled: off,
    locale,
    onChange: set,
    t,
  };
  const chk = {
    id: 'admin-part',
    type: 'checkbox',
    checked: g.currentUser.isParticipating,
    disabled: off,
    className: CHECK_CLS,
  };
  const btnK: I18nMessageKey = isBusy ? 'auth.submitting' : 'groups.saveChanges';
  return (
    <section className="ui-card flex h-full min-w-0 flex-col gap-5">
      <h3 className="text-lg font-semibold text-slate-900">{t('groups.settingsHeading')}</h3>
      <form noValidate onSubmit={(e) => void onSubmit(e)} className="space-y-4">
        <GroupMetadataFields {...fp} />
        {saved && (
          <p role="status" aria-live="polite" className={SAVED_BOX}>
            {t('groups.savedNotice')}
          </p>
        )}
        <button type="submit" disabled={off} className="ui-b1">
          {t(btnK)}
        </button>
      </form>
      <label htmlFor="admin-part" className={CHECK_ROW}>
        <input {...chk} onChange={(e) => onToggleParticipation(e.target.checked)} />
        <span className="space-y-0.5">
          <span className="block text-sm font-semibold">
            {t('members.adminParticipationLabel')}
          </span>
          <span className="block text-xs text-slate-600">
            {t('members.adminParticipationOptOutNote')}
          </span>
        </span>
      </label>
    </section>
  );
}
