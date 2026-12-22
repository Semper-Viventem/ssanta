import { describe, expect, it } from 'vitest';
import * as S from '../src/index.js';

const ADVERSARIAL = '$50 $& {{groupName}} <script>\r\nInjected';
const GROUP_URL = 'https://santa.kulikov.software/groups/grp_123';
const INVITE_URL = 'https://santa.kulikov.software/invite/tok_abc123';

function assertTrackingFree(rendered: S.RenderedEmail): void {
  const combined = `${rendered.html}\n${rendered.text}`.toLowerCase();
  expect(combined).not.toContain('<img');
  expect(combined).not.toContain('pixel');
  expect(combined).not.toContain('utm_');
  expect(rendered.subject).not.toMatch(/[\r\n\0]/);
  expect(rendered.html).not.toContain('\r');
  expect(rendered.text).not.toContain('\r');
}

describe('Notification constants, enums and i18n keys', () => {
  it('exports Feature 007 constants, NotificationKindSchema, and i18n keys', () => {
    expect([
      S.MAX_EMAIL_LENGTH,
      S.INVITE_EMAILS_RATE_LIMIT_MAX,
      S.INVITE_EMAILS_RATE_LIMIT_WINDOW_MS,
      S.WISHLIST_REMINDER_COOLDOWN_HOURS,
      S.WISHLIST_REMINDER_COOLDOWN_MS,
      S.WISHLIST_REMINDER_RATE_LIMIT_MAX,
      S.WISHLIST_REMINDER_RATE_LIMIT_WINDOW_MS,
      S.MAX_WISHLIST_DIGEST_SWEEP_BATCH,
      S.EMAIL_DISPATCH_CONCURRENCY,
      S.INTERNAL_FLUSH_WISHLIST_DIGESTS_PATH,
    ]).toEqual([
      254,
      5,
      600_000,
      24,
      86_400_000,
      5,
      600_000,
      50,
      5,
      '/internal/jobs/flush-wishlist-digests',
    ]);
    expect(S.NOTIFICATION_KINDS).toHaveLength(6);
    expect(S.NOTIFICATION_KINDS).toContain('WISHLIST_REMINDER');
    for (const kind of S.NOTIFICATION_KINDS)
      expect(S.NotificationKindSchema.safeParse(kind).success).toBe(true);
    expect(S.NotificationKindSchema.safeParse('UNKNOWN').success).toBe(false);

    const keys = [
      'invites.emailSectionTitle',
      'invites.emailQuotaBadge',
      'invites.emailSentSuccess',
      'invites.emailSentPartial',
      'invites.emailClientQuotaExceeded',
      'wishlists.statusReady',
      'wishlists.statusMissing',
      'wishlists.reminderSectionTitle',
      'wishlists.reminderSubtitle',
      'wishlists.reminderMissingSummary',
      'wishlists.reminderMissingSummaryOne',
      'wishlists.reminderAllReady',
      'wishlists.reminderNoParticipants',
      'wishlists.reminderCooldownNotice',
      'wishlists.reminderLastSentNotice',
      'wishlists.reminderSendButton',
      'wishlists.reminderSendingButton',
      'wishlists.reminderSentSuccess',
      'wishlists.reminderSentPartial',
      'wishlists.reminderSentNoneNeeded',
      'wishlists.reminderDisabledArchived',
      'errors.inviteEmailInvalid',
      'errors.inviteEmailsEmpty',
      'errors.inviteEmailsTooMany',
      'errors.inviteEmailLimitReached',
      'errors.inviteRotateRequired',
      'errors.emailDeliveryFailed',
      'errors.internalJobAuthNotConfigured',
      'errors.wishlistEmptyNotAllowed',
      'errors.wishlistReminderCooldown',
      'errors.wishlistReminderDeliveryFailed',
      'emails.brandName',
      'emails.groupInvite.subject',
      'emails.drawReady.subject',
      'emails.redrawReady.subject',
      'emails.wishlistUpdated.bodyMultiple',
      'emails.wishlistReminder.subject',
      'emails.wishlistReminder.heading',
      'emails.wishlistReminder.body',
      'emails.wishlistReminder.ctaLabel',
      'emails.qaMessage.subjectForGiftee',
      'emails.qaMessage.subjectForSanta',
    ] as const;
    for (const key of keys) expect(S.I18N_MESSAGE_KEYS).toContain(key);
  });
});

