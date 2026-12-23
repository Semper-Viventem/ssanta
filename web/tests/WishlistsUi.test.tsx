import * as S from '@ssanta/shared';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createWebI18n } from '../src/adapters/i18n';
import { formatWishlistPrice } from '../src/state/formatters';
import type {
  GroupWishlistsState,
  SaveWishlistWithPhotosParams,
  SaveWishlistWithPhotosResult,
  WishlistSaveResult,
} from '../src/state/use-group-wishlists';
import { WishlistPhotoCache } from '../src/state/wishlist-photo-cache';
import { GroupWishlistsCard } from '../src/ui/GroupWishlistsCard';
import { MyWishlistCard } from '../src/ui/MyWishlistCard';
import { WishlistItemEditor } from '../src/ui/WishlistItemEditor';
import { WishlistItemList } from '../src/ui/WishlistItemList';
import type { TranslateFn } from '../src/ui/types';

const en = S.I18N_RESOURCES.en.translation;
const i18n = createWebI18n('en');
const tr: TranslateFn = (k, p) => (p ? i18n.t(k, p) : i18n.t(k));
const TS = '2026-12-14T14:00:00.000Z';

const BASE_GROUP: S.GroupDetail = {
  id: 'g1',
  name: 'North Pole',
  description: null,
  status: 'DRAWN',
  preArchiveStatus: null,
  budgetAmount: 50,
  budgetCurrency: 'USD',
  exchangeDate: '2026-12-25',
  createdAt: TS,
  updatedAt: TS,
  currentUser: { uid: 'u1', role: 'MEMBER', isParticipating: true },
  members: [],
  participatingCount: 4,
  activeDrawRound: { drawId: 'd1', roundNumber: 1, drawnAt: TS },
  invite: null,
  wishlistReminder: null,
};

function parseSavedWishlist(
  input: S.PutMyWishlistRequestInput,
  prev?: S.OwnWishlist | null,
): S.OwnWishlist {
  const parsed = S.PutMyWishlistRequestSchema.parse(input);
  const prevById = new Map((prev?.items ?? []).map((item) => [item.id, item]));
  return {
    ownerUid: 'u1',
    visibility: parsed.visibility,
    items: parsed.items.map((item, idx) => {
      const existing = item.id ? prevById.get(item.id) : undefined;
      const existingPhotos = existing?.photos ?? [];
      const photos =
        item.photoIds !== undefined
          ? item.photoIds
              .map((pid) => existingPhotos.find((ph) => ph.id === pid))
              .filter((ph): ph is S.WishlistItemPhoto => ph !== undefined)
          : existingPhotos;
      return {
        id: item.id ?? `srv-${idx}`,
        title: item.title,
        url: item.url,
        notes: item.notes,
        approxPrice: item.approxPrice,
        currency: item.currency,
        photos,
      };
    }),
    updatedAt: TS,
  };
}

const mkState = (o?: Partial<GroupWishlistsState>): GroupWishlistsState => ({
  status: 'ready',
  ownWishlist: null,
  otherWishlists: [],
  isSaving: false,
  errorKey: null,
  saveErrorKey: null,
  saveWishlist: vi.fn(async (input: S.PutMyWishlistRequestInput) => ({
    ok: true as const,
    wishlist: parseSavedWishlist(input),
  })),
  saveWishlistWithPhotoUploads: vi.fn(),
  uploadItemPhoto: vi.fn(),
  deleteItemPhoto: vi.fn(),
  fetchPhotoBlob: vi.fn(),
  photoCache: new WishlistPhotoCache(),
  clearSaveError: vi.fn(),
  reload: vi.fn(),
  ...o,
});

const mkItemInput = (id: string, title: string): S.WishlistItemInput => ({
  id,
  title,
  url: null,
  notes: null,
  approxPrice: null,
  currency: null,
});
const mkItem = (id: string, title: string): S.WishlistItem => ({
  id,
  title,
  url: null,
  notes: null,
  approxPrice: null,
  currency: null,
  photos: [],
});
const mkWishlist = (v: S.WishlistVisibility, items: readonly S.WishlistItem[]): S.OwnWishlist => ({
  ownerUid: 'u1',
  visibility: v,
  items: [...items],
  updatedAt: TS,
});
const cardEl = (group: S.GroupDetail, ws: GroupWishlistsState) => (
  <MyWishlistCard group={group} wishlistsState={ws} locale="en" t={tr} />
);
const radio = (card: HTMLElement, label: string) => within(card).getByLabelText(new RegExp(label));

function mkDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

type StatefulUploadHandler = (
  itemId: string,
  file: File,
  currentWishlist: S.OwnWishlist,
) => Promise<
  | { readonly ok: true; readonly wishlist: S.OwnWishlist }
  | { readonly ok: false; readonly errorKey: S.I18nMessageKey }
>;

async function runStatefulPhotoBatch(
  params: SaveWishlistWithPhotosParams,
  deps: {
    readonly getCurrent: () => S.OwnWishlist | null;
    readonly saveSpy: (input: S.PutMyWishlistRequestInput) => Promise<WishlistSaveResult>;
    readonly onUploadPhoto?: StatefulUploadHandler | undefined;
    readonly applyWishlist: (w: S.OwnWishlist) => void;
    readonly setIsSaving: (v: boolean) => void;
    readonly setSaveErrorKey: (k: S.I18nMessageKey | null) => void;
  },
): Promise<SaveWishlistWithPhotosResult> {
  deps.setIsSaving(true);
  deps.setSaveErrorKey(null);
  const priorIds = new Set((deps.getCurrent()?.items ?? []).map((item) => item.id));
  const res = await deps.saveSpy(params.input);
  if (!res.ok) {
    deps.setIsSaving(false);
    deps.setSaveErrorKey(res.errorKey);
    return { ok: false, stage: 'save', errorKey: res.errorKey };
  }
  let latest = res.wishlist;
  deps.applyWishlist(latest);
  const itemId =
    params.targetItemId ?? latest.items.find((item) => !priorIds.has(item.id))?.id ?? null;
  if (params.pendingFiles.length === 0 || itemId === null) {
    deps.setIsSaving(false);
    return { ok: true, wishlist: latest, itemId };
  }
  try {
    for (let i = 0; i < params.pendingFiles.length; i += 1) {
      const file = params.pendingFiles[i]!;
      params.onProgress?.({ current: i + 1, total: params.pendingFiles.length });
      const up = deps.onUploadPhoto
        ? await deps.onUploadPhoto(itemId, file, latest)
        : { ok: true as const, wishlist: latest };
      if (!up.ok) {
        return {
          ok: false,
          stage: 'upload',
          wishlist: latest,
          itemId,
          failedIndex: i,
          errorKey: up.errorKey,
        };
      }
      latest = up.wishlist;
      deps.applyWishlist(latest);
    }
    return { ok: true, wishlist: latest, itemId };
  } finally {
    params.onProgress?.(null);
    deps.setIsSaving(false);
  }
}

