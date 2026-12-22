import { isValidIsoCalendarDate } from '../contracts/group-validation.js';
import { isValidHttpOrHttpsUrl } from '../contracts/wishlist.js';
import { I18N_RESOURCES, type TranslationBundle } from '../i18n/keys.js';
import { ASCII_CONTROL_CHAR_PATTERN } from './constants.js';
import type { Locale } from './enums.js';
import { formatMemberDisplayName } from './member-name.js';

const CONTROL_CHARS_GLOBAL = new RegExp(ASCII_CONTROL_CHAR_PATTERN.source, 'g');
const WHITESPACE_RUN_PATTERN = /\s+/g;
const HTML_ESCAPE_PATTERN = /[&<>"']/g;
const TEMPLATE_PLACEHOLDER_PATTERN = /\{\{(\w+)\}\}/g;
const HTML_ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

type TemplateParams = Readonly<Record<string, string | number>>;
type EmailMessages = TranslationBundle['emails'];
type DetailLine = { readonly template: string; readonly params: TemplateParams };

export interface RenderedEmail {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}
export interface GroupInviteEmailInput {
  readonly locale: Locale;
  readonly groupName: string;
  readonly organizerDisplayName: string;
  readonly inviteUrl: string;
  readonly inviteCode: string | null;
  readonly budgetAmount?: number | null;
  readonly budgetCurrency?: string | null;
  readonly exchangeDate?: string | null;
}
export interface DrawReadyEmailInput {
  readonly locale: Locale;
  readonly groupName: string;
  readonly groupUrl: string;
}
export type RedrawReadyEmailInput = DrawReadyEmailInput;
export interface WishlistUpdatedEmailInput {
  readonly locale: Locale;
  readonly groupName: string;
  readonly gifteeDisplayName: string;
  readonly gifteeAdminLabel?: string | null;
  readonly changeCount: number;
  readonly groupUrl: string;
}
export interface WishlistReminderEmailInput {
  readonly locale: Locale;
  readonly groupName: string;
  readonly groupUrl: string;
}
export type AnonymousQaEmailInput =
  | {
      readonly recipientRole: 'GIFTEE';
      readonly locale: Locale;
      readonly groupName: string;
      readonly groupUrl: string;
    }
  | {
      readonly recipientRole: 'SANTA';
      readonly locale: Locale;
      readonly groupName: string;
      readonly gifteeDisplayName: string;
      readonly gifteeAdminLabel?: string | null;
      readonly groupUrl: string;
    };

export function escapeHtml(value: string): string {
  return value.replace(HTML_ESCAPE_PATTERN, (char) => HTML_ENTITIES[char] ?? char);
}

export function stripControlChars(value: string): string {
  return value.replace(CONTROL_CHARS_GLOBAL, ' ').replace(WHITESPACE_RUN_PATTERN, ' ').trim();
}

export function interpolateTemplate(
  template: string,
  params: TemplateParams,
  escapeValue?: (value: string) => string,
): string {
  return template.replace(TEMPLATE_PLACEHOLDER_PATTERN, (match, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, key)) return match;
    const raw = String(params[key]);
    return escapeValue ? escapeValue(raw) : raw;
  });
}

function renderHtmlCopy(template: string, params: TemplateParams = {}): string {
  return interpolateTemplate(escapeHtml(template), params, escapeHtml);
}

function formatOptionalBudget(
  amount: number | null | undefined,
  currency: string | null | undefined,
  locale: Locale,
): string | null {
  if (amount == null || !currency || !Number.isFinite(amount) || amount <= 0) return null;
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
  } catch {
    return null;
  }
}

