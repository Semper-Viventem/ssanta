import {
  COMMON_BUDGET_CURRENCIES,
  ISO_CURRENCY_CODE_PATTERN,
  MAX_WISHLIST_ITEM_NOTES_LENGTH,
  MAX_WISHLIST_ITEM_TITLE_LENGTH,
  WishlistItemInputSchema,
  type I18nMessageKey,
  type Locale,
  type NormalizedWishlistItemInput,
  type WishlistItemPhoto,
} from '@ssanta/shared';
import { useId, useState, type FormEvent, type ReactElement } from 'react';
import { formatCurrencyOptionLabel } from '../state/formatters';
import type { WishlistPhotoUploadProgress } from '../state/use-group-wishlists';
import type { WishlistPhotoBlobFetcher, WishlistPhotoCache } from '../state/wishlist-photo-cache';
import type { TranslateFn } from './types';
import { WishlistItemPhotoPicker } from './WishlistItemPhotoPicker';

export interface WishlistItemDraftValues {
  readonly title: string;
  readonly url: string | null;
  readonly notes: string | null;
  readonly approxPrice: number | null;
  readonly currency: string | null;
  readonly photos?: readonly WishlistItemPhoto[];
}

export interface WishlistItemPhotoSubmission {
  readonly item: NormalizedWishlistItemInput;
  readonly keptPhotoIds: readonly string[];
  readonly pendingFiles: readonly File[];
}

export interface WishlistItemEditorProps {
  readonly mode: 'add' | 'edit';
  readonly initialItem?: WishlistItemDraftValues | null;
  readonly groupBudgetCurrency: string | null;
  readonly disabled: boolean;
  readonly isSaving?: boolean;
  readonly locale: Locale;
  readonly groupId?: string;
  readonly ownerUid?: string;
  readonly initialPhotos?: readonly WishlistItemPhoto[];
  readonly initialPendingFiles?: readonly File[];
  readonly uploadProgress?: WishlistPhotoUploadProgress | null;
  readonly photoUploadErrorKey?: I18nMessageKey | null;
  readonly fetchPhotoBlob?: WishlistPhotoBlobFetcher;
  readonly photoCache?: WishlistPhotoCache;
  readonly onSubmit?: (item: NormalizedWishlistItemInput) => void;
  readonly onSubmitWithPhotos?: (submission: WishlistItemPhotoSubmission) => void;
  readonly onCancel: () => void;
  readonly t: TranslateFn;
}

type FieldName = 'title' | 'url' | 'notes' | 'approxPrice' | 'currency';
type FieldErrors = Partial<Record<FieldName, I18nMessageKey>>;
interface FormDraft {
  readonly title: string;
  readonly url: string;
  readonly notes: string;
  readonly approxPrice: string;
  readonly currency: string;
}

const NOTES_ROWS = 3;
const PRICE_INPUT_PATTERN = /^\d+(\.\d+)?$/;
const LBL = 'block text-sm font-semibold text-stone-800';
const FIELD_ERR = 'text-xs font-medium text-rose-700';
const PANEL = 'space-y-4 rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-4';

function resolveCurrencyOptions(selected: string): readonly string[] {
  const known = COMMON_BUDGET_CURRENCIES as readonly string[];
  return ISO_CURRENCY_CODE_PATTERN.test(selected) && !known.includes(selected)
    ? [...known, selected]
    : known;
}

function parsePriceField(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  return PRICE_INPUT_PATTERN.test(trimmed) ? Number(trimmed) : Number.NaN;
}

function validateItemForm(
  draft: FormDraft,
):
  | { readonly ok: true; readonly data: NormalizedWishlistItemInput }
  | { readonly ok: false; readonly errors: FieldErrors } {
  const parsed = WishlistItemInputSchema.safeParse({
    title: draft.title,
    url: draft.url,
    notes: draft.notes,
    approxPrice: parsePriceField(draft.approxPrice),
    currency: draft.currency,
  });
  if (parsed.success) return { ok: true, data: parsed.data };
  const errors: FieldErrors = {};
  for (const issue of parsed.error.issues) {
    const f = issue.path[0];
    if (
      (f === 'title' || f === 'url' || f === 'notes' || f === 'approxPrice' || f === 'currency') &&
      !errors[f]
    ) {
      errors[f] = issue.message as I18nMessageKey;
    }
  }
  return { ok: false, errors };
}

