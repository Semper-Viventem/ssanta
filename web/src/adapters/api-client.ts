import {
  AvatarMutationResponseSchema,
  ME_AVATAR_ENDPOINT_PATH,
  ME_ENDPOINT_PATH,
  UserProfileSchema,
  type UpdateProfileRequest,
  type UserProfile,
} from '@ssanta/shared';
import {
  AVATAR_UPLOAD_TIMEOUT_MS,
  authenticatedBinaryRequest,
  authenticatedJsonRequest,
  type IdTokenProvider,
  type LocaleProvider,
} from './http-client';

export { API_REQUEST_TIMEOUT_MS, AVATAR_UPLOAD_TIMEOUT_MS, ApiClientError } from './http-client';

export interface MeApiClient {
  getMyProfile(signal?: AbortSignal): Promise<UserProfile>;
  updateMyProfile(patch: UpdateProfileRequest, signal?: AbortSignal): Promise<UserProfile>;
  uploadMyAvatar(file: File | Blob, signal?: AbortSignal): Promise<UserProfile>;
  deleteMyAvatar(signal?: AbortSignal): Promise<UserProfile>;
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
    uploadMyAvatar: async (file, signal) => {
      const result = await authenticatedBinaryRequest(config, {
        method: 'PUT',
        path: ME_AVATAR_ENDPOINT_PATH,
        body: file,
        contentType: file.type,
        schema: AvatarMutationResponseSchema,
        timeoutMs: AVATAR_UPLOAD_TIMEOUT_MS,
        signal,
      });
      return result.profile;
    },
    deleteMyAvatar: async (signal) => {
      const result = await authenticatedJsonRequest(config, {
        method: 'DELETE',
        path: ME_AVATAR_ENDPOINT_PATH,
        schema: AvatarMutationResponseSchema,
        signal,
      });
      return result.profile;
    },
  };
}