function renderStatefulCard(opts?: {
  readonly group?: S.GroupDetail;
  readonly initialWishlist?: S.OwnWishlist | null;
  readonly strict?: boolean;
  readonly onSave?: (input: S.PutMyWishlistRequestInput) => Promise<WishlistSaveResult>;
  readonly onUploadPhoto?: StatefulUploadHandler;
  readonly fetchPhotoBlob?: GroupWishlistsState['fetchPhotoBlob'];
}) {
  const group = opts?.group ?? BASE_GROUP;
  let currentRef: S.OwnWishlist | null = opts?.initialWishlist ?? null;
  const saveSpy = vi.fn(
    opts?.onSave ??
      (async (input: S.PutMyWishlistRequestInput): Promise<WishlistSaveResult> => ({
        ok: true,
        wishlist: parseSavedWishlist(input, currentRef),
      })),
  );
  const fetchPhotoBlob =
    opts?.fetchPhotoBlob ?? vi.fn(async () => new Blob(['webp'], { type: 'image/webp' }));
  const photoCache = new WishlistPhotoCache();
  function Harness(): ReactElement {
    const [ownWishlist, setOwnWishlist] = useState<S.OwnWishlist | null>(
      opts?.initialWishlist ?? null,
    );
    const [isSaving, setIsSaving] = useState(false);
    const [saveErrorKey, setSaveErrorKey] = useState<S.I18nMessageKey | null>(null);
    const applyWishlist = (w: S.OwnWishlist): void => {
      currentRef = w;
      setOwnWishlist(w);
    };
    const ws = mkState({
      ownWishlist,
      isSaving,
      saveErrorKey,
      fetchPhotoBlob,
      photoCache,
      saveWishlist: async (input) => {
        setIsSaving(true);
        setSaveErrorKey(null);
        const res = await saveSpy(input);
        setIsSaving(false);
        if (res.ok) applyWishlist(res.wishlist);
        else setSaveErrorKey(res.errorKey);
        return res;
      },
      saveWishlistWithPhotoUploads: (params) =>
        runStatefulPhotoBatch(params, {
          getCurrent: () => currentRef,
          saveSpy,
          onUploadPhoto: opts?.onUploadPhoto,
          applyWishlist,
          setIsSaving,
          setSaveErrorKey,
        }),
      clearSaveError: () => setSaveErrorKey(null),
    });
    return cardEl(group, ws);
  }
  const rendered = render(<Harness />, opts?.strict ? { wrapper: StrictMode } : undefined);
  return { ...rendered, saveSpy, fetchPhotoBlob, photoCache };
}

describe('WishlistItemList & WishlistItemEditor', () => {
  it('renders safe http/https links, suppresses unsafe URLs, formats prices, and has zero claim controls', () => {
    const items = [
      {
        id: 'i1',
        title: 'Ceramic Mug',
        url: 'https://shop.example/mug',
        notes: 'Forest green',
        approxPrice: 24,
        currency: null,
      },
      {
        id: 'i2',
        title: 'Unsafe Link Item',
        url: 'javascript:alert(1)',
        notes: null,
        approxPrice: 15,
        currency: 'EUR',
      },
    ];
    render(<WishlistItemList items={items} groupBudgetCurrency="USD" locale="en" t={tr} />);
    expect(screen.getByText('Ceramic Mug')).toBeInTheDocument();
    expect(screen.getByText('Forest green')).toBeInTheDocument();
    expect(screen.getByText(formatWishlistPrice(24, null, 'USD', 'en')!)).toBeInTheDocument();
    expect(screen.getByText(formatWishlistPrice(15, 'EUR', 'USD', 'en')!)).toBeInTheDocument();

    const links = screen.getAllByRole('link', { name: en.wishlists.openLinkLabel });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', 'https://shop.example/mug');
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('validates title, unsafe URL, currency-without-price, submits normalized item, and reflects isSaving', async () => {
    const u = userEvent.setup();
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    const { rerender } = render(
      <WishlistItemEditor
        mode="add"
        groupBudgetCurrency="USD"
        disabled={false}
        locale="en"
        onSubmit={onSubmit}
        onCancel={onCancel}
        t={tr}
      />,
    );
    await u.click(screen.getByRole('button', { name: en.wishlists.addItemConfirm }));
    expect(screen.getByText(en.errors.wishlistItemTitleInvalid)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    await u.type(screen.getByLabelText(en.wishlists.itemTitleLabel), 'Wool Scarf');
    await u.type(screen.getByLabelText(en.wishlists.itemUrlLabel), 'javascript:alert(1)');
    await u.selectOptions(screen.getByLabelText(en.wishlists.itemCurrencyLabel), 'EUR');
    await u.click(screen.getByRole('button', { name: en.wishlists.addItemConfirm }));
    expect(screen.getByText(en.errors.wishlistItemUrlInvalid)).toBeInTheDocument();
    expect(screen.getByText(en.errors.wishlistItemPriceCurrencyInvalid)).toBeInTheDocument();

    await u.clear(screen.getByLabelText(en.wishlists.itemUrlLabel));
    await u.type(screen.getByLabelText(en.wishlists.itemUrlLabel), 'https://shop.example/scarf');
    await u.type(screen.getByLabelText(en.wishlists.itemPriceLabel), '32.50');
    expect(screen.queryByText(en.errors.wishlistItemPriceCurrencyInvalid)).toBeNull();
    await u.click(screen.getByRole('button', { name: en.wishlists.addItemConfirm }));
    expect(onSubmit).toHaveBeenCalledWith({
      title: 'Wool Scarf',
      url: 'https://shop.example/scarf',
      notes: null,
      approxPrice: 32.5,
      currency: 'EUR',
    });

    rerender(
      <WishlistItemEditor
        mode="edit"
        groupBudgetCurrency="USD"
        disabled={true}
        isSaving={true}
        locale="en"
        onSubmit={onSubmit}
        onCancel={onCancel}
        t={tr}
      />,
    );
    expect(screen.getByRole('button', { name: en.wishlists.savingButton })).toBeDisabled();
    fireEvent.submit(screen.getByTestId('wishlist-item-editor'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe('MyWishlistCard auto-save & default visibility', () => {
  it('defaults to EVERYONE first, keeps pre-first-item toggle local, and auto-saves add/edit/visibility/remove without Save button', async () => {
    const u = userEvent.setup();
    const { saveSpy } = renderStatefulCard();
    const card = screen.getByTestId('my-wishlist-card');

    expect(within(card).queryByRole('button', { name: /save wishlist/i })).toBeNull();
    const actionBar = within(card).getByTestId('wishlist-action-bar');
    expect(actionBar).not.toHaveClass('mt-auto');
    expect(actionBar.previousElementSibling).toHaveTextContent(en.wishlists.emptyOwnTitle);
    const radios = within(card).getAllByRole('radio');
    expect(radios.map((el) => el.getAttribute('value'))).toEqual(['EVERYONE', 'SANTA_ONLY']);
    expect(radios[0]).toBeChecked();

    await u.click(within(card).getByLabelText(new RegExp(en.wishlists.visibilitySantaOnly)));
    expect(radios[1]).toBeChecked();
    expect(saveSpy).not.toHaveBeenCalled();

    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemButton }));
    await u.type(within(card).getByLabelText(en.wishlists.itemTitleLabel), 'Tea Sampler');
    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemConfirm }));

    expect(saveSpy).toHaveBeenNthCalledWith(1, {
      visibility: 'SANTA_ONLY',
      items: [{ title: 'Tea Sampler', url: null, notes: null, approxPrice: null, currency: null }],
    });
    expect(await within(card).findByText('Tea Sampler')).toBeInTheDocument();
    expect(within(card).getByText(en.wishlists.savedNotice)).toBeInTheDocument();

    await u.click(within(card).getByRole('button', { name: en.wishlists.editItemButton }));
    const titleInput = within(card).getByLabelText(en.wishlists.itemTitleLabel);
    await u.clear(titleInput);
    await u.type(titleInput, 'Oolong Tea Sampler');
    await u.click(within(card).getByRole('button', { name: en.wishlists.updateItemConfirm }));

    expect(saveSpy).toHaveBeenNthCalledWith(2, {
      visibility: 'SANTA_ONLY',
      items: [{ ...mkItemInput('srv-0', 'Oolong Tea Sampler'), photoIds: [] }],
    });
    expect(await within(card).findByText('Oolong Tea Sampler')).toBeInTheDocument();

    await u.click(radio(card, en.wishlists.visibilityEveryone));
    expect(saveSpy).toHaveBeenNthCalledWith(3, {
      visibility: 'EVERYONE',
      items: [mkItemInput('srv-0', 'Oolong Tea Sampler')],
    });
    expect(await within(card).findByText(en.wishlists.savedNotice)).toBeInTheDocument();

    await u.click(within(card).getByRole('button', { name: en.wishlists.removeItemButton }));
    expect(saveSpy).toHaveBeenNthCalledWith(4, { visibility: 'EVERYONE', items: [] });
    await waitFor(() => expect(within(card).queryByText('Oolong Tea Sampler')).toBeNull());
    expect(within(card).getByText(en.wishlists.savedNotice)).toBeInTheDocument();
  });
});

describe('MyWishlistCard failure recovery & read-only states', () => {
  it('keeps editor open on failed add/edit, reverts radio on failed visibility save, and preserves items on failed remove', async () => {
    const u = userEvent.setup();
    const { saveSpy } = renderStatefulCard({
      initialWishlist: mkWishlist('EVERYONE', [mkItem('srv-0', 'Existing Mug')]),
      onSave: async () => ({ ok: false, errorKey: 'errors.groupArchived' }),
    });
    const card = screen.getByTestId('my-wishlist-card');

    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemButton }));
    await u.type(within(card).getByLabelText(en.wishlists.itemTitleLabel), 'Unsaved Kettle');
    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemConfirm }));
    expect(within(card).getByTestId('wishlist-item-editor')).toBeInTheDocument();
    expect(within(card).getByLabelText(en.wishlists.itemTitleLabel)).toHaveValue('Unsaved Kettle');
    expect(within(card).getByRole('alert')).toHaveTextContent(en.errors.groupArchived);
    await u.click(within(card).getByRole('button', { name: en.common.cancel }));

    await u.click(within(card).getByRole('button', { name: en.wishlists.editItemButton }));
    const editTitle = within(card).getByLabelText(en.wishlists.itemTitleLabel);
    await u.clear(editTitle);
    await u.type(editTitle, 'Edited Mug Draft');
    await u.click(within(card).getByRole('button', { name: en.wishlists.updateItemConfirm }));
    expect(within(card).getByTestId('wishlist-item-editor')).toBeInTheDocument();
    expect(within(card).getByLabelText(en.wishlists.itemTitleLabel)).toHaveValue(
      'Edited Mug Draft',
    );
    expect(within(card).getByRole('alert')).toHaveTextContent(en.errors.groupArchived);
    await u.click(within(card).getByRole('button', { name: en.common.cancel }));

    await u.click(within(card).getByLabelText(new RegExp(en.wishlists.visibilitySantaOnly)));
    expect(within(card).getByLabelText(new RegExp(en.wishlists.visibilityEveryone))).toBeChecked();
    expect(within(card).getByRole('alert')).toHaveTextContent(en.errors.groupArchived);

    await u.click(within(card).getByRole('button', { name: en.wishlists.removeItemButton }));
    expect(within(card).getByText('Existing Mug')).toBeInTheDocument();
    expect(within(card).getByRole('alert')).toHaveTextContent(en.errors.groupArchived);
    expect(saveSpy).toHaveBeenCalledTimes(4);
  });

  it('hides editor for non-participating Admin (A-6), renders ARCHIVED read-only, and shows inline saving status', () => {
    const orgGroup: S.GroupDetail = {
      ...BASE_GROUP,
      currentUser: { uid: 'u1', role: 'ADMIN', isParticipating: false },
    };
    const { rerender } = render(
      <MyWishlistCard group={orgGroup} wishlistsState={mkState()} locale="en" t={tr} />,
    );
    expect(screen.getByTestId('my-wishlist-non-participating')).toHaveTextContent(
      en.wishlists.nonParticipatingNotice,
    );
    expect(screen.queryByRole('button', { name: /save wishlist/i })).toBeNull();

    rerender(
      <MyWishlistCard
        group={BASE_GROUP}
        wishlistsState={mkState({ isSaving: true })}
        locale="en"
        t={tr}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(en.wishlists.savingButton);

    const archGroup: S.GroupDetail = {
      ...BASE_GROUP,
      status: 'ARCHIVED',
      preArchiveStatus: 'DRAWN',
    };
    rerender(<MyWishlistCard group={archGroup} wishlistsState={mkState()} locale="en" t={tr} />);
    expect(screen.getByText(en.wishlists.archivedReadOnlyNotice)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save wishlist/i })).toBeNull();
    expect(screen.queryByRole('button', { name: en.wishlists.addItemButton })).toBeNull();
  });
});

