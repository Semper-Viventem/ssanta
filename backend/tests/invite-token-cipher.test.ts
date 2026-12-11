import { createHash } from 'node:crypto';
import { INVITE_TOKEN_BYTES } from '@ssanta/shared';
import { describe, expect, it } from 'vitest';
import { AesGcmInviteTokenCipher } from '../src/adapters/aes-gcm-invite-token-cipher.js';

const TEST_KEY = Buffer.from('0123456789abcdef'.repeat(4), 'hex');
const OTHER_KEY = Buffer.from('fedcba9876543210'.repeat(4), 'hex');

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

    expect(() => cipher.decryptToken(ct, 'grp-beta')).toThrow('Invalid invite token ciphertext');
    expect(() => otherCipher.decryptToken(ct, 'grp-alpha')).toThrow(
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
      expect(() => cipher.decryptToken(payload, 'grp-alpha')).toThrow(
        'Invalid invite token ciphertext',
      );
    }
  });
});
