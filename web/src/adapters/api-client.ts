import {
  ME_ENDPOINT_PATH,
  UserProfileSchema,
  type UpdateProfileRequest,
  type UserProfile,
} from '@ssanta/shared';
import { authenticatedJsonRequest, type IdTokenProvider, type LocaleProvider } from './http-client';

export { API_REQUEST_TIMEOUT_MS, ApiClientError } from './http-client';

export interface MeApiClient {
  getMyProfile(signal?: AbortSignal): Promise<UserProfile>;
  updateMyProfile(patch: UpdateProfileRequest, signal?: AbortSignal): Promise<UserProfile>;
}

export function createMeApiClient(
  getIdToken: IdTokenProvider,
  fetcher?: typeof fetch,
  getLocale?: LocaleProvider,
): MeApiClient {
  const config = { getIdToken, fetcher, getLocale };
  return {
    getMyProfile: (signal) =>
      authenticatedJsonRequest(config, {
        method: 'GET',
        path: ME_ENDPOINT_PATH,
        schema: UserProfileSchema,
        signal,
      }),
    updateMyProfile: (patch, signal) =>
      authenticatedJsonRequest(config, {
        method: 'PATCH',
        path: ME_ENDPOINT_PATH,
        body: patch,
        schema: UserProfileSchema,
        signal,
      }),
  };
}
