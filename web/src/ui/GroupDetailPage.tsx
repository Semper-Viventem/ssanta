import {
  formatMemberDisplayName,
  type GroupDetail,
  type GroupMember,
  type I18nMessageKey,
  type Locale,
} from '@ssanta/shared';
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import type { GroupDetailState } from '../state/use-group-detail';
import type { GroupDrawState } from '../state/use-group-draw';
import type { GroupExclusionsState } from '../state/use-group-exclusions';
import type { GroupQaState } from '../state/use-group-qa';
import type { GroupWishlistsState } from '../state/use-group-wishlists';
import type { MyAssignmentState } from '../state/use-my-assignment';
import { AnonymousQaCard } from './AnonymousQaCard';
import { ConfirmActionDialog, type ConfirmDialogVariant } from './ConfirmActionDialog';
import {
  GroupAdminSettingsPanel,
  type GroupAdminSettingsPanelProps,
} from './GroupAdminSettingsPanel';
import { GroupDangerZoneCard, type DangerZoneAction } from './GroupDangerZoneCard';
import { GroupDrawCard, type GroupDrawCardProps } from './GroupDrawCard';
import { GroupExclusionsCard } from './GroupExclusionsCard';
import { GroupHeaderCard } from './GroupHeaderCard';
import { GroupInviteCard, type GroupInviteCardProps, type InviteAction } from './GroupInviteCard';
import { GroupMemberList, type GroupMemberListProps } from './GroupMemberList';
import {
  GroupWishlistReminderPanel,
  type GroupWishlistReminderPanelProps,
} from './GroupWishlistReminderPanel';
import { GroupWishlistsCard } from './GroupWishlistsCard';
import { MyAssignmentCard } from './MyAssignmentCard';
import { MyWishlistCard } from './MyWishlistCard';
import type { TranslateFn } from './types';

type SimpleKind = 'leave-group' | DangerZoneAction | InviteAction;
type DrawConfirmKind = 'run-draw' | 'run-redraw' | 'disclose-match-graph';
type PendingConfirmation =
  | { readonly kind: 'remove-member'; readonly member: GroupMember; readonly redraw: boolean }
  | { readonly kind: SimpleKind | DrawConfirmKind | 'enable-invite-redraw' }
  | { readonly kind: 'toggle-admin-participation-redraw'; readonly nextParticipating: boolean };
type PendingEntry = { readonly groupId: string | undefined; readonly value: PendingConfirmation };
type Row = readonly [I18nMessageKey, I18nMessageKey, ConfirmDialogVariant, keyof GroupDetailState];
type Spec = readonly [string, string, string, ConfirmDialogVariant, () => Promise<unknown>];
const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const BACK = 'ui-b2 inline-flex items-center';
const RW: I18nMessageKey = 'invites.redrawWarningTitle';
const RD = { confirmRedrawRequired: true } as const;
const UG: keyof GroupDetailState = 'unarchiveGroup';
const SIMPLE: Readonly<Record<SimpleKind, Row>> = {
  'leave-group': ['members.leaveButton', 'members.leaveConfirmBody', 'danger', 'leaveGroup'],
  'archive-group': ['groups.archiveButton', 'groups.archiveConfirmBody', 'warning', 'archiveGroup'],
  'unarchive-group': ['groups.unarchiveButton', 'groups.unarchiveConfirmBody', 'primary', UG],
  'delete-group': ['groups.deleteButton', 'groups.deleteConfirmBody', 'danger', 'deleteGroup'],
  'rotate-invite': ['invites.rotateButton', 'invites.rotateConfirmBody', 'warning', 'rotateInvite'],
  'revoke-invite': ['invites.revokeButton', 'invites.revokeConfirmBody', 'danger', 'revokeInvite'],
};

export interface GroupDetailPageProps {
  readonly state: GroupDetailState;
  readonly exclusionsState: GroupExclusionsState;
  readonly drawState: GroupDrawState;
  readonly assignmentState: MyAssignmentState;
  readonly wishlistsState: GroupWishlistsState;
  readonly qaState: GroupQaState;
  readonly locale: Locale;
  readonly t: TranslateFn;
}

