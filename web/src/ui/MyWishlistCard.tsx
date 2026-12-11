import {
  MAX_WISHLIST_ITEMS,
  type GroupDetail,
  type I18nMessageKey,
  type Locale,
  type NormalizedWishlistItemInput,
  type OwnWishlist,
  type WishlistItemInput,
  type WishlistVisibility,
} from '@ssanta/shared';
import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { formatIsoTimestamp } from '../state/formatters';
import type { GroupWishlistsState } from '../state/use-group-wishlists';
import type { TranslateFn } from './types';
import { WishlistItemEditor } from './WishlistItemEditor';
import { WishlistItemList } from './WishlistItemList';

export interface MyWishlistCardProps {
  readonly group: GroupDetail;
  readonly wishlistsState: GroupWishlistsState;
  readonly locale: Locale;
  readonly t: TranslateFn;
}

interface DraftWishlistItem {
  readonly localKey: string;
  readonly serverId?: string;
  readonly title: string;
  readonly url: string | null;
  readonly notes: string | null;
  readonly approxPrice: number | null;
  readonly currency: string | null;
}

type EditorMode =
  null | { readonly kind: 'add' } | { readonly kind: 'edit'; readonly itemId: string };

const DEFAULT_VISIBILITY: WishlistVisibility = 'SANTA_ONLY';
const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const OK_MSG = 'ui-msg border-emerald-200 bg-emerald-50 text-emerald-900';
const WARN = 'ui-msg border-amber-200 bg-amber-50 text-amber-950';
const COUNT_PILL =
  'inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-0.5 text-xs font-semibold text-emerald-900';
const RADIO_BASE =
  'flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors';

function toDraftItems(wishlist: OwnWishlist | null): readonly DraftWishlistItem[] {
  if (!wishlist) return [];
  return wishlist.items.map((item) => ({
    localKey: item.id,
    serverId: item.id,
    title: item.title,
    url: item.url,
    notes: item.notes,
    approxPrice: item.approxPrice,
    currency: item.currency,
  }));
}

function toRequestItems(items: readonly DraftWishlistItem[]): WishlistItemInput[] {
  return items.map((item) => ({
    ...(item.serverId ? { id: item.serverId } : {}),
    title: item.title,
    url: item.url,
    notes: item.notes,
    approxPrice: item.approxPrice,
    currency: item.currency,
  }));
}

