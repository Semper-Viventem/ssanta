import { HttpsUrlSchema, type GroupDetail, type GroupMember } from '@ssanta/shared';
import { useState, type ReactElement, type ReactNode } from 'react';
import { deriveInitials } from './ProfileAvatarPreview';
import type { TranslateFn } from './types';

export const INITIAL_VISIBLE_MEMBERS = 5;

const PILL = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold';
const ORG = `${PILL} border border-amber-200 bg-amber-50 text-amber-900`;
const DANGER =
  'min-h-12 shrink-0 cursor-pointer rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-50 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700';
const AV_IMG = 'h-10 w-10 shrink-0 rounded-full border border-slate-200 object-cover';
const AV_TXT =
  'flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-800 text-sm font-bold text-white select-none';
const ROW =
  'flex flex-col gap-3 rounded-xl border p-3.5 medium:flex-row medium:items-center medium:justify-between wide:flex-col wide:items-stretch';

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
  readonly onRequestRemoveMember?: (member: GroupMember) => void;
  readonly onRequestLeaveGroup?: () => void;
  readonly footer?: ReactNode;
  readonly t: TranslateFn;
}

function MemberAvatar({ member: m }: { readonly member: GroupMember }): ReactElement {
  const url = m.avatarUrl?.trim() ?? '';
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const failed = failedUrl === url;
  const a = { src: url, alt: m.displayName, referrerPolicy: 'no-referrer' as const };
  return url && HttpsUrlSchema.safeParse(url).success && !failed ? (
    <img {...a} onError={() => setFailedUrl(url)} className={AV_IMG} />
  ) : (
    <div role="img" aria-label={m.displayName} className={AV_TXT}>
      {deriveInitials(m.displayName)}
    </div>
  );
}

interface MemberListRowProps {
  readonly member: GroupMember;
  readonly group: GroupDetail;
  readonly isBusy: boolean;
  readonly onRequestRemoveMember?: ((member: GroupMember) => void) | undefined;
  readonly onRequestLeaveGroup?: (() => void) | undefined;
  readonly t: TranslateFn;
}

function MemberListRow({
  member: m,
  group: g,
  isBusy,
  onRequestRemoveMember,
  onRequestLeaveGroup,
  t,
}: MemberListRowProps): ReactElement {
  const adminV = g.currentUser.role === 'ADMIN';
  const postDraw = g.status === 'DRAWN' || g.status === 'REDRAW_REQUIRED';
  const [self, isAdm] = [m.uid === g.currentUser.uid, m.role === 'ADMIN'];
  const rCls = isAdm ? 'bg-indigo-100 text-indigo-900' : 'bg-slate-100 text-slate-800';
  const tone = self ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-white';
  const rm = adminV && !isAdm && g.status !== 'ARCHIVED';
  const lv = !adminV && self && g.status === 'OPEN';
  const act = (label: string, onClick: () => void) => (
    <button type="button" disabled={isBusy} onClick={onClick} className={DANGER}>
      {label}
    </button>
  );
  return (
    <li
      data-member-uid={m.uid}
      data-current-user={String(self)}
      aria-current={self ? 'true' : undefined}
      className={`${ROW} ${tone}`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <MemberAvatar member={m} />
        <div className="min-w-0 space-y-1">
          <p className="break-words text-sm font-semibold text-slate-900">{m.displayName}</p>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`${PILL} ${rCls}`}>
              {t(isAdm ? 'dashboard.roleAdmin' : 'dashboard.roleMember')}
            </span>
            {!m.isParticipating && (
              <span className={ORG}>{t('dashboard.nonParticipatingBadge')}</span>
            )}
          </div>
        </div>
      </div>
      {rm && act(t('members.removeButton'), () => onRequestRemoveMember?.(m))}
      {lv && act(t('members.leaveButton'), () => onRequestLeaveGroup?.())}
      {!adminV && self && postDraw && (
        <p className="max-w-xs wide:max-w-none text-xs text-slate-600">
          {t('members.leaveDisabledPostDraw')}
        </p>
      )}
    </li>
  );
}

export function GroupMemberList(p: GroupMemberListProps): ReactElement {
  const { group: g, isBusy = false, onRequestRemoveMember, onRequestLeaveGroup, footer, t } = p;
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const isExpanded = expandedGroupId === g.id;
  const hasMoreMembers = g.members.length > INITIAL_VISIBLE_MEMBERS;
  const visibleMembers = selectVisibleMembers(g.members, g.currentUser.uid, isExpanded);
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
      <ul className="space-y-2.5">
        {visibleMembers.map((m) => (
          <MemberListRow
            key={m.uid}
            member={m}
            group={g}
            isBusy={isBusy}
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
          onClick={() => setExpandedGroupId(isExpanded ? null : g.id)}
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
