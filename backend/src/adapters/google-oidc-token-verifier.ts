import { OAuth2Client } from 'google-auth-library';
import type { InternalJobOidcVerifier } from '../ports/internal-job-oidc-verifier.js';

const GOOGLE_OIDC_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

export interface GoogleOidcTokenPayload {
  readonly iss?: string;
  readonly email?: string;
  readonly email_verified?: boolean;
}

export interface GoogleOidcTicket {
  getPayload(): GoogleOidcTokenPayload | undefined;
}

export interface GoogleOidcClient {
  verifyIdToken(options: {
    readonly idToken: string;
    readonly audience: string;
  }): Promise<GoogleOidcTicket>;
}

export class GoogleOidcTokenVerifier implements InternalJobOidcVerifier {
  private readonly client: GoogleOidcClient;

  public constructor(client: GoogleOidcClient = new OAuth2Client()) {
    this.client = client;
  }

  public async verifyIdToken(
    token: string,
    expectedAudience: string,
    expectedServiceAccountEmail?: string,
  ): Promise<boolean> {
    try {
      const ticket = await this.client.verifyIdToken({
        idToken: token,
        audience: expectedAudience,
      });
      const payload = ticket.getPayload();
      if (payload === undefined || payload.iss === undefined) {
        return false;
      }
      if (!GOOGLE_OIDC_ISSUERS.has(payload.iss)) {
        return false;
      }
      if (expectedServiceAccountEmail !== undefined) {
        if (payload.email_verified !== true || typeof payload.email !== 'string') {
          return false;
        }
        return payload.email.toLowerCase() === expectedServiceAccountEmail.toLowerCase();
      }
      return true;
    } catch {
      return false;
    }
  }
}
