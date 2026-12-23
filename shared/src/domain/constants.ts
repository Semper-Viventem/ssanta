export const MIN_PARTICIPANTS_FOR_DRAW = 3;
export const MAX_REJECTION_SAMPLING_ATTEMPTS = 256;
export const MAX_GROUP_MEMBERS = 100;
export const MAX_EXCLUSIONS_PER_GROUP = 250;
export const MAX_WISHLIST_ITEMS = 50;
export const MAX_WISHLIST_ITEM_PHOTOS = 10;
export const WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export type WishlistPhotoAllowedContentType = (typeof WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES)[number];
export const MAX_WISHLIST_PHOTO_UPLOAD_BYTES = 10 * 1024 * 1024;
export const WISHLIST_PHOTO_MAX_INPUT_PIXELS = 25_000_000;
export const WISHLIST_PHOTO_MAX_DIMENSION_PX = 1600;
export const WISHLIST_PHOTO_OUTPUT_WEBP_QUALITY = 80;
export const MAX_WISHLIST_ITEM_TITLE_LENGTH = 160;
export const MAX_WISHLIST_ITEM_URL_LENGTH = 2048;
export const MAX_WISHLIST_ITEM_NOTES_LENGTH = 1000;
export const MAX_QA_MESSAGE_LENGTH = 2000;
export const MAX_QA_CURSOR_LENGTH = 256;
export const DEFAULT_QA_PAGE_SIZE = 50;
export const MAX_QA_PAGE_SIZE = 100;
export const INVITE_TOKEN_BYTES = 32;
export const INVITE_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
export const INVITE_CODE_LENGTH = 8;
export const INVITE_CODE_SEGMENT_LENGTH = 4;
export const INVITE_CODE_SEPARATOR = '-';
export const MAX_INVITE_CODE_INPUT_LENGTH = 32;
export const MAX_INVITE_CODE_GENERATION_ATTEMPTS = 5;
export const MAX_INVITE_EMAILS_PER_GROUP = 100;
export const MAX_INVITE_EMAILS_PER_REQUEST = 20;
export const MAX_EMAIL_LENGTH = 254;
export const WISHLIST_DIGEST_DEBOUNCE_MINUTES = 15;
export const MAX_WISHLIST_DIGEST_SWEEP_BATCH = 50;
export const WISHLIST_REMINDER_COOLDOWN_HOURS = 24;
export const WISHLIST_REMINDER_COOLDOWN_MS = WISHLIST_REMINDER_COOLDOWN_HOURS * 60 * 60 * 1000;
export const EMAIL_DISPATCH_CONCURRENCY = 5;
export const MAX_BUDGET_AMOUNT = 1_000_000_000;
export const BUDGET_DECIMAL_FACTOR = 100;
export const ISO_CURRENCY_CODE_LENGTH = 3;
export const DEFAULT_BUDGET_CURRENCY = 'USD';
export const COMMON_BUDGET_CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'RUB',
  'CAD',
  'AUD',
  'CHF',
  'JPY',
  'PLN',
  'UAH',
  'KZT',
] as const;
export const MAX_GROUP_NAME_LENGTH = 100;
export const MAX_GROUP_DESCRIPTION_LENGTH = 2000;
export const MAX_FIRESTORE_DOC_ID_LENGTH = 128;
export const MAX_INVITE_TOKEN_PARAM_LENGTH = 256;

export const MAX_DISPLAY_NAME_LENGTH = 80;
export const MAX_MEMBER_ADMIN_LABEL_LENGTH = 60;
export const MAX_AVATAR_URL_LENGTH = 2048;
export const AVATAR_ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AvatarAllowedContentType = (typeof AVATAR_ALLOWED_CONTENT_TYPES)[number];
export const MAX_AVATAR_UPLOAD_BYTES = 5 * 1024 * 1024;
export const AVATAR_OUTPUT_SIZE_PX = 256;
export const AVATAR_OUTPUT_WEBP_QUALITY = 82;
export const AVATAR_MAX_INPUT_PIXELS = 4096 * 4096;
export const AVATAR_CACHE_MAX_AGE_SECONDS = 31_536_000;
export const FIRESTORE_BATCH_LIMIT = 500;

