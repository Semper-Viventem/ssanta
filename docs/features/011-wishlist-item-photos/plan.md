# Technical Plan: 011 — Wishlist Item Photos & Full-Screen Gallery

- **Status:** Implemented
- **Product Specification:** [spec.md](spec.md)
- **Affected Packages:** `shared`, `backend`, `web` *(Cloud Firestore default-deny `firebase/firestore.rules`, `firebase/firestore.indexes.json`, and `infra/` require zero changes — wishlist photos live as embedded metadata arrays on `groups/{groupId}/wishlists/{uid}.items[].photos` and binaries reuse the existing private `FIREBASE_STORAGE_BUCKET` GCS bucket with uniform IAM + public access prevention via `firebase-admin/storage`)*

## 1. Architecture & Design Summary

Feature `011` extends `@ssanta/shared`, `@ssanta/backend`, and `@ssanta/web` to support up to `10` server-normalized WebP photos per wishlist item, strictly auth-gated secrecy-aware serving, complete lifecycle storage cleanup, inline thumbnails, and an accessible full-screen lightbox gallery with **Save / Download**. Every layer preserves Clean Architecture inward boundaries ([architecture-guidelines.md](../../architecture/architecture-guidelines.md)), Pragmatic SOLID & zero God Objects ([engineering-principles.md](../../architecture/engineering-principles.md)), `< 100` physical lines per function, `< 750` hand-written changed lines per PR, and secrecy-by-design invariants ([api-contract.md](../../architecture/api-contract.md), [data-model.md](../../architecture/data-model.md)).

```mermaid
flowchart TB
    subgraph Shared["@ssanta/shared (Pure Domain, Contracts & i18n)"]
        Constants["domain/constants.ts (MAX_WISHLIST_ITEM_PHOTOS=10, 10 MiB, 25 MP, 1600px, Q80, 60/10m)"]
        WishlistContract["contracts/wishlist.ts (WishlistPhotoIdSchema, WishlistItemPhotoSchema, photoIds, Upload/Delete DTOs, buildWishlistPhotoApiPath)"]
        Locales["i18n/locales/{en,ru}.json (wishlists.photos*, wishlists.gallery*, errors.wishlistPhoto*)"]
    end

    subgraph Web["@ssanta/web (React 19 + Tailwind v4 — firebase/auth ONLY)"]
        PhotoCache["state/wishlist-photo-cache.ts + use-wishlist-photo-url.ts (session blob cache + sign-out revocation)"]
        EditorUI["ui/WishlistItemEditor.tsx + ui/WishlistItemPhotoPicker.tsx (multi-file validation, previews, retry)"]
        ItemListUI["ui/WishlistItemList.tsx + ui/WishlistPhotoThumbnails.tsx (used in MyWishlistCard & GroupWishlistsCard)"]
        GalleryUI["ui/WishlistPhotoGalleryModal.tsx (a11y lightbox, keyboard, swipe, thumbnail strip, Save WebP)"]
        WishlistState["state/use-group-wishlists.ts + ui/MyWishlistCard.tsx (PUT item -> sequential POST photos)"]
        WebClient["adapters/{http-client,wishlist-qa-client,groups-client}.ts (binary upload, DELETE photo, authenticatedBlobRequest)"]
    end

    subgraph Backend["@ssanta/backend (Fastify 5 + sharp + firebase-admin)"]
        PhotoRoutes["http/wishlist-photos-route.ts (scoped POST 10MiB binary, DELETE photo, auth-gated GET photo)"]
        WishlistRoutes["http/wishlists-route.ts + http/{groups,members}-route.ts (cleanup wiring)"]
        UseCases["application/wishlist-photo-use-cases.ts + wishlist-use-cases.ts + {group-lifecycle,member}-use-cases.ts"]
        Ports["ports/{object-storage,wishlist-photo-image-processor,wishlist-repository}.ts"]
        Adapters["adapters/{gcs-object-storage,sharp-wishlist-photo-processor,firestore-wishlist-repository}.ts"]
    end

    subgraph Storage["Cloud Firestore & Existing Private Cloud Storage"]
        Firestore["Cloud Firestore (groups/{groupId}/wishlists/{uid}.items[].photos + wishlistDigests)"]
        GCS["Private GCS Bucket (wishlist-photos/{groupId}/{ownerUid}/{photoId}.webp)"]
    end

    EditorUI --> Shared
    ItemListUI --> PhotoCache
    GalleryUI --> PhotoCache
    PhotoCache --> WebClient
    WishlistState --> WebClient
    WebClient -->|"POST binary / DELETE / GET + Bearer Token"| PhotoRoutes
    PhotoRoutes --> UseCases
    WishlistRoutes --> UseCases
    UseCases --> Ports
    Adapters -.->|"implements"| Ports
    Adapters --> Firestore
    Adapters --> GCS
```

### Key Architectural & Boundary Decisions

