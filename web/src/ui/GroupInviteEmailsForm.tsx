import type { GroupStatus, I18nMessageKey, InviteCredentials } from '@ssanta/shared';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { parseInviteEmailInput } from '../state/invite-email-input';
import type { SendInviteEmailsActionResult } from '../state/use-group-detail';
import type { TranslateFn } from './types';

const EMAIL_TEXTAREA_ROWS = 3;
const QUOTA_PILL =
  'inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700';
const MUTED = 'ui-msg border-slate-200 bg-slate-50 text-slate-700';
const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const SUCCESS = 'ui-msg border-emerald-200 bg-emerald-50 text-emerald-950';
const WARN = 'ui-msg border-amber-200 bg-amber-50 text-amber-950';

interface EmailFormFeedback {
  readonly kind: 'error' | 'success' | 'partial';
  readonly key: I18nMessageKey;
  readonly params?: Readonly<Record<string, string | number>>;
}

export interface GroupInviteEmailsFormProps {
  readonly groupId: string;
  readonly groupStatus: GroupStatus;
  readonly inviteCredentials: InviteCredentials;
  readonly isArchived: boolean;
  readonly isSending: boolean;
  readonly isGroupBusy?: boolean;
  readonly onSendInviteEmails: (emails: readonly string[]) => Promise<SendInviteEmailsActionResult>;
  readonly t: TranslateFn;
}

function resolveDisabledReasonKey(
  groupStatus: GroupStatus,
  isArchived: boolean,
  inv: InviteCredentials,
  remaining: number,
): I18nMessageKey | null {
  if (isArchived || groupStatus === 'ARCHIVED') return 'invites.emailDisabledArchived';
  if (groupStatus === 'DRAWN') return 'invites.emailDisabledDrawn';
  if (!inv.inviteEnabled || !inv.hasActiveToken || !inv.inviteUrl) {
    return 'invites.emailDisabledPausedOrRevoked';
  }
  if (remaining <= 0) return 'invites.emailDisabledQuotaReached';
  return null;
}

function buildSuccessFeedback(sentCount: number, requestedCount: number): EmailFormFeedback {
  return sentCount < requestedCount
    ? {
        kind: 'partial',
        key: 'invites.emailSentPartial',
        params: { sent: sentCount, requested: requestedCount },
      }
    : { kind: 'success', key: 'invites.emailSentSuccess', params: { count: sentCount } };
}

