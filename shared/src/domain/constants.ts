export const MIN_PARTICIPANTS_FOR_DRAW = 3;
export const MAX_GROUP_MEMBERS = 100;
export const MAX_EXCLUSIONS_PER_GROUP = 250;
export const MAX_WISHLIST_ITEMS = 50;
export const MAX_WISHLIST_ITEM_NOTES_LENGTH = 1000;
export const MAX_QA_MESSAGE_LENGTH = 2000;
export const DEFAULT_QA_PAGE_SIZE = 50;
export const MAX_QA_PAGE_SIZE = 100;
export const INVITE_TOKEN_BYTES = 32;
export const MAX_INVITE_EMAILS_PER_GROUP = 100;
export const MAX_INVITE_EMAILS_PER_REQUEST = 20;
export const WISHLIST_DIGEST_DEBOUNCE_MINUTES = 15;
export const MAX_BUDGET_AMOUNT = 1_000_000_000;

export const MAX_DISPLAY_NAME_LENGTH = 80;
export const MAX_AVATAR_URL_LENGTH = 2048;
export const FIRESTORE_BATCH_LIMIT = 500;

export const API_VERSION_PREFIX = '/api/v1';
export const HEALTH_ENDPOINT_PATH = '/api/v1/health';
export const ME_ENDPOINT_PATH = '/api/v1/me';
export const BACKEND_SERVICE_NAME = 'ssanta-backend';

export const FIRESTORE_COLLECTIONS = {
  users: 'users',
  groups: 'groups',
  inviteTokens: 'inviteTokens',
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
