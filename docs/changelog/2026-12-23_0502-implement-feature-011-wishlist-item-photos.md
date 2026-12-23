# 2026-12-23 05:02 UTC — Implement Feature 011: Wishlist Item Photos & Full-Screen Gallery

## What Changed

- **Shared Contracts, Constants & i18n (`@ssanta/shared`):**
  - Added wishlist photo constants (`MAX_WISHLIST_ITEM_PHOTOS = 10`, `MAX_WISHLIST_PHOTO_UPLOAD_BYTES = 10 MiB`, `WISHLIST_PHOTO_MAX_INPUT_PIXELS = 25_000_000`, `WISHLIST_PHOTO_MAX_DIMENSION_PX = 1600`, `WISHLIST_PHOTO_OUTPUT_WEBP_QUALITY = 80`, `60 / 10 min` rate limit, canonical lowercase UUIDv4 pattern).
  - Extended `WishlistItemSchema` with `photos` (`{ id, width, height }[]`, max 10), extended `WishlistItemInputSchema` with optional unique `photoIds`, added `UploadWishlistItemPhotoResponseSchema`, `DeleteWishlistItemPhotoResponseSchema`, `buildWishlistPhotoApiPath`, and all 19 `wishlists.*` + 7 `errors.wishlistPhoto*` keys in both `en.json` and `ru.json`.
- **Backend WebP Pipeline, Auth-Gated Photo Serving & Lifecycle Cleanup (`@ssanta/backend`):**
  - Generalized `ObjectStorage` / `GcsObjectStorage` / `InMemoryObjectStorage` with a scoped `wishlist-photos/` `deletePrefix` safety guard (rejecting empty, `'avatars/'`, bare `'wishlist-photos/'`, leading `'/'`, missing trailing `'/'`, `'..'`, and `'//'`), reusing the existing private `FIREBASE_STORAGE_BUCKET` GCS bucket with zero new billing/IAM resources.
  - Added `SharpWishlistPhotoProcessor` (`sharp.cache(false)`, `sharp.concurrency(1)`, `animated: false`, `limitInputPixels: 25_000_000`, EXIF `.rotate()`, `fit: 'inside'`, `withoutEnlargement: true`, `1600px` long edge, WebP quality `80`, metadata stripped).
  - Added `POST /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos` (isolated binary sub-scope, 5 ordered pre-buffering gates, lightweight pre-check before decoding, upload-first + atomic Firestore tx + compensating GCS rollback + 15-min `wishlistDigests` debounce), `DELETE .../photos/:photoId`, and strictly auth-gated `GET /api/v1/groups/:groupId/wishlists/:ownerUid/photos/:photoId` (`Cache-Control: private, no-store`, `CSP: default-src 'none'; sandbox`, enforcing exact `GET /wishlists` `SANTA_ONLY` secrecy with zero Admin bypass).
  - Wired post-commit GCS cleanup across `PUT /wishlists/me` (dropped photos/items/last-item deletion), `DELETE .../photos/:photoId`, `leaveGroup`, `removeMember`, and `deleteGroup` (while preserving Admin opt-out drafts privately), plus Pino field & URL redaction.
- **Web Multi-Photo Upload, Authenticated Thumbnails & Full-Screen Gallery (`@ssanta/web`):**
  - Added `authenticatedBlobRequest`, `wishlist-qa-client` photo endpoints, session-scoped `WishlistPhotoCache` (monotonic generation + per-key cancellation + revocation on sign-out, UID switch, security-context change, and unmount), `useWishlistPhotoUrl`, and batch-locked `useGroupWishlists.saveWishlistWithPhotoUploads`.
  - Added `WishlistItemPhotoPicker` inside `WishlistItemEditor` (multi-file validation, `N / 10` counter, local previews, upload progress, and `retryRevision` partial-failure recovery for both Add and Edit flows).
  - Added `WishlistPhotoThumbnails` in `WishlistItemList` (rendered on both `MyWishlistCard` and `GroupWishlistsCard`) and accessible portal-rendered `WishlistPhotoGalleryModal` (focus trap/restore, body scroll lock/restore, Prev/Next buttons, keyboard `ArrowLeft`/`ArrowRight`/`Escape`, single-finger touch swipe ignoring multi-touch pinch-zoom, thumbnail strip, and Unicode-safe WebP **Save / Download**).

## Why

- Gift ideas are often much easier to communicate visually than with text or fragile external links.
- Server-side WebP normalization keeps Cloud Storage footprint lean while preserving visual fidelity, strict auth-gated blob serving preserves `SANTA_ONLY` secrecy across visibility flips and re-draws, and the portal-rendered full-screen gallery with Save lets gift givers inspect and keep reference photos effortlessly on desktop and mobile.
