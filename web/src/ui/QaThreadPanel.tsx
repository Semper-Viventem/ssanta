import {
  MAX_QA_MESSAGE_LENGTH,
  SendQaMessageRequestSchema,
  type GroupStatus,
  type I18nMessageKey,
  type Locale,
  type QaMessage,
  type QaParticipantRole,
  type QaThreadStatus,
} from '@ssanta/shared';
import { useId, useState, type FormEvent, type ReactElement } from 'react';
import { formatIsoTimestamp } from '../state/formatters';
import type { QaThreadMessagesState } from '../state/use-qa-thread-messages';
import type { TranslateFn } from './types';

export interface QaThreadPanelProps {
  readonly role: QaParticipantRole;
  readonly counterpartLabel: string;
  readonly threadStatus: QaThreadStatus;
  readonly groupStatus: GroupStatus;
  readonly messagesState: QaThreadMessagesState;
  readonly locale: Locale;
  readonly t: TranslateFn;
}

const COMPOSER_ROWS = 3;
const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const WARN = 'ui-msg border-amber-200 bg-amber-50 text-amber-950';
const SANTA_BANNER = 'ui-msg border-emerald-200 bg-emerald-50/90 text-emerald-950';
const GIFTEE_BANNER = 'ui-msg border-rose-200 bg-rose-50/90 text-rose-950';
const OWN_SANTA_BUBBLE =
  'ml-auto max-w-[88%] rounded-2xl bg-emerald-800 px-4 py-3 text-white shadow-xs';
const OWN_GIFTEE_BUBBLE =
  'ml-auto max-w-[88%] rounded-2xl bg-rose-800 px-4 py-3 text-white shadow-xs';
const OTHER_BUBBLE =
  'mr-auto max-w-[88%] rounded-2xl border border-stone-200 bg-stone-50 px-4 py-3 text-stone-900 shadow-2xs';

