import {
  COMMON_BUDGET_CURRENCIES,
  DEFAULT_BUDGET_CURRENCY,
  DEFAULT_LOCALE,
  ISO_CURRENCY_CODE_PATTERN,
  type I18nMessageKey,
  type Locale,
} from '@ssanta/shared';
import type { ChangeEvent, FormEvent, InputHTMLAttributes, ReactElement } from 'react';
import { Link } from 'react-router';
import { formatCurrencyOptionLabel } from '../state/formatters';
import type { CreateGroupFormState, CreateGroupTextField } from '../state/use-create-group-form';
import type { TranslateFn } from './types';

const ROWS = 3;
const CHECK_CLS =
  'flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4';
const CHK_CLS = 'mt-1 h-5 w-5 rounded border-slate-300 accent-emerald-700';
const ERR_CLS = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
type Opts = { hintId?: string; multi?: boolean; input?: InputHTMLAttributes<HTMLInputElement> };

export interface GroupMetadataFieldsProps {
  readonly idPrefix: string;
  readonly draft: Readonly<Record<CreateGroupTextField, string>>;
  readonly fieldErrors: Partial<Readonly<Record<CreateGroupTextField, I18nMessageKey | null>>>;
  readonly disabled: boolean;
  readonly locale?: Locale;
  readonly onChange: (field: CreateGroupTextField, value: string) => void;
  readonly t: TranslateFn;
}

function resolveCurrencyOptions(selected: string): readonly string[] {
  const known = COMMON_BUDGET_CURRENCIES as readonly string[];
  return ISO_CURRENCY_CODE_PATTERN.test(selected) && !known.includes(selected)
    ? [...known, selected]
    : known;
}

function CurrencySelectField(p: {
  readonly idPrefix: string;
  readonly value: string;
  readonly error: I18nMessageKey | null | undefined;
  readonly hintId: string;
  readonly disabled: boolean;
  readonly locale: Locale;
  readonly onChange: (value: string) => void;
  readonly t: TranslateFn;
}): ReactElement {
  const id = `${p.idPrefix}-currency`;
  const errId = `${p.idPrefix}-currency-err`;
  const selected = p.value.trim().toUpperCase() || DEFAULT_BUDGET_CURRENCY;
  const options = resolveCurrencyOptions(selected);
  const describedBy = [p.hintId, p.error ? errId : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold">
        {p.t('groups.budgetCurrencyLabel')}
      </label>
      <select
        id={id}
        value={selected}
        disabled={p.disabled}
        aria-invalid={Boolean(p.error)}
        aria-describedby={describedBy}
        onChange={(e) => p.onChange(e.target.value)}
        className="ui-in"
      >
        {options.map((code) => (
          <option key={code} value={code}>
            {formatCurrencyOptionLabel(code, p.locale)}
          </option>
        ))}
      </select>
      {p.error && (
        <p id={errId} role="alert" className="text-xs text-rose-700">
          {p.t(p.error)}
        </p>
      )}
    </div>
  );
}

export function GroupMetadataFields(p: GroupMetadataFieldsProps): ReactElement {
  const {
    idPrefix,
    draft,
    fieldErrors: fe,
    disabled: off,
    locale = DEFAULT_LOCALE,
    onChange,
    t,
  } = p;
  const hint = `${idPrefix}-budget-hint`;
  const field = (n: CreateGroupTextField, k: I18nMessageKey, o?: Opts): ReactElement => {
    const [id, err, errId] = [`${idPrefix}-${n}`, fe[n], `${idPrefix}-${n}-err`];
    const desc = [o?.hintId, err ? errId : ''].filter(Boolean).join(' ') || undefined;
    const onCh = (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(n, e.target.value);
    const shared = {
      id,
      value: draft[n],
      disabled: off,
      'aria-invalid': Boolean(err),
      'aria-describedby': desc,
    };
    const cls = `ui-in ${o?.input?.className ?? ''}`.trim();
    const ctl = o?.multi ? (
      <textarea {...shared} rows={ROWS} onChange={onCh} className="ui-in py-2.5" />
    ) : (
      <input type="text" {...o?.input} {...shared} onChange={onCh} className={cls} />
    );
    return (
      <div className="space-y-1.5">
        <label htmlFor={id} className="block text-sm font-semibold">
          {t(k)}
        </label>
        {ctl}
        {err && (
          <p id={errId} role="alert" className="text-xs text-rose-700">
            {t(err)}
          </p>
        )}
      </div>
    );
  };
  const amtO: Opts = { hintId: hint, input: { inputMode: 'decimal' } };
  return (
    <>
      {field('name', 'groups.nameLabel')}
      {field('description', 'groups.descriptionLabel', { multi: true })}
      <div className="space-y-2">
        <div className="grid grid-cols-1 gap-4 medium:grid-cols-2">
          {field('budgetAmount', 'groups.budgetAmountLabel', amtO)}
          <CurrencySelectField
            idPrefix={idPrefix}
            value={draft.budgetCurrency}
            error={fe.budgetCurrency}
            hintId={hint}
            disabled={off}
            locale={locale}
            onChange={(value) => onChange('budgetCurrency', value)}
            t={t}
          />
        </div>
        <p id={hint} className="text-xs text-slate-600">
          {t('groups.budgetPairHint')}
        </p>
      </div>
      {field('exchangeDate', 'groups.exchangeDateLabel', { input: { type: 'date' } })}
    </>
  );
}

export interface CreateGroupPageProps {
  readonly form: CreateGroupFormState;
  readonly locale?: Locale;
  readonly t: TranslateFn;
}

export function CreateGroupPage({
  form,
  locale = DEFAULT_LOCALE,
  t,
}: CreateGroupPageProps): ReactElement {
  const { draft, fieldErrors: fe, submitting: off, errorKey, setField } = form;
  const onSubmit = (e: FormEvent): void => (e.preventDefault(), void form.submit());
  const submitKey: I18nMessageKey = off ? 'auth.submitting' : 'groups.createSubmit';
  const chkProps = {
    id: 'group-admin-participates',
    type: 'checkbox',
    checked: draft.adminParticipates,
    disabled: off,
    className: CHK_CLS,
  };
  const fp = {
    idPrefix: 'group',
    draft,
    fieldErrors: fe,
    disabled: off,
    locale,
    onChange: setField,
    t,
  };
  return (
    <section className="ui-card mx-auto w-full max-w-2xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{t('groups.createHeading')}</h2>
        <Link to="/" className="ui-b2 inline-flex items-center">
          {t('common.back')}
        </Link>
      </div>
      <form noValidate onSubmit={onSubmit} className="space-y-5">
        <GroupMetadataFields {...fp} />
        <label htmlFor="group-admin-participates" className={CHECK_CLS}>
          <input {...chkProps} onChange={(e) => setField('adminParticipates', e.target.checked)} />
          <span className="space-y-0.5">
            <span className="block text-sm font-semibold">{t('groups.isParticipatingLabel')}</span>
            <span className="block text-xs text-slate-600">{t('groups.isParticipatingHint')}</span>
          </span>
        </label>
        {errorKey && (
          <p role="alert" className={ERR_CLS}>
            {t(errorKey)}
          </p>
        )}
        <button type="submit" disabled={off} className="ui-b1">
          {t(submitKey)}
        </button>
      </form>
    </section>
  );
}
