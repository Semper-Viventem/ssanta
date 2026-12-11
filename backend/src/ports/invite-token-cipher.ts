export class InviteCiphertextDecryptionError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'InviteCiphertextDecryptionError';
  }
}

export interface InviteTokenCipher {
  generateToken(): string;
  hashToken(token: string): string;
  encryptToken(token: string, groupId: string): string;
  decryptToken(ciphertext: string, groupId: string): string;
  generateInviteCode(): string;
  encryptInviteCode(canonicalCode: string, groupId: string): string;
  decryptInviteCode(ciphertext: string, groupId: string): string;
}