type DrawKey = 'runDraw' | 'runRedraw' | 'discloseMatchGraph';
type DrawRow = readonly [
  I18nMessageKey,
  I18nMessageKey,
  I18nMessageKey,
  ConfirmDialogVariant,
  DrawKey,
];
const DRAW_SPEC: Readonly<Record<DrawConfirmKind, DrawRow>> = {
  'run-draw': [
    'draw.runDrawConfirmTitle',
    'draw.runDrawConfirmBody',
    'draw.runDrawButton',
    'primary',
    'runDraw',
  ],
  'run-redraw': [
    'draw.runRedrawConfirmTitle',
    'draw.runRedrawConfirmBody',
    'draw.runRedrawButton',
    'warning',
    'runRedraw',
  ],
  'disclose-match-graph': [
    'draw.discloseConfirmTitle',
    'draw.discloseConfirmBody',
    'draw.discloseConfirmAction',
    'warning',
    'discloseMatchGraph',
  ],
};

function isDrawConfirmKind(kind: PendingConfirmation['kind']): kind is DrawConfirmKind {
  return kind === 'run-draw' || kind === 'run-redraw' || kind === 'disclose-match-graph';
}

function buildPendingSpec(
  p: PendingConfirmation,
  s: GroupDetailState,
  draw: GroupDrawState,
  t: TranslateFn,
): Spec {
  if (isDrawConfirmKind(p.kind)) {
    const [tk, dk, ck, v, m] = DRAW_SPEC[p.kind];
    return [t(tk), t(dk), t(ck), v, draw[m]];
  }
  if (p.kind === 'enable-invite-redraw') {
    const run = () => s.updateInviteSettings({ inviteEnabled: true, ...RD });
    return [t(RW), t('invites.redrawWarningBody'), t('common.confirm'), 'warning', run];
  }
  if (p.kind === 'toggle-admin-participation-redraw') {
    const dk: I18nMessageKey = 'members.adminParticipationRedrawConfirmBody';
    const run = () => s.updateAdminParticipation({ isParticipating: p.nextParticipating, ...RD });
    return [t(RW), t(dk), t('common.confirm'), 'warning', run];
  }
  if (p.kind === 'remove-member') {
    const dk: I18nMessageKey = p.redraw
      ? 'members.removeRedrawConfirmBody'
      : 'members.removeConfirmBody';
    const [rb, v] = [t('members.removeButton'), p.redraw ? 'warning' : 'danger'] as const;
    const formattedName = formatMemberDisplayName(p.member.displayName, p.member.adminLabel);
    const run = () => s.removeMember(p.member.uid, p.redraw ? RD : undefined);
    return [p.redraw ? t(RW) : rb, `${formattedName} — ${t(dk)}`, rb, v, run];
  }
  const [tk, dk, v, m] = SIMPLE[p.kind];
  return [t(tk), t(dk), t(tk), v, s[m] as () => Promise<unknown>];
}

function renderStatus(s: GroupDetailState, t: TranslateFn): ReactElement {
  const k: I18nMessageKey =
    s.status === 'not-found'
      ? 'errors.notFound'
      : s.status === 'forbidden'
        ? 'errors.forbidden'
        : (s.errorKey ?? 'common.unexpectedError');
  return (
    <section className="ui-card space-y-4">
      {s.status === 'loading' ? (
        <p role="status" aria-live="polite" className="text-sm text-slate-600">
          {t('common.loading')}
        </p>
      ) : (
        <>
          <p role="alert" className={ERR}>
            {t(k)}
          </p>
          <div className="flex flex-wrap gap-3">
            {s.status === 'error' && (
              <button type="button" onClick={s.reload} className="ui-b1">
                {t('common.retry')}
              </button>
            )}
            <Link to="/" className={BACK}>
              {t('invites.backToDashboard')}
            </Link>
          </div>
        </>
      )}
    </section>
  );
}

const ADMIN_ZONE =
  'space-y-5 rounded-3xl border border-amber-900/15 bg-amber-50/45 p-5 shadow-xs medium:p-6';
const ADMIN_BADGE =
  'inline-flex items-center rounded-full border border-amber-300/80 bg-amber-100/90 px-2.5 py-0.5 text-xs font-semibold text-amber-950';

