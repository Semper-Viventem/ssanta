import {
  formatMemberDisplayName,
  resolveMemberNameParts,
  type GroupDetail,
  type GroupMember,
  type I18nMessageKey,
  type UpdateMemberLabelRequestInput,
} from '@ssanta/shared';
import { useState, type ReactElement, type ReactNode } from 'react';
import type { UpdateMemberLabelActionResult } from '../state/use-group-detail';
import { MemberLabelInlineEditor } from './MemberLabelInlineEditor';
import { UserAvatar } from './UserAvatar';
import type { TranslateFn } from './types';

export const INITIAL_VISIBLE_MEMBERS = 5;

const PILL = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold';
const ORG = `${PILL} border border-amber-200 bg-amber-50 text-amber-900`;
const WL_READY = `${PILL} border border-emerald-200 bg-emerald-50 text-emerald-900`;
const WL_MISSING = `${PILL} border border-amber-200 bg-amber-50 text-amber-900`;
const EDIT_ICON_BTN =
  'inline-flex h-12 w-12 medium:h-9 medium:w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-transparent text-stone-500 transition-colors hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800';
const REMOVE_ICON_BTN =
  'inline-flex h-12 w-12 medium:h-9 medium:w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-transparent text-stone-500 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700';
const NOTICE = 'ui-msg border-emerald-200 bg-emerald-50 text-emerald-900';
const LEAVE_BTN =
  'self-start min-h-12 medium:min-h-9 shrink-0 cursor-pointer rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700';
const ROW = 'flex flex-col gap-2 rounded-xl border p-3';

export function selectVisibleMembers(
  members: readonly GroupMember[],
  currentUserUid: string,
  isExpanded: boolean,
): readonly GroupMember[] {
  if (isExpanded || members.length <= INITIAL_VISIBLE_MEMBERS) return members;
  const currentIndex = members.findIndex((m) => m.uid === currentUserUid);
  if (currentIndex >= INITIAL_VISIBLE_MEMBERS) {
    return [...members.slice(0, INITIAL_VISIBLE_MEMBERS - 1), members[currentIndex]!];
  }
  return members.slice(0, INITIAL_VISIBLE_MEMBERS);
}

export interface GroupMemberListProps {
  readonly group: GroupDetail;
  readonly isBusy?: boolean;
  readonly updatingMemberLabelUid?: string | null;
  readonly onUpdateMemberLabel?: (
    memberUid: string,
    input: UpdateMemberLabelRequestInput,
  ) => Promise<UpdateMemberLabelActionResult>;
  readonly onRequestRemoveMember?: (member: GroupMember) => void;
  readonly onRequestLeaveGroup?: () => void;
  readonly footer?: ReactNode;
  readonly t: TranslateFn;
}

function MemberAvatar({ member: m }: { readonly member: GroupMember }): ReactElement {
  const { primary } = resolveMemberNameParts(m.displayName, m.adminLabel);
  const ariaLabel = formatMemberDisplayName(m.displayName, m.adminLabel);
  return (
    <UserAvatar displayName={primary} ariaLabel={ariaLabel} avatarUrl={m.avatarUrl} size="sm" />
  );
}

function EditLabelIcon(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function RemoveMemberIcon(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <line x1="22" y1="11" x2="16" y2="11" />
    </svg>
  );
}

function MemberWishlistStatusPill({
  hasWishlist,
  t,
}: {
  readonly hasWishlist: boolean;
  readonly t: TranslateFn;
}): ReactElement {
  return (
    <span
      data-testid={hasWishlist ? 'member-wishlist-ready' : 'member-wishlist-missing'}
      className={hasWishlist ? WL_READY : WL_MISSING}
    >
      {t(hasWishlist ? 'wishlists.statusReady' : 'wishlists.statusMissing')}
    </span>
  );
}

