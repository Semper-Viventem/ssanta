import * as S from '@ssanta/shared';
import * as RTL from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '../src/adapters/api-client';
import type { GroupsApiClient } from '../src/adapters/groups-client';
import { createWebI18n } from '../src/adapters/i18n';
import * as R from '../src/routes/group-routes';
import {
  formatBudget,
  formatCurrencyOptionLabel,
  formatExchangeDate,
} from '../src/state/formatters';
import { useCreateGroupForm } from '../src/state/use-create-group-form';
import type { TranslateFn } from '../src/ui/types';

const { act, fireEvent, render, renderHook, screen, waitFor, within } = RTL;
const en = S.I18N_RESOURCES.en.translation;
const i18n = createWebI18n('en');
const tr: TranslateFn = (k, p) => (p ? i18n.t(k, p) : i18n.t(k));
const URL = 'https://ssanta.example/invite/raw-tok';
const G_OPEN: S.GroupSummary = {
  id: 'grp-open',
  name: 'Office Exchange',
  status: 'OPEN',
  role: 'ADMIN',
  isParticipating: false,
  memberCount: 6,
  exchangeDate: '2026-12-24',
  budgetAmount: 50,
  budgetCurrency: 'USD',
  hasActiveAssignment: false,
};
const G_DRAWN: S.GroupSummary = {
  ...G_OPEN,
  id: 'grp-drawn',
  name: 'Family Santa',
  status: 'DRAWN',
  role: 'MEMBER',
  isParticipating: true,
  exchangeDate: null,
  budgetAmount: null,
  budgetCurrency: null,
  hasActiveAssignment: true,
};
const G_ARCH: S.GroupSummary = {
  ...G_DRAWN,
  id: 'grp-arch',
  name: 'Past Crew',
  status: 'ARCHIVED',
};
const CREATED = {
  group: { id: 'grp-new' },
  inviteToken: 'raw-tok',
  inviteUrl: URL,
  inviteCode: 'K9M4-X7P2',
};
const apiErr = () => new ApiClientError(500, 'INTERNAL_ERROR', 'errors.internalError');
const mk = (o?: Partial<GroupsApiClient>) =>
  ({
    listGroups: vi.fn(async () => ({ groups: [] })),
    createGroup: vi.fn(async () => CREATED),
    ...o,
  }) as unknown as GroupsApiClient;
const lbl = (s: string | RegExp) => screen.getByLabelText(s);
const btn = (s: string) => screen.getByRole('button', { name: s });
const lnk = (s: string, root?: HTMLElement) =>
  (root ? within(root) : screen).getByRole('link', { name: s });
const card = (name: string) => screen.getByRole('heading', { name }).closest('article')!;
const has = (el: HTMLElement, ...t: readonly string[]) =>
  t.forEach((s) => expect(within(el).getByText(s)).toBeInTheDocument());