describe('MyWishlistCard idle lock & stable edit keys (M-1, M-2)', () => {
  it('locks controls and shows loading state while wishlistsState.status is idle (M-1)', () => {
    const ws = mkState({ status: 'idle', ownWishlist: null });
    render(<MyWishlistCard group={BASE_GROUP} wishlistsState={ws} locale="en" t={tr} />);
    const card = screen.getByTestId('my-wishlist-card');
    expect(within(card).getByText(en.wishlists.loading)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: en.wishlists.addItemButton })).toBeDisabled();
    expect(within(card).queryByRole('button', { name: /save wishlist/i })).toBeNull();
    expect(within(card).getByLabelText(new RegExp(en.wishlists.visibilityEveryone))).toBeDisabled();
  });

  it('keeps editing item 2 intact when removing item 0 and omits ids on newly added items (M-2)', async () => {
    const u = userEvent.setup();
    const ownWishlist: S.OwnWishlist = {
      ownerUid: 'u1',
      visibility: 'SANTA_ONLY',
      items: [
        {
          id: 'srv-0',
          title: 'Item Zero',
          url: null,
          notes: null,
          approxPrice: null,
          currency: null,
          photos: [],
        },
        {
          id: 'srv-1',
          title: 'Item One',
          url: null,
          notes: null,
          approxPrice: null,
          currency: null,
          photos: [],
        },
        {
          id: 'srv-2',
          title: 'Item Two',
          url: null,
          notes: null,
          approxPrice: null,
          currency: null,
          photos: [],
        },
      ],
      updatedAt: TS,
    };
    const { saveSpy } = renderStatefulCard({ initialWishlist: ownWishlist });
    const card = screen.getByTestId('my-wishlist-card');

    const editBtns = within(card).getAllByRole('button', { name: en.wishlists.editItemButton });
    await u.click(editBtns[2]!);
    const titleInput = within(card).getByLabelText(en.wishlists.itemTitleLabel);
    expect(titleInput).toHaveValue('Item Two');
    await u.clear(titleInput);
    await u.type(titleInput, 'Item Two Updated');

    const removeBtns = within(card).getAllByRole('button', { name: en.wishlists.removeItemButton });
    await u.click(removeBtns[0]!);
    await waitFor(() => expect(within(card).queryByText('Item Zero')).toBeNull());
    expect(within(card).getByLabelText(en.wishlists.itemTitleLabel)).toHaveValue(
      'Item Two Updated',
    );

    await u.click(within(card).getByRole('button', { name: en.wishlists.updateItemConfirm }));
    expect(await within(card).findByText('Item One')).toBeInTheDocument();
    expect(within(card).getByText('Item Two Updated')).toBeInTheDocument();

    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemButton }));
    await u.type(within(card).getByLabelText(en.wishlists.itemTitleLabel), 'Brand New');
    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemConfirm }));

    expect(saveSpy).toHaveBeenLastCalledWith({
      visibility: 'SANTA_ONLY',
      items: [
        {
          id: 'srv-1',
          title: 'Item One',
          url: null,
          notes: null,
          approxPrice: null,
          currency: null,
        },
        {
          id: 'srv-2',
          title: 'Item Two Updated',
          url: null,
          notes: null,
          approxPrice: null,
          currency: null,
        },
        { title: 'Brand New', url: null, notes: null, approxPrice: null, currency: null },
      ],
    });
  });
});

