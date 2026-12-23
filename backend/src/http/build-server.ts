import { randomInt as cryptoRandomInt, randomUUID } from 'node:crypto';
import type { RandomIntFn } from '@ssanta/shared';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { AesGcmInviteTokenCipher } from '../adapters/aes-gcm-invite-token-cipher.js';
import { ConsoleNotificationSender } from '../adapters/console-notification-sender.js';
import { GoogleOidcTokenVerifier } from '../adapters/google-oidc-token-verifier.js';
import { InMemoryRateLimiter } from '../adapters/in-memory-rate-limiter.js';
import { SharpAvatarProcessor } from '../adapters/sharp-avatar-processor.js';
import { SharpWishlistPhotoProcessor } from '../adapters/sharp-wishlist-photo-processor.js';
import { AppError } from '../application/app-error.js';
import type { ServerConfig } from '../config/env.js';
import { createLoggerOptions } from '../config/logger.js';
import type { AvatarImageProcessor } from '../ports/avatar-image-processor.js';
import type { AvatarStorage } from '../ports/avatar-storage.js';
import { SystemClock, type Clock } from '../ports/clock.js';
import type { DrawRepository } from '../ports/draw-repository.js';
import type { GroupRepository } from '../ports/group-repository.js';
import type { InternalJobOidcVerifier } from '../ports/internal-job-oidc-verifier.js';
import type { InviteEmailRepository } from '../ports/invite-email-repository.js';
import type { InviteTokenCipher } from '../ports/invite-token-cipher.js';
import type { NotificationSender } from '../ports/notification-sender.js';
import type { NotificationTargetRepository } from '../ports/notification-target-repository.js';
import type { ObjectStorage } from '../ports/object-storage.js';
import type { QaRepository } from '../ports/qa-repository.js';
import type { RateLimiter } from '../ports/rate-limiter.js';
import type { TokenVerifier } from '../ports/token-verifier.js';
import type { UserProfileRepository } from '../ports/user-profile-repository.js';
import type { WishlistDigestSweeperRepository } from '../ports/wishlist-digest-sweeper-repository.js';
import type { WishlistPhotoImageProcessor } from '../ports/wishlist-photo-image-processor.js';
import type { WishlistReminderRepository } from '../ports/wishlist-reminder-repository.js';
import type { WishlistRepository } from '../ports/wishlist-repository.js';
import { registerAvatarRoutes } from './avatar-route.js';
import { registerDrawRoutes } from './draw-route.js';
import { registerErrorHandling } from './error-mapper.js';
import { registerExclusionRoutes } from './exclusions-route.js';
import { registerGroupRoutes } from './groups-route.js';
import { registerHealthRoute } from './health-route.js';
import { registerInternalJobRoutes } from './internal-jobs-route.js';
import { registerInviteRoutes } from './invites-route.js';
import { registerMeRoutes } from './me-route.js';
import { registerMemberRoutes } from './members-route.js';
import { registerQaRoutes } from './qa-route.js';
import { registerWishlistPhotoRoutes } from './wishlist-photos-route.js';
import { registerWishlistRoutes } from './wishlists-route.js';

const HTTP_STATUS_INTERNAL_SERVER_ERROR = 500;
const CONTENT_TYPE_OPTIONS_HEADER = 'X-Content-Type-Options';
const CONTENT_TYPE_OPTIONS_VALUE = 'nosniff';
const REFERRER_POLICY_HEADER = 'Referrer-Policy';
const REFERRER_POLICY_VALUE = 'no-referrer';

function createUnconfiguredDependencyError(): AppError {
  return new AppError(HTTP_STATUS_INTERNAL_SERVER_ERROR, 'INTERNAL_ERROR', 'errors.internalError');
}

const rejectUnconfigured = (): Promise<never> =>
  Promise.reject(createUnconfiguredDependencyError());

const UNCONFIGURED_TOKEN_VERIFIER: TokenVerifier = { verifyIdToken: rejectUnconfigured };