function renderFeedbackNotice(
  feedback: EmailFormFeedback | null,
  errorId: string,
  t: TranslateFn,
): ReactElement | null {
  if (feedback === null) return null;
  const text = t(feedback.key, feedback.params);
  if (feedback.kind === 'error') {
    return (
      <p id={errorId} role="alert" className={ERR}>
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

interface InviteEmailSubmissionOptions {
  readonly groupId: string;
  readonly remaining: number;
  readonly isUnavailable: boolean;
  readonly isSending: boolean;
  readonly isGroupBusy: boolean;
  readonly onSendInviteEmails: (emails: readonly string[]) => Promise<SendInviteEmailsActionResult>;
}

interface InviteEmailSubmissionState {
  readonly draft: string;
  readonly feedback: EmailFormFeedback | null;
  readonly updateDraft: (value: string) => void;
  readonly handleSubmit: (e: FormEvent<HTMLFormElement>) => Promise<void>;
}

function useInviteEmailSubmission(o: InviteEmailSubmissionOptions): InviteEmailSubmissionState {
  const { groupId, remaining, isUnavailable, isSending, isGroupBusy, onSendInviteEmails } = o;
  const [trackedGroupId, setTrackedGroupId] = useState(groupId);
  const [draft, setDraft] = useState('');
  const [feedback, setFeedback] = useState<EmailFormFeedback | null>(null);
  const submittingRef = useRef(false);
  const submitGenRef = useRef(0);
  const mountedRef = useRef(true);

  if (trackedGroupId !== groupId) {
    setTrackedGroupId(groupId);
    setDraft('');
    setFeedback(null);
  }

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
  }, [groupId]);

  const updateDraft = (value: string): void => {
    setDraft(value);
    if (feedback !== null) setFeedback(null);
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (isUnavailable || isSending || isGroupBusy || submittingRef.current) return;
    const parsed = parseInviteEmailInput(draft);
    if (!parsed.ok) {
      setFeedback({ kind: 'error', key: parsed.errorKey });
      return;
    }
    if (parsed.emails.length > remaining) {
      setFeedback({
        kind: 'error',
        key: 'invites.emailClientQuotaExceeded',
        params: { remaining },
      });
      return;
    }
    const gen = ++submitGenRef.current;
    submittingRef.current = true;
    try {
      const result = await onSendInviteEmails(parsed.emails);
      if (!mountedRef.current || submitGenRef.current !== gen) return;
      if (!result.ok) {
        setFeedback({ kind: 'error', key: result.errorKey });
        return;
      }
      setDraft('');
      setFeedback(buildSuccessFeedback(result.sentCount, result.requestedCount));
    } finally {
      if (submitGenRef.current === gen) {
        submittingRef.current = false;
      }
    }
  };

  return { draft, feedback, updateDraft, handleSubmit };
}

export function GroupInviteEmailsForm(p: GroupInviteEmailsFormProps): ReactElement {
  const { groupId, groupStatus, inviteCredentials: inv, isArchived, isSending, t } = p;
  const isGroupBusy = p.isGroupBusy ?? false;
  const [inputId, hintId, errorId] = [useId(), useId(), useId()];
  const remaining = Math.max(0, inv.inviteEmailCap - inv.inviteEmailCount);
  const disabledReasonKey = resolveDisabledReasonKey(groupStatus, isArchived, inv, remaining);
  const isUnavailable = disabledReasonKey !== null;
  const { draft, feedback, updateDraft, handleSubmit } = useInviteEmailSubmission({
    groupId,
    remaining,
    isUnavailable,
    isSending,
    isGroupBusy,
    onSendInviteEmails: p.onSendInviteEmails,
  });

  const describedBy = feedback?.kind === 'error' ? `${hintId} ${errorId}` : hintId;
  return (
    <form
      noValidate
      data-testid="group-invite-emails-form"
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-3 border-t border-slate-200 pt-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-slate-900">{t('invites.emailSectionTitle')}</h4>
        <span data-testid="invite-email-quota" className={QUOTA_PILL}>
          {t('invites.emailQuotaBadge', { used: inv.inviteEmailCount, cap: inv.inviteEmailCap })}
        </span>
      </div>
      {disabledReasonKey !== null && <p className={MUTED}>{t(disabledReasonKey)}</p>}
      <div className="space-y-1.5">
        <label htmlFor={inputId} className="block text-xs font-medium text-slate-700">
          {t('invites.emailInputLabel')}
        </label>
        <textarea
          id={inputId}
          rows={EMAIL_TEXTAREA_ROWS}
          value={draft}
          onChange={(e) => updateDraft(e.target.value)}
          placeholder={t('invites.emailInputPlaceholder')}
          disabled={isUnavailable || isSending}
          aria-invalid={feedback?.kind === 'error'}
          aria-describedby={describedBy}
          className="ui-in min-h-24 w-full resize-y py-2.5"
        />
        <p id={hintId} className="text-xs text-slate-600">
          {t('invites.emailInputHint')}
        </p>
      </div>
      {renderFeedbackNotice(feedback, errorId, t)}
      <button
        type="submit"
        disabled={isUnavailable || isSending || isGroupBusy}
        className="ui-b1 min-h-12 w-full"
      >
        {t(isSending ? 'invites.emailSendingButton' : 'invites.emailSendButton')}
      </button>
    </form>
  );
}