describe('MyWishlistCard Admin participation toggle reset (M-3)', () => {
  it('resets open editor on isParticipating toggle and hydrates preserved server wishlist on re-opt-in (M-3)', async () => {
    const u = userEvent.setup();
    const serverWishlist: S.OwnWishlist = {
      ownerUid: 'u1',
      visibility: 'EVERYONE',
      items: [
        {
          id: 'srv-a',
          title: 'Preserved Mug',
          url: null,
          notes: null,
          approxPrice: 12,
          currency: 'USD',
          photos: [],
        },
      ],
      updatedAt: TS,
    };
    const partAdmin: S.GroupDetail = {
      ...BASE_GROUP,
      currentUser: { uid: 'u1', role: 'ADMIN', isParticipating: true },
    };
    const nonPartAdmin: S.GroupDetail = {
      ...BASE_GROUP,
      currentUser: { uid: 'u1', role: 'ADMIN', isParticipating: false },
    };

    const { rerender } = render(
      <MyWishlistCard
        group={partAdmin}
        wishlistsState={mkState({ ownWishlist: serverWishlist })}
        locale="en"
        t={tr}
      />,
    );
    const card = screen.getByTestId('my-wishlist-card');
    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemButton }));
    await u.type(within(card).getByLabelText(en.wishlists.itemTitleLabel), 'Unsaved Draft');
    expect(within(card).getByTestId('wishlist-item-editor')).toBeInTheDocument();

    rerender(
      <MyWishlistCard
        group={nonPartAdmin}
        wishlistsState={mkState({ status: 'ready', ownWishlist: null })}
        locale="en"
        t={tr}
      />,
    );
    expect(screen.getByTestId('my-wishlist-non-participating')).toBeInTheDocument();

    rerender(
      <MyWishlistCard
        group={partAdmin}
        wishlistsState={mkState({ status: 'loading', ownWishlist: null })}
        locale="en"
        t={tr}
      />,
    );
    rerender(
      <MyWishlistCard
        group={partAdmin}
        wishlistsState={mkState({ status: 'ready', ownWishlist: serverWishlist })}
        locale="en"
        t={tr}
      />,
    );
    const reCard = screen.getByTestId('my-wishlist-card');
    expect(within(reCard).queryByTestId('wishlist-item-editor')).toBeNull();
    expect(within(reCard).getByText('Preserved Mug')).toBeInTheDocument();
    expect(
      within(reCard).getByLabelText(new RegExp(en.wishlists.visibilityEveryone)),
    ).toBeChecked();
  });
});

describe('MyWishlistCard stale edit & visibility race guards (M-1, M-2)', () => {
  it('clears stale editorMode when edited item disappears on reload and keeps Add item + empty state accessible', async () => {
    const u = userEvent.setup();
    const withItem = mkWishlist('EVERYONE', [mkItem('srv-0', 'Vanishing Mug')]);
    const { rerender } = render(cardEl(BASE_GROUP, mkState({ ownWishlist: withItem })));
    const card = screen.getByTestId('my-wishlist-card');
    await u.click(within(card).getByRole('button', { name: en.wishlists.editItemButton }));
    expect(within(card).getByTestId('wishlist-item-editor')).toBeInTheDocument();

    rerender(cardEl(BASE_GROUP, mkState({ ownWishlist: mkWishlist('EVERYONE', []) })));
    expect(within(card).queryByTestId('wishlist-item-editor')).toBeNull();
    expect(within(card).getByText(en.wishlists.emptyOwnTitle)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: en.wishlists.addItemButton })).toBeEnabled();

    rerender(cardEl(BASE_GROUP, mkState({ ownWishlist: withItem })));
    expect(within(card).queryByTestId('wishlist-item-editor')).toBeNull();
  });

  it('resets savingVisibility on REDRAW_REQUIRED/ARCHIVED and blocks stale PUT from clobbering newer state', async () => {
    const u = userEvent.setup();
    const wl = mkWishlist('EVERYONE', [mkItem('srv-0', 'Mug')]);
    const d1 = mkDeferred<WishlistSaveResult>();
    const d2 = mkDeferred<WishlistSaveResult>();
    const { rerender } = render(
      cardEl(BASE_GROUP, mkState({ ownWishlist: wl, saveWishlist: vi.fn(() => d1.promise) })),
    );
    const card = screen.getByTestId('my-wishlist-card');
    await u.click(radio(card, en.wishlists.visibilitySantaOnly));
    expect(radio(card, en.wishlists.visibilitySantaOnly)).toBeChecked();

    const redraw: S.GroupDetail = {
      ...BASE_GROUP,
      status: 'REDRAW_REQUIRED',
      activeDrawRound: null,
    };
    rerender(cardEl(redraw, mkState({ ownWishlist: wl, saveWishlist: vi.fn(() => d2.promise) })));
    expect(radio(card, en.wishlists.visibilityEveryone)).toBeChecked();

    await u.click(radio(card, en.wishlists.visibilitySantaOnly));
    await act(async () => {
      d1.resolve({ ok: true, wishlist: mkWishlist('SANTA_ONLY', wl.items) });
      await Promise.resolve();
    });
    expect(radio(card, en.wishlists.visibilitySantaOnly)).toBeChecked();
    expect(within(card).queryByText(en.wishlists.savedNotice)).toBeNull();

    const arch: S.GroupDetail = {
      ...redraw,
      status: 'ARCHIVED',
      preArchiveStatus: 'REDRAW_REQUIRED',
    };
    rerender(cardEl(arch, mkState({ ownWishlist: wl })));
    expect(radio(card, en.wishlists.visibilityEveryone)).toBeChecked();
    await act(async () => {
      d2.resolve({ ok: true, wishlist: mkWishlist('SANTA_ONLY', wl.items) });
      await Promise.resolve();
    });
    expect(within(card).queryByText(en.wishlists.savedNotice)).toBeNull();
  });
});

describe('MyWishlistCard open-editor toggle, 0-item toggle & StrictMode (L-2)', () => {
  it('keeps editor draft intact on visibility toggle (null + saved) and persists 0-item visibility toggle', async () => {
    const u = userEvent.setup();
    const { saveSpy, unmount } = renderStatefulCard();
    const card = screen.getByTestId('my-wishlist-card');

    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemButton }));
    await u.type(within(card).getByLabelText(en.wishlists.itemTitleLabel), 'Draft Book');
    await u.click(radio(card, en.wishlists.visibilitySantaOnly));
    expect(saveSpy).not.toHaveBeenCalled();
    expect(within(card).getByLabelText(en.wishlists.itemTitleLabel)).toHaveValue('Draft Book');
    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemConfirm }));
    expect(saveSpy).toHaveBeenNthCalledWith(1, {
      visibility: 'SANTA_ONLY',
      items: [{ title: 'Draft Book', url: null, notes: null, approxPrice: null, currency: null }],
    });

    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemButton }));
    await u.type(within(card).getByLabelText(en.wishlists.itemTitleLabel), 'Second Draft');
    await u.click(radio(card, en.wishlists.visibilityEveryone));
    expect(await within(card).findByText(en.wishlists.savedNotice)).toBeInTheDocument();
    expect(within(card).getByLabelText(en.wishlists.itemTitleLabel)).toHaveValue('Second Draft');
    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemConfirm }));
    expect(saveSpy).toHaveBeenLastCalledWith({
      visibility: 'EVERYONE',
      items: [
        mkItemInput('srv-0', 'Draft Book'),
        { title: 'Second Draft', url: null, notes: null, approxPrice: null, currency: null },
      ],
    });
    unmount();

    const empty = renderStatefulCard({ initialWishlist: mkWishlist('EVERYONE', []) });
    const emptyCard = screen.getByTestId('my-wishlist-card');
    await u.click(radio(emptyCard, en.wishlists.visibilitySantaOnly));
    expect(empty.saveSpy).toHaveBeenCalledWith({ visibility: 'SANTA_ONLY', items: [] });
    expect(await within(emptyCard).findByText(en.wishlists.savedNotice)).toBeInTheDocument();
  });

  it('auto-saves safely under React StrictMode remounts', async () => {
    const u = userEvent.setup();
    renderStatefulCard({ strict: true });
    const card = screen.getByTestId('my-wishlist-card');
    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemButton }));
    await u.type(within(card).getByLabelText(en.wishlists.itemTitleLabel), 'Strict Mug');
    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemConfirm }));
    expect(await within(card).findByText('Strict Mug')).toBeInTheDocument();
    expect(within(card).queryByTestId('wishlist-item-editor')).toBeNull();
    expect(within(card).getByText(en.wishlists.savedNotice)).toBeInTheDocument();
  });
});

