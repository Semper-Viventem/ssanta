import { describe, expect, it, vi } from 'vitest';
import {
  isSuppressedTestEmail,
  ResendNotificationSender,
  type ResendEmailClient,
  type ResendSendOptions,
  type ResendSendPayload,
} from '../src/adapters/resend-notification-sender.js';
import { createLogger } from '../src/config/logger.js';
import type { OutboundEmailMessage } from '../src/ports/notification-sender.js';
import { createMemoryLogCapture } from './support/memory-log-capture.js';

const FROM_ADDRESS = 'Secret Santa <noreply@santa.kulikov.software>';
const SAMPLE_MESSAGE: OutboundEmailMessage = {
  category: 'GROUP_INVITE',
  to: 'alice@secret.test',
  locale: 'en',
  subject: 'You are invited to Secret Club',
  html: '<p>Join https://santa.kulikov.software/invite/rawTokenSecret</p>',
  text: 'Join https://santa.kulikov.software/invite/rawTokenSecret',
  idempotencyKey: 'invite:grp-1:2026-12-10T10:00:00.000Z:0123456789abcdef',
};

describe('ResendNotificationSender', () => {
  it('forwards payload and idempotencyKey and logs only safe metadata on success', async () => {
    const capture = createMemoryLogCapture();
    const send = vi.fn<
      (
        payload: ResendSendPayload,
        options?: ResendSendOptions,
      ) => Promise<{ data: { id: string }; error: null }>
    >(() => Promise.resolve({ data: { id: 're_msg_123' }, error: null }));
    const client: ResendEmailClient = { emails: { send } };
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client,
      logger: createLogger('info', capture.stream),
      maxRetries: 0,
    });

    await sender.sendEmail(SAMPLE_MESSAGE);

    expect(send).toHaveBeenCalledWith(
      {
        from: FROM_ADDRESS,
        to: [SAMPLE_MESSAGE.to],
        subject: SAMPLE_MESSAGE.subject,
        html: SAMPLE_MESSAGE.html,
        text: SAMPLE_MESSAGE.text,
      },
      { idempotencyKey: SAMPLE_MESSAGE.idempotencyKey },
    );
    const rawLogs = capture.readRaw();
    expect(rawLogs).not.toContain('alice@secret.test');
    expect(rawLogs).not.toContain('Secret Club');
    expect(rawLogs).not.toContain('rawTokenSecret');
    expect(capture.readEntries()[0]).toMatchObject({
      transport: 'resend',
      category: 'GROUP_INVITE',
      locale: 'en',
      idempotencyKey: SAMPLE_MESSAGE.idempotencyKey,
    });
  });
});

describe('ResendNotificationSender reserved test-domain suppression', () => {
  it('suppresses ssanta.test and santa.test test accounts without calling Resend or logging PII', async () => {
    const suppressedAddresses = [
      'test-santa-2b4372-01@ssanta.test',
      'bob@santa.test',
      '  Carol@SANTA.TEST.  ',
      'bot@sub.ssanta.test',
      'qa@staging.santa.test',
    ];
    for (const to of suppressedAddresses) {
      expect(isSuppressedTestEmail(to)).toBe(true);
    }
    for (const allowed of [
      'alice@secret.test',
      'alice@mysanta.test',
      'alice@notssanta.test',
      'alice@santa.kulikov.software',
      'alice@example.com',
      'missing-at-sign',
      'trailing-at@',
      '@santa.test',
      'alice@.santa.test',
    ]) {
      expect(isSuppressedTestEmail(allowed)).toBe(false);
    }

    const capture = createMemoryLogCapture();
    const send = vi.fn();
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client: { emails: { send } },
      logger: createLogger('info', capture.stream),
    });

    await sender.sendEmail({
      ...SAMPLE_MESSAGE,
      category: 'REDRAW_READY',
      to: 'test-santa-2b4372-01@ssanta.test',
    });
    await sender.sendEmail({
      ...SAMPLE_MESSAGE,
      category: 'DRAW_READY',
      to: 'qa.user@santa.test',
    });

    expect(send).not.toHaveBeenCalled();
    const rawLogs = capture.readRaw();
    expect(rawLogs).not.toContain('test-santa-2b4372-01@ssanta.test');
    expect(rawLogs).not.toContain('qa.user@santa.test');
    expect(rawLogs).not.toContain('Secret Club');
    expect(rawLogs).not.toContain('rawTokenSecret');
    expect(capture.readEntries()).toHaveLength(2);
    expect(capture.readEntries()[0]).toMatchObject({
      transport: 'resend',
      category: 'REDRAW_READY',
      locale: 'en',
      idempotencyKey: SAMPLE_MESSAGE.idempotencyKey,
      suppressed: true,
      suppressedReason: 'test_email_domain',
    });
    expect(capture.readEntries()[1]).toMatchObject({
      transport: 'resend',
      category: 'DRAW_READY',
      locale: 'en',
      idempotencyKey: SAMPLE_MESSAGE.idempotencyKey,
      suppressed: true,
      suppressedReason: 'test_email_domain',
    });
  });
});

describe('ResendNotificationSender failure handling', () => {
  it('rejects with sanitized error and zero PII when Resend returns { data: null, error }', async () => {
    const capture = createMemoryLogCapture();
    const client: ResendEmailClient = {
      emails: {
        send: () =>
          Promise.resolve({
            data: null,
            error: {
              name: 'validation_error',
              statusCode: 422,
              message: 'Invalid recipient alice@secret.test',
            },
          }),
      },
    };
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client,
      logger: createLogger('info', capture.stream),
      maxRetries: 0,
    });

    await expect(sender.sendEmail(SAMPLE_MESSAGE)).rejects.toThrow('Resend email delivery failed');

    const rawLogs = capture.readRaw();
    expect(rawLogs).not.toContain('alice@secret.test');
    expect(rawLogs).not.toContain('Invalid recipient');
    expect(rawLogs).not.toContain('rawTokenSecret');
    expect(capture.readEntries()[0]).toMatchObject({
      transport: 'resend',
      category: 'GROUP_INVITE',
      locale: 'en',
      idempotencyKey: SAMPLE_MESSAGE.idempotencyKey,
      errorName: 'validation_error',
      statusCode: 422,
    });
  });

  it('rejects with sanitized error and zero PII when SDK throws a network exception', async () => {
    const capture = createMemoryLogCapture();
    const client: ResendEmailClient = {
      emails: {
        send: () =>
          Promise.reject(new TypeError('ECONNRESET sending to alice@secret.test with re_live_key')),
      },
    };
    const sender = new ResendNotificationSender({
      fromAddress: FROM_ADDRESS,
      client,
      logger: createLogger('info', capture.stream),
      maxRetries: 0,
    });

    await expect(sender.sendEmail(SAMPLE_MESSAGE)).rejects.toThrow('Resend email delivery failed');

    const rawLogs = capture.readRaw();
    expect(rawLogs).not.toContain('alice@secret.test');
    expect(rawLogs).not.toContain('re_live_key');
    expect(rawLogs).not.toContain('ECONNRESET');
    expect(capture.readEntries()[0]).toMatchObject({
      transport: 'resend',
      category: 'GROUP_INVITE',
      locale: 'en',
      idempotencyKey: SAMPLE_MESSAGE.idempotencyKey,
      errorName: 'TypeError',
    });
  });
});
