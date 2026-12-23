# Feature Specification: 011 — Wishlist Item Photos & Full-Screen Gallery

- **Status:** Implemented
- **Related Product Requirements:** `PR-6`, `PR-8`, `A-2`, `A-6`, `A-7`, `A-12`, `A-16` (from [docs/product/requirements.md](../../product/requirements.md))
- **Target Milestone:** `M7` *(Post-v1 Enhancement)*
- **Technical Plan:** [plan.md](plan.md)

## 1. Problem Statement & User Value

Today in **Secret Santa (`ssanta`)**, participants describe wishlist items using only text fields (`title`, `notes`, `approxPrice`, `currency`) and an optional external store URL (`url`). Many great gift ideas — handmade crafts, specific colorways, book covers, board games, clothing styles, vintage pieces, or items from local shops without stable product links — are far easier to convey with real photos than with text alone, and external store links frequently break, geo-block, or show the wrong variant.

Feature `011` adds **privacy-first wishlist item photos and a full-screen lightbox gallery** without introducing any third-party image CDN, tracking scripts, new Cloud Storage buckets, or weakening `SANTA_ONLY` secrecy:

1. **Up to 10 Compressed WebP Photos per Wishlist Item (`POST` / `DELETE`):** Participants attach up to **10 photos** (`MAX_WISHLIST_ITEM_PHOTOS = 10`) to any item in their per-group wishlist (in both Add and Edit flows). The backend validates real decoded image bytes (never trusting client `Content-Type`), rejects pixel bombs and unsafe formats (SVG, GIF, HTML, polyglots), applies EXIF auto-orientation, aspect-ratio-preserving downscales to at most **`1600px`** on the long edge (`withoutEnlargement: true`), encodes to well-compressed static **WebP** (`quality: 80`, `~60–180 KB`), strips **all** EXIF/GPS/ICC camera metadata, and stores the binary in the existing private Cloud Storage bucket (`FIREBASE_STORAGE_BUCKET`) under `wishlist-photos/{groupId}/{ownerUid}/{photoId}.webp`.
2. **Strictly Auth-Gated, Secrecy-Aware Photo Serving (`GET`):** Unlike public profile avatars, wishlist photos are **never publicly readable**. Every photo fetch flows through `GET /api/v1/groups/:groupId/wishlists/:ownerUid/photos/:photoId` with Firebase Auth + verified email and enforces the **exact** visibility and active-draw authorization matrix as `GET /api/v1/groups/:groupId/wishlists` (with `Cache-Control: private, no-store` and sandboxed CSP). Non-Santa group Admins get **zero** special access to `SANTA_ONLY` photos — even after disclosing the match graph — and access revokes immediately on visibility flip, Re-Draw, `REDRAW_REQUIRED`, Admin opt-out, or member removal.
3. **Inline Thumbnails & Full-Screen Lightbox Gallery With Save:** Wishlist items in `MyWishlistCard` and `GroupWishlistsCard` (including the assigned giftee's pinned wishlist) display a compact thumbnail strip loaded via an in-memory authenticated blob cache. Clicking any thumbnail opens an accessible **full-screen gallery modal** supporting Next/Previous navigation (buttons, keyboard arrows, and mobile touch swipe), `X / Y` counter, thumbnail strip, and one-tap **Save / Download** saving the WebP image cleanly to the user's device.

## 2. User Stories

- As a **participating group member**, I want to attach up to 10 photos to each wishlist item from my phone or computer — and remove or reorder kept photos when editing — so my Secret Santa knows the exact item, color, or style I want.
- As an **assigned Secret Santa**, I want to view photo thumbnails on my giftee's wishlist (including their private `SANTA_ONLY` wishlist), open any photo in a full-screen gallery with swipe/keyboard navigation, and save a photo to my device for reference while shopping in a store.
- As a **privacy-conscious participant with a `SANTA_ONLY` wishlist**, I want my wishlist photos to be stripped of EXIF/GPS metadata, strictly auth-gated by the server, hidden from other members and non-Santa Admins (even after match-graph disclosure), and revoked immediately if I switch visibility, leave the group, or a Re-Draw happens.
- As a **group member browsing shared (`EVERYONE`) wishlists**, I want crisp, fast-loading photo previews and full-screen viewing across mobile and desktop viewports with zero third-party trackers or broken external links.

## 3. Functional Requirements & Acceptance Criteria

- [ ] **AC-1 (Shared Contracts, Constants & URL Helper — `@ssanta/shared`):**
  - `shared/src/domain/constants.ts` defines named constants (zero magic numbers):
    - `MAX_WISHLIST_ITEM_PHOTOS = 10`
    - `WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const` (and `WishlistPhotoAllowedContentType` type)
    - `MAX_WISHLIST_PHOTO_UPLOAD_BYTES = 10 * 1024 * 1024` (`10_485_760`, 10 MiB)
    - `WISHLIST_PHOTO_MAX_INPUT_PIXELS = 25_000_000` (25 MP)
    - `WISHLIST_PHOTO_MAX_DIMENSION_PX = 1600` (max long edge in pixels)
    - `WISHLIST_PHOTO_OUTPUT_WEBP_QUALITY = 80`
    - `WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_MAX = 60`
    - `WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_WINDOW_MS = 600_000` (10 minutes)
    - `WISHLIST_PHOTO_ID_UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/`
  - `shared/src/contracts/wishlist.ts` defines and exports:
    - `WishlistPhotoIdSchema`: strict **untrimmed** canonical lowercase UUIDv4 (`z.string().regex(WISHLIST_PHOTO_ID_UUID_V4_PATTERN)`).
    - `WishlistItemPhotoSchema` (`.strict()`): `{ id: WishlistPhotoIdSchema, width: PositiveInt (1..WISHLIST_PHOTO_MAX_DIMENSION_PX), height: PositiveInt (1..WISHLIST_PHOTO_MAX_DIMENSION_PX) }`. Internal `storagePath` is **never** part of this DTO.
    - `buildWishlistPhotoApiPath(groupId: string, ownerUid: string, photoId: string): string` returning `${GROUPS_ENDPOINT_PATH}/${encodeURIComponent(groupId)}/wishlists/${encodeURIComponent(ownerUid)}/photos/${encodeURIComponent(photoId)}`.
    - `WishlistItemSchema` gains `photos: z.array(WishlistItemPhotoSchema).max(MAX_WISHLIST_ITEM_PHOTOS)` (legacy Firestore item maps lacking `photos` default cleanly to `[]` at read time so every serialized `WishlistItem` always carries `photos: WishlistItemPhoto[]`).
    - `WishlistItemInputSchema` gains optional `photoIds?: WishlistPhotoId[]` (`max(MAX_WISHLIST_ITEM_PHOTOS, 'errors.wishlistPhotoLimitReached')`, with duplicate ID rejection via `superRefine` -> `'errors.wishlistPhotoDuplicateId'`).
    - `UploadWishlistItemPhotoResponseSchema` (`.strict()`): `{ photo: WishlistItemPhotoSchema, wishlist: OwnWishlistSchema }`.
    - `DeleteWishlistItemPhotoResponseSchema` (`.strict()`): `{ wishlist: OwnWishlistSchema }`.
  - `OtherWishlistSchema` (returned by `GET /api/v1/groups/:groupId/wishlists` including the assigned giftee's wishlist with `isAssignedGiftee: true`) and `OwnWishlistSchema` automatically include `items[].photos` via shared `WishlistItemSchema`. *(Note: `MyAssignmentResponseSchema` on `GET /api/v1/groups/:groupId/my-assignment` carries only `gifteeWishlistSummary: { itemCount, visibility, updatedAt } | null` without an `items` array; the assigned giftee's full items and photos are delivered via `GET /api/v1/groups/:groupId/wishlists` and rendered in `GroupWishlistsCard`.)*

- [ ] **AC-2 (`PUT /api/v1/groups/:groupId/wishlists/me` Photo Retention, Reordering & Cleanup Semantics):**
  - For each incoming item in `PutMyWishlistRequest.items`:
    - **Existing item (`id` matches an existing stored item) + `photoIds` omitted (`undefined`):** preserves all existing `photos` on that item in their current order.
    - **Existing item + `photoIds` provided:** retains strictly the matching existing photos **belonging to that specific item** in the exact requested order. If any `photoId` in `photoIds` does not belong to that existing item (including a `photoId` from a different item or an unknown UUID), rejects the entire transaction with **`400 VALIDATION_ERROR`** (`messageKey: 'errors.wishlistPhotoNotFound'`).
    - **New item (`id` omitted or unrecognized) + non-empty `photoIds` (`photoIds.length > 0`):** rejects with **`400 VALIDATION_ERROR`** (`messageKey: 'errors.wishlistPhotoNotFound'`). Omitting `photoIds` or passing `photoIds: []` creates the new item with `photos: []`.
  - Removing or reordering photos via `photoIds` updates that item's `updatedAt` and counts as an item content change for scheduling/extending the 15-minute `wishlistDigests` debounce when `group.status === 'DRAWN'`.
  - **Best-Effort Post-Commit GCS Cleanup:** Any stored photos dropped by `photoIds`, attached to deleted items, or attached to a wishlist deleted when removing the final item (`items: []`) are collected inside the transaction and best-effort deleted from Cloud Storage **after** Firestore commits without failing the `200 OK` response.

- [ ] **AC-3 (Wishlist Item Photo Upload — `POST /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos`):**
  - Enforces **5 ordered pre-buffering gates** inside an isolated Fastify route sub-scope (raw binary buffer parser capped at `MAX_WISHLIST_PHOTO_UPLOAD_BYTES = 10 MiB`, leaving all JSON routes on the default `1 MiB` parser) so rejected requests never buffer `10 MiB` or burn rate-limit quota:
    1. **`onRequest` Authentication + Email Verification:** Valid Firebase Auth ID token (`401 UNAUTHENTICATED`) **and** `email_verified === true` (`403 EMAIL_NOT_VERIFIED`).
    2. **`preParsing` Storage Availability:** If `FIREBASE_STORAGE_BUCKET` (or injected `ObjectStorage`) is not configured, fails closed with **`503`** (`code: 'INTERNAL_ERROR'`, `messageKey: 'errors.wishlistPhotoStorageNotConfigured'`).
    3. **`preParsing` Explicit `Content-Type` Allowlist:** Strips optional `; parameters`, lowercases base media type, and requires strictly `image/jpeg`, `image/png`, or `image/webp`. Missing, empty, malformed, or unsupported types (`image/svg+xml`, `image/gif`, `application/json`, `multipart/form-data`, `text/html`) return **`415 UNSUPPORTED_MEDIA_TYPE`** (`messageKey: 'errors.wishlistPhotoUnsupportedType'`).
    4. **`preParsing` Explicit `Content-Length` Ceiling:** If `Content-Length > MAX_WISHLIST_PHOTO_UPLOAD_BYTES` (`10 MiB`), rejects immediately with **`413 PAYLOAD_TOO_LARGE`** (`messageKey: 'errors.wishlistPhotoTooLarge'`). Chunked bodies without `Content-Length` remain bounded at `10 MiB` by the route-scoped parser.
    5. **`preParsing` Per-UID Rate Limit:** Consumes 1 token from the per-UID sliding window of **`60` uploads per `10` minutes** (`WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_MAX = 60`, `WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_WINDOW_MS = 600_000`), returning **`429 RATE_LIMITED`** with `Retry-After` and `details.retryAfterSeconds` when exceeded.
  - Validates path params (`groupId`, `itemId` via `FirestoreDocIdSchema`) and checks defense-in-depth `Buffer.isBuffer(request.body)` (`400 VALIDATION_ERROR`, `errors.wishlistPhotoInvalidImage`).
  - Runs a lightweight pre-check verifying group exists (`404`), caller is a participating member (`403`), group is not `ARCHIVED` (`409 GROUP_ARCHIVED`), caller's wishlist and target `itemId` exist (`404 NOT_FOUND`), and `item.photos.length < MAX_WISHLIST_ITEM_PHOTOS` (`400 VALIDATION_ERROR`, `errors.wishlistPhotoLimitReached`) **before** empty-buffer validation, invoking `sharp`, or writing to Cloud Storage.
  - Processes raw bytes via `SharpWishlistPhotoProcessor` (`sharp.cache(false)`, `sharp.concurrency(1)`, `limitInputPixels: WISHLIST_PHOTO_MAX_INPUT_PIXELS`, `animated: false`):
    - Rejects empty (`0`-byte), corrupt/truncated, spoofed-MIME, SVG, GIF, HTML, polyglot, or `> 25 MP` pixel-bomb inputs with **`400 VALIDATION_ERROR`** (`messageKey: 'errors.wishlistPhotoInvalidImage'`).
    - Applies EXIF auto-orientation (`.rotate()`), aspect-ratio-preserving downscale (`fit: 'inside'`, `withoutEnlargement: true`, max long edge `1600px`), static WebP encoding (`quality: 80`), strips **all** EXIF/GPS/ICC metadata, and captures final `{ width, height }`.
  - Mints a fresh lowercase UUIDv4 `photoId`, computes private storage path `wishlist-photos/{groupId}/{ownerUid}/{photoId}.webp`, **uploads to GCS first**, then runs an **atomic Firestore transaction** re-verifying group non-archived, participating membership, item existence, and `item.photos.length < 10`, appending the photo metadata, updating `item.updatedAt` & `wishlist.updatedAt`, and queueing/extending the 15-minute `wishlistDigests` debounce when `group.status === 'DRAWN'`.
  - **Compensating Rollback:** If the Firestore transaction fails (e.g., concurrent 10-photo race, item removed mid-upload, group archived mid-upload, or Firestore error), best-effort deletes the newly uploaded GCS object before propagating the error.
  - Returns **`201 Created`** (`Cache-Control: private, no-store`; `4xx`/`5xx` error responses emit `Cache-Control: no-store` via `sendMappedHttpError`) `{ photo, wishlist }` — **never** exposing internal `storagePath`.

- [ ] **AC-4 (Wishlist Item Photo Delete — `DELETE /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos/:photoId`):**
  - Requires Authenticated + Email-Verified participating member (`401`, `403`).
  - Validates `groupId` & `itemId` via `FirestoreDocIdSchema` (`400 VALIDATION_ERROR` on invalid); validates `photoId` via untrimmed `WishlistPhotoIdSchema.safeParse(...)` (`404 NOT_FOUND` on invalid — never leaking existence).
  - Runs an atomic Firestore transaction verifying group exists (`404`), caller is a participating member (`403`), group is not `ARCHIVED` (`409 GROUP_ARCHIVED`), wishlist, `itemId`, and `photoId` exist on that item (`404 NOT_FOUND`), removes the photo from `item.photos`, updates `item.updatedAt` & `wishlist.updatedAt`, and queues/extends the 15-minute `wishlistDigests` debounce when `group.status === 'DRAWN'`.
  - Post-commit: best-effort deletes `storagePath` from Cloud Storage without failing the response.
  - Returns **`200 OK`** (`Cache-Control: private, no-store`; `4xx`/`5xx` error responses emit `Cache-Control: no-store` via `sendMappedHttpError`) `{ wishlist }`.

- [ ] **AC-5 (Auth-Gated Wishlist Photo Serving — `GET /api/v1/groups/:groupId/wishlists/:ownerUid/photos/:photoId`):**
  - Requires Authenticated + Email-Verified caller (`401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`).
  - Validates `groupId` & `ownerUid` via `FirestoreDocIdSchema` (`400 VALIDATION_ERROR` on invalid); validates `photoId` via untrimmed `WishlistPhotoIdSchema.safeParse(...)` (immediately returning `404 NOT_FOUND` with `Cache-Control: no-store` on invalid — never leaking existence — without touching Firestore or GCS).
  - Enforces the **exact** authorization matrix of `GET /api/v1/groups/:groupId/wishlists`:
    - Group missing -> `404 NOT_FOUND`.
    - Caller is not a current member of `groupId` -> `403 FORBIDDEN`.
    - Target owner not a member, OR `owner.isParticipating === false`, OR wishlist missing/empty (`items.length === 0`), OR `photoId` not present on any item in `owner`'s wishlist -> `404 NOT_FOUND`.
    - `callerUid === ownerUid` (while `caller.isParticipating === true`) -> allowed (all group statuses, including `ARCHIVED`).
    - `visibility === 'EVERYONE'` (and `owner.isParticipating === true`) -> allowed for any current group member (all group statuses, including `ARCHIVED`).
    - `visibility === 'SANTA_ONLY'` (and `owner.isParticipating === true`) -> allowed **STRICTLY ONLY** when `caller.isParticipating === true` AND group is effectively `DRAWN` (`status === 'DRAWN'` or `status === 'ARCHIVED' && preArchiveStatus === 'DRAWN'`) AND `activeDrawId !== null` AND `draws/{activeDrawId}.status === 'ACTIVE'` AND `draws/{activeDrawId}/assignments/{callerUid}.receiverUid === ownerUid`. Non-Santa Admins (even after `POST /draw/disclose`), other members, pre-draw callers, and callers during `REDRAW_REQUIRED` all receive **`404 NOT_FOUND`**.
  - If `ObjectStorage` is unconfigured or the GCS object is missing -> `404 NOT_FOUND` (`Cache-Control: no-store`).
  - On hit, returns **`200 OK`** raw `image/webp` bytes with mandatory headers:
    - `Content-Type: image/webp`
    - `Cache-Control: private, no-store`
    - `Content-Security-Policy: default-src 'none'; sandbox`
    - `X-Content-Type-Options: nosniff`
    - `Referrer-Policy: no-referrer`

- [ ] **AC-6 (Complete Lifecycle GCS Cleanup Across All Deletion Paths):**
  - All GCS cleanups run best-effort **after** Firestore commits (never failing the committed HTTP response, logging strictly `{ errorName }` on cleanup failure):
    1. `PUT /wishlists/me`: deletes dropped photos (via `photoIds`), photos from removed items, and all wishlist photos when removing the final item (`items: []`) deletes `wishlists/{uid}`.
    2. `DELETE /wishlists/me/items/:itemId/photos/:photoId`: deletes the removed photo object.
    3. `POST /groups/:groupId/leave` & `DELETE /groups/:groupId/members/:memberUid`: deletes prefix `wishlist-photos/{groupId}/{memberUid}/`.
    4. `DELETE /groups/:groupId`: deletes prefix `wishlist-photos/{groupId}/`.
    5. `PATCH /groups/:groupId/admin-participation` (Admin opt-out): **preserves** both `wishlists/{adminUid}` AND all its GCS photos privately (zero deletion), hiding them until the Admin opts back in.

- [ ] **AC-7 (Web Multi-Photo Editor, Authenticated Thumbnail Strip & Full-Screen Gallery With Save):**
  - **`WishlistItemEditor` (Add & Edit modes):**
    - Multi-file picker (`accept="image/jpeg,image/png,image/webp"`, `multiple`) with `min-h-12` mobile touch target and reset of `input.value = ''` after selection.
    - Client-side validation rejects non-allowlisted MIME types, empty (`0`-byte) files, files `> 10 MiB`, and selections exceeding `10` total photos per item, displaying localized inline alerts (`role="alert"`).
    - Shows `N / 10` counter, localized hint (`JPEG, PNG, or WebP, up to 10 MB each, max 10 photos`), and thumbnail grid of kept existing + pending local photos with accessible `×` remove buttons.
    - On submit: saves item via `PUT /wishlists/me` (passing `photoIds` for kept existing photos on edits; preserving untouched sibling items' photos), then uploads pending local files sequentially via `POST .../photos` with live progress (`"Uploading photo {{current}} of {{total}}..."`).
    - **Partial failure recovery:** If photo upload `k` of `Y` fails, the saved item and already-uploaded photos `1..k-1` remain persisted; the editor stays open in **Edit mode** for that item, keeps already-uploaded photos as existing photos, retains strictly the failed + remaining local files (`k..Y`) for retry/removal, and displays a localized inline error alert.
  - **`WishlistItemList` Thumbnails (in `MyWishlistCard` and `GroupWishlistsCard`):**
    - Renders a responsive thumbnail strip below each item that has `photos.length > 0`, fetching images via authenticated `fetch` -> `Blob` -> `URL.createObjectURL` managed by an in-memory session-scoped blob cache (deduplicating in-flight requests and revoking object URLs cleanly on sign-out, account switch, and cache clear).
    - Clicking or pressing Enter/Space on any thumbnail opens `WishlistPhotoGalleryModal` focused on that photo.
  - **`WishlistPhotoGalleryModal` (Full-Screen Accessible Lightbox):**
    - Accessible modal (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`, focus trap, focus restoration to triggering thumbnail on close, body scroll lock).
    - Displays item title, `X / Y` photo counter, full-screen aspect-ratio-preserving WebP image, Prev/Next buttons (disabled at boundaries `0` and `length - 1`), keyboard navigation (`Escape` close, `ArrowLeft` / `ArrowRight`), mobile horizontal touch swipe navigation, interactive thumbnail strip when `photos.length > 1`, Close button, and **Save / Download** button saving the authenticated WebP blob as `<sanitized-title>-photo-<N>.webp`.
    - Works seamlessly across compact mobile (`< 600px`), medium (`600px–839px`), and expanded desktop (`>= 840px`) viewports in both `en` and `ru`.

## 4. UX & Interaction States

- **Default / Loaded State:**
  - **Item Cards (`MyWishlistCard` & `GroupWishlistsCard`):** Items with `photos.length === 0` look identical to today (zero extra empty space). Items with `1..10` photos display a tidy wrapped strip of rounded `64×64` (`h-16 w-16`), `medium: 80×80` (`medium:h-20 medium:w-20`) thumbnails (`object-cover`, subtle border, hover/focus ring) beneath the item details and optional link.
  - **Item Editor (`WishlistItemEditor`):** Below the price/currency row sits a dedicated **Photos** section showing the `N / 10` counter, **"Add photos"** button (`min-h-12`), format/size helper text, and thumbnail preview grid (existing + pending local previews) with clearly labeled `×` remove buttons. When `totalPhotos === 10`, the **"Add photos"** button is disabled and shows the localized limit hint.
  - **Full-Screen Gallery (`WishlistPhotoGalleryModal`):** Dark translucent backdrop (`bg-stone-950/92`) with high-contrast controls: top header bar (item title, `1 / 4` pill, **Save** button, **Close** button), centered full-bleed stage (`object-contain`, Prev/Next overlay controls on desktop and compact tap buttons on mobile), and bottom thumbnail strip when `photos.length > 1`.
- **Loading State:**
  - **Thumbnail loading:** Individual thumbnails render a soft pulse skeleton placeholder until their authenticated blob resolves (never blocking text rendering of the wishlist).
  - **Item save & sequential photo upload:** Submit, Cancel, Add photos, and `×` remove controls are disabled while in flight; the primary button shows `"Saving..."` during `PUT /wishlists/me`, then switches to live upload progress `"Uploading photo X of Y..."` (`role="status"`, `aria-live="polite"`) while each pending file uploads.
  - **Gallery photo loading:** Shows a centered localized loading indicator while the selected photo blob finishes loading; **Save** button is disabled until the active blob is loaded.
- **Empty State:**
  - Item with zero photos in `WishlistItemList`: omits the thumbnail strip completely.
  - Editor with zero photos attached: displays only the **"Add photos"** button, `0 / 10` counter, and format/size hint (zero empty grid clutter).
- **Error State:**
  - **Client-side picker validation error:** Displays an inline `role="alert"` message inside the editor's Photos section (`errors.wishlistPhotoTooLarge`, `errors.wishlistPhotoUnsupportedType`, `errors.wishlistPhotoInvalidImage`, `errors.wishlistPhotoLimitReached`) while preserving all already-attached photos and form text fields.
  - **Partial upload failure:** Keeps the editor open in Edit mode on the saved item, displays an inline `role="alert"` banner with the specific localized API error key (or generic partial-failure notice), retains already-uploaded photos cleanly, and keeps only the failed/remaining local files queued so the user can retry or drop the bad file without losing text edits or re-uploading succeeded photos.
  - **Individual thumbnail or gallery load error:** Displays a crisp broken-photo fallback tile inside the thumbnail/stage with localized accessible text and a retry button in the gallery — never crashing the card or exposing raw URLs or tokens.
- **Edge Cases:**
  - **Archived group (`status === 'ARCHIVED'`):** Editing/adding/deleting photos is disabled (`409 GROUP_ARCHIVED` server-side), while authorized members can still view thumbnails, open the full-screen gallery, and save photos in read-only mode.
  - **Non-participating Admin (`isParticipating === false`):** Can view/gallery/save photos on `EVERYONE` wishlists; cannot view `SANTA_ONLY` photos (`404 NOT_FOUND`) and cannot upload/delete personal wishlist photos (`403 FORBIDDEN`). If a participating Admin added photos and later opts out, their wishlist & photos are preserved privately and reappear automatically if they opt back in.
  - **Visibility toggled `EVERYONE` -> `SANTA_ONLY` while another member has the page open:** Subsequent authenticated photo fetches immediately return `404 NOT_FOUND`; group wishlist reload strips the wishlist completely.
  - **Switching groups or signing out mid-upload / while gallery is open:** `isSaveLive` / `saveSecurityKey` guards discard stale upload responses; gallery closes cleanly on group change/unmount; signing out or switching accounts immediately revokes all cached `blob:` object URLs.
  - **Mobile iOS Safari HEIC photos:** Declaring `accept="image/jpeg,image/png,image/webp"` prompts iOS Safari to transcode HEIC camera roll photos to JPEG automatically before handing the `File` to the browser.
  - **Narrow mobile viewport (`< 600px`):** Editor thumbnail grid wraps cleanly (`grid-cols-3` / `flex-wrap`), gallery header wraps/truncates long item titles without overflowing, all interactive buttons meet `>= 48px` (`min-h-12`) touch targets, and horizontal swipe navigates between photos smoothly.

## 5. Privacy & Security Requirements

- **Assignment Secrecy (`PR-3`, `PR-6`):**
  - `GET /api/v1/groups/:groupId/wishlists/:ownerUid/photos/:photoId` never discloses who is buying for whom. For `SANTA_ONLY` wishlists, only the owner and their active-round assigned Secret Santa receive `200 OK`; every other group member — **including the Group Admin, even after `POST /api/v1/groups/:groupId/draw/disclose`** — receives **`404 NOT_FOUND`**, matching non-existent photo IDs identically so photo existence cannot be probed.
- **Admin Match-Graph Access Control:** Unaffected; match-graph disclosure never grants access to `SANTA_ONLY` wishlists or their photos.
- **Anonymity Guarantees (`PR-6`, `PR-7`):**
  - Wishlist photos belong exclusively to wishlist items (not Q&A threads) and never expose any Secret Santa identity.
  - All `200`/`201` photo responses (`POST`, `DELETE`, and `GET`) emit **`Cache-Control: private, no-store`** (while `4xx`/`5xx` error responses emit `Cache-Control: no-store` via `sendMappedHttpError`), preventing Firebase Hosting CDN, shared proxies, or browser disk caches from retaining private `SANTA_ONLY` images or photo metadata after access is revoked.
- **Image Privacy, Metadata Stripping & Private GCS Boundary:**
  - Every uploaded photo is decoded and re-encoded server-side as static WebP via `sharp` (without `.keepMetadata()`), stripping **all** EXIF camera make/model, GPS coordinates, timestamps, ICC profiles, and embedded thumbnails.
  - Reuses the existing private GCS bucket (`FIREBASE_STORAGE_BUCKET`) with **uniform bucket-level access** and **public access prevention enforced** (`roles/storage.objectAdmin` granted strictly to `ssanta-backend-sa`). Direct unauthenticated GCS URLs remain blocked; `web/` never bundles Firebase Client Storage SDK.
  - Internal `storagePath` (`wishlist-photos/{groupId}/{ownerUid}/{photoId}.webp`) is persisted strictly inside Firestore `wishlists/{uid}.items[].photos[]` and is **never** returned in any API DTO.
  - Serving responses always emit `Content-Security-Policy: default-src 'none'; sandbox`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
- **Upload Hardening (Anti-XSS / Anti-DoS / Anti-Polyglot):**
  - Enforces strict 5-step pre-buffering gates (`onRequest` auth+verified `401`/`403` -> `preParsing` storage configured `503` -> `preParsing` `Content-Type` allowlist `415` -> `preParsing` `Content-Length <= 10 MiB` `413` -> `preParsing` per-UID `60/10m` rate limit `429` + `Retry-After`) before buffering raw bytes.
  - `SharpWishlistPhotoProcessor` enforces `sharp.cache(false)`, `sharp.concurrency(1)`, `animated: false`, `limitInputPixels: 25_000_000`, and real decoded format allowlist (`jpeg`, `png`, `webp`) — blocking SVG, GIF, HTML, polyglots, and PNG decompression bombs on 512 MiB Cloud Run.
- **Logging & Error Redaction:**
  - Adds `'storagePath'`, `'photoStoragePath'`, `'photo'`, `'photos'`, `'photoIds'` to Pino's `SENSITIVE_LOG_FIELDS`.
  - Extends `redactRequestUrl` in `backend/src/config/logger.ts` to redact `GET /api/v1/groups/:groupId/wishlists/:ownerUid/photos/:photoId` (masking `:ownerUid` and `:photoId`), `DELETE /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos/:photoId` (masking `:itemId` and `:photoId`), and `POST /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos` (masking `:itemId` without appending a phantom segment) so owner UIDs, item IDs, and photo IDs never appear in request logs.
  - Zero raw image bytes, `storagePath` values, PII, or assignment pairs are ever written to logs or error payloads.
- **Ad-Free & Tracking-Free Compliance:** Zero third-party image CDNs, analytics SDKs, ad networks, or tracking pixels are introduced.

## 6. Internationalization (i18n) & Notifications Impact

- **User-Facing Strings (`shared/src/i18n/locales/{en,ru}.json` — zero hardcoded UI copy):**
  - New `wishlists.*` keys (both `en` and `ru`):
    - `wishlists.photosLabel` (`"Photos (optional)"` / `"Фотографии (необязательно)"`)
    - `wishlists.photosAddButton` (`"Add photos"` / `"Добавить фото"`)
    - `wishlists.photosCount` (`"{{count}} / {{max}} photos"` / `"Фото: {{count}} из {{max}}"`)
    - `wishlists.photosUploadHint` (`"JPEG, PNG, or WebP, up to 10 MB each (max 10 photos)."` / `"JPEG, PNG или WebP, до 10 МБ каждое (макс. 10 фото)."`)
    - `wishlists.photosLimitReached` (`"Maximum of {{max}} photos reached for this item."` / `"Достигнут лимит фотографий для этой идеи ({{max}})."`)
    - `wishlists.photosUploadingProgress` (`"Uploading photo {{current}} of {{total}}..."` / `"Загрузка фото {{current}} из {{total}}..."`)
    - `wishlists.photoRemoveAriaLabel` (`"Remove photo {{index}}"` / `"Удалить фото {{index}}"`)
    - `wishlists.photoOpenGalleryAriaLabel` (`"Open photo {{index}} of {{total}} for {{title}}"` / `"Открыть фото {{index}} из {{total}} для «{{title}}»"`)
    - `wishlists.photoThumbAlt` (`"Photo {{index}} of {{title}}"` / `"Фото {{index}} — {{title}}"`)
    - `wishlists.photoLoadError` (`"Could not load photo."` / `"Не удалось загрузить фото."`)
    - `wishlists.photoPartialUploadNotice` (`"Item saved, but some photos could not be uploaded. Review the remaining photos and try again."` / `"Идея сохранена, но часть фото не удалось загрузить. Проверьте оставшиеся фото и попробуйте снова."`)
    - `wishlists.galleryDialogAriaLabel` (`"Photo gallery for {{title}}"` / `"Галерея фото: {{title}}"`)
    - `wishlists.galleryCounter` (`"{{current}} / {{total}}"` / `"{{current}} / {{total}}"`)
    - `wishlists.galleryPrevButton` (`"Previous photo"` / `"Предыдущее фото"`)
    - `wishlists.galleryNextButton` (`"Next photo"` / `"Следующее фото"`)
    - `wishlists.gallerySaveButton` (`"Save photo"` / `"Сохранить"`)
    - `wishlists.galleryCloseButton` (`"Close gallery"` / `"Закрыть"`)
    - `wishlists.galleryThumbnailAriaLabel` (`"View photo {{index}}"` / `"Показать фото {{index}}"`)
    - `wishlists.galleryLoading` (`"Loading photo..."` / `"Загрузка фото..."`)
  - New `errors.*` keys (both `en` and `ru`):
    - `errors.wishlistPhotoTooLarge` (`"Each photo must be 10 MB or smaller."` / `"Размер каждого фото не должен превышать 10 МБ."`)
    - `errors.wishlistPhotoUnsupportedType` (`"Please choose JPEG, PNG, or WebP photos."` / `"Выберите фотографии в формате JPEG, PNG или WebP."`)
    - `errors.wishlistPhotoInvalidImage` (`"This image could not be processed. Please choose a valid JPEG, PNG, or WebP photo."` / `"Не удалось обработать изображение. Выберите корректное фото в формате JPEG, PNG или WebP."`)
    - `errors.wishlistPhotoLimitReached` (`"Each wishlist item can have at most 10 photos."` / `"К одной идее подарка можно прикрепить не более 10 фото."`)
    - `errors.wishlistPhotoNotFound` (`"One or more referenced item photos could not be found."` / `"Одно или несколько указанных фото не найдены."`)
    - `errors.wishlistPhotoDuplicateId` (`"Duplicate photo identifiers are not allowed on the same item."` / `"Дублирующиеся идентификаторы фото в одной идее не допускаются."`)
    - `errors.wishlistPhotoStorageNotConfigured` (`"Wishlist photo uploads are temporarily unavailable."` / `"Загрузка фото для вишлиста временно недоступна."`)
- **Email Notifications (`backend/`):**
  - No new email template or `NotificationKind` is required.
  - Uploading a photo (`POST .../photos`), deleting a photo (`DELETE .../photos/:photoId`), or removing/reordering photos via `PUT /wishlists/me` in a `DRAWN` group participates in the existing 15-minute debounced `WISHLIST_UPDATED` digest (`wishlistDigests/{drawId}_{gifteeUid}`) — honoring the Secret Santa's `notificationPrefs.wishlistUpdates` and containing **zero** item titles, photo links, or private data.
- **Locale & Formatting:** No currency/date format changes; photo counts, upload progress, gallery counters, accessibility labels, and error alerts localize dynamically across `en` and `ru`.

## 7. Documented Assumptions & Rationale

- **Assumption 1 (`MAX_WISHLIST_ITEM_PHOTOS = 10`):** Each wishlist item may hold up to 10 photos.
  - *Rationale:* Explicitly requested by the user. At `50` items × `10` photos × ~130 bytes of metadata per photo (`~65 KB` worst case), the `wishlists/{uid}` Firestore document remains well below Cloud Firestore's 1 MiB document limit, while keeping per-item gallery browsing fast.
- **Assumption 2 (Accepted MIME Types `image/jpeg`, `image/png`, `image/webp`):** Only JPEG, PNG, and WebP are accepted server-side and declared in `<input type="file" accept="image/jpeg,image/png,image/webp">`.
  - *Rationale:* Matches Feature `008`'s proven security surface (blocking SVG XSS and multi-frame GIF bombs) while covering desktop and mobile browsers cleanly — iOS Safari automatically transcodes HEIC camera roll photos to JPEG when this `accept` list is declared.
- **Assumption 3 (10 MiB Raw Upload Cap & 25 MP Pixel-Bomb Ceiling):** `MAX_WISHLIST_PHOTO_UPLOAD_BYTES = 10 * 1024 * 1024` (10 MiB) and `WISHLIST_PHOTO_MAX_INPUT_PIXELS = 25_000_000` (25 MP).
  - *Rationale:* Modern smartphone photos are typically 3–8 MiB and 12–24 MP; 10 MiB / 25 MP accommodates them out of the box without client-side resizing while staying safely inside Cloud Run's 32 MiB request cap and 512 MiB memory budget (especially with `sharp.cache(false)` and `sharp.concurrency(1)`).
- **Assumption 4 (Server-Side `1600px` Long-Edge Static WebP at Quality `80`):** `sharp` EXIF-orients, downscales with `fit: 'inside'` and `withoutEnlargement: true` to `<= 1600px`, encodes static WebP (`quality: 80`, `animated: false`), and strips all EXIF/GPS/ICC metadata.
  - *Rationale:* Preserves natural portrait/landscape product proportions (unlike square-cropped avatars), keeps full-screen mobile/desktop viewing crisp at `~60–180 KB` per photo, never upscales small images, and eliminates EXIF/GPS privacy leaks.
- **Assumption 5 (Per-UID Rate Limit `60` Uploads per `10` Minutes & 25s Client Upload Timeout):** `WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_MAX = 60` per `600_000` ms and `WISHLIST_PHOTO_UPLOAD_TIMEOUT_MS = 25_000` ms.
  - *Rationale:* Allows a user to upload 10 photos across up to 6 items in a single sitting without tripping rate limits while protecting Cloud Run CPU and GCS quotas; 25s per photo tolerates slower mobile cellular uplinks for 5–10 MiB source files.
- **Assumption 6 (Reuse Existing Private GCS Bucket Under `wishlist-photos/{groupId}/{ownerUid}/{photoId}.webp`):** Wishlist photos share `FIREBASE_STORAGE_BUCKET` alongside `avatars/{avatarId}.webp`.
  - *Rationale:* Zero new bucket provisioning, zero IAM or billing changes, inherits uniform bucket-level access + public access prevention, and the hierarchical prefix enables O(1) bulk prefix cleanup on member removal (`wishlist-photos/{groupId}/{memberUid}/`) and group deletion (`wishlist-photos/{groupId}/`).
- **Assumption 7 (Strictly Auth-Gated Serving With `Cache-Control: private, no-store`):** Unlike public profile avatars (`GET /api/v1/avatars/:avatarId`), wishlist photos require Firebase Auth + verified email and emit `Cache-Control: private, no-store`.
  - *Rationale:* `SANTA_ONLY` wishlist photos are confidential and subject to immediate revocation on visibility toggle, Re-Draw, `REDRAW_REQUIRED`, opt-out, or removal. Using authenticated `fetch` -> in-memory `Blob` URLs guarantees zero CDN/shared-proxy leakage and instant server-side revocation.
- **Assumption 8 (Sequential Post-Save Photo Upload With Partial Failure Recovery):** In `WishlistItemEditor`, submitting first saves the item via `PUT /wishlists/me`, then uploads pending local files sequentially via `POST .../photos`.
  - *Rationale:* Reuses Fastify's raw binary parser (zero `@fastify/multipart` dependency), guarantees each photo targets a committed `itemId`, keeps Cloud Run peak memory bounded to one 10 MiB upload at a time per user, and provides crisp per-photo progress (`"Uploading photo X of Y..."`) with clean recovery if one file fails.
- **Assumption 9 (No Separate Thumbnail Variant in v1):** A single `<= 1600px` WebP (`~60–180 KB`) serves both item thumbnails and the full-screen gallery.
  - *Rationale:* Eliminates 2× GCS object count and cleanup complexity; because the web client caches each authenticated `Blob` in memory, opening the full-screen gallery or clicking **Save** after viewing a thumbnail is instant with zero extra network round-trips.

## 8. Out of Scope (Non-Goals)

- Drag-and-drop photo reordering UI or interactive crop/rotate/filter image editors (API supports order preservation via `photoIds`, so drag-reorder can be added later without backend changes).
- Animated images (GIF or animated WebP playback), video clips, or SVG uploads.
- Direct browser-to-GCS signed URL uploads or bundling Firebase Client Storage SDK in `web/`.
- Anonymous Q&A message image attachments or group cover photos.
- Separate server-generated thumbnail sizes (single WebP variant serves thumbnails, lightbox, and download cleanly in v1).
- Pinch-to-zoom pan/zoom canvas inside the lightbox modal (native browser/device save covers close inspection; may be layered on later).