interface GroupParticipantWorkspaceProps {
  readonly group: GroupDetail;
  readonly assignmentState: MyAssignmentState;
  readonly wishlistsState: GroupWishlistsState;
  readonly qaState: GroupQaState;
  readonly memberListProps: GroupMemberListProps;
  readonly inviteCardProps: GroupInviteCardProps | null;
  readonly locale: Locale;
  readonly t: TranslateFn;
}

function GroupParticipantWorkspace({
  group: g,
  assignmentState,
  wishlistsState,
  qaState,
  memberListProps,
  inviteCardProps,
  locale,
  t,
}: GroupParticipantWorkspaceProps): ReactElement {
  return (
    <div className="grid grid-cols-1 items-start gap-6 wide:grid-cols-12">
      <div className="min-w-0 space-y-6 wide:col-span-8">
        <MyAssignmentCard group={g} assignmentState={assignmentState} t={t} />
        <div className="grid grid-cols-1 items-stretch gap-6 expanded:grid-cols-2">
          <GroupWishlistsCard group={g} wishlistsState={wishlistsState} locale={locale} t={t} />
          <MyWishlistCard group={g} wishlistsState={wishlistsState} locale={locale} t={t} />
        </div>
        <AnonymousQaCard group={g} qaState={qaState} locale={locale} t={t} />
      </div>
      <div className="min-w-0 space-y-6 wide:col-span-4">
        <GroupMemberList
          {...memberListProps}
          footer={inviteCardProps ? <GroupInviteCard {...inviteCardProps} embedded /> : undefined}
        />
      </div>
    </div>
  );
}

interface GroupAdminControlsSectionProps {
  readonly group: GroupDetail;
  readonly isBusy: boolean;
  readonly exclusionsState: GroupExclusionsState;
  readonly drawProps: GroupDrawCardProps;
  readonly reminderProps: GroupWishlistReminderPanelProps;
  readonly settingsProps: GroupAdminSettingsPanelProps;
  readonly onDangerAction: (action: DangerZoneAction) => void;
  readonly t: TranslateFn;
}

function GroupAdminControlsSection({
  group: g,
  isBusy,
  exclusionsState,
  drawProps,
  reminderProps,
  settingsProps,
  onDangerAction,
  t,
}: GroupAdminControlsSectionProps): ReactElement {
  return (
    <section
      data-testid="admin-controls-section"
      aria-labelledby="admin-controls-heading"
      className={ADMIN_ZONE}
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 id="admin-controls-heading" className="text-xl font-bold text-stone-900">
            {t('groups.adminControlsHeading')}
          </h2>
          <span className={ADMIN_BADGE}>{t('groups.adminControlsBadge')}</span>
        </div>
        <p className="text-sm text-stone-600">{t('groups.adminControlsSubtitle')}</p>
      </div>
      <div className="grid grid-cols-1 items-stretch gap-6 expanded:grid-cols-2">
        <GroupDrawCard {...drawProps} />
        <GroupExclusionsCard group={g} exclusionsState={exclusionsState} t={t} />
        <GroupWishlistReminderPanel {...reminderProps} />
        <GroupAdminSettingsPanel {...settingsProps} />
        <GroupDangerZoneCard isBusy={isBusy} status={g.status} onAction={onDangerAction} t={t} />
      </div>
    </section>
  );
}

function buildMemberListProps(
  group: GroupDetail,
  state: GroupDetailState,
  onRequestRemoveMember: (member: GroupMember) => void,
  onRequestLeaveGroup: () => void,
  t: TranslateFn,
): GroupMemberListProps {
  return {
    group,
    isBusy: state.isBusy,
    updatingMemberLabelUid: state.updatingMemberLabelUid,
    onUpdateMemberLabel: state.updateMemberLabel,
    onRequestRemoveMember,
    onRequestLeaveGroup,
    t,
  };
}

function buildDrawCardProps(
  group: GroupDetail,
  locale: Locale,
  exclusionsState: GroupExclusionsState,
  drawState: GroupDrawState,
  isBusy: boolean,
  ask: (kind: DrawConfirmKind) => void,
  t: TranslateFn,
): GroupDrawCardProps {
  return {
    group,
    locale,
    feasibility: exclusionsState.feasibility,
    drawState,
    isGroupBusy: isBusy || exclusionsState.isBusy,
    onRequestRunDraw: () => ask('run-draw'),
    onRequestRunRedraw: () => ask('run-redraw'),
    onRequestDiscloseMatchGraph: () => ask('disclose-match-graph'),
    t,
  };
}