const mkOtherWishlist = (
  uid: string,
  displayName: string,
  opts?: {
    readonly visibility?: S.WishlistVisibility;
    readonly isAssignedGiftee?: boolean;
    readonly items?: readonly S.WishlistItem[];
  },
): S.OtherWishlist => ({
  owner: { uid, displayName, adminLabel: null, avatarUrl: null },
  visibility: opts?.visibility ?? 'EVERYONE',
  isAssignedGiftee: opts?.isAssignedGiftee ?? false,
  items: [...(opts?.items ?? [])],
  updatedAt: TS,
});

describe('GroupWishlistsCard', () => {
  it('highlights assigned giftee wishlist first alongside EVERYONE wishlists and handles empty/error', async () => {
    const u = userEvent.setup();
    const reload = vi.fn();
    const otherWishlists: readonly S.OtherWishlist[] = [
      mkOtherWishlist('u3', 'Dave', { visibility: 'EVERYONE', isAssignedGiftee: false }),
      mkOtherWishlist('u2', 'Carol', {
        visibility: 'SANTA_ONLY',
        isAssignedGiftee: true,
        items: [
          {
            id: 'i1',
            title: 'Espresso Beans',
            url: 'https://coffee.example/beans',
            notes: 'Medium roast',
            approxPrice: 18,
            currency: null,
            photos: [],
          },
        ],
      }),
    ];

    const { rerender } = render(
      <GroupWishlistsCard
        group={BASE_GROUP}
        wishlistsState={mkState({ otherWishlists })}
        locale="en"
        t={tr}
      />,
    );
    const articles = screen.getAllByRole('article');
    expect(articles.map((el) => el.getAttribute('data-owner-uid'))).toEqual(['u2', 'u3']);

    const gifteeCard = screen.getByTestId('giftee-wishlist-card');
    expect(within(gifteeCard).getByText('Carol')).toBeInTheDocument();
    expect(within(gifteeCard).getByText(en.wishlists.assignedGifteeBadge)).toBeInTheDocument();
    expect(within(gifteeCard).getByText(en.wishlists.badgeSantaOnly)).toBeInTheDocument();
    expect(within(gifteeCard).getByText('Espresso Beans')).toBeInTheDocument();

    const otherCard = screen.getByTestId('other-wishlist-card');
    expect(within(otherCard).getByText('Dave')).toBeInTheDocument();
    expect(within(otherCard).getByText(en.wishlists.badgeEveryone)).toBeInTheDocument();
    expect(within(otherCard).getByText(en.wishlists.emptyOtherItems)).toBeInTheDocument();

    rerender(
      <GroupWishlistsCard
        group={BASE_GROUP}
        wishlistsState={mkState({ status: 'error', errorKey: 'wishlists.loadError', reload })}
        locale="en"
        t={tr}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(en.wishlists.loadError);
    await u.click(screen.getByRole('button', { name: en.common.retry }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('GroupWishlistsCard collapsible behavior', () => {
  it('starts collapsed for multiple wishlists, expands and collapses cleanly, and resets on group switch', async () => {
    const u = userEvent.setup();
    const otherWishlists: readonly S.OtherWishlist[] = [
      mkOtherWishlist('u2', 'Carol', { isAssignedGiftee: true, items: [mkItem('i1', 'Mug')] }),
      mkOtherWishlist('u3', 'Dave', { items: [mkItem('i2', 'Scarf')] }),
    ];
    const { rerender } = render(
      <GroupWishlistsCard
        group={BASE_GROUP}
        wishlistsState={mkState({ otherWishlists })}
        locale="en"
        t={tr}
      />,
    );

    const container = screen.getByTestId('group-wishlists-list-container');
    expect(container).toHaveClass('max-h-[32rem]', 'overflow-clip');
    const fade = screen.getByTestId('group-wishlists-fade');
    expect(fade).toHaveAttribute('aria-hidden', 'true');
    expect(fade).toHaveClass('pointer-events-none');
    const toggleBtn = screen.getByRole('button', { name: en.wishlists.showAllButton });
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(toggleBtn).toHaveAttribute('aria-controls', container.id);

    await u.click(toggleBtn);
    expect(container).not.toHaveClass('max-h-[32rem]');
    expect(container).not.toHaveClass('overflow-clip');
    expect(screen.queryByTestId('group-wishlists-fade')).toBeNull();
    const showLessBtn = screen.getByRole('button', { name: en.wishlists.showLessButton });
    expect(showLessBtn).toHaveAttribute('aria-expanded', 'true');

    await u.click(showLessBtn);
    expect(container).toHaveClass('max-h-[32rem]', 'overflow-clip');
    expect(screen.getByTestId('group-wishlists-fade')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.wishlists.showAllButton })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    await u.click(screen.getByRole('button', { name: en.wishlists.showAllButton }));
    expect(screen.getByRole('button', { name: en.wishlists.showLessButton })).toHaveAttribute(
      'aria-expanded',
      'true',
    );

    const nextGroup: S.GroupDetail = { ...BASE_GROUP, id: 'g2', name: 'South Pole' };
    rerender(
      <GroupWishlistsCard
        group={nextGroup}
        wishlistsState={mkState({ otherWishlists })}
        locale="en"
        t={tr}
      />,
    );
    expect(screen.getByTestId('group-wishlists-list-container')).toHaveClass(
      'max-h-[32rem]',
      'overflow-clip',
    );
    expect(screen.getByTestId('group-wishlists-fade')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.wishlists.showAllButton })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });
});

describe('GroupWishlistsCard StrictMode safety', () => {
  it('toggles safely under React StrictMode double-mounts', async () => {
    const u = userEvent.setup();
    const otherWishlists: readonly S.OtherWishlist[] = [
      mkOtherWishlist('u2', 'Carol', { isAssignedGiftee: true, items: [mkItem('i1', 'Mug')] }),
      mkOtherWishlist('u3', 'Dave', { items: [mkItem('i2', 'Scarf')] }),
    ];
    render(
      <GroupWishlistsCard
        group={BASE_GROUP}
        wishlistsState={mkState({ otherWishlists })}
        locale="en"
        t={tr}
      />,
      { wrapper: StrictMode },
    );

    const container = screen.getByTestId('group-wishlists-list-container');
    expect(container).toHaveClass('max-h-[32rem]', 'overflow-clip');
    expect(screen.getByTestId('group-wishlists-fade')).toBeInTheDocument();

    await u.click(screen.getByRole('button', { name: en.wishlists.showAllButton }));
    expect(container).not.toHaveClass('max-h-[32rem]');
    expect(screen.queryByTestId('group-wishlists-fade')).toBeNull();
    expect(screen.getByRole('button', { name: en.wishlists.showLessButton })).toHaveAttribute(
      'aria-expanded',
      'true',
    );

    await u.click(screen.getByRole('button', { name: en.wishlists.showLessButton }));
    expect(container).toHaveClass('max-h-[32rem]', 'overflow-clip');
    expect(screen.getByRole('button', { name: en.wishlists.showAllButton })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });
});

describe('GroupWishlistsCard collapse thresholds & boundary checks', () => {
  it('keeps a single wishlist with exactly 4 items uncollapsed and collapses at 5 items', () => {
    const fourItems = [
      mkOtherWishlist('u2', 'Carol', {
        isAssignedGiftee: true,
        items: [
          mkItem('i1', 'Item 1'),
          mkItem('i2', 'Item 2'),
          mkItem('i3', 'Item 3'),
          mkItem('i4', 'Item 4'),
        ],
      }),
    ];
    const fiveItems = [
      mkOtherWishlist('u2', 'Carol', {
        isAssignedGiftee: true,
        items: [
          mkItem('i1', 'Item 1'),
          mkItem('i2', 'Item 2'),
          mkItem('i3', 'Item 3'),
          mkItem('i4', 'Item 4'),
          mkItem('i5', 'Item 5'),
        ],
      }),
    ];

    const { rerender } = render(
      <GroupWishlistsCard
        group={BASE_GROUP}
        wishlistsState={mkState({ otherWishlists: fourItems })}
        locale="en"
        t={tr}
      />,
    );
    const container = screen.getByTestId('group-wishlists-list-container');
    expect(container).not.toHaveClass('max-h-[32rem]');
    expect(container).not.toHaveClass('overflow-clip');
    expect(screen.queryByTestId('group-wishlists-fade')).toBeNull();
    expect(screen.queryByRole('button', { name: en.wishlists.showAllButton })).toBeNull();
    expect(screen.queryByRole('button', { name: en.wishlists.showLessButton })).toBeNull();

    rerender(
      <GroupWishlistsCard
        group={BASE_GROUP}
        wishlistsState={mkState({ otherWishlists: fiveItems })}
        locale="en"
        t={tr}
      />,
    );
    expect(container).toHaveClass('max-h-[32rem]', 'overflow-clip');
    const fade = screen.getByTestId('group-wishlists-fade');
    expect(fade).toHaveAttribute('aria-hidden', 'true');
    expect(fade).toHaveClass('pointer-events-none');
    expect(screen.getByRole('button', { name: en.wishlists.showAllButton })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });
});

interface ResizeObserverMockHarness {
  readonly instances: Array<{
    readonly observed: Element[];
    readonly disconnect: ReturnType<typeof vi.fn>;
    readonly trigger: () => void;
  }>;
  readonly restore: () => void;
}

function stubResizeObserver(): ResizeObserverMockHarness {
  const instances: ResizeObserverMockHarness['instances'] = [];
  class MockResizeObserver {
    readonly observed: Element[] = [];
    readonly disconnect = vi.fn();
    readonly #cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) {
      this.#cb = cb;
      instances.push({
        observed: this.observed,
        disconnect: this.disconnect,
        trigger: () => this.#cb([], this as unknown as ResizeObserver),
      });
    }
    observe(target: Element): void {
      this.observed.push(target);
    }
    unobserve(): void {
      // no-op
    }
  }
  vi.stubGlobal('ResizeObserver', MockResizeObserver);
  return { instances, restore: () => vi.unstubAllGlobals() };
}

describe('GroupWishlistsCard DOM overflow & ResizeObserver behavior', () => {
  it('suppresses fade and Show all when multi-wishlist DOM fits without overflowing', () => {
    const scrollSpy = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(300);
    const clientSpy = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
    try {
      const twoShortWishlists: readonly S.OtherWishlist[] = [
        mkOtherWishlist('u2', 'Carol', { isAssignedGiftee: true, items: [mkItem('i1', 'Mug')] }),
        mkOtherWishlist('u3', 'Dave', { items: [mkItem('i2', 'Scarf')] }),
      ];
      render(
        <GroupWishlistsCard
          group={BASE_GROUP}
          wishlistsState={mkState({ otherWishlists: twoShortWishlists })}
          locale="en"
          t={tr}
        />,
      );
      const container = screen.getByTestId('group-wishlists-list-container');
      expect(container).not.toHaveClass('max-h-[32rem]');
      expect(container).not.toHaveClass('overflow-clip');
      expect(screen.queryByTestId('group-wishlists-fade')).toBeNull();
      expect(screen.queryByRole('button', { name: en.wishlists.showAllButton })).toBeNull();
      expect(screen.queryByRole('button', { name: en.wishlists.showLessButton })).toBeNull();
    } finally {
      scrollSpy.mockRestore();
      clientSpy.mockRestore();
    }
  });
});

describe('GroupWishlistsCard ResizeObserver & cross-group isolation', () => {
  it('observes container and inner wrapper, hides Show less when viewport widens while expanded, and disconnects on unmount', async () => {
    const u = userEvent.setup();
    let mockedScrollHeight = 680;
    let mockedClientHeight = 512;
    const scrollSpy = vi
      .spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
      .mockImplementation(() => mockedScrollHeight);
    const clientSpy = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockImplementation(() => mockedClientHeight);
    const ro = stubResizeObserver();
    try {
      const single = [
        mkOtherWishlist('u2', 'Carol', { isAssignedGiftee: true, items: [mkItem('i1', 'Long')] }),
      ];
      const { unmount } = render(
        <GroupWishlistsCard
          group={BASE_GROUP}
          wishlistsState={mkState({ otherWishlists: single })}
          locale="en"
          t={tr}
        />,
      );
      const container = screen.getByTestId('group-wishlists-list-container');
      expect(container).toHaveClass('max-h-[32rem]', 'overflow-clip');
      expect(screen.getByTestId('group-wishlists-fade')).toBeInTheDocument();
      expect(ro.instances).toHaveLength(1);
      expect(ro.instances[0]!.observed).toEqual([container, container.firstElementChild]);

      mockedClientHeight = 680;
      await u.click(screen.getByRole('button', { name: en.wishlists.showAllButton }));
      expect(container).not.toHaveClass('max-h-[32rem]');
      expect(screen.queryByTestId('group-wishlists-fade')).toBeNull();
      expect(screen.getByRole('button', { name: en.wishlists.showLessButton })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      expect(ro.instances).toHaveLength(1);
      expect(ro.instances[0]!.disconnect).not.toHaveBeenCalled();

      mockedScrollHeight = 300;
      mockedClientHeight = 300;
      act(() => {
        ro.instances[0]!.trigger();
      });
      expect(screen.queryByRole('button', { name: en.wishlists.showLessButton })).toBeNull();
      expect(screen.queryByRole('button', { name: en.wishlists.showAllButton })).toBeNull();
      expect(screen.queryByTestId('group-wishlists-fade')).toBeNull();

      unmount();
      expect(ro.instances[0]!.disconnect).toHaveBeenCalledTimes(1);
    } finally {
      ro.restore();
      scrollSpy.mockRestore();
      clientSpy.mockRestore();
    }
  });
});

describe('GroupWishlistsCard cross-group DOM overflow isolation', () => {
  it('clears stale DOM overflow state when switching from overflowing g1 to non-overflowing g2', () => {
    let mockedScrollHeight = 680;
    let mockedClientHeight = 512;
    const scrollSpy = vi
      .spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
      .mockImplementation(() => mockedScrollHeight);
    const clientSpy = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockImplementation(() => mockedClientHeight);
    try {
      const single = [
        mkOtherWishlist('u2', 'Carol', { isAssignedGiftee: true, items: [mkItem('i1', 'Long')] }),
      ];
      const { rerender } = render(
        <GroupWishlistsCard
          group={BASE_GROUP}
          wishlistsState={mkState({ otherWishlists: single })}
          locale="en"
          t={tr}
        />,
      );
      expect(screen.getByTestId('group-wishlists-list-container')).toHaveClass(
        'max-h-[32rem]',
        'overflow-clip',
      );
      expect(screen.getByRole('button', { name: en.wishlists.showAllButton })).toBeInTheDocument();

      mockedScrollHeight = 300;
      mockedClientHeight = 300;
      const nextGroup: S.GroupDetail = { ...BASE_GROUP, id: 'g2', name: 'South Pole' };
      const g2Wishlists = [
        mkOtherWishlist('u2', 'Carol', { isAssignedGiftee: true, items: [mkItem('i1', 'Short')] }),
        mkOtherWishlist('u3', 'Dave', { items: [mkItem('i2', 'Scarf')] }),
      ];
      rerender(
        <GroupWishlistsCard
          group={nextGroup}
          wishlistsState={mkState({ otherWishlists: g2Wishlists })}
          locale="en"
          t={tr}
        />,
      );
      const container = screen.getByTestId('group-wishlists-list-container');
      expect(container).not.toHaveClass('max-h-[32rem]');
      expect(container).not.toHaveClass('overflow-clip');
      expect(screen.queryByTestId('group-wishlists-fade')).toBeNull();
      expect(screen.queryByRole('button', { name: en.wishlists.showAllButton })).toBeNull();
    } finally {
      scrollSpy.mockRestore();
      clientSpy.mockRestore();
    }
  });
});

const PHOTO_1: S.WishlistItemPhoto = {
  id: '123e4567-e89b-42d3-a456-426614174011',
  width: 1200,
  height: 900,
};
const PHOTO_2: S.WishlistItemPhoto = {
  id: '123e4567-e89b-42d3-a456-426614174012',
  width: 900,
  height: 1200,
};
const PHOTO_3: S.WishlistItemPhoto = {
  id: '123e4567-e89b-42d3-a456-426614174013',
  width: 800,
  height: 800,
};
const mkJpegFile = (name: string): File =>
  new File([new Uint8Array(8)], name, { type: 'image/jpeg' });
const appendItemPhoto = (
  wishlist: S.OwnWishlist,
  itemId: string,
  photo: S.WishlistItemPhoto,
): S.OwnWishlist => ({
  ...wishlist,
  items: wishlist.items.map((item) =>
    item.id === itemId ? { ...item, photos: [...item.photos, photo] } : item,
  ),
});

function stubBlobUrls(prefix: string): () => void {
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  let seq = 0;
  URL.createObjectURL = vi.fn(() => `blob:${prefix}-${++seq}`) as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn() as typeof URL.revokeObjectURL;
  return () => {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  };
}

describe('MyWishlistCard photo upload, lock & Add->Edit retry integration', () => {
  it('uploads photos with progress lock, hands off Add->Edit partial failure via retryRevision, and opens gallery', async () => {
    const u = userEvent.setup();
    const restoreUrls = stubBlobUrls('add-retry');
    try {
      const firstUploadGate = mkDeferred<void>();
      let failSecond = true;
      const uploadedNames: string[] = [];
      const { photoCache } = renderStatefulCard({
        onUploadPhoto: async (itemId, file, current) => {
          uploadedNames.push(file.name);
          if (file.name === 'one.jpg') {
            await firstUploadGate.promise;
            return { ok: true, wishlist: appendItemPhoto(current, itemId, PHOTO_1) };
          }
          if (file.name === 'two.jpg' && failSecond) {
            failSecond = false;
            return { ok: false, errorKey: 'errors.wishlistPhotoInvalidImage' };
          }
          return { ok: true, wishlist: appendItemPhoto(current, itemId, PHOTO_2) };
        },
      });

      const card = screen.getByTestId('my-wishlist-card');
      await u.click(within(card).getByRole('button', { name: en.wishlists.addItemButton }));
      await u.type(within(card).getByLabelText(en.wishlists.itemTitleLabel), 'Vinyl Record');
      fireEvent.change(within(card).getByTestId('wishlist-photo-input'), {
        target: { files: [mkJpegFile('one.jpg'), mkJpegFile('two.jpg')] },
      });
      await u.click(within(card).getByRole('button', { name: en.wishlists.addItemConfirm }));
      await waitFor(() =>
        expect(within(card).getByRole('status')).toHaveTextContent('Uploading photo 1 of 2...'),
      );
      expect(radio(card, en.wishlists.visibilitySantaOnly)).toBeDisabled();
      expect(within(card).getByRole('button', { name: en.common.cancel })).toBeDisabled();

      firstUploadGate.resolve();
      expect(await within(card).findByRole('alert')).toHaveTextContent(
        en.errors.wishlistPhotoInvalidImage,
      );
      expect(within(card).getByTestId('wishlist-photo-count')).toHaveTextContent('2 / 10 photos');
      expect(within(card).getByTestId(`existing-photo-${PHOTO_1.id}`)).toBeInTheDocument();
      expect(within(card).getByTestId('pending-photo-2')).toBeInTheDocument();

      await u.click(within(card).getByRole('button', { name: en.wishlists.updateItemConfirm }));
      await waitFor(() => expect(within(card).queryByTestId('wishlist-item-editor')).toBeNull());
      expect(uploadedNames).toEqual(['one.jpg', 'two.jpg', 'two.jpg']);

      await u.click(within(card).getByTestId(`wishlist-photo-thumb-${PHOTO_2.id}`));
      const dialog = screen.getByRole('dialog', { name: 'Photo gallery for Vinyl Record' });
      expect(within(dialog).getByTestId('gallery-counter')).toHaveTextContent('2 / 2');
      await u.click(within(dialog).getByRole('button', { name: en.wishlists.galleryCloseButton }));
      expect(screen.queryByRole('dialog')).toBeNull();
      photoCache.clear();
    } finally {
      restoreUrls();
    }
  });
});

describe('MyWishlistCard Edit->Edit retryRevision & archived read-only gallery', () => {
  it('remounts Edit->Edit on partial failure via retryRevision, omits photoIds on untouched siblings, and allows gallery in ARCHIVED groups', async () => {
    const u = userEvent.setup();
    const restoreUrls = stubBlobUrls('edit-retry');
    try {
      let failUpload = true;
      const { photoCache, saveSpy, unmount } = renderStatefulCard({
        initialWishlist: mkWishlist('EVERYONE', [
          { ...mkItem('i-e1', 'Coffee Grinder'), photos: [PHOTO_1] },
          { ...mkItem('i-e2', 'Untouched Kettle'), photos: [PHOTO_3] },
        ]),
        onUploadPhoto: async (itemId, _file, current) =>
          failUpload
            ? ((failUpload = false), { ok: false, errorKey: 'common.unexpectedError' })
            : { ok: true, wishlist: appendItemPhoto(current, itemId, PHOTO_2) },
      });
      const card = screen.getByTestId('my-wishlist-card');
      const editButtons = within(card).getAllByRole('button', {
        name: en.wishlists.editItemButton,
      });
      await u.click(editButtons[0]!);
      fireEvent.change(within(card).getByTestId('wishlist-photo-input'), {
        target: { files: [mkJpegFile('extra.jpg')] },
      });
      await u.click(within(card).getByRole('button', { name: en.wishlists.updateItemConfirm }));
      expect(await within(card).findByRole('alert')).toHaveTextContent(
        en.wishlists.photoPartialUploadNotice,
      );
      expect(within(card).getByTestId('pending-photo-2')).toBeInTheDocument();

      const firstSavePayload = saveSpy.mock.calls[0]?.[0];
      expect(firstSavePayload).toEqual({
        visibility: 'EVERYONE',
        items: [
          { ...mkItemInput('i-e1', 'Coffee Grinder'), photoIds: [PHOTO_1.id] },
          mkItemInput('i-e2', 'Untouched Kettle'),
        ],
      });
      expect(firstSavePayload?.items[0]?.photoIds).toEqual([PHOTO_1.id]);
      expect(firstSavePayload?.items[1]?.photoIds).toBeUndefined();
      expect('photoIds' in (firstSavePayload?.items[1] ?? {})).toBe(false);

      await u.click(within(card).getByRole('button', { name: en.wishlists.updateItemConfirm }));
      await waitFor(() => expect(within(card).queryByTestId('wishlist-item-editor')).toBeNull());
      expect(within(card).getByTestId(`wishlist-photo-thumb-${PHOTO_2.id}`)).toBeInTheDocument();
      expect(within(card).getByTestId(`wishlist-photo-thumb-${PHOTO_3.id}`)).toBeInTheDocument();
      photoCache.clear();
      unmount();

      const archCache = new WishlistPhotoCache();
      render(
        cardEl(
          { ...BASE_GROUP, status: 'ARCHIVED', preArchiveStatus: 'DRAWN' },
          mkState({
            ownWishlist: mkWishlist('EVERYONE', [
              { ...mkItem('i-arch', 'Archived Kettle'), photos: [PHOTO_1] },
            ]),
            fetchPhotoBlob: vi.fn(async () => new Blob(['webp'], { type: 'image/webp' })),
            photoCache: archCache,
          }),
        ),
      );
      expect(screen.queryByRole('button', { name: en.wishlists.editItemButton })).toBeNull();
      await u.click(screen.getByTestId(`wishlist-photo-thumb-${PHOTO_1.id}`));
      expect(
        screen.getByRole('dialog', { name: 'Photo gallery for Archived Kettle' }),
      ).toBeInTheDocument();
      archCache.clear();
    } finally {
      restoreUrls();
    }
  });
});

describe('GroupWishlistsCard photo thumbnails & portal gallery', () => {
  it('renders thumbnails on pinned giftee and other wishlists and opens portal gallery outside overflow-clip', async () => {
    const u = userEvent.setup();
    const restoreUrls = stubBlobUrls('grp');
    const cache = new WishlistPhotoCache();
    try {
      const fetchPhotoBlob = vi.fn(async () => new Blob(['webp'], { type: 'image/webp' }));
      const otherWishlists: readonly S.OtherWishlist[] = [
        mkOtherWishlist('u2', 'Carol', {
          visibility: 'SANTA_ONLY',
          isAssignedGiftee: true,
          items: [{ ...mkItem('i-giftee', 'Espresso Beans'), photos: [PHOTO_1, PHOTO_2] }],
        }),
        mkOtherWishlist('u3', 'Dave', {
          visibility: 'EVERYONE',
          items: [{ ...mkItem('i-other', 'Wool Scarf'), photos: [PHOTO_2] }],
        }),
      ];
      const ws = mkState({ otherWishlists, fetchPhotoBlob, photoCache: cache });
      const { rerender } = render(
        <GroupWishlistsCard group={BASE_GROUP} wishlistsState={ws} locale="en" t={tr} />,
      );
      const container = screen.getByTestId('group-wishlists-list-container');
      expect(container).toHaveClass('overflow-clip');

      await u.click(
        within(screen.getByTestId('giftee-wishlist-card')).getByTestId(
          `wishlist-photo-thumb-${PHOTO_1.id}`,
        ),
      );
      const dialog = screen.getByRole('dialog', { name: 'Photo gallery for Espresso Beans' });
      expect(dialog.parentElement).toBe(document.body);
      expect(container.contains(dialog)).toBe(false);
      expect(within(dialog).getByTestId('gallery-counter')).toHaveTextContent('1 / 2');

      rerender(
        <GroupWishlistsCard
          group={{ ...BASE_GROUP, id: 'g2' }}
          wishlistsState={ws}
          locale="en"
          t={tr}
        />,
      );
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      cache.clear();
      restoreUrls();
    }
  });
});

describe('Gallery target reset on group & security-context changes', () => {
  it('clears galleryTarget on g1 -> g2 -> g1 switches and security-context changes in both GroupWishlistsCard and MyWishlistCard', async () => {
    const u = userEvent.setup();
    const restoreUrls = stubBlobUrls('grp-switch');
    const cache = new WishlistPhotoCache();
    try {
      const fetchPhotoBlob = vi.fn(async () => new Blob(['webp'], { type: 'image/webp' }));
      const otherWishlists: readonly S.OtherWishlist[] = [
        mkOtherWishlist('u2', 'Carol', {
          visibility: 'SANTA_ONLY',
          isAssignedGiftee: true,
          items: [{ ...mkItem('i-giftee', 'Espresso Beans'), photos: [PHOTO_1] }],
        }),
      ];
      const ownWishlist = mkWishlist('EVERYONE', [
        { ...mkItem('i-own', 'Own Kettle'), photos: [PHOTO_2] },
      ]);
      const ws = mkState({ ownWishlist, otherWishlists, fetchPhotoBlob, photoCache: cache });

      const groupView = render(
        <GroupWishlistsCard group={BASE_GROUP} wishlistsState={ws} locale="en" t={tr} />,
      );
      await u.click(screen.getByTestId(`wishlist-photo-thumb-${PHOTO_1.id}`));
      expect(
        screen.getByRole('dialog', { name: 'Photo gallery for Espresso Beans' }),
      ).toBeInTheDocument();

      groupView.rerender(
        <GroupWishlistsCard
          group={{ ...BASE_GROUP, id: 'g2' }}
          wishlistsState={ws}
          locale="en"
          t={tr}
        />,
      );
      expect(screen.queryByRole('dialog')).toBeNull();

      groupView.rerender(
        <GroupWishlistsCard group={BASE_GROUP} wishlistsState={ws} locale="en" t={tr} />,
      );
      expect(screen.queryByRole('dialog')).toBeNull();

      await u.click(screen.getByTestId(`wishlist-photo-thumb-${PHOTO_1.id}`));
      expect(
        screen.getByRole('dialog', { name: 'Photo gallery for Espresso Beans' }),
      ).toBeInTheDocument();
      const redrawGroup: S.GroupDetail = {
        ...BASE_GROUP,
        status: 'REDRAW_REQUIRED',
        activeDrawRound: null,
      };
      groupView.rerender(
        <GroupWishlistsCard group={redrawGroup} wishlistsState={ws} locale="en" t={tr} />,
      );
      expect(screen.queryByRole('dialog')).toBeNull();
      groupView.rerender(
        <GroupWishlistsCard group={BASE_GROUP} wishlistsState={ws} locale="en" t={tr} />,
      );
      expect(screen.queryByRole('dialog')).toBeNull();
      groupView.unmount();

      const ownView = render(cardEl(BASE_GROUP, ws));
      await u.click(screen.getByTestId(`wishlist-photo-thumb-${PHOTO_2.id}`));
      expect(
        screen.getByRole('dialog', { name: 'Photo gallery for Own Kettle' }),
      ).toBeInTheDocument();

      ownView.rerender(cardEl({ ...BASE_GROUP, id: 'g2' }, ws));
      expect(screen.queryByRole('dialog')).toBeNull();

      ownView.rerender(cardEl(BASE_GROUP, ws));
      expect(screen.queryByRole('dialog')).toBeNull();

      await u.click(screen.getByTestId(`wishlist-photo-thumb-${PHOTO_2.id}`));
      expect(
        screen.getByRole('dialog', { name: 'Photo gallery for Own Kettle' }),
      ).toBeInTheDocument();
      ownView.rerender(cardEl(redrawGroup, ws));
      expect(screen.queryByRole('dialog')).toBeNull();
      ownView.rerender(cardEl(BASE_GROUP, ws));
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      cache.clear();
      restoreUrls();
    }
  });
});