const UNCONFIGURED_USER_PROFILE_REPOSITORY: UserProfileRepository = {
  findByUid: rejectUnconfigured,
  createIfAbsent: rejectUnconfigured,
  updateWithMemberSnapshotFanout: rejectUnconfigured,
};

const UNCONFIGURED_GROUP_REPOSITORY: GroupRepository = {
  listUserGroups: rejectUnconfigured,
  findGroupDetail: rejectUnconfigured,
  createGroup: rejectUnconfigured,
  updateGroup: rejectUnconfigured,
  archiveGroup: rejectUnconfigured,
  unarchiveGroup: rejectUnconfigured,
  deleteGroup: rejectUnconfigured,
  findInvitePreviewByTokenHash: rejectUnconfigured,
  joinGroupByTokenHash: rejectUnconfigured,
  findInvitePreviewByCodeHash: rejectUnconfigured,
  joinGroupByCodeHash: rejectUnconfigured,
  getGroupInviteRecord: rejectUnconfigured,
  rotateGroupInvite: rejectUnconfigured,
  revokeGroupInvite: rejectUnconfigured,
  updateGroupInviteEnabled: rejectUnconfigured,
  leaveGroup: rejectUnconfigured,
  removeMember: rejectUnconfigured,
  updateAdminParticipation: rejectUnconfigured,
  updateMemberLabel: rejectUnconfigured,
};

const UNCONFIGURED_DRAW_REPOSITORY: DrawRepository = {
  listExclusions: rejectUnconfigured,
  createExclusion: rejectUnconfigured,
  deleteExclusion: rejectUnconfigured,
  executeDraw: rejectUnconfigured,
  executeRedraw: rejectUnconfigured,
  getMyAssignment: rejectUnconfigured,
  discloseMatchGraph: rejectUnconfigured,
};

const UNCONFIGURED_WISHLIST_REPOSITORY: WishlistRepository = {
  listWishlists: rejectUnconfigured,
  putMyWishlist: rejectUnconfigured,
  assertCanUploadWishlistItemPhoto: rejectUnconfigured,
  addWishlistItemPhoto: rejectUnconfigured,
  deleteWishlistItemPhoto: rejectUnconfigured,
  getAuthorizedWishlistPhotoStoragePath: rejectUnconfigured,
};

const UNCONFIGURED_QA_REPOSITORY: QaRepository = {
  listQaThreads: rejectUnconfigured,
  listQaMessages: rejectUnconfigured,
  sendQaMessage: rejectUnconfigured,
};

const UNCONFIGURED_INVITE_EMAIL_REPOSITORY: InviteEmailRepository = {
  reserveInviteEmailBatch: rejectUnconfigured,
  refundInviteEmailBatch: rejectUnconfigured,
};

const UNCONFIGURED_WISHLIST_DIGEST_SWEEPER_REPOSITORY: WishlistDigestSweeperRepository = {
  listDueWishlistDigests: rejectUnconfigured,
  claimDueWishlistDigest: rejectUnconfigured,
};

const UNCONFIGURED_WISHLIST_REMINDER_REPOSITORY: WishlistReminderRepository = {
  claimWishlistReminderBatch: rejectUnconfigured,
  resolveReminderRecipients: rejectUnconfigured,
  rollbackWishlistReminderClaim: rejectUnconfigured,
};

const defaultRandomInt: RandomIntFn = (maxExclusive) => cryptoRandomInt(0, maxExclusive);

declare module 'fastify' {
  interface FastifyInstance {
    notificationSender: NotificationSender;
    tokenVerifier: TokenVerifier;
    userProfileRepository: UserProfileRepository;
    groupRepository: GroupRepository;
    drawRepository: DrawRepository;
    wishlistRepository: WishlistRepository;
    qaRepository: QaRepository;
    inviteEmailRepository: InviteEmailRepository;
    wishlistDigestSweeperRepository: WishlistDigestSweeperRepository;
    wishlistReminderRepository: WishlistReminderRepository;
    inviteTokenCipher: InviteTokenCipher;
    rateLimiter: RateLimiter;
  }
}

