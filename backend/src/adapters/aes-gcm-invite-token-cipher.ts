import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { INVITE_TOKEN_BYTES } from '@ssanta/shared';
import type { InviteTokenCipher } from '../ports/invite-token-cipher.js';

const AES_GCM_ALGORITHM = 'aes-256-gcm';
const AES_GCM_KEY_BYTES = 32;
const AES_GCM_IV_BYTES = 12;
const AES_GCM_AUTH_TAG_BYTES = 16;
const AES_GCM_OPTIONS = { authTagLength: AES_GCM_AUTH_TAG_BYTES } as const;
const CIPHERTEXT_VERSION = 'v1';
const CIPHERTEXT_PART_COUNT = 4;
const CIPHERTEXT_SEPARATOR = '.';
const HASH_ALGORITHM = 'sha256';
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const BASE64_QUANTUM = 4;
const INVALID_CIPHERTEXT_ERROR = 'Invalid invite token ciphertext';

function decodeStrictBase64(part: string): Buffer {
  if (part.length === 0 || part.length % BASE64_QUANTUM !== 0 || !BASE64_PATTERN.test(part)) {
    throw new Error(INVALID_CIPHERTEXT_ERROR);
  }
  const decoded = Buffer.from(part, 'base64');
  if (decoded.toString('base64') !== part) throw new Error(INVALID_CIPHERTEXT_ERROR);
  return decoded;
}

function parseCiphertext(ciphertext: string) {
  const parts = ciphertext.split(CIPHERTEXT_SEPARATOR);
  if (parts.length !== CIPHERTEXT_PART_COUNT || parts[0] !== CIPHERTEXT_VERSION) {
    throw new Error(INVALID_CIPHERTEXT_ERROR);
  }
  const [iv, authTag, encrypted] = parts.slice(1).map(decodeStrictBase64);
  if (
    !iv ||
    !authTag ||
    !encrypted ||
    iv.length !== AES_GCM_IV_BYTES ||
    authTag.length !== AES_GCM_AUTH_TAG_BYTES ||
    encrypted.length === 0
  ) {
    throw new Error(INVALID_CIPHERTEXT_ERROR);
  }
  return { iv, authTag, encrypted };
}

export class AesGcmInviteTokenCipher implements InviteTokenCipher {
  private readonly key: Buffer;

  public constructor(key: Buffer) {
    if (key.length !== AES_GCM_KEY_BYTES)
      throw new Error('Invalid invite token encryption key length');
    this.key = Buffer.from(key);
  }

  public generateToken(): string {
    return randomBytes(INVITE_TOKEN_BYTES).toString('base64url');
  }

  public hashToken(token: string): string {
    return createHash(HASH_ALGORITHM).update(token, 'utf8').digest('hex');
  }

  public encryptToken(token: string, groupId: string): string {
    if (token.length === 0 || groupId.length === 0) {
      throw new Error('Invite token and groupId must be non-empty');
    }
    const iv = randomBytes(AES_GCM_IV_BYTES);
    const cipher = createCipheriv(AES_GCM_ALGORITHM, this.key, iv, AES_GCM_OPTIONS);
    cipher.setAAD(Buffer.from(groupId, 'utf8'));
    const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return [
      CIPHERTEXT_VERSION,
      iv.toString('base64'),
      authTag.toString('base64'),
      encrypted.toString('base64'),
    ].join(CIPHERTEXT_SEPARATOR);
  }

  public decryptToken(ciphertext: string, groupId: string): string {
    if (groupId.length === 0) throw new Error(INVALID_CIPHERTEXT_ERROR);
    const { iv, authTag, encrypted } = parseCiphertext(ciphertext);
    try {
      const decipher = createDecipheriv(AES_GCM_ALGORITHM, this.key, iv, AES_GCM_OPTIONS);
      decipher.setAAD(Buffer.from(groupId, 'utf8'));
      decipher.setAuthTag(authTag);
      return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    } catch {
      throw new Error(INVALID_CIPHERTEXT_ERROR);
    }
  }
}
