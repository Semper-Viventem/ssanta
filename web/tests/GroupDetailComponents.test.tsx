import * as S from '@ssanta/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createWebI18n } from '../src/adapters/i18n';
import { formatBudget, formatExchangeDate } from '../src/state/formatters';
import { ConfirmActionDialog } from '../src/ui/ConfirmActionDialog';
import { GroupAdminSettingsPanel } from '../src/ui/GroupAdminSettingsPanel';
import { GroupHeaderCard } from '../src/ui/GroupHeaderCard';
import { GroupMemberList } from '../src/ui/GroupMemberList';
import type { TranslateFn } from '../src/ui/types';

const en = S.I18N_RESOURCES.en.translation;
const i18n = createWebI18n('en');
const tr: TranslateFn = (k, p) => (p ? i18n.t(k, p) : i18n.t(k));
const TS = '2026-12-10T18:30:00.000Z';
const META = {
  inviteEnabled: true,
  hasActiveToken: true,
  inviteEmailCount: 0,
  inviteEmailCap: 100,
};
const ADM: S.GroupMember = {
  uid: 'u-a',
  displayName: 'Alice Admin',
  adminLabel: null,
  avatarUrl: 'https://cdn.example/a.png',
  role: 'ADMIN',
  isParticipating: false,
  hasWishlist: null,
  joinedAt: TS,
};
const BOB: S.GroupMember = {
  ...ADM,
  uid: 'u-b',
  displayName: 'Bob Builder',
  avatarUrl: null,
  role: 'MEMBER',
  isParticipating: true,
};
const BASE: S.GroupDetail = {
  id: 'g1',
  name: 'Office Santa',
  description: 'Handmade gifts',
  status: 'OPEN',
  preArchiveStatus: null,
  budgetAmount: 50,
  budgetCurrency: 'USD',
  exchangeDate: '2026-12-24',
  createdAt: TS,
  updatedAt: TS,
  currentUser: { uid: 'u-a', role: 'ADMIN', isParticipating: false },
  members: [ADM, BOB],
  participatingCount: 1,
  activeDrawRound: null,
  invite: META,
  wishlistReminder: null,
};
const grp = (o?: Partial<S.GroupDetail>): S.GroupDetail => ({ ...BASE, ...o });
const DRAWN = grp({
  status: 'DRAWN',
  activeDrawRound: { drawId: 'd1', roundNumber: 2, drawnAt: TS },
});
const MEM = grp({
  currentUser: { uid: 'u-b', role: 'MEMBER', isParticipating: true },
  invite: null,
});
const btn = (n: string, r?: HTMLElement) =>
  (r ? within(r) : screen).getByRole('button', { name: n });
const noBtn = (n: string) =>
  expect(screen.queryByRole('button', { name: n })).not.toBeInTheDocument();

describe('ConfirmActionDialog focus management & GroupAdminSettingsPanel sync', () => {
  it('moves focus into dialog, traps Tab/Shift+Tab, and restores focus on close', async () => {
    const u = userEvent.setup();
    const p = {
      title: 'Confirm',
      description: 'Are you sure?',
      confirmLabel: 'Proceed',
      onCancel: vi.fn(),
      onConfirm: vi.fn(),
      t: tr,
    };
    const Harness = ({ open }: { open: boolean }) => (
      <div>
        <button type="button">Trigger</button>
        <ConfirmActionDialog {...p} open={open} />
      </div>
    );
    const v = render(<Harness open={false} />);
    const trigger = btn('Trigger');
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    v.rerender(<Harness open={true} />);
    const dlg = screen.getByRole('dialog');
    const [cancelBtn, confirmBtn] = [btn(en.common.cancel, dlg), btn('Proceed', dlg)];
    expect(document.activeElement).toBe(cancelBtn);

    await u.tab();
    expect(document.activeElement).toBe(confirmBtn);
    await u.tab();
    expect(document.activeElement).toBe(cancelBtn);
    await u.tab({ shift: true });
    expect(document.activeElement).toBe(confirmBtn);

    v.rerender(<Harness open={false} />);
    expect(document.activeElement).toBe(trigger);
  });

  it('preserves unsaved GroupAdminSettingsPanel edits across unrelated updates and resets saved on status change', async () => {
    const u = userEvent.setup();
    const onSave = vi.fn(async () => ({ ok: true }) as const);
    const onToggle = vi.fn();
    const v = render(
      <GroupAdminSettingsPanel
        group={BASE}
        isBusy={false}
        onSave={onSave}
        onToggleParticipation={onToggle}
        t={tr}
      />,
    );
    const nameInput = screen.getByLabelText(en.groups.nameLabel) as HTMLInputElement;
    await u.clear(nameInput);
    await u.type(nameInput, 'Unsaved Title');
    v.rerender(
      <GroupAdminSettingsPanel
        group={{ ...BASE, invite: { ...META, inviteEnabled: false }, members: [ADM] }}
        isBusy={false}
        onSave={onSave}
        onToggleParticipation={onToggle}
        t={tr}
      />,
    );
    expect(nameInput.value).toBe('Unsaved Title');

    await u.click(btn(en.groups.saveChanges));
    expect(await screen.findByText(en.groups.savedNotice)).toBeInTheDocument();
    v.rerender(
      <GroupAdminSettingsPanel
        group={{ ...BASE, name: 'Unsaved Title', status: 'ARCHIVED' }}
        isBusy={false}
        onSave={onSave}
        onToggleParticipation={onToggle}
        t={tr}
      />,
    );
    expect(screen.queryByText(en.groups.savedNotice)).not.toBeInTheDocument();
  });
});