export interface ServerDependencies {
  readonly config: ServerConfig;
  readonly clock?: Clock;
  readonly notificationSender?: NotificationSender;
  readonly tokenVerifier?: TokenVerifier;
  readonly userProfileRepository?: UserProfileRepository;
  readonly groupRepository?: GroupRepository;
  readonly drawRepository?: DrawRepository;
  readonly wishlistRepository?: WishlistRepository;
  readonly qaRepository?: QaRepository;
  readonly inviteEmailRepository?: InviteEmailRepository;
  readonly notificationTargetRepository?: NotificationTargetRepository;
  readonly wishlistDigestSweeperRepository?: WishlistDigestSweeperRepository;
  readonly wishlistReminderRepository?: WishlistReminderRepository;
  readonly internalJobOidcVerifier?: InternalJobOidcVerifier;
  readonly randomInt?: RandomIntFn;
  readonly inviteTokenCipher?: InviteTokenCipher;
  readonly rateLimiter?: RateLimiter;
  readonly objectStorage?: ObjectStorage;
  readonly avatarStorage?: AvatarStorage;
  readonly avatarImageProcessor?: AvatarImageProcessor;
  readonly wishlistPhotoProcessor?: WishlistPhotoImageProcessor;
  readonly generateAvatarId?: () => string;
  readonly generateWishlistPhotoId?: () => string;
  readonly logger?: FastifyBaseLogger;
}

interface ResolvedServerDependencies {
  readonly config: ServerConfig;
  readonly clock: Clock;
  readonly notificationSender: NotificationSender;
  readonly tokenVerifier: TokenVerifier;
  readonly userProfileRepository: UserProfileRepository;
  readonly groupRepository: GroupRepository;
  readonly drawRepository: DrawRepository;
  readonly wishlistRepository: WishlistRepository;
  readonly qaRepository: QaRepository;
  readonly inviteEmailRepository: InviteEmailRepository;
  readonly notificationTargetRepository?: NotificationTargetRepository;
  readonly wishlistDigestSweeperRepository: WishlistDigestSweeperRepository;
  readonly wishlistReminderRepository: WishlistReminderRepository;
  readonly internalJobOidcVerifier?: InternalJobOidcVerifier;
  readonly randomInt: RandomIntFn;
  readonly inviteTokenCipher: InviteTokenCipher;
  readonly rateLimiter: RateLimiter;
  readonly objectStorage?: ObjectStorage;
  readonly avatarImageProcessor: AvatarImageProcessor;
  readonly wishlistPhotoProcessor: WishlistPhotoImageProcessor;
  readonly generateAvatarId: () => string;
  readonly generateWishlistPhotoId: () => string;
}

function resolveDependencies(
  dependencies: ServerDependencies,
  server: FastifyInstance,
): ResolvedServerDependencies {
  const clock = dependencies.clock ?? new SystemClock();
  const internalJobOidcVerifier =
    dependencies.internalJobOidcVerifier ??
    (dependencies.config.internalJobOidcAudience !== undefined
      ? new GoogleOidcTokenVerifier()
      : undefined);

  return {
    config: dependencies.config,
    clock,
    notificationSender:
      dependencies.notificationSender ?? new ConsoleNotificationSender(server.log),
    tokenVerifier: dependencies.tokenVerifier ?? UNCONFIGURED_TOKEN_VERIFIER,
    userProfileRepository:
      dependencies.userProfileRepository ?? UNCONFIGURED_USER_PROFILE_REPOSITORY,
    groupRepository: dependencies.groupRepository ?? UNCONFIGURED_GROUP_REPOSITORY,
    drawRepository: dependencies.drawRepository ?? UNCONFIGURED_DRAW_REPOSITORY,
    wishlistRepository: dependencies.wishlistRepository ?? UNCONFIGURED_WISHLIST_REPOSITORY,
    qaRepository: dependencies.qaRepository ?? UNCONFIGURED_QA_REPOSITORY,
    inviteEmailRepository:
      dependencies.inviteEmailRepository ?? UNCONFIGURED_INVITE_EMAIL_REPOSITORY,
    ...(dependencies.notificationTargetRepository !== undefined
      ? { notificationTargetRepository: dependencies.notificationTargetRepository }
      : {}),
    wishlistDigestSweeperRepository:
      dependencies.wishlistDigestSweeperRepository ??
      UNCONFIGURED_WISHLIST_DIGEST_SWEEPER_REPOSITORY,
    wishlistReminderRepository:
      dependencies.wishlistReminderRepository ?? UNCONFIGURED_WISHLIST_REMINDER_REPOSITORY,
    ...(internalJobOidcVerifier !== undefined ? { internalJobOidcVerifier } : {}),
    randomInt: dependencies.randomInt ?? defaultRandomInt,
    inviteTokenCipher:
      dependencies.inviteTokenCipher ??
      new AesGcmInviteTokenCipher(dependencies.config.inviteTokenEncryptionKey),
    rateLimiter: dependencies.rateLimiter ?? new InMemoryRateLimiter(clock),
    ...(() => {
      const storage = dependencies.objectStorage ?? dependencies.avatarStorage;
      return storage !== undefined ? { objectStorage: storage } : {};
    })(),
    avatarImageProcessor: dependencies.avatarImageProcessor ?? new SharpAvatarProcessor(),
    wishlistPhotoProcessor:
      dependencies.wishlistPhotoProcessor ?? new SharpWishlistPhotoProcessor(),
    generateAvatarId: dependencies.generateAvatarId ?? (() => randomUUID()),
    generateWishlistPhotoId: dependencies.generateWishlistPhotoId ?? (() => randomUUID()),
  };
}

