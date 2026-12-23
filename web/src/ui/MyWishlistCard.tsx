import {
  MAX_WISHLIST_ITEMS,
  type GroupDetail,
  type I18nMessageKey,
  type Locale,
  type NormalizedWishlistItemInput,
  type WishlistItem,
  type WishlistItemInput,
  type WishlistVisibility,
} from '@ssanta/shared';
import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { formatIsoTimestamp } from '../state/formatters';
import type {
  GroupWishlistsState,
  WishlistPhotoUploadProgress,
} from '../state/use-group-wishlists';
import type { TranslateFn } from './types';
import { WishlistItemEditor, type WishlistItemPhotoSubmission } from './WishlistItemEditor';
import { WishlistItemList } from './WishlistItemList';
import { WishlistPhotoGalleryModal } from './WishlistPhotoGalleryModal';

export interface MyWishlistCardProps {
  readonly group: GroupDetail;
  readonly wishlistsState: GroupWishlistsState;
  readonly locale: Locale;
  readonly t: TranslateFn;
}

type EditorMode =
  null | { readonly kind: 'add' } | { readonly kind: 'edit'; readonly itemId: string };
interface OwnGalleryTarget {
  readonly securityKey: string;
  readonly itemId: string;
  readonly initialIndex: number;
}

const DEFAULT_VISIBILITY: WishlistVisibility = 'EVERYONE';
const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const OK_MSG = 'ui-msg border-emerald-200 bg-emerald-50 text-emerald-900';
const WARN = 'ui-msg border-amber-200 bg-amber-50 text-amber-950';
const COUNT_PILL =
  'inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-0.5 text-xs font-semibold text-emerald-900';
const RADIO_BASE =
  'flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors';

function toRequestItems(items: readonly WishlistItem[]): WishlistItemInput[] {
  return items.map((item) => ({
    id: item.id,
    title: item.title,
    url: item.url,
    notes: item.notes,
    approxPrice: item.approxPrice,
    currency: item.currency,
  }));
}

function buildUpdatedItems(
  items: readonly WishlistItem[],
  editorMode: EditorMode,
  data: NormalizedWishlistItemInput,
  keptPhotoIds: readonly string[],
): WishlistItemInput[] {
  const fields = {
    title: data.title,
    url: data.url,
    notes: data.notes,
    approxPrice: data.approxPrice,
    currency: data.currency,
  };
  if (editorMode?.kind === 'edit') {
    return toRequestItems(items).map((entry) =>
      entry.id === editorMode.itemId
        ? { id: entry.id, ...fields, photoIds: [...keptPhotoIds] }
        : entry,
    );
  }
  return [...toRequestItems(items), fields];
}