function WishlistItemTextFields(p: {
  readonly draft: FormDraft;
  readonly errors: FieldErrors;
  readonly disabled: boolean;
  readonly onChange: (field: 'title' | 'url' | 'notes', value: string) => void;
  readonly t: TranslateFn;
}): ReactElement {
  const [titleId, urlId, notesId] = [useId(), useId(), useId()];
  const { draft, errors, disabled, onChange, t } = p;
  return (
    <>
      <div className="space-y-1">
        <label htmlFor={titleId} className={LBL}>
          {t('wishlists.itemTitleLabel')}
        </label>
        <input
          id={titleId}
          type="text"
          maxLength={MAX_WISHLIST_ITEM_TITLE_LENGTH}
          placeholder={t('wishlists.itemTitlePlaceholder')}
          value={draft.title}
          disabled={disabled}
          aria-invalid={Boolean(errors.title)}
          onChange={(e) => onChange('title', e.target.value)}
          className="ui-in"
        />
        {errors.title && (
          <p role="alert" className={FIELD_ERR}>
            {t(errors.title)}
          </p>
        )}
      </div>
      <div className="space-y-1">
        <label htmlFor={urlId} className={LBL}>
          {t('wishlists.itemUrlLabel')}
        </label>
        <input
          id={urlId}
          type="url"
          placeholder={t('wishlists.itemUrlPlaceholder')}
          value={draft.url}
          disabled={disabled}
          aria-invalid={Boolean(errors.url)}
          onChange={(e) => onChange('url', e.target.value)}
          className="ui-in"
        />
        {errors.url && (
          <p role="alert" className={FIELD_ERR}>
            {t(errors.url)}
          </p>
        )}
      </div>
      <div className="space-y-1">
        <label htmlFor={notesId} className={LBL}>
          {t('wishlists.itemNotesLabel')}
        </label>
        <textarea
          id={notesId}
          rows={NOTES_ROWS}
          maxLength={MAX_WISHLIST_ITEM_NOTES_LENGTH}
          placeholder={t('wishlists.itemNotesPlaceholder')}
          value={draft.notes}
          disabled={disabled}
          aria-invalid={Boolean(errors.notes)}
          onChange={(e) => onChange('notes', e.target.value)}
          className="ui-in py-2.5"
        />
        {errors.notes && (
          <p role="alert" className={FIELD_ERR}>
            {t(errors.notes)}
          </p>
        )}
      </div>
    </>
  );
}

function PriceCurrencyRow(p: {
  readonly approxPrice: string;
  readonly currency: string;
  readonly groupBudgetCurrency: string | null;
  readonly errors: FieldErrors;
  readonly disabled: boolean;
  readonly locale: Locale;
  readonly onChange: (field: 'approxPrice' | 'currency', value: string) => void;
  readonly t: TranslateFn;
}): ReactElement {
  const [priceId, currencyId] = [useId(), useId()];
  const { t, errors, disabled, locale, groupBudgetCurrency, onChange } = p;
  const options = resolveCurrencyOptions(p.currency.trim().toUpperCase());
  const defaultLabel = groupBudgetCurrency
    ? t('wishlists.itemCurrencyGroupFallback', { currency: groupBudgetCurrency })
    : t('wishlists.itemCurrencyNone');
  return (
    <div className="grid grid-cols-1 gap-3 medium:grid-cols-2">
      <div className="space-y-1">
        <label htmlFor={priceId} className={LBL}>
          {t('wishlists.itemPriceLabel')}
        </label>
        <input
          id={priceId}
          type="text"
          inputMode="decimal"
          value={p.approxPrice}
          disabled={disabled}
          aria-invalid={Boolean(errors.approxPrice)}
          onChange={(e) => onChange('approxPrice', e.target.value)}
          className="ui-in"
        />
        {errors.approxPrice && (
          <p role="alert" className={FIELD_ERR}>
            {t(errors.approxPrice)}
          </p>
        )}
      </div>
      <div className="space-y-1">
        <label htmlFor={currencyId} className={LBL}>
          {t('wishlists.itemCurrencyLabel')}
        </label>
        <select
          id={currencyId}
          value={p.currency}
          disabled={disabled}
          aria-invalid={Boolean(errors.currency)}
          onChange={(e) => onChange('currency', e.target.value)}
          className="ui-in"
        >
          <option value="">{defaultLabel}</option>
          {options.map((code) => (
            <option key={code} value={code}>
              {formatCurrencyOptionLabel(code, locale)}
            </option>
          ))}
        </select>
        {errors.currency && (
          <p role="alert" className={FIELD_ERR}>
            {t(errors.currency)}
          </p>
        )}
      </div>
    </div>
  );
}

