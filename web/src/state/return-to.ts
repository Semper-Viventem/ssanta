const DEFAULT_PATH = '/';
const AUTH_PATH = '/auth';
const VERIFY_EMAIL_PATH = '/verify-email';
const INTERNAL_ORIGIN = 'https://ssanta.local';
const ASCII_CONTROL_MAX = 0x1f;
const ASCII_DEL = 0x7f;

const hasControlChar = (value: string): boolean =>
  Array.from(value).some((ch) => {
    const code = ch.charCodeAt(0);
    return code <= ASCII_CONTROL_MAX || code === ASCII_DEL;
  });
const isAuthLoop = (p: string): boolean => {
  const normalized = p.toLowerCase();
  return (
    normalized === AUTH_PATH ||
    normalized.startsWith(`${AUTH_PATH}/`) ||
    normalized === VERIFY_EMAIL_PATH ||
    normalized.startsWith(`${VERIFY_EMAIL_PATH}/`)
  );
};

export function sanitizeReturnToPath(candidate: string | null | undefined): string {
  const invalidPrefix = !candidate || !candidate.startsWith('/') || candidate.startsWith('//');
  if (invalidPrefix || candidate.includes('\\') || hasControlChar(candidate)) return DEFAULT_PATH;
  try {
    const parsed = new URL(candidate, INTERNAL_ORIGIN);
    const safePath =
      parsed.pathname.startsWith('/') &&
      !parsed.pathname.startsWith('//') &&
      !isAuthLoop(parsed.pathname);
    return parsed.origin === INTERNAL_ORIGIN && safePath
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : DEFAULT_PATH;
  } catch {
    return DEFAULT_PATH;
  }
}

export function buildAuthRedirectUrl(pathname: string, search = '', target = AUTH_PATH): string {
  const safe = sanitizeReturnToPath(`${pathname}${search}`);
  return safe === DEFAULT_PATH ? target : `${target}?returnTo=${encodeURIComponent(safe)}`;
}
