import { z } from 'zod';

export const GROUP_STATUSES = ['OPEN', 'DRAWN', 'REDRAW_REQUIRED', 'ARCHIVED'] as const;
export type GroupStatus = (typeof GROUP_STATUSES)[number];
export const GroupStatusSchema = z.enum(GROUP_STATUSES);

export const WISHLIST_VISIBILITIES = ['SANTA_ONLY', 'EVERYONE'] as const;
export type WishlistVisibility = (typeof WISHLIST_VISIBILITIES)[number];
export const WishlistVisibilitySchema = z.enum(WISHLIST_VISIBILITIES);

export const EXCLUSION_DIRECTIONS = ['BIDIRECTIONAL', 'ONE_WAY'] as const;
export type ExclusionDirection = (typeof EXCLUSION_DIRECTIONS)[number];
export const ExclusionDirectionSchema = z.enum(EXCLUSION_DIRECTIONS);

export const MEMBER_ROLES = ['ADMIN', 'MEMBER'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];
export const MemberRoleSchema = z.enum(MEMBER_ROLES);

export const SUPPORTED_LOCALES = ['en', 'ru'] as const;
export const DEFAULT_LOCALE = 'en' as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const LocaleSchema = z.enum(SUPPORTED_LOCALES);