function registerSecurityHeaders(server: FastifyInstance): void {
  server.addHook('onSend', (_request, reply, payload, done) => {
    reply.header(CONTENT_TYPE_OPTIONS_HEADER, CONTENT_TYPE_OPTIONS_VALUE);
    reply.header(REFERRER_POLICY_HEADER, REFERRER_POLICY_VALUE);
    done(null, payload);
  });
}

function decorateServer(server: FastifyInstance, resolved: ResolvedServerDependencies): void {
  server.decorate('notificationSender', resolved.notificationSender);
  server.decorate('tokenVerifier', resolved.tokenVerifier);
  server.decorate('userProfileRepository', resolved.userProfileRepository);
  server.decorate('groupRepository', resolved.groupRepository);
  server.decorate('drawRepository', resolved.drawRepository);
  server.decorate('wishlistRepository', resolved.wishlistRepository);
  server.decorate('qaRepository', resolved.qaRepository);
  server.decorate('inviteEmailRepository', resolved.inviteEmailRepository);
  server.decorate('wishlistDigestSweeperRepository', resolved.wishlistDigestSweeperRepository);
  server.decorate('wishlistReminderRepository', resolved.wishlistReminderRepository);
  server.decorate('inviteTokenCipher', resolved.inviteTokenCipher);
  server.decorate('rateLimiter', resolved.rateLimiter);
}

function registerProfileRoutes(server: FastifyInstance, d: ResolvedServerDependencies): void {
  const storageOption = d.objectStorage !== undefined ? { avatarStorage: d.objectStorage } : {};
  registerMeRoutes(server, {
    clock: d.clock,
    tokenVerifier: d.tokenVerifier,
    userProfileRepository: d.userProfileRepository,
    ...storageOption,
  });
  registerAvatarRoutes(server, {
    clock: d.clock,
    tokenVerifier: d.tokenVerifier,
    userProfileRepository: d.userProfileRepository,
    avatarImageProcessor: d.avatarImageProcessor,
    rateLimiter: d.rateLimiter,
    generateAvatarId: d.generateAvatarId,
    ...storageOption,
  });
}

function registerWishlistSectionRoutes(
  server: FastifyInstance,
  d: ResolvedServerDependencies,
): void {
  const storageOption = d.objectStorage !== undefined ? { objectStorage: d.objectStorage } : {};
  registerWishlistRoutes(server, {
    appBaseUrl: d.config.appBaseUrl,
    clock: d.clock,
    tokenVerifier: d.tokenVerifier,
    wishlistRepository: d.wishlistRepository,
    wishlistReminderRepository: d.wishlistReminderRepository,
    notificationSender: d.notificationSender,
    rateLimiter: d.rateLimiter,
    ...storageOption,
  });
  registerWishlistPhotoRoutes(server, {
    clock: d.clock,
    tokenVerifier: d.tokenVerifier,
    wishlistRepository: d.wishlistRepository,
    wishlistPhotoProcessor: d.wishlistPhotoProcessor,
    rateLimiter: d.rateLimiter,
    generatePhotoId: d.generateWishlistPhotoId,
    ...storageOption,
  });
}

