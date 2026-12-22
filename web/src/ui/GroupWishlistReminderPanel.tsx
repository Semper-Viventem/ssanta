import type { GroupDetail, I18nMessageKey, Locale } from '@ssanta/shared';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { formatIsoTimestamp } from '../state/formatters';
import type { WishlistReminderActionResult } from '../state/use-group-detail';
import type { TranslateFn } from './types';

const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const SUCCESS = 'ui-msg border-emerald-200 bg-emerald-50 text-emerald-950';
const WARN = 'ui-msg border-amber-200 bg-amber-50 text-amber-950';
const MUTED = 'ui-msg border-slate-200 bg-slate-50 text-slate-700';

interface ReminderFeedback {
  readonly kind: 'success' | 'partial' | 'none' | 'error';
  readonly key: I18nMessageKey;
  readonly params?: Readonly<Record<string, string | number>>;
}

type FeedbackEntry = { readonly groupId: string; readonly value: ReminderFeedback };

export interface GroupWishlistReminderPanelProps {
  readonly group: GroupDetail;
  readonly isBusy?: boolean;
  readonly isSending?: boolean;
  readonly onSendReminders: () => Promise<WishlistReminderActionResult>;
  readonly locale: Locale;
  readonly t: TranslateFn;
  readonly nowMs?: number;
}

function buildReminderFeedback(outcome: WishlistReminderActionResult): ReminderFeedback {
  if (!outcome.ok) {
    return { kind: 'error', key: outcome.errorKey };
  }
  const { attemptedCount, sentCount, failedCount } = outcome.result;
  if (attemptedCount === 0) {
    return { kind: 'none', key: 'wishlists.reminderSentNoneNeeded' };
  }
  if (failedCount > 0) {
    return {
      kind: 'partial',
      key: 'wishlists.reminderSentPartial',
      params: { sent: sentCount, attempted: attemptedCount },
    };
  }
  return {
    kind: 'success',
    key: 'wishlists.reminderSentSuccess',
    params: { count: sentCount },
  };
}

function renderFeedbackNotice(
  feedback: ReminderFeedback | null,
  t: TranslateFn,
): ReactElement | null {
  if (feedback === null) return null;
  const text = t(feedback.key, feedback.params);
  if (feedback.kind === 'error') {
    return (
      <p role="alert" className={ERR}>
        {text}
      </p>
    );
  }
  return (
    <p role="status" aria-live="polite" className={feedback.kind === 'partial' ? WARN : SUCCESS}>
      {text}
    </p>
  );
}

function renderStatusSummary(
  participatingCount: number,
  missingCount: number,
  t: TranslateFn,
): ReactElement {
  if (participatingCount === 0) {
    return <p className={MUTED}>{t('wishlists.reminderNoParticipants')}</p>;
  }
  if (missingCount === 0) {
    return <p className={SUCCESS}>{t('wishlists.reminderAllReady')}</p>;
  }
  const text =
    missingCount === 1
      ? t('wishlists.reminderMissingSummaryOne')
      : t('wishlists.reminderMissingSummary', { count: missingCount });
  return <p className="text-sm font-medium text-stone-800">{text}</p>;
}

