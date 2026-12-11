import { HttpsUrlSchema, type GifteeSummary, type GroupDetail } from '@ssanta/shared';
import { useState, type ReactElement } from 'react';
import { isGroupEffectivelyDrawn, type MyAssignmentState } from '../state/use-my-assignment';
import { deriveInitials } from './ProfileAvatarPreview';
import type { TranslateFn } from './types';

const CARD =
  'rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-amber-50/50 to-rose-50/40 p-5 shadow-sm shadow-emerald-950/10 medium:p-6 space-y-4';
const BADGE =
  'inline-flex items-center rounded-full border border-amber-300/70 bg-amber-50 px-3 py-0.5 text-xs font-semibold text-amber-950';
const IMG = 'h-14 w-14 shrink-0 rounded-full border-2 border-amber-200 object-cover shadow-xs';
const INIT =
  'flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-emerald-800 text-lg font-bold text-white ring-2 ring-amber-200 select-none';
const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const REVEAL =
  'flex flex-col gap-3 rounded-xl border border-emerald-200/80 bg-white/90 p-4 medium:flex-row medium:items-center';
const HDR = 'flex flex-wrap items-center justify-between gap-2';

export interface MyAssignmentCardProps {
  readonly group: GroupDetail;
  readonly assignmentState: MyAssignmentState;
  readonly t: TranslateFn;
}

function GifteeAvatar({ giftee: g }: { readonly giftee: GifteeSummary }): ReactElement {
  const url = g.avatarUrl?.trim() ?? '';
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const failed = failedUrl === url;
  const a = { src: url, alt: g.displayName, referrerPolicy: 'no-referrer' as const };
  return url && HttpsUrlSchema.safeParse(url).success && !failed ? (
    <img {...a} onError={() => setFailedUrl(url)} className={IMG} />
  ) : (
    <div role="img" aria-label={g.displayName} className={INIT}>
      {deriveInitials(g.displayName)}
    </div>
  );
}

export function MyAssignmentCard({
  group: g,
  assignmentState: st,
  t,
}: MyAssignmentCardProps): ReactElement | null {
  const active = g.activeDrawRound;
  if (!isGroupEffectivelyDrawn(g.status, g.preArchiveStatus) || !active) return null;
  const round = st.assignment?.roundNumber ?? active.roundNumber;
  const badge = <span className={BADGE}>{t('assignment.roundBadge', { round })}</span>;
  if (!g.currentUser.isParticipating) {
    return (
      <section data-testid="my-assignment-non-participating" className="ui-card space-y-2">
        <div className={HDR}>
          <h3 className="text-lg font-semibold text-slate-900">
            {t('assignment.nonParticipatingTitle')}
          </h3>
          {badge}
        </div>
        <p className="text-sm text-slate-600">{t('assignment.nonParticipatingBody')}</p>
      </section>
    );
  }
  return (
    <section data-testid="my-assignment-card" className={CARD}>
      <div className={HDR}>
        <h3 className="text-lg font-bold text-emerald-950">{t('assignment.cardTitle')}</h3>
        {badge}
      </div>
      {(st.status === 'loading' || st.status === 'idle') && (
        <p role="status" aria-live="polite" className="text-sm text-emerald-900/80">
          {t('assignment.loading')}
        </p>
      )}
      {st.status === 'error' && (
        <div className="space-y-3">
          <p role="alert" className={ERR}>
            {t(st.errorKey ?? 'assignment.loadError')}
          </p>
          <button type="button" onClick={st.reload} className="ui-b2">
            {t('common.retry')}
          </button>
        </div>
      )}
      {st.status === 'ready' && st.assignment && (
        <div className={REVEAL}>
          <GifteeAvatar giftee={st.assignment.giftee} />
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-medium text-emerald-900/80">
              {t('assignment.buyingForLead')}
            </p>
            <p
              data-testid="assigned-giftee-name"
              className="break-words text-2xl font-bold text-emerald-950"
            >
              {st.assignment.giftee.displayName}
            </p>
            <p
              data-testid="assignment-wishlist-summary"
              className="text-xs font-medium text-emerald-900/80"
            >
              {st.assignment.gifteeWishlistSummary &&
              st.assignment.gifteeWishlistSummary.itemCount > 0
                ? t('assignment.wishlistItemsCount', {
                    count: st.assignment.gifteeWishlistSummary.itemCount,
                  })
                : t('assignment.wishlistEmptySummary')}
            </p>
          </div>
        </div>
      )}
      {g.status === 'ARCHIVED' && (
        <p className="text-xs font-medium text-slate-600">
          {t('assignment.archivedReadOnlyHint', { round })}
        </p>
      )}
    </section>
  );
}