describe('Notification request and response schemas', () => {
  it('normalizes, deduplicates, and enforces pre-dedup array bounds and strictness', () => {
    const ok = S.SendInviteEmailsRequestSchema.safeParse({
      emails: ['  Alice@Example.COM ', 'bob@example.com', 'alice@example.com'],
    });
    expect(ok.success && ok.data.emails).toEqual(['alice@example.com', 'bob@example.com']);
    const max20 = Array.from({ length: 20 }, (_, i) => `u${i}@example.com`);
    expect(S.SendInviteEmailsRequestSchema.safeParse({ emails: max20 }).success).toBe(true);

    const empty = S.SendInviteEmailsRequestSchema.safeParse({ emails: [] });
    expect(!empty.success && empty.error.issues[0]?.message).toBe('errors.inviteEmailsEmpty');

    const tooMany = S.SendInviteEmailsRequestSchema.safeParse({
      emails: Array.from({ length: 21 }, () => 'dup@example.com'),
    });
    expect(!tooMany.success && tooMany.error.issues[0]?.message).toBe('errors.inviteEmailsTooMany');

    const oversized = `${'a'.repeat(245)}@example.com`;
    for (const bad of ['bad-email', 'a@b.com\n', 'a@b.com\r', 'a\u0000@b.com', oversized]) {
      const res = S.SendInviteEmailsRequestSchema.safeParse({ emails: [bad] });
      expect(!res.success && res.error.issues[0]?.message).toBe('errors.inviteEmailInvalid');
    }

    const extra = S.SendInviteEmailsRequestSchema.safeParse({ emails: ['a@b.com'], extra: 1 });
    expect(!extra.success && extra.error.issues[0]?.code).toBe('unrecognized_keys');
  });

  it('strictly validates SendInviteEmailsResponseSchema and FlushWishlistDigestsResponseSchema', () => {
    const okInvite = { sentCount: 2, inviteEmailCount: 10, inviteEmailCap: 100 };
    expect(S.SendInviteEmailsResponseSchema.safeParse(okInvite).success).toBe(true);
    expect(S.SendInviteEmailsResponseSchema.safeParse({ ...okInvite, sentCount: 0 }).success).toBe(
      false,
    );
    expect(S.SendInviteEmailsResponseSchema.safeParse({ ...okInvite, extra: 1 }).success).toBe(
      false,
    );

    const okFlush = {
      scannedCount: 3,
      sentCount: 2,
      cancelledCount: 1,
      skippedCount: 0,
      failedCount: 0,
    };
    expect(S.FlushWishlistDigestsResponseSchema.safeParse(okFlush).success).toBe(true);
    expect(
      S.FlushWishlistDigestsResponseSchema.safeParse({ ...okFlush, failedCount: -1 }).success,
    ).toBe(false);
    expect(
      S.FlushWishlistDigestsResponseSchema.safeParse({ ...okFlush, extra: true }).success,
    ).toBe(false);

    const okReminder = {
      attemptedCount: 3,
      sentCount: 2,
      failedCount: 1,
      lastSentAt: '2026-12-10T20:00:00.000Z',
      nextAvailableAt: '2026-12-11T20:00:00.000Z',
    };
    expect(S.SendWishlistRemindersResponseSchema.safeParse(okReminder).success).toBe(true);
    expect(
      S.SendWishlistRemindersResponseSchema.safeParse({
        attemptedCount: 0,
        sentCount: 0,
        failedCount: 0,
        lastSentAt: null,
        nextAvailableAt: null,
      }).success,
    ).toBe(true);
    expect(
      S.SendWishlistRemindersResponseSchema.safeParse({ ...okReminder, sentCount: -1 }).success,
    ).toBe(false);
    expect(
      S.SendWishlistRemindersResponseSchema.safeParse({ ...okReminder, lastSentAt: 'not-a-date' })
        .success,
    ).toBe(false);
    expect(
      S.SendWishlistRemindersResponseSchema.safeParse({ ...okReminder, extra: true }).success,
    ).toBe(false);
  });
});