function registerApiRoutes(server: FastifyInstance, d: ResolvedServerDependencies): void {
  const { appBaseUrl } = d.config;
  const targetRepo = d.notificationTargetRepository;
  const notificationTargets =
    targetRepo !== undefined ? { notificationTargetRepository: targetRepo } : {};
  const objectStorageOption =
    d.objectStorage !== undefined ? { objectStorage: d.objectStorage } : {};

  registerHealthRoute(server, d.clock);
  registerProfileRoutes(server, d);
  registerGroupRoutes(server, {
    appBaseUrl,
    clock: d.clock,
    tokenVerifier: d.tokenVerifier,
    userProfileRepository: d.userProfileRepository,
    groupRepository: d.groupRepository,
    inviteTokenCipher: d.inviteTokenCipher,
    ...objectStorageOption,
  });
  registerInviteRoutes(server, {
    appBaseUrl,
    clock: d.clock,
    tokenVerifier: d.tokenVerifier,
    userProfileRepository: d.userProfileRepository,
    groupRepository: d.groupRepository,
    inviteEmailRepository: d.inviteEmailRepository,
    inviteTokenCipher: d.inviteTokenCipher,
    notificationSender: d.notificationSender,
    rateLimiter: d.rateLimiter,
  });
  registerMemberRoutes(server, {
    clock: d.clock,
    tokenVerifier: d.tokenVerifier,
    groupRepository: d.groupRepository,
    ...objectStorageOption,
  });
  registerExclusionRoutes(server, {
    clock: d.clock,
    tokenVerifier: d.tokenVerifier,
    drawRepository: d.drawRepository,
  });
  registerDrawRoutes(server, {
    appBaseUrl,
    clock: d.clock,
    tokenVerifier: d.tokenVerifier,
    drawRepository: d.drawRepository,
    randomInt: d.randomInt,
    notificationSender: d.notificationSender,
    ...notificationTargets,
  });
  registerWishlistSectionRoutes(server, d);
  registerQaRoutes(server, {
    appBaseUrl,
    clock: d.clock,
    tokenVerifier: d.tokenVerifier,
    qaRepository: d.qaRepository,
    rateLimiter: d.rateLimiter,
    notificationSender: d.notificationSender,
    ...notificationTargets,
  });
  registerInternalJobRoutes(server, {
    appBaseUrl,
    clock: d.clock,
    wishlistDigestSweeperRepository: d.wishlistDigestSweeperRepository,
    notificationSender: d.notificationSender,
    ...(d.config.internalJobSecret !== undefined
      ? { internalJobSecret: d.config.internalJobSecret }
      : {}),
    ...(d.config.internalJobOidcAudience !== undefined
      ? { internalJobOidcAudience: d.config.internalJobOidcAudience }
      : {}),
    ...(d.config.internalJobOidcServiceAccountEmail !== undefined
      ? { internalJobOidcServiceAccountEmail: d.config.internalJobOidcServiceAccountEmail }
      : {}),
    ...(d.internalJobOidcVerifier !== undefined ? { oidcVerifier: d.internalJobOidcVerifier } : {}),
  });
}

export function buildServer(dependencies: ServerDependencies): FastifyInstance {
  const server = dependencies.logger
    ? Fastify({ loggerInstance: dependencies.logger })
    : Fastify({ logger: createLoggerOptions(dependencies.config.logLevel) });

  const resolved = resolveDependencies(dependencies, server);
  decorateServer(server, resolved);
  registerSecurityHeaders(server);
  registerErrorHandling(server);
  registerApiRoutes(server, resolved);

  return server;
}
