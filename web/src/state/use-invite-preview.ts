import type { I18nMessageKey, InvitePreview } from '@ssanta/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GroupsApiClient } from '../adapters/groups-client';
import { ApiClientError } from '../adapters/http-client';
import { resolveAuthErrorMessageKey } from './auth-error-keys';

const [HTTP_NOT_FOUND, HTTP_RATE_LIMITED] = [404, 429] as const;

export type InvitePreviewStatus =
  'idle' | 'loading' | 'ready' | 'not-found' | 'rate-limited' | 'error';
export interface UseInvitePreviewOptions {
  readonly token: string;
  readonly isVerified: boolean;
  readonly groupsApiClient: GroupsApiClient;
  readonly onAlreadyMember?: (groupId: string) => void;
  readonly onJoined?: (groupId: string) => void;
}
interface PreviewSnapshot {
  readonly status: InvitePreviewStatus;
  readonly preview: InvitePreview | null;
  readonly errorKey: I18nMessageKey | null;
  readonly retryAfterSeconds: number | null;
}
interface JoinState {
  readonly isJoining: boolean;
  readonly joinErrorKey: I18nMessageKey | null;
  readonly joinRetryAfterSeconds: number | null;
}
export interface InvitePreviewState extends PreviewSnapshot, JoinState {
  readonly joinGroup: () => Promise<void>;
  readonly reload: () => void;
}
const IDLE_JOIN: JoinState = { isJoining: false, joinErrorKey: null, joinRetryAfterSeconds: null };

const makeSnapshot = (
  status: InvitePreviewStatus,
  preview: InvitePreview | null = null,
  errorKey: I18nMessageKey | null = null,
  retryAfterSeconds: number | null = null,
): PreviewSnapshot => ({ status, preview, errorKey, retryAfterSeconds });

const IDLE_SNAPSHOT = makeSnapshot('idle');

export function extractRetryAfterSeconds(error: ApiClientError): number | null {
  if (typeof error.retryAfterSeconds === 'number' && error.retryAfterSeconds > 0) {
    return error.retryAfterSeconds;
  }
  const val = error.details?.retryAfterSeconds;
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? Math.ceil(val) : null;
}

export const isRateLimitedError = (error: unknown): error is ApiClientError =>
  error instanceof ApiClientError &&
  (error.statusCode === HTTP_RATE_LIMITED || error.code === 'RATE_LIMITED');

function classifyPreviewFailure(error: unknown): PreviewSnapshot {
  if (error instanceof ApiClientError) {
    if (error.statusCode === HTTP_NOT_FOUND || error.code === 'NOT_FOUND') {
      return makeSnapshot('not-found', null, 'invites.invalidOrRevoked');
    }
    if (isRateLimitedError(error)) {
      return makeSnapshot('rate-limited', null, error.messageKey, extractRetryAfterSeconds(error));
    }
  }
  return makeSnapshot('error', null, resolveAuthErrorMessageKey(error, 'common.unexpectedError'));
}

export function useInvitePreview(options: UseInvitePreviewOptions): InvitePreviewState {
  const { isVerified, groupsApiClient } = options;
  const normalizedToken = options.token.trim();
  const [snap, setSnap] = useState<PreviewSnapshot>(IDLE_SNAPSHOT);
  const [joinState, setJoinState] = useState<JoinState>(IDLE_JOIN);
  const refs = useRef({
    mounted: true,
    joining: false,
    reqId: 0,
    activeToken: normalizedToken,
    ctrl: null as AbortController | null,
    onAlreadyMember: options.onAlreadyMember,
    onJoined: options.onJoined,
  });
  refs.current.onAlreadyMember = options.onAlreadyMember;
  refs.current.onJoined = options.onJoined;
  if (refs.current.activeToken !== normalizedToken) {
    refs.current.activeToken = normalizedToken;
    refs.current.joining = false;
  }

  const reload = useCallback((): void => {
    refs.current.ctrl?.abort();
    const id = ++refs.current.reqId;
    refs.current.joining = false;
    setJoinState(IDLE_JOIN);
    if (!isVerified) return setSnap(IDLE_SNAPSHOT);
    if (!normalizedToken)
      return setSnap(makeSnapshot('not-found', null, 'invites.invalidOrRevoked'));
    const ctrl = (refs.current.ctrl = new AbortController());
    const isLive = (): boolean => refs.current.reqId === id && !ctrl.signal.aborted;
    setSnap(makeSnapshot('loading'));
    void groupsApiClient
      .getInvitePreview(normalizedToken, ctrl.signal)
      .then((preview) => {
        if (!isLive()) return;
        setSnap(makeSnapshot('ready', preview));
        if (preview.alreadyMember) refs.current.onAlreadyMember?.(preview.groupId);
      })
      .catch((err: unknown) => isLive() && setSnap(classifyPreviewFailure(err)));
  }, [groupsApiClient, isVerified, normalizedToken]);

  useEffect(() => {
    refs.current.mounted = true;
    reload();
    return () => (
      (refs.current.mounted = false),
      (refs.current.reqId += 1),
      refs.current.ctrl?.abort()
    );
  }, [reload]);

  const joinGroup = useCallback(async (): Promise<void> => {
    if (!isVerified || !normalizedToken || refs.current.joining) return;
    const [joinReqId, joinToken] = [refs.current.reqId, normalizedToken];
    const isCurrent = (): boolean =>
      refs.current.mounted &&
      refs.current.reqId === joinReqId &&
      refs.current.activeToken === joinToken;
    refs.current.joining = true;
    setJoinState({ ...IDLE_JOIN, isJoining: true });
    try {
      const result = await groupsApiClient.joinGroupByInvite(joinToken);
      if (isCurrent()) refs.current.onJoined?.(result.groupId);
    } catch (error: unknown) {
      if (isCurrent()) {
        setJoinState({
          isJoining: false,
          joinErrorKey: resolveAuthErrorMessageKey(error, 'common.unexpectedError'),
          joinRetryAfterSeconds: isRateLimitedError(error) ? extractRetryAfterSeconds(error) : null,
        });
      }
      return;
    } finally {
      if (isCurrent()) refs.current.joining = false;
    }
    if (isCurrent()) setJoinState((prev) => ({ ...prev, isJoining: false }));
  }, [groupsApiClient, isVerified, normalizedToken]);

  return { ...snap, ...joinState, joinGroup, reload };
}
