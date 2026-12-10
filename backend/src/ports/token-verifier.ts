export interface VerifiedAuthUser {
  readonly uid: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly displayName: string | null;
  readonly avatarUrl: string | null;
}

export interface TokenVerifier {
  verifyIdToken(token: string): Promise<VerifiedAuthUser>;
}
