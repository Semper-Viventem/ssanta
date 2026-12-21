import * as S from '@ssanta/shared';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createWebI18n } from '../src/adapters/i18n';
import { formatWishlistPrice } from '../src/state/formatters';
import type { GroupWishlistsState, WishlistSaveResult } from '../src/state/use-group-wishlists';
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
};

function parseSavedWishlist(input: S.PutMyWishlistRequestInput): S.OwnWishlist {
  const parsed = S.PutMyWishlistRequestSchema.parse(input);
  return {
    ownerUid: 'u1',
    visibility: parsed.visibility,
    items: parsed.items.map((item, idx) => ({
      id: item.id ?? `srv-${idx}`,
      title: item.title,
      url: item.url,
      notes: item.notes,
      approxPrice: item.approxPrice,
      currency: item.currency,
    })),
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
  clearSaveError: vi.fn(),
  reload: vi.fn(),
  ...o,
});

const mkItem = (id: string, title: string): S.WishlistItem => ({
  id,
  title,
  url: null,
  notes: null,
  approxPrice: null,
  currency: null,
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

function renderStatefulCard(opts?: {
  readonly group?: S.GroupDetail;
  readonly initialWishlist?: S.OwnWishlist | null;
  readonly strict?: boolean;
  readonly onSave?: (input: S.PutMyWishlistRequestInput) => Promise<WishlistSaveResult>;
}) {
  const group = opts?.group ?? BASE_GROUP;
  const saveSpy = vi.fn(
    opts?.onSave ??
      (async (input: S.PutMyWishlistRequestInput): Promise<WishlistSaveResult> => ({
        ok: true,
        wishlist: parseSavedWishlist(input),
      })),
  );
  function Harness(): ReactElement {
    const [ownWishlist, setOwnWishlist] = useState<S.OwnWishlist | null>(
      opts?.initialWishlist ?? null,
    );
    const [isSaving, setIsSaving] = useState(false);
    const [saveErrorKey, setSaveErrorKey] = useState<S.I18nMessageKey | null>(null);
    const ws = mkState({
      ownWishlist,
      isSaving,
      saveErrorKey,
      saveWishlist: async (input) => {
        setIsSaving(true);
        setSaveErrorKey(null);
        const res = await saveSpy(input);
        setIsSaving(false);
        if (res.ok) setOwnWishlist(res.wishlist);
        else setSaveErrorKey(res.errorKey);
        return res;
      },
      clearSaveError: () => setSaveErrorKey(null),
    });
    return cardEl(group, ws);
  }
  const rendered = render(<Harness />, opts?.strict ? { wrapper: StrictMode } : undefined);
  return { ...rendered, saveSpy };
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
      items: [mkItem('srv-0', 'Oolong Tea Sampler')],
    });
    expect(await within(card).findByText('Oolong Tea Sampler')).toBeInTheDocument();

    await u.click(radio(card, en.wishlists.visibilityEveryone));
    expect(saveSpy).toHaveBeenNthCalledWith(3, {
      visibility: 'EVERYONE',
      items: [mkItem('srv-0', 'Oolong Tea Sampler')],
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
        },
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
          title: 'Item Two',
          url: null,
          notes: null,
          approxPrice: null,
          currency: null,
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

describe('GroupWishlistsCard', () => {
  it('highlights assigned giftee wishlist first alongside EVERYONE wishlists and handles empty/error', async () => {
    const u = userEvent.setup();
    const reload = vi.fn();
    const otherWishlists: readonly S.OtherWishlist[] = [
      {
        owner: { uid: 'u2', displayName: 'Carol', adminLabel: null, avatarUrl: null },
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
          },
        ],
        updatedAt: TS,
      },
      {
        owner: { uid: 'u3', displayName: 'Dave', adminLabel: null, avatarUrl: null },
        visibility: 'EVERYONE',
        isAssignedGiftee: false,
        items: [],
        updatedAt: TS,
      },
    ];

    const { rerender } = render(
      <GroupWishlistsCard
        group={BASE_GROUP}
        wishlistsState={mkState({ otherWishlists })}
        locale="en"
        t={tr}
      />,
    );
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
