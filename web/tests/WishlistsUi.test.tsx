import * as S from '@ssanta/shared';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createWebI18n } from '../src/adapters/i18n';
import { formatWishlistPrice } from '../src/state/formatters';
import type { GroupWishlistsState } from '../src/state/use-group-wishlists';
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

const mkState = (o?: Partial<GroupWishlistsState>): GroupWishlistsState => ({
  status: 'ready',
  ownWishlist: null,
  otherWishlists: [],
  isSaving: false,
  errorKey: null,
  saveErrorKey: null,
  saveWishlist: vi.fn(async (input: S.PutMyWishlistRequestInput) => {
    const parsed = S.PutMyWishlistRequestSchema.parse(input);
    return {
      ok: true as const,
      wishlist: {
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
      },
    };
  }),
  clearSaveError: vi.fn(),
  reload: vi.fn(),
  ...o,
});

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

  it('validates title, unsafe URL, currency-without-price, and submits normalized item', async () => {
    const u = userEvent.setup();
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    render(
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
  });
});

describe('MyWishlistCard', () => {
  it('defaults to SANTA_ONLY, toggles to EVERYONE, adds/edits/removes items, and saves', async () => {
    const u = userEvent.setup();
    const ws = mkState();
    render(<MyWishlistCard group={BASE_GROUP} wishlistsState={ws} locale="en" t={tr} />);

    const card = screen.getByTestId('my-wishlist-card');
    expect(within(card).getByLabelText(new RegExp(en.wishlists.visibilitySantaOnly))).toBeChecked();
    await u.click(within(card).getByLabelText(new RegExp(en.wishlists.visibilityEveryone)));

    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemButton }));
    await u.type(within(card).getByLabelText(en.wishlists.itemTitleLabel), 'Tea Sampler');
    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemConfirm }));
    expect(within(card).getByText('Tea Sampler')).toBeInTheDocument();

    await u.click(within(card).getByRole('button', { name: en.wishlists.editItemButton }));
    const titleInput = within(card).getByLabelText(en.wishlists.itemTitleLabel);
    await u.clear(titleInput);
    await u.type(titleInput, 'Oolong Tea Sampler');
    await u.click(within(card).getByRole('button', { name: en.wishlists.updateItemConfirm }));
    expect(within(card).getByText('Oolong Tea Sampler')).toBeInTheDocument();

    await u.click(within(card).getByRole('button', { name: en.wishlists.saveButton }));
    expect(ws.saveWishlist).toHaveBeenCalledWith({
      visibility: 'EVERYONE',
      items: [
        {
          title: 'Oolong Tea Sampler',
          url: null,
          notes: null,
          approxPrice: null,
          currency: null,
        },
      ],
    });
    expect(await within(card).findByText(en.wishlists.savedNotice)).toBeInTheDocument();
  });

  it('hides editor for non-participating Admin (A-6) and renders read-only notice when ARCHIVED', () => {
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
    expect(screen.queryByRole('button', { name: en.wishlists.saveButton })).toBeNull();

    const archGroup: S.GroupDetail = {
      ...BASE_GROUP,
      status: 'ARCHIVED',
      preArchiveStatus: 'DRAWN',
    };
    rerender(<MyWishlistCard group={archGroup} wishlistsState={mkState()} locale="en" t={tr} />);
    expect(screen.getByText(en.wishlists.archivedReadOnlyNotice)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.wishlists.saveButton })).toBeNull();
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
    expect(within(card).getByRole('button', { name: en.wishlists.saveButton })).toBeDisabled();
    expect(
      within(card).getByLabelText(new RegExp(en.wishlists.visibilitySantaOnly)),
    ).toBeDisabled();
  });

  it('keeps editing item 2 intact when removing item 0 and omits local temp keys on PUT (M-2)', async () => {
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
    const ws = mkState({ ownWishlist });
    render(<MyWishlistCard group={BASE_GROUP} wishlistsState={ws} locale="en" t={tr} />);
    const card = screen.getByTestId('my-wishlist-card');

    const editBtns = within(card).getAllByRole('button', { name: en.wishlists.editItemButton });
    await u.click(editBtns[2]!);
    const titleInput = within(card).getByLabelText(en.wishlists.itemTitleLabel);
    expect(titleInput).toHaveValue('Item Two');
    await u.clear(titleInput);
    await u.type(titleInput, 'Item Two Updated');

    const removeBtns = within(card).getAllByRole('button', { name: en.wishlists.removeItemButton });
    await u.click(removeBtns[0]!);
    expect(within(card).queryByText('Item Zero')).toBeNull();
    expect(within(card).getByLabelText(en.wishlists.itemTitleLabel)).toHaveValue(
      'Item Two Updated',
    );

    await u.click(within(card).getByRole('button', { name: en.wishlists.updateItemConfirm }));
    expect(within(card).getByText('Item One')).toBeInTheDocument();
    expect(within(card).getByText('Item Two Updated')).toBeInTheDocument();

    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemButton }));
    await u.type(within(card).getByLabelText(en.wishlists.itemTitleLabel), 'Brand New');
    await u.click(within(card).getByRole('button', { name: en.wishlists.addItemConfirm }));
    await u.click(within(card).getByRole('button', { name: en.wishlists.saveButton }));

    expect(ws.saveWishlist).toHaveBeenCalledWith({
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
  it('resets unsaved draft on isParticipating toggle and hydrates preserved server wishlist on re-opt-in (M-3)', async () => {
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
    await u.click(within(card).getByLabelText(new RegExp(en.wishlists.visibilitySantaOnly)));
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
