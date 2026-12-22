import * as S from '@ssanta/shared';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createWebI18n } from '../src/adapters/i18n';
import type { UpdateMemberLabelActionResult } from '../src/state/use-group-detail';
import { MemberLabelInlineEditor } from '../src/ui/MemberLabelInlineEditor';
import type { TranslateFn } from '../src/ui/types';

const en = S.I18N_RESOURCES.en.translation;
const ru = S.I18N_RESOURCES.ru.translation;
const mkTr = (locale: S.Locale): TranslateFn => {
  const i18n = createWebI18n(locale);
  return (k, p) => (p ? i18n.t(k, p) : i18n.t(k));
};
const trEn = mkTr('en');
const trRu = mkTr('ru');
const TS = '2026-12-12T18:00:00.000Z';

const mkMember = (adminLabel: string | null = null): S.GroupMember => ({
  uid: 'u-b',
  displayName: 'Fukidid',
  adminLabel,
  avatarUrl: null,
  role: 'MEMBER',
  isParticipating: true,
  hasWishlist: null,
  joinedAt: TS,
});

describe('MemberLabelInlineEditor validation, save, clear & keyboard ergonomics', () => {
  it('focuses input, disables unchanged valid drafts, keeps invalid drafts submittable, and submits trimmed values', async () => {
    const u = userEvent.setup();
    const onSave = vi.fn(
      async (input: S.UpdateMemberLabelRequestInput): Promise<UpdateMemberLabelActionResult> => ({
        ok: true,
        member: mkMember(input.adminLabel),
      }),
    );
    const onCancel = vi.fn();
    const onSuccess = vi.fn();
    render(
      <MemberLabelInlineEditor
        member={mkMember(null)}
        isSaving={false}
        onSave={onSave}
        onCancel={onCancel}
        onSuccess={onSuccess}
        t={trEn}
      />,
    );

    const input = screen.getByLabelText(en.members.labelInputLabel) as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    expect(input).toHaveAttribute('maxLength', String(S.MAX_MEMBER_ADMIN_LABEL_LENGTH));
    expect(screen.getByText(`0 / ${S.MAX_MEMBER_ADMIN_LABEL_LENGTH}`)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.members.labelClearButton })).toBeNull();
    const saveBtn = screen.getByRole('button', { name: en.members.labelSaveButton });
    expect(saveBtn).toBeDisabled();

    fireEvent.change(input, { target: { value: 'Alex\tPetrov' } });
    expect(saveBtn).toBeEnabled();
    await u.click(saveBtn);
    expect(screen.getByRole('alert')).toHaveTextContent(en.errors.memberAdminLabelInvalid);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'a'.repeat(S.MAX_MEMBER_ADMIN_LABEL_LENGTH + 1) } });
    expect(saveBtn).toBeEnabled();
    await u.click(saveBtn);
    expect(screen.getByRole('alert')).toHaveTextContent(en.errors.memberAdminLabelInvalid);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '  Alexey Petrov  ' } });
    expect(screen.queryByRole('alert')).toBeNull();
    await u.keyboard('{Enter}');
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ adminLabel: 'Alexey Petrov' }));
    expect(onSuccess).toHaveBeenCalledWith(false);
  });
});

describe('MemberLabelInlineEditor clear, Escape, error preservation & ru locale', () => {
  it('supports Clear label, blank clearing, Escape cancel, API error preservation, and Russian localization', async () => {
    const u = userEvent.setup();
    const onSave = vi
      .fn<(input: S.UpdateMemberLabelRequestInput) => Promise<UpdateMemberLabelActionResult>>()
      .mockResolvedValueOnce({
        ok: false,
        errorKey: 'errors.groupArchived',
        code: 'GROUP_ARCHIVED',
      })
      .mockResolvedValueOnce({ ok: true, member: mkMember(null) })
      .mockResolvedValueOnce({ ok: true, member: mkMember(null) });
    const onCancel = vi.fn();
    const onSuccess = vi.fn();

    const view = render(
      <MemberLabelInlineEditor
        member={mkMember('Alexey')}
        isSaving={false}
        onSave={onSave}
        onCancel={onCancel}
        onSuccess={onSuccess}
        t={trEn}
      />,
    );
    const input = screen.getByLabelText(en.members.labelInputLabel) as HTMLInputElement;
    expect(input.value).toBe('Alexey');
    expect(screen.getByRole('button', { name: en.members.labelSaveButton })).toBeDisabled();

    await u.clear(input);
    await u.type(input, 'Alexey New');
    await u.click(screen.getByRole('button', { name: en.members.labelSaveButton }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.errors.groupArchived);
    expect(input.value).toBe('Alexey New');
    expect(onSuccess).not.toHaveBeenCalled();

    await u.click(screen.getByRole('button', { name: en.members.labelClearButton }));
    await waitFor(() => expect(onSave).toHaveBeenLastCalledWith({ adminLabel: null }));
    expect(onSuccess).toHaveBeenCalledWith(true);

    await u.clear(input);
    await u.type(input, '   {Enter}');
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(3));
    expect(onSave).toHaveBeenLastCalledWith({ adminLabel: null });
    expect(onSuccess).toHaveBeenLastCalledWith(true);

    await u.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
    view.unmount();

    render(
      <MemberLabelInlineEditor
        member={mkMember('Алексей')}
        isSaving={false}
        onSave={vi.fn(async () => ({ ok: true as const, member: mkMember(null) }))}
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        t={trRu}
      />,
    );
    expect(screen.getByLabelText(ru.members.labelInputLabel)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: ru.members.labelSaveButton })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: ru.members.labelClearButton })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: ru.common.cancel })).toBeInTheDocument();
  });
});

describe('MemberLabelInlineEditor in-flight guard & unmount safety', () => {
  it('blocks duplicate submits and Escape while saving, and ignores resolution after unmount', async () => {
    const u = userEvent.setup();
    let resolveReq: ((res: UpdateMemberLabelActionResult) => void) | undefined;
    const onSave = vi.fn(() => new Promise<UpdateMemberLabelActionResult>((r) => (resolveReq = r)));
    const onCancel = vi.fn();
    const onSuccess = vi.fn();

    const view = render(
      <MemberLabelInlineEditor
        member={mkMember(null)}
        isSaving={false}
        onSave={onSave}
        onCancel={onCancel}
        onSuccess={onSuccess}
        t={trEn}
      />,
    );
    const input = screen.getByLabelText(en.members.labelInputLabel);
    await u.type(input, 'Alexey');
    const form = screen.getByTestId('member-label-editor-u-b');
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: en.members.labelSavingButton })).toBeDisabled();

    fireEvent.keyDown(form, { key: 'Escape' });
    expect(onCancel).not.toHaveBeenCalled();

    view.unmount();
    resolveReq?.({ ok: true, member: mkMember('Alexey') });
    await Promise.resolve();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