function MemberIdentity({
  member: m,
  adminViewer,
  t,
}: {
  readonly member: GroupMember;
  readonly adminViewer: boolean;
  readonly t: TranslateFn;
}): ReactElement {
  const isAdm = m.role === 'ADMIN';
  const rCls = isAdm ? 'bg-indigo-100 text-indigo-900' : 'bg-slate-100 text-slate-800';
  const nameParts = resolveMemberNameParts(m.displayName, m.adminLabel);
  return (
    <div className="flex min-w-0 items-center gap-3">
      <MemberAvatar member={m} />
      <div className="min-w-0 space-y-1">
        <p className="break-words text-sm font-semibold text-slate-900">
          {nameParts.primary}
          {nameParts.secondary !== null && (
            <>
              {' '}
              <span className="text-xs font-normal text-slate-500">({nameParts.secondary})</span>
            </>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`${PILL} ${rCls}`}>
            {t(isAdm ? 'dashboard.roleAdmin' : 'dashboard.roleMember')}
          </span>
          {!m.isParticipating && (
            <span className={ORG}>{t('dashboard.nonParticipatingBadge')}</span>
          )}
          {adminViewer && m.isParticipating && m.hasWishlist !== null && (
            <MemberWishlistStatusPill hasWishlist={m.hasWishlist} t={t} />
          )}
        </div>
      </div>
    </div>
  );
}

interface MemberRowActionsProps {
  readonly member: GroupMember;
  readonly canEdit: boolean;
  readonly canRemove: boolean;
  readonly isEditing: boolean;
  readonly disabled: boolean;
  readonly formattedName: string;
  readonly onToggleEdit: () => void;
  readonly onRemove?: ((member: GroupMember) => void) | undefined;
  readonly t: TranslateFn;
}

function MemberRowActions({
  member: m,
  canEdit,
  canRemove,
  isEditing,
  disabled,
  formattedName,
  onToggleEdit,
  onRemove,
  t,
}: MemberRowActionsProps): ReactElement | null {
  if (!canEdit && !canRemove) return null;
  const removeLabel = t('members.removeButton');
  return (
    <div className="flex shrink-0 items-center gap-1">
      {canEdit && (
        <button
          type="button"
          disabled={disabled}
          aria-label={t('members.editLabelAriaLabel', { name: formattedName })}
          aria-expanded={isEditing}
          title={t('members.editLabelButton')}
          onClick={onToggleEdit}
          className={EDIT_ICON_BTN}
        >
          <EditLabelIcon />
        </button>
      )}
      {canRemove && (
        <button
          type="button"
          disabled={disabled}
          aria-label={removeLabel}
          title={removeLabel}
          onClick={() => onRemove?.(m)}
          className={REMOVE_ICON_BTN}
        >
          <RemoveMemberIcon />
        </button>
      )}
    </div>
  );
}

interface MemberListRowProps {
  readonly member: GroupMember;
  readonly group: GroupDetail;
  readonly isBusy: boolean;
  readonly isEditing: boolean;
  readonly isRowLabelSaving: boolean;
  readonly isAnyLabelSaving: boolean;
  readonly onStartEdit: (memberUid: string) => void;
  readonly onCancelEdit: () => void;
  readonly onSaveLabel: (
    memberUid: string,
    input: UpdateMemberLabelRequestInput,
  ) => Promise<UpdateMemberLabelActionResult>;
  readonly onLabelSuccess: (cleared: boolean) => void;
  readonly onRequestRemoveMember?: ((member: GroupMember) => void) | undefined;
  readonly onRequestLeaveGroup?: (() => void) | undefined;
  readonly t: TranslateFn;
}

function MemberListRow({
  member: m,
  group: g,
  isBusy,
  isEditing,
  isRowLabelSaving,
  isAnyLabelSaving,
  onStartEdit,
  onCancelEdit,
  onSaveLabel,
  onLabelSuccess,
  onRequestRemoveMember,
  onRequestLeaveGroup,
  t,
}: MemberListRowProps): ReactElement {
  const adminV = g.currentUser.role === 'ADMIN';
  const postDraw = g.status === 'DRAWN' || g.status === 'REDRAW_REQUIRED';
  const [self, isAdm] = [m.uid === g.currentUser.uid, m.role === 'ADMIN'];
  const tone = self ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-white';
  const canEdit = adminV && g.status !== 'ARCHIVED';
  const rm = canEdit && !isAdm;
  const lv = !adminV && self && g.status === 'OPEN';
  const actionDisabled = isBusy || isAnyLabelSaving;
  const formattedName = formatMemberDisplayName(m.displayName, m.adminLabel);
  return (
    <li
      data-member-uid={m.uid}
      data-current-user={String(self)}
      aria-current={self ? 'true' : undefined}
      className={`${ROW} ${tone}`}
    >
      <div className="flex items-center justify-between gap-2.5">
        <MemberIdentity member={m} adminViewer={adminV} t={t} />
        <MemberRowActions
          member={m}
          canEdit={canEdit}
          canRemove={rm}
          isEditing={isEditing}
          disabled={actionDisabled}
          formattedName={formattedName}
          onToggleEdit={() => (isEditing ? onCancelEdit() : onStartEdit(m.uid))}
          onRemove={onRequestRemoveMember}
          t={t}
        />
      </div>
      {canEdit && isEditing && (
        <MemberLabelInlineEditor
          key={m.uid}
          member={m}
          isSaving={isRowLabelSaving}
          onSave={(input) => onSaveLabel(m.uid, input)}
          onCancel={onCancelEdit}
          onSuccess={onLabelSuccess}
          t={t}
        />
      )}
      {lv && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => onRequestLeaveGroup?.()}
          className={LEAVE_BTN}
        >
          {t('members.leaveButton')}
        </button>
      )}
      {!adminV && self && postDraw && (
        <p className="text-xs text-slate-600">{t('members.leaveDisabledPostDraw')}</p>
      )}
    </li>
  );
}

