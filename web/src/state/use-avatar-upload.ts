import {
  AVATAR_ALLOWED_CONTENT_TYPES,
  MAX_AVATAR_UPLOAD_BYTES,
  type I18nMessageKey,
  type UserProfile,
} from '@ssanta/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveAuthErrorMessageKey } from './auth-error-keys';

export type AvatarBusyAction = 'upload' | 'remove' | null;

export interface AvatarUploadState {
  readonly busyAction: AvatarBusyAction;
  readonly errorKey: I18nMessageKey | null;
  readonly successKey: I18nMessageKey | null;
  readonly uploadFile: (file: File) => Promise<boolean>;
  readonly removeAvatar: () => Promise<boolean>;
  readonly clearFeedback: () => void;
}

const ALLOWED_CONTENT_TYPE_SET: ReadonlySet<string> = new Set(AVATAR_ALLOWED_CONTENT_TYPES);

export function validateAvatarFile(file: File | Blob): I18nMessageKey | null {
  const mediaType = file.type.trim().toLowerCase();
  if (!ALLOWED_CONTENT_TYPE_SET.has(mediaType)) {
    return 'errors.avatarUnsupportedType';
  }
  if (file.size <= 0) {
    return 'errors.avatarInvalidImage';
  }
  if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
    return 'errors.avatarTooLarge';
  }
  return null;
}

export function useAvatarUpload(
  uid: string,
  onUpload: (file: File) => Promise<UserProfile>,
  onRemove: () => Promise<UserProfile>,
): AvatarUploadState {
  const [busyAction, setBusyAction] = useState<AvatarBusyAction>(null);
  const [errorKey, setErrorKey] = useState<I18nMessageKey | null>(null);
  const [successKey, setSuccessKey] = useState<I18nMessageKey | null>(null);
  const inFlightRef = useRef(false);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);
  const prevUidRef = useRef(uid);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevUidRef.current === uid) return;
    prevUidRef.current = uid;
    requestIdRef.current += 1;
    inFlightRef.current = false;
    setBusyAction(null);
    setErrorKey(null);
    setSuccessKey(null);
  }, [uid]);

  const runMutation = useCallback(
    async (
      action: Exclude<AvatarBusyAction, null>,
      execute: () => Promise<UserProfile>,
      successNoticeKey: I18nMessageKey,
    ): Promise<boolean> => {
      if (inFlightRef.current) return false;
      inFlightRef.current = true;
      const requestId = (requestIdRef.current += 1);
      setBusyAction(action);
      setErrorKey(null);
      setSuccessKey(null);
      try {
        await execute();
        if (!mountedRef.current || requestIdRef.current !== requestId) return false;
        setSuccessKey(successNoticeKey);
        return true;
      } catch (error: unknown) {
        if (mountedRef.current && requestIdRef.current === requestId) {
          setErrorKey(resolveAuthErrorMessageKey(error, 'common.unexpectedError'));
        }
        return false;
      } finally {
        if (mountedRef.current && requestIdRef.current === requestId) {
          inFlightRef.current = false;
          setBusyAction(null);
        }
      }
    },
    [],
  );

  const uploadFile = useCallback(
    async (file: File): Promise<boolean> => {
      if (inFlightRef.current) return false;
      const validationError = validateAvatarFile(file);
      if (validationError !== null) {
        setErrorKey(validationError);
        setSuccessKey(null);
        return false;
      }
      return runMutation('upload', () => onUpload(file), 'profile.avatarUploadedNotice');
    },
    [onUpload, runMutation],
  );

  const removeAvatar = useCallback(
    () => runMutation('remove', () => onRemove(), 'profile.avatarRemovedNotice'),
    [onRemove, runMutation],
  );

  const clearFeedback = useCallback(() => {
    setErrorKey(null);
    setSuccessKey(null);
  }, []);

  return { busyAction, errorKey, successKey, uploadFile, removeAvatar, clearFeedback };
}
