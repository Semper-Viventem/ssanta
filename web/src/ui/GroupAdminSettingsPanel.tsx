import type * as S from '@ssanta/shared';
import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import {
  validateGroupFields,
  type CreateGroupTextField as Field,
} from '../state/use-create-group-form';
import type { GroupActionResult } from '../state/use-group-detail';
import { GroupMetadataFields } from './CreateGroupPage';
import type { TranslateFn } from './types';

const FIELDS = ['name', 'description', 'budgetAmount', 'budgetCurrency', 'exchangeDate'] as const;
const CHECK_ROW =
  'flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4';
const CHECK_CLS = 'mt-1 h-5 w-5 rounded border-slate-300 accent-emerald-700';
const SAVED_BOX = 'ui-msg border-emerald-200 bg-emerald-50 text-emerald-900';
type Draft = Readonly<Record<Field, string>>;
type FieldErrors = Partial<Readonly<Record<Field, S.I18nMessageKey | null>>>;

export interface GroupAdminSettingsPanelProps {
  readonly group: S.GroupDetail;
  readonly isBusy: boolean;
  readonly onSave: (patch: S.UpdateGroupRequest) => Promise<GroupActionResult>;
  readonly onToggleParticipation: (nextParticipating: boolean) => void;
  readonly t: TranslateFn;
}

type SettingsFields = Pick<
  S.GroupDetail,
  'name' | 'description' | 'budgetAmount' | 'budgetCurrency' | 'exchangeDate'
>;

const toDraft = (g: SettingsFields): Draft =>
  Object.fromEntries(FIELDS.map((k) => [k, g[k] === null ? '' : String(g[k])])) as Draft;

export function GroupAdminSettingsPanel(p: GroupAdminSettingsPanelProps): ReactElement {
  const { group: g, isBusy, onSave, onToggleParticipation, t } = p;
  const { id, name, description, budgetAmount, budgetCurrency, exchangeDate, status } = g;
  const [draft, setDraft] = useState<Draft>(() => toDraft(g));
  const [errs, setErrs] = useState<FieldErrors>({});
  const [saved, setSaved] = useState(false);
  const off = status === 'ARCHIVED' || isBusy;
  useEffect(() => {
    setDraft(toDraft({ name, description, budgetAmount, budgetCurrency, exchangeDate }));
    setErrs({});
  }, [id, name, description, budgetAmount, budgetCurrency, exchangeDate]);
  useEffect(() => {
    setSaved(false);
  }, [id, status]);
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
    const [amt, cur] = [draft.budgetAmount.trim(), draft.budgetCurrency.trim().toUpperCase()];
    const res = await onSave({
      name: draft.name.trim(),
      description: draft.description.trim() || null,
      budgetAmount: amt ? Number(amt) : null,
      budgetCurrency: cur || null,
      exchangeDate: draft.exchangeDate.trim() || null,
    });
    setSaved(res.ok);
  };
  const fp = { idPrefix: 'edit', draft, fieldErrors: errs, disabled: off, onChange: set, t };
  const chk = {
    id: 'admin-part',
    type: 'checkbox',
    checked: g.currentUser.isParticipating,
    disabled: off,
    className: CHECK_CLS,
  };
  const btnK: S.I18nMessageKey = isBusy ? 'auth.submitting' : 'groups.saveChanges';
  return (
    <section className="ui-card space-y-5">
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
