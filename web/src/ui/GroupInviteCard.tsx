import type { I18nMessageKey, InviteCredentials } from '@ssanta/shared';
import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import type { GroupDetailState } from '../state/use-group-detail';
import { GroupInviteEmailsForm } from './GroupInviteEmailsForm';
import type { TranslateFn } from './types';

export type InviteAction = 'rotate-invite' | 'revoke-invite';
type CopyState = 'idle' | 'copied' | 'fallback';

const COPY_FEEDBACK_MS = 2000;
const PILL = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold';
const DANGER =
  'min-h-12 cursor-pointer rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-50 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700';
const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const MUTED = 'ui-msg border-slate-200 bg-slate-50 text-slate-700';
const CODE_INPUT = 'ui-in font-mono text-base font-semibold uppercase tracking-widest';
const selectOnFocus = (e: { currentTarget: HTMLInputElement }) => e.currentTarget.select();

export interface GroupInviteCardProps {
  readonly state: GroupDetailState;
  readonly isArchived: boolean;
  readonly embedded?: boolean;
  readonly onToggle: (nextEnabled: boolean) => void;
  readonly onAction: (action: InviteAction) => void;
  readonly t: TranslateFn;
}

interface CopyableCredentialRowProps {
  readonly value: string;
  readonly label: string;
  readonly showLabel?: boolean;
  readonly embedded?: boolean;
  readonly inputClassName: string;
  readonly buttonClassName: string;
  readonly copyLabelKey: I18nMessageKey;
  readonly copiedNoticeKey: I18nMessageKey;
  readonly fallbackNoticeKey: I18nMessageKey;
  readonly fallbackTestId: string;
  readonly t: TranslateFn;
}

const getInviteBadge = (
  inv: InviteCredentials,
  needsRegeneration: boolean,
): readonly [I18nMessageKey, string] | null => {
  if (!inv.hasActiveToken || !inv.inviteUrl) {
    return needsRegeneration ? null : ['invites.revokedNotice', 'bg-slate-200 text-slate-800'];
  }
  return inv.inviteEnabled
    ? ['groups.status.OPEN', 'bg-emerald-100 text-emerald-900']
    : ['invites.pausedNotice', 'bg-amber-100 text-amber-950'];
};

async function copyCredentialValue(
  value: string,
  input: HTMLInputElement | null,
): Promise<CopyState> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return 'copied';
    }
  } catch {
    /* fallback below */
  }
  input?.focus();
  input?.select();
  return 'fallback';
}

const ROW_BASE = 'flex flex-col gap-2 medium:flex-row';
const ROW_EMBEDDED = `${ROW_BASE} wide:flex-col`;

function useCopyFeedback(
  value: string,
  inputRef: { readonly current: HTMLInputElement | null },
): readonly [CopyState, () => Promise<void>] {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const copyGenRef = useRef(0);
  const prevValueRef = useRef(value);
  const [copy, setCopy] = useState<CopyState>('idle');
  const clearTimer = () => {
    if (!timerRef.current) return;
    clearTimeout(timerRef.current);
    timerRef.current = null;
  };
  useEffect(() => {
    if (prevValueRef.current === value) return;
    prevValueRef.current = value;
    copyGenRef.current += 1;
    setCopy('idle');
    clearTimer();
  }, [value]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      copyGenRef.current += 1;
      clearTimer();
    };
  }, []);
  const handleCopy = async (): Promise<void> => {
    const gen = ++copyGenRef.current;
    const next = await copyCredentialValue(value, inputRef.current);
    if (!mountedRef.current || copyGenRef.current !== gen) return;
    setCopy(next);
    clearTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (mountedRef.current && copyGenRef.current === gen) setCopy('idle');
    }, COPY_FEEDBACK_MS);
  };
  return [copy, handleCopy] as const;
}

function CopyableCredentialRow(p: CopyableCredentialRowProps): ReactElement {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [copy, handleCopy] = useCopyFeedback(p.value, inputRef);
  const copied = copy === 'copied';
  return (
    <div className="space-y-1.5">
      {p.showLabel && (
        <label htmlFor={inputId} className="block text-xs font-medium text-slate-700">
          {p.label}
        </label>
      )}
      <div className={p.embedded ? ROW_EMBEDDED : ROW_BASE}>
        <input
          ref={inputRef}
          id={p.showLabel ? inputId : undefined}
          readOnly
          value={p.value}
          aria-label={p.showLabel ? undefined : p.label}
          onFocus={selectOnFocus}
          className={`min-w-0 flex-1 ${p.inputClassName}`}
        />
        <button
          type="button"
          onClick={() => void handleCopy()}
          className={`${p.buttonClassName} shrink-0`}
        >
          {p.t(p.copyLabelKey)}
        </button>
      </div>
      {copy !== 'idle' && (
        <p
          role="status"
          aria-live="polite"
          {...(copied ? {} : { 'data-testid': p.fallbackTestId })}
          className={copied ? 'text-xs font-medium text-emerald-800' : 'text-xs text-amber-900'}
        >
          {p.t(copied ? p.copiedNoticeKey : p.fallbackNoticeKey)}
        </p>
      )}
    </div>
  );
}