function buildReminderPanelProps(
  group: GroupDetail,
  state: GroupDetailState,
  locale: Locale,
  t: TranslateFn,
): GroupWishlistReminderPanelProps {
  return {
    group,
    isBusy: state.isBusy,
    isSending: state.isSendingWishlistReminders,
    onSendReminders: state.sendWishlistReminders,
    locale,
    t,
  };
}

export function GroupDetailPage({
  state: s,
  exclusionsState,
  drawState,
  assignmentState,
  wishlistsState,
  qaState,
  locale,
  t,
}: GroupDetailPageProps): ReactElement {
  const [pendingEntry, setPendingEntry] = useState<PendingEntry | null>(null);
  if (s.status !== 'ready' || !s.group) return renderStatus(s, t);
  const [g, isBusy] = [s.group, s.isBusy];
  const pending = pendingEntry?.groupId === g.id ? pendingEntry.value : null;
  const setPending = (value: PendingConfirmation | null) =>
    setPendingEntry(value ? { groupId: g.id, value } : null);
  const [isAdmin, isDrawn] = [g.currentUser.role === 'ADMIN', g.status === 'DRAWN'];
  const ask = (kind: SimpleKind | DrawConfirmKind) => setPending({ kind });
  const onInv = (inviteEnabled: boolean) =>
    inviteEnabled && isDrawn
      ? setPending({ kind: 'enable-invite-redraw' })
      : void s.updateInviteSettings({ inviteEnabled });
  const onPart = (nextParticipating: boolean) =>
    isDrawn
      ? setPending({ kind: 'toggle-admin-participation-redraw', nextParticipating })
      : void s.updateAdminParticipation({ isParticipating: nextParticipating });
  const onRm = (member: GroupMember) =>
    setPending({ kind: 'remove-member', member, redraw: isDrawn });
  const [onLeave, close] = [() => ask('leave-group'), () => setPending(null)];
  const sp = pending ? buildPendingSpec(pending, s, drawState, t) : null;
  const [title, description, confirmLabel, variant] = sp ?? ['', '', '', 'primary' as const];
  const onConfirm = () => void (sp ? sp[4]().then(close) : close());
  const dialogBusy = isBusy || drawState.isDrawing || drawState.isDisclosing;
  const memP = buildMemberListProps(g, s, onRm, onLeave, t);
  const invP = { state: s, isArchived: g.status === 'ARCHIVED', onToggle: onInv, onAction: ask, t };
  const setP = {
    isBusy,
    group: g,
    locale,
    onSave: s.updateGroup,
    onToggleParticipation: onPart,
    t,
  };
  const dlgP = {
    isBusy: dialogBusy,
    t,
    open: Boolean(sp),
    title,
    description,
    confirmLabel,
    variant,
  };
  const drawP = buildDrawCardProps(g, locale, exclusionsState, drawState, isBusy, ask, t);
  const remP = buildReminderPanelProps(g, s, locale, t);
  return (
    <div className="space-y-6">
      <Link to="/" className={BACK}>
        {t('invites.backToDashboard')}
      </Link>
      {s.actionErrorKey && (
        <p role="alert" className={ERR}>
          {t(s.actionErrorKey)}
        </p>
      )}
      <GroupHeaderCard group={g} locale={locale} t={t} />
      <GroupParticipantWorkspace
        group={g}
        assignmentState={assignmentState}
        wishlistsState={wishlistsState}
        qaState={qaState}
        memberListProps={memP}
        inviteCardProps={isAdmin ? invP : null}
        locale={locale}
        t={t}
      />
      {isAdmin && (
        <GroupAdminControlsSection
          group={g}
          isBusy={isBusy}
          exclusionsState={exclusionsState}
          drawProps={drawP}
          reminderProps={remP}
          settingsProps={setP}
          onDangerAction={ask}
          t={t}
        />
      )}
      <ConfirmActionDialog {...dlgP} onConfirm={onConfirm} onCancel={close} />
    </div>
  );
}
