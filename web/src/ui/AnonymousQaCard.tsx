import {
  formatMemberDisplayName,
  type GroupDetail,
  type Locale,
  type QaParticipantRole,
} from '@ssanta/shared';
import { useId, type ReactElement } from 'react';
import type { GroupQaState } from '../state/use-group-qa';
import { isGroupEffectivelyDrawn } from '../state/use-my-assignment';
import { QaThreadPanel } from './QaThreadPanel';
import type { TranslateFn } from './types';

export interface AnonymousQaCardProps {
  readonly group: GroupDetail;
  readonly qaState: GroupQaState;
  readonly locale: Locale;
  readonly t: TranslateFn;
}

const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const WARN = 'ui-msg border-amber-200 bg-amber-50 text-amber-950';
const TAB_BASE =
  'min-h-12 flex-1 cursor-pointer rounded-xl border px-4 py-2.5 text-left text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800';
const TAB_SANTA_ACTIVE = 'border-emerald-800 bg-emerald-800 text-white shadow-xs';
const TAB_GIFTEE_ACTIVE = 'border-rose-800 bg-rose-800 text-white shadow-xs';
const TAB_IDLE = 'border-stone-300 bg-white text-stone-800 hover:bg-amber-50/70';

function QaThreadTabs(p: {
  readonly idPrefix: string;
  readonly activeTab: QaParticipantRole;
  readonly santaLabel: string | null;
  readonly gifteeLabel: string | null;
  readonly onSelect: (role: QaParticipantRole) => void;
  readonly t: TranslateFn;
}): ReactElement {
  return (
    <div
      role="tablist"
      aria-label={p.t('qa.tabsAriaLabel')}
      className="flex flex-col gap-2 medium:flex-row"
    >
      {p.santaLabel && (
        <button
          id={`${p.idPrefix}-tab-santa`}
          type="button"
          role="tab"
          aria-selected={p.activeTab === 'SANTA'}
          aria-controls={`${p.idPrefix}-panel-santa`}
          onClick={() => p.onSelect('SANTA')}
          className={`${TAB_BASE} ${p.activeTab === 'SANTA' ? TAB_SANTA_ACTIVE : TAB_IDLE}`}
        >
          {p.santaLabel}
        </button>
      )}
      {p.gifteeLabel && (
        <button
          id={`${p.idPrefix}-tab-giftee`}
          type="button"
          role="tab"
          aria-selected={p.activeTab === 'GIFTEE'}
          aria-controls={`${p.idPrefix}-panel-giftee`}
          onClick={() => p.onSelect('GIFTEE')}
          className={`${TAB_BASE} ${p.activeTab === 'GIFTEE' ? TAB_GIFTEE_ACTIVE : TAB_IDLE}`}
        >
          {p.gifteeLabel}
        </button>
      )}
    </div>
  );
}

function resolveEffectiveQaTab(qa: GroupQaState): QaParticipantRole {
  if (qa.activeTab === 'GIFTEE' && qa.asGiftee) return 'GIFTEE';
  if (qa.asSanta) return 'SANTA';
  return qa.asGiftee ? 'GIFTEE' : 'SANTA';
}

export function AnonymousQaCard({
  group,
  qaState: qa,
  locale,
  t,
}: AnonymousQaCardProps): ReactElement | null {
  const idPrefix = useId();
  if (!group.currentUser.isParticipating) return null;
  if (group.status === 'REDRAW_REQUIRED') {
    return (
      <section data-testid="anonymous-qa-card" className="ui-card space-y-3">
        <h3 className="text-lg font-semibold text-stone-900">{t('qa.sectionTitle')}</h3>
        <p role="status" className={WARN}>
          {t('qa.pausedNotice')}
        </p>
      </section>
    );
  }
  if (!isGroupEffectivelyDrawn(group.status, group.preArchiveStatus) || !group.activeDrawRound) {
    return null;
  }
  if (qa.status === 'ready' && !qa.asSanta && !qa.asGiftee) return null;

  const effectiveTab = resolveEffectiveQaTab(qa);
  const activeTabId = `${idPrefix}-tab-${effectiveTab === 'SANTA' ? 'santa' : 'giftee'}`;
  const activePanelId = `${idPrefix}-panel-${effectiveTab === 'SANTA' ? 'santa' : 'giftee'}`;
  const santaGifteeName = qa.asSanta
    ? formatMemberDisplayName(qa.asSanta.giftee.displayName, qa.asSanta.giftee.adminLabel)
    : null;

  return (
    <section
      id="anonymous-qa-section"
      data-testid="anonymous-qa-card"
      className="ui-card space-y-4"
    >
      <h3 className="text-lg font-semibold text-stone-900">{t('qa.sectionTitle')}</h3>
      {(qa.status === 'loading' || qa.status === 'idle') && (
        <p role="status" aria-live="polite" className="text-sm text-stone-600">
          {t('qa.loadingThreads')}
        </p>
      )}
      {qa.status === 'error' && (
        <div className="space-y-3">
          <p role="alert" className={ERR}>
            {t(qa.errorKey ?? 'qa.loadError')}
          </p>
          <button type="button" onClick={qa.reloadThreads} className="ui-b2">
            {t('common.retry')}
          </button>
        </div>
      )}
      {qa.status === 'ready' && (qa.asSanta || qa.asGiftee) && (
        <>
          <QaThreadTabs
            idPrefix={idPrefix}
            activeTab={effectiveTab}
            santaLabel={
              santaGifteeName !== null ? t('qa.tabAskGiftee', { name: santaGifteeName }) : null
            }
            gifteeLabel={qa.asGiftee ? t('qa.tabFromSanta') : null}
            onSelect={qa.setActiveTab}
            t={t}
          />
          <div role="tabpanel" id={activePanelId} aria-labelledby={activeTabId}>
            {effectiveTab === 'SANTA' && qa.asSanta && santaGifteeName !== null && (
              <QaThreadPanel
                key={qa.asSanta.threadId}
                role="SANTA"
                counterpartLabel={santaGifteeName}
                threadStatus={qa.asSanta.status}
                groupStatus={group.status}
                messagesState={qa.santaMessages}
                locale={locale}
                t={t}
              />
            )}
            {effectiveTab === 'GIFTEE' && qa.asGiftee && (
              <QaThreadPanel
                key={qa.asGiftee.threadId}
                role="GIFTEE"
                counterpartLabel={t(qa.asGiftee.counterpartAliasKey)}
                threadStatus={qa.asGiftee.status}
                groupStatus={group.status}
                messagesState={qa.gifteeMessages}
                locale={locale}
                t={t}
              />
            )}
          </div>
        </>
      )}
    </section>
  );
}
