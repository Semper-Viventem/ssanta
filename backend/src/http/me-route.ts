import { ME_ENDPOINT_PATH } from '@ssanta/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { unauthenticatedError } from '../application/app-error.js';
import { getOrBootstrapUserProfile } from '../application/get-or-bootstrap-user-profile.js';
import { updateUserProfile } from '../application/update-user-profile.js';
import type { AvatarStorage } from '../ports/avatar-storage.js';
import type { Clock } from '../ports/clock.js';
import type { TokenVerifier, VerifiedAuthUser } from '../ports/token-verifier.js';
import type { UserProfileRepository } from '../ports/user-profile-repository.js';
import { createRequireAuthenticatedUser } from './auth-hook.js';

const HTTP_STATUS_OK = 200;
const CACHE_CONTROL_HEADER = 'Cache-Control';
const CACHE_CONTROL_PRIVATE_NO_CACHE = 'private, no-cache';

export interface MeRouteDependencies {
  readonly clock: Clock;
  readonly tokenVerifier: TokenVerifier;
  readonly userProfileRepository: UserProfileRepository;
  readonly avatarStorage?: AvatarStorage;
}

function getAuthenticatedUser(request: FastifyRequest): VerifiedAuthUser {
  if (!request.authUser) throw unauthenticatedError();
  return request.authUser;
}

function getAcceptLanguage(request: FastifyRequest): string | null {
  const header = request.headers['accept-language'];
  return typeof header === 'string' ? header : null;
}

export function registerMeRoutes(server: FastifyInstance, deps: MeRouteDependencies): void {
  const preHandler = [createRequireAuthenticatedUser(deps.tokenVerifier)];

  server.get(ME_ENDPOINT_PATH, { preHandler }, async (request, reply) => {
    const profile = await getOrBootstrapUserProfile({
      authUser: getAuthenticatedUser(request),
      acceptLanguageHeader: getAcceptLanguage(request),
      userProfileRepository: deps.userProfileRepository,
      clock: deps.clock,
    });
    return reply
      .code(HTTP_STATUS_OK)
      .header(CACHE_CONTROL_HEADER, CACHE_CONTROL_PRIVATE_NO_CACHE)
      .send(profile);
  });

  server.patch(ME_ENDPOINT_PATH, { preHandler }, async (request, reply) => {
    const profile = await updateUserProfile({
      authUser: getAuthenticatedUser(request),
      acceptLanguageHeader: getAcceptLanguage(request),
      input: request.body,
      userProfileRepository: deps.userProfileRepository,
      ...(deps.avatarStorage !== undefined ? { avatarStorage: deps.avatarStorage } : {}),
      clock: deps.clock,
      logger: request.log,
    });
    return reply
      .code(HTTP_STATUS_OK)
      .header(CACHE_CONTROL_HEADER, CACHE_CONTROL_PRIVATE_NO_CACHE)
      .send(profile);
  });
}