describe('Email template helpers and invite email renderer', () => {
  it('escapes HTML, strips control chars, and interpolates single-pass safely', () => {
    expect(S.escapeHtml(`<a href="x">&'test'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&amp;&#39;test&#39;&lt;/a&gt;',
    );
    expect(S.stripControlChars('Hello\r\n\tWorld\u0000\u007f!')).toBe('Hello World !');
    expect(
      S.interpolateTemplate(
        '{{organizer}} -> {{groupName}} {{toString}}',
        { organizer: '$50 $& {{groupName}}', groupName: 'Cozy' },
        S.escapeHtml,
      ),
    ).toBe('$50 $&amp; {{groupName}} -> Cozy {{toString}}');
  });

  it('renders group invite emails in en and ru with code, legacy null code, and safe Intl guards', () => {
    for (const locale of S.SUPPORTED_LOCALES) {
      const full = S.renderGroupInviteEmail({
        locale,
        groupName: 'Winter Team',
        organizerDisplayName: 'Alice',
        inviteUrl: INVITE_URL,
        inviteCode: 'K9M4-X7P2',
        budgetAmount: 50,
        budgetCurrency: 'USD',
        exchangeDate: '2026-12-24',
      });
      assertTrackingFree(full);
      expect(full.subject).toContain('Winter Team');
      expect(full.html).toContain(INVITE_URL);
      expect(full.html).toContain('K9M4-X7P2');
      expect(full.text).toContain('2026');

      const legacy = S.renderGroupInviteEmail({
        locale,
        groupName: 'Legacy',
        organizerDisplayName: 'Alice',
        inviteUrl: INVITE_URL,
        inviteCode: null,
        budgetAmount: 50,
        budgetCurrency: null,
        exchangeDate: '2026-02-31',
      });
      assertTrackingFree(legacy);
      expect(legacy.html).not.toContain('K9M4-X7P2');
      expect(legacy.text).not.toContain('2026-02-31');
    }
    expect(() =>
      S.renderGroupInviteEmail({
        locale: 'en',
        groupName: 'Bad Intl',
        organizerDisplayName: 'Alice',
        inviteUrl: INVITE_URL,
        inviteCode: null,
        budgetAmount: 25,
        budgetCurrency: 'INVALID',
        exchangeDate: 'not-a-date',
      }),
    ).not.toThrow();
  });
});

describe('Draw, wishlist digest, anonymous Q&A and security email renderers', () => {
  it('renders draw, redraw, wishlist digest, and Q&A emails with secrecy guarantees in en and ru', () => {
    for (const locale of S.SUPPORTED_LOCALES) {
      const draw = S.renderDrawReadyEmail({ locale, groupName: 'Office', groupUrl: GROUP_URL });
      const redraw = S.renderRedrawReadyEmail({ locale, groupName: 'Office', groupUrl: GROUP_URL });
      assertTrackingFree(draw);
      assertTrackingFree(redraw);
      expect(draw.subject).not.toBe(redraw.subject);
      expect(draw.html).toContain(GROUP_URL);
      expect(redraw.text).toContain(GROUP_URL);

      const single = S.renderWishlistUpdatedEmail({
        locale,
        groupName: 'Office',
        gifteeDisplayName: 'Carol',
        changeCount: 1,
        groupUrl: GROUP_URL,
      });
      const multi = S.renderWishlistUpdatedEmail({
        locale,
        groupName: 'Office',
        gifteeDisplayName: 'Carol',
        changeCount: 3,
        groupUrl: GROUP_URL,
      });
      assertTrackingFree(single);
      assertTrackingFree(multi);
      expect(single.text).toContain('Carol');
      expect(multi.text).toContain('3');
      expect(single.text).not.toBe(multi.text);

      const forGiftee = S.renderAnonymousQaMessageEmail({
        recipientRole: 'GIFTEE',
        locale,
        groupName: 'Office',
        groupUrl: GROUP_URL,
      });
      const forSanta = S.renderAnonymousQaMessageEmail({
        recipientRole: 'SANTA',
        locale,
        groupName: 'Office',
        gifteeDisplayName: 'Carol',
        groupUrl: GROUP_URL,
      });
      assertTrackingFree(forGiftee);
      assertTrackingFree(forSanta);
      expect(forGiftee.text).not.toContain('Carol');
      expect(forSanta.text).toContain('Carol');
      expect(forGiftee.html).toContain(GROUP_URL);
    }
  });

  it('sanitizes adversarial input across subject, HTML, and text and rejects unsafe CTA URLs', () => {
    const rendered = S.renderGroupInviteEmail({
      locale: 'en',
      groupName: ADVERSARIAL,
      organizerDisplayName: ADVERSARIAL,
      inviteUrl: INVITE_URL,
      inviteCode: 'K9M4-X7P2',
    });
    assertTrackingFree(rendered);
    expect(rendered.subject).toContain('$50 $& {{groupName}} <script> Injected');
    expect(rendered.text).toContain('$50 $& {{groupName}} <script> Injected');
    expect(rendered.html).toContain('$50 $&amp; {{groupName}} &lt;script&gt; Injected');
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).not.toContain('&amp;amp;');

    for (const badUrl of ['javascript:alert(1)', 'data:text/html,hi', 'https://a.test/\r\nx']) {
      expect(() =>
        S.renderDrawReadyEmail({ locale: 'en', groupName: 'Office', groupUrl: badUrl }),
      ).toThrow(RangeError);
    }
  });
});

describe('Wishlist reminder email renderer', () => {
  it('renders localized wishlist reminder emails in en and ru with escaping, URL validation, and zero assignment leakage', () => {
    const enReminder = S.renderWishlistReminderEmail({
      locale: 'en',
      groupName: 'Winter Team',
      groupUrl: GROUP_URL,
    });
    const ruReminder = S.renderWishlistReminderEmail({
      locale: 'ru',
      groupName: 'Winter Team',
      groupUrl: GROUP_URL,
    });
    for (const rendered of [enReminder, ruReminder]) {
      assertTrackingFree(rendered);
      expect(rendered.subject).toContain('Winter Team');
      expect(rendered.html).toContain(GROUP_URL);
      expect(rendered.text).toContain(GROUP_URL);
    }
    expect(enReminder.subject).not.toBe(ruReminder.subject);
    expect(enReminder.text).toContain('Add my wishlist');
    expect(ruReminder.text).toContain('Заполнить вишлист');

    const sanitized = S.renderWishlistReminderEmail({
      locale: 'en',
      groupName: ADVERSARIAL,
      groupUrl: GROUP_URL,
      ...({ gifteeDisplayName: 'SecretGiftee', santaUid: 'secret-santa' } as object),
    });
    assertTrackingFree(sanitized);
    expect(sanitized.subject).toContain('$50 $& {{groupName}} <script> Injected');
    expect(sanitized.html).toContain('$50 $&amp; {{groupName}} &lt;script&gt; Injected');
    expect(sanitized.html).not.toContain('<script>');
    expect(sanitized.html).not.toContain('&amp;amp;');
    expect(`${sanitized.subject}\n${sanitized.html}\n${sanitized.text}`).not.toContain(
      'SecretGiftee',
    );
    expect(`${sanitized.subject}\n${sanitized.html}\n${sanitized.text}`).not.toContain(
      'secret-santa',
    );
    for (const badUrl of ['javascript:alert(1)', 'data:text/html,hi', 'https://a.test/\r\nx']) {
      expect(() =>
        S.renderWishlistReminderEmail({ locale: 'en', groupName: 'Office', groupUrl: badUrl }),
      ).toThrow(RangeError);
    }
  });
});
