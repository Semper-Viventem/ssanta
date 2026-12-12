import * as S from '@ssanta/shared';

const EMAIL_SPLIT_PATTERN = /[\s,;]+/;

export type ParsedInviteEmailInput =
  | { readonly ok: true; readonly emails: readonly string[] }
  | { readonly ok: false; readonly errorKey: S.I18nMessageKey };

export function parseInviteEmailInput(raw: string): ParsedInviteEmailInput {
  const tokens = raw
    .split(EMAIL_SPLIT_PATTERN)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (tokens.length === 0) {
    return { ok: false, errorKey: 'invites.emailClientEmpty' };
  }
  const parsed = S.SendInviteEmailsRequestSchema.safeParse({ emails: tokens });
  if (!parsed.success) {
    return {
      ok: false,
      errorKey:
        tokens.length > S.MAX_INVITE_EMAILS_PER_REQUEST
          ? 'invites.emailClientTooMany'
          : 'invites.emailClientInvalid',
    };
  }
  return { ok: true, emails: parsed.data.emails };
}