function VisibilityFieldset(p: {
  readonly visibility: WishlistVisibility;
  readonly disabled: boolean;
  readonly onChange: (next: WishlistVisibility) => void;
  readonly t: TranslateFn;
}): ReactElement {
  const groupName = useId();
  const options: ReadonlyArray<readonly [WishlistVisibility, I18nMessageKey, I18nMessageKey]> = [
    ['EVERYONE', 'wishlists.visibilityEveryone', 'wishlists.visibilityEveryoneHint'],
    ['SANTA_ONLY', 'wishlists.visibilitySantaOnly', 'wishlists.visibilitySantaOnlyHint'],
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

function WishlistActionBar(p: {
  readonly saveErrorKey: I18nMessageKey | null;
  readonly savedNotice: boolean;
  readonly isSaving: boolean;
  readonly controlsLocked: boolean;
  readonly editorOpen: boolean;
  readonly limitReached: boolean;
  readonly onOpenAdd: () => void;
  readonly t: TranslateFn;
}): ReactElement | null {
  const { t } = p;
  const showSaving = !p.editorOpen && p.isSaving;
  const showAddButton = !p.editorOpen && !p.limitReached;
  if (!p.saveErrorKey && !showSaving && !p.savedNotice && !showAddButton) return null;
  return (
    <div data-testid="wishlist-action-bar" className="space-y-3 border-t border-stone-200 pt-4">
      {p.saveErrorKey && (
        <p role="alert" className={ERR}>
          {t(p.saveErrorKey)}
        </p>
      )}
      {showSaving && (
        <p role="status" aria-live="polite" className="text-xs font-medium text-stone-600">
          {t('wishlists.savingButton')}
        </p>
      )}
      {p.savedNotice && (
        <p role="status" aria-live="polite" className={OK_MSG}>
          {t('wishlists.savedNotice')}
        </p>
      )}
      {showAddButton && (
        <div className="flex flex-wrap gap-3">
          <button type="button" disabled={p.controlsLocked} onClick={p.onOpenAdd} className="ui-b1">
            {t('wishlists.addItemButton')}
          </button>
        </div>
      )}
    </div>
  );
}

function useWishlistUiState(group: GroupDetail) {
  const [preSaveVisibility, setPreSaveVisibility] =
    useState<WishlistVisibility>(DEFAULT_VISIBILITY);
  const [savingVisibility, setSavingVisibility] = useState<WishlistVisibility | null>(null);
  const [editorMode, setEditorMode] = useState<EditorMode>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [retryRevision, setRetryRevision] = useState(0);
  const [retryPendingFiles, setRetryPendingFiles] = useState<readonly File[]>([]);
  const [uploadProgress, setUploadProgress] = useState<WishlistPhotoUploadProgress | null>(null);
  const [photoUploadErrorKey, setPhotoUploadErrorKey] = useState<I18nMessageKey | null>(null);
  const [galleryTarget, setGalleryTarget] = useState<OwnGalleryTarget | null>(null);

  const contextKey = `${group.id}:${group.currentUser.isParticipating}`;
  const saveSecurityKey = `${group.id}:${group.status}:${group.preArchiveStatus ?? ''}:${group.activeDrawRound?.drawId ?? ''}:${group.currentUser.isParticipating}`;
  const prevContextRef = useRef(contextKey);
  const saveSecurityKeyRef = useRef(saveSecurityKey);
  const prevSaveSecurityKeyRef = useRef(saveSecurityKey);
  const visibilityReqRef = useRef(0);
  const mountedRef = useRef(true);
  saveSecurityKeyRef.current = saveSecurityKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevContextRef.current === contextKey) return;
    prevContextRef.current = contextKey;
    setPreSaveVisibility(DEFAULT_VISIBILITY);
    setEditorMode(null);
    setSavedNotice(false);
    setRetryPendingFiles([]);
    setUploadProgress(null);
    setPhotoUploadErrorKey(null);
    setGalleryTarget(null);
  }, [contextKey]);

  useEffect(() => {
    if (prevSaveSecurityKeyRef.current === saveSecurityKey) return;
    prevSaveSecurityKeyRef.current = saveSecurityKey;
    visibilityReqRef.current += 1;
    setSavingVisibility(null);
    setUploadProgress(null);
    setGalleryTarget(null);
  }, [saveSecurityKey]);

  useEffect(() => {
    if (group.status === 'ARCHIVED') {
      setEditorMode(null);
      setSavedNotice(false);
      setRetryPendingFiles([]);
      setUploadProgress(null);
      setPhotoUploadErrorKey(null);
    }
  }, [group.status]);

  const isSaveLive = (activeSaveKey: string): boolean =>
    mountedRef.current && saveSecurityKeyRef.current === activeSaveKey;

  return {
    preSaveVisibility,
    setPreSaveVisibility,
    savingVisibility,
    setSavingVisibility,
    editorMode,
    setEditorMode,
    savedNotice,
    setSavedNotice,
    retryRevision,
    setRetryRevision,
    retryPendingFiles,
    setRetryPendingFiles,
    uploadProgress,
    setUploadProgress,
    photoUploadErrorKey,
    setPhotoUploadErrorKey,
    galleryTarget,
    setGalleryTarget,
    saveSecurityKey,
    visibilityReqRef,
    isSaveLive,
  };
}