function formatOptionalExchangeDate(
  date: string | null | undefined,
  locale: Locale,
): string | null {
  if (!date || !isValidIsoCalendarDate(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(parsed);
  } catch {
    return null;
  }
}

interface EmailDocumentSpec {
  readonly locale: Locale;
  readonly subject: string;
  readonly heading: string;
  readonly body: string;
  readonly ctaLabel: string;
  readonly ctaUrl: string;
  readonly params: TemplateParams;
  readonly details?: readonly DetailLine[];
  readonly inviteCode?: { readonly label: string; readonly code: string } | null;
  readonly footerNote?: string;
}

function renderEmailShell(spec: EmailDocumentSpec, safeUrl: string, msgs: EmailMessages): string {
  const escapedUrl = escapeHtml(safeUrl);
  const detailsHtml = (spec.details ?? [])
    .map(
      (d) =>
        `<p style="margin:6px 0;color:#334155;font-size:15px;">${renderHtmlCopy(d.template, d.params)}</p>`,
    )
    .join('');
  const codeHtml = spec.inviteCode
    ? `<div style="margin:20px 0;padding:14px;border:1px dashed #14532d;border-radius:8px;background:#f0fdf4;text-align:center;"><p style="margin:0 0 6px;font-size:13px;color:#14532d;">${escapeHtml(spec.inviteCode.label)}</p><p style="margin:0;font-family:monospace;font-size:22px;font-weight:700;letter-spacing:2px;color:#0f172a;">${escapeHtml(spec.inviteCode.code)}</p></div>`
    : '';
  const extraNoteHtml = spec.footerNote
    ? `<p style="margin:16px 0 0;font-size:13px;color:#475569;">${escapeHtml(spec.footerNote)}</p>`
    : '';
  return `<!doctype html><html lang="${spec.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${renderHtmlCopy(spec.subject, spec.params)}</title></head><body style="margin:0;padding:24px 12px;background:#fffbeb;font-family:system-ui,-apple-system,sans-serif;color:#1e293b;"><div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;"><div style="background:#14532d;padding:16px 24px;color:#ffffff;font-size:18px;font-weight:700;">${escapeHtml(msgs.brandName)}</div><div style="padding:24px;"><h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">${renderHtmlCopy(spec.heading, spec.params)}</h1><p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#1e293b;">${renderHtmlCopy(spec.body, spec.params)}</p>${detailsHtml}${codeHtml}<p style="margin:22px 0;"><a href="${escapedUrl}" style="display:inline-block;padding:12px 20px;background:#9f1239;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:15px;">${escapeHtml(spec.ctaLabel)}</a></p>${extraNoteHtml}<p style="margin:18px 0 6px;font-size:12px;color:#64748b;">${escapeHtml(msgs.fallbackLinkHint)}</p><p style="margin:0;font-size:12px;word-break:break-all;"><a href="${escapedUrl}" style="color:#14532d;">${escapedUrl}</a></p></div><div style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e5e7eb;font-size:12px;color:#64748b;">${escapeHtml(msgs.footerPrivacyNote)}</div></div></body></html>`;
}

function renderEmailDocument(spec: EmailDocumentSpec): RenderedEmail {
  if (!isValidHttpOrHttpsUrl(spec.ctaUrl)) throw new RangeError('Invalid email CTA URL');
  const safeUrl = spec.ctaUrl.trim();
  const msgs = I18N_RESOURCES[spec.locale].translation.emails;
  const lines = [
    msgs.brandName,
    '',
    interpolateTemplate(spec.heading, spec.params),
    '',
    interpolateTemplate(spec.body, spec.params),
    ...(spec.details ?? []).map((d) => interpolateTemplate(d.template, d.params)),
    ...(spec.inviteCode ? ['', `${spec.inviteCode.label} ${spec.inviteCode.code}`] : []),
    '',
    `${spec.ctaLabel}: ${safeUrl}`,
    ...(spec.footerNote ? ['', spec.footerNote] : []),
    '',
    msgs.footerPrivacyNote,
  ];
  return {
    subject: interpolateTemplate(spec.subject, spec.params),
    html: renderEmailShell(spec, safeUrl, msgs),
    text: lines.join('\n'),
  };
}

export function renderGroupInviteEmail(input: GroupInviteEmailInput): RenderedEmail {
  const msgs = I18N_RESOURCES[input.locale].translation.emails;
  const safeCode = input.inviteCode !== null ? stripControlChars(input.inviteCode) : '';
  const details: DetailLine[] = [];
  const budget = formatOptionalBudget(input.budgetAmount, input.budgetCurrency, input.locale);
  if (budget !== null) details.push({ template: msgs.groupInvite.budgetLine, params: { budget } });
  const exchangeDate = formatOptionalExchangeDate(input.exchangeDate, input.locale);
  if (exchangeDate !== null) {
    details.push({ template: msgs.groupInvite.exchangeDateLine, params: { exchangeDate } });
  }
  return renderEmailDocument({
    locale: input.locale,
    subject: msgs.groupInvite.subject,
    heading: msgs.groupInvite.heading,
    body: msgs.groupInvite.intro,
    ctaLabel: msgs.groupInvite.ctaLabel,
    ctaUrl: input.inviteUrl,
    params: {
      groupName: stripControlChars(input.groupName),
      organizerName: stripControlChars(input.organizerDisplayName),
    },
    details,
    inviteCode: safeCode !== '' ? { label: msgs.groupInvite.codeLabel, code: safeCode } : null,
    footerNote: msgs.signInRequiredNote,
  });
}

function renderRoundEmail(
  input: DrawReadyEmailInput,
  copy: EmailMessages['drawReady'],
): RenderedEmail {
  return renderEmailDocument({
    locale: input.locale,
    ...copy,
    ctaUrl: input.groupUrl,
    params: { groupName: stripControlChars(input.groupName) },
  });
}

export function renderDrawReadyEmail(input: DrawReadyEmailInput): RenderedEmail {
  return renderRoundEmail(input, I18N_RESOURCES[input.locale].translation.emails.drawReady);
}

export function renderRedrawReadyEmail(input: RedrawReadyEmailInput): RenderedEmail {
  return renderRoundEmail(input, I18N_RESOURCES[input.locale].translation.emails.redrawReady);
}

function formatEmailGifteeName(displayName: string, adminLabel: string | null | undefined): string {
  const cleanDisplayName = stripControlChars(displayName);
  const cleanAdminLabel = typeof adminLabel === 'string' ? stripControlChars(adminLabel) : null;
  return formatMemberDisplayName(cleanDisplayName, cleanAdminLabel);
}

export function renderWishlistUpdatedEmail(input: WishlistUpdatedEmailInput): RenderedEmail {
  const copy = I18N_RESOURCES[input.locale].translation.emails.wishlistUpdated;
  const count =
    Number.isFinite(input.changeCount) && input.changeCount > 1 ? Math.floor(input.changeCount) : 1;
  return renderEmailDocument({
    locale: input.locale,
    subject: copy.subject,
    heading: copy.heading,
    body: count === 1 ? copy.bodySingle : copy.bodyMultiple,
    ctaLabel: copy.ctaLabel,
    ctaUrl: input.groupUrl,
    params: {
      groupName: stripControlChars(input.groupName),
      gifteeName: formatEmailGifteeName(input.gifteeDisplayName, input.gifteeAdminLabel),
      count,
    },
  });
}

export function renderWishlistReminderEmail(input: WishlistReminderEmailInput): RenderedEmail {
  const copy = I18N_RESOURCES[input.locale].translation.emails.wishlistReminder;
  return renderEmailDocument({
    locale: input.locale,
    subject: copy.subject,
    heading: copy.heading,
    body: copy.body,
    ctaLabel: copy.ctaLabel,
    ctaUrl: input.groupUrl,
    params: { groupName: stripControlChars(input.groupName) },
  });
}

export function renderAnonymousQaMessageEmail(input: AnonymousQaEmailInput): RenderedEmail {
  const copy = I18N_RESOURCES[input.locale].translation.emails.qaMessage;
  const groupName = stripControlChars(input.groupName);
  const forGiftee = input.recipientRole === 'GIFTEE';
  return renderEmailDocument({
    locale: input.locale,
    subject: forGiftee ? copy.subjectForGiftee : copy.subjectForSanta,
    heading: forGiftee ? copy.headingForGiftee : copy.headingForSanta,
    body: forGiftee ? copy.bodyForGiftee : copy.bodyForSanta,
    ctaLabel: copy.ctaLabel,
    ctaUrl: input.groupUrl,
    params: forGiftee
      ? { groupName }
      : {
          groupName,
          gifteeName: formatEmailGifteeName(input.gifteeDisplayName, input.gifteeAdminLabel),
        },
  });
}