let visited: [string | undefined, unknown] = [undefined, undefined];
function Dest() {
  const id = useParams().groupId;
  visited = [id, useLocation().state];
  return <div data-testid="dest">{id}</div>;
}
function open(path: string, client: GroupsApiClient) {
  const d = <R.DashboardRoute name="Alice" locale="en" groupsApiClient={client} t={tr} />;
  const c = <R.CreateGroupRoute groupsApiClient={client} t={tr} />;
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={d} />
        <Route path="/groups/new" element={c} />
        <Route path="/groups/:groupId" element={<Dest />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('DashboardPage', () => {
  it('handles loading, empty CTA, error retry, and unmount abort', async () => {
    const u = userEvent.setup();
    let res: ((v: S.ListGroupsResponse) => void) | undefined;
    const v1 = open(
      '/',
      mk({ listGroups: vi.fn(() => new Promise<S.ListGroupsResponse>((r) => (res = r))) }),
    );
    expect(screen.getByText(en.common.loading)).toBeInTheDocument();
    await waitFor(() => expect(res).toBeDefined());
    act(() => res?.({ groups: [] }));
    expect(await screen.findByText(en.dashboard.emptyTitle)).toBeInTheDocument();
    expect(screen.getByText(en.dashboard.christmasBannerTitle)).toBeInTheDocument();
    expect(lnk(en.dashboard.createGroupAction)).toHaveAttribute('href', '/groups/new');
    expect(lnk(en.dashboard.joinWithCodeAction)).toHaveAttribute('href', '/join');
    v1.unmount();

    const listGroups = vi.fn<GroupsApiClient['listGroups']>().mockRejectedValueOnce(apiErr());
    listGroups.mockResolvedValueOnce({ groups: [G_OPEN] });
    const v2 = open('/', mk({ listGroups }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.errors.internalError);
    await u.click(btn(en.common.retry));
    expect(await screen.findByRole('heading', { name: 'Office Exchange' })).toBeInTheDocument();
    expect(listGroups).toHaveBeenCalledTimes(2);
    v2.unmount();

    let sig: AbortSignal | undefined;
    const v3 = open(
      '/',
      mk({
        listGroups: vi.fn<GroupsApiClient['listGroups']>((s) => ((sig = s), new Promise(() => {}))),
      }),
    );
    await waitFor(() => expect(sig).toBeDefined());
    v3.unmount();
    expect(sig?.aborted).toBe(true);
  });

  it('renders populated cards with status, role, budget, date, active indicator, and links', async () => {
    open('/', mk({ listGroups: vi.fn(async () => ({ groups: [G_OPEN, G_DRAWN, G_ARCH] })) }));
    await screen.findByRole('heading', { name: 'Office Exchange' });
    const [d, st] = [en.dashboard, en.groups.status];
    expect(lnk(d.joinWithCodeAction)).toHaveAttribute('href', '/join');
    const [c1, c2, c3] = [card('Office Exchange'), card('Family Santa'), card('Past Crew')];
    const [b, dt] = [formatBudget(50, 'USD', 'en')!, formatExchangeDate('2026-12-24', 'en')!];
    expect(c1).toHaveAttribute('data-has-active-assignment', 'false');
    has(c1, st.OPEN, d.roleAdmin, d.nonParticipatingBadge, '6 members', b, dt);
    expect(within(c1).queryByTestId('active-assignment-indicator')).not.toBeInTheDocument();
    expect(lnk(d.viewGroupAction, c1)).toHaveAttribute('href', '/groups/grp-open');

    expect(c2).toHaveAttribute('data-has-active-assignment', 'true');
    expect(within(c2).getByTestId('active-assignment-indicator')).toBeInTheDocument();
    has(c2, st.DRAWN, d.roleMember);
    expect(within(c2).queryByText(`${d.budgetLabel}:`)).not.toBeInTheDocument();
    expect(c3).toHaveAttribute('data-has-active-assignment', 'true');
    has(c3, st.ARCHIVED, st.DRAWN);
  });
});

describe('CreateGroupPage', () => {
  it('defaults currency select to USD with readable labels and validates name, budget, and date', async () => {
    const u = userEvent.setup();
    const client = mk();
    const [g, e] = [en.groups, en.errors];
    const set = async (l: string, v: string) => {
      await u.clear(lbl(l));
      if (v) await u.type(lbl(l), v);
    };
    expect(formatCurrencyOptionLabel('USD', 'en')).toContain('US Dollar (USD)');
    expect(formatCurrencyOptionLabel('USD', 'ru')).toContain('(USD)');
    expect(formatCurrencyOptionLabel('INVALID', 'en')).toBe('INVALID');

    open('/groups/new', client);
    const currencySelect = lbl(g.budgetCurrencyLabel) as HTMLSelectElement;
    expect(currencySelect.tagName).toBe('SELECT');
    expect(currencySelect).toHaveValue(S.DEFAULT_BUDGET_CURRENCY);
    await u.click(btn(g.createSubmit));
    expect(screen.getByText(e.groupNameInvalid)).toBeInTheDocument();

    await set(g.nameLabel, 'Holiday Crew');
    for (const amt of ['0', '-5', 'abc']) {
      await set(g.budgetAmountLabel, amt);
      await u.click(btn(g.createSubmit));
      expect(screen.getByText(e.budgetAmountInvalid)).toBeInTheDocument();
    }

    const onCreated = vi.fn();
    const { result } = renderHook(() => useCreateGroupForm(client, onCreated));
    act(() => result.current.setField('name', 'X'));
    act(() => result.current.setField('exchangeDate', '2026-02-30'));
    expect(await act(async () => result.current.submit())).toBe(false);
    expect(result.current.fieldErrors.exchangeDate).toBe('errors.exchangeDateInvalid');
    expect(client.createGroup).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('submits unset budget without currency, supports EUR selection, and handles API error', async () => {
    const u = userEvent.setup();
    const g = en.groups;
    const v1 = open('/groups/new', mk({ createGroup: vi.fn().mockRejectedValueOnce(apiErr()) }));
    await u.type(lbl(g.nameLabel), 'Broken');
    await u.click(btn(g.createSubmit));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.errors.internalError);
    expect(screen.queryByTestId('dest')).not.toBeInTheDocument();
    v1.unmount();

    const noBudgetClient = mk();
    visited = [undefined, undefined];
    const v2 = open('/groups/new', noBudgetClient);
    await u.type(lbl(g.nameLabel), 'Simple Crew');
    await u.click(btn(g.createSubmit));
    expect(await screen.findByTestId('dest')).toHaveTextContent('grp-new');
    expect(noBudgetClient.createGroup).toHaveBeenCalledWith({
      name: 'Simple Crew',
      description: null,
      budgetAmount: null,
      budgetCurrency: null,
      exchangeDate: null,
      isParticipating: true,
    });
    v2.unmount();

    const client = mk();
    visited = [undefined, undefined];
    open('/groups/new', client);
    await u.type(lbl(g.nameLabel), 'Winter Friends');
    await u.type(lbl(g.descriptionLabel), 'Handmade gifts');
    await u.type(lbl(g.budgetAmountLabel), '35.5');
    await u.selectOptions(lbl(g.budgetCurrencyLabel), 'EUR');
    fireEvent.change(lbl(g.exchangeDateLabel), { target: { value: '2026-12-25' } });
    await u.click(lbl(new RegExp(g.isParticipatingLabel)));
    await u.click(btn(g.createSubmit));

    expect(await screen.findByTestId('dest')).toHaveTextContent('grp-new');
    const exp = {
      name: 'Winter Friends',
      description: 'Handmade gifts',
      budgetAmount: 35.5,
      budgetCurrency: 'EUR',
      exchangeDate: '2026-12-25',
      isParticipating: false,
    };
    expect(client.createGroup).toHaveBeenCalledWith(exp);
    const nav = {
      initialInvite: { inviteToken: 'raw-tok', inviteUrl: URL, inviteCode: 'K9M4-X7P2' },
    };
    expect(visited).toEqual(['grp-new', nav]);
  });
});