describe('ConfirmActionDialog & GroupDetail cards', () => {
  it('handles dialog Escape, cancel/confirm, and busy lockout', async () => {
    const u = userEvent.setup();
    const [onCancel, onConfirm] = [vi.fn(), vi.fn()];
    const p = { title: 'T', description: 'D', confirmLabel: 'Go', onCancel, onConfirm, t: tr };
    const { rerender } = render(<ConfirmActionDialog {...p} open={false} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    rerender(<ConfirmActionDialog {...p} open={true} variant="danger" />);
    const dlg = screen.getByRole('dialog');
    expect(dlg).toHaveAttribute('aria-modal', 'true');
    await u.click(btn(en.common.cancel, dlg));
    await u.click(btn('Go', dlg));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    onCancel.mockClear();
    rerender(<ConfirmActionDialog {...p} open={true} isBusy={true} />);
    expect(btn(en.common.cancel)).toBeDisabled();
    expect(btn(en.auth.submitting)).toBeDisabled();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByTestId('confirm-dialog-backdrop'));
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('renders GroupHeaderCard and enforces GroupMemberList role/status actions', async () => {
    const u = userEvent.setup();
    const [b, d] = [formatBudget(50, 'USD', 'en')!, formatExchangeDate('2026-12-24', 'en')!];
    const h = render(<GroupHeaderCard group={DRAWN} locale="en" t={tr} />);
    const exp = ['Office Santa', en.groups.status.DRAWN, en.dashboard.nonParticipatingBadge, b, d];
    exp.forEach((s) => expect(screen.getByText(s)).toBeInTheDocument());
    expect(screen.getByTestId('active-draw-round')).toHaveTextContent('#2');
    const nil = { description: null, budgetAmount: null, budgetCurrency: null, exchangeDate: null };
    const rr = grp({ ...nil, status: 'REDRAW_REQUIRED' });
    h.rerender(<GroupHeaderCard group={rr} locale="en" t={tr} />);
    expect(screen.getByRole('status')).toHaveTextContent(en.groups.redrawRequiredNotice);
    h.rerender(<GroupHeaderCard group={grp({ status: 'ARCHIVED' })} locale="en" t={tr} />);
    expect(screen.getByRole('status')).toHaveTextContent(en.groups.archivedReadOnlyNotice);
    h.unmount();
    const [onRemove, onLeave] = [vi.fn(), vi.fn()];
    const p = { onRequestRemoveMember: onRemove, onRequestLeaveGroup: onLeave, t: tr };
    const m = render(<GroupMemberList group={BASE} {...p} />);
    const img = screen.getByRole('img', { name: 'Alice Admin' });
    expect(img).toHaveAttribute('referrerPolicy', 'no-referrer');
    expect(screen.getByRole('img', { name: 'Bob Builder' })).toHaveTextContent('BB');
    const rmBtns = screen.getAllByRole('button', { name: en.members.removeButton });
    expect(rmBtns).toHaveLength(1);
    const rmBtn = rmBtns[0]!;
    expect(rmBtn.textContent?.trim()).toBe('');
    expect(rmBtn).toHaveAttribute('title', en.members.removeButton);
    expect(rmBtn.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    noBtn(en.members.leaveButton);
    await u.click(rmBtn);
    expect(onRemove).toHaveBeenCalledWith(BOB);
    m.rerender(<GroupMemberList group={grp({ status: 'ARCHIVED' })} {...p} />);
    noBtn(en.members.removeButton);
    m.rerender(<GroupMemberList group={MEM} {...p} />);
    noBtn(en.members.removeButton);
    await u.click(btn(en.members.leaveButton));
    expect(onLeave).toHaveBeenCalledTimes(1);
    m.rerender(<GroupMemberList group={{ ...MEM, status: 'DRAWN' }} {...p} />);
    noBtn(en.members.leaveButton);
    expect(screen.getByText(en.members.leaveDisabledPostDraw)).toBeInTheDocument();
  });
});

describe('GroupMemberList expand/collapse & footer', () => {
  it('caps GroupMemberList at 5 members by default, expands/collapses 7 members, resets across groups, and renders footer', async () => {
    const u = userEvent.setup();
    const makeMembers = (count: number): S.GroupMember[] =>
      Array.from({ length: count }, (_, idx) => ({
        ...BOB,
        uid: `u-${idx + 1}`,
        displayName: `Member ${idx + 1}`,
        role: idx === 0 ? 'ADMIN' : 'MEMBER',
      }));

    const fiveGroup = grp({ id: 'g-5', members: makeMembers(5), participatingCount: 5 });
    const v = render(<GroupMemberList group={fiveGroup} t={tr} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.queryByRole('button', { name: /Show all/i })).not.toBeInTheDocument();

    const sevenGroup = grp({ id: 'g-7', members: makeMembers(7), participatingCount: 7 });
    v.rerender(
      <GroupMemberList
        group={sevenGroup}
        footer={<div data-testid="embedded-footer">Footer</div>}
        t={tr}
      />,
    );
    const card = screen.getByTestId('group-members-card');
    expect(within(card).getByTestId('embedded-footer')).toBeInTheDocument();
    expect(within(card).getAllByRole('listitem')).toHaveLength(5);
    expect(within(card).queryByText('Member 6')).not.toBeInTheDocument();

    const toggle = btn('Show all 7 members', card);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await u.click(toggle);
    expect(within(card).getAllByRole('listitem')).toHaveLength(7);
    expect(within(card).getByText('Member 7')).toBeInTheDocument();
    const collapse = btn(en.members.showFewerButton, card);
    expect(collapse).toHaveAttribute('aria-expanded', 'true');

    await u.click(collapse);
    expect(within(card).getAllByRole('listitem')).toHaveLength(5);
    expect(within(card).queryByText('Member 6')).not.toBeInTheDocument();

    await u.click(btn('Show all 7 members', card));
    expect(within(card).getAllByRole('listitem')).toHaveLength(7);
    v.rerender(
      <GroupMemberList group={{ ...sevenGroup, id: 'g-other' }} footer={undefined} t={tr} />,
    );
    expect(within(card).getAllByRole('listitem')).toHaveLength(5);
    expect(within(card).queryByTestId('embedded-footer')).not.toBeInTheDocument();
  });

  it('keeps a regular MEMBER at index 6 visible with Leave group while collapsed, then restores canonical order when expanded', async () => {
    const u = userEvent.setup();
    const onLeave = vi.fn();
    const members: S.GroupMember[] = Array.from({ length: 7 }, (_, idx) => ({
      ...BOB,
      uid: `u-${idx + 1}`,
      displayName: `Member ${idx + 1}`,
      role: idx === 0 ? 'ADMIN' : 'MEMBER',
    }));
    const openGroup = grp({
      id: 'g-member-7',
      status: 'OPEN',
      currentUser: { uid: 'u-7', role: 'MEMBER', isParticipating: true },
      members,
      participatingCount: 7,
      invite: null,
    });

    render(<GroupMemberList group={openGroup} onRequestLeaveGroup={onLeave} t={tr} />);
    const card = screen.getByTestId('group-members-card');
    const collapsedItems = within(card).getAllByRole('listitem');
    expect(collapsedItems).toHaveLength(5);
    expect(collapsedItems.map((el) => el.getAttribute('data-member-uid'))).toEqual([
      'u-1',
      'u-2',
      'u-3',
      'u-4',
      'u-7',
    ]);
    const currentRow = collapsedItems[4]!;
    expect(currentRow).toHaveAttribute('aria-current', 'true');
    const leaveBtn = btn(en.members.leaveButton, currentRow);
    await u.click(leaveBtn);
    expect(onLeave).toHaveBeenCalledTimes(1);

    await u.click(btn('Show all 7 members', card));
    const expandedItems = within(card).getAllByRole('listitem');
    expect(expandedItems).toHaveLength(7);
    expect(expandedItems.map((el) => el.getAttribute('data-member-uid'))).toEqual([
      'u-1',
      'u-2',
      'u-3',
      'u-4',
      'u-5',
      'u-6',
      'u-7',
    ]);
    expect(expandedItems[6]).toHaveAttribute('aria-current', 'true');
  });
});

describe('GroupMemberList Admin labels & inline editor behavior', () => {
  it('renders resolved name parts, primary initials, deduplicates case-insensitively, and enforces Admin/ARCHIVED edit visibility', async () => {
    const u = userEvent.setup();
    const labeledMembers: S.GroupMember[] = [
      { ...ADM, uid: 'u-a', displayName: 'alex', adminLabel: 'Alex', avatarUrl: null },
      { ...BOB, uid: 'u-b', displayName: 'Fukidid', adminLabel: 'Alexey Petrov', avatarUrl: null },
    ];
    const onUpdateLabel = vi.fn(
      async (memberUid: string, input: S.UpdateMemberLabelRequestInput) => ({
        ok: true as const,
        member: {
          ...(labeledMembers.find((x) => x.uid === memberUid) ?? BOB),
          adminLabel: input.adminLabel,
        },
      }),
    );
    const labeledGroup = grp({ members: labeledMembers });
    const v = render(
      <GroupMemberList group={labeledGroup} onUpdateMemberLabel={onUpdateLabel} t={tr} />,
    );

    const adminRow = screen.getByText('Alex').closest('li')!;
    expect(within(adminRow).queryByText('(alex)')).toBeNull();
    expect(within(adminRow).getByRole('img', { name: 'Alex' })).toHaveTextContent('A');

    const bobRow = screen.getByText('Alexey Petrov').closest('li')!;
    expect(within(bobRow).getByText('(Fukidid)')).toBeInTheDocument();
    expect(within(bobRow).getByRole('img', { name: 'Alexey Petrov (Fukidid)' })).toHaveTextContent(
      'AP',
    );

    const editAdminBtn = btn('Edit group label for Alex', adminRow);
    const editBobBtn = btn('Edit group label for Alexey Petrov (Fukidid)', bobRow);
    await u.click(editAdminBtn);
    expect(screen.getByTestId('member-label-editor-u-a')).toBeInTheDocument();
    await u.click(editBobBtn);
    expect(screen.queryByTestId('member-label-editor-u-a')).toBeNull();
    expect(screen.getByTestId('member-label-editor-u-b')).toBeInTheDocument();

    await u.click(btn(en.members.labelClearButton, bobRow));
    expect(onUpdateLabel).toHaveBeenCalledWith('u-b', { adminLabel: null });
    expect(await screen.findByRole('status')).toHaveTextContent(en.members.labelClearedNotice);
    expect(screen.queryByTestId('member-label-editor-u-b')).toBeNull();

    await u.click(editAdminBtn);
    expect(screen.getByTestId('member-label-editor-u-a')).toBeInTheDocument();
    v.rerender(
      <GroupMemberList
        group={{ ...labeledGroup, status: 'ARCHIVED' }}
        onUpdateMemberLabel={onUpdateLabel}
        t={tr}
      />,
    );
    expect(screen.queryByTestId('member-label-editor-u-a')).toBeNull();
    expect(screen.queryByRole('button', { name: /Edit group label for/i })).toBeNull();

    v.rerender(<GroupMemberList group={labeledGroup} onUpdateMemberLabel={onUpdateLabel} t={tr} />);
    expect(screen.queryByTestId('member-label-editor-u-a')).toBeNull();
    expect(screen.getAllByRole('button', { name: /Edit group label for/i })).toHaveLength(2);

    v.rerender(
      <GroupMemberList
        group={{
          ...labeledGroup,
          currentUser: { uid: 'u-b', role: 'MEMBER', isParticipating: true },
          invite: null,
        }}
        onUpdateMemberLabel={onUpdateLabel}
        t={tr}
      />,
    );
    expect(screen.queryByRole('button', { name: /Edit group label for/i })).toBeNull();
  });
});

describe('GroupMemberList inline editor resets on collapse & group switch', () => {
  it('closes an active inline editor on hidden row when collapsing with Show fewer and on group switch', async () => {
    const u = userEvent.setup();
    const members: S.GroupMember[] = Array.from({ length: 7 }, (_, idx) => ({
      ...BOB,
      uid: `u-${idx + 1}`,
      displayName: `Member ${idx + 1}`,
      role: idx === 0 ? 'ADMIN' : 'MEMBER',
    }));
    const sevenGroup = grp({
      id: 'g-collapse',
      currentUser: { uid: 'u-1', role: 'ADMIN', isParticipating: true },
      members,
      participatingCount: 7,
    });
    const v = render(<GroupMemberList group={sevenGroup} t={tr} />);
    await u.click(btn('Show all 7 members'));
    await u.click(btn('Edit group label for Member 6'));
    expect(screen.getByTestId('member-label-editor-u-6')).toBeInTheDocument();

    await u.click(btn(en.members.showFewerButton));
    expect(screen.queryByTestId('member-label-editor-u-6')).toBeNull();
    await u.click(btn('Show all 7 members'));
    expect(screen.queryByTestId('member-label-editor-u-6')).toBeNull();

    await u.click(btn('Edit group label for Member 1'));
    expect(screen.getByTestId('member-label-editor-u-1')).toBeInTheDocument();
    v.rerender(<GroupMemberList group={{ ...sevenGroup, id: 'g-other' }} t={tr} />);
    expect(screen.queryByTestId('member-label-editor-u-1')).toBeNull();
    v.rerender(<GroupMemberList group={sevenGroup} t={tr} />);
    expect(screen.queryByTestId('member-label-editor-u-1')).toBeNull();
  });
});

describe('GroupMemberList Admin-only MemberWishlistStatusPill (Feature 010)', () => {
  it('renders ready/missing pills strictly for Admins on participating members and hides for non-Admins and non-participating organizers', () => {
    const members: S.GroupMember[] = [
      { ...ADM, uid: 'u-a', displayName: 'Alice Admin', isParticipating: false, hasWishlist: null },
      { ...BOB, uid: 'u-b', displayName: 'Bob Ready', isParticipating: true, hasWishlist: true },
      {
        ...BOB,
        uid: 'u-c',
        displayName: 'Carol Missing',
        isParticipating: true,
        hasWishlist: false,
      },
    ];
    const adminGroup = grp({
      currentUser: { uid: 'u-a', role: 'ADMIN', isParticipating: false },
      members,
      participatingCount: 2,
    });
    const v = render(<GroupMemberList group={adminGroup} t={tr} />);

    const adminRow = screen.getByText('Alice Admin').closest('li')!;
    expect(within(adminRow).queryByTestId('member-wishlist-ready')).toBeNull();
    expect(within(adminRow).queryByTestId('member-wishlist-missing')).toBeNull();
    expect(within(adminRow).getByText(en.dashboard.nonParticipatingBadge)).toBeInTheDocument();

    const bobRow = screen.getByText('Bob Ready').closest('li')!;
    const readyPill = within(bobRow).getByTestId('member-wishlist-ready');
    expect(readyPill).toHaveTextContent(en.wishlists.statusReady);
    expect(readyPill.className).toContain('emerald');

    const carolRow = screen.getByText('Carol Missing').closest('li')!;
    const missingPill = within(carolRow).getByTestId('member-wishlist-missing');
    expect(missingPill).toHaveTextContent(en.wishlists.statusMissing);
    expect(missingPill.className).toContain('amber');

    v.rerender(
      <GroupMemberList
        group={{
          ...adminGroup,
          currentUser: { uid: 'u-b', role: 'MEMBER', isParticipating: true },
          invite: null,
        }}
        t={tr}
      />,
    );
    expect(screen.queryByTestId('member-wishlist-ready')).toBeNull();
    expect(screen.queryByTestId('member-wishlist-missing')).toBeNull();
    expect(screen.queryByText(en.wishlists.statusReady)).toBeNull();
    expect(screen.queryByText(en.wishlists.statusMissing)).toBeNull();
  });
});
