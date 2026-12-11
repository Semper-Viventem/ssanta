import * as S from '@ssanta/shared';

const [INVITE_PREFIX, REL_PREFIX, SPLIT_QH] = ['/invite/', 'invite/', /[?#]/] as const;
const HTTP_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:']);

export type ParsedJoinInput =
  | { readonly kind: 'link-token'; readonly token: string }
  | { readonly kind: 'code'; readonly canonicalCode: string; readonly formattedCode: string }
  | { readonly kind: 'invalid' };

function extractInvitePathname(s: string): string | null {
  if (s.startsWith('//')) return null;
  if (s.startsWith(INVITE_PREFIX)) return s.split(SPLIT_QH, 1)[0] ?? null;
  if (s.startsWith(REL_PREFIX)) return `/${s.split(SPLIT_QH, 1)[0] ?? ''}`;
  try {
    const url = new URL(s);
    return HTTP_PROTOCOLS.has(url.protocol) ? url.pathname : null;
  } catch {
    return null;
  }
}

export function extractInviteTokenFromInput(raw: string): string | null {
  const s = raw.trim();
  if (!s || S.ASCII_CONTROL_CHAR_PATTERN.test(s)) return null;
  const path = extractInvitePathname(s);
  if (!path?.startsWith(INVITE_PREFIX)) return null;
  const rest = path.slice(INVITE_PREFIX.length);
  const seg = rest.endsWith('/') ? rest.slice(0, -1) : rest;
  if (!seg || seg.includes('/')) return null;
  try {
    const dec = decodeURIComponent(seg);
    if (dec === '.' || dec === '..' || dec.includes('/') || dec.includes('\\')) return null;
    const ok = S.InviteTokenParamsSchema.safeParse({ token: dec });
    return ok.success ? ok.data.token : null;
  } catch {
    return null;
  }
}

export function parseJoinInput(raw: string): ParsedJoinInput {
  const token = extractInviteTokenFromInput(raw);
  if (token !== null) return { kind: 'link-token', token };
  const canonicalCode = S.normalizeInviteCode(raw);
  return canonicalCode !== null
    ? { kind: 'code', canonicalCode, formattedCode: S.formatInviteCode(canonicalCode) }
    : { kind: 'invalid' };
}