const FALLBACK_SAVE_RESULT: UpdateMemberLabelActionResult = {
  ok: false,
  errorKey: 'common.unexpectedError',
};

function useMemberLabelEditorState(g: GroupDetail, visibleMembers: readonly GroupMember[]) {
  const [trackedGroupId, setTrackedGroupId] = useState(g.id);
  const [editingEntry, setEditingEntry] = useState<string | null>(null);
  const [noticeEntry, setNoticeEntry] = useState<I18nMessageKey | null>(null);
  const isEditingVisible =
    editingEntry !== null && visibleMembers.some((m) => m.uid === editingEntry);

  if (trackedGroupId !== g.id) {
    setTrackedGroupId(g.id);
    setEditingEntry(null);
    setNoticeEntry(null);
  } else if (editingEntry !== null && (g.status === 'ARCHIVED' || !isEditingVisible)) {
    setEditingEntry(null);
  }

  const editingUid =
    trackedGroupId === g.id && g.status !== 'ARCHIVED' && isEditingVisible ? editingEntry : null;
  const noticeKey = trackedGroupId === g.id ? noticeEntry : null;
  const onStartEdit = (uid: string) => {
    setNoticeEntry(null);
    setEditingEntry(uid);
  };
  const onCancelEdit = () => setEditingEntry(null);
  const onLabelSuccess = (cleared: boolean) => {
    setEditingEntry(null);
    setNoticeEntry(cleared ? 'members.labelClearedNotice' : 'members.labelSavedNotice');
  };
  return { editingUid, noticeKey, onStartEdit, onCancelEdit, onLabelSuccess };
}

export function GroupMemberList(p: GroupMemberListProps): ReactElement {
  const {
    group: g,
    isBusy = false,
    updatingMemberLabelUid = null,
    onUpdateMemberLabel,
    onRequestRemoveMember,
    onRequestLeaveGroup,
    footer,
    t,
  } = p;
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const isExpanded = expandedGroupId === g.id;
  const hasMoreMembers = g.members.length > INITIAL_VISIBLE_MEMBERS;
  const visibleMembers = selectVisibleMembers(g.members, g.currentUser.uid, isExpanded);
  const { editingUid, noticeKey, onStartEdit, onCancelEdit, onLabelSuccess } =
    useMemberLabelEditorState(g, visibleMembers);
  const isAnyLabelSaving = updatingMemberLabelUid !== null;
  const saveLabel = onUpdateMemberLabel ?? (() => Promise.resolve(FALLBACK_SAVE_RESULT));
  const onToggleExpand = () => setExpandedGroupId(isExpanded ? null : g.id);
  return (
    <section data-testid="group-members-card" className="ui-card space-y-4">
      <div className="space-y-1">
        <h3 className="text-lg font-semibold text-slate-900">
          {t('members.sectionTitle', { count: g.members.length })}
        </h3>
        <p className="text-sm text-slate-600">
          {t('members.participatingSummary', { count: g.participatingCount })}
        </p>
      </div>
      {noticeKey && (
        <p role="status" aria-live="polite" className={NOTICE}>
          {t(noticeKey)}
        </p>
      )}
      <ul className="space-y-2.5">
        {visibleMembers.map((m) => (
          <MemberListRow
            key={m.uid}
            member={m}
            group={g}
            isBusy={isBusy}
            isEditing={editingUid === m.uid}
            isRowLabelSaving={updatingMemberLabelUid === m.uid}
            isAnyLabelSaving={isAnyLabelSaving}
            onStartEdit={onStartEdit}
            onCancelEdit={onCancelEdit}
            onSaveLabel={saveLabel}
            onLabelSuccess={onLabelSuccess}
            onRequestRemoveMember={onRequestRemoveMember}
            onRequestLeaveGroup={onRequestLeaveGroup}
            t={t}
          />
        ))}
      </ul>
      {hasMoreMembers && (
        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={onToggleExpand}
          className="ui-b2 w-full"
        >
          {isExpanded
            ? t('members.showFewerButton')
            : t('members.showAllButton', { count: g.members.length })}
        </button>
      )}
      {footer && <div className="border-t border-emerald-900/10 pt-5">{footer}</div>}
    </section>
  );
}