export const INVITE_PREVIEW_RATE_LIMIT_MAX = 30;
export const INVITE_PREVIEW_RATE_LIMIT_WINDOW_MS = 60_000;
export const INVITE_JOIN_RATE_LIMIT_MAX = 20;
export const INVITE_JOIN_RATE_LIMIT_WINDOW_MS = 60_000;
export const INVITE_CODE_PREVIEW_RATE_LIMIT_MAX = 10;
export const INVITE_CODE_PREVIEW_RATE_LIMIT_WINDOW_MS = 600_000;
export const INVITE_CODE_JOIN_RATE_LIMIT_MAX = 5;
export const INVITE_CODE_JOIN_RATE_LIMIT_WINDOW_MS = 600_000;
export const QA_MESSAGE_RATE_LIMIT_MAX = 30;
export const QA_MESSAGE_RATE_LIMIT_WINDOW_MS = 600_000;
export const INVITE_EMAILS_RATE_LIMIT_MAX = 5;
export const INVITE_EMAILS_RATE_LIMIT_WINDOW_MS = 600_000;
export const AVATAR_UPLOAD_RATE_LIMIT_MAX = 10;
export const AVATAR_UPLOAD_RATE_LIMIT_WINDOW_MS = 600_000;
export const WISHLIST_REMINDER_RATE_LIMIT_MAX = 5;
export const WISHLIST_REMINDER_RATE_LIMIT_WINDOW_MS = 600_000;
export const WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_MAX = 60;
export const WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_WINDOW_MS = 600_000;

const ASCII_CONTROL_MIN_CODE = 0x00;
const ASCII_CONTROL_MAX_CODE = 0x1f;
const ASCII_DELETE_CODE = 0x7f;

export const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
export const ISO_CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;
export const FIRESTORE_RESERVED_DOC_ID_PATTERN = /^__.*__$/;
export const ASCII_CONTROL_CHAR_PATTERN = new RegExp(
  `[${String.fromCharCode(ASCII_CONTROL_MIN_CODE)}-${String.fromCharCode(ASCII_CONTROL_MAX_CODE)}${String.fromCharCode(ASCII_DELETE_CODE)}]`,
);
export const WHITESPACE_CHAR_PATTERN = /\s/;
export const QA_CURSOR_PATTERN = /^[A-Za-z0-9_-]+$/;
export const POSITIVE_BASE10_INT_PATTERN = /^[1-9]\d*$/;
export const AVATAR_ID_UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const WISHLIST_PHOTO_ID_UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const UPLOADED_AVATAR_URL_PATTERN =
  /^\/api\/v1\/avatars\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const API_VERSION_PREFIX = '/api/v1';
export const HEALTH_ENDPOINT_PATH = '/api/v1/health';
export const ME_ENDPOINT_PATH = '/api/v1/me';
export const ME_AVATAR_ENDPOINT_PATH = '/api/v1/me/avatar';
export const AVATARS_ENDPOINT_PATH = '/api/v1/avatars';
export const GROUPS_ENDPOINT_PATH = '/api/v1/groups';
export const INVITES_ENDPOINT_PATH = '/api/v1/invites';
export const INVITES_CODE_PREVIEW_ENDPOINT_PATH = '/api/v1/invites/code/preview';
export const INVITES_CODE_JOIN_ENDPOINT_PATH = '/api/v1/invites/code/join';
export const INTERNAL_FLUSH_WISHLIST_DIGESTS_PATH = '/internal/jobs/flush-wishlist-digests';
export const BACKEND_SERVICE_NAME = 'ssanta-backend';

export const FIRESTORE_COLLECTIONS = {
  users: 'users',
  groups: 'groups',
  inviteTokens: 'inviteTokens',
  inviteCodes: 'inviteCodes',
  members: 'members',
  exclusions: 'exclusions',
  wishlists: 'wishlists',
  draws: 'draws',
  assignments: 'assignments',
  qaThreads: 'qaThreads',
  messages: 'messages',
  wishlistDigests: 'wishlistDigests',
  auditEvents: 'auditEvents',
} as const;

export type FirestoreCollectionName =
  (typeof FIRESTORE_COLLECTIONS)[keyof typeof FIRESTORE_COLLECTIONS];