- **Generalize `AvatarStorage` -> `ObjectStorage` With `deletePrefix`:** Extract `backend/src/ports/object-storage.ts` (`putObject`, `getObject`, `deleteObject`, `deletePrefix(prefix: string): Promise<void>`) and upgrade `GcsAvatarStorage` -> `GcsObjectStorage` (using `bucket.deleteFiles({ prefix, force: true })`) and `InMemoryAvatarStorage` -> `InMemoryObjectStorage`. Keep `AvatarStorage` as a type alias (`export type AvatarStorage = ObjectStorage`) so existing Feature `008` profile avatar code continues compiling with zero unnecessary churn while both avatars and wishlist photos share one storage adapter and `FIREBASE_STORAGE_BUCKET`.
- **Dedicated Narrow `WishlistPhotoImageProcessor` Port:** Separate from `AvatarImageProcessor` (`256×256` cover crop) because wishlist photos preserve natural aspect ratio (`fit: 'inside'`, `withoutEnlargement: true`, `<= 1600px`), use a `25 MP` input ceiling and `quality: 80`, and return output dimensions `{ buffer, width, height }` alongside the WebP bytes.
- **Isolated Fastify Upload Sub-Scope With 5 Ordered Pre-Buffering Gates:** `POST /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos` runs inside its own `server.register(...)` encapsulation scope (`removeAllContentTypeParsers()`, `addContentTypeParser([...WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES], { parseAs: 'buffer', bodyLimit: MAX_WISHLIST_PHOTO_UPLOAD_BYTES }, ...)`), enforcing `onRequest` Auth+Verified (`401`/`403`) -> `preParsing` Storage configured (`503`) -> `preParsing` Content-Type allowlist (`415`) -> `preParsing` Content-Length `<= 10 MiB` (`413`) -> `preParsing` per-UID rate limit `60/10m` (`429` + `Retry-After`) strictly before buffering.
- **Lightweight Pre-Check -> Upload-First -> Atomic Tx -> Compensating Rollback:** Before spending CPU in `sharp` or writing to GCS, `uploadWishlistItemPhoto` verifies group membership, non-archived status, item existence, and `photos.length < 10`. After `sharp` normalization, it uploads `wishlist-photos/{groupId}/{ownerUid}/{photoId}.webp` first, then commits the metadata inside an atomic Firestore transaction that re-checks all invariants (including the 10-photo limit under concurrency) and queues/extends `wishlistDigests` in `DRAWN` groups. If the transaction fails for any reason, it best-effort deletes the newly uploaded GCS object before propagating the error.
- **Strict Parity Between `GET /wishlists` and `GET .../photos/:photoId` Authorization:** Both endpoints delegate to the same `resolveAssignedGifteeUid` and membership/participation/visibility checks inside `FirestoreWishlistRepository`. `GET .../photos/:photoId` returns `404 NOT_FOUND` (never `403` for group members) on unauthorized `SANTA_ONLY` photos, non-participating owners, missing wishlists/items/photos, or invalid `photoId` formats — eliminating any existence oracle — and emits `Cache-Control: private, no-store` plus `Content-Security-Policy: default-src 'none'; sandbox`.
- **Session-Scoped Authenticated Blob Cache on `web/`:** Because `<img>` cannot attach `Authorization: Bearer` headers and wishlist photos must never be public, `web/` fetches photos via `authenticatedBlobRequest` (`Accept: image/webp`, `WISHLIST_PHOTO_FETCH_TIMEOUT_MS = 20_000`), stores `{ blob, objectUrl }` in a session-scoped in-memory cache with in-flight deduplication and a monotonic `generation` guard (discarding late in-flight fetches after `clear()` without calling/leaking `URL.createObjectURL`), renders thumbnails and lightbox from the cached `blob:` URL, powers **Save / Download** directly from the cached `Blob`, evicts dropped/deleted photo IDs after mutations, and revokes all object URLs on sign-out, account switch, `groupId` / `securityContextKey` change, or unmount.
- **Accurate Component Surface (`MyAssignmentCard` vs. `GroupWishlistsCard`):** Inspected `web/src/ui/MyAssignmentCard.tsx` and `shared/src/contracts/draw.ts`: `MyAssignmentResponseSchema` contains only `gifteeWishlistSummary` (`{ itemCount, visibility, updatedAt } | null`) and `MyAssignmentCard` renders only that count summary. Full wishlist items — including the assigned giftee's `SANTA_ONLY` or `EVERYONE` wishlist pinned first (`isAssignedGiftee: true`) — are rendered by `GroupWishlistsCard` -> `WishlistItemList`, and the caller's own items by `MyWishlistCard` -> `WishlistItemList`. Upgrading `WishlistItemList` therefore covers 100% of wishlist item displays (own wishlist, assigned giftee's wishlist, and shared group wishlists) with zero duplication.

## 2. Documentation Updates Required First

Per [AGENTS.md](../../../AGENTS.md) §1.1 and [docs/workflow/development-workflow.md](../../workflow/development-workflow.md):

- [ ] `docs/features/011-wishlist-item-photos/spec.md` & `plan.md` *(authored; must pass independent fresh-context `inherit` spec review loop with zero open High/Medium findings before coding begins)*.
- [ ] `docs/features/README.md` *(Feature `011` row added)*.
- [ ] `docs/architecture/api-contract.md` *(§1.2, §1.3, §1.6, §1.7, §2 `WishlistItem` + `WishlistItemPhoto`, §3.8 updated `GET/PUT /wishlists` + new `POST .../photos`, `DELETE .../photos/:photoId`, `GET .../:ownerUid/photos/:photoId`, and `T-20` in §4)*.
- [ ] `docs/architecture/data-model.md` *(§3 named constants, §4.6 `WishlistItem.photos[]` embedded map with internal `storagePath`, §4.14 extended with `wishlist-photos/{groupId}/{ownerUid}/{photoId}.webp` private GCS layout & cleanup invariants, and §7 leave/remove/delete post-commit storage cleanup notes)*.
- [ ] `docs/product/roadmap.md` *(add Feature `011` under `M7`)*.
- [ ] Package-level docs synced upfront in the Docs commit (and kept updated inside their owning PRs if anything shifts):
  - `shared/README.md` & `shared/docs/architecture.md` (baseline in Docs commit; synced in PR 1 if needed)
  - `backend/README.md` & `backend/docs/architecture.md` (baseline in Docs commit; synced in PR 2b if needed)
  - `web/README.md` & `web/docs/architecture.md` (baseline in Docs commit; synced in PR 3b if needed)
- [ ] Completion changelog entry in `docs/changelog/YYYY-MM-DD_HHMM-implement-feature-011-wishlist-item-photos.md` and Feature `011` status -> `Implemented` (PR 3b).

## 3. Detailed Design by Module

### 3.1 Shared Domain, Validation & Contracts (`shared/` — `@ssanta/shared`)

- **Named Constants (`shared/src/domain/constants.ts`):**
  - Add:
    - `MAX_WISHLIST_ITEM_PHOTOS = 10`
    - `WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const`
    - `export type WishlistPhotoAllowedContentType = (typeof WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES)[number]`
    - `MAX_WISHLIST_PHOTO_UPLOAD_BYTES = 10 * 1024 * 1024` (`10_485_760`)
    - `WISHLIST_PHOTO_MAX_INPUT_PIXELS = 25_000_000`
    - `WISHLIST_PHOTO_MAX_DIMENSION_PX = 1600`
    - `WISHLIST_PHOTO_OUTPUT_WEBP_QUALITY = 80`
    - `WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_MAX = 60`
    - `WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_WINDOW_MS = 600_000`
    - `WISHLIST_PHOTO_ID_UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/`
- **Wishlist Contracts (`shared/src/contracts/wishlist.ts`):**
  - Export `WishlistPhotoIdSchema = z.string().regex(C.WISHLIST_PHOTO_ID_UUID_V4_PATTERN, 'errors.wishlistPhotoNotFound')` *(strictly untrimmed canonical lowercase UUIDv4)*.
  - Export `WishlistItemPhotoSchema = strict({ id: WishlistPhotoIdSchema, width: V.PositiveInt.max(C.WISHLIST_PHOTO_MAX_DIMENSION_PX), height: V.PositiveInt.max(C.WISHLIST_PHOTO_MAX_DIMENSION_PX) })`.
  - Export `buildWishlistPhotoApiPath(groupId: string, ownerUid: string, photoId: string): string`:
    ```ts
    export function buildWishlistPhotoApiPath(
      groupId: string,
      ownerUid: string,
      photoId: string,
    ): string {
      return `${C.GROUPS_ENDPOINT_PATH}/${encodeURIComponent(groupId)}/wishlists/${encodeURIComponent(ownerUid)}/photos/${encodeURIComponent(photoId)}`;
    }
    ```
  - Extend `WishlistItemSchema` with `photos: z.array(WishlistItemPhotoSchema).max(C.MAX_WISHLIST_ITEM_PHOTOS)`.
  - Extend `WishlistItemInputSchema` with optional `photoIds`:
    - `z.array(WishlistPhotoIdSchema).max(C.MAX_WISHLIST_ITEM_PHOTOS, 'errors.wishlistPhotoLimitReached').superRefine(...)` rejecting duplicate `photoId` strings with `'errors.wishlistPhotoDuplicateId'`, marked `.optional()`.
  - Export `UploadWishlistItemPhotoResponseSchema = strict({ photo: WishlistItemPhotoSchema, wishlist: OwnWishlistSchema })`.
  - Export `DeleteWishlistItemPhotoResponseSchema = strict({ wishlist: OwnWishlistSchema })`.
  - Export types: `WishlistPhotoId`, `WishlistItemPhoto`, `UploadWishlistItemPhotoResponse`, `DeleteWishlistItemPhotoResponse`.
- **i18n Resource Bundles (`shared/src/i18n/locales/en.json` & `ru.json`):**
  - Add all 19 `wishlists.*` keys and 7 `errors.wishlistPhoto*` keys specified in [spec.md](spec.md) §6 to both `en.json` and `ru.json` (key parity verified automatically by `shared/tests/i18n.test.ts`).
- **Barrel Exports (`shared/src/index.ts`):**
  - Re-export all new constants, `buildWishlistPhotoApiPath`, schemas (`WishlistPhotoIdSchema`, `WishlistItemPhotoSchema`, `UploadWishlistItemPhotoResponseSchema`, `DeleteWishlistItemPhotoResponseSchema`), and types.

### 3.2 Backend API & Trusted Server Logic (`backend/` — `@ssanta/backend`)

- **Object Storage Port & Adapter (`backend/src/ports/object-storage.ts`, `backend/src/adapters/gcs-object-storage.ts`):**
  - `ObjectStorage` interface:
    ```ts
    export interface ObjectStorage {
      putObject(storagePath: string, data: Buffer, contentType: string): Promise<void>;
      getObject(storagePath: string): Promise<Buffer | null>;
      deleteObject(storagePath: string): Promise<void>;
      deletePrefix(prefix: string): Promise<void>;
    }
    ```
  - Keep `backend/src/ports/avatar-storage.ts` exporting `export type { ObjectStorage as AvatarStorage } from './object-storage.js';` so Feature `008` imports stay untouched.
  - `GcsObjectStorage` (replacing/aliasing `GcsAvatarStorage`) and `InMemoryObjectStorage` (in `backend/tests/support/`): extend `GcsBucket` interface with `deleteFiles(options: { readonly prefix: string; readonly force?: boolean }): Promise<unknown>` and implement `deletePrefix(prefix)` with a mandatory scoped prefix safety guard asserting `prefix.startsWith('wishlist-photos/') && prefix.length > 'wishlist-photos/'.length && prefix.endsWith('/') && !prefix.includes('..') && !prefix.includes('//')` (throwing on violation so broader prefixes, bare `'wishlist-photos/'`, `'avatars/'`, or path-traversal strings can never be targeted), then calling `await this.bucket.deleteFiles({ prefix, force: true })` (swallowing `404` / empty-prefix safely).
  - Update `backend/src/index.ts` and `build-server.ts`: accept `objectStorage?: ObjectStorage` (falling back to `avatarStorage` for backwards test compatibility if provided), wire `objectStorage` into `registerProfileRoutes`, `registerWishlistRoutes`, `registerGroupRoutes` (for `deleteGroup`), and `registerMemberRoutes` (for `leaveGroup` & `removeMember`).
- **Wishlist Photo Image Processor (`backend/src/ports/wishlist-photo-image-processor.ts`, `backend/src/adapters/sharp-wishlist-photo-processor.ts`):**
  - Port:
    ```ts
    export interface NormalizedWishlistPhoto {
      readonly buffer: Buffer;
      readonly width: number;
      readonly height: number;
    }
    export interface WishlistPhotoImageProcessor {
      normalizeWishlistPhoto(input: Buffer): Promise<NormalizedWishlistPhoto>;
    }
    ```
  - `SharpWishlistPhotoProcessor`:
    - Configures `sharp.cache(false)` and `sharp.concurrency(1)`.
    - Reuses `const SHARP_INPUT_OPTIONS = { limitInputPixels: WISHLIST_PHOTO_MAX_INPUT_PIXELS, animated: false } as const;` on both `.metadata()` and the transform pipeline.
    - Rejects `input.length === 0`, non-allowlisted `metadata.format` (`jpeg | png | webp`), invalid dimensions, or `width * height > WISHLIST_PHOTO_MAX_INPUT_PIXELS` with `wishlistPhotoInvalidImageError()` (`400 VALIDATION_ERROR`).
    - Runs `.rotate().resize(WISHLIST_PHOTO_MAX_DIMENSION_PX, WISHLIST_PHOTO_MAX_DIMENSION_PX, { fit: 'inside', withoutEnlargement: true }).webp({ quality: WISHLIST_PHOTO_OUTPUT_WEBP_QUALITY }).toBuffer({ resolveWithObject: true })` (stripping all EXIF/GPS/ICC metadata), validates `1 <= info.width, info.height <= WISHLIST_PHOTO_MAX_DIMENSION_PX`, and returns `{ buffer: data, width: info.width, height: info.height }`.
- **Errors & Logging (`backend/src/application/app-error.ts`, `backend/src/config/logger.ts`):**
  - Add error factories in `app-error.ts`:
    - `wishlistPhotoInvalidImageError()` -> `400 VALIDATION_ERROR` (`errors.wishlistPhotoInvalidImage`)
    - `wishlistPhotoLimitReachedError()` -> `400 VALIDATION_ERROR` (`errors.wishlistPhotoLimitReached`)
    - `wishlistPhotoNotFoundError()` -> `400 VALIDATION_ERROR` (`errors.wishlistPhotoNotFound`)
    - `wishlistPhotoStorageNotConfiguredError()` -> `503 INTERNAL_ERROR` (`errors.wishlistPhotoStorageNotConfigured`)
  - Update `backend/src/config/logger.ts`:
    - Add `'storagePath'`, `'photoStoragePath'`, `'photo'`, `'photos'`, `'photoIds'` to `SENSITIVE_LOG_FIELDS`.
    - Add URL redaction patterns in `redactRequestUrl` (ordered so `DELETE` does not collide with `POST`, and `POST` never appends a phantom `/[REDACTED]`):
      - `DELETE` `/api/v1/groups/:groupId/wishlists/me/items/:itemId/photos/:photoId` (`/\/api\/v1\/groups\/([^/?#]+)\/wishlists\/me\/items\/[^/?#]+\/photos\/[^/?#]+/gi`) -> `/api/v1/groups/$1/wishlists/me/items/[REDACTED]/photos/[REDACTED]`
      - `POST` `/api/v1/groups/:groupId/wishlists/me/items/:itemId/photos` (`/\/api\/v1\/groups\/([^/?#]+)\/wishlists\/me\/items\/[^/?#]+\/photos(?=[/?#]|$)/gi`) -> `/api/v1/groups/$1/wishlists/me/items/[REDACTED]/photos`
      - `GET` `/api/v1/groups/:groupId/wishlists/:ownerUid/photos/:photoId` (`/\/api\/v1\/groups\/([^/?#]+)\/wishlists\/[^/?#]+\/photos\/[^/?#]+/gi`) -> `/api/v1/groups/$1/wishlists/[REDACTED]/photos/[REDACTED]`
- **Firestore Wishlist Repository, In-Memory Test Double & Mappers (`backend/src/ports/wishlist-repository.ts`, `backend/src/adapters/firestore-wishlist-mappers.ts`, `backend/src/adapters/firestore-wishlist-repository.ts`, `backend/tests/support/in-memory-wishlist-repository.ts`, `backend/src/application/wishlist-ordering.ts`):**
  - `StoredWishlistItemPhotoSchema` in `firestore-wishlist-mappers.ts`:
    `{ id: S.WishlistPhotoIdSchema, storagePath: z.string().min(1), width: z.number().int().min(1).max(S.WISHLIST_PHOTO_MAX_DIMENSION_PX), height: z.number().int().min(1).max(S.WISHLIST_PHOTO_MAX_DIMENSION_PX), createdAt: Ts }`.
  - `StoredWishlistItemSchema` gains `photos: z.array(StoredWishlistItemPhotoSchema).max(S.MAX_WISHLIST_ITEM_PHOTOS).optional().default([])` for 100% zero-migration backwards compatibility with existing Firestore wishlist documents.
  - `toPublicWishlistItem(item)` explicitly maps `photos: item.photos.map(({ id, width, height }) => ({ id, width, height }))` — **never** serializing `storagePath` or `createdAt`.
  - `mergeWishlistItems` returns `{ mergedItems: StoredWishlistItem[], removedStoragePaths: string[] }`:
    - Validates `photoIds` rules and resolves `nextPhotos` **first**:
      - New item + `incoming.photoIds && incoming.photoIds.length > 0` -> throws `wishlistPhotoNotFoundError()`.
      - Existing item + `incoming.photoIds === undefined` -> `nextPhotos = existing.photos`.
      - Existing item + `incoming.photoIds !== undefined` -> maps each requested `photoId` from `existing.photos` in order into `nextPhotos`; any unknown ID throws `wishlistPhotoNotFoundError()`; any existing photo not in `photoIds` is added to `removedStoragePaths`.
    - Any existing item removed completely from `incomingItems` adds all its `photos[].storagePath` to `removedStoragePaths`.
    - Passes `{ ...incoming, photos: nextPhotos }` alongside `existing` into `areWishlistItemContentsEqual` (in `wishlist-ordering.ts`, with `ComparableWishlistItem` extended with `photos: readonly Pick<S.WishlistItemPhoto, 'id'>[]`) so removing or reordering photos updates `item.updatedAt` and triggers `wishlistDigests` debounce in `DRAWN` groups.
  - Update `backend/tests/support/in-memory-wishlist-repository.ts` to implement the extended `WishlistRepository` contract (`PutMyWishlistResult` with `removedStoragePaths`, `assertCanUploadWishlistItemPhoto`, `addWishlistItemPhoto`, `removeWishlistItemPhoto`, and `resolveAuthorizedPhotoStoragePath`) with parity to `FirestoreWishlistRepository`.
  - Extend `WishlistRepository` port:
    - `putMyWishlist(...)`: returns `Promise<PutMyWishlistResult>` (`{ readonly wishlist: S.OwnWishlist; readonly removedStoragePaths: readonly string[] }`) — including all photos of the deleted wishlist when `items: []` deletes `wishlists/{uid}`.
    - `assertCanUploadWishlistItemPhoto(groupId, callerUid, itemId): Promise<void>` (lightweight non-tx pre-check: group exists `404`, caller participating `403`, group not `ARCHIVED` `409`, wishlist & item exist `404`, `item.photos.length < 10` `400`).
    - `addWishlistItemPhoto(params: { groupId, callerUid, itemId, photo: StoredNewWishlistPhoto, now }): Promise<S.UploadWishlistItemPhotoResponse>` (atomic tx re-checking all invariants, appending photo, queueing/extending `wishlistDigests` in `DRAWN` groups).
    - `removeWishlistItemPhoto(params: { groupId, callerUid, itemId, photoId, now }): Promise<{ readonly wishlist: S.OwnWishlist; readonly removedStoragePath: string }>` (atomic tx removing photo, queueing/extending `wishlistDigests` in `DRAWN` groups).
    - `resolveAuthorizedPhotoStoragePath(groupId, callerUid, ownerUid, photoId): Promise<string>` (exact `listWishlists` authorization matrix; non-member `403`, missing group/owner/non-participating/empty wishlist/missing photo/unauthorized `SANTA_ONLY` -> `404 NOT_FOUND`).
- **Application Use Cases & Storage Cleanup (`backend/src/application/wishlist-photo-use-cases.ts`, `wishlist-use-cases.ts`, `group-lifecycle-use-cases.ts`, `member-use-cases.ts`, `storage-cleanup.ts`):**
  - Extract a tiny shared helper `backend/src/application/storage-cleanup.ts` (`deleteStorageObjectsBestEffort`, `deleteStoragePrefixBestEffort`, `buildWishlistPhotoStoragePath`, `buildMemberWishlistPhotoPrefix`, `buildGroupWishlistPhotoPrefix`) so avatar cleanup, wishlist photo cleanup, member removal, and group delete all share safe non-PII `{ errorName }` error logging without duplication.
  - `putMyWishlist` (`wishlist-use-cases.ts`): receives optional `objectStorage` & `logger`, calls `wishlistRepository.putMyWishlist(...)`, runs `deleteStorageObjectsBestEffort(objectStorage, result.removedStoragePaths, logger)` post-commit, and returns validated `OwnWishlist`.
  - `uploadWishlistItemPhoto` (`wishlist-photo-use-cases.ts`):
    1. Fail closed if `!objectStorage` (`503`).
    2. `await wishlistRepository.assertCanUploadWishlistItemPhoto(groupId, callerUid, itemId)` *(runs **before** empty-buffer / `SharpWishlistPhotoProcessor` validation so authorization, non-archived, item-existence, and `< 10` limit checks take precedence over payload content decoding)*.
    3. Reject empty `rawImage` (`400`, `errors.wishlistPhotoInvalidImage`) and run `const normalized = await photoImageProcessor.normalizeWishlistPhoto(rawImage)`.
    4. Mint `photoId = generatePhotoId()`, `storagePath = buildWishlistPhotoStoragePath(groupId, callerUid, photoId)`.
    5. `await objectStorage.putObject(storagePath, normalized.buffer, 'image/webp')`.
    6. Run `wishlistRepository.addWishlistItemPhoto(...)` inside `try/catch`; on catch, best-effort `deleteStorageObjectsBestEffort(objectStorage, [storagePath], logger)` before rethrowing.
    7. Validate and return `UploadWishlistItemPhotoResponseSchema`.
  - `deleteWishlistItemPhoto` (`wishlist-photo-use-cases.ts`): validates `photoId` via untrimmed `WishlistPhotoIdSchema.safeParse(...)` (`404 NOT_FOUND` if invalid — never leaking existence), runs `wishlistRepository.removeWishlistItemPhoto(...)`, post-commit best-effort deletes `removedStoragePath`, returns validated `DeleteWishlistItemPhotoResponseSchema`.
  - `getWishlistItemPhoto` (`wishlist-photo-use-cases.ts`): validates `photoId` via untrimmed `WishlistPhotoIdSchema.safeParse(...)` (`404 NOT_FOUND` if invalid — never leaking existence — before touching Firestore or GCS), calls `wishlistRepository.resolveAuthorizedPhotoStoragePath(...)`, reads `objectStorage.getObject(storagePath)` (`404` if storage unconfigured or `null`), returns `Buffer`.
  - **Group & Member Cleanup Hooks:**
    - `leaveGroup` & `removeGroupMember` (`member-use-cases.ts`): after `groupRepository.leaveGroup` / `removeMember` commits, run `deleteStoragePrefixBestEffort(objectStorage, buildMemberWishlistPhotoPrefix(groupId, targetUid), logger)`.
    - `deleteGroup` (`group-lifecycle-use-cases.ts`): after `groupRepository.deleteGroup` completes, run `deleteStoragePrefixBestEffort(objectStorage, buildGroupWishlistPhotoPrefix(groupId), logger)`.
    - `updateAdminParticipation`: performs **zero** storage deletion (preserves wishlist and photos privately).
- **HTTP Routes (`backend/src/http/wishlist-photos-route.ts`, wired from `wishlists-route.ts` / `build-server.ts`):**
  - `POST /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos`:
    - Isolated Fastify sub-scope (`removeAllContentTypeParsers()`, `addContentTypeParser([...WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES], { parseAs: 'buffer', bodyLimit: MAX_WISHLIST_PHOTO_UPLOAD_BYTES }, ...)`), scope error handler mapping `413` -> `errors.wishlistPhotoTooLarge` and `415` -> `errors.wishlistPhotoUnsupportedType` via `sendMappedHttpError` (`Cache-Control: no-store`).
    - `onRequest`: `[requireAuth, requireVerifiedEmail]`.
    - `preParsing`: ordered gate (`503` storage -> `415` Content-Type -> `413` Content-Length -> `429` per-UID rate limit `60 / 600_000ms`).
    - Returns `201 Created`, `Cache-Control: private, no-store` (`4xx`/`5xx` error responses emit `Cache-Control: no-store` via `sendMappedHttpError`).
  - `DELETE /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos/:photoId`:
    - `preHandler`: `[requireAuth, requireVerifiedEmail]`.
    - Validates `groupId` & `itemId` via `FirestoreDocIdSchema` (`400 VALIDATION_ERROR` on invalid) and `photoId` via `WishlistPhotoIdSchema.safeParse(...)` (`404 NOT_FOUND` on invalid).
    - Returns `200 OK`, `Cache-Control: private, no-store` (`4xx`/`5xx` error responses emit `Cache-Control: no-store` via `sendMappedHttpError`).
  - `GET /api/v1/groups/:groupId/wishlists/:ownerUid/photos/:photoId`:
    - `preHandler`: `[requireAuth, requireVerifiedEmail]`.
    - Validates `groupId` & `ownerUid` via `FirestoreDocIdSchema` (`400 VALIDATION_ERROR` on invalid) and `photoId` via `WishlistPhotoIdSchema.safeParse(...)` (`404 NOT_FOUND` on invalid — never leaking existence).
    - Returns `200 OK` raw `image/webp` bytes with `Content-Type: image/webp`, `Cache-Control: private, no-store`, `Content-Security-Policy: default-src 'none'; sandbox` (plus global `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`; `4xx`/`5xx` error responses emit `Cache-Control: no-store` via `sendMappedHttpError`).

### 3.3 Web Frontend (`web/` — `@ssanta/web`)

- **HTTP & API Adapters (`web/src/adapters/http-client.ts`, `wishlist-qa-client.ts`, `groups-client.ts`):**
  - `http-client.ts`:
    - Export `WISHLIST_PHOTO_UPLOAD_TIMEOUT_MS = 25_000` and `WISHLIST_PHOTO_FETCH_TIMEOUT_MS = 20_000` (20s default timeout for `authenticatedBlobRequest`).
    - Add `authenticatedBlobRequest(config, { path, accept, timeoutMs = WISHLIST_PHOTO_FETCH_TIMEOUT_MS, signal? }): Promise<Blob>` reusing `executeAuthenticatedRequest` (with `Accept: 'image/webp'` option so binary GET requests don't send `Accept: application/json`, returning `response.blob()`).
  - `wishlist-qa-client.ts` & `groups-client.ts`:
    - Pass `AuthenticatedHttpConfig` (or thin binary/blob helpers alongside `json`) into `createWishlistQaClientMethods`.
    - Extend `WishlistQaApiClient` with:
      - `uploadWishlistItemPhoto(groupId: string, itemId: string, file: File | Blob, signal?: AbortSignal): Promise<S.UploadWishlistItemPhotoResponse>`
      - `deleteWishlistItemPhoto(groupId: string, itemId: string, photoId: string, signal?: AbortSignal): Promise<S.DeleteWishlistItemPhotoResponse>`
      - `fetchWishlistItemPhotoBlob(groupId: string, ownerUid: string, photoId: string, signal?: AbortSignal): Promise<Blob>`
- **Session-Scoped Authenticated Photo Blob Cache (`web/src/state/wishlist-photo-cache.ts`, `web/src/state/use-wishlist-photo-url.ts`):**
  - `WishlistPhotoCache` class (instantiated once per signed-in session and injectable in tests):
    - Maps `cacheKey = buildWishlistPhotoApiPath(groupId, ownerUid, photoId)` -> `{ blob: Blob, objectUrl: string }`.
    - Deduplicates concurrent fetches via an in-flight `Map<string, Promise<{ blob: Blob; objectUrl: string }>>`.
    - Maintains a monotonic `generation` counter incremented on every `clear()`: when an in-flight fetch settles after `clear()` (`capturedGeneration !== this.generation`), the stale result is discarded **without** calling `URL.createObjectURL` or inserting into the cache (preventing leaked or cross-session object URLs).
    - Cleared automatically on sign-out, authenticated UID change, `groupId` / `securityContextKey` change, and provider/view unmount; drops/evicts removed or deleted `photoId` entries immediately after `PUT /wishlists/me` or `DELETE .../photos/:photoId` mutations.
    - Exposes `load(groupId, ownerUid, photoId, fetcher): Promise<{ blob: Blob; objectUrl: string }>`, `getCached(groupId, ownerUid, photoId)`, `evict(groupId, ownerUid, photoId)` (revoking `objectUrl`), and `clear()` (incrementing `generation`, revoking all `objectUrl`s, and clearing maps).
  - `useWishlistPhotoUrl({ groupId, ownerUid, photoId, fetchPhotoBlob, cache })`: returns `{ status: 'loading' | 'ready' | 'error', objectUrl: string | null, blob: Blob | null, retry: () => void }`, safe against unmount and prop changes.
- **Wishlist State (`web/src/state/use-group-wishlists.ts`):**
  - Extend `WishlistApiClient` with `uploadWishlistItemPhoto`, `deleteWishlistItemPhoto`, `fetchWishlistItemPhotoBlob`.
  - Coordinate `saveWishlist` + sequential `uploadItemPhoto` calls under a **shared mutation lock** (`refs.current.saving` + `pendingReload` + `refs.current.gen`, e.g., via a single `saveItemWithPhotos` batch action or explicit batch-lock guard) so deferred reloads and sibling wishlist mutations (Cancel / Remove / Visibility toggle) remain blocked across the entire `PUT` + sequential `POST .../photos` sequence, while still updating `snap.ownWishlist` immediately after each uploaded photo and invoking `onWishlistSaved` once the batch settles (or on partial failure).
  - Expose `uploadItemPhoto(itemId: string, file: File | Blob)` (or batch-coordinated `saveItemWithPhotos`), `deleteItemPhoto(itemId: string, photoId: string): Promise<WishlistSaveResult>`, and `fetchPhotoBlob` pass-through so components never touch raw `fetch`; evict dropped/deleted `photoId`s from `WishlistPhotoCache` after mutations.
- **Multi-Photo Item Editor (`web/src/ui/WishlistItemPhotoPicker.tsx`, `web/src/ui/WishlistItemEditor.tsx`, `web/src/ui/MyWishlistCard.tsx`):**
  - `WishlistItemPhotoPicker.tsx`: focused presentational + local-preview component managing:
    - Hidden `<input type="file" multiple accept="image/jpeg,image/png,image/webp" className="sr-only" />` with `min-h-12` **"Add photos"** trigger button, clearing `input.value = ''` after reading `files`.
    - Client-side validation helper (`validatePendingPhotoFiles`): checks `WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES`, `file.size > 0`, `file.size <= MAX_WISHLIST_PHOTO_UPLOAD_BYTES`, and remaining slots (`MAX_WISHLIST_ITEM_PHOTOS - currentTotal`).
    - Manages local `URL.createObjectURL(file)` previews for pending files (revoking each URL on removal and unmount) alongside kept existing server photos rendered via `useWishlistPhotoUrl`.
    - Renders `N / 10` counter, localized hint, inline validation `role="alert"`, and preview grid with accessible `×` remove buttons.
  - `WishlistItemEditor.tsx`:
    - Accepts `groupId`, `ownerUid`, `initialPhotos`, `initialPendingFiles` (for partial-failure retry retention), `uploadProgress: { current: number; total: number } | null`, `photoUploadErrorKey: I18nMessageKey | null`, `fetchPhotoBlob`, `photoCache`.
    - `onSubmit` passes `{ item: NormalizedWishlistItemInput, keptPhotoIds: readonly string[], pendingFiles: readonly File[] }`.
  - `MyWishlistCard.tsx`:
    - Maintains a monotonic `retryRevision` counter included in `editorKey` (`edit-${editItemId}-${retryRevision}`) so partial-failure handoff (both Add->Edit and Edit->Edit) remounts `WishlistItemEditor` cleanly from the authoritative saved `editingItem` (including already-uploaded photos and saved text fields) + `retryPendingFiles = pendingFiles.slice(failedIndex)`.
    - Extends `MyWishlistCard`'s `locked` flag to include `uploadProgress !== null` (or `isUploadingPhotos`) so Cancel, Remove, Add, Edit, and Visibility toggle controls stay disabled throughout the entire save + multi-photo upload sequence.
    - `submitItem` workflow (executed under `useGroupWishlists`'s shared mutation lock):
      1. Saves item via `PUT /wishlists/me` (setting `photoIds: keptPhotoIds` when editing an existing item, omitting `photoIds` on untouched sibling items and newly added items).
      2. Resolves target `itemId` (for edit: `editorMode.itemId`; for add: the newly created item in returned `res.wishlist.items` not present in prior item IDs).
      3. If `pendingFiles.length === 0`: closes editor and shows `savedNotice`.
      4. If `pendingFiles.length > 0`: uploads pending files sequentially via `POST .../photos`, updating `uploadProgress = { current: i + 1, total }`.
      5. If all succeed: closes editor and shows `savedNotice`.
      6. **Partial failure recovery:** If upload `i` fails, sets `editorMode = { kind: 'edit', itemId: targetItemId }`, increments `retryRevision`, stores `retryPendingFiles = pendingFiles.slice(i)` and `photoUploadErrorKey = uploadRes.errorKey`, remounting the editor cleanly with the authoritative saved item (saved text + already-uploaded photos) and strictly the failed + remaining local files so the user can retry or remove the bad file cleanly (works identically for both Add->Edit and Edit->Edit failures).
- **Inline Thumbnails & Full-Screen Lightbox (`web/src/ui/WishlistPhotoThumbnails.tsx`, `web/src/ui/WishlistItemList.tsx`, `web/src/ui/WishlistPhotoGalleryModal.tsx`, `web/src/ui/GroupWishlistsCard.tsx`):**
  - `WishlistPhotoThumbnails.tsx`: renders a responsive thumbnail strip (`flex flex-wrap gap-2 pt-1`) of `button` elements sized `64×64` (`h-16 w-16`), `medium: 80×80` (`medium:h-20 medium:w-20`) (`rounded-lg overflow-hidden border`) using `useWishlistPhotoUrl`; clicking opens the gallery at `(item, photoIndex)`.
  - `WishlistItemList.tsx`: accepts `groupId`, `ownerUid`, `fetchPhotoBlob`, `photoCache`, and `onOpenPhoto?: (item: WishlistDisplayItem, index: number) => void` (or embeds the shared gallery state cleanly inside `MyWishlistCard` and `GroupWishlistsCard`).
  - `WishlistPhotoGalleryModal.tsx`:
    - Renders via `createPortal(..., document.body)` so it is never clipped by ancestor stacking contexts or `GroupWishlistsCard`'s `overflow-clip`.
    - Full-screen accessible modal (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`), focus trap (`Tab`/`Shift+Tab`), restores focus to `triggerElement` on close, saves and restores the previous `document.body.style.overflow` value on close/unmount (setting `'hidden'` only while open).
    - Keyboard handler: `Escape` -> close, `ArrowLeft` -> prev (when `index > 0`), `ArrowRight` -> next (when `index < photos.length - 1`).
    - Touch swipe handler (`onTouchStart` / `onTouchEnd`, threshold `48px`, `|dx| > |dy|`): ignores multi-touch gestures (`touches.length > 1` on touchstart or `changedTouches.length !== 1` on touchend) so pinch-zoom never triggers accidental swipes; single-finger swipe left -> next, swipe right -> prev.
    - **Save / Download helper (`buildWishlistPhotoDownloadFilename` + `triggerBlobDownload`):** Sanitizes `item.title` preserving Unicode letters and digits (`\p{L}\p{N}` with `/u`, supporting Cyrillic/Russian and Latin titles) while stripping filesystem-unsafe characters, collapsing whitespace/separators to `-`, trimming to 60 chars, falling back to `'wishlist-item'`, and downloading the active authenticated WebP `Blob` as `<sanitized-title>-photo-<index + 1>.webp`.
    - Shows thumbnail strip at the bottom whenever `photos.length > 1` with `aria-current="true"` on the active photo.

### 3.4 Firebase Rules, Indexes & Emulator Config (`firebase/`)

- **Firestore Security Rules (`firebase/firestore.rules`):** Zero changes required. Existing global default-deny (`allow read, write: if false`) already blocks all direct client SDK reads/writes on `groups/{groupId}/wishlists/{uid}` (including internal `items[].photos[].storagePath`).
- **Composite Indexes (`firebase/firestore.indexes.json`):** Zero changes required. All wishlist photo reads/writes use direct document lookups (`groups/{groupId}`, `members/{uid}`, `wishlists/{uid}`, `draws/{activeDrawId}/assignments/{uid}`) and existing `qaThreads` / `wishlistDigests` indexes.
- **Firebase Hosting (`firebase/firebase.json`):** Zero changes required. Existing `/api/** -> ssanta-backend` rewrite proxies all three wishlist photo endpoints and honors `Cache-Control: private, no-store` (zero CDN caching of private wishlist photos).

### 3.5 Infrastructure & Deployment (`infra/`)

- **Zero new infrastructure, buckets, secrets, or env vars required:** Reuses `FIREBASE_STORAGE_BUCKET` (private GCS bucket with uniform bucket-level access, public access prevention, and `roles/storage.objectAdmin` on `ssanta-backend-sa`) and `FIREBASE_STORAGE_EMULATOR_HOST` (local emulator) already provisioned in Feature `008`.
- **Memory & Request Sizing:** Cloud Run's default 32 MiB request cap comfortably covers `MAX_WISHLIST_PHOTO_UPLOAD_BYTES = 10 MiB`; `sharp.cache(false)`, `sharp.concurrency(1)`, `animated: false`, and `25 MP` pixel ceiling keep peak per-request memory safe on 512 MiB Cloud Run instances.

## 4. Testing Strategy

- **Unit Tests (`shared/tests/`):**
  - `WishlistPhotoIdSchema` (strict untrimmed lowercase UUIDv4; rejects uppercase, whitespace, non-v4, path traversal).
  - `WishlistItemPhotoSchema` (validates `id`, `1 <= width/height <= 1600`, `.strict()` rejects `storagePath`).
  - `WishlistItemSchema` (`photos` array `0..10`, rejects `11`).
  - `WishlistItemInputSchema` (`photoIds` optional, `0..10`, rejects `11`, rejects duplicate IDs with `errors.wishlistPhotoDuplicateId`, rejects invalid UUIDs).
  - `UploadWishlistItemPhotoResponseSchema`, `DeleteWishlistItemPhotoResponseSchema`, and `buildWishlistPhotoApiPath` (URL-encodes segments cleanly).
  - `en.json` / `ru.json` key parity and non-empty translations (existing `i18n.test.ts`).
- **Backend Unit, Adapter & API Contract Tests (`backend/tests/` — `T-20`):**
  - `SharpWishlistPhotoProcessor` tests (using real synthetic image buffers generated via `sharp`):
    - Landscape (`2400×1200`), portrait (`1200×2400`), small (`400×300`, `withoutEnlargement: true` preserves `400×300`), and EXIF-rotated JPEG with embedded EXIF/GPS metadata -> aspect-ratio-preserving static WebP `<= 1600px` with zero EXIF/GPS metadata and accurate `{ width, height }`.
    - Rejects empty buffer, corrupt bytes, SVG disguised as PNG, GIF disguised as JPEG, HTML/polyglot, and `> 25 MP` pixel bomb with `400 VALIDATION_ERROR` (`errors.wishlistPhotoInvalidImage`).
  - `GcsObjectStorage` & `InMemoryObjectStorage` tests: `putObject`, `getObject` (hit & 404 -> `null`), `deleteObject`, `deletePrefix` (`bucket.deleteFiles({ prefix, force: true })` including 404 swallow), and **negative prefix safety guard tests** confirming empty string, `'avatars/'`, bare `'wishlist-photos/'`, `'wishlist-photos//'`, missing trailing `'/'`, leading `'/'`, and `'..'` prefixes throw without deleting objects.
  - `logger.ts` tests: verifies redaction of `'storagePath'`, `'photoStoragePath'`, `'photo'`, `'photos'`, `'photoIds'` and request URL redaction for `GET /api/v1/groups/:groupId/wishlists/:ownerUid/photos/:photoId`, `DELETE /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos/:photoId`, and `POST /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos` (verifying `POST` does not gain a phantom `/[REDACTED]`).
  - `FirestoreWishlistRepository` & HTTP API contract + secrecy tests (`T-20`):
    - **Upload (`POST .../photos`):** All 5 pre-buffering gates in strict order (`401` unauth -> `403` unverified -> `503` storage unconfigured -> `415` unsupported/missing Content-Type -> `413` `Content-Length > 10 MiB` without burning rate limit -> `429` + `Retry-After` on 61st upload); chunked `> 10 MiB` `413`; non-member `403`; non-participating Admin `403`; `ARCHIVED` `409 GROUP_ARCHIVED`; unknown item `404`; 11th photo `400 VALIDATION_ERROR` (`errors.wishlistPhotoLimitReached`), confirming auth/archive/item/limit pre-check runs **before** empty-buffer/`sharp` decoding; valid JPEG/PNG/WebP -> `201 Created` (`Cache-Control: private, no-store`) with `{ photo, wishlist }` and zero `storagePath`; schedules/extends `wishlistDigests` in `DRAWN` groups; Firestore tx failure rolls back (deletes) orphaned GCS object.
    - **Delete (`DELETE .../photos/:photoId`):** Removes photo, updates `wishlistDigests` in `DRAWN`, best-effort deletes GCS object, returns `200 OK` (`Cache-Control: private, no-store`); invalid `groupId`/`itemId` -> `400 VALIDATION_ERROR`; invalid/unknown `photoId` -> `404 NOT_FOUND`; `ARCHIVED` -> `409 GROUP_ARCHIVED`.
    - **`PUT /wishlists/me` `photoIds` semantics:** Omitted `photoIds` preserves existing photos; provided `photoIds` reorders/retains subset and best-effort deletes dropped GCS objects; unknown or cross-item `photoId` -> `400 VALIDATION_ERROR` (`errors.wishlistPhotoNotFound`); new item with non-empty `photoIds` -> `400 VALIDATION_ERROR`; removing an item or removing the final item (`items: []`) best-effort deletes all associated GCS objects; legacy Firestore docs without `photos` read cleanly as `photos: []`.
    - **Serving (`GET .../:ownerUid/photos/:photoId`) Secrecy Matrix:**
      - Unauthenticated `401`; unverified `403 EMAIL_NOT_VERIFIED`; invalid `groupId`/`ownerUid` `400 VALIDATION_ERROR`; non-member `403 FORBIDDEN`; malformed `photoId` `404 NOT_FOUND`.
      - Owner (participating) `200 OK` (`image/webp`, `Cache-Control: private, no-store`, `CSP: default-src 'none'; sandbox`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`).
      - `EVERYONE` visible to any current member (including non-participating Admin and in `ARCHIVED`).
      - `SANTA_ONLY`: `200 OK` strictly for owner and active-round assigned Secret Santa (in `DRAWN` and `ARCHIVED`-from-`DRAWN`); **`404 NOT_FOUND` (`Cache-Control: no-store`)** for other members, **non-Santa Group Admin (even after `POST /draw/disclose`)**, pre-draw (`OPEN`), and `REDRAW_REQUIRED`.
      - Immediate revocation after visibility flip (`EVERYONE` -> `SANTA_ONLY`), Re-Draw (old Santa -> `404`, new Santa -> `200`), `REDRAW_REQUIRED` -> `404`, Admin opt-out -> `404` (while preserving GCS objects; opt-in restores `200`).
    - **Lifecycle Cleanup:** `POST /leave` and `DELETE /members/:memberUid` call `deletePrefix('wishlist-photos/{groupId}/{memberUid}/')`; `DELETE /groups/:groupId` calls `deletePrefix('wishlist-photos/{groupId}/')`; `PATCH /admin-participation` (`isParticipating: false`) does **NOT** delete photos.
    - Logger spy confirms zero `storagePath`, raw bytes, unredacted photo URLs, or PII in Pino logs.
- **Web Unit & Component Tests (`web/tests/`):**
  - `wishlist-photo-cache.test.ts`: caches blobs, deduplicates concurrent fetches, revokes object URLs on `evict()` and `clear()`, discards late in-flight fetches after `clear()` via generation guard without calling/leaking `URL.createObjectURL`, clears on sign-out/UID/`groupId` change, evicts deleted photo IDs after mutations, and handles fetch errors cleanly without caching failures.
  - `WishlistItemEditor.test.tsx`: multi-file selection, client-side validation (MIME, empty, `> 10 MiB`, `> 10` limit), `N / 10` counter, removing existing and pending photos, `PUT` + sequential `POST` upload progress under shared batch lock (`locked` disables sibling actions during upload), and partial failure recovery for both Add->Edit and Edit->Edit (remounting via `retryRevision` with authoritative saved item + already-uploaded photos + remaining failed files for retry).
  - `WishlistItemList.test.tsx` / `MyWishlistCard.test.tsx` / `GroupWishlistsCard.test.tsx`: renders authenticated thumbnail strips for own items, shared group items, and pinned assigned giftee items; clicking thumbnail opens full-screen gallery; archived group disables photo edits while keeping gallery & Save available.
  - `WishlistPhotoGalleryModal.test.tsx`: renders via `createPortal(..., document.body)`, `role="dialog"`, `aria-modal="true"`, `Escape` close, focus restoration, restores previous `document.body.style.overflow` on close/unmount, `ArrowLeft`/`ArrowRight` + button navigation + boundary disabling, single-finger touch swipe navigation (ignoring multi-touch pinch-zoom), thumbnail strip switching, and **Save / Download** triggering `<a download="<sanitized>-photo-N.webp">` preserving Unicode letters/digits (`en` & `ru`) from the cached WebP blob.

## 5. Planned Commit & Stacked PR Plan

Every PR stays strictly under **750 hand-written changed lines**, compiles cleanly, and passes 100% of automated tests (`npm run build && npm run typecheck && npm test`) across the entire monorepo on its own in a concrete **5-PR stack** (`master <- PR 1 <- PR 2a <- PR 2b <- PR 3a <- PR 3b`):

| Stack PR | Conventional Commit / Scope | Primary Files | Est. Lines |
| --- | --- | --- | --- |
| **Docs (direct to `master`)** | `docs(features): author Feature 011 wishlist item photos spec, plan & sync architecture docs` | `docs/features/011-wishlist-item-photos/{spec,plan}.md`, `docs/features/README.md`, `docs/architecture/{api-contract,data-model}.md`, `docs/product/roadmap.md`, `{shared,backend,web}/{README.md,docs/architecture.md}` | Docs only |
| **PR 1 (`shared/` + monorepo compat)** | `feat(shared): add wishlist item photo contracts, constants, URL helper & en/ru i18n keys` | `shared/src/domain/constants.ts`, `shared/src/contracts/wishlist.ts`, `shared/src/i18n/locales/{en,ru}.json`, `shared/src/index.ts`, `shared/tests/*`, `shared/{README.md,docs/architecture.md}`, plus minimal `photos: []` compatibility updates in `backend/src/adapters/firestore-wishlist-mappers.ts`, `backend/tests/support/in-memory-wishlist-repository.ts`, and existing `backend/tests/*` + `web/tests/*` fixtures so full monorepo build/typecheck/tests stay green | ~420 |
| **PR 2a (`backend/` core & storage)** | `feat(backend): add ObjectStorage deletePrefix, sharp photo processor, repo & use-cases` | `backend/src/ports/{object-storage,avatar-storage,wishlist-photo-image-processor,wishlist-repository}.ts`, `backend/src/adapters/{gcs-object-storage,sharp-wishlist-photo-processor,firestore-wishlist-mappers,firestore-wishlist-repository}.ts`, `backend/src/application/{app-error,storage-cleanup,wishlist-ordering,wishlist-use-cases,wishlist-photo-use-cases}.ts`, `backend/src/config/logger.ts`, `backend/tests/support/{in-memory-object-storage,in-memory-wishlist-repository}.ts`, unit tests (`sharp`, `ObjectStorage` prefix guard, mappers, logger redaction) | ~620 |
| **PR 2b (`backend/` HTTP routes & cleanup)** | `feat(backend): add wishlist photo HTTP routes, member/group GCS cleanup & T-20 tests` | `backend/src/http/{wishlist-photos-route,wishlists-route,groups-route,members-route,build-server}.ts`, `backend/src/application/{group-lifecycle-use-cases,member-use-cases}.ts`, `backend/src/index.ts`, `backend/tests/*` (`T-20` API/secrecy/cleanup tests), `backend/{README.md,docs/architecture.md}` | ~580 |
| **PR 3a (`web/` client, cache & editor)** | `feat(web): add photo blob cache, batch-locked mutations & multi-photo item editor` | `web/src/adapters/{http-client,wishlist-qa-client,groups-client}.ts`, `web/src/state/{wishlist-photo-cache,use-wishlist-photo-url,use-group-wishlists,AuthContext}.ts(x)`, `web/src/ui/{WishlistItemPhotoPicker,WishlistItemEditor}.tsx`, unit/component tests for cache, client, hooks & editor | ~560 |
| **PR 3b (`web/` thumbnails, gallery & integration)** | `feat(web): add wishlist photo thumbnails, full-screen gallery modal, card wiring & changelog` | `web/src/ui/{WishlistPhotoThumbnails,WishlistPhotoGalleryModal,WishlistItemList,MyWishlistCard,GroupWishlistsCard}.tsx`, `web/tests/*` (thumbnails, gallery portal/a11y/swipe/Unicode save, card integration), `web/{README.md,docs/architecture.md}`, `docs/changelog/*`, Feature `011` status -> `Implemented` | ~590 |

## 6. Risks & Open Questions

- **Risk 1 — Cloud Run 512 MiB Memory Pressure on Concurrent 10 MiB / 25 MP Uploads:**
  - *Mitigation:* `sharp.cache(false)` + `sharp.concurrency(1)` + `animated: false` + `limitInputPixels: 25_000_000` + ordered pre-buffering gates (`Content-Type`, `Content-Length`, rate limit before buffering) + sequential client upload (1 photo at a time per user). If real-world traffic ever scales, Cloud Run memory can be tuned independently with zero code changes.
- **Risk 2 — Orphaned GCS Objects on Post-Commit Cleanup Failure:**
  - *Mitigation:* Upload-first + compensating rollback covers Firestore tx failures; `deletePrefix` on member removal and group deletion cleans up entire subtrees even if an individual prior delete failed. Because GCS objects are strictly private and never served unless referenced in Firestore `items[].photos`, an orphaned object is 100% unreachable and cannot leak data.
- **Risk 3 — Browser Memory Leaks From Unrevoked `URL.createObjectURL` Blobs:**
  - *Mitigation:* All authenticated photo object URLs live inside `WishlistPhotoCache`, which guards in-flight fetches with a monotonic `generation` counter (discarding late resolutions after `clear()` without allocating object URLs), evicts dropped/deleted photo IDs after mutations, and revokes every URL on `evict()` and `clear()` (triggered on sign-out, UID switch, `groupId` / `securityContextKey` change, and unmount); local editor previews revoke in `useEffect` cleanup / remove handlers.
- **Risk 4 — `PUT /wishlists/me` Concurrent Race With `POST .../photos`:**
  - *Mitigation:* Both `putMyWishlist` and `addWishlistItemPhoto` execute inside Firestore transactions; sequential upload on the web client waits for `PUT /wishlists/me` to settle before uploading pending photos; if an item is concurrently deleted during photo upload, the `addWishlistItemPhoto` transaction throws `404 NOT_FOUND` and the rollback deletes the uploaded GCS object cleanly.
- **Open Questions:** None — all limits, image normalization parameters, auth-gating rules, cleanup paths, and UX flows are locked in [spec.md](spec.md) §7.