function VisibilityFieldset(p: {
  readonly visibility: WishlistVisibility;
  readonly disabled: boolean;
  readonly onChange: (next: WishlistVisibility) => void;
  readonly t: TranslateFn;
}): ReactElement {
  const groupName = useId();
  const options: ReadonlyArray<readonly [WishlistVisibility, I18nMessageKey, I18nMessageKey]> = [
    ['SANTA_ONLY', 'wishlists.visibilitySantaOnly', 'wishlists.visibilitySantaOnlyHint'],
    ['EVERYONE', 'wishlists.visibilityEveryone', 'wishlists.visibilityEveryoneHint'],
  ];
  return (
    <fieldset className="space-y-2" disabled={p.disabled}>
      <legend className="text-sm font-semibold text-stone-800">
        {p.t('wishlists.visibilityLabel')}
      </legend>
      <div className="grid grid-cols-1 gap-2.5 medium:grid-cols-2">
        {options.map(([value, titleKey, hintKey]) => {
          const selected = p.visibility === value;
          const activeCls =
            value === 'SANTA_ONLY'
              ? 'border-emerald-600 bg-emerald-50/70'
              : 'border-amber-500 bg-amber-50/70';
          return (
            <label
              key={value}
              className={`${RADIO_BASE} ${selected ? activeCls : 'border-stone-200 bg-stone-50/60'}`}
            >
              <input
                type="radio"
                name={groupName}
                value={value}
                checked={selected}
                disabled={p.disabled}
                onChange={() => p.onChange(value)}
                className="mt-1 h-4 w-4 accent-emerald-800"
              />
              <span className="space-y-0.5">
                <span className="block text-sm font-semibold text-stone-900">{p.t(titleKey)}</span>
                <span className="block text-xs text-stone-600">{p.t(hintKey)}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function WishlistSaveBar(p: {
  readonly saveErrorKey: I18nMessageKey | null;
  readonly savedNotice: boolean;
  readonly isSaving: boolean;
  readonly controlsLocked: boolean;
  readonly editorOpen: boolean;
  readonly limitReached: boolean;
  readonly onOpenAdd: () => void;
  readonly onSave: () => void;
  readonly t: TranslateFn;
}): ReactElement {
  const { t } = p;
  return (
    <div className="mt-auto space-y-3 border-t border-stone-200 pt-4">
      {p.saveErrorKey && (
        <p role="alert" className={ERR}>
          {t(p.saveErrorKey)}
        </p>
      )}
      {p.savedNotice && (
        <p role="status" aria-live="polite" className={OK_MSG}>
          {t('wishlists.savedNotice')}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        {!p.editorOpen && !p.limitReached && (
          <button type="button" disabled={p.controlsLocked} onClick={p.onOpenAdd} className="ui-b2">
            {t('wishlists.addItemButton')}
          </button>
        )}
        <button
          type="button"
          disabled={p.controlsLocked || p.editorOpen}
          onClick={p.onSave}
          className="ui-b1"
        >
          {t(p.isSaving ? 'wishlists.savingButton' : 'wishlists.saveButton')}
        </button>
      </div>
    </div>
  );
}

function useMyWishlistDraft(group: GroupDetail, ws: GroupWishlistsState) {
  const [visibility, setVisibility] = useState<WishlistVisibility>(
    ws.ownWishlist?.visibility ?? DEFAULT_VISIBILITY,
  );
  const [items, setItems] = useState<readonly DraftWishlistItem[]>(() =>
    toDraftItems(ws.ownWishlist),
  );
  const isDirtyRef = useRef(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [editorMode, setEditorMode] = useState<EditorMode>(null);
  const nextLocalSeq = useRef(0);
  const contextKey = `${group.id}:${group.currentUser.isParticipating}`;
  const loadedContextRef = useRef(contextKey);

  useEffect(() => {
    if (loadedContextRef.current !== contextKey) {
      loadedContextRef.current = contextKey;
      setVisibility(ws.ownWishlist?.visibility ?? DEFAULT_VISIBILITY);
      setItems(toDraftItems(ws.ownWishlist));
      isDirtyRef.current = false;
      setSavedNotice(false);
      setEditorMode(null);
      return;
    }
    if (!isDirtyRef.current && ws.status === 'ready') {
      setVisibility(ws.ownWishlist?.visibility ?? DEFAULT_VISIBILITY);
      setItems(toDraftItems(ws.ownWishlist));
    }
  }, [contextKey, ws.ownWishlist, ws.status]);

  useEffect(() => {
    if (group.status === 'ARCHIVED') {
      setEditorMode(null);
      setSavedNotice(false);
    }
  }, [group.status]);

  const markMutated = () => {
    isDirtyRef.current = true;
    setSavedNotice(false);
    ws.clearSaveError();
  };

  const changeVisibility = (next: WishlistVisibility) => {
    setVisibility(next);
    markMutated();
  };

  const submitItem = (data: NormalizedWishlistItemInput) => {
    const fields = {
      title: data.title,
      url: data.url,
      notes: data.notes,
      approxPrice: data.approxPrice,
      currency: data.currency,
    };
    if (editorMode?.kind === 'edit') {
      const targetId = editorMode.itemId;
      setItems((prev) =>
        prev.map((entry) => (entry.localKey === targetId ? { ...entry, ...fields } : entry)),
      );
    } else {
      nextLocalSeq.current += 1;
      setItems((prev) => [...prev, { localKey: `draft-${nextLocalSeq.current}`, ...fields }]);
    }
    setEditorMode(null);
    markMutated();
  };

  const removeItem = (itemId: string) => {
    setItems((prev) => prev.filter((entry) => entry.localKey !== itemId));
    if (editorMode?.kind === 'edit' && editorMode.itemId === itemId) setEditorMode(null);
    markMutated();
  };

  const save = () => {
    setSavedNotice(false);
    void ws.saveWishlist({ visibility, items: toRequestItems(items) }).then((res) => {
      if (res.ok) {
        setVisibility(res.wishlist.visibility);
        setItems(toDraftItems(res.wishlist));
        isDirtyRef.current = false;
        setSavedNotice(true);
      }
    });
  };

  return {
    visibility,
    items,
    savedNotice,
    editorMode,
    setEditorMode,
    changeVisibility,
    submitItem,
    removeItem,
    save,
  };
}

function WishlistCardHeader(p: {
  readonly itemCount: number;
  readonly updatedAt: string | undefined;
  readonly locale: Locale;
  readonly t: TranslateFn;
}): ReactElement {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="space-y-0.5">
        <h3 className="text-lg font-semibold text-stone-900">{p.t('wishlists.mySectionTitle')}</h3>
        {p.updatedAt && (
          <p className="text-xs text-stone-600">
            {p.t('wishlists.updatedAtLabel', { date: formatIsoTimestamp(p.updatedAt, p.locale) })}
          </p>
        )}
      </div>
      <span className={COUNT_PILL}>
        {p.t('wishlists.itemCount', { count: p.itemCount, max: MAX_WISHLIST_ITEMS })}
      </span>
    </div>
  );
}

function MyWishlistBody(p: {
  readonly group: GroupDetail;
  readonly ws: GroupWishlistsState;
  readonly draft: ReturnType<typeof useMyWishlistDraft>;
  readonly isArchived: boolean;
  readonly locked: boolean;
  readonly locale: Locale;
  readonly t: TranslateFn;
}): ReactElement {
  const { group, ws, draft, isArchived, locked, locale, t } = p;
  const limitReached = draft.items.length >= MAX_WISHLIST_ITEMS;
  const editItemId = draft.editorMode?.kind === 'edit' ? draft.editorMode.itemId : null;
  const editingItem =
    editItemId !== null
      ? (draft.items.find((entry) => entry.localKey === editItemId) ?? null)
      : null;
  const editorKey = editItemId !== null ? `edit-${editItemId}` : 'add';
  const showEditor =
    !isArchived &&
    draft.editorMode !== null &&
    (draft.editorMode.kind === 'add' || editingItem !== null);
  return (
    <>
      <VisibilityFieldset
        visibility={draft.visibility}
        disabled={locked}
        onChange={draft.changeVisibility}
        t={t}
      />
      {draft.items.length === 0 && draft.editorMode === null && (
        <div className="space-y-1 rounded-xl border border-dashed border-emerald-200 bg-emerald-50/30 p-4 text-center">
          <p className="text-sm font-semibold text-stone-800">{t('wishlists.emptyOwnTitle')}</p>
          <p className="text-xs text-stone-600">{t('wishlists.emptyOwnBody')}</p>
        </div>
      )}
      {draft.items.length > 0 && (
        <WishlistItemList
          items={draft.items.map((item) => ({ ...item, id: item.localKey }))}
          groupBudgetCurrency={group.budgetCurrency}
          locale={locale}
          editable={!isArchived}
          disabled={locked}
          onEdit={(itemId) => draft.setEditorMode({ kind: 'edit', itemId })}
          onRemove={draft.removeItem}
          t={t}
        />
      )}
      {limitReached && !isArchived && (
        <p className="text-xs font-medium text-amber-900">
          {t('wishlists.limitReachedNotice', { max: MAX_WISHLIST_ITEMS })}
        </p>
      )}
      {showEditor && draft.editorMode !== null && (
        <WishlistItemEditor
          key={editorKey}
          mode={draft.editorMode.kind}
          initialItem={editingItem}
          groupBudgetCurrency={group.budgetCurrency}
          disabled={locked}
          locale={locale}
          onSubmit={draft.submitItem}
          onCancel={() => draft.setEditorMode(null)}
          t={t}
        />
      )}
      {!isArchived && (
        <WishlistSaveBar
          saveErrorKey={ws.saveErrorKey}
          savedNotice={draft.savedNotice}
          isSaving={ws.isSaving}
          controlsLocked={locked}
          editorOpen={draft.editorMode !== null}
          limitReached={limitReached}
          onOpenAdd={() => draft.setEditorMode({ kind: 'add' })}
          onSave={draft.save}
          t={t}
        />
      )}
    </>
  );
}

export function MyWishlistCard({
  group,
  wishlistsState: ws,
  locale,
  t,
}: MyWishlistCardProps): ReactElement {
  const draft = useMyWishlistDraft(group, ws);
  if (!group.currentUser.isParticipating) {
    return (
      <section
        data-testid="my-wishlist-non-participating"
        className="ui-card flex h-full min-w-0 flex-col gap-2"
      >
        <h3 className="text-lg font-semibold text-stone-900">{t('wishlists.mySectionTitle')}</h3>
        <p className="text-sm text-stone-600">{t('wishlists.nonParticipatingNotice')}</p>
      </section>
    );
  }
  const isArchived = group.status === 'ARCHIVED';
  const locked = isArchived || ws.isSaving || ws.status !== 'ready';
  return (
    <section data-testid="my-wishlist-card" className="ui-card flex h-full min-w-0 flex-col gap-4">
      <WishlistCardHeader
        itemCount={draft.items.length}
        updatedAt={ws.ownWishlist?.updatedAt}
        locale={locale}
        t={t}
      />
      {isArchived && (
        <p role="status" className={WARN}>
          {t('wishlists.archivedReadOnlyNotice')}
        </p>
      )}
      {(ws.status === 'loading' || ws.status === 'idle') &&
        !ws.ownWishlist &&
        draft.items.length === 0 && (
          <p role="status" aria-live="polite" className="text-sm text-stone-600">
            {t('wishlists.loading')}
          </p>
        )}
      {ws.status === 'error' ? (
        <div className="space-y-3">
          <p role="alert" className={ERR}>
            {t(ws.errorKey ?? 'wishlists.loadError')}
          </p>
          <button type="button" onClick={ws.reload} className="ui-b2">
            {t('common.retry')}
          </button>
        </div>
      ) : (
        <MyWishlistBody
          group={group}
          ws={ws}
          draft={draft}
          isArchived={isArchived}
          locked={locked}
          locale={locale}
          t={t}
        />
      )}
    </section>
  );
}