function useWishlistReminderSubmission(o: {
  readonly groupId: string;
  readonly canSend: boolean;
  readonly onSendReminders: () => Promise<WishlistReminderActionResult>;
}) {
  const { groupId, canSend, onSendReminders } = o;
  const [feedback, setFeedback] = useState<FeedbackEntry | null>(null);
  const [localSendingGroupId, setLocalSendingGroupId] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const submitGenRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      submitGenRef.current += 1;
      submittingRef.current = false;
    };
  }, []);

  useEffect(() => {
    submitGenRef.current += 1;
    submittingRef.current = false;
    setFeedback((prev) => (prev?.groupId === groupId ? prev : null));
    setLocalSendingGroupId((prev) => (prev === groupId ? prev : null));
  }, [groupId]);

  const handleSend = async (): Promise<void> => {
    if (!canSend || submittingRef.current) return;
    const reqGroupId = groupId;
    const gen = submitGenRef.current;
    submittingRef.current = true;
    setLocalSendingGroupId(reqGroupId);
    setFeedback(null);
    try {
      const outcome = await onSendReminders();
      if (!mountedRef.current || submitGenRef.current !== gen) return;
      setFeedback({ groupId: reqGroupId, value: buildReminderFeedback(outcome) });
    } catch {
      if (!mountedRef.current || submitGenRef.current !== gen) return;
      setFeedback({
        groupId: reqGroupId,
        value: { kind: 'error', key: 'errors.wishlistReminderDeliveryFailed' },
      });
    } finally {
      if (submitGenRef.current === gen) {
        submittingRef.current = false;
        if (mountedRef.current) {
          setLocalSendingGroupId((prev) => (prev === reqGroupId ? null : prev));
        }
      }
    }
  };

  return {
    feedback: feedback?.groupId === groupId ? feedback.value : null,
    isLocalSending: localSendingGroupId === groupId,
    handleSend,
  };
}

export function GroupWishlistReminderPanel(p: GroupWishlistReminderPanelProps): ReactElement {
  const { group, isBusy = false, isSending = false, onSendReminders, locale, t, nowMs } = p;
  const isArchived = group.status === 'ARCHIVED';
  const participatingCount = group.members.filter((m) => m.isParticipating).length;
  const missingCount = group.members.filter(
    (m) => m.isParticipating && m.hasWishlist === false,
  ).length;
  const lastSentAt = group.wishlistReminder?.lastSentAt ?? null;
  const nextAvailableAt = group.wishlistReminder?.nextAvailableAt ?? null;
  const effectiveNowMs = nowMs ?? Date.now();
  const nextAvailableMs = nextAvailableAt !== null ? Date.parse(nextAvailableAt) : Number.NaN;
  const isCooldownActive =
    nextAvailableAt !== null &&
    Number.isFinite(nextAvailableMs) &&
    nextAvailableMs > effectiveNowMs;

  const canSendBase = !isArchived && !isBusy && !isSending && missingCount > 0 && !isCooldownActive;
  const { feedback, isLocalSending, handleSend } = useWishlistReminderSubmission({
    groupId: group.id,
    canSend: canSendBase,
    onSendReminders,
  });
  const isCurrentlySending = isSending || isLocalSending;
  const canSend = canSendBase && !isLocalSending;

  return (
    <section
      data-testid="wishlist-reminder-panel"
      className="ui-card flex h-full min-w-0 flex-col justify-between gap-4 expanded:col-span-2"
    >
      <div className="space-y-3">
        <div className="space-y-1">
          <h3 className="text-lg font-semibold text-stone-900">
            {t('wishlists.reminderSectionTitle')}
          </h3>
          <p className="text-sm text-stone-600">{t('wishlists.reminderSubtitle')}</p>
        </div>
        {renderStatusSummary(participatingCount, missingCount, t)}
        {isArchived && <p className={MUTED}>{t('wishlists.reminderDisabledArchived')}</p>}
        {isCooldownActive && nextAvailableAt !== null && (
          <p data-testid="wishlist-reminder-cooldown" className={WARN}>
            {t('wishlists.reminderCooldownNotice', {
              time: formatIsoTimestamp(nextAvailableAt, locale),
            })}
          </p>
        )}
        {!isCooldownActive && lastSentAt !== null && (
          <p data-testid="wishlist-reminder-last-sent" className="text-xs text-stone-600">
            {t('wishlists.reminderLastSentNotice', {
              time: formatIsoTimestamp(lastSentAt, locale),
            })}
          </p>
        )}
        {renderFeedbackNotice(feedback, t)}
      </div>
      <div>
        <button
          type="button"
          disabled={!canSend}
          onClick={() => void handleSend()}
          className="ui-b1 min-h-12 medium:min-h-9"
        >
          {t(
            isCurrentlySending ? 'wishlists.reminderSendingButton' : 'wishlists.reminderSendButton',
          )}
        </button>
      </div>
    </section>
  );
}
