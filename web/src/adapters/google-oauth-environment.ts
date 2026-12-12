const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const GOOGLE_REDIRECT_PENDING_TTL_MINUTES = 5;

export const GOOGLE_REDIRECT_PENDING_KEY = 'ssanta:google-redirect-pending';
export const GOOGLE_REDIRECT_PENDING_TTL_MS =
  GOOGLE_REDIRECT_PENDING_TTL_MINUTES * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
export const POPUP_FALLBACK_REDIRECT_CODES: ReadonlySet<string> = new Set([
  'auth/popup-blocked',
  'auth/operation-not-supported-in-this-environment',
]);

const EMBEDDED_WEBVIEW_TOKENS =
  /\b(?:FBAN|FBAV|FB_IAB|Instagram|MicroMessenger|WhatsApp|Telegram|Snapchat|LinkedInApp|TikTok|BytedanceWebview|Twitter)\b|\bLine\/|\bMusical_ly(?:_|\b)/i;
const ANDROID_WEBVIEW_PATTERN = /;\s*wv\)/i;
const IOS_DEVICE_PATTERN = /iPhone|iPad|iPod/i;
const APPLE_WEBKIT_PATTERN = /AppleWebKit/i;
const SAFARI_TOKEN_PATTERN = /Safari\//i;
const IOS_STANDALONE_BROWSERS_PATTERN = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i;
const INTEGER_TIMESTAMP_PATTERN = /^\d+$/;

function getSessionStorage(): Storage | null {
  if (typeof window === 'undefined') {
    return null;
  }
  return window.sessionStorage;
}

export function isEmbeddedWebView(userAgent?: string): boolean {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  if (!ua) {
    return false;
  }
  if (EMBEDDED_WEBVIEW_TOKENS.test(ua) || ANDROID_WEBVIEW_PATTERN.test(ua)) {
    return true;
  }
  return (
    IOS_DEVICE_PATTERN.test(ua) &&
    APPLE_WEBKIT_PATTERN.test(ua) &&
    !SAFARI_TOKEN_PATTERN.test(ua) &&
    !IOS_STANDALONE_BROWSERS_PATTERN.test(ua)
  );
}

export function markGoogleRedirectPending(nowMs = Date.now()): void {
  try {
    getSessionStorage()?.setItem(GOOGLE_REDIRECT_PENDING_KEY, String(nowMs));
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

export function clearGoogleRedirectPending(): void {
  try {
    getSessionStorage()?.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

export function consumeGoogleRedirectPending(nowMs = Date.now()): boolean {
  try {
    const storage = getSessionStorage();
    if (!storage) {
      return false;
    }
    const raw = storage.getItem(GOOGLE_REDIRECT_PENDING_KEY);
    storage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
    if (!raw || !INTEGER_TIMESTAMP_PATTERN.test(raw)) {
      return false;
    }
    const timestamp = Number(raw);
    if (!Number.isSafeInteger(timestamp)) {
      return false;
    }
    const elapsedMs = nowMs - timestamp;
    return elapsedMs >= 0 && elapsedMs <= GOOGLE_REDIRECT_PENDING_TTL_MS;
  } catch {
    return false;
  }
}

export function extractFirebaseErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  const code = (error as { readonly code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}
