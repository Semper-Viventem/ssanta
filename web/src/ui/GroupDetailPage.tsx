import type { GroupMember, I18nMessageKey, Locale } from '@ssanta/shared';
import { useEffect, useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import type { GroupDetailState } from '../state/use-group-detail';
import { ConfirmActionDialog, type ConfirmDialogVariant } from './ConfirmActionDialog';
import { GroupAdminSettingsPanel } from './GroupAdminSettingsPanel';
import { GroupDangerZoneCard, type DangerZoneAction } from './GroupDangerZoneCard';
import { GroupHeaderCard } from './GroupHeaderCard';
import { GroupInviteCard, type InviteAction } from './GroupInviteCard';
import { GroupMemberList } from './GroupMemberList';
import type { TranslateFn } from './types';

type SimpleKind = 'leave-group' | DangerZoneAction | InviteAction;
type PendingConfirmation =
  | { readonly kind: 'remove-member'; readonly member: GroupMember; readonly redraw: boolean }
  | { readonly kind: SimpleKind | 'enable-invite-redraw' }
  | { readonly kind: 'toggle-admin-participation-redraw'; readonly nextParticipating: boolean };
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
  readonly locale: Locale;
  readonly t: TranslateFn;
}

function buildPendingSpec(p: PendingConfirmation, s: GroupDetailState, t: TranslateFn): Spec {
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
    const run = () => s.removeMember(p.member.uid, p.redraw ? RD : undefined);
    return [p.redraw ? t(RW) : rb, `${p.member.displayName} — ${t(dk)}`, rb, v, run];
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

export function GroupDetailPage({ state: s, locale, t }: GroupDetailPageProps): ReactElement {
  const [pending, setPending] = useState<PendingConfirmation | null>(null);
  useEffect(() => setPending(null), [s.group?.id]);
  if (s.status !== 'ready' || !s.group) return renderStatus(s, t);
  const [g, isBusy] = [s.group, s.isBusy];
  const [isAdmin, isDrawn] = [g.currentUser.role === 'ADMIN', g.status === 'DRAWN'];
  const ask = (kind: SimpleKind) => setPending({ kind });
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
  const sp = pending ? buildPendingSpec(pending, s, t) : null;
  const [title, description, confirmLabel, variant] = sp ?? ['', '', '', 'primary' as const];
  const onConfirm = () => void (sp ? sp[4]().then(close) : close());
  const sh = { isBusy, t };
  const memP = { ...sh, group: g, onRequestRemoveMember: onRm, onRequestLeaveGroup: onLeave };
  const invP = { state: s, isArchived: g.status === 'ARCHIVED', onToggle: onInv, onAction: ask, t };
  const setP = { ...sh, group: g, locale, onSave: s.updateGroup, onToggleParticipation: onPart };
  const dlgP = { ...sh, open: Boolean(sp), title, description, confirmLabel, variant };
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
      <GroupMemberList {...memP} />
      {isAdmin && (
        <>
          <GroupInviteCard {...invP} />
          <GroupAdminSettingsPanel {...setP} />
          <GroupDangerZoneCard {...sh} status={g.status} onAction={ask} />
        </>
      )}
      <ConfirmActionDialog {...dlgP} onConfirm={onConfirm} onCancel={close} />
    </div>
  );
}
