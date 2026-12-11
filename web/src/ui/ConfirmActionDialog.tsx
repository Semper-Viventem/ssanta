import { useEffect, useId, useRef, type ReactElement } from 'react';
import type { TranslateFn } from './types';

export type ConfirmDialogVariant = 'primary' | 'warning' | 'danger';
const ESC = 'Escape';
const TAB = 'Tab';
const BTN =
  'min-h-12 cursor-pointer rounded-xl px-5 py-2 text-sm font-semibold text-white disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2';
const CLS: Readonly<Record<ConfirmDialogVariant, string>> = {
  primary: 'ui-b1',
  warning: `${BTN} bg-amber-600 hover:bg-amber-700 focus-visible:outline-amber-700`,
  danger: `${BTN} bg-rose-700 hover:bg-rose-800 focus-visible:outline-rose-700`,
};
const BG = 'fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4';

export interface ConfirmActionDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly variant?: ConfirmDialogVariant;
  readonly isBusy?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly t: TranslateFn;
}

function trapDialogTab(
  e: KeyboardEvent,
  dialog: HTMLDivElement | null,
  controls: readonly (HTMLButtonElement | null)[],
): void {
  const enabled = controls.filter((el): el is HTMLButtonElement => Boolean(el && !el.disabled));
  if (enabled.length === 0) {
    e.preventDefault();
    dialog?.focus();
    return;
  }
  const first = enabled[0]!;
  const last = enabled[enabled.length - 1]!;
  const active = document.activeElement;
  const inside = enabled.includes(active as HTMLButtonElement);
  if (e.shiftKey) {
    if (active === first || !inside) {
      e.preventDefault();
      last.focus();
    }
  } else if (active === last || !inside) {
    e.preventDefault();
    first.focus();
  }
}

export function ConfirmActionDialog(p: ConfirmActionDialogProps): ReactElement | null {
  const { open, isBusy = false, onCancel, onConfirm, variant = 'primary', t } = p;
  const [titleId, descId] = [useId(), useId()];
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (cancelRef.current && !cancelRef.current.disabled) cancelRef.current.focus();
    else dialogRef.current?.focus();
    return () => {
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ESC && !isBusy) {
        e.preventDefault();
        onCancel();
      } else if (e.key === TAB) {
        trapDialogTab(e, dialogRef.current, [cancelRef.current, confirmRef.current]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isBusy, onCancel, open]);
  if (!open) return null;
  return (
    <div data-testid="confirm-dialog-backdrop" onClick={() => !isBusy && onCancel()} className={BG}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClick={(e) => e.stopPropagation()}
        className="ui-card w-full max-w-md space-y-4 shadow-lg focus:outline-none"
      >
        <h3 id={titleId} className="break-words text-lg font-semibold text-slate-900">
          {p.title}
        </h3>
        <p id={descId} className="break-words text-sm text-slate-600">
          {p.description}
        </p>
        <div className="flex flex-wrap justify-end gap-3 pt-2">
          <button
            ref={cancelRef}
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            className="ui-b2"
          >
            {p.cancelLabel ?? t('common.cancel')}
          </button>
          <button
            ref={confirmRef}
            type="button"
            disabled={isBusy}
            onClick={onConfirm}
            className={CLS[variant]}
          >
            {isBusy ? t('auth.submitting') : p.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
