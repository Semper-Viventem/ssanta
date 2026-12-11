import type { I18nMessageKey, InvitePreview } from '@ssanta/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GroupsApiClient } from '../adapters/groups-client';
import { ApiClientError } from '../adapters/http-client';
import { resolveAuthErrorMessageKey } from './auth-error-keys';
import { parseJoinInput } from './invite-input-parser';
import { extractRetryAfterSeconds, isRateLimitedError } from './use-invite-preview';

const [HTTP_BAD_REQUEST, HTTP_NOT_FOUND] = [400, 404] as const;
type Phase = 'idle' | 'loading' | 'preview' | 'not-found' | 'rate-limited' | 'error';
export type JoinByCodePhase = Phase;
export interface JoinByCodeJoinState {
  readonly status: 'idle' | 'joining' | 'error';
  readonly errorKey: I18nMessageKey | null;
  readonly retryAfterSeconds: number | null;
}
export interface UseJoinByCodeOptions {
  readonly groupsApiClient: GroupsApiClient;
  readonly onLinkToken?: (token: string) => void;
  readonly onAlreadyMember?: (groupId: string) => void;
  readonly onJoined?: (groupId: string) => void;
}
export type JoinByCodeState = ReturnType<typeof useJoinByCode>;
const IDLE_JOIN: JoinByCodeJoinState = { status: 'idle', errorKey: null, retryAfterSeconds: null };
const IDLE = {
  phase: 'idle' as Phase,
  preview: null as InvitePreview | null,
  submittedCode: null as string | null,
  errorKey: null as I18nMessageKey | null,
  retryAfterSeconds: null as number | null,
  inputErrorKey: null as I18nMessageKey | null,
};
const mk = (p: Partial<typeof IDLE>): typeof IDLE => ({ ...IDLE, ...p });

function classifyFailure(e: unknown): typeof IDLE {
  if (isRateLimitedError(e)) {
    const retryAfterSeconds = extractRetryAfterSeconds(e);
    return mk({ phase: 'rate-limited', errorKey: e.messageKey, retryAfterSeconds });
  }
  if (e instanceof ApiClientError) {
    if (e.statusCode === HTTP_NOT_FOUND || e.code === 'NOT_FOUND') {
      return mk({ phase: 'not-found', errorKey: 'invites.invalidOrRevokedCode' });
    }
    if (e.statusCode === HTTP_BAD_REQUEST) return mk({ inputErrorKey: 'errors.invalidInviteCode' });
  }
  return mk({ phase: 'error', errorKey: resolveAuthErrorMessageKey(e, 'common.unexpectedError') });
}

const makeRefState = (cb: UseJoinByCodeOptions) => ({
  mounted: true,
  loading: false,
  joining: false,
  reqId: 0,
  input: '',
  code: null as string | null,
  ctrl: null as AbortController | null,
  cb,
});

export function useJoinByCode(options: UseJoinByCodeOptions) {
  const { groupsApiClient: api } = options;
  const [input, setInputRaw] = useState('');
  const [lookup, setLookup] = useState(IDLE);
  const [joinState, setJoinState] = useState<JoinByCodeJoinState>(IDLE_JOIN);
  const r = useRef(makeRefState(options));
  r.current.cb = options;
  useEffect(() => {
    r.current.mounted = true;
    return () => (
      (r.current.mounted = false),
      (r.current.loading = false),
      (r.current.reqId += 1),
      r.current.ctrl?.abort()
    );
  }, []);
  const clear = () => (
    r.current.ctrl?.abort(),
    (r.current.loading = false),
    (r.current.joining = false),
    (r.current.code = null),
    setJoinState(IDLE_JOIN),
    ++r.current.reqId
  );
  const setInput = useCallback((v: string) => {
    r.current.input = v;
    setInputRaw(v);
    setLookup((p) => (p.phase === 'preview' || p.phase === 'loading' ? p : IDLE));
  }, []);
  const submitCode = useCallback(() => {
    if (r.current.loading) return;
    const [id, parsed] = [clear(), parseJoinInput(r.current.input)];
    if (parsed.kind === 'link-token')
      return (setLookup(IDLE), r.current.cb.onLinkToken?.(parsed.token));
    if (parsed.kind === 'invalid')
      return setLookup(mk({ inputErrorKey: 'errors.invalidInviteCode' }));
    const ctrl = (r.current.ctrl = new AbortController());
    const live = () => r.current.mounted && r.current.reqId === id && !ctrl.signal.aborted;
    r.current.loading = true;
    setLookup(mk({ phase: 'loading' }));
    void api
      .previewInviteByCode(parsed.formattedCode, ctrl.signal)
      .then((pv) => {
        if (!live()) return;
        r.current.code = parsed.formattedCode;
        setLookup(mk({ phase: 'preview', preview: pv, submittedCode: parsed.formattedCode }));
        if (pv.alreadyMember) r.current.cb.onAlreadyMember?.(pv.groupId);
      })
      .catch((err: unknown) => live() && setLookup(classifyFailure(err)))
      .finally(() => {
        if (r.current.reqId === id) r.current.loading = false;
      });
  }, [api]);
  const joinGroup = useCallback(async () => {
    const [code, reqId] = [r.current.code, r.current.reqId];
    if (!code || r.current.joining) return;
    const cur = () => r.current.mounted && r.current.reqId === reqId && r.current.code === code;
    r.current.joining = true;
    setJoinState({ status: 'joining', errorKey: null, retryAfterSeconds: null });
    try {
      const res = await api.joinGroupByCode(code);
      if (cur()) {
        setJoinState(IDLE_JOIN);
        r.current.cb.onJoined?.(res.groupId);
      }
    } catch (e: unknown) {
      if (cur()) {
        const retryAfterSeconds = isRateLimitedError(e) ? extractRetryAfterSeconds(e) : null;
        const errorKey = resolveAuthErrorMessageKey(e, 'common.unexpectedError');
        setJoinState({ status: 'error', errorKey, retryAfterSeconds });
      }
    } finally {
      if (cur()) r.current.joining = false;
    }
  }, [api]);
  const resetToForm = useCallback(
    () => (
      clear(),
      (r.current.loading = false),
      (r.current.input = ''),
      setInputRaw(''),
      setLookup(IDLE)
    ),
    [],
  );
  return { input, ...lookup, joinState, setInput, submitCode, joinGroup, resetToForm };
}
