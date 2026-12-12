export interface InternalJobOidcVerifier {
  verifyIdToken(
    token: string,
    expectedAudience: string,
    expectedServiceAccountEmail?: string,
  ): Promise<boolean>;
}
