import { z } from 'zod';
import { MAX_AVATAR_URL_LENGTH, MAX_DISPLAY_NAME_LENGTH } from '../domain/constants.js';
import { LocaleSchema } from '../domain/enums.js';

export function isValidHttpsUrl(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_AVATAR_URL_LENGTH) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export const HttpsUrlSchema = z
  .string()
  .trim()
  .min(1, { message: 'profile.validation.avatarUrlInvalid' })
  .max(MAX_AVATAR_URL_LENGTH, { message: 'profile.validation.avatarUrlInvalid' })
  .refine(isValidHttpsUrl, { message: 'profile.validation.avatarUrlInvalid' });

export const DEFAULT_NOTIFICATION_PREFS = {
  wishlistUpdates: true,
  anonymousQa: true,
} as const;

export const NotificationPrefsSchema = z
  .object({
    wishlistUpdates: z.boolean(),
    anonymousQa: z.boolean(),
  })
  .strict();

export type NotificationPrefs = z.infer<typeof NotificationPrefsSchema>;

export const UserProfileSchema = z
  .object({
    uid: z.string().min(1),
    email: z.string().email(),
    emailVerified: z.boolean(),
    displayName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH),
    avatarUrl: HttpsUrlSchema.nullable(),
    locale: LocaleSchema,
    notificationPrefs: NotificationPrefsSchema,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export type UserProfile = z.infer<typeof UserProfileSchema>;

const PartialNotificationPrefsSchema = z
  .object({
    wishlistUpdates: z.boolean().optional(),
    anonymousQa: z.boolean().optional(),
  })
  .strict()
  .refine((prefs) => prefs.wishlistUpdates !== undefined || prefs.anonymousQa !== undefined, {
    message: 'errors.validationFailed',
  });

export const NullablePatchAvatarUrlSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  HttpsUrlSchema.nullable(),
);

export const UpdateProfileRequestSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(1, { message: 'profile.validation.displayNameRequired' })
      .max(MAX_DISPLAY_NAME_LENGTH, { message: 'profile.validation.displayNameTooLong' })
      .optional(),
    avatarUrl: NullablePatchAvatarUrlSchema.optional(),
    locale: LocaleSchema.optional(),
    notificationPrefs: PartialNotificationPrefsSchema.optional(),
  })
  .strict()
  .refine(
    (input) =>
      input.displayName !== undefined ||
      input.avatarUrl !== undefined ||
      input.locale !== undefined ||
      input.notificationPrefs !== undefined,
    { message: 'errors.validationFailed' },
  );

export type UpdateProfileRequest = z.output<typeof UpdateProfileRequestSchema>;
