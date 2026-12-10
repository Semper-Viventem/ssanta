import {
  HttpsUrlSchema,
  MAX_DISPLAY_NAME_LENGTH,
  type I18nMessageKey,
  type Locale,
  type UpdateProfileRequest,
  type UserProfile,
} from '@ssanta/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolveAuthErrorMessageKey } from './auth-error-keys';

export interface ProfileDraft {
  readonly displayName: string;
  readonly avatarUrl: string;
  readonly locale: Locale;
  readonly wishlistUpdates: boolean;
  readonly anonymousQa: boolean;
}
export interface ProfileFieldErrors {
  readonly displayName: I18nMessageKey | null;
  readonly avatarUrl: I18nMessageKey | null;
}
export interface ProfileEditorState {
  readonly draft: ProfileDraft;
  readonly fieldErrors: ProfileFieldErrors;
  readonly isDirty: boolean;
  readonly saving: boolean;
  readonly savedNotice: boolean;
  readonly errorMessageKey: I18nMessageKey | null;
  readonly setField: <K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) => void;
  readonly submit: () => Promise<boolean>;
}

const NO_ERRORS: ProfileFieldErrors = { displayName: null, avatarUrl: null };
const toDraft = (p: UserProfile): ProfileDraft => ({
  displayName: p.displayName,
  avatarUrl: p.avatarUrl ?? '',
  locale: p.locale,
  wishlistUpdates: p.notificationPrefs.wishlistUpdates,
  anonymousQa: p.notificationPrefs.anonymousQa,
});

function validateDraft(draft: ProfileDraft): ProfileFieldErrors {
  const name = draft.displayName.trim();
  const url = draft.avatarUrl.trim();
  return {
    displayName:
      name.length === 0
        ? 'profile.validation.displayNameRequired'
        : name.length > MAX_DISPLAY_NAME_LENGTH
          ? 'profile.validation.displayNameTooLong'
          : null,
    avatarUrl:
      url.length > 0 && !HttpsUrlSchema.safeParse(url).success
        ? 'profile.validation.avatarUrlInvalid'
        : null,
  };
}

function buildPatch(draft: ProfileDraft, profile: UserProfile): UpdateProfileRequest | null {
  const name = draft.displayName.trim();
  const avatar = draft.avatarUrl.trim() || null;
  const patch: UpdateProfileRequest = {};
  if (name !== profile.displayName) patch.displayName = name;
  if (avatar !== profile.avatarUrl) patch.avatarUrl = avatar;
  if (draft.locale !== profile.locale) patch.locale = draft.locale;
  const wDiff = draft.wishlistUpdates !== profile.notificationPrefs.wishlistUpdates;
  const qDiff = draft.anonymousQa !== profile.notificationPrefs.anonymousQa;
  if (wDiff || qDiff) {
    patch.notificationPrefs = {
      ...(wDiff ? { wishlistUpdates: draft.wishlistUpdates } : {}),
      ...(qDiff ? { anonymousQa: draft.anonymousQa } : {}),
    };
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

function syncExternal(cur: ProfileDraft, prev: UserProfile, next: UserProfile): ProfileDraft {
  const np = prev.notificationPrefs;
  const nn = next.notificationPrefs;
  return {
    displayName: prev.displayName !== next.displayName ? next.displayName : cur.displayName,
    avatarUrl: prev.avatarUrl !== next.avatarUrl ? (next.avatarUrl ?? '') : cur.avatarUrl,
    locale: prev.locale !== next.locale ? next.locale : cur.locale,
    wishlistUpdates:
      np.wishlistUpdates !== nn.wishlistUpdates ? nn.wishlistUpdates : cur.wishlistUpdates,
    anonymousQa: np.anonymousQa !== nn.anonymousQa ? nn.anonymousQa : cur.anonymousQa,
  };
}

export function useProfileEditor(
  profile: UserProfile,
  onSave: (patch: UpdateProfileRequest) => Promise<UserProfile>,
): ProfileEditorState {
  const [draft, setDraft] = useState<ProfileDraft>(() => toDraft(profile));
  const [fieldErrors, setFieldErrors] = useState<ProfileFieldErrors>(NO_ERRORS);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorMessageKey, setErrorMessageKey] = useState<I18nMessageKey | null>(null);
  const prevRef = useRef<UserProfile>(profile);
  const savingRef = useRef(false);

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = profile;
    if (prev.uid !== profile.uid) {
      setDraft(toDraft(profile));
      setFieldErrors(NO_ERRORS);
      setSavedNotice(false);
      setErrorMessageKey(null);
      return;
    }
    setDraft((cur) => syncExternal(cur, prev, profile));
  }, [profile]);

  const setField = useCallback(<K extends keyof ProfileDraft>(k: K, v: ProfileDraft[K]) => {
    setDraft((cur) => ({ ...cur, [k]: v }));
    setSavedNotice(false);
    setErrorMessageKey(null);
    if (k === 'displayName')
      setFieldErrors((c) => (c.displayName ? { ...c, displayName: null } : c));
    if (k === 'avatarUrl') setFieldErrors((c) => (c.avatarUrl ? { ...c, avatarUrl: null } : c));
  }, []);

  const isDirty = useMemo(() => buildPatch(draft, profile) !== null, [draft, profile]);
  const submit = useCallback(async (): Promise<boolean> => {
    if (savingRef.current) return false;
    const errors = validateDraft(draft);
    setFieldErrors(errors);
    if (errors.displayName || errors.avatarUrl) return (setSavedNotice(false), false);
    const patch = buildPatch(draft, profile);
    if (!patch) return false;
    savingRef.current = true;
    setSaving(true);
    setSavedNotice(false);
    setErrorMessageKey(null);
    try {
      setDraft(toDraft(await onSave(patch)));
      setSavedNotice(true);
      return true;
    } catch (error: unknown) {
      setErrorMessageKey(resolveAuthErrorMessageKey(error));
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [draft, onSave, profile]);

  return { draft, fieldErrors, isDirty, saving, savedNotice, errorMessageKey, setField, submit };
}
