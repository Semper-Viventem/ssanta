import {
  ApiErrorEnvelopeSchema,
  ME_ENDPOINT_PATH,
  UserProfileSchema,
  type ApiErrorCode,
  type I18nMessageKey,
  type Locale,
  type UpdateProfileRequest,
  type UserProfile,
} from '@ssanta/shared';

export const API_REQUEST_TIMEOUT_MS = 10_000;
const HTTP_UNAUTHORIZED = 401;

export class ApiClientError extends Error {
  readonly details?: Readonly<Record<string, unknown>>;
  constructor(
    readonly statusCode: number,
    readonly code: ApiErrorCode,
    readonly messageKey: I18nMessageKey,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(code);
    this.name = 'ApiClientError';
    if (details !== undefined) this.details = details;
  }
}

export interface MeApiClient {
  getMyProfile(signal?: AbortSignal): Promise<UserProfile>;
  updateMyProfile(patch: UpdateProfileRequest, signal?: AbortSignal): Promise<UserProfile>;
}

async function parseErrorResponse(res: Response): Promise<ApiClientError> {
  try {
    const parsed = ApiErrorEnvelopeSchema.safeParse(await res.json());
    if (parsed.success) {
      const { code, messageKey, details } = parsed.data.error;
      return new ApiClientError(res.status, code, messageKey, details);
    }
  } catch {
    // Fall back to sanitized generic error key on non-JSON responses.
  }
  return new ApiClientError(res.status, 'INTERNAL_ERROR', 'common.unexpectedError');
}

export function createMeApiClient(
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>,
  fetcher?: typeof fetch,
  getLocale?: () => Locale,
): MeApiClient {
  const exec: typeof fetch = fetcher ?? ((input, init) => globalThis.fetch(input, init));
  async function request(method: 'GET' | 'PATCH', body?: UpdateProfileRequest, ext?: AbortSignal) {
    const token = await getIdToken();
    if (!token?.trim()) {
      throw new ApiClientError(HTTP_UNAUTHORIZED, 'UNAUTHENTICATED', 'errors.unauthenticated');
    }
    const ctrl = new AbortController();
    const abort = (): void => ctrl.abort();
    if (ext?.aborted) abort();
    else ext?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, API_REQUEST_TIMEOUT_MS);
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(getLocale ? { 'Accept-Language': getLocale() } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      };
      const init: RequestInit = { method, headers, signal: ctrl.signal };
      if (body !== undefined) init.body = JSON.stringify(body);
      const res = await exec(ME_ENDPOINT_PATH, init);
      if (!res.ok) throw await parseErrorResponse(res);
      return UserProfileSchema.parse(await res.json());
    } finally {
      clearTimeout(timer);
      ext?.removeEventListener('abort', abort);
    }
  }
  return {
    getMyProfile: (s) => request('GET', undefined, s),
    updateMyProfile: (p, s) => request('PATCH', p, s),
  };
}