interface ActiveInviteCredentialsProps {
  readonly url: string;
  readonly title: string;
  readonly invite: InviteCredentials;
  readonly embedded: boolean;
  readonly disabled: boolean;
  readonly onToggle: (nextEnabled: boolean) => void;
  readonly onAction: (action: InviteAction) => void;
  readonly t: TranslateFn;
}

function ActiveInviteCredentials({
  url,
  title,
  invite: inv,
  embedded,
  disabled,
  onToggle,
  onAction,
  t,
}: ActiveInviteCredentialsProps): ReactElement {
  const toggleKey: I18nMessageKey = inv.inviteEnabled
    ? 'invites.disableLabel'
    : 'invites.enableLabel';
  return (
    <div className="space-y-4">
      <CopyableCredentialRow
        value={url}
        label={title}
        embedded={embedded}
        inputClassName="ui-in font-mono text-xs"
        buttonClassName="ui-b1"
        copyLabelKey="invites.copyLink"
        copiedNoticeKey="invites.copiedNotice"
        fallbackNoticeKey="invites.copyFallbackNotice"
        fallbackTestId="invite-copy-fallback"
        t={t}
      />
      {inv.inviteCode !== null ? (
        <CopyableCredentialRow
          value={inv.inviteCode}
          label={t('invites.codeLabel')}
          showLabel
          embedded={embedded}
          inputClassName={CODE_INPUT}
          buttonClassName="ui-b2"
          copyLabelKey="invites.copyCode"
          copiedNoticeKey="invites.codeCopiedNotice"
          fallbackNoticeKey="invites.copyCodeFallbackNotice"
          fallbackTestId="invite-code-copy-fallback"
          t={t}
        />
      ) : (
        <p className={MUTED}>{t('invites.legacyCodeHint')}</p>
      )}
      <div className="flex flex-wrap gap-2.5">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onToggle(!inv.inviteEnabled)}
          className="ui-b2"
        >
          {t(toggleKey)}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onAction('rotate-invite')}
          className="ui-b2"
        >
          {t('invites.rotateButton')}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onAction('revoke-invite')}
          className={DANGER}
        >
          {t('invites.revokeButton')}
        </button>
      </div>
    </div>
  );
}

export function GroupInviteCard(p: GroupInviteCardProps): ReactElement {
  const { state: s, isArchived, embedded = false, onToggle, onAction, t } = p;
  const [inv, disabled] = [s.inviteCredentials, isArchived || s.isBusy];
  const [url, title] = [inv?.inviteUrl ?? null, t('invites.sectionTitle')];
  const btn = (key: I18nMessageKey, onClick: () => void, cls = 'ui-b2', off = disabled) => (
    <button type="button" disabled={off} onClick={onClick} className={cls}>
      {t(key)}
    </button>
  );
  const needsRegeneration = Boolean(s.group?.invite?.hasActiveToken || inv?.inviteEnabled);
  const badge = s.inviteStatus === 'ready' && inv ? getInviteBadge(inv, needsRegeneration) : null;
  const content = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold text-slate-900">{title}</h3>
        {badge && <span className={`${PILL} ${badge[1]}`}>{t(badge[0])}</span>}
      </div>
      {s.inviteStatus === 'loading' && (
        <p role="status" aria-live="polite" className="text-sm text-slate-600">
          {t('common.loading')}
        </p>
      )}
      {s.inviteStatus === 'error' && (
        <div className="space-y-3">
          <p role="alert" className={ERR}>
            {t(s.inviteErrorKey ?? 'common.unexpectedError')}
          </p>
          {btn('common.retry', s.reloadInvite, 'ui-b2', false)}
        </div>
      )}
      {s.inviteStatus === 'ready' && inv && (
        <>
          {!inv.hasActiveToken || !url ? (
            needsRegeneration ? (
              <div className="space-y-3">
                <p className={MUTED}>{t('invites.regenerateNotice')}</p>
                {btn('invites.generateNewButton', () => onAction('rotate-invite'), 'ui-b1')}
              </div>
            ) : (
              <div className="space-y-3">
                <p className={MUTED}>{t('invites.revokedNotice')}</p>
                {btn('invites.enableAndGenerateButton', () => onToggle(true), 'ui-b1')}
              </div>
            )
          ) : (
            <ActiveInviteCredentials
              url={url}
              title={title}
              invite={inv}
              embedded={embedded}
              disabled={disabled}
              onToggle={onToggle}
              onAction={onAction}
              t={t}
            />
          )}
          <GroupInviteEmailsForm
            groupId={s.group?.id ?? ''}
            groupStatus={s.group?.status ?? 'OPEN'}
            inviteCredentials={inv}
            isArchived={isArchived}
            isSending={s.isSendingInviteEmails}
            isGroupBusy={s.isBusy}
            onSendInviteEmails={s.sendInviteEmails}
            t={t}
          />
        </>
      )}
    </>
  );
  return embedded ? (
    <div data-testid="group-invite-section" className="space-y-4">
      {content}
    </div>
  ) : (
    <section data-testid="group-invite-section" className="ui-card space-y-4">
      {content}
    </section>
  );
}
