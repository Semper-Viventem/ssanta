import { createHash } from 'node:crypto';
import { INVITE_CODE_ALPHABET, INVITE_CODE_LENGTH, INVITE_TOKEN_BYTES } from '@ssanta/shared';
import { describe, expect, it } from 'vitest';
import { AesGcmInviteTokenCipher } from '../src/adapters/aes-gcm-invite-token-cipher.js';
import { InviteCiphertextDecryptionError } from '../src/ports/invite-token-cipher.js';

const TEST_KEY = Buffer.from('0123456789abcdef'.repeat(4), 'hex');
const OTHER_KEY = Buffer.from('fedcba9876543210'.repeat(4), 'hex');

function expectDecryptionError(fn: () => unknown, message: string): void {
  expect(fn).toThrow(InviteCiphertextDecryptionError);
  expect(fn).toThrow(message);
}

describe('AesGcmInviteTokenCipher', () => {
  it('rejects non-32-byte keys and generates unique 256-bit base64url tokens with SHA-256 hex', () => {
    expect(() => new AesGcmInviteTokenCipher(Buffer.alloc(16))).toThrow(/key length/i);
    expect(() => new AesGcmInviteTokenCipher(Buffer.alloc(33))).toThrow(/key length/i);

    const cipher = new AesGcmInviteTokenCipher(TEST_KEY);
    const first = cipher.generateToken();
    const second = cipher.generateToken();

    expect(first).not.toBe(second);
    expect(first).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Buffer.from(first, 'base64url').length).toBe(INVITE_TOKEN_BYTES);
    expect(cipher.hashToken(first)).toBe(createHash('sha256').update(first, 'utf8').digest('hex'));
  });

  it('encrypts with random IVs into v1.<iv>.<tag>.<ct> and decrypts round-trip', () => {
    const cipher = new AesGcmInviteTokenCipher(TEST_KEY);
    const token = cipher.generateToken();
    const ctA = cipher.encryptToken(token, 'grp-alpha');
    const ctB = cipher.encryptToken(token, 'grp-alpha');

    expect(ctA).not.toBe(ctB);
    expect(ctA.startsWith('v1.')).toBe(true);
    expect(ctA.split('.')).toHaveLength(4);
    expect(cipher.decryptToken(ctA, 'grp-alpha')).toBe(token);
    expect(cipher.decryptToken(ctB, 'grp-alpha')).toBe(token);
  });

  it('fails closed on AAD groupId mismatch, wrong key, and tampered version/IV/tag/ciphertext', () => {
    const cipher = new AesGcmInviteTokenCipher(TEST_KEY);
    const otherCipher = new AesGcmInviteTokenCipher(OTHER_KEY);
    const ct = cipher.encryptToken(cipher.generateToken(), 'grp-alpha');
    const [ver, iv, tag, body] = ct.split('.');
    const flip = (b64: string) => {
      const buf = Buffer.from(b64, 'base64');
      buf[0] = (buf[0] ?? 0) ^ 0xff;
      return buf.toString('base64');
    };

    expectDecryptionError(
      () => cipher.decryptToken(ct, 'grp-beta'),
      'Invalid invite token ciphertext',
    );
    expectDecryptionError(
      () => otherCipher.decryptToken(ct, 'grp-alpha'),
      'Invalid invite token ciphertext',
    );

    const invalid = [
      `v2.${iv}.${tag}.${body}`,
      `${ver}.${flip(iv ?? '')}.${tag}.${body}`,
      `${ver}.${iv}.${flip(tag ?? '')}.${body}`,
      `${ver}.${iv}.${tag}.${flip(body ?? '')}`,
      `${ver}.${Buffer.alloc(8).toString('base64')}.${tag}.${body}`,
      `${ver}.${iv}.${Buffer.alloc(8).toString('base64')}.${body}`,
      'v1.not-base64.bad',
      '',
    ];
    for (const payload of invalid) {
      expectDecryptionError(
        () => cipher.decryptToken(payload, 'grp-alpha'),
        'Invalid invite token ciphertext',
      );
    }
  });
});

describe('AesGcmInviteTokenCipher invite codes', () => {
  it('generates canonical invite codes, round-trips AES-GCM with domain-separated AAD, and rejects cross-AAD swaps', () => {
    const cipher = new AesGcmInviteTokenCipher(TEST_KEY);
    const otherCipher = new AesGcmInviteTokenCipher(OTHER_KEY);
    const allowed = new Set(INVITE_CODE_ALPHABET);
    const generated = new Set<string>();

    for (let i = 0; i < 40; i += 1) {
      const code = cipher.generateInviteCode();
      expect(code).toHaveLength(INVITE_CODE_LENGTH);
      for (const ch of code) expect(allowed.has(ch)).toBe(true);
      generated.add(code);
    }
    expect(generated.size).toBeGreaterThan(35);

    const code = cipher.generateInviteCode();
    expect(cipher.hashToken(code)).toBe(createHash('sha256').update(code, 'utf8').digest('hex'));
    const codeCtA = cipher.encryptInviteCode(code, 'grp-alpha');
    const codeCtB = cipher.encryptInviteCode(code, 'grp-alpha');
    expect(codeCtA).not.toBe(codeCtB);
    expect(cipher.decryptInviteCode(codeCtA, 'grp-alpha')).toBe(code);
    expect(cipher.decryptInviteCode(codeCtB, 'grp-alpha')).toBe(code);

    const tokenCt = cipher.encryptToken(code, 'grp-alpha');
    expectDecryptionError(
      () => cipher.decryptInviteCode(tokenCt, 'grp-alpha'),
      'Invalid invite code ciphertext',
    );
    expectDecryptionError(
      () => cipher.decryptToken(codeCtA, 'grp-alpha'),
      'Invalid invite token ciphertext',
    );
    expectDecryptionError(
      () => cipher.decryptInviteCode(codeCtA, 'grp-beta'),
      'Invalid invite code ciphertext',
    );
    expectDecryptionError(
      () => otherCipher.decryptInviteCode(codeCtA, 'grp-alpha'),
      'Invalid invite code ciphertext',
    );
    expect(() => cipher.encryptInviteCode('', 'grp-alpha')).toThrow(/non-empty/i);
    expectDecryptionError(
      () => cipher.decryptInviteCode(codeCtA, ''),
      'Invalid invite code ciphertext',
    );
  });
});