function resolveSubmitLabel(
  mode: 'add' | 'edit',
  isSaving: boolean,
  uploadProgress: WishlistPhotoUploadProgress | null,
  t: TranslateFn,
): string {
  if (uploadProgress) {
    return t('wishlists.photosUploadingProgress', {
      current: uploadProgress.current,
      total: uploadProgress.total,
    });
  }
  return t(
    isSaving
      ? 'wishlists.savingButton'
      : mode === 'edit'
        ? 'wishlists.updateItemConfirm'
        : 'wishlists.addItemConfirm',
  );
}

function createInitialDraft(initialItem: WishlistItemDraftValues | null): FormDraft {
  return {
    title: initialItem?.title ?? '',
    url: initialItem?.url ?? '',
    notes: initialItem?.notes ?? '',
    approxPrice:
      initialItem?.approxPrice !== null && initialItem?.approxPrice !== undefined
        ? String(initialItem.approxPrice)
        : '',
    currency: initialItem?.currency ?? '',
  };
}

export function WishlistItemEditor(p: WishlistItemEditorProps): ReactElement {
  const {
    mode,
    initialItem = null,
    groupBudgetCurrency,
    disabled,
    isSaving = false,
    locale,
    t,
  } = p;
  const uploadProgress = p.uploadProgress ?? null;
  const [draft, setDraft] = useState<FormDraft>(() => createInitialDraft(initialItem));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [keptPhotos, setKeptPhotos] = useState<readonly WishlistItemPhoto[]>(
    () => p.initialPhotos ?? initialItem?.photos ?? [],
  );
  const [pendingFiles, setPendingFiles] = useState<readonly File[]>(
    () => p.initialPendingFiles ?? [],
  );
  const locked = disabled || uploadProgress !== null;

  const updateField = (field: FieldName, value: string): void => {
    setDraft((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => {
      const clearCurrencyErr =
        field === 'approxPrice' && prev.currency === 'errors.wishlistItemPriceCurrencyInvalid';
      if (!prev[field] && !clearCurrencyErr) return prev;
      const next: FieldErrors = { ...prev };
      delete next[field];
      if (clearCurrencyErr) delete next.currency;
      return next;
    });
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    if (locked) return;
    const result = validateItemForm(draft);
    if (!result.ok) return setErrors(result.errors);
    setErrors({});
    if (p.onSubmitWithPhotos) {
      p.onSubmitWithPhotos({
        item: result.data,
        keptPhotoIds: keptPhotos.map((photo) => photo.id),
        pendingFiles,
      });
      return;
    }
    p.onSubmit?.(result.data);
  };

  return (
    <form noValidate onSubmit={handleSubmit} className={PANEL} data-testid="wishlist-item-editor">
      <WishlistItemTextFields
        draft={draft}
        errors={errors}
        disabled={locked}
        onChange={updateField}
        t={t}
      />
      <PriceCurrencyRow
        approxPrice={draft.approxPrice}
        currency={draft.currency}
        groupBudgetCurrency={groupBudgetCurrency}
        errors={errors}
        disabled={locked}
        locale={locale}
        onChange={updateField}
        t={t}
      />
      {p.groupId !== undefined && p.ownerUid !== undefined && p.fetchPhotoBlob !== undefined && (
        <WishlistItemPhotoPicker
          groupId={p.groupId}
          ownerUid={p.ownerUid}
          itemTitle={draft.title}
          existingPhotos={keptPhotos}
          pendingFiles={pendingFiles}
          disabled={locked}
          uploadProgress={uploadProgress}
          uploadErrorKey={p.photoUploadErrorKey ?? null}
          fetchPhotoBlob={p.fetchPhotoBlob}
          {...(p.photoCache ? { photoCache: p.photoCache } : {})}
          onAddFiles={(files) => setPendingFiles((prev) => [...prev, ...files])}
          onRemoveExisting={(id) => setKeptPhotos((prev) => prev.filter((ph) => ph.id !== id))}
          onRemovePending={(i) => setPendingFiles((prev) => prev.filter((_, idx) => idx !== i))}
          t={t}
        />
      )}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={locked} className="ui-b1">
          {resolveSubmitLabel(mode, isSaving, uploadProgress, t)}
        </button>
        <button type="button" disabled={locked} onClick={p.onCancel} className="ui-b2">
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}