function resolveUploadErrorKey(errorKey: I18nMessageKey): I18nMessageKey {
  return errorKey === 'common.unexpectedError' ? 'wishlists.photoPartialUploadNotice' : errorKey;
}

async function runItemSubmit(
  ws: GroupWishlistsState,
  ui: ReturnType<typeof useWishlistUiState>,
  items: readonly WishlistItem[],
  visibility: WishlistVisibility,
  submission: WishlistItemPhotoSubmission,
): Promise<void> {
  ui.setSavedNotice(false);
  ui.setPhotoUploadErrorKey(null);
  ws.clearSaveError();
  const activeSaveKey = ui.saveSecurityKey;
  const targetItemId = ui.editorMode?.kind === 'edit' ? ui.editorMode.itemId : null;
  const nextItems = buildUpdatedItems(
    items,
    ui.editorMode,
    submission.item,
    submission.keptPhotoIds,
  );
  const res = await ws.saveWishlistWithPhotoUploads({
    input: { visibility, items: nextItems },
    targetItemId,
    pendingFiles: submission.pendingFiles,
    onProgress: (progress) => {
      if (ui.isSaveLive(activeSaveKey)) ui.setUploadProgress(progress);
    },
  });
  if (!ui.isSaveLive(activeSaveKey)) return;
  ui.setUploadProgress(null);
  if (res.ok) {
    ui.setRetryPendingFiles([]);
    ui.setPhotoUploadErrorKey(null);
    ui.setEditorMode(null);
    ui.setSavedNotice(true);
    return;
  }
  if (res.stage === 'upload') {
    ui.setEditorMode({ kind: 'edit', itemId: res.itemId });
    ui.setRetryRevision((n) => n + 1);
    ui.setRetryPendingFiles(submission.pendingFiles.slice(res.failedIndex));
    ui.setPhotoUploadErrorKey(resolveUploadErrorKey(res.errorKey));
  }
}

