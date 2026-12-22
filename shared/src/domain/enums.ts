import { z } from 'zod';

export const GROUP_STATUSES = ['OPEN', 'DRAWN', 'REDRAW_REQUIRED', 'ARCHIVED'] as const;
export type GroupStatus = (typeof GROUP_STATUSES)[number];
export const GroupStatusSchema = z.enum(GROUP_STATUSES);

export const PRE_ARCHIVE_GROUP_STATUSES = ['OPEN', 'DRAWN', 'REDRAW_REQUIRED'] as const;
export type PreArchiveGroupStatus = (typeof PRE_ARCHIVE_GROUP_STATUSES)[number];
export const PreArchiveGroupStatusSchema = z.enum(PRE_ARCHIVE_GROUP_STATUSES);

export const AUDIT_EVENT_TYPES = [
  'GROUP_CREATED',
  'INVITE_LINK_ROTATED',
  'INVITE_LINK_REVOKED',
  'INVITE_EMAILS_SENT',
  'MEMBER_JOINED',
  'MEMBER_LEFT',
  'MEMBER_REMOVED',
  'ADMIN_PARTICIPATION_TOGGLED',
  'DRAW_EXECUTED',
  'DRAW_INVALIDATED',
  'REDRAW_EXECUTED',
  'MATCH_GRAPH_DISCLOSED',
  'GROUP_ARCHIVED',
  'GROUP_UNARCHIVED',
  'MEMBER_LABEL_UPDATED',
  'WISHLIST_REMINDER_SENT',
] as const;
export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number];
export const AuditEventTypeSchema = z.enum(AUDIT_EVENT_TYPES);

export const WISHLIST_VISIBILITIES = ['SANTA_ONLY', 'EVERYONE'] as const;
export type WishlistVisibility = (typeof WISHLIST_VISIBILITIES)[number];
export const WishlistVisibilitySchema = z.enum(WISHLIST_VISIBILITIES);

export const WISHLIST_DIGEST_STATUSES = ['PENDING', 'SENT', 'CANCELLED'] as const;
export type WishlistDigestStatus = (typeof WISHLIST_DIGEST_STATUSES)[number];
export const WishlistDigestStatusSchema = z.enum(WISHLIST_DIGEST_STATUSES);

export const QA_PARTICIPANT_ROLES = ['SANTA', 'GIFTEE'] as const;
export type QaParticipantRole = (typeof QA_PARTICIPANT_ROLES)[number];
export const QaParticipantRoleSchema = z.enum(QA_PARTICIPANT_ROLES);

export const QA_THREAD_DOCUMENT_STATUSES = ['ACTIVE', 'ARCHIVED'] as const;
export type QaThreadDocumentStatus = (typeof QA_THREAD_DOCUMENT_STATUSES)[number];
export const QaThreadDocumentStatusSchema = z.enum(QA_THREAD_DOCUMENT_STATUSES);

export const QA_THREAD_STATUSES = ['ACTIVE', 'PAUSED', 'ARCHIVED'] as const;
export type QaThreadStatus = (typeof QA_THREAD_STATUSES)[number];
export const QaThreadStatusSchema = z.enum(QA_THREAD_STATUSES);

export const EXCLUSION_DIRECTIONS = ['BIDIRECTIONAL', 'ONE_WAY'] as const;
export type ExclusionDirection = (typeof EXCLUSION_DIRECTIONS)[number];
export const ExclusionDirectionSchema = z.enum(EXCLUSION_DIRECTIONS);

export const DRAW_STATUSES = ['ACTIVE', 'SUPERSEDED', 'INVALIDATED'] as const;
export type DrawStatus = (typeof DRAW_STATUSES)[number];
export const DrawStatusSchema = z.enum(DRAW_STATUSES);

export const FEASIBILITY_REASON_CODES = ['MIN_PARTICIPANTS_NOT_MET', 'DRAW_INFEASIBLE'] as const;
export type FeasibilityReasonCode = (typeof FEASIBILITY_REASON_CODES)[number];
export const FeasibilityReasonCodeSchema = z.enum(FEASIBILITY_REASON_CODES);

export const FEASIBILITY_DIAGNOSTIC_KINDS = [
  'MIN_PARTICIPANTS_NOT_MET',
  'NO_VALID_RECIPIENT',
  'NO_VALID_GIVER',
  'EXCLUSION_CONFLICT',
] as const;
export type FeasibilityDiagnosticKind = (typeof FEASIBILITY_DIAGNOSTIC_KINDS)[number];
export const FeasibilityDiagnosticKindSchema = z.enum(FEASIBILITY_DIAGNOSTIC_KINDS);

export const MEMBER_ROLES = ['ADMIN', 'MEMBER'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];
export const MemberRoleSchema = z.enum(MEMBER_ROLES);

export const SUPPORTED_LOCALES = ['en', 'ru'] as const;
export const DEFAULT_LOCALE = 'en' as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const LocaleSchema = z.enum(SUPPORTED_LOCALES);
