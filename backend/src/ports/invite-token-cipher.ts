export interface InviteTokenCipher {
  generateToken(): string;
  hashToken(token: string): string;
  encryptToken(token: string, groupId: string): string;
  decryptToken(ciphertext: string, groupId: string): string;
}
