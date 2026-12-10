import type { FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { emailNotVerifiedError, unauthenticatedError } from '../application/app-error.js';
import type { TokenVerifier, VerifiedAuthUser } from '../ports/token-verifier.js';

const BEARER_TOKEN_PATTERN = /^Bearer\s+(\S+)$/i;

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: VerifiedAuthUser;
  }
}

export function createRequireAuthenticatedUser(
  tokenVerifier: TokenVerifier,
): preHandlerAsyncHookHandler {
  return async (request: FastifyRequest): Promise<void> => {
    const header = request.headers.authorization;
    const token = typeof header === 'string' ? BEARER_TOKEN_PATTERN.exec(header.trim())?.[1] : null;
    if (!token) throw unauthenticatedError();
    request.authUser = await tokenVerifier.verifyIdToken(token);
  };
}

export const requireVerifiedEmail: preHandlerAsyncHookHandler = (request: FastifyRequest) => {
  if (!request.authUser) return Promise.reject(unauthenticatedError());
  if (!request.authUser.emailVerified) return Promise.reject(emailNotVerifiedError());
  return Promise.resolve();
};
