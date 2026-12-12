import {
  MAX_MEMBER_ADMIN_LABEL_LENGTH,
  UpdateMemberLabelRequestSchema,
  type GroupMember,
  type I18nMessageKey,
  type UpdateMemberLabelRequestInput,
} from '@ssanta/shared';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import type { UpdateMemberLabelActionResult } from '../state/use-group-detail';
import type { TranslateFn } from './types';

const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const SAVE_BTN =
  'min-h-12 medium:min-h-9 cursor-pointer rounded-lg bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800';
const CLEAR_BTN =
  'min-h-12 medium:min-h-9 cursor-pointer rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700';
const CANCEL_BTN =
  'min-h-12 medium:min-h-9 cursor-pointer rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 transition-colors hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800';

export interface MemberLabelInlineEditorProps {
  readonly member: GroupMember;
  readonly isSaving: boolean;
  readonly onSave: (input: UpdateMemberLabelRequestInput) => Promise<UpdateMemberLabelActionResult>;
  readonly onCancel: () => void;
  readonly onSuccess: (cleared: boolean) => void;
  readonly t: TranslateFn;
}

interface MemberLabelActionsProps {
  readonly hasExistingLabel: boolean;
  readonly busy: boolean;
  readonly saveDisabled: boolean;
  readonly onClear: () => void;
  readonly onCancel: () => void;
  readonly t: TranslateFn;
}

function MemberLabelActions({
  hasExistingLabel,
  busy,
  saveDisabled,
  onClear,
  onCancel,
  t,
}: MemberLabelActionsProps): ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="submit" disabled={saveDisabled} className={SAVE_BTN}>
        {t(busy ? 'members.labelSavingButton' : 'members.labelSaveButton')}
      </button>
      {hasExistingLabel && (
        <button type="button" disabled={busy} onClick={onClear} className={CLEAR_BTN}>
          {t('members.labelClearButton')}
        </button>
      )}
      <button type="button" disabled={busy} onClick={onCancel} className={CANCEL_BTN}>
        {t('common.cancel')}
      </button>
    </div>
  );
}

function useMemberLabelSubmit(
  isSaving: boolean,
  onSave: (input: UpdateMemberLabelRequestInput) => Promise<UpdateMemberLabelActionResult>,
  onSuccess: (cleared: boolean) => void,
) {
  const mountedRef = useRef(true);
  const submittingRef = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<I18nMessageKey | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function submitLabel(adminLabel: string | null): Promise<void> {
    if (submittingRef.current || isSaving) return;
    const validation = UpdateMemberLabelRequestSchema.safeParse({ adminLabel });
    if (!validation.success) {
      setErrorKey('errors.memberAdminLabelInvalid');
      return;
    }
    submittingRef.current = true;
    setIsSubmitting(true);
    setErrorKey(null);
    try {
      const outcome = await onSave({ adminLabel: validation.data.adminLabel });
      if (!mountedRef.current) return;
      if (outcome.ok) onSuccess(outcome.member.adminLabel === null);
      else setErrorKey(outcome.errorKey);
    } finally {
      if (mountedRef.current) {
        submittingRef.current = false;
        setIsSubmitting(false);
      }
    }
  }

  return { isSubmitting, errorKey, setErrorKey, submitLabel };
}

export function MemberLabelInlineEditor({
  member,
  isSaving,
  onSave,
  onCancel,
  onSuccess,
  t,
}: MemberLabelInlineEditorProps): ReactElement {
  const [inputId, hintId] = [useId(), useId()];
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState(member.adminLabel ?? '');
  const { isSubmitting, errorKey, setErrorKey, submitLabel } = useMemberLabelSubmit(
    isSaving,
    onSave,
    onSuccess,
  );

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const parsed = UpdateMemberLabelRequestSchema.safeParse({ adminLabel: draft });
  const isUnchanged = parsed.success && parsed.data.adminLabel === member.adminLabel;
  const busy = isSaving || isSubmitting;

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isUnchanged) return;
    void submitLabel(draft);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key === 'Escape' && !busy) {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <form
      data-testid={`member-label-editor-${member.uid}`}
      noValidate
      onSubmit={handleSubmit}
      onKeyDown={handleKeyDown}
      className="space-y-2 border-t border-slate-200/80 pt-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="text-xs font-semibold text-slate-700">
          {t('members.labelInputLabel')}
        </label>
        <span className="text-xs text-slate-500">
          {t('members.labelCharCount', {
            count: draft.length,
            max: MAX_MEMBER_ADMIN_LABEL_LENGTH,
          })}
        </span>
      </div>
      <input
        ref={inputRef}
        id={inputId}
        type="text"
        value={draft}
        maxLength={MAX_MEMBER_ADMIN_LABEL_LENGTH}
        disabled={busy}
        placeholder={t('members.labelInputPlaceholder')}
        aria-describedby={hintId}
        aria-invalid={Boolean(errorKey)}
        onChange={(e) => {
          setDraft(e.target.value);
          if (errorKey) setErrorKey(null);
        }}
        className="ui-in"
      />
      <p id={hintId} className="text-xs text-slate-500">
        {t('members.labelInputHint')}
      </p>
      {errorKey && (
        <p role="alert" className={ERR}>
          {t(errorKey)}
        </p>
      )}
      <MemberLabelActions
        hasExistingLabel={member.adminLabel !== null}
        busy={busy}
        saveDisabled={busy || isUnchanged}
        onClear={() => void submitLabel(null)}
        onCancel={onCancel}
        t={t}
      />
    </form>
  );
}
