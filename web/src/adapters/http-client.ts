import {
  ApiErrorEnvelopeSchema,
  type ApiErrorCode,
  type I18nMessageKey,
  type Locale,
} from '@ssanta/shared';

export const API_REQUEST_TIMEOUT_MS = 10_000;
export const AVATAR_UPLOAD_TIMEOUT_MS = 20_000;
export const WISHLIST_PHOTO_UPLOAD_TIMEOUT_MS = 25_000;
export const WISHLIST_PHOTO_FETCH_TIMEOUT_MS = 20_000;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NO_CONTENT = 204;
const RETRY_AFTER_HEADER = 'Retry-After';
const NUMERIC_SECONDS_PATTERN = /^\d+$/;

export type IdTokenProvider = (forceRefresh?: boolean) => Promise<string | null>;
export type LocaleProvider = () => Locale;
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ResponseSchema<T> {
  safeParse(
    data: unknown,
  ): { readonly success: true; readonly data: T } | { readonly success: false };
}

export interface AuthenticatedHttpConfig {
  readonly getIdToken: IdTokenProvider;
  readonly fetcher?: typeof fetch | undefined;
  readonly getLocale?: LocaleProvider | undefined;
}

export interface VoidRequestOptions {
  readonly method: HttpMethod;
  readonly path: string;
  readonly body?: unknown;
  readonly signal?: AbortSignal | undefined;
}

export interface JsonRequestOptions<T> extends VoidRequestOptions {
  readonly schema: ResponseSchema<T>;
}

export interface BinaryRequestOptions<T> {
  readonly method: HttpMethod;
  readonly path: string;
  readonly body: Blob;
  readonly contentType?: string | undefined;
  readonly schema: ResponseSchema<T>;
  readonly timeoutMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface BlobRequestOptions {
  readonly path: string;
  readonly accept?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

interface RawAuthenticatedRequestOptions {
  readonly method: HttpMethod;
  readonly path: string;
  readonly accept?: string | undefined;
  readonly contentType?: string | undefined;
  readonly rawBody?: BodyInit | undefined;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal | undefined;
}

export class ApiClientError extends Error {
  readonly details?: Readonly<Record<string, unknown>>;
  readonly retryAfterSeconds?: number;
  constructor(
    readonly statusCode: number,
    readonly code: ApiErrorCode,
    readonly messageKey: I18nMessageKey,
    details?: Readonly<Record<string, unknown>>,
    retryAfterSeconds?: number,
  ) {
    super(code);
    this.name = 'ApiClientError';
    if (details !== undefined) this.details = details;
    if (retryAfterSeconds !== undefined) this.retryAfterSeconds = retryAfterSeconds;
  }
}

const unexpectedPayloadError = (statusCode: number, retryAfter?: number): ApiClientError =>
  new ApiClientError(statusCode, 'INTERNAL_ERROR', 'common.unexpectedError', undefined, retryAfter);

function parseRetryAfterSeconds(headers: Headers): number | undefined {
  const raw = headers.get(RETRY_AFTER_HEADER)?.trim();
  if (!raw || !NUMERIC_SECONDS_PATTERN.test(raw)) return undefined;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  const retryAfter = parseRetryAfterSeconds(response.headers);
  try {
    const parsed = ApiErrorEnvelopeSchema.safeParse(await response.json());
    if (parsed.success) {
      const { code, messageKey, details } = parsed.data.error;
      return new ApiClientError(response.status, code, messageKey, details, retryAfter);
    }
  } catch {
    // Fall back to sanitized generic error key on non-JSON responses.
  }
  return unexpectedPayloadError(response.status, retryAfter);
}

async function parseJsonResponse<T>(response: Response, schema: ResponseSchema<T>): Promise<T> {
  if (response.status === HTTP_NO_CONTENT) throw unexpectedPayloadError(response.status);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw unexpectedPayloadError(response.status);
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw unexpectedPayloadError(response.status);
  return parsed.data;
}

async function executeAuthenticatedRequest(
  config: AuthenticatedHttpConfig,
  options: RawAuthenticatedRequestOptions,
): Promise<Response> {
  const token = (await config.getIdToken())?.trim();
  if (!token) {
    throw new ApiClientError(HTTP_UNAUTHORIZED, 'UNAUTHENTICATED', 'errors.unauthenticated');
  }
  const exec: typeof fetch = config.fetcher ?? ((input, init) => globalThis.fetch(input, init));
  const controller = new AbortController();
  const forwardAbort = (): void => controller.abort();
  if (options.signal?.aborted) forwardAbort();
  else options.signal?.addEventListener('abort', forwardAbort, { once: true });
  const timer = setTimeout(forwardAbort, options.timeoutMs);
  try {
    const headers: Record<string, string> = {
      Accept: options.accept ?? 'application/json',
      Authorization: `Bearer ${token}`,
      ...(config.getLocale ? { 'Accept-Language': config.getLocale() } : {}),
      ...(options.contentType ? { 'Content-Type': options.contentType } : {}),
    };
    const init: RequestInit = { method: options.method, headers, signal: controller.signal };
    if (options.rawBody !== undefined) init.body = options.rawBody;
    const response = await exec(options.path, init);
    if (!response.ok) throw await parseErrorResponse(response);
    return response;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', forwardAbort);
  }
}

export async function authenticatedJsonRequest<T>(
  config: AuthenticatedHttpConfig,
  options: JsonRequestOptions<T>,
): Promise<T> {
  const response = await executeAuthenticatedRequest(config, {
    method: options.method,
    path: options.path,
    contentType: options.body !== undefined ? 'application/json' : undefined,
    rawBody: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    timeoutMs: API_REQUEST_TIMEOUT_MS,
    signal: options.signal,
  });
  return parseJsonResponse(response, options.schema);
}

export async function authenticatedBinaryRequest<T>(
  config: AuthenticatedHttpConfig,
  options: BinaryRequestOptions<T>,
): Promise<T> {
  const contentType = options.contentType?.trim() || options.body.type.trim();
  const response = await executeAuthenticatedRequest(config, {
    method: options.method,
    path: options.path,
    contentType: contentType.length > 0 ? contentType : undefined,
    rawBody: options.body,
    timeoutMs: options.timeoutMs ?? AVATAR_UPLOAD_TIMEOUT_MS,
    signal: options.signal,
  });
  return parseJsonResponse(response, options.schema);
}

export async function authenticatedBlobRequest(
  config: AuthenticatedHttpConfig,
  options: BlobRequestOptions,
): Promise<Blob> {
  const response = await executeAuthenticatedRequest(config, {
    method: 'GET',
    path: options.path,
    accept: options.accept ?? 'image/webp',
    timeoutMs: options.timeoutMs ?? WISHLIST_PHOTO_FETCH_TIMEOUT_MS,
    signal: options.signal,
  });
  if (response.status === HTTP_NO_CONTENT) throw unexpectedPayloadError(response.status);
  return response.blob();
}

export async function authenticatedNoContentRequest(
  config: AuthenticatedHttpConfig,
  options: VoidRequestOptions,
): Promise<void> {
  await executeAuthenticatedRequest(config, {
    method: options.method,
    path: options.path,
    contentType: options.body !== undefined ? 'application/json' : undefined,
    rawBody: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    timeoutMs: API_REQUEST_TIMEOUT_MS,
    signal: options.signal,
  });
}