function useMyWishlistActions(group: GroupDetail, ws: GroupWishlistsState) {
  const items = ws.ownWishlist?.items ?? [];
  const ui = useWishlistUiState(group);
  const { setEditorMode } = ui;
  const editItemId = ui.editorMode?.kind === 'edit' ? ui.editorMode.itemId : null;
  const isStaleEdit =
    ws.status === 'ready' && editItemId !== null && !items.some((i) => i.id === editItemId);

  useEffect(() => {
    if (isStaleEdit) setEditorMode(null);
  }, [isStaleEdit, setEditorMode]);

  const visibility: WishlistVisibility =
    ui.savingVisibility ?? ws.ownWishlist?.visibility ?? ui.preSaveVisibility;

  const updateEditorMode = (next: EditorMode): void => {
    ui.setEditorMode(next);
    ui.setSavedNotice(false);
    ui.setRetryPendingFiles([]);
    ui.setUploadProgress(null);
    ui.setPhotoUploadErrorKey(null);
    ws.clearSaveError();
  };

  const changeVisibility = async (next: WishlistVisibility): Promise<void> => {
    ui.setSavedNotice(false);
    ws.clearSaveError();
    if (ws.ownWishlist === null) {
      ui.setPreSaveVisibility(next);
      return;
    }
    if (next === ws.ownWishlist.visibility) return;
    const activeSaveKey = ui.saveSecurityKey;
    const reqId = (ui.visibilityReqRef.current += 1);
    ui.setSavingVisibility(next);
    try {
      const res = await ws.saveWishlist({ visibility: next, items: toRequestItems(items) });
      if (ui.isSaveLive(activeSaveKey) && ui.visibilityReqRef.current === reqId && res.ok) {
        ui.setSavedNotice(true);
      }
    } finally {
      if (ui.isSaveLive(activeSaveKey) && ui.visibilityReqRef.current === reqId) {
        ui.setSavingVisibility(null);
      }
    }
  };

  const submitItem = (submission: WishlistItemPhotoSubmission): Promise<void> =>
    runItemSubmit(ws, ui, items, visibility, submission);

  const removeItem = async (itemId: string): Promise<void> => {
    ui.setSavedNotice(false);
    ws.clearSaveError();
    const activeSaveKey = ui.saveSecurityKey;
    const remaining = toRequestItems(items.filter((entry) => entry.id !== itemId));
    const res = await ws.saveWishlist({ visibility, items: remaining });
    if (!ui.isSaveLive(activeSaveKey)) return;
    if (res.ok) {
      ui.setEditorMode((prev) => (prev?.kind === 'edit' && prev.itemId === itemId ? null : prev));
      ui.setSavedNotice(true);
    }
  };

  return {
    visibility,
    items,
    savedNotice: ui.savedNotice,
    editorMode: ui.editorMode,
    retryRevision: ui.retryRevision,
    retryPendingFiles: ui.retryPendingFiles,
    uploadProgress: ui.uploadProgress,
    photoUploadErrorKey: ui.photoUploadErrorKey,
    galleryTarget: ui.galleryTarget,
    setGalleryTarget: ui.setGalleryTarget,
    saveSecurityKey: ui.saveSecurityKey,
    updateEditorMode,
    changeVisibility,
    submitItem,
    removeItem,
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

function MyWishlistEditorPanel(p: {
  readonly group: GroupDetail;
  readonly ws: GroupWishlistsState;
  readonly actions: ReturnType<typeof useMyWishlistActions>;
  readonly editingItem: WishlistItem | null;
  readonly editorKey: string;
  readonly ownerUid: string;
  readonly locked: boolean;
  readonly locale: Locale;
  readonly t: TranslateFn;
}): ReactElement | null {
  const { group, ws, actions, editingItem, editorKey, ownerUid, locked, locale, t } = p;
  if (actions.editorMode === null) return null;
  return (
    <WishlistItemEditor
      key={editorKey}
      mode={actions.editorMode.kind}
      initialItem={editingItem}
      initialPhotos={editingItem?.photos ?? []}
      initialPendingFiles={actions.retryPendingFiles}
      uploadProgress={actions.uploadProgress}
      photoUploadErrorKey={actions.photoUploadErrorKey}
      groupId={group.id}
      ownerUid={ownerUid}
      fetchPhotoBlob={ws.fetchPhotoBlob}
      photoCache={ws.photoCache}
      groupBudgetCurrency={group.budgetCurrency}
      disabled={locked}
      isSaving={ws.isSaving || actions.uploadProgress !== null}
      locale={locale}
      onSubmitWithPhotos={(submission) => {
        void actions.submitItem(submission);
      }}
      onCancel={() => actions.updateEditorMode(null)}
      t={t}
    />
  );
}

function MyWishlistBody(p: {
  readonly group: GroupDetail;
  readonly ws: GroupWishlistsState;
  readonly actions: ReturnType<typeof useMyWishlistActions>;
  readonly isArchived: boolean;
  readonly locked: boolean;
  readonly locale: Locale;
  readonly t: TranslateFn;
}): ReactElement {
  const { group, ws, actions, isArchived, locked, locale, t } = p;
  const limitReached = actions.items.length >= MAX_WISHLIST_ITEMS;
  const editItemId = actions.editorMode?.kind === 'edit' ? actions.editorMode.itemId : null;
  const editingItem =
    editItemId !== null ? (actions.items.find((entry) => entry.id === editItemId) ?? null) : null;
  const editorKey = editItemId !== null ? `edit-${editItemId}-${actions.retryRevision}` : 'add';
  const showEditor =
    !isArchived &&
    actions.editorMode !== null &&
    (actions.editorMode.kind === 'add' || editingItem !== null);
  const ownerUid = ws.ownWishlist?.ownerUid ?? group.currentUser.uid;
  return (
    <>
      <VisibilityFieldset
        visibility={actions.visibility}
        disabled={locked}
        onChange={(next) => {
          void actions.changeVisibility(next);
        }}
        t={t}
      />
      {actions.items.length === 0 && !showEditor && (
        <div className="space-y-1 rounded-xl border border-dashed border-emerald-200 bg-emerald-50/30 p-4 text-center">
          <p className="text-sm font-semibold text-stone-800">{t('wishlists.emptyOwnTitle')}</p>
          <p className="text-xs text-stone-600">{t('wishlists.emptyOwnBody')}</p>
        </div>
      )}
      {actions.items.length > 0 && (
        <WishlistItemList
          items={actions.items}
          groupBudgetCurrency={group.budgetCurrency}
          locale={locale}
          groupId={group.id}
          ownerUid={ownerUid}
          fetchPhotoBlob={ws.fetchPhotoBlob}
          photoCache={ws.photoCache}
          onOpenPhotoGallery={(item, photoIndex) =>
            actions.setGalleryTarget({
              securityKey: actions.saveSecurityKey,
              itemId: item.id,
              initialIndex: photoIndex,
            })
          }
          editable={!isArchived}
          disabled={locked}
          onEdit={(itemId) => actions.updateEditorMode({ kind: 'edit', itemId })}
          onRemove={(itemId) => {
            void actions.removeItem(itemId);
          }}
          t={t}
        />
      )}
      {limitReached && !isArchived && (
        <p className="text-xs font-medium text-amber-900">
          {t('wishlists.limitReachedNotice', { max: MAX_WISHLIST_ITEMS })}
        </p>
      )}
      {showEditor && (
        <MyWishlistEditorPanel
          group={group}
          ws={ws}
          actions={actions}
          editingItem={editingItem}
          editorKey={editorKey}
          ownerUid={ownerUid}
          locked={locked}
          locale={locale}
          t={t}
        />
      )}
      {!isArchived && (
        <WishlistActionBar
          saveErrorKey={ws.saveErrorKey}
          savedNotice={actions.savedNotice}
          isSaving={ws.isSaving || actions.uploadProgress !== null}
          controlsLocked={locked}
          editorOpen={showEditor}
          limitReached={limitReached}
          onOpenAdd={() => actions.updateEditorMode({ kind: 'add' })}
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
  const actions = useMyWishlistActions(group, ws);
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
  const locked =
    isArchived || ws.isSaving || actions.uploadProgress !== null || ws.status !== 'ready';
  const activeGalleryItem =
    actions.galleryTarget !== null && actions.galleryTarget.securityKey === actions.saveSecurityKey
      ? (actions.items.find((entry) => entry.id === actions.galleryTarget?.itemId) ?? null)
      : null;
  const galleryOwnerUid = ws.ownWishlist?.ownerUid ?? group.currentUser.uid;
  return (
    <section data-testid="my-wishlist-card" className="ui-card flex h-full min-w-0 flex-col gap-4">
      <WishlistCardHeader
        itemCount={actions.items.length}
        updatedAt={ws.ownWishlist?.updatedAt}
        locale={locale}
        t={t}
      />
      {isArchived && (
        <p role="status" className={WARN}>
          {t('wishlists.archivedReadOnlyNotice')}
        </p>
      )}
      {(ws.status === 'loading' || ws.status === 'idle') && !ws.ownWishlist && (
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
          actions={actions}
          isArchived={isArchived}
          locked={locked}
          locale={locale}
          t={t}
        />
      )}
      {activeGalleryItem && activeGalleryItem.photos.length > 0 && actions.galleryTarget && (
        <WishlistPhotoGalleryModal
          open={true}
          groupId={group.id}
          ownerUid={galleryOwnerUid}
          itemTitle={activeGalleryItem.title}
          photos={activeGalleryItem.photos}
          initialIndex={actions.galleryTarget.initialIndex}
          fetchPhotoBlob={ws.fetchPhotoBlob}
          photoCache={ws.photoCache}
          onClose={() => actions.setGalleryTarget(null)}
          t={t}
        />
      )}
    </section>
  );
}
