import type { Logger } from 'pino';
import { AesGcmInviteTokenCipher } from './adapters/aes-gcm-invite-token-cipher.js';
import { ConsoleNotificationSender } from './adapters/console-notification-sender.js';
import {
  createFirebaseAdminClients,
  type FirebaseAdminClients,
} from './adapters/firebase-admin.js';
import { FirebaseTokenVerifier } from './adapters/firebase-token-verifier.js';
import { FirestoreDrawRepository } from './adapters/firestore-draw-repository.js';
import { FirestoreGroupRepository } from './adapters/firestore-group-repository.js';
import { FirestoreInviteEmailRepository } from './adapters/firestore-invite-email-repository.js';
import { FirestoreNotificationTargetRepository } from './adapters/firestore-notification-target-repository.js';
import { FirestoreQaRepository } from './adapters/firestore-qa-repository.js';
import { FirestoreUserProfileRepository } from './adapters/firestore-user-profile-repository.js';
import { FirestoreWishlistDigestRepository } from './adapters/firestore-wishlist-digest-repository.js';
import { FirestoreWishlistReminderRepository } from './adapters/firestore-wishlist-reminder-repository.js';
import { FirestoreWishlistRepository } from './adapters/firestore-wishlist-repository.js';
import { GcsObjectStorage } from './adapters/gcs-object-storage.js';
import { GoogleOidcTokenVerifier } from './adapters/google-oidc-token-verifier.js';
import { InMemoryRateLimiter } from './adapters/in-memory-rate-limiter.js';
import {
  ResendNotificationSender,
  createResendEmailClient,
} from './adapters/resend-notification-sender.js';
import { loadServerConfig, type ServerConfig } from './config/env.js';
import { createLogger } from './config/logger.js';
import { buildServer } from './http/build-server.js';
import { SystemClock } from './ports/clock.js';
import type { NotificationSender } from './ports/notification-sender.js';
import type { ObjectStorage } from './ports/object-storage.js';

const EXIT_CODE_OK = 0;
const EXIT_CODE_FAILURE = 1;

function createNotificationSender(config: ServerConfig, logger: Logger): NotificationSender {
  if (config.resendApiKey !== undefined && config.emailFromAddress !== undefined) {
    return new ResendNotificationSender({
      fromAddress: config.emailFromAddress,
      client: createResendEmailClient(config.resendApiKey),
      logger,
    });
  }
  if (config.nodeEnv === 'production') {
    logger.warn(
      { nodeEnv: config.nodeEnv },
      'RESEND_API_KEY is not configured; falling back to console notification stub',
    );
  }
  return new ConsoleNotificationSender(logger);
}

function createObjectStorage(
  config: ServerConfig,
  storage: FirebaseAdminClients['storage'],
  logger: Logger,
): ObjectStorage | undefined {
  if (config.firebaseStorageBucket !== undefined) {
    return new GcsObjectStorage(storage.bucket(config.firebaseStorageBucket));
  }
  if (config.nodeEnv === 'production') {
    logger.warn(
      { nodeEnv: config.nodeEnv },
      'FIREBASE_STORAGE_BUCKET is not configured; avatar and wishlist photo uploads are disabled',
    );
  }
  return undefined;
}

function registerShutdownSignals(closeServer: () => Promise<void>, logger: Logger): void {
  let shuttingDown = false;
  const initiateShutdown = (): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    void closeServer().then(
      () => process.exit(EXIT_CODE_OK),
      (error: unknown) => {
        logger.error(
          { errorName: error instanceof Error ? error.name : 'UnknownError' },
          'Failed to close backend server cleanly',
        );
        process.exit(EXIT_CODE_FAILURE);
      },
    );
  };
  process.once('SIGINT', initiateShutdown);
  process.once('SIGTERM', initiateShutdown);
}

async function startServer(): Promise<void> {
  const config = loadServerConfig(process.env);
  const logger = createLogger(config.logLevel);
  const clock = new SystemClock();
  const { auth, firestore, storage } = createFirebaseAdminClients(config);
  const objectStorage = createObjectStorage(config, storage, logger);
  if (config.usedDevFallbackEncryptionKey) {
    logger.warn(
      { nodeEnv: config.nodeEnv },
      'Using deterministic non-production dev fallback for INVITE_TOKEN_ENCRYPTION_KEY',
    );
  }
  const server = buildServer({
    config,
    clock,
    notificationSender: createNotificationSender(config, logger),
    tokenVerifier: new FirebaseTokenVerifier(auth),
    userProfileRepository: new FirestoreUserProfileRepository(firestore),
    groupRepository: new FirestoreGroupRepository(firestore, logger),
    drawRepository: new FirestoreDrawRepository(firestore),
    wishlistRepository: new FirestoreWishlistRepository(firestore),
    qaRepository: new FirestoreQaRepository(firestore),
    inviteEmailRepository: new FirestoreInviteEmailRepository(firestore),
    notificationTargetRepository: new FirestoreNotificationTargetRepository(firestore),
    wishlistDigestSweeperRepository: new FirestoreWishlistDigestRepository(firestore),
    wishlistReminderRepository: new FirestoreWishlistReminderRepository(firestore),
    internalJobOidcVerifier: new GoogleOidcTokenVerifier(),
    inviteTokenCipher: new AesGcmInviteTokenCipher(config.inviteTokenEncryptionKey),
    rateLimiter: new InMemoryRateLimiter(clock),
    ...(objectStorage !== undefined ? { objectStorage } : {}),
    logger,
  });
  registerShutdownSignals(() => server.close(), logger);
  await server.listen({ host: config.host, port: config.port });
}

startServer().catch((error: unknown) => {
  createLogger('error').fatal(
    { errorName: error instanceof Error ? error.name : 'UnknownError' },
    'Failed to start backend server',
  );
  process.exit(EXIT_CODE_FAILURE);
});