function QaMessageBubbleList(p: {
  readonly role: QaParticipantRole;
  readonly counterpartLabel: string;
  readonly messages: readonly QaMessage[];
  readonly locale: Locale;
  readonly t: TranslateFn;
}): ReactElement {
  const { role, counterpartLabel, messages, locale, t } = p;
  const ownCls = role === 'SANTA' ? OWN_SANTA_BUBBLE : OWN_GIFTEE_BUBBLE;
  return (
    <ol
      data-testid={role === 'SANTA' ? 'qa-messages-santa' : 'qa-messages-giftee'}
      className="space-y-3"
    >
      {messages.map((msg) => {
        const sender = msg.isOwnMessage ? t('qa.senderYou') : counterpartLabel;
        const metaCls = msg.isOwnMessage ? 'text-white/80' : 'text-stone-500';
        return (
          <li key={msg.id} data-message-id={msg.id} className="flex flex-col">
            <div className={msg.isOwnMessage ? ownCls : OTHER_BUBBLE}>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold">{sender}</span>
                <span className={metaCls}>{formatIsoTimestamp(msg.createdAt, locale)}</span>
              </div>
              <p className="whitespace-pre-wrap break-words text-sm">{msg.body}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function QaMessageComposer(p: {
  readonly role: QaParticipantRole;
  readonly counterpartLabel: string;
  readonly isSending: boolean;
  readonly isInitialLoading: boolean;
  readonly sendErrorKey: I18nMessageKey | null;
  readonly onSend: QaThreadMessagesState['sendMessage'];
  readonly onClearError: () => void;
  readonly t: TranslateFn;
}): ReactElement {
  const inputId = useId();
  const [draft, setDraft] = useState('');
  const [localError, setLocalError] = useState<I18nMessageKey | null>(null);
  const {
    role,
    counterpartLabel,
    isSending,
    isInitialLoading,
    sendErrorKey,
    onSend,
    onClearError,
    t,
  } = p;
  const submitDisabled = isSending || isInitialLoading;
  const placeholder =
    role === 'SANTA'
      ? t('qa.composerPlaceholderSanta', { name: counterpartLabel })
      : t('qa.composerPlaceholderGiftee');
  const activeError = localError ?? sendErrorKey;

  const handleSubmit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    if (submitDisabled) return;
    const parsed = SendQaMessageRequestSchema.safeParse({ body: draft });
    if (!parsed.success) {
      setLocalError('errors.qaMessageBodyInvalid');
      return;
    }
    setLocalError(null);
    void onSend(parsed.data.body).then((res) => {
      if (res.ok) setDraft('');
    });
  };

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-3 border-t border-stone-200 pt-4">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={inputId} className="text-sm font-semibold text-stone-800">
            {t('qa.composerLabel')}
          </label>
          <span className="text-xs font-medium text-stone-500">
            {t('qa.charCount', { count: draft.length, max: MAX_QA_MESSAGE_LENGTH })}
          </span>
        </div>
        <textarea
          id={inputId}
          rows={COMPOSER_ROWS}
          maxLength={MAX_QA_MESSAGE_LENGTH}
          placeholder={placeholder}
          value={draft}
          disabled={isSending}
          aria-invalid={Boolean(activeError)}
          onChange={(e) => {
            setDraft(e.target.value);
            if (localError) setLocalError(null);
            if (sendErrorKey) onClearError();
          }}
          className="ui-in py-2.5"
        />
      </div>
      {activeError && (
        <p role="alert" className={ERR}>
          {t(activeError)}
        </p>
      )}
      <button type="submit" disabled={submitDisabled} className="ui-b1">
        {t(isSending ? 'qa.sendingButton' : 'qa.sendButton')}
      </button>
    </form>
  );
}

function QaThreadFooter(p: {
  readonly role: QaParticipantRole;
  readonly counterpartLabel: string;
  readonly isArchived: boolean;
  readonly isPaused: boolean;
  readonly canSend: boolean;
  readonly isInitialLoading: boolean;
  readonly ms: QaThreadMessagesState;
  readonly t: TranslateFn;
}): ReactElement | null {
  const { role, counterpartLabel, isArchived, isPaused, canSend, isInitialLoading, ms, t } = p;
  if (isArchived) {
    return (
      <p role="status" className={WARN}>
        {t('qa.archivedReadOnlyNotice')}
      </p>
    );
  }
  if (isPaused) {
    return (
      <p role="status" className={WARN}>
        {t('qa.pausedNotice')}
      </p>
    );
  }
  if (!canSend) return null;
  return (
    <QaMessageComposer
      role={role}
      counterpartLabel={counterpartLabel}
      isSending={ms.isSending}
      isInitialLoading={isInitialLoading}
      sendErrorKey={ms.sendErrorKey}
      onSend={ms.sendMessage}
      onClearError={ms.clearSendError}
      t={t}
    />
  );
}

export function QaThreadPanel({
  role,
  counterpartLabel,
  threadStatus,
  groupStatus,
  messagesState: ms,
  locale,
  t,
}: QaThreadPanelProps): ReactElement {
  const effectiveStatus = ms.threadStatus ?? threadStatus;
  const isArchived = groupStatus === 'ARCHIVED' || effectiveStatus === 'ARCHIVED';
  const isPaused = !isArchived && (effectiveStatus === 'PAUSED' || groupStatus !== 'DRAWN');
  const canSend = !isArchived && !isPaused && effectiveStatus === 'ACTIVE';
  const isInitialLoading = ms.status === 'loading' && ms.messages.length === 0;
  const bannerText =
    role === 'SANTA'
      ? t('qa.santaRoleBanner', { name: counterpartLabel })
      : t('qa.gifteeRoleBanner');
  const emptyText =
    role === 'SANTA'
      ? t('qa.emptySantaThread', { name: counterpartLabel })
      : t('qa.emptyGifteeThread');

  return (
    <div
      data-testid={role === 'SANTA' ? 'qa-panel-santa' : 'qa-panel-giftee'}
      className="space-y-4"
    >
      <div className="flex flex-col gap-2 medium:flex-row medium:items-center medium:justify-between">
        <p className={role === 'SANTA' ? SANTA_BANNER : GIFTEE_BANNER}>{bannerText}</p>
        <button
          type="button"
          disabled={ms.status === 'loading'}
          onClick={ms.refresh}
          className="ui-b2 shrink-0"
        >
          {t('qa.refreshButton')}
        </button>
      </div>
      {isInitialLoading && (
        <p role="status" aria-live="polite" className="text-sm text-stone-600">
          {t('qa.loadingMessages')}
        </p>
      )}
      {ms.status === 'error' && (
        <div className="space-y-3">
          <p role="alert" className={ERR}>
            {t(ms.errorKey ?? 'qa.loadError')}
          </p>
          <button type="button" onClick={ms.refresh} className="ui-b2">
            {t('common.retry')}
          </button>
        </div>
      )}
      {ms.status !== 'error' && ms.errorKey && (
        <p role="alert" className={ERR}>
          {t(ms.errorKey)}
        </p>
      )}
      {ms.status === 'ready' && ms.messages.length === 0 && (
        <p className="rounded-xl border border-dashed border-stone-200 bg-stone-50/60 p-4 text-sm text-stone-600">
          {emptyText}
        </p>
      )}
      {ms.messages.length > 0 && (
        <QaMessageBubbleList
          role={role}
          counterpartLabel={counterpartLabel}
          messages={ms.messages}
          locale={locale}
          t={t}
        />
      )}
      {ms.nextCursor !== null && (
        <button
          type="button"
          disabled={ms.isLoadingMore}
          onClick={() => void ms.loadMore()}
          className="ui-b2"
        >
          {t(ms.isLoadingMore ? 'qa.loadingMoreButton' : 'qa.loadMoreButton')}
        </button>
      )}
      <QaThreadFooter
        role={role}
        counterpartLabel={counterpartLabel}
        isArchived={isArchived}
        isPaused={isPaused}
        canSend={canSend}
        isInitialLoading={isInitialLoading}
        ms={ms}
        t={t}
      />
    </div>
  );
}
