# API

The HTTP contract of the Express API in `server/`. Every statement here can be checked against the files named in
each section. Flows (who calls what, in which order) are in [ARCHITECTURE.md](ARCHITECTURE.md). Roles and ownership
rules are in [PERMISSIONS.md](PERMISSIONS.md).

- Base URL: `http://localhost:8000/api` locally. In the browser the client calls `/api` on its own origin and the Vite
  dev server proxies it to port 8000 (`client/vite.config.ts`).
- All bodies are JSON. Send `Content-Type: application/json` on requests with a body.
- Routes: `server/src/routes/*.routes.ts`, mounted in `server/src/routes/index.ts`.
- Request schemas: `server/src/schemas/*.ts`. Response DTOs: `server/src/types/api.ts`. The client's copies of the
  DTOs are in `client/src/types/api.ts` (kept in sync by hand).
- Error codes: `ErrorCode` in `server/src/utils/errors.ts`.

## Authentication

Authenticated routes take `Authorization: Bearer <token>`. The token is a Supabase Auth access token. The web app
gets it from `supabase.auth.signInWithPassword` and supabase-js refreshes it (`jwt_expiry = 3600` seconds in
`server/supabase/config.toml` for the local stack).

`requireAuth` (`server/src/middleware/auth.ts`):

1. Reads the bearer token. The scheme is matched case-insensitively. No token: 401 `UNAUTHORIZED`
   "Please sign in to continue."
2. Verifies it against the project's JWKS with `verifyCredentials` from `@supabase/server` (audience `authenticated`).
   If the signing keys cannot be fetched (`JWKS_FETCH_FAILED`), 503 `UPSTREAM_UNAVAILABLE`; any other 5xx from the
   verifier (a misconfiguration: no JWKS, no keys) becomes 500 `INTERNAL`. Any other failure (bad
   signature, expired, another project) is 401 `UNAUTHORIZED` "Your session has expired. Please sign in again."
3. Loads `id, role` from `profiles`. No profile: 401 `UNAUTHORIZED` "That account no longer exists. Please sign in
   again."
4. Records the use of the sign-in (the token's `session_id`) with `touch_session`, at most once per session per
   5 minutes per API process. A sign-in unused for `SESSION_IDLE_DAYS` is 401 `UNAUTHORIZED` "Your session has
   expired. Please sign in again." and is revoked (`auth.admin.signOut(token, 'local')`), so its refresh token stops
   working too ([PERMISSIONS.md](PERMISSIONS.md#session-lifetime)). The same 401 answers a sign-in no longer live in
   Supabase Auth (signed out or revoked) whose access token has not expired yet; a process that already checked that
   session in the last 5 minutes lets it through until its window ends. Requests of one session that arrive together
   (a page load) share one in-flight check, so they cost one RPC. A token without a valid `session_id` claim skips
   the check (every Supabase Auth access token carries one), so such a token is bound only by its own expiry. A refusal is remembered for 5 minutes per
   process, so a replayed token is refused without a database call. If the check itself fails, the request goes on
   (fail-open, logged `error` "Session idle check failed").
5. Sets `req.user = { id, role }`.

`requireAdmin` (guards `/api/admin/*`) must run after `requireAuth`. A role other than `ADMIN` is 403 `FORBIDDEN`
"Only admins can do that." An `ADMIN` whose access token is not `aal2` (no authenticator code this sign-in) while
`ADMIN_MFA_REQUIRED` is on is 403 `MFA_REQUIRED` "Enter the code from your authenticator app to continue." (see
[PERMISSIONS.md](PERMISSIONS.md#admin-second-factor)); `requireAuth` treats that admin as a `CUSTOMER` on every other
route. `GET /api/auth/me` still reports `role: 'ADMIN'`, which is how the client knows to ask for the code. `ADMIN` is a separate, site-wide developer/operator role: it has no staff powers, so it
reads and moves orders only through a store membership (see [PERMISSIONS.md](PERMISSIONS.md#roles)).

The API has no sign-in or sign-out route. The browser signs in and out with supabase-js directly
(`client/src/services/auth.ts`).

## Routes

| Method | Path                                                        | Auth                                                          | Request                                                                      | Success                                                        |
| ------ | ----------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------- |
| GET    | `/health`                                                   | none                                                          | none                                                                         | 200 `{ ok: true, version, commit }`                            |
| GET    | `/ready`                                                    | none                                                          | none                                                                         | 200 `{ ready: true }` or 503 `{ ready: false }`                |
| GET    | `/config`                                                   | none                                                          | none                                                                         | 200 `ConfigDto`                                                |
| POST   | `/client-errors`                                            | none                                                          | body: [`clientErrorsSchema`](#post-client-errors)                            | 204, no body                                                   |
| POST   | `/auth/register`                                            | none                                                          | body: [`registerSchema`](#post-authregister)                                 | 201 `{ user: UserDto }`                                        |
| GET    | `/auth/me`                                                  | user                                                          | none                                                                         | 200 `{ user: UserDto }`                                        |
| PATCH  | `/me`                                                       | user                                                          | body: [`updateMeSchema`](#patch-me)                                          | 200 `{ user: UserDto }`                                        |
| POST   | `/me/email/verified`                                        | user                                                          | body: `{ code }` (6 digits, [below](#post-meemailverified))                  | 200 `{ user: UserDto }`                                        |
| GET    | `/stores`                                                   | none                                                          | query `area?`                                                                | 200 `{ stores: StoreSummaryDto[] }`                            |
| GET    | `/stores/:storeRef`                                         | none                                                          | none                                                                         | 200 `{ store: StoreDto }`                                      |
| GET    | `/stores/:storeRef/menu`                                    | none                                                          | none                                                                         | 200 `MenuResponse`                                             |
| GET    | `/stores/:storeRef/reviews`                                 | none                                                          | query: [`listPublicReviewsSchema`](#reviews)                                 | 200 `PublicReviewsPageDto`                                     |
| GET    | `/stores/:storeRef/display`                                 | none                                                          | none                                                                         | 200 `{ display: StoreDisplayDto }`                             |
| POST   | `/orders`                                                   | user                                                          | body: [`createOrderSchema`](#post-orders)                                    | 201 `{ order: OrderDto }`                                      |
| POST   | `/checkout`                                                 | user                                                          | body: [`createCheckoutSchema`](#post-checkout)                               | 201 `CheckoutDto`                                              |
| POST   | `/checkout/quote`                                           | user                                                          | body: [`quoteSchema`](#post-checkoutquote)                                   | 200 `{ quote: CheckoutQuoteDto }`                              |
| GET    | `/orders`                                                   | user                                                          | query: [`listOrdersQuerySchema`](#get-orders)                                | 200 `{ orders: OrderDto[] }`                                   |
| GET    | `/orders/:id`                                               | user                                                          | path: `id`                                                                   | 200 `{ order: OrderDetailDto }`                                |
| POST   | `/orders/:id/cancel`                                        | user (the owner)                                              | path: `id`                                                                   | 200 `{ order: OrderDto }`                                      |
| POST   | `/orders/:id/abandon`                                       | user (the owner)                                              | path: `id`                                                                   | 200 `{ order: OrderDto }`                                      |
| POST   | `/orders/:id/payment/confirm`                               | user (the owner)                                              | path: `id`                                                                   | 200 `{ order: OrderDto }`                                      |
| POST   | `/orders/:id/payment/session`                               | user (the owner)                                              | path: `id`                                                                   | 200 `CheckoutDto`                                              |
| POST   | `/orders/:id/complaints`                                    | user (the owner)                                              | body: [`orderComplaintSchema`](#complaints)                                  | 201 `{ complaint: ComplaintDto }`                              |
| POST   | `/orders/:id/whatsapp-link`                                 | user (the owner)                                              | path: `id`: [cart handoff](#the-cart-handoff)                                | 200 `OrderWhatsAppLinkDto`                                     |
| POST   | `/cart-handoffs/claim`                                      | public                                                        | body: [`claimCartHandoffSchema`](#the-cart-handoff)                          | 200 `{ handoff: CartHandoffDto }`                              |
| POST   | `/orders/:id/review`                                        | user (the owner)                                              | body: [`submitReviewSchema`](#reviews)                                       | 201 or 200 `{ review: ReviewDto }`                             |
| GET    | `/stores/:storeId/orders`                                   | user + `orders.view`                                          | query: [`listOrdersQuerySchema`](#get-storesstoreidorders)                   | 200 `{ orders: OrderDto[] }`                                   |
| POST   | `/stores/:storeId/orders/verify-pickup`                     | user + `orders.transition`                                    | body: [`verifyPickupSchema`](#post-storesstoreidordersverify-pickup)         | 200 `{ orders: OrderDto[] }`                                   |
| POST   | `/stores/:storeId/orders/:orderId/collect`                  | user + `orders.transition`                                    | body: [`collectOrderSchema`](#post-storesstoreidordersorderidcollect)        | 200 `{ order: OrderDto }`                                      |
| GET    | `/stores/:storeId/orders/:orderId`                          | user + `orders.view`                                          | path: [`orderId`](#get-storesstoreidordersorderid)                           | 200 `{ order: OrderDetailDto }`                                |
| POST   | `/stores/:storeId/orders/:orderId/start`                    | user + `orders.transition`                                    | none: [commands](#post-storesstoreidordersorderidstart-ready-cancel)         | 200 `{ order: OrderDto }`                                      |
| POST   | `/stores/:storeId/orders/:orderId/ready`                    | user + `orders.transition`                                    | none: [commands](#post-storesstoreidordersorderidstart-ready-cancel)         | 200 `{ order: OrderDto }`                                      |
| POST   | `/stores/:storeId/orders/:orderId/cancel`                   | user + `orders.transition`                                    | none: [commands](#post-storesstoreidordersorderidstart-ready-cancel)         | 200 `{ order: OrderDto }`                                      |
| POST   | `/stores/:storeId/orders/:orderId/accept`                   | user + `orders.transition`                                    | none: [acceptance](#post-storesstoreidordersorderidaccept-reject)            | 200 `{ order: OrderDto }`                                      |
| POST   | `/stores/:storeId/orders/:orderId/reject`                   | user + `orders.transition`                                    | body: [`rejectOrderSchema`](#post-storesstoreidordersorderidaccept-reject)   | 200 `{ order: OrderDto }`                                      |
| POST   | `/stores/:storeId/orders/:orderId/reveal-phone`             | user + `orders.viewCustomerPhone`                             | none: [audited](#post-storesstoreidordersorderidreveal-phone)                | 200 `RevealPhoneDto`                                           |
| GET    | `/stores/:storeId/features`                                 | user + `orders.view`                                          | none: [store flags](#get-storesstoreidfeatures)                              | 200 `StoreFeaturesDto`                                         |
| GET    | `/stores/:storeId/menu-items`                               | user + `menu.edit`                                            | none                                                                         | 200 `{ items: ManagedMenuItemDto[] }`                          |
| POST   | `/stores/:storeId/menu-items`                               | user + `menu.edit`                                            | body: [`createMenuItemSchema`](#post-storesstoreidmenu-items)                | 201 `{ item: ManagedMenuItemDto }`                             |
| POST   | `/stores/:storeId/menu-items/import`                        | user + `menu.edit`                                            | body: [`importMenuItemsSchema`](#post-storesstoreidmenu-itemsimport)         | 201 `{ items: ManagedMenuItemDto[] }`                          |
| PATCH  | `/stores/:storeId/menu-items/:itemId`                       | user + `menu.edit`                                            | body: [`updateMenuItemSchema`](#patch-storesstoreidmenu-itemsitemid)         | 200 `{ item: ManagedMenuItemDto }`                             |
| DELETE | `/stores/:storeId/menu-items/:itemId`                       | user + `menu.edit`                                            | path: `itemId`                                                               | 204                                                            |
| POST   | `/stores/:storeId/menu-items/bulk`                          | user + `menu.edit`                                            | body: [`bulkAvailabilitySchema`](#post-storesstoreidmenu-itemsbulk)          | 200 `{ updated: number }`                                      |
| PUT    | `/stores/:storeId/menu-items/order`                         | user + `menu.edit`                                            | body: [`reorderMenuSchema`](#put-storesstoreidmenu-itemsorder)               | 204                                                            |
| GET    | `/stores/:storeId/modifier-groups`                          | user + `menu.edit`                                            | none                                                                         | 200 `{ groups: ModifierGroupDto[], itemGroupIds }`             |
| POST   | `/stores/:storeId/modifier-groups`                          | user + `menu.edit`                                            | body: [`saveModifierGroupSchema`](#modifier-groups-p32)                      | 201 `{ group: ModifierGroupDto }`                              |
| PATCH  | `/stores/:storeId/modifier-groups/:groupId`                 | user + `menu.edit`                                            | body: [`saveModifierGroupSchema`](#modifier-groups-p32)                      | 200 `{ group: ModifierGroupDto }`                              |
| DELETE | `/stores/:storeId/modifier-groups/:groupId`                 | user + `menu.edit`                                            | path: `groupId`                                                              | 204                                                            |
| PUT    | `/stores/:storeId/menu-items/:itemId/modifier-groups`       | user + `menu.edit`                                            | body: [`setItemModifierGroupsSchema`](#modifier-groups-p32)                  | 200 `{ groupIds }`                                             |
| PATCH  | `/stores/:storeId/menu-items/:itemId/stock`                 | user + `stock.update`                                         | body: [`adjustStockSchema`](#patch-storesstoreidmenu-itemsitemidstock)       | 200 `{ stockQuantity }`                                        |
| GET    | `/stores/:storeId/stock`                                    | user + `stock.update`                                         | none                                                                         | 200 `{ items: ManagedMenuItemDto[], lowStockThreshold }`       |
| GET    | `/stores/:storeId/stock-movements`                          | user + `stock.update`                                         | query `itemId?`                                                              | 200 `{ movements: StockMovementDto[] }`                        |
| POST   | `/stores/:storeId/media/uploads`                            | user + `menu.edit`                                            | body: [`createUploadSchema`](#photo-uploads)                                 | 201 `{ uploadId, upload: { method, url, fields?, headers? } }` |
| PUT    | `/stores/:storeId/media/uploads/:uploadId/file`             | user + `menu.edit`, local mode only                           | the raw bytes (at most 8 MB)                                                 | 204                                                            |
| POST   | `/stores/:storeId/media/uploads/:uploadId/complete`         | user + `menu.edit`                                            | none                                                                         | 200 `{ upload: MediaUploadDto }`                               |
| GET    | `/stores/:storeId/media/uploads/:uploadId`                  | user + `menu.edit`                                            | none                                                                         | 200 `{ upload: MediaUploadDto }`                               |
| PUT    | `/stores/:storeId/cancellation-policy`                      | user + `policy.edit`                                          | body: [`setCancellationPolicySchema`](#put-storesstoreidcancellation-policy) | 200 `{ cancellationPolicy }`                                   |
| GET    | `/stores/:storeId/complaints`                               | user + `complaints.decide`                                    | query: [`listComplaintsQuerySchema`](#complaints)                            | 200 `{ complaints: HandledComplaintDto[] }`                    |
| POST   | `/stores/:storeId/complaints/:complaintId/decide`           | user + `complaints.decide`                                    | body: [`decideComplaintSchema`](#complaints)                                 | 200 `{ complaint: HandledComplaintDto }`                       |
| GET    | `/stores/:storeId/reviews/manage`                           | user + `reviews.manage`                                       | query: [`listManagedReviewsSchema`](#reviews)                                | 200 `ManagedReviewsPageDto`                                    |
| POST   | `/stores/:storeId/reviews/:reviewId/report`                 | user + `reviews.manage`                                       | body: [`reportReviewSchema`](#reviews)                                       | 200 `{ review: ManagedReviewDto }`                             |
| GET    | `/stores/:storeId/order-windows`                            | user + `preorders.manage`                                     | none                                                                         | 200 `{ orderWindows: OrderWindowDto[] }`                       |
| GET    | `/stores/:storeId/order-windows/:windowId`                  | user + `preorders.manage`                                     | path: `windowId`                                                             | 200 `{ orderWindow: OrderWindowDto }`                          |
| POST   | `/stores/:storeId/order-windows`                            | user + `preorders.manage`                                     | body: [`saveOrderWindowSchema`](#pre-orders)                                 | 201 `{ orderWindow: OrderWindowDto }`                          |
| PATCH  | `/stores/:storeId/order-windows/:windowId`                  | user + `preorders.manage`                                     | body: [`saveOrderWindowSchema`](#pre-orders)                                 | 200 `{ orderWindow: OrderWindowDto }`                          |
| DELETE | `/stores/:storeId/order-windows/:windowId`                  | user + `preorders.manage`                                     | path: `windowId`                                                             | 204                                                            |
| PATCH  | `/stores/:storeId/order-windows/:windowId/runs/:runId`      | user + `preorders.manage`                                     | body: [`changeOrderWindowRunSchema`](#pre-orders)                            | 200 `{ orderWindow: OrderWindowDto }`                          |
| GET    | `/stores/:storeId/order-window-runs`                        | user + `orders.view`                                          | none: [the board's runs](#get-storesstoreidorder-window-runs)                | 200 `{ runs: StoreRunDto[] }`                                  |
| GET    | `/stores/:storeId/order-window-runs/:runId/prep-list`       | user + `orders.view`                                          | path: `runId`                                                                | 200 `{ prepList: PrepListDto }`                                |
| POST   | `/stores/:storeId/order-window-runs/:runId/transition`      | user + `orders.transition`                                    | body: `transitionRunSchema`                                                  | 200 `{ moved: number }`                                        |
| GET    | `/stores/:storeId/announcements`                            | user + `announcements.manage`                                 | none                                                                         | 200 `{ announcements: AnnouncementDto[] }`                     |
| POST   | `/stores/:storeId/announcements`                            | user + `announcements.manage`                                 | body: [`createAnnouncementSchema`](#store-banner)                            | 201 `{ announcement: AnnouncementDto }`                        |
| PATCH  | `/stores/:storeId/announcements/:announcementId`            | user + `announcements.manage`                                 | body: [`updateAnnouncementSchema`](#store-banner)                            | 200 `{ announcement: AnnouncementDto }`                        |
| DELETE | `/stores/:storeId/announcements/:announcementId`            | user + `announcements.manage`                                 | path: `announcementId`                                                       | 204                                                            |
| PUT    | `/stores/:storeId/hours`                                    | user + `hours.edit`                                           | body: [`setStoreHoursSchema`](#put-storesstoreidhours)                       | 200 `StoreScheduleResponse`                                    |
| POST   | `/stores/:storeId/schedule-exceptions`                      | user + `hours.edit`                                           | body: [`createExceptionSchema`](#post-storesstoreidschedule-exceptions)      | 201 `{ exception: ScheduleExceptionDto }`                      |
| DELETE | `/stores/:storeId/schedule-exceptions/:exceptionId`         | user + `hours.edit`                                           | path: `exceptionId`                                                          | 204                                                            |
| GET    | `/brands/mine`                                              | user                                                          | none                                                                         | 200 `{ brands: MyBrandDto[] }`                                 |
| POST   | `/brands/:brandId/template/push`                            | user, owner of the brand                                      | body: [`pushTemplateSchema`](#post-brandsbrandidtemplatepush)                | 200 `{ updated: number }`                                      |
| POST   | `/brands/:brandId/archive`                                  | user, owner of the brand                                      | body: [`archiveSchema`](#post-brandsbrandidarchive)                          | 200 `{ brand: MyBrandDto }`                                    |
| GET    | `/brands/:brandId/analytics/summary`                        | user, owner of the brand                                      | query: `from`, `to`: [Analytics](#analytics)                                 | 200 `AnalyticsBrandSummaryDto`                                 |
| POST   | `/brands/:brandId/stores`                                   | user, owner of the brand                                      | body: [`createStoreSchema`](#post-brandsbrandidstores)                       | 201 `{ store: ManagedStoreDto }`                               |
| GET    | `/stores/:storeId/manage`                                   | user + `store.profile`                                        | none                                                                         | 200 `ManageStoreResponseDto`                                   |
| GET    | `/stores/:storeId/manage/hours`                             | user + `hours.edit`                                           | none                                                                         | 200 `StoreScheduleResponse`                                    |
| PATCH  | `/stores/:storeId/profile`                                  | user + `store.profile`                                        | body: [`updateStoreProfileSchema`](#patch-storesstoreidprofile)              | 200 `{ store: ManagedStoreDto }`                               |
| POST   | `/stores/:storeId/publish`                                  | user + `store.publish`                                        | none                                                                         | 200 `{ store: ManagedStoreDto }`                               |
| POST   | `/stores/:storeId/unpublish`                                | user + `store.publish`                                        | none                                                                         | 200 `{ store: ManagedStoreDto }`                               |
| POST   | `/stores/:storeId/archive`                                  | user + `store.archive`                                        | body: [`archiveSchema`](#post-storesstoreidarchive)                          | 200 `{ store: ManagedStoreDto }`                               |
| GET    | `/stores/:storeId/members`                                  | user + `team.manageStaff`                                     | none                                                                         | 200 `{ members: MemberDto[], invites: InviteDto[] }`           |
| POST   | `/stores/:storeId/invites`                                  | user + `team.manageStaff`                                     | body: [`createInviteSchema`](#post-storesstoreidinvites)                     | 201 `{ invite: InviteDto, token: string }`                     |
| DELETE | `/stores/:storeId/invites/:inviteId`                        | user + `team.manageStaff`                                     | path: `inviteId`                                                             | 204, no body                                                   |
| DELETE | `/stores/:storeId/members/:membershipId`                    | user + `team.manageStaff`                                     | path: `membershipId`                                                         | 204, no body                                                   |
| DELETE | `/stores/:storeId/membership`                               | user + `team.leave`                                           | none                                                                         | 204, no body                                                   |
| POST   | `/me/invites/accept`                                        | user                                                          | body: [`acceptInviteSchema`](#post-meinvitesaccept)                          | 200 `{ membership: { id, role, store: { id, slug, name } } }`  |
| POST   | `/me/brand-invites/accept`                                  | user                                                          | body: [`acceptInviteSchema`](#post-mebrand-invitesaccept)                    | 200 `{ brand: { id, name, slug } }`                            |
| GET    | `/me/notifications`                                         | user                                                          | query: [`listNotificationsSchema`](#notifications-me)                        | 200 `NotificationsPageDto`                                     |
| POST   | `/me/notifications/read`                                    | user                                                          | none                                                                         | 204, no body                                                   |
| GET    | `/me/complaints`                                            | user                                                          | none: [complaints](#complaints)                                              | 200 `{ complaints: ComplaintDto[] }`                           |
| POST   | `/me/complaints`                                            | user                                                          | body: [`officerComplaintSchema`](#complaints)                                | 201 `{ complaint: ComplaintDto }`                              |
| GET    | `/me/favourite-stores`                                      | user                                                          | none: [My restaurants](#my-restaurants-mefavourite-stores)                   | 200 `FavouriteStoresDto`                                       |
| PUT    | `/me/favourite-stores/:storeId`                             | user                                                          | path: `storeId`                                                              | 204, no body                                                   |
| DELETE | `/me/favourite-stores/:storeId`                             | user                                                          | path: `storeId`                                                              | 204, no body                                                   |
| POST   | `/complaints/:complaintId/photo-uploads`                    | user (who wrote it)                                           | body: [`createUploadSchema`](#complaints)                                    | 201 `{ uploadId, upload: { method, url, fields?, headers? } }` |
| PUT    | `/complaints/:complaintId/photo-uploads/:uploadId/file`     | user (who wrote it), local mode only                          | the raw bytes (at most 8 MB)                                                 | 204                                                            |
| POST   | `/complaints/:complaintId/photo-uploads/:uploadId/complete` | user (who wrote it)                                           | none                                                                         | 200 `{ complaint: ComplaintDto }`                              |
| GET    | `/complaints/:complaintId/photo`                            | user: who may read the complaint                              | none: [complaints](#complaints)                                              | 200 `image/webp`                                               |
| POST   | `/me/push-subscriptions`                                    | user                                                          | body: [`pushSubscriptionSchema`](#notifications-me)                          | 201 `{ subscription: PushSubscriptionDto }`                    |
| POST   | `/me/whatsapp/link-code`                                    | user                                                          | body: [`whatsappLinkCodeSchema`](#whatsapp)                                  | 201 `{ link: WhatsAppLinkDto }`                                |
| PATCH  | `/me/whatsapp`                                              | user                                                          | body: [`whatsappUpdatesSchema`](#whatsapp)                                   | 204, no body                                                   |
| DELETE | `/me/whatsapp`                                              | user                                                          | none                                                                         | 204, no body                                                   |
| DELETE | `/me/push-subscriptions/:id`                                | user (the owner)                                              | path: `id` (uuid)                                                            | 204, no body                                                   |
| GET    | `/admin/settings`                                           | user + ADMIN                                                  | none                                                                         | 200 `{ settings: SiteSettingsDto }`                            |
| PATCH  | `/admin/settings`                                           | user + ADMIN                                                  | body: [`updateSettingsSchema`](#patch-adminsettings)                         | 200 `{ settings: SiteSettingsDto }`                            |
| GET    | `/stores/:storeId/audit`                                    | user + `audit.store`                                          | query: [`auditQuerySchema`](#get-storesstoreidaudit)                         | 200 `AuditPageDto`                                             |
| GET    | `/stores/:storeId/analytics/summary`                        | user + `analytics.store`                                      | query: `from`, `to`, `granularity?`: [Analytics](#analytics)                 | 200 `AnalyticsSummaryDto`                                      |
| GET    | `/stores/:storeId/analytics/items`                          | user + `analytics.store`                                      | query: `from`, `to`, `sort?`: [Analytics](#analytics)                        | 200 `{ from, to, sort, items: AnalyticsItemDto[] }`            |
| GET    | `/stores/:storeId/analytics/hours`                          | user + `analytics.store`                                      | query: `from`, `to`: [Analytics](#analytics)                                 | 200 `{ from, to, hours: AnalyticsHourDto[] }`                  |
| GET    | `/stores/:storeId/analytics/payouts`                        | user + `analytics.store`                                      | query: `from`, `to`: [Analytics](#analytics)                                 | 200 `AnalyticsPayoutsDto`                                      |
| GET    | `/stores/:storeId/analytics/export.csv`                     | user + `analytics.store`                                      | query: `from`, `to`: [Analytics](#analytics)                                 | 200 `text/csv` file                                            |
| GET    | `/admin/audit`                                              | user + ADMIN                                                  | query: [`auditQuerySchema`](#get-adminaudit)                                 | 200 `AdminAuditPageDto`                                        |
| GET    | `/admin/flags`                                              | user + ADMIN                                                  | none: [flags](#get-adminflags)                                               | 200 `{ flags: FeatureFlagDto[] }`                              |
| PATCH  | `/admin/flags/:key`                                         | user + ADMIN                                                  | path: `key`; body: [`updateFlagSchema`](#patch-adminflagskey)                | 200 `{ flag: FeatureFlagDto }`                                 |
| GET    | `/admin/recon/exceptions`                                   | user + ADMIN                                                  | query: `status`: [Reconciliation](#reconciliation)                           | 200 `{ exceptions: ReconExceptionDto[] }`                      |
| POST   | `/admin/recon/exceptions/:exceptionId/resolve`              | user + ADMIN                                                  | body: `{ note }`: [Reconciliation](#reconciliation)                          | 200 `{ exception: ReconExceptionDto }`                         |
| GET    | `/admin/refunds`                                            | user + ADMIN                                                  | query: `state`: [Reconciliation](#reconciliation)                            | 200 `{ refunds: AdminRefundDto[] }`                            |
| POST   | `/admin/refunds/:refundId/retry`                            | user + ADMIN                                                  | path: `refundId`: [Reconciliation](#reconciliation)                          | 200 `{ refund: AdminRefundDto }`                               |
| GET    | `/admin/stores/whatsapp`                                    | user + ADMIN                                                  | none: [WhatsApp](#whatsapp)                                                  | 200 `{ stores: StoreWhatsAppDto[] }`                           |
| PATCH  | `/admin/stores/:storeId/whatsapp`                           | user + ADMIN                                                  | body: [`storeWhatsAppSchema`](#whatsapp)                                     | 200 `{ store: StoreWhatsAppDto }`                              |
| GET    | `/admin/announcements`                                      | user + ADMIN                                                  | none: [platform notices](#store-banner)                                      | 200 `{ announcements: AnnouncementDto[] }`                     |
| POST   | `/admin/announcements`                                      | user + ADMIN                                                  | body: `createPlatformAnnouncementSchema`                                     | 201 `{ announcement: AnnouncementDto }`                        |
| PATCH  | `/admin/announcements/:announcementId`                      | user + ADMIN                                                  | body: `updatePlatformAnnouncementSchema`                                     | 200 `{ announcement: AnnouncementDto }`                        |
| DELETE | `/admin/announcements/:announcementId`                      | user + ADMIN                                                  | path: `announcementId`                                                       | 204                                                            |
| GET    | `/admin/complaints`                                         | user + ADMIN                                                  | query: [`listComplaintsQuerySchema`](#complaints)                            | 200 `{ complaints: HandledComplaintDto[] }`                    |
| GET    | `/admin/reviews`                                            | user + ADMIN                                                  | query: [`listManagedReviewsSchema`](#reviews)                                | 200 `ManagedReviewsPageDto`                                    |
| PATCH  | `/admin/reviews/:id`                                        | user + ADMIN                                                  | body: [`moderateReviewSchema`](#reviews)                                     | 200 `{ review: ManagedReviewDto }`                             |
| POST   | `/admin/complaints/:complaintId/resolve`                    | user + ADMIN                                                  | body: [`resolveComplaintSchema`](#complaints)                                | 200 `{ complaint: HandledComplaintDto }`                       |
| GET    | `/admin/brands`                                             | user + ADMIN                                                  | none                                                                         | 200 `{ brands: AdminBrandDto[] }`                              |
| POST   | `/admin/brands`                                             | user + ADMIN                                                  | body: [`createBrandSchema`](#post-adminbrands)                               | 201 `{ brand: AdminBrandDto }`                                 |
| POST   | `/admin/brands/:brandId/invites`                            | user + ADMIN                                                  | body: [`createBrandInviteSchema`](#post-adminbrandsbrandidinvites)           | 201 `{ invite: BrandInviteDto, token: string }`                |
| DELETE | `/admin/brands/:brandId/invites/:inviteId`                  | user + ADMIN                                                  | path: `brandId`, `inviteId`                                                  | 204, no body                                                   |
| POST   | `/admin/brands/:brandId/archive`                            | user + ADMIN                                                  | body: [`archiveBrandSchema`](#post-adminbrandsbrandidarchive)                | 200 `{ brand: AdminBrandDto }`                                 |
| GET    | `/admin/stores`                                             | user + ADMIN                                                  | query: `status`, `cursor`: [Stores (admin)](#stores-admin)                   | 200 `AdminStorePageDto`                                        |
| POST   | `/admin/stores/:storeId/suspend`, `/restore`, `/archive`    | user + ADMIN                                                  | body: `{ reason }`: [Stores (admin)](#stores-admin)                          | 200 `{ store: AdminStoreDto }`                                 |
| GET    | `/admin/stores/:storeId/view`                               | user + ADMIN                                                  | path: `storeId`: [Stores (admin)](#stores-admin)                             | 200 `AdminStoreViewDto`                                        |
| GET    | `/admin/staging/team` (not in production)                   | user + ADMIN                                                  | none                                                                         | 200 `StagingTeamDto`                                           |
| PUT    | `/admin/staging/team` (not in production)                   | user + ADMIN                                                  | body: [`stagingTeamAssignSchema`](#staging-team-tool-not-in-production)      | 204, no body                                                   |
| GET    | `/fake-gateway/:gatewayOrderId`                             | none; only while `PAYMENT_PROVIDER=fake`                      | path: `gatewayOrderId` (uuid)                                                | 200 HTML: the fake payment page                                |
| POST   | `/fake-gateway/:gatewayOrderId/:outcome`                    | none; only while `PAYMENT_PROVIDER=fake`                      | path: `outcome` is `pay`, `fail` or `pending`                                | 303 to the order's return URL                                  |
| GET    | `/webhooks/whatsapp`                                        | Meta's `hub.verify_token`; 404 while `WHATSAPP_PROVIDER=none` | query: `hub.mode`, `hub.verify_token`, `hub.challenge`                       | 200 `text/plain`: the challenge                                |
| POST   | `/webhooks/whatsapp`                                        | `X-Hub-Signature-256`; 404 while `WHATSAPP_PROVIDER=none`     | Meta's JSON, raw (at most 3 MB)                                              | 200, body `OK`                                                 |
| POST   | `/fake-whatsapp/inbound`                                    | none; only while `WHATSAPP_PROVIDER=fake`                     | body: [`fakeWhatsAppInboundSchema`](#whatsapp)                               | 200 `{ delivered, received, stored, … }`                       |
| POST   | `/webhooks/:provider`                                       | none (the provider signs the body)                            | the raw JSON body (at most 256 KB)                                           | 200 `{ received: true }`                                       |

`orderRouter.use(requireAuth)` runs before any `/orders` route matches. So any path under `/api/orders`, including
one that matches no route, returns 401 without a valid token. `adminRouter.use(requireAuth, requireAdmin)` does the
same for every path under `/api/admin`.

**Removed in P5 PR 13.** `POST /api/orders` (and with it `place_order`) answers 404 as any unknown route does behind
`requireAuth` (401 without a token). Every order is [`POST /api/checkout`](#post-checkout), paid, then
[confirmed](#post-ordersidpaymentconfirm). A deployed client older than the one that stopped calling it cannot place
an order, so `min_client_version` is raised to that client's version on staging before the API ships there
([Client version gate](#client-version-gate)); that is a user step.

**Removed in P2.** `GET /api/store`, `GET /api/menu` and `PATCH /api/orders/:id/status` answer 404; use
`GET /api/stores/:storeRef`, `GET /api/stores/:storeRef/menu` and the store route (itself replaced by the
[board's commands](#post-storesstoreidordersorderidstart-ready-cancel) in P6 PR 5).
`GET /api/orders` returns the caller's own orders for everyone (a store's board is `GET /api/stores/:storeId/orders`),
and `SiteSettingsDto` has no `staffOrderListLimit` (the per-store setting stays). The `STAFF` profile role is gone: staff are store memberships.

### GET /health

Code: `server/src/controllers/health.controller.ts`. Liveness: always 200
`{ "ok": true, "version": "0.1.0", "commit": "1a2b3c4…" }`. `version` is `server/package.json`'s (bumped only by the
release PR); `commit` is `GIT_COMMIT` (`unknown` outside an image build). It does not touch the database, so a
database outage never restarts a healthy container.

### GET /config

Code: `server/src/services/config.service.ts`. Public (no token), registered before the [client version
gate](#client-version-gate) so an outdated client can still read the minimum it must reach. Derived from the cached
site settings (no cache key of its own, so an admin's `PATCH /admin/settings` reaches it at once: the save clears
every cached read, since the cached store and menu payloads carry the cancellation policy's refunds under
`maxCancellationFeePercent` and `standardCancelMinutes`), the cached feature flags (a flip reaches it through `invalidate('feature_flags')`) and
`SESSION_IDLE_DAYS`. `ConfigDto`:

```json
{
  "serverVersion": "0.1.0",
  "minClientVersion": "0.0.0",
  "features": {},
  "payment": null,
  "limits": { "maxLinesPerOrder": 30, "maxCancellationFeePercent": 0 },
  "polling": { "orderMs": 4000, "ordersMs": 8000, "staffBoardMs": 4000 },
  "session": { "idleDays": 7 },
  "clientErrors": { "samplePercent": 100 },
  "push": null,
  "discovery": {
    "radiusKm": 5,
    "rankWeights": { "distance": 50, "rating": 30, "popularity": 20 },
    "tags": [{ "id": "south-indian", "label": "South Indian" }]
  },
  "legal": {
    "standardCancelMinutes": 1,
    "officerName": "",
    "officerDesignation": "",
    "officerEmail": "",
    "officerPhone": "",
    "sellerName": "",
    "sellerAddress": "",
    "supportEmail": ""
  }
}
```

`legal` is what the public `/policies` page shows: the Standard policy's free minutes, the grievance officer, the seller
and the support email, from the site settings. A detail no admin has typed in is `""`.

`discovery` is what the home page ranks with (P12): `radiusKm` (`discovery_radius_km`), `rankWeights` (percent,
summing to 100) and `tags`, the fixed cuisine list `STORE_TAGS` (`server/src/domain/discovery.ts`; the example shows
one of them). Whether discovery is on is `features.discovery`.

`features` holds every `client_visible` [feature flag](CONFIGURATION.md#feature-flags) by key: an untargeted flag as
its `enabled`, a targeted one (`storeIds`, `roles` or `percent`) as `false`, since it needs to know the caller; a flag
that is not `client_visible` never appears. If the flags cannot be read, `features` is `{}` and the response is still
200 (a feature the client cannot confirm stays off). `payment` is `{ "provider": "fake", "publicKey": null }` while `PAYMENT_PROVIDER` is a provider and `null` under `none` (production until go-live: the checkout page then explains and Pay is off); `publicKey` is null until a real adapter ships one. The client's defaults for this shape are
`client/src/config/fallbacks.json`; `server/test/api/config.test.ts` fails when they differ from a freshly seeded
database.

`clientErrors.samplePercent` is `site_settings.client_error_sample_percent` (0–100): the share of page loads that send
their errors to [`POST /client-errors`](#post-client-errors).

`push` is `{ publicKey }`, the VAPID public key the browser subscribes with, or `null` when the server has no VAPID keys
([CONFIGURATION.md](CONFIGURATION.md#deployment-settings)). It says only that the server can push; whether a user
gets pushes is the `notifications_push` [flag](CONFIGURATION.md#feature-flags), read per user. The private key never
leaves the server.

### GET /ready

Code: `server/src/controllers/health.controller.ts`. Readiness: one `site_settings` select with a 1-second
`AbortSignal.timeout`. 200 `{ "ready": true }` when it answers, else 503 `{ "ready": false }`. The failure is the
answer, not an error: it never reaches the error handler or the error log. Load balancers and compose use this to
hold traffic back from an instance that cannot reach the database.

### POST /client-errors

Code: `server/src/controllers/clientErrors.controller.ts`, schema `server/src/schemas/clientErrors.schema.ts`. The
browser's own error reports (self-reported, not Sentry: P1 decision D5). Public (no token: errors happen before
sign-in) and registered before the [client version gate](#client-version-gate), because a stale tab's errors are the
ones worth seeing. `clientErrorLimiter` counts requests per address (`RATE_LIMIT_CLIENT_ERRORS_MAX`, 30 per window;
[Headers and limits](#headers-and-limits)).

```json
{
  "reports": [
    {
      "kind": "error",
      "message": "Cannot read properties of undefined",
      "stack": "TypeError: …",
      "route": "/menu",
      "at": "2026-11-02T10:00:00.000Z"
    }
  ]
}
```

| Field     | Rules                                                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `reports` | 1–5 reports                                                                                                                     |
| `kind`    | `error`, `unhandledrejection` or `render`                                                                                       |
| `message` | string, at most 500 characters                                                                                                  |
| `stack`   | optional string, at most 3500 characters                                                                                        |
| `route`   | string, at most 4000 characters sent; its query string and hash are dropped, the rest scrubbed and cut to 200 (the page's path) |
| `at`      | ISO 8601 date-time with `Z` or an offset: when it happened                                                                      |

Both objects are strict: an unknown field is 400 `VALIDATION_ERROR`, as is a sixth report or a bound exceeded.
Anything shaped like a JWT (also one cut short), an `sb_…` key, a `Bearer` value, a token, code or password in a URL parameter (`refresh_token=…`, also with the `=` encoded as `%3D`), an email address (also `%40`- or `%2B`-encoded, or with an apostrophe) or a phone number (10 to 15 digits, with up to three spaces, dashes, dots, slashes or parentheses between each two) in `message`, `stack` or `route` becomes `[Redacted]` before it is
logged. Answers 204 with no body; each report is one `warn` `Client error` log line ([LOGGING.md](LOGGING.md#client-error-reports)).
Five reports at their bounds fit a `keepalive` request's 64 KB.

### POST /auth/register

Code: `auth.routes.ts` → `validate(registerSchema)` → `auth.controller.register` → `auth.service.register`.

Body (`server/src/schemas/auth.schema.ts`):

| Field      | Type   | Rules                                                                                                                                                   |
| ---------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`     | string | required, typed text ([Shared field rules](#shared-field-rules)), 2–60 characters                                                                       |
| `email`    | string | required, trimmed, lowercased, must be an email                                                                                                         |
| `password` | string | required, 6–72 characters (bcrypt reads only the first 72 bytes), never trimmed, not only spaces ("Password cannot be only spaces."), no lone surrogate |
| `phone`    | string | required; see [phone numbers](#shared-field-rules)                                                                                                      |

The service first refuses a number another account has verified (`assertPhoneFree`, one person, one phone: TODO 59),
then calls `auth.admin.createUser` with `email_confirm: true` and `user_metadata: { name, phone }`. The
`on_auth_user_created` trigger creates a `CUSTOMER` profile (see [SCHEMA.md](SCHEMA.md#handle_new_user)). No email is
sent. The response is the new profile. The client then signs in with supabase-js.

| Status | Code               | When                                                                                             |
| ------ | ------------------ | ------------------------------------------------------------------------------------------------ |
| 201    |                    | `{ user: UserDto }`                                                                              |
| 400    | `VALIDATION_ERROR` | a field fails the schema; Supabase Auth says `email_address_invalid` or `weak_password`          |
| 409    | `EMAIL_TAKEN`      | Supabase Auth says `email_exists` or `user_already_exists`                                       |
| 409    | `PHONE_TAKEN`      | another non-admin account has verified this number; no account is made, `details.field: 'phone'` |

### GET /auth/me

Code: `requireAuth` → `auth.controller.me` → `auth.service.getProfile`. Returns the caller's profile as
`{ user: UserDto }`. `getProfile` throws 404 `NOT_FOUND` "Account not found." when the profile is missing, but
`requireAuth` has already returned 401 in that case.

### PATCH /me

Code: `requireAuth` → `writeLimiter` → `validate(updateMeSchema)` → `auth.controller.updateMe` →
`auth.service.updateMe`. Changes the caller's own phone number, unproved (`phoneVerified: false`; the web client proves a
customer's number by its WhatsApp code instead, P15). A changed number also takes the one Supabase Auth confirmed before
out of `auth.users` (`profiles_forget_unproved_auth_phone`), so the old number is no longer a way in by code.

| Field   | Type   | Rules                                                                                            |
| ------- | ------ | ------------------------------------------------------------------------------------------------ |
| `phone` | string | required, so a number can be changed and never cleared; see [phone numbers](#shared-field-rules) |

| Status | Code               | When                                                                                                              |
| ------ | ------------------ | ----------------------------------------------------------------------------------------------------------------- |
| 200    |                    | `{ user: UserDto }`                                                                                               |
| 400    | `VALIDATION_ERROR` | `phone` missing, blank or not a number (`details.field` is `phone`)                                               |
| 409    | `PHONE_TAKEN`      | another non-admin account has verified this number (`assertPhoneFree`); nothing changes, `details.field: 'phone'` |
| 401    | `UNAUTHORIZED`     | not signed in                                                                                                     |
| 401    | `UNAUTHORIZED`     | the account was reclaimed after this session's token was issued, even mid-request                                 |
| 429    | `RATE_LIMITED`     | the write limit                                                                                                   |

The write itself checks `sessions_revoked_at` against the token's `iat` (`notRevokedSince`), as checkout's first phone
save does, so a reclaim that lands after `requireAuth` passed still stops an old session's number (review of #368).
The write carries the `x-actor` and `x-request-id` headers, but `profiles_audit` watches `role` only, so a phone
change leaves no `audit_log` row and no number is kept there. A number that differs from the saved one also clears
`phone_verified_at` (P7-B.3a): a verified number stays verified only while it is unchanged; sending the same number
again writes nothing.

### POST /me/email/verified

Code: `requireAuth` → `writeLimiter` → `validate(verifyEmailSchema)` → `auth.controller.verifyEmail` →
`auth.service.verifyEmail` → `mark_email_verified` ([SCHEMA.md](SCHEMA.md#mark_email_verified)). Body `{ code }`, the
6-digit code emailed to the profile's address. The server spends it with Supabase Auth (`verifyOtp` type `email`, on a
client of its own, then ends the session that code opened) and the code must belong to the caller. The token's `amr`
claim is not trusted: Supabase Auth writes the same `otp` for a phone code, so a sign-in by phone would pass for an
email proof ([PERMISSIONS.md](PERMISSIONS.md#email-proof)). Google is proved by the database when it is linked. The
profile's `email_verified_at` is set once and `account.email_verified` emitted; a repeat is 200 and changes nothing (the
code is not spent). If the write reports no change because the address moved meanwhile, the answer is
`EMAIL_PROOF_INVALID`.

| Status | Code                  | When                                                                                                                                                                                                                                                                                                                      |
| ------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200    |                       | `{ user: UserDto }` with `emailVerified: true`                                                                                                                                                                                                                                                                            |
| 400    | `VALIDATION_ERROR`    | no `code`, or not 6 digits                                                                                                                                                                                                                                                                                                |
| 400    | `CODE_INVALID`        | the code is wrong, expired or already used ("That code is wrong or has expired."), `details.field: 'code'`                                                                                                                                                                                                                |
| 429    | `RATE_LIMITED`        | more than `RATE_LIMIT_EMAIL_CODE_MAX` codes from this account in the window (`emailCodeLimiter`) or `RATE_LIMIT_EMAIL_CODE_HOURLY_MAX` in an hour (`emailCodeHourlyLimiter`), or Supabase Auth's own limit on code checks refused: the server checks every code from one address, so that limit is shared by all accounts |
| 400    | `EMAIL_PROOF_INVALID` | the code belongs to another account, or the address moved meanwhile                                                                                                                                                                                                                                                       |
| 409    | `PHONE_TAKEN`         | `POST /webhooks/auth-sms`: the number is already verified on another customer's account (one person, one phone); "This number is already verified on another account.", `details.field: 'phone'`. The client sees Supabase Auth's `phone_exists` or a failed send                                                         |
| 401    | `UNAUTHORIZED`        | not signed in                                                                                                                                                                                                                                                                                                             |
| 429    | `RATE_LIMITED`        | the write limit                                                                                                                                                                                                                                                                                                           |

### DELETE /me

Code: `requireAuth` → `writeLimiter` → `auth.controller.deleteMe` → `auth.service.deleteAccount`.
Deletes the caller's own account (ROADMAP P9.4, the Privacy policy's erasure); no body. First
[`delete_own_account`](SCHEMA.md#delete_own_account) anonymises the profile and the caller's orders and deletes what was
kept only for them, then the auth user is soft-deleted (`auth.admin.deleteUser(id, true)`: GoTrue obfuscates its email,
ends its sessions and frees the address for a new sign-up). From the first step `requireAuth` answers 401 to the
account's tokens. When Supabase Auth fails on the second, the answer is still 204: the deletion stands, and the worker's
`q_accounts` finishes the auth user from the `account.deleted` event ([JOBS.md](JOBS.md#account-events)).

| Status | Code             | When                                                                                                                        |
| ------ | ---------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 204    |                  | deleted; the client signs out locally                                                                                       |
| 401    | `UNAUTHORIZED`   | not signed in, or the account is already gone from Supabase Auth                                                            |
| 409    | `ACCOUNT_IN_USE` | the account is still needed: a live order, a payment or refund not finished, an open complaint, a brand it owns, or `ADMIN` |
| 429    | `RATE_LIMITED`   | the write limit                                                                                                             |

The message of a 409 names the reason in words for the person; the client shows it as is.

### GET /stores, /stores/:storeRef, /stores/:storeRef/menu, /stores/:storeRef/hours

Public, cached (see Caching) and ETag'd. Code: `store.controller` → `store.service` (`listStores`,
`resolveStoreRef`, `getActiveStore`) and `menu.service.getStoreMenu`.

- `GET /stores?area=` answers `{ stores, banner? }`: `banner` is the platform's notices as `BannerSlideDto[]` ([Store banner](#store-banner)), left out while the `announcements` flag is off. `stores` lists `ACTIVE` stores (`stores.status`, the brand's status is not checked) ordered by `name`, `id`,
  capped at `STORE_LIST_MAX` (200). `area` is an exact match applied to the cached list (empty means every area); longer than 60 characters
  is 400; a warning is logged when the cap bites.
- `:storeRef` is a store id (uuid, any case) or a slug. A ref that cannot be a slug (the `stores.slug` pattern) is 404
  without a database read; an unknown ref, or a store that is not `ACTIVE`, is 404 `NOT_FOUND` "Store not found." (the same for both, so a draft store does not leak).
- `/stores/:storeRef/menu` returns the store's `MenuResponse`: every menu item including unavailable ones (the client
  greys them out), ordered by `sort_order`: `rules` (`{ maxQuantityPerItem, lowStockThreshold }`, the store's settings,
  [PATCH /stores/:storeId/settings](#patch-storesstoreidsettings) changes them and drops the cached menu), `store`
  (`StoreDto`), `popular` (the items with `isPopular`, in `sortOrder` order), `categories` (`{ name, items }[]`, a
  category placed by its first item) and `modifierGroups` (P3.2: every group the items offer, once, by id; each item
  names its own in order as `modifierGroupIds`; archived groups and options are left out, unavailable options stay
  with `isAvailable: false`), and `banner` (P7-B.4: the store's banner as `BannerSlideDto[]`, possibly empty; left out
  while the `announcements` flag is off; [Store banner](#store-banner)). While the store's `modifiers` flag is off, `modifierGroups` is `{}` and every
  `modifierGroupIds` is `[]`, whatever is configured; the flag is read on every request, after the cached menu. While
  the `order_windows` flag is on, a pre-order item carries `preorder` (`PreorderRunDto[]`: its open runs, soonest pickup
  first, or else the next to open) and is `isAvailable: false` when none is open; otherwise `preorder` is null
  ([Pre-orders](#pre-orders)). An item's `likedPercent` is the share of its published thumbs that are up (0–100), null
  under `ratingMinCount` thumbs (P7.5). An item's `isAvailable` is `is_available AND (stock_quantity IS NULL OR
stock_quantity > 0)` (`isPurchasable` in `server/src/utils/serializers.ts`); `stockQuantity` is `null` when the
  item does not track stock.
- `/stores/:storeRef/hours` returns `{ timezone, hours: [{ dayOfWeek, opensAt, closesAt }], exceptions: [{ id, startsOn,
endsOn, kind, opensAt, closesAt, label }] }`: `HH:MM` wall times in the store's zone, ISO weekdays (1 = Monday), and
  only the exceptions that have not ended (store-local today). Cached under `store_hours:<id>`.
- **Rating.** `StoreDto` and `StoreSummaryDto` carry `rating` (P7.5): `{ value, count }` from the store's published
  reviews, `value` = (C × m + Σ) / (C + n) to one decimal (C = `ratingPriorWeight`, m = `ratingPriorMean`, Σ and n the
  stars' sum and count; `server/src/domain/ratings.ts`), or null under `ratingMinCount` ratings. Read with the cached
  store, list and menu, which every review write drops ([Reviews](#reviews)).
- **Discovery fields** (P12). Each row of `GET /stores` (`StoreSummaryDto`, not `StoreDto`) also has `tags` (at most
  3 ids from `/config`'s `discovery.tags`), `location` (`{ lat, lng }` to four decimals, about 11 m, or null) and
  `popularity` (0–3). 0 is a store with fewer than 10 collected orders over seven business dates (today, by the UTC
  date, and the six before it); the rest are ranked 1–3 by thirds among the listed stores, equal counts sharing a bucket. The count is
  never sent. It is computed inside the cached `stores:list` entry and no write invalidates it: it moves with the
  daily rollup ([ANALYTICS.md](ANALYTICS.md#popularity-bucket-public)). These fields are sent whether or not the
  `discovery` flag is on. Twenty rows stay under 8 KB gzipped (`server/test/api/store-discovery.test.ts`).
- **Open state.** `StoreDto` and `StoreSummaryDto` carry `openState` (`OPEN`, `CLOSING_SOON`, `CLOSED`, `PAUSED`,
  `UNAVAILABLE`), `nextChangeAt` (ISO 8601: the last-order time while open (the closing time when the store has no cutoff), the next opening while closed; null when
  unknown) and `openLabel` ("Last orders at 8:30 PM", "Closes at 9:00 PM", "Opens tomorrow at 8:00 AM", "Closed for Diwali", "Paused, back at 3:40 PM", "Paused"). `isOpen` keeps its
  meaning for the deployed client: `openState` is `OPEN` or `CLOSING_SOON`. A store with no weekly hours is `OPEN`
  unless `is_open` is off. The single-store and menu reads compute it on each call; the list's entry is built once per
  `PUBLIC_READ_TTL_MS`, so a listed state is at most that old. `CLOSING_SOON` is display only (the last
  `CLOSING_SOON_MINUTES` before the last order); orders stop `last_order_minutes_before_close` before closing.
  `PAUSED` is a [pause](#post-storesstoreidpause) that has not ended; it wins over the hours, and `nextChangeAt` is
  `pausedUntil` (null for a pause until resumed). `isOpen` is false.

### The cart: the order fields of POST /checkout and /checkout/quote

`POST /api/orders` is gone (P5 PR 13): every order is [`POST /checkout`](#post-checkout), paid at the provider, then
confirmed ([`POST /orders/:id/payment/confirm`](#post-ordersidpaymentconfirm)). Both checkout routes share the
cart schema (`quoteSchema` in `server/src/schemas/order.schema.ts`; `createCheckoutSchema` adds the required key and
`policyVersion`), and `create_checkout` is the one SQL function that prices and holds the order
([SCHEMA.md](SCHEMA.md#create_checkout)).

Body (`server/src/schemas/order.schema.ts`):

| Field                       | Type     | Rules                                                                                                                                                               |
| --------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `items`                     | array    | required, 1–30 entries (counted before duplicates are merged)                                                                                                       |
| `items[].menuItemId`        | string   | required, at least 1 character; matched case-insensitively (ids are lower-cased, as `storeId` is)                                                                   |
| `items[].quantity`          | number   | required, whole number, at least 1                                                                                                                                  |
| `items[].expectedUnitPrice` | number   | optional, whole rupees, at least 0 (a negative option can bring a line to ₹0): the price the customer was shown for this line; never charged, only compared         |
| `items[].modifierOptionIds` | string[] | optional, at most 20 UUIDs: the options chosen for this line (P3.2). A required group left out takes its default; `expectedUnitPrice` is the price with the options |
| `items[].note`              | string   | optional, typed text, at most 200 characters: the line's note. Refused (`VALIDATION_ERROR` on `items`) where the store or the pre-order takes no notes              |
| `customerName`              | string   | optional, typed text, at most 60 characters; blank (also invisible-only) or missing falls back to the profile name                                                  |
| `customerPhone`             | string   | required (missing or blank is 400 on `customerPhone`); saved to the profile when it has none. See [phone numbers](#shared-field-rules)                              |
| `note`                      | string   | optional, typed text, at most 200 characters                                                                                                                        |
| `windowRunId`               | string   | optional, a UUID: the pre-order run the cart is for. Without it, a cart of pre-order items goes to the soonest open run that has them all                           |
| `handoffId`                 | string   | optional, a UUID (lower-cased): the WhatsApp chat cart this order came from ([cart handoff](#the-cart-handoff)). It proves nothing and changes no price or item     |
| `idempotencyKey`            | string   | a UUID; one per checkout attempt, resent unchanged on every retry of that attempt. Optional on a quote (ignored), required on a checkout                            |
| `storeId`                   | string   | required, a UUID: the store the order is for (no default store); missing is 400 `VALIDATION_ERROR`, field `storeId`                                                 |

- Entries with the same `menuItemId`, the same `modifierOptionIds` (in any order) and the same `note` are merged into one line with the
  quantities summed (`mergeDuplicateItems`); the same item with other options stays its own line, and the store's
  per-item cap counts all of an item's lines.
- **Options (P3.2):** with the store's `modifiers` flag off, a line is the item alone and a line that names options is
  400 `MODIFIER_INVALID`. With it on, a line's price is the item's plus its options' (`domain/pricing.ts`, then
  `create_checkout` again under its locks): an option that is not the item's, not available, or twice, too many in a
  group, or a price below zero is 400 `MODIFIER_INVALID`; a required group with nothing chosen and no default is 400
  `MODIFIER_REQUIRED`. Both have `details: { kind: 'modifier', menuItemId, name, group }` (`group` null when the
  refusal is about the line as a whole). Stock is still the item's, taken across all its lines (`INSUFFICIENT_STOCK`'s
  `available` is the item's stock, whichever line ran out). The flag is evaluated for the store alone, as the menu
  evaluates it. **Turning `modifiers` on for a store needs the client of P3 PR 15 and a `min_client_version` bump**: a
  client from before it sends the item's base price as `expectedUnitPrice`, which a required group's priced default
  turns into `PRICE_CHANGED` on every checkout.
- A replay (the same `idempotencyKey`) must ask for the same lines: each requested line needs a stored line of the
  same item, quantity, note and requested options (`order_items.requested_modifier_option_ids`, as named, without the
  defaults applied). A sent `windowRunId` must be the order's. Other options, fewer or more, are `IDEMPOTENCY_KEY_REUSED`.
- Unknown keys (`price`, `unitPrice`, `total`, …) are dropped by `z.object`. Prices come from the database only;
  `expectedUnitPrice` can only refuse an order, never change what is charged. Merged duplicates keep every
  `expectedUnitPrice` sent, and each one is compared.
- **Idempotency:** a request whose `idempotencyKey` already started a checkout for this user is answered with that
  order again, without touching stock; `create_checkout` settles two simultaneous repeats under an advisory lock
  ([SCHEMA.md](SCHEMA.md#create_checkout)). The key is per user (two users may send the same value) and never echoed
  back. The client (`features/checkout/checkoutKeyStore.ts`) keeps one key per checkout attempt in `localStorage`
  (`khanha_checkout_key`), so a refresh, or coming back from the payment page, cannot start a second order.
- **A repeated key must carry the same order:** the same merged items and quantities, name, phone and note
  (`expectedUnitPrice` is not compared). A different request under a key that already started a checkout (the cart
  changed after a Pay whose answer was lost) is 409 `IDEMPOTENCY_KEY_REUSED` with `details: { orderId, orderNumber }`,
  never a silent replay, so the customer is never told they paid for items the kitchen will not see. The client then
  links to that order, keeps the cart, and pays the next time under a new key.

What the service checks, in this order:

1. The store (`storeId`, read uncached) exists and is `ACTIVE`, else 404 `NOT_FOUND` "Store not found.". Only a
   replay of the same order at the same store is answered before this check, so no other answer (a reused key, too
   many lines) tells a store that is not trading from an unknown id. Then a paused store is 409 `STORE_PAUSED` "<store name> has paused new orders. Back at 3:40 PM." (without the last sentence when the pause lasts until resumed) with `details` `{ kind: 'storePaused', pausedUntil }`. Then its open state accepts orders (`OPEN` or `CLOSING_SOON`: the `is_open` switch, the weekly hours and exceptions), else 400 `STORE_CLOSED` "<store name> opens at 9:00 AM." with `details` `{ kind: 'storeClosed', nextChangeAt }`; when no opening is known the message is "<store name> is closed right now. Please come back
   when it opens." with no details.
2. For each line, in cart order (`priceLines`):
   - the item exists **at the order's store** (ids that are not UUIDs are never queried and count as missing; another
     store's item counts as missing too, so an order never mixes stores), else 400 `ITEM_NOT_FOUND`
     "One of the items is no longer on the menu." with `details: { menuItemId, available: 0 }`;
   - `is_available` is true, else 400 `ITEM_UNAVAILABLE` "<name> is currently unavailable. Please remove it from your
     cart." with `details: { menuItemId, name, available: 0 }`;
   - the merged quantity is at most the store's `max_quantity_per_item` (default 10; a store setting), else
     400 `VALIDATION_ERROR` "You can order at most <cap> of <name>. Please reduce the quantity in your cart.";
   - every `expectedUnitPrice` sent for the item equals its current price, else 409 `PRICE_CHANGED` (the message in
     step 3) before any hold. A cart keeps the price an item was added at (`client/src/features/cart/cartStore.ts`),
     so this is how a cart older than a price change is caught. The client sends each line's shown `unitPrice`.
3. `create_checkout` reserves stock and writes the order, priced from `menu_items` and never from its arguments (the
   API sends each line's charged price only for the function to compare), in one transaction. Not enough stock: 400
   `INSUFFICIENT_STOCK` with `details: { menuItemId, name, available }` and the message "Only <n> <name> left. Reduce
   the quantity in your cart." or, when `available` is 0, "<name> just sold out." A refused checkout leaves no rows and
   no stock changes behind. It checks the store's `status`, pause and `is_open` flag and step 2's items again under its
   own locks, so a store suspended, paused or closed, or an item switched off, between step 1 and the hold is the same
   404 `NOT_FOUND`, 409 `STORE_PAUSED`, 400 `STORE_CLOSED` or `ITEM_UNAVAILABLE` (same message and details) with
   nothing held. A line whose price changed after step 2 read it: 409 `PRICE_CHANGED` "The price of <name> just changed to ₹<price>. Please review your order." (no `details`), and
   nothing is held. The client shows the message, reloads the menu and takes the new price into the cart, so the
   next Pay shows the amount it charges.

The order is created `PENDING_PAYMENT`, and the promised time (`estimatedReadyAt` once paid) is `etaMinutes.high` of the
cart: the wait `domain/eta.ts` computes for this cart and the queue ([CONFIGURATION.md](CONFIGURATION.md#store-settings));
`create_checkout` stores it, and the paid order is promised from the confirmation instant
([PAYMENTS.md](PAYMENTS.md#checkout)).

### GET /orders

Code: `requireAuth` → `validate(listOrdersQuerySchema, 'query')` → `order.controller.listOrders` →
`order.service.listOrders`.

Query: `status` (optional), one of the order statuses: `PLACED`, `PREPARING`, `READY`, `COLLECTED`, `CANCELLED`,
`PENDING_PAYMENT`, `AWAITING_ACCEPTANCE`, `REJECTED`, `EXPIRED`, `ABANDONED` (the last five are P5's; `EXPIRED` is written by the
`pickup-windows` sweep). Anything else is 400 `VALIDATION_ERROR` "Status must be one of …" naming them all.

- `PENDING_PAYMENT` and `ABANDONED` orders are never listed (`?status=` for one answers an empty list); their owner
  reads one by id ([GET /orders/:id](#get-ordersid)).
- Every caller gets their own orders only, newest first (`created_at desc`), capped at the newest
  `customerOrderHistoryLimit` (a `site_settings` row, default 20, read through the 10 s read cache and edited at
  [GET/PATCH /admin/settings](#get-adminsettings)). A store's board is [GET /stores/:storeId/orders](#get-storesstoreidorders).
- Lines within each order are in cart order (`line_number`).

### GET /orders/:id

Code: `requireAuth` → `order.controller.getOrder` → `order.service.getOrderDetail`.

Answers `{ order: OrderDetailDto }`: the order and its `timeline` (P6.4), the order's `order.awaiting_acceptance`, `.accepted`, `.rejected`, `.placed`,
`.preparing`, `.ready`, `.collected` and `.cancelled` domain events, oldest first, as `{ type, at, by }`. For the order's owner `by`
is `you`, `store` or `system` and never names a store member; for a member of the store it is as on
[GET …/orders/:orderId](#get-storesstoreidordersorderid). Events are purged after 30 days, so an older order's timeline is
empty and the client shows the moments the order itself stores.

For the owner, `cancel` is `{ until, refundPercent, refundPaise }` while they may cancel the order themselves
([below](#post-ordersidcancel)), judged when the answer is made: `until` is when the free minutes end, or null when only
the order moving on ends them; `refundPercent` is the share of the total that comes back if they cancel now and
`refundPaise` that amount (the total's share to the nearest paisa, the same rounding as `cancel_order`). It is null when they may not, and always for a member of the store. The client shows its button from this field
alone, never from the phone's clock.

For the owner, `review` (P7.5, also on each order of [GET /orders](#get-orders)) is their review as `{ id, rating,
comment, tags, items, editableUntil }` (as on `ReviewDto`, so a change can start from what was sent), or `{ id: null, until }` while they may still write one (the order is `COLLECTED`, `until` = collection

- `reviewWindowDays` is still ahead, and the `reviews` flag is on for them), else null. A store member's view never
  carries the field.

* `id` that is not a UUID: 404 `NOT_FOUND` "Order not found."
* The customer who placed it sees it, and so does a caller whose access at the order's store holds `orders.view`
  (its staff and managers, the brand's owner; [PERMISSIONS.md](PERMISSIONS.md#store-roles)). Anyone else gets the same
  404 as a missing order.
* A path segment with bad percent-encoding (for example `/api/orders/%E0`) is 400 `BAD_REQUEST`.

### POST /checkout

Code: `requireAuth` → `writeLimiter` → `validate(createCheckoutSchema)` → `checkout.controller.createCheckout` →
`checkout.service.createCheckout` ([PAYMENTS.md](PAYMENTS.md#checkout) has the sequence). Starts a payment for an
order: the order is held `PENDING_PAYMENT` and the customer pays at the provider, then returns to
[confirm](#post-ordersidpaymentconfirm) it.

Body: the [cart's fields](#the-cart-the-order-fields-of-post-checkout-and-checkoutquote) with the same bounds, plus two that are required: `idempotencyKey`
(a UUID; a checkout is retried, and a retry must find its own payment) and `policyVersion` (an integer of 0 or more:
the cancellation policy version the customer was shown and agreed to). `storeId` is required as there. `policySummary`
(optional, up to 1000 characters) is the policy's `summary` as the customer read it.

- A provider is checked first: with none configured (`PAYMENT_PROVIDER=none`), 409 `PAYMENTS_NOT_ENABLED`, before any stock is held.
  In production with a real provider (`takesRealMoney()`), a store without the `real_payments` flag answers the same
  409, also before any stock is held; staging (test mode) and local are never gated. With payments off at the store
  (flag `pay_at_counter`, never on production) no provider is needed: the order is placed unpaid, to be paid at the
  counter, and `payment` is null ([PAYMENTS.md](PAYMENTS.md#paying-at-the-counter)).
- Then the cart's checks and pricing (lines limit, store open, friendly pricing errors), then a
  `policyVersion` that is not the store's active one, or a `policySummary` that is not today's (an admin changed
  `standardCancelMinutes`), is 409 `POLICY_CHANGED` with
  `details: { kind: 'policyChanged', version, summary }`: the policy now in force, for the customer to read first.
  `create_checkout` holds the stock and keeps the policy as shown (the site's maximum fee applied). For a pre-order
  cart the policy shown and kept is the pre-order rule ([PAYMENTS.md](PAYMENTS.md#pre-orders)).
- The provider's order is made after that transaction, then attached to the checkout (`attach_payment`).
- **Replay.** The same `idempotencyKey` with the same request answers the same order and a session for it again, 201,
  while the order is still `PENDING_PAYMENT`, through the provider its payment was made with (never the default, which
  may have been switched since). One exception: a checkout whose provider order was made but never attached (the
  process stopped in between) has no payment yet, so its replay uses the current default. An order paid since answers
  `payment: null`, and a checkout let go (`ABANDONED`) or whose hold ran out is 409 `CHECKOUT_EXPIRED`; neither needs
  the provider, so neither fails for a provider whose keys were removed since. The key with a different request is 409
  `IDEMPOTENCY_KEY_REUSED`.
- **Provider failure.** 503 `PAYMENT_UNAVAILABLE`: the checkout is let go (stock back, `idempotencyKey` free), so a
  retry with the same key starts afresh. A checkout another request with the same key has already attached a payment
  to is kept, and stays payable through that request's session.

| Status | Code                                                                                                                                                                                                                                                                                                                   |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 201    | `CheckoutDto`: `{ order: OrderDto, payment: { provider, session, expiresAt } \| null }`; `session` is `{ mode: 'redirect', url }` or, for a provider whose browser script opens the payment, `{ mode: 'sdk', provider, … }` ([PAYMENTS.md](PAYMENTS.md#cashfree-the-sandbox-spike)); `expiresAt` is when the hold ends |
| 400    | every cart refusal: `VALIDATION_ERROR` (a missing key or `policyVersion` included), `ITEM_NOT_FOUND`, `ITEM_UNAVAILABLE`, `INSUFFICIENT_STOCK`, `STORE_CLOSED`, `MODIFIER_*`, `MODIFIERS_NOT_ALLOWED`, `ORDER_WINDOW_CLOSED`, `ORDER_WINDOW_MIXED`, `BAD_REQUEST`                                                      |
| 401    | `UNAUTHORIZED`                                                                                                                                                                                                                                                                                                         |
| 403    | `VERIFICATION_REQUIRED` (flag `verify_email_to_order` on and the email not verified, or `verify_phone_to_order` on and `customerPhone` is not the account's verified phone, an admin exempt; `details: { email, phone }`, both may be true; a replay of an order already placed still answers)                         |
| 404    | `NOT_FOUND` (no such store, or it is not `ACTIVE`)                                                                                                                                                                                                                                                                     |
| 409    | `PAYMENTS_NOT_ENABLED`, `POLICY_CHANGED`, `CHECKOUT_EXPIRED` (`details: { orderId, orderNumber }`), `IDEMPOTENCY_KEY_REUSED`, `STORE_PAUSED`, `PRICE_CHANGED`, `ORDER_WINDOW_FULL`                                                                                                                                     |
| 413    | `PAYLOAD_TOO_LARGE`                                                                                                                                                                                                                                                                                                    |
| 429    | `RATE_LIMITED`: the write limiter, or a customer already holding `maxPendingCheckouts` unpaid checkouts ("You have too many checkouts waiting for payment…", `Retry-After` until the oldest hold lapses; nothing held; security scan F6)                                                                               |
| 503    | `PAYMENT_UNAVAILABLE` (no `details`; the provider's error is logged)                                                                                                                                                                                                                                                   |

### POST /checkout/quote

Code: `requireAuth` → `validate(quoteSchema)` → `checkout.controller.quoteCheckout` →
`checkout.service.quoteCheckout`. What placing this cart now would cost and promise, with nothing held or written. The
checkout page asks again on each cart change, so it has no `writeLimiter` (the flood guard covers every `/api`
request). Logged at `debug` only (an access line, [LOGGING.md](LOGGING.md)).

Body: the [cart](#the-cart-the-order-fields-of-post-checkout-and-checkoutquote) (`quoteSchema`), the same bounds, except that `customerPhone` may be missing; an `idempotencyKey` is ignored (a quote is never a
replay). The refusals are those of placing the order up to pricing: store open and `ACTIVE`, items on the menu and
available, options, a price the customer saw. Stock is not taken, so `INSUFFICIENT_STOCK` is only found when the order
is placed.

| Status | Code                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 200    | `{ quote: CheckoutQuoteDto }`: `{ total, etaMinutes: { low, high }, cancellationPolicy, preorder, payAtCounter }` (`payAtCounter`: true when the store's orders are paid at the counter, flag `pay_at_counter`, never on production; [PAYMENTS.md](PAYMENTS.md#paying-at-the-counter)); `total` in whole rupees, priced from the database; `high` is the time the order would be promised. For a pre-order cart `preorder` is `OrderPreorderDto` (else null), both ends of `etaMinutes` are the minutes until the pickup starts and `cancellationPolicy` is the pre-order rule |
| 400    | the cart's pricing refusals: `VALIDATION_ERROR`, `ITEM_NOT_FOUND`, `ITEM_UNAVAILABLE`, `STORE_CLOSED`, `MODIFIER_*`, `MODIFIERS_NOT_ALLOWED`, `ORDER_WINDOW_CLOSED`, `ORDER_WINDOW_MIXED`, `BAD_REQUEST`                                                                                                                                                                                                                                                                                                                                                                       |
| 401    | `UNAUTHORIZED`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 404    | `NOT_FOUND` (no such store, or it is not `ACTIVE`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 409    | `STORE_PAUSED`, `PRICE_CHANGED`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 413    | `PAYLOAD_TOO_LARGE`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### POST /orders/:id/cancel

Code: `requireAuth` → `writeLimiter` → `order.controller.cancelOrder` → `order.service.cancelOwnOrder` →
`cancel_order` RPC. The customer cancels their own order (P7-B PR 05b), judged by the cancellation terms the
order was placed with ([PAYMENTS.md](PAYMENTS.md#cancellation-policies)), the free minutes counted from payment
(`orders.paid_at`; `created_at` for an order from before P5). Body, optional: `{ refundPercent }`, a whole number 0–100,
the `cancel.refundPercent` the customer was shown and confirmed (a client deployed before it sends no body). It works from `AWAITING_ACCEPTANCE` (always a full
refund: the store has not said yes), `PLACED` and `PREPARING` (as the terms allow), and refunds the policy's share of the
total ([PAYMENTS.md](PAYMENTS.md#cancelling)). Answers 200 `{ order: OrderDto }`, with `status: "CANCELLED"` and
`statusReason: "CUSTOMER_CANCELLED"`; `order.cancelled` is emitted and the refund is asked for, all in the same
transaction ([PAYMENTS.md](PAYMENTS.md#refunds)). The status the terms were judged on goes to `cancel_order` as the
expected one, so an order the café moves while this request runs is 409 `NOT_CANCELLABLE`, not refunded by the wrong
stage's terms. The items go back in stock only before `PREPARING`.

- Only the owner: an `id` that is not a UUID, a missing order and someone else's order (its own store's staff included:
  they have the [board's cancel](#post-storesstoreidordersorderidstart-ready-cancel)) are all 404 `NOT_FOUND`.
- After the café broke its promise (`slaBreachedAt` set, [PAYMENTS.md](PAYMENTS.md#the-promise-and-its-breach)) the cancel is allowed from `PLACED` or `PREPARING` at 100% whatever the policy and its windows say, and the order's `cancel` field reads `refundPercent` 100 and no `until`; the refund's reason is `SLA_BREACH`.
- 409 `NOT_CANCELLABLE` when the terms no longer allow it: the free minutes are over, the store has started the order
  (unless its Custom policy still allows cancelling then), or the policy allows no cancellation. Always when the store
  moves the order while this request runs.
- 409 `NOT_CANCELLABLE` from `PLACED` or `PREPARING` while the flag `cancellation_by_customer` is off for the order's
  store (the policy's cancellation, P5.8; off by default), and the order's `cancel` field is null then. A cancel from
  `AWAITING_ACCEPTANCE` and one after a breach do not wait for the flag.
- 409 `NOT_CANCELLABLE` too for an order placed before orders kept their terms. An order with an online payment is
  cancellable like any other and is refunded.
- 409 `CANCEL_TERMS_CHANGED` when `refundPercent` was sent and the terms judged now refund less (the café started it, a
  cheaper window began): nothing is cancelled or refunded, and the client reloads the order to show the new amount.
  `cancel_order` commits exactly the percentage judged here (or 100), so the refund is never below what was confirmed.
- A pre-order (P7-B PR 14b) ignores the store's policy and the flag below: allowed at 100% until its run's cutoff, or the
  pickup a move gave it, and 409 `NOT_CANCELLABLE` after, unless the promise was broken
  ([PAYMENTS.md](PAYMENTS.md#pre-orders)). Its `cancel` field has that instant as `until` and `refundPercent` 100, and is
  null after it.
- 400 `VALIDATION_ERROR` for a `refundPercent` that is not a whole number 0–100, or any other field.
- A repeat is 200 with the order as it is, moves no stock and emits no event.

### Reviews

Code: `review.controller` → `review.service` → the `submit_review` RPC (P7 PR 02). The answer is `Cache-Control:
no-store`: it is the caller's own. The tables are in [SCHEMA.md](SCHEMA.md#store_reviews-item_ratings-rating_aggregates-and-review_blocked_words).

- **`POST /orders/:id/review`** (`reviewLimiter`) rates the caller's collected order, or changes the rating within 24
  hours of the first (`LIMITS.review.editHours`). Body: `rating` (1–5, whole), `comment?` (at most 500 characters; blank
  is none), `tags?` (each once, from `LIMITS.review.tags`: `great_taste`, `good_value`, `quick`, `friendly`, `late`,
  `cold`, `wrong_item`, `small_portion`) and `items?` (`[{ orderItemId, liked }]`, each a line of this order, once). A
  change replaces the comment, tags and thumbs whole. 201 for a new review, 200 for a change or an exact repeat (which
  writes nothing and emits no event). `ReviewDto`: `id`, `orderId`, `rating`, `comment`, `tags`, `items`, `status`
  (`FLAGGED` when the comment holds a word of `review_blocked_words`: it counts nowhere until an admin publishes it),
  `createdAt`, `updatedAt`, `editableUntil` (the earlier of `createdAt` + `LIMITS.review.editHours` and the order's
  collection + `reviewWindowDays`; no change is accepted after it).
  - 404 for an order that is not the caller's, its own store's staff included.
  - 409 `REVIEW_NOT_ALLOWED` when it is not collected, was collected `reviewWindowDays` ago or longer (an unpaid or
    abandoned order of the caller's is not collected), or the `reviews`
    flag is off for the caller at its store.
  - 409 `REVIEW_EXISTS` after the 24 hours.
  - 400 `VALIDATION_ERROR` with `details: { field: 'items' }` for a line of another order.

The reads and moderation (P7 PR 03): `review.controller` → `review.service` → `report_review` and `moderate_review`.
Every review write (a submit or change, a report, a decision) that changed something calls `invalidateRatings(storeId)`,
which drops `store_reviews:<storeId>`, `store:<storeId>`, `stores:list` and `menu:<storeId>`, so the list and the stars
change at once ([Caching](#caching)). Every list is newest first (`created_at`, then `id`), 20 a page; pass the answer's
`nextCursor` (`<created_at>|<id>`, null on the last page) back as `cursor`, and a cursor that is not one is 400.

- **`GET /stores/:storeRef/reviews`** (public): the store's `PUBLISHED` reviews as `{ reviews: PublicReviewDto[],
nextCursor }`; a `FLAGGED` or `HIDDEN` one is in no public read, nor in any score. The first page is cached under
  `store_reviews:<storeId>`. `:storeRef` resolves as for `GET /stores/:storeRef`: an unknown store or one that is not
  `ACTIVE` is 404. `PublicReviewDto`: `id`, `rating`, `comment`, `tags`, `items` (`[{ menuItemId, name, liked }]`, the
  name as ordered), `createdAt` and `author`: the writer's first name and the initial of their last name ("Asha S."), a
  one-word name as it is, and "A customer" for a deleted account; never the surname, the user id or the order.
- **`GET /stores/:storeId/reviews/manage?status=&rating=&cursor=`** (`reviews.manage`: the owner and managers): every
  review of the store, or those of one `status` (`PUBLISHED`, `FLAGGED`, `HIDDEN`) and/or one `rating` (1–5), as
  `{ reviews: ManagedReviewDto[], nextCursor }`. `ManagedReviewDto` is the public one plus `storeId`, `storeName` (the
  café's name now, whatever its status), `orderId`, `status`, `reported` (`{ reason, at }` or null) and
  `moderated` (`{ reason, at }` or null). Never cached.
- **`POST /stores/:storeId/reviews/:reviewId/report`** (`reviews.manage`, `writeLimiter`): body `{ reason }` (1–200
  characters, `LIMITS.review.reasonMax`). A `PUBLISHED` review becomes `FLAGGED`: it leaves every public read and score
  until an admin decides, and `review.reported` is emitted (`{ from, to }`, never the reason). 200 `{ review }` also for
  a review already `FLAGGED` or `HIDDEN` (a repeat): nothing is written and no event is emitted. Another store's review,
  or an id that is not a UUID, is 404 `NOT_FOUND` "Review not found."
- **`GET /admin/reviews?status=&rating=&cursor=`** (admin): every store's reviews of one `status`, `FLAGGED` when none is sent
  (the blocked-word holds and the stores' reports), as `ManagedReviewsPageDto`.
- **`PATCH /admin/reviews/:id`** (admin, `writeLimiter`): body `{ status: 'PUBLISHED' | 'HIDDEN', reason }` (1–200
  characters). Published, the review counts again; hidden, it counts nowhere. Emits `review.moderated` (`{ from, to }`)
  and an `audit_log` row (`review.changed`, the status only) naming the admin. A review already at that status: 200,
  nothing written. An unknown review is 404. An admin without the second factor is 403 `MFA_REQUIRED`, as on every
  admin route.

### Complaints

Code: `complaint.controller` → `complaint.service` → the `open_complaint` and `answer_complaint` RPCs (P7-B PR 07). Every
answer is `Cache-Control: no-store`: it holds a customer's own words. The list of states is in
[SCHEMA.md](SCHEMA.md#complaints).

- **`POST /orders/:id/complaints`** (`complaintLimiter`) reports a collected order to its store. Body: `kind`
  (`WRONG_ITEM`, `MISSING_ITEM`, `QUALITY`, `LATE`, `REFUND` or `OTHER`) and `body` (1–1000 characters). 201, `OPEN`; or
  `ESCALATED` straight away when the customer had more than `complaintReviewLimit` complaints upheld in 30 days, and then no
  store ever sees it: that would tell it of complaints at other stores.
  - 404 for an order that is not the caller's, its own store's staff included.
  - 409 `COMPLAINT_WINDOW_CLOSED` when it is not collected, or was collected `complaintWindowHours` ago or longer.
  - 409 `COMPLAINT_EXISTS` when it was already reported to the store, answered or not.
- **`POST /me/complaints`** (`complaintLimiter`) writes to the grievance officer (an admin): the same body plus `orderId?`,
  one of the caller's own placed orders, in any status; a checkout never placed (`PENDING_PAYMENT`, `ABANDONED`) is 404, so leave
  `orderId` out for one. No store sees it. 409 `COMPLAINT_EXISTS` while the officer already has an open
  one about that order, or when
  the caller has 5 unanswered ones that went straight to an admin (`OPEN_COMPLAINTS_MAX`). This is also how a customer disagrees with a store's answer.
- **`GET /me/complaints`** is the caller's own, newest first, at most 200.
- **`GET /stores/:storeId/complaints`** (`complaints.decide`) and **`GET /admin/complaints`** (every complaint that reached an
  admin) take `status?`: `open` (the default, everything not yet resolved, oldest first) or `resolved` (newest first). At most
  200 rows.
- **`POST /stores/:storeId/complaints/:complaintId/decide`** answers an `OPEN` one. Body: `decision` and `note?` (up to 500
  characters). `PUT_RIGHT` or `DECLINED` resolves it and the customer reads the note; `DECLINED` needs one.
  `REFUND_ASKED` hands it to an admin; the store and the admin read the note, the customer never does.
- **`POST /admin/complaints/:complaintId/resolve`** answers an `ESCALATED` one with `PUT_RIGHT` or `DECLINED`, the same way.
  One still with its store is 404. No route moves money: a refund of a collected order waits for P5.
- The same answer again is 200, changes nothing (the first note stays) and emits no event. Any other answer to a complaint
  already resolved or handed over is 409 `INVALID_STATUS_TRANSITION`, and so is a store's once its 48 hours are over.
- **A photo** (P7-B PR 07b) is sent after the complaint, so one that fails never loses the words. Only who wrote the complaint
  sends it (else 404), in the three steps of a [store's photo](#photo-uploads) under `/complaints/:complaintId/photo-uploads`
  (`uploadLimiter`, the same types and sizes). `complete` puts it on the complaint and answers the complaint; a repeat changes
  nothing.
  - 400 `UPLOAD_INVALID` (`state`) when it already has a photo that did not fail, or is about no order; also when
    `COMPLAINT_PHOTO_UPLOADS_PER_DAY` uploads were started for it in the last day (failed ones too: a failed decode cost the worker as much, scan F7), and on `complete`
    for an upload that can no longer go on the complaint, before it is queued for decoding (security scan F9).
  - 409 `INVALID_STATUS_TRANSITION` once it is answered.
- **`GET /complaints/:complaintId/photo`** is the picture itself (`private, no-store`): for who wrote the complaint, its store's
  `complaints.decide`, and an admin once it was escalated. Anyone else, and a photo not `READY`, is 404 `NOT_FOUND`. There is no
  URL that works without the token. It is deleted 90 days after the complaint closed.

### Pre-orders

Code: `requireAuth` → `requireStore('preorders.manage')` (MANAGER and OWNER; STAFF and ADMIN get 403,
[PERMISSIONS.md](PERMISSIONS.md)) → `writeLimiter` and `validate(…)` on the writes → `orderWindow.controller` →
`orderWindow.service` → the `save_order_window`, `change_order_window_run` and `delete_order_window` RPCs (P7-B PR 09,
[SCHEMA.md](SCHEMA.md#order-window-functions)). A pre-order (an "order window") is a store's rule for selling chosen items
until a cutoff and handing them over at a set time; each dated occurrence is a run. A customer orders one through
[`POST /checkout`](#post-checkout) with its `windowRunId` (P7-B PR 11); the `order_windows` flag is on since
P7-B PR 14b. A pre-order of another store, a deleted one or an
unknown or malformed id is 404 `NOT_FOUND` "Pre-order not found.".

- **`GET /stores/:storeId/order-windows`** lists the store's live pre-orders, oldest first, at most 50
  (`ORDER_WINDOW_LIMITS.perStore`), each with its items and its next 4 runs whose pickup is not over.
  **`GET …/:windowId`** is one of them.
- **`POST /stores/:storeId/order-windows`** creates one (201) and **`PATCH …/:windowId`** replaces it whole, as the form holds
  it (200). Body, all fields required (`null` where it says so):

  | Field                                   | Type           | Rules                                                                                                                    |
  | --------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------ |
  | `name`                                  | string         | trimmed, 1–40 characters                                                                                                 |
  | `repeatWeekdays`                        | number[]       | ISO weekdays 1 (Monday) to 7, no repeats; `[]` for a one-off                                                             |
  | `onceOn`                                | string \| null | `YYYY-MM-DD`; set exactly when `repeatWeekdays` is empty                                                                 |
  | `opensDaysBefore`, `cutoffDaysBefore`   | number         | whole number, 0–13: days before the pickup day                                                                           |
  | `opensAt`                               | string \| null | `HH:MM`, store-local; null only for a one-off, which then takes orders from the moment it is saved                       |
  | `cutoffAt`, `pickupFrom`, `pickupUntil` | string         | `HH:MM`, store-local                                                                                                     |
  | `maxOrders`                             | number \| null | whole number, 1–10000, orders per run; null for no limit                                                                 |
  | `allowModifiers`, `allowNotes`          | boolean        | whether customers may pick options and write a note                                                                      |
  | `items`                                 | object[]       | 1–50 distinct `{ menuItemId, maxQty, fixedOptionIds }`; `maxQty` 1–10000 or null; `fixedOptionIds` at most 20 option ids |

  Times must be in order: orders open before they close, close by the time pickup starts, and pickup ends after it starts
  (`opensAt` compared with `opensDaysBefore`, `cutoffAt` with `cutoffDaysBefore`). A store holds at most 50 live pre-orders.
  With `allowModifiers` on, `fixedOptionIds` are ignored (stored empty). With it off, each item's `fixedOptionIds` must be a
  choice a customer could make for every one of the item's option groups (its group's minimum to maximum selection): the choice
  its batch is cooked with. A save brings the future runs in line: a run still before its cutoff, with no orders and not
  moved by hand takes the new times (and keeps its id), one on a day that is no longer a pickup day goes, missing ones are
  added up to `orderWindowHorizonWeeks` ahead. Saving the same pre-order again is 200 and leaves no event; a change emits
  `order_window.saved` and one `order_window.changed` audit row (two when both the pre-order and its items changed: the
  items' row is `{ items: [old, new] }`).
  - 400 `VALIDATION_ERROR`: a bound or the time order above; an item that is not on this store's menu any more or archived
    (`details.field` `items`); a fixed choice that is not one of the item's options (`items`); more than 50 pre-orders.
  - 400 `MODIFIER_CHOICE_REQUIRED` (`details: { field: 'items' }`): options off, and an item's group has fewer or more fixed
    choices than it allows. "Customers may not choose options here, so pick the choice each item is made with."
  - 404 `NOT_FOUND` on a `PATCH` of a pre-order that is not this store's or is deleted.

- **`DELETE /stores/:storeId/order-windows/:windowId`** ends a pre-order: 204, a repeat too. Its future runs without orders
  go; a run with orders stays so its customers can collect. Emits `order_window.deleted`. Another store's or an unknown id is 404.
- **`PATCH /stores/:storeId/order-windows/:windowId/runs/:runId`** changes one run alone ("Change this one", "Skip") and
  answers 200 with the whole pre-order. Body, one of two shapes (extra fields are 400): `{ skipped: boolean }`, or
  `{ pickupOn, opensAt, opensDaysBefore, cutoffAt, cutoffDaysBefore, pickupFrom, pickupUntil }` (the same field rules and
  time order as above). `opensAt` and `opensDaysBefore` come together or not at all: left out, the run keeps its opening as
  stored (an opens-now one-off's, to the second, even further out than 13 days); the rest are required. The run is then `changed`, and a later edit of the pre-order
  leaves it as it is. A change that alters nothing is 200 with no event; a newly skipped run emits `order_window.run_skipped`,
  any other change `order_window.run_changed`.
  - Skipping a run with orders cancels its `PLACED` and `PREPARING` ones with a full refund. Moving a run's cutoff or
    pickup moves its orders' pickup times (and, on another day, their pickup tokens), notifies each paid customer and
    reopens free cancelling until the new pickup (not for a `READY` order, which no cancel takes: its notice only gives
    the new time) ([PAYMENTS.md](PAYMENTS.md#pre-orders),
    [SCHEMA.md](SCHEMA.md#order-window-functions)).
  - 400 `VALIDATION_ERROR` "Some orders for this pickup are ready. Hand them over before skipping it.": skipping a run with
    a `READY` order (no cancel path takes a ready order); nothing changes.
  - 400 `VALIDATION_ERROR`: times out of order, or the new pickup already over; `details.field` `pickupOn` when another run of
    this pre-order is already on that day.
  - 409 `INVALID_STATUS_TRANSITION` "This pickup is over and can no longer be changed.": the run's pickup has ended.
  - 404 `NOT_FOUND`: no such run in this pre-order.

**Ordering one (P7-B.5).** While `order_windows` is on, a cart is either ordinary or every line is an item of one run's
window (`server/src/domain/preorder.ts`). A pre-order skips the store's hours and pause. A run that is not open (or a
pre-order item with none open) is 400 `ORDER_WINDOW_CLOSED`; items of two pre-orders, or pre-order and ordinary items,
are 400 `ORDER_WINDOW_MIXED`; a run or item with no places left is 409 `ORDER_WINDOW_FULL` (checked by
`create_checkout`, so a quote does not report it). All three carry
`details: { kind: 'preorder', runId, menuItemId, name, available }`, unused fields null. A window without options refuses
a chosen option (400 `MODIFIERS_NOT_ALLOWED`) and charges the item with its fixed choices. With the flag off a sent
`windowRunId` is ignored.

#### GET /stores/:storeId/order-window-runs

The board's Pre-orders lane: `requireStore('orders.view')` → `order.controller.listStoreRuns` →
`preorder.service.listStoreRuns`. `{ runs: StoreRunDto[] }`: the store's runs that have opened, are not skipped and whose
pickup has not ended, soonest pickup first; a deleted pre-order's run only while it has orders. Empty while
`order_windows` is off.

`GET …/:runId/prep-list` (`orders.view`) answers `{ prepList: PrepListDto }`: totals over the run's paid orders that are
not cancelled or rejected, per item and per option, with the lines' notes, most first. Each item's `noteGroups` is its
notes grouped by trimmed text (case as written): `{ note, quantity, tokens }`, the units asking for it and those orders'
pickup tokens, most units first. `notes` (one per noted line, unordered for display) stays for older clients.

`POST …/:runId/transition` (`requireStore('orders.transition')` → `writeLimiter` → `validate(transitionRunSchema)`): body
`{ status: 'PREPARING' | 'READY' }` and nothing else. Moves every order of the run through the single-order move
([SCHEMA.md](SCHEMA.md#pre-order-batch-functions)); `READY` takes only orders already `PREPARING`. 200 `{ moved }`, 0 for
a repeat; 409 `INVALID_STATUS_TRANSITION` "Orders can still arrive until the cutoff. Start the batch after it.".

On all three, another store's run or an unknown or malformed id is 404 `NOT_FOUND` "Pre-order not found.".

### Store banner

P7-B.4. The slides at the top of a store's menu (`MenuResponse.banner`) and over the store list
(`{ stores, banner }`), behind the `announcements` flag (read per request; off: no `banner` field at all). The banner is
built on every read by `domain/banner.ts` from the cached menu's source, so a slide starts and ends on time even from the
cache. In this order, at most `site_settings.max_banner_slides` (5):

1. **Urgent, automatic**: `CLOSING_SOON` ("Last orders in N min", while the open state is `CLOSING_SOON`); `PREORDER`
   (one per pre-order run taking orders now, id `run:<runId>`, with `orderWindowRunId`; only while the `order_windows`
   flag is on); `OPEN_LATE` ("Open till 11:00 PM today", while a special-hours day closes later than the week's hours).
2. **Posted**: the store's `announcements` whose `startsAt` has come and `endsAt` has not, by `position`.
3. **From the menu, automatic**: `TRENDING` (items with at least `trending_min_orders` orders in the last
   `trending_window_minutes`, at most 3; `trending_items()`) and `NEW` (items added within `new_item_days`, newest 3).

A store switches automatic slides off with `bannerAutoOff` ([PATCH /stores/:storeId/settings](#patch-storesstoreidsettings)).
While `TRENDING` is on, the cached menu lives at most `TRENDING_MAX_AGE_MS` (60 s) however long `PUBLIC_READ_TTL_MS` is.
The store list's `banner` holds only the platform's posted notices (cached as `banner:platform`).

Posted slides. Code: `requireAuth` → `requireStore('announcements.manage')` (MANAGER and OWNER; STAFF and ADMIN 403)
→ `writeLimiter` (writes) → `validate` → `announcement.controller` → `announcement.service`. The admin routes
(`/admin/announcements…`, `requireAdmin`) work the same on the platform's notices (`store_id` null), which take no
photo and no item. Another store's slide, or a deleted one, is 404.

- **`GET`** lists the slides that have not ended (scheduled ones too), by `position`, at most 50.
- **`POST`** body (`createAnnouncementSchema`, strict): `kind` (`SPECIAL`, `HOLIDAY`, `ANNOUNCEMENT`, `PROMOTION`),
  `title` (1–60), `body` (≤ 200, `""` or null for none), `imageUploadId` (a processed upload of the store),
  `menuItemId` (a live item of the store, else 400 with `details.field: "menuItemId"`), `position` (0–32767; default
  after the last), `startsAt` (ISO; default now), `endsAt` (ISO, after `startsAt`; null for none). More than
  `site_settings.max_active_announcements` (3) slides live or scheduled is 409 `ANNOUNCEMENT_LIMIT_REACHED`
  (`details: { max }`), checked in the database under a lock.
- **`PATCH`** takes any of those fields (at least one); `imageUploadId: null` or `menuItemId: null` removes it. An end
  not after the start (the one sent against the one stored) is 400 `VALIDATION_ERROR` with `details.field: "endsAt"`.
- **`DELETE`** takes the slide down (soft): 204, a repeat too.

Every write is audited (`announcement.changed`) and drops the store's cached menus (a platform notice: `banner:platform`).
The client hides a posted slide a customer dismissed on that device (`khanha_banner_dismissed`); automatic slides cannot be
dismissed.

### POST /orders/:id/abandon

Code: `requireAuth` → `writeLimiter` → `checkout.controller.abandonCheckout` → `checkout.service.abandonCheckout`.
The customer lets an unpaid checkout go and its stock goes back (`abandon_checkout`, reason `CUSTOMER_CANCELLED`).
No body. Answers 200 `{ order: OrderDto }`, with `status: "ABANDONED"`.

- Only the owner: an `id` that is not a UUID, a missing order and someone else's order are all 404 `NOT_FOUND` "Order
  not found."
- An order past `PENDING_PAYMENT` (paid, placed, collected, …) is 409 `INVALID_STATUS_TRANSITION`.
- A repeat is 200 with the order as it is, and emits no event.
- The order's `idempotencyKey` is kept: a retry of the same checkout must not start a second one (it is 409
  `CHECKOUT_EXPIRED`).

### POST /orders/:id/payment/confirm

Code: `requireAuth` → `writeLimiter` → `checkout.controller.confirmPayment` →
`checkout.service.confirmCheckoutPayment` → `payment.service.confirmPaidOrder`. The customer is back from the payment
page. The browser's return decides nothing: the payment's own provider is asked server to server, and `confirm_payment`
([SCHEMA.md](SCHEMA.md#confirm_payment)) acts on the answer. No body. The controller logs `Payment confirm`.

- Paid: 200 `{ order: OrderDto }`, `status: "PLACED"`, or `AWAITING_ACCEPTANCE` when the store must accept it first ([PAYMENTS.md](PAYMENTS.md#acceptance)), `payment.state: "PAID"`.
- Every 200 also carries `order.cancel`, the owner's cancel offer as [`GET /orders/:id`](#get-ordersid) words it (null
  when they may not cancel), so the order page shows it before it reads the order again. When the offer cannot be read
  the field is left out (logged `Cancel offer unavailable`): the payment's answer stands and the page reads the order
  again.
- Failed: 200 with the order still `PENDING_PAYMENT` and `payment.state: "FAILED"`; the client offers Try again
  ([session](#post-ordersidpaymentsession)) or Cancel ([abandon](#post-ordersidabandon)).
- Still pending at the provider: 409 `PAYMENT_NOT_COMPLETED` with `details: { orderId, orderNumber }`. The hold lasts, and
  asking again or the provider's [webhook](#post-webhooksprovider) confirms it once the money lands.
- The hold gone (`ABANDONED` or past `hold_expires_at`) with nothing paid: 409 `CHECKOUT_EXPIRED`. A payment that lands
  on an abandoned order is refunded in full (`LATE_PAYMENT`, [PAYMENTS.md](PAYMENTS.md)) unless its stock could be
  taken again.
- An order already past checkout is answered as it is (200). Confirming twice is harmless.
- An `id` that is not a UUID, a missing order and someone else's order are all 404 `NOT_FOUND` "Order not found."

| Status | Code                                                                                        |
| ------ | ------------------------------------------------------------------------------------------- |
| 200    | `{ order: OrderDto }` (paid, failed, or already past checkout)                              |
| 401    | `UNAUTHORIZED`                                                                              |
| 404    | `NOT_FOUND`                                                                                 |
| 409    | `PAYMENT_NOT_COMPLETED`, `CHECKOUT_EXPIRED` (both with `details: { orderId, orderNumber }`) |
| 429    | `RATE_LIMITED`                                                                              |

### POST /orders/:id/payment/session

Code: `requireAuth` → `writeLimiter` → `checkout.controller.paymentSession` → `checkout.service.newPaymentSession`.
Try again after a failed or left payment page, while the hold lasts. No body. The same provider order is asked for again
(its create is idempotent on our order id), through the payment's own provider, and the answer is a
[`CheckoutDto`](#post-checkout): 200 `{ order, payment }`, with `payment: null` once the order is paid. Logged as
`Payment session renewed`.

- A checkout let go or whose hold ran out is 409 `CHECKOUT_EXPIRED`; someone else's order or a bad id is 404 `NOT_FOUND`.
- 503 `PAYMENT_UNAVAILABLE` when the provider cannot make the order; as for a checkout, the order is let go and its stock freed.

### POST /webhooks/:provider

Code: `app.use('/api/webhooks', webhookRouter)` in `server/src/app.ts` → `webhookLimiter` →
`express.raw({ type: 'application/json', limit: '256kb' })` → `webhook.controller.receiveWebhook`
([PAYMENTS.md](PAYMENTS.md#webhooks) has the flow). Called by a payment provider, never by the app: no token, no
`X-Client-Version`. It is mounted before the flood limiter, the body-size pre-check and `express.json()`, because the
signature is computed over the raw bytes. Its own per-IP limiter is `RATE_LIMIT_WEBHOOK_MAX` (default 600 a window,
[DEPLOYMENT.md](DEPLOYMENT.md)); it runs first, so a flood is refused before its body is read.

- The adapter checks the signature on the raw body. A bad or missing one is 400 `BAD_REQUEST` "The webhook could not be
  verified." with a `warn` line `Webhook signature refused` (field `provider`); nothing is kept.
- A good one is kept once in the `payment_events` inbox (a retried delivery is ignored, keyed by provider and event
  id) with a `payment.webhook_received` event, and answered 200 `{ received: true }` at once. The worker acts on it
  ([JOBS.md](JOBS.md)). The `info` line `Webhook received` carries `provider`, `kind`, `status` and `duplicate`.
- An unknown provider, `fake` while `PAYMENT_PROVIDER` is not `fake` (never in production), or a provider whose keys
  are not set here is 404 `NOT_FOUND` (an unconfigured one was a 503 that any anonymous POST could use to trip the 5xx
  alarms: security scan F11, 27 December 2026).

| Status | Code                                           |
| ------ | ---------------------------------------------- |
| 200    | `{ received: true }` (a repeat too)            |
| 400    | `BAD_REQUEST` (signature refused)              |
| 404    | `NOT_FOUND` (unknown or unconfigured provider) |
| 413    | `PAYLOAD_TOO_LARGE` (a body over 256 KB)       |
| 429    | `RATE_LIMITED` (the webhook limiter)           |

### GET /stores/:storeId/orders

Code: `requireAuth` → `requireStore('orders.view')` → `validate(listOrdersQuerySchema, 'query')` →
`order.controller.listStoreOrders` → `order.service.listStoreOrders`.

One store's board: **every active order** (`PLACED`, `PREPARING`, `READY`) across all customers, oldest first up to a safety bound of 500 (`ACTIVE_ORDERS_HARD_MAX`), plus the newest `staffOrderListLimit` finished ones (`COLLECTED`, `CANCELLED`, and from P5 `REJECTED`, `EXPIRED`; `AWAITING_ACCEPTANCE` counts as active; `PENDING_PAYMENT` and `ABANDONED` are never listed; the store's own setting, default 100), newest first overall; `?status=` as in [GET /orders](#get-orders) (an active status returns all of it, a finished one the newest `staffOrderListLimit`). Each order carries `prep` (below). `requireStore` answers 404 for a store the caller may not know about (unknown, or not `ACTIVE` with
no access there) and 403 `FORBIDDEN` for a visible store where their access does not hold `orders.view`
([PERMISSIONS.md](PERMISSIONS.md#store-roles)). A `:storeId` that is not a UUID is 404.

**The prep order (P7-B.8).** `prep` is `{ position, batch }` on a `PLACED` order and null on any other. `position` is
the order's place in the kitchen's line, from 0: orders placed less than the store's `prepGroupMinutes` after the first
of their group are lined up same dish first, then same category, then oldest (`server/src/domain/prepOrder.ts`); at 0 it
is plain oldest first. A pre-order whose run has not closed has no `prep`. `batch` is `{ kind: "ITEM" | "CATEGORY", label, quantity }` for neighbours that can be cooked
together (`quantity` counts all their units of that dish or category), else null. Items under "Others" match on the
dish only. The list itself stays newest first, and tokens, the promised time and `createdAt` do not change. No other
endpoint sends `prep`.

### GET /stores/:storeId/settings

Code: `requireAuth` → `requireStore('settings.edit')` → `store.controller.getStoreSettings` →
`storeSettings.service.getStoreSettings`. Returns `{ settings: StoreSettingsDto }`: `maxQuantityPerItem` (1–50, default
10), `lowStockThreshold` (0–50, 5), `staffOrderListLimit` (1–500, 100), `lastOrderMinutesBeforeClose` (0–240, 0;
stored only, enforced from P2 PR 06), `staffCanEditStock` (boolean, default true: whether staff may change stock) and the six wait settings of P6 PR 1: `etaBaseMinutes` (1–120, 15), `etaExtraItemMinutes` (0–10, 1), `etaParallelOrders` (1–20, 2), `etaQueueMinutes` (0–20, 3), `etaBufferMinutes` (0–30, 3) and `etaMaxMinutes` (10–240, 90), and `prepGroupMinutes` (0–30, 5; 0 = off, P7-B.8), `bannerAutoOff` (the automatic banner slides switched off, any of `CLOSING_SOON`, `OPEN_LATE`, `PREORDER`, `NEW`, `TRENDING`; default `[]`, P7-B.4) and the four of P5.5 and P5.9: `acceptanceMode` (`AUTO`, `LIMITED_ITEMS` or `ALL`, default `LIMITED_ITEMS`), `acceptanceTimeoutSeconds` (60–900, 300), `slaBufferMinutes` (0–60, 10) and `pickupWindowMinutes` (10–240, 30: how long a `READY` order waits at the counter before it expires, P5.9), `allowOrderNotes` (boolean, default true, P7-B.5), and `whatsappInboxEnabled` (boolean, default true: "Message the café" may hand a WhatsApp chat to the staff inbox, P7-B.3b; audited as `store_chat.changed`) ([CONFIGURATION.md](CONFIGURATION.md#store-settings)). Read through the 10 s cache (`store_settings:<id>`). `settings.edit` is held by
MANAGER and OWNER (staff: 403; a store the caller may not know: 404). The public store (`GET /stores`) never shows them;
only `MenuResponse.rules` carries two.

### PATCH /stores/:storeId/settings

Code: `requireAuth` → `requireStore('settings.edit')` → `writeLimiter` → `validate(updateStoreSettingsSchema)` →
`store.controller.updateStoreSettings` → `storeSettings.service.updateStoreSettings`.

Body: any of the fields above (at least one); a value outside its bounds, not a whole number or not a number (not a boolean for `staffCanEditStock` or `allowOrderNotes`, an unknown slide in `bannerAutoOff`) is 400
`VALIDATION_ERROR`; a repeated slide in `bannerAutoOff` is accepted and saved once. A `etaMaxMinutes` below `etaBaseMinutes` (the one sent against the other's stored value) is 400 `VALIDATION_ERROR` with `details: { field: "etaBaseMinutes" | "etaMaxMinutes" }` (`etaBaseMinutes` when only the base was sent, else `etaMaxMinutes`). Answers `{ settings: StoreSettingsDto }`. The write goes through the Data API with the `x-actor` and
`x-request-id` headers, so `stores_settings_audit` records one `store_settings.changed` row with the actor and their store
role, and drops `store_settings:<id>`, `store:<id>`, `store` and the store's menus, so the next menu shows the new rules.

### PATCH /stores/:storeId/orders/:orderId/status (removed in P6 PR 5)

Answers 404 ("No route matches"). The [board's commands](#post-storesstoreidordersorderidstart-ready-cancel) replaced
it: `PREPARING` is `start`, `READY` is `ready`, `CANCELLED` is `cancel`, and `COLLECTED` is
[`collect`](#post-storesstoreidordersorderidcollect) with `{ "method": "MANUAL" }`. The same release removed
`customerPhone` from `OrderDto`. Client 0.6.0 is the first that needs neither, so raise `min_client_version` to
`0.6.0` when this reaches an environment ([Client version gate](#client-version-gate)).
`server/test/unit/retired-routes.safe.test.ts` fails if any source names the route again.

### POST /stores/:storeId/orders/verify-pickup

Code: `requireAuth` → `requireStore('orders.transition')` → `pickupVerifyLimiter` → `validate(verifyPickupSchema)` →
`order.controller.verifyPickup` → `pickup.service.verifyPickup`.

Body: `{ code }`, the six digits a customer typed or the text of the pickup card's QR (`fp1:<orderId>:<code>`), at most 64
characters. The service compares the code, in constant time, with the code of each of this store's `READY` orders and of
those `EXPIRED` within the last 24 hours (counted from the order's `pickupDeadline`, from `updated_at` for one that expired before deadlines were recorded), whatever their business date (at most 500 are read). Every candidate is compared,
so the time taken does not say which one matched. Six digits are a small space: two orders can share a code, so the answer is a list and staff choose by the token the
customer shows. The staff DTOs carry no code. The code is never logged; the controller logs `Pickup code matched` with the count only.

A scanned QR names one order, so it is judged as `collect` judges a code: an order with five wrong codes is 423
`PICKUP_LOCKED`, and a wrong code counts against the order (through `collect_order`, which collects nothing then). A
typed code names no order: the per-account limit is its brake, and a locked order never matches one. The active list is
limited in the query (`READY`, or `EXPIRED` within the window), so old expired orders cannot crowd out a ready one.

| Status | Code                  | When                                                                                                        |
| ------ | --------------------- | ----------------------------------------------------------------------------------------------------------- |
| 200    |                       | `{ orders: OrderDto[] }`, one or more                                                                       |
| 400    | `VALIDATION_ERROR`    | `code` missing, or not six digits or a pickup QR payload                                                    |
| 400    | `PICKUP_CODE_INVALID` | nothing collectable matches. The same answer for a wrong code, another store's order and an order collected |
| 401    | `UNAUTHORIZED`        | see [Authentication](#authentication)                                                                       |
| 403    | `FORBIDDEN`           | a visible store where the caller lacks `orders.transition`                                                  |
| 404    | `NOT_FOUND`           | `:storeId` not a UUID, or a store the caller may not know                                                   |
| 409    | `PICKUP_CODES_OFF`    | no `PICKUP_CODE_SECRET` in this environment: there are no codes to check                                    |
| 423    | `PICKUP_LOCKED`       | a scanned QR of an order with five wrong codes: only `MANUAL` at `collect` hands it over                    |
| 429    | `RATE_LIMITED`        | `RATE_LIMIT_PICKUP_VERIFY_MAX` (30) checks per window per account, shared with `collect`                    |

### POST /stores/:storeId/orders/:orderId/collect

Code: `requireAuth` → `requireStore('orders.transition')` → `pickupVerifyLimiter` → `validate(collectOrderSchema)` →
`order.controller.collectStoreOrder` → `order.service.updateOrderStatus` (to `COLLECTED`) → `collect_order` RPC.

Body: `{ method: 'QR' | 'CODE', code }` (six digits) or `{ method: 'MANUAL' }`. The API compares the code to the order's
and passes the verdict to `collect_order`, which counts a wrong code against the order and, after five, refuses `QR` and
`CODE` (`PICKUP_LOCKED`) under the order's lock, so parallel guesses cannot pass the limit. `MANUAL` (staff checked the
name and token) always works and is audited with the member's name. The server checks a code whenever the method
is `QR` or `CODE`; the `pickup_qr` flag ([CONFIGURATION.md](CONFIGURATION.md)) only tells the board whether to ask for one.
Collecting settles the store's share in the same transaction ([PAYMENTS.md](PAYMENTS.md#settlement-and-the-pickup-window)); an `EXPIRED` order may be collected late and moves no money again.
A repeat on a collected order is 200 with no second event. An order that is neither `READY` nor `EXPIRED` is 409 `INVALID_STATUS_TRANSITION`.

| Status | Code                         | When                                                                                                                                                                                                                                                                                                  |
| ------ | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200    |                              | `{ order: OrderDto }` as `COLLECTED`, or unchanged for a repeat                                                                                                                                                                                                                                       |
| 400    | `VALIDATION_ERROR`           | `method` not one of `QR`, `CODE`, `MANUAL`, or a `code` missing or not six digits                                                                                                                                                                                                                     |
| 400    | `PICKUP_CODE_INVALID`        | the code is not this order's (counted against it)                                                                                                                                                                                                                                                     |
| 401    | `UNAUTHORIZED`               | see [Authentication](#authentication)                                                                                                                                                                                                                                                                 |
| 403    | `FORBIDDEN`                  | a visible store where the caller lacks `orders.transition`                                                                                                                                                                                                                                            |
| 404    | `NOT_FOUND`                  | no such order, or an order of another store                                                                                                                                                                                                                                                           |
| 409    | `INVALID_STATUS_TRANSITION`  | the order cannot be collected from its status                                                                                                                                                                                                                                                         |
| 409    | `ANNOUNCEMENT_LIMIT_REACHED` | `POST` and `PATCH /stores/:storeId/announcements…` and `/admin/announcements…`: more posted slides live or scheduled than `max_active_announcements` (from `announcements_enforce_limit`). "At most {max} posted slides can be up or scheduled at once. End or delete one first.", `details: { max }` |
| 409    | `PICKUP_CODES_OFF`           | `QR` or `CODE` with no `PICKUP_CODE_SECRET` here; `MANUAL` still works                                                                                                                                                                                                                                |
| 423    | `PICKUP_LOCKED`              | five wrong codes for this order; only `MANUAL` collects it now                                                                                                                                                                                                                                        |
| 429    | `RATE_LIMITED`               | the pickup check limit, shared with `verify-pickup`                                                                                                                                                                                                                                                   |

### GET /stores/:storeId/orders/:orderId

Code: `requireAuth` → `requireStore('orders.view')` → `order.controller.getStoreOrder` → `order.service.getStoreOrder`.

The board's detail sheet (P6.4): `{ order: OrderDetailDto }`, with the `timeline` of [GET /orders/:id](#get-ordersid) where
`by` is the first name of the member who moved the order, `customer` or `system`. Another store's order, an id that is not
a UUID, or an order the board never lists (waiting for payment, abandoned) is 404 `NOT_FOUND`. Like every store order
payload it carries `hasPhone`; the number itself only comes from [reveal-phone](#post-storesstoreidordersorderidreveal-phone).

### POST /stores/:storeId/orders/:orderId/start, /ready, /cancel

Code: `requireAuth` → `requireStore('orders.transition')` → `writeLimiter` → (`cancel`: `validate(cancelStoreOrderSchema)`) →
`order.controller.startStoreOrder` /
`readyStoreOrder` / `cancelStoreOrder` → `order.service.updateOrderStatus` → `update_order_status` RPC (`cancel_order`
for `cancel`).

The board's commands (P6.4): `start` moves the order to `PREPARING`, `ready` to `READY`, `cancel` to `CANCELLED`. `start`
and `ready` take no body. `cancel` takes an optional body `{ reason?, note? }`, strict (an unknown key is 400):
`reason` is `OUT_OF_STOCK`, `TOO_BUSY`, `CLOSING` or `OTHER`; `note` is trimmed text of at most 200 characters. No body
(the client deployed before P5.8) means reason `OTHER`. A cancel always refunds a paid order in full (reason
`STORE_CANCELLED`, in the same transaction) and works from `PLACED` or `PREPARING`; the items go back in stock only
before `PREPARING`, because a started order's food is used ([PAYMENTS.md](PAYMENTS.md#cancelling)). The order then reads
`statusReason` (the reason); the note stays on the store's side; `order.cancelled` carries `by: "STORE"` and the reason.
With [collect](#post-storesstoreidordersorderidcollect) they are the only way an order moves
through the API. `requireStore` answers first (404 or 403, as above). An order of another store is 404 through this
store's route, even for a member of both stores. The caller's standing is recorded as the actor's `storeRole` with the
event and the audit row.

Allowed transitions (`ALLOWED_TRANSITIONS` in `server/src/services/order.service.ts`: the staff moves of `ORDER_MACHINE`,
`server/src/domain/orderMachine.ts`, among the original five statuses; accepting and rejecting have their own
[routes](#post-storesstoreidordersorderidaccept-reject)). Every other move into or out of a P5 status is 409
until the PR that writes it adds its route ([ARCHITECTURE.md](ARCHITECTURE.md#84-order-lifecycle)):

| From        | To                       |
| ----------- | ------------------------ |
| `PLACED`    | `PREPARING`, `CANCELLED` |
| `PREPARING` | `READY`, `CANCELLED`     |
| `READY`     | `COLLECTED`              |
| `EXPIRED`   | `COLLECTED`              |
| `COLLECTED` | none                     |
| `CANCELLED` | none                     |

A pre-order (P7-B.5) still `PLACED` before its run's cutoff may only be cancelled: `PREPARING` is 409
`INVALID_STATUS_TRANSITION` "Orders can still arrive until the cutoff. Start the batch after it.", since its batch
starts it ([the batch move](#get-storesstoreidorder-window-runs)).

A late collection (`EXPIRED` to `COLLECTED`, P5 PR 18) is allowed: the order was settled when it expired, so no money
moves ([PAYMENTS.md](PAYMENTS.md#settlement-and-the-pickup-window)). Expiry itself is not a route: the `pickup-windows`
sweep does it ([JOBS.md](JOBS.md#order-deadlines)). Moving an order to `READY` records `readyAt` and `pickupDeadline`.

The service passes every status that may move to the requested one as `p_from_statuses`. The database locks the
order row, so two staff devices pressing at once are served one after the other. Cancelling before `PREPARING` puts the order's
tracked stock back in the same transaction; a cancelled `PREPARING` order keeps its reservation (see [SCHEMA.md](SCHEMA.md#cancel_order)).

A repeat is not an error. When the order already has the status a command moves it to, the answer is 200 with the order unchanged: nothing is written, no stock moves and no event is
emitted. This makes a retry after a lost answer, and two devices pressing the same button, safe. Only a real invalid
move is a 409. The request's `x-request-id` is recorded with the event of a change
([JOBS.md](JOBS.md#order-events)).

| Status | Code                        | When                                                                                                                                                                                                |
| ------ | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200    |                             | `{ order: OrderDto }` with the new status, or unchanged for a repeat of a transition that already happened                                                                                          |
| 401    | `UNAUTHORIZED`              | see [Authentication](#authentication)                                                                                                                                                               |
| 403    | `FORBIDDEN`                 | a visible store where the caller's access does not hold `orders.transition`                                                                                                                         |
| 404    | `NOT_FOUND`                 | `:storeId` or the order id not a UUID, no such order, or an order of another store                                                                                                                  |
| 400    | `VALIDATION_ERROR`          | a malformed `cancel` body (unknown key, unknown reason, a note over 200 characters)                                                                                                                 |
| 409    | `INVALID_STATUS_TRANSITION` | "Order #<number> is <current status in words>, so it cannot be <the move in words>." (`refusedMoveMessage` in `domain/orderMachine.ts`), e.g. "Order #1007 is cancelled, so it cannot be rejected." |

### POST /stores/:storeId/orders/:orderId/accept, /reject

Code: `requireAuth` → `requireStore('orders.transition')` → `writeLimiter` → (`reject`: `validate(rejectOrderSchema)`) →
`order.controller.acceptStoreOrder` / `rejectStoreOrder` → `order.service.updateOrderStatus` → `accept_order` /
`reject_order` RPC ([SCHEMA.md](SCHEMA.md#accept_order-reject_order-and-expire_acceptance)). P5 PR 14. For a paid order
waiting for the store (`AWAITING_ACCEPTANCE`, [PAYMENTS.md](PAYMENTS.md#acceptance)).

- `accept` takes no body: `AWAITING_ACCEPTANCE` to `PLACED`, emitting `order.accepted`.
- `reject` takes `{ reason, note? }`, strict (an unknown key is 400): `reason` is `OUT_OF_STOCK`, `TOO_BUSY`, `CLOSING`
  or `OTHER`; `note` is text, trimmed, at most 200 characters. `AWAITING_ACCEPTANCE` to `REJECTED`: the items go back in
  stock and the whole payment is refunded (`REJECTED_BY_STORE`) in the same transaction; emits `order.rejected` with the
  `reason`. The order then reads `statusReason`; the note stays on the store's side.
- Answers are as for [start, ready and cancel](#post-storesstoreidordersorderidstart-ready-cancel): 200 `{ order:
OrderDto }`; a repeat (accepting a `PLACED` order, rejecting a `REJECTED` one) is 200 and writes and emits nothing;
  403, 404 and 401 the same; 409 `INVALID_STATUS_TRANSITION` when the order is in any other status; `accept` also
  gets it after a rejection that the deadline made first (`reject` on any `REJECTED` order is the 200 repeat). A malformed `reject` body is 400 `VALIDATION_ERROR`.
- The board command log line `Order status changed` adds `reason` for a rejection or a cancel ([LOGGING.md](LOGGING.md)).
- Time-outs are not a route: `expire_acceptance` rejects with `ACCEPTANCE_TIMEOUT` ([JOBS.md](JOBS.md#schedules)).

### POST /stores/:storeId/orders/:orderId/reveal-phone

Code: `requireAuth` → `requireStore('orders.viewCustomerPhone')` → `writeLimiter` →
`order.controller.revealCustomerPhone` → `reveal_customer_phone` RPC.

The customer's number for one order, on a member's tap (Call): `{ phone }`, or `{ phone: null }` when they left none.
The RPC writes an `audit_log` row (`order.phone_revealed`, the member, their store role and the request id) in the same
transaction as the read, so no number is read unrecorded; a null answer records nothing. No order payload carries the number (P6 PR 5 removed `customerPhone`; `hasPhone` says whether there is one). The access line names the member,
never the number.

| Status | Code           | When                                                              |
| ------ | -------------- | ----------------------------------------------------------------- |
| 200    |                | `{ phone: string \| null }`                                       |
| 401    | `UNAUTHORIZED` | see [Authentication](#authentication)                             |
| 403    | `FORBIDDEN`    | a visible store where the caller lacks `orders.viewCustomerPhone` |
| 404    | `NOT_FOUND`    | no such order, or an order of another store                       |
| 429    | `RATE_LIMITED` | the write limit                                                   |

### GET /stores/:storeId/features

Code: `requireAuth` → `requireStore('orders.view')` → `config.controller.getStoreFeatures` →
`config.service.storeFeatures`.

`{ features }`: every client-visible flag evaluated for this store and the caller, where [GET /config](#get-config) evaluates
for nobody (a flag limited to some stores is off there). The board reads `pickup_qr` and `notifications_push` here, the store settings page `acceptance_flow`, the pre-orders tab `order_windows`.
Never cached per caller; the flags themselves come from the shared flags cache. If the flags cannot be read this is 503
`UPSTREAM_UNAVAILABLE`, not `{}` as in `GET /config` (which still fails closed): an empty answer would quietly turn a store's
pickup-code check off, so the board keeps its saved copy or waits ([COMPONENTS.md](COMPONENTS.md)). Other errors: 401, 404 and 403 as for any store route.

### GET /stores/:storeRef/display

Public, under the flood limiter. `:storeRef` is the id or slug. Answers `{ display: StoreDisplayDto }`: the store's name and
the pickup tokens of its `READY` orders of the current business day (tokens restart daily, so an older uncollected order would show a number someone else now holds), in placement order (at most 500). No names and no order ids. A store that is not
`ACTIVE` is 404. Cached under `store_display:<id>` for `PUBLIC_READ_TTL_MS`; `updateOrderStatus` clears it on any change, so
a move by the API shows at once and a move by the worker within the TTL (see [Caching](#server-read-cache-serversrcutilscachets)).

### GET /stores/:storeId/menu-items

The menu editor's list (P3.4). Code: `requireAuth` → `requireStore('menu.edit')` → `menu.controller.listMenuItems` →
`menu.service.listManagedItems`. Returns `{ items: ManagedMenuItemDto[] }`: every item of the store, archived ones
included (unarchived first, each part in menu order), at most 1000 (`MANAGED_ITEMS_MAX`): archived rows never push a
live item out of the list. Never cached. `menu.edit` is held by MANAGER and OWNER
(staff: 403); the brand's owner also reaches the brand template's menu ([PERMISSIONS.md](PERMISSIONS.md#store-roles)).

### POST /stores/:storeId/menu-items

Code: `requireAuth` → `requireStore('menu.edit')` → `writeLimiter` → `validate(createMenuItemSchema)` →
`menu.controller.createMenuItem` → `menu.service.createMenuItem`.

Body: `name` (2–80), `description?` (at most 300, default `""`), `price` (whole rupees, 1–100000), `category?` (1–40; absent or `null` files the item under the category `"Others"`, P7-B.1; a blank string is 400),
`diet?` (`VEG`, `NON_VEG`, `EGG` or `null`), `isPopular?`, `prepOffsetMinutes?` (0–60, default 0: minutes this item adds to a cart's wait), `stockQuantity?` (0–100000, or `null` for not tracked),
`imageUploadId?` (a `PROCESSED` upload of this store, [Photo uploads](#photo-uploads): the item shows its 900w variant as
`imageUrl` and offers every size as `imageSrcSet`; anything else, including an upload swept after 24 hours unattached,
is 400 `UPLOAD_INVALID` `state` and nothing is written; `null` removes the photo). Text
is trimmed and counted as in [Shared field rules](#shared-field-rules); an unknown field is 400 `VALIDATION_ERROR`. The
item goes last in its category (a new category last on the menu), with no photo (`imageUrl: null`) unless it names an
upload. A store may hold
two items with the same name. A store at `MENU_ITEMS_MAX` (500) live items is 409 `MENU_FULL` (archive one first). Answers 201 `{ item: ManagedMenuItemDto }`.

### POST /stores/:storeId/menu-items/import

The CSV import. Code: as above with `validate(importMenuItemsSchema)` → `menu.controller.importMenuItems` →
`menu.service.importMenuItems`. Body: `{ items }`, 1–100 (`LIMITS.menuItem.importMax`) objects with the create fields
above but `imageUploadId` (a file carries no photo; sending it is 400). One insert, so all or nothing, and one write
against the rate limit. Items are placed as if created one after another. Answers 201
`{ items: ManagedMenuItemDto[] }` in the order sent. A refused item is 400 `VALIDATION_ERROR` with
`details: { kind: 'rows', field: 'items', rows: [{ index, message }] }` (`index` from 0, one entry per refused item);
a problem with the list itself (empty, too long) has `details: { field: 'items' }`. A batch that would pass
`MENU_ITEMS_MAX` is 409 `MENU_FULL`. The whole body is still bound by 100 kB, so long
descriptions fit fewer than 100 items in one request.

### PATCH /stores/:storeId/menu-items/:itemId

Code: as above with `validate(updateMenuItemSchema)` → `menu.service.updateMenuItem`. Body: any of the create fields but
`stockQuantity` (a stock edit is the stock function's, with its trail: P3 PR 04), and `isAvailable` (the switch), at
least one. A new `category` puts the item last in it, so the categories keep their places; `category: null` moves the item to `"Others"`. Answers
`{ item: ManagedMenuItemDto }`. Another store's item, an unknown or malformed id, and an archived item (read-only) are 404.

### DELETE /stores/:storeId/menu-items/:itemId

Archives the item: `archived_at` is set and the item is switched off (`menu_items_archived_unavailable`), so it leaves
the public menu, is never copied to a new branch, and `POST /orders` refuses it as `ITEM_UNAVAILABLE`. The row stays:
orders and lineage point at it, and the editor's list still shows it. 204; a repeat is 204 and changes nothing. Another
store's item or an unknown id is 404.

### POST /stores/:storeId/menu-items/bulk

"Sold out: all juices". Code: as above with `validate(bulkAvailabilitySchema)` → `menu.controller.setAvailability` →
`menu.service.setAvailability` → `set_menu_availability` RPC. Body: `isAvailable`, and either `itemIds` (1–1000 UUIDs,
`MANAGED_ITEMS_MAX`) or a `category` (matched exactly), not both. Switches the listed items, or every item of the
category, on or off in one statement; archived items are never touched. A list naming anything but this store's
unarchived items (another store's item, an archived one, an unknown id), or a category with no unarchived item, is 404
and changes nothing. Answers `{ updated }`, how many items the edit covered (a repeat counts them again but emits no
event).

### PUT /stores/:storeId/menu-items/order

The editor's up and down buttons. Code: as above with `validate(reorderMenuSchema)` → `menu.controller.reorderMenu` →
`menu.service.reorderMenu` → `reorder_menu` RPC. Body `{ itemIds }`: every unarchived item of the store, each once, in
the new order; each item's `sort_order` becomes its position. An id that is not this store's item is 404; any other
mismatch (an item left out, an archived one, a repeat: usually a list loaded before someone else's edit) is 400
`VALIDATION_ERROR` on `itemIds`, "The menu changed since you opened it. Reload it and try again." Either changes
nothing. Quick edits of one store run one after the other, so two reorders at once leave one of them whole. 204; the same order again
is 204 with no event.

Create, edit and archive go through the Data API with the `x-actor` and `x-request-id` headers; the two quick edits
call their SQL function with `p_actor` and `p_request_id`. Every write leaves one `menu_item.changed` audit row per
item it changed and one `menu.changed` event ([JOBS.md](JOBS.md#menu-events)), none when it changed nothing (a repeated
bulk switch or the same order again), and drops the store's cached menu, so the next `GET /stores/:storeRef/menu`
shows it.

### Modifier groups (P3.2)

Code: `requireAuth` → `requireStore('menu.edit')` → `writeLimiter` (writes) → `validate(...)` →
`modifier.controller` → `modifier.service` → `save_modifier_group`, `archive_modifier_group`,
`set_item_modifier_groups` ([SCHEMA.md](SCHEMA.md#modifiers-p32)). Bounds are `MODIFIER_LIMITS`
([CONFIGURATION.md](CONFIGURATION.md)). Every change drops the store's cached menu and emits one `menu.changed` with
the caller as actor; a repeat changes nothing and emits nothing. Another store's group or item, an archived group, and
a malformed id are 404.

- `GET /stores/:storeId/modifier-groups`: the live groups in order, each with its live options
  (`ModifierGroupDto`, deltas in whole rupees), and `itemGroupIds: { [itemId]: groupId[] }`, each item's groups in
  order.
- `POST /stores/:storeId/modifier-groups` and `PATCH /stores/:storeId/modifier-groups/:groupId`: the whole group,
  `saveModifierGroupSchema`: `name` (1–40), `minSelect` (0–20, 0 = optional) ≤ `maxSelect` (1–20), `options` (1–20, in
  order) of `{ id?, name (1–40), priceDelta (whole rupees, −10000 to 10000), isDefault, isAvailable }`. An option with
  an `id` updates that option of this group (another group's is 404); one without is new; an option left out is
  archived (orders keep their snapshots). 400 `VALIDATION_ERROR` on `name` past `groupsPerStore` (20) live groups, on
  `minSelect` when fewer options are available than it requires, and on `options` when more are default than
  `maxSelect`; the group is then unchanged. Answers the group as saved.
- `DELETE /stores/:storeId/modifier-groups/:groupId`: archives; the menu stops offering it at once. 204; a repeat is 204.
- `PUT /stores/:storeId/menu-items/:itemId/modifier-groups`: `{ groupIds }` (at most 20, each once), the item's groups
  in order; `[]` removes them all. Every group must be a live group of this store (404 otherwise, and nothing changes).
  Answers `{ groupIds }`.

### PATCH /stores/:storeId/menu-items/:itemId/stock

Stock by hand (P3.4, P3.5). Code: `requireAuth` → `requireStore('stock.update')` → `writeLimiter` →
`validate(adjustStockSchema)` → `stock.controller.adjustStock` → `stock.service.adjustStock` → `adjust_stock` RPC.
`stock.update` is MANAGER and OWNER, and STAFF while the store's `staffCanEditStock` is on (the default; off: staff get
403). A brand template has no stock (404).

Body: exactly one of `set` (0–100000: the number available now; starts tracking an untracked item), `adjust` (±1 to
±100000, not 0) or `untracked: true` (stop counting), and `reason?`: `MANUAL_SET` for a set or untracked (the default),
`MANUAL_ADJUST` for an adjustment (the default), or `WASTE` for a negative adjustment; anything else is 400
`VALIDATION_ERROR`. An adjustment of an untracked item is 400 `VALIDATION_ERROR` on `adjust`. An adjustment that would
take stock below zero is 400 `INSUFFICIENT_STOCK` with `details: { menuItemId, name, available }` and changes nothing.
Another store's, an unknown or an archived item is 404. Answers `{ stockQuantity }` (null: not tracked).

The item's row is locked for the change, so adjustments and orders at once never take stock below zero. A change writes
one `stock_movements` row (who, when, the delta, the stock after, the reason) and one `menu.changed` event, and drops
the store's cached menu; a change that leaves the stock as it was writes neither. Stock is not in the audit log: the
movements are its trail.

### GET /stores/:storeId/stock

Code: `requireAuth` → `requireStore('stock.update')` → `stock.controller.listStock` (`menu.service.listManagedItems`
and the store row). The store's live (unarchived) items in menu order, as `ManagedMenuItemDto`, and its
`lowStockThreshold`: the stock screen's one read, for the Manage screen and the staff board alike. Never cached (stock is
always the server's word), and a draft branch's stock is readable too (the public menu serves only `ACTIVE` stores).
Staff get 403 here while the store's `staffCanEditStock` is off.

### Photo uploads

P3.3, ADR-006. Every route runs `requireAuth` → `requireStore('menu.edit')` (managers and the owner; the owner on the
brand template too) → `media.controller` → `media.service`; another store's upload, an unknown or a malformed id is 404. The bytes never pass through the JSON API: the client sends them where the start answer says.

1. `POST /stores/:storeId/media/uploads` (`uploadLimiter`, `RATE_LIMIT_UPLOAD_MAX`), body `{ contentType, byteSize }`
   (`image/jpeg`, `image/png` or `image/webp`; 1 byte to 8 MB, `MEDIA_UPLOAD`; unknown fields 400): a `PENDING`
   `media_uploads` row whose key the API makes, and `{ uploadId, upload: { method, url, fields?, headers? } }`, how
   to send the bytes. In S3 mode `{ method: "POST", url, fields }`: a
   presigned form for the bucket, valid five minutes, posted as `multipart/form-data` with `fields` first and the file
   last; the bucket itself refuses another key, content type or size than declared. With no bucket configured (or one
   unreachable) it is 503 `UPSTREAM_UNAVAILABLE`, and no row is left.
2. Local mode only (`MEDIA_STORAGE=local`, development): `PUT /stores/:storeId/media/uploads/:uploadId/file` with
   the raw bytes and the declared `Content-Type` (the start answer's `headers`). Only this route and its
   private twins ([complaints](#complaints), [chat photos](#whatsapp)) take a body past the 100 KB JSON limit, up to 8 MB. The bytes must be exactly the declared size (`sizeMismatch`), of the declared
   type (`type`), and start the way that type does (`content`, the magic bytes); a key is written once, so a second PUT, or one for a
   finished upload, is `state`. A body declared past 8 MB is 413 before it is read; `writeLimiter` applies. All
   400 `UPLOAD_INVALID`, nothing written. 204. In S3 mode it is 404.
3. `POST …/uploads/:uploadId/complete`: checks the bytes arrived at the declared size (`notUploaded`, or
   `sizeMismatch` and the object is removed), then `complete_media_upload` marks it `UPLOADED` and emits
   `media.uploaded` ([SCHEMA.md](SCHEMA.md#media_uploads)). A repeat is 200 and emits nothing. Answers
   `{ upload: MediaUploadDto }`.
4. `GET …/uploads/:uploadId`: `{ upload: MediaUploadDto }` (`id`, `status`, `contentType`, `byteSize`, `url`,
   `variants`, `failure`, `createdAt`). The worker then makes the photo's WebP variants ([JOBS.md](JOBS.md#media-events)):
   `PROCESSED` with `variants` (`[{ width, height, url }]`, narrowest first) and `url` the largest of them (the
   original is deleted), or `FAILED` with `failure`, a short reason such as `not a photo` or `larger than 6000 pixels on
a side`. Before that `variants` is null and `url` the original's path. Poll this route for the outcome.

In local mode the API serves `/media/<key>` from `MEDIA_LOCAL_DIR` with `Cache-Control: public, max-age=31536000,
immutable` (keys never change); in S3 mode `/media` is not served by the API.

### GET /stores/:storeId/stock-movements

Code: `requireAuth` → `requireStore('stock.update')` → `validate(stockMovementsQuerySchema, 'query')` →
`stock.controller.listStockMovements` → `stock.service.listStockMovements`. The store's newest 50 hand-made stock
changes, of one item with `?itemId=`, newest first: `{ movements: [{ id, menuItemId, delta, resultingQuantity, reason,
actor: { id, name } | null, createdAt }] }`. `delta` is null when tracking started or stopped. Sales and cancels are
not movements: an order's lines carry what they reserved.

### Costs and expenses

Code: `requireAuth` → `requireStore('costs.edit')` (MANAGER, OWNER) → `cost.controller` → `cost.service`. Private: every
answer is `no-store`, and no menu, store or order payload carries a cost. Amounts are whole paise.

- `GET /stores/:storeId/costs`: `{ timezone, items: [{ menuItemId, name, category, modifierGroupIds, cost }],
modifierGroups: [{ id, name, options: [{ id, name, cost }] }] }`, the live items and options; `timezone` is the
  store's IANA zone, for the latest day a cost may start (a template's owner cannot read `/manage/hours`). `cost` is the one in effect today,
  `{ unitCostPaise, effectiveFrom, source: 'OWN' | 'TEMPLATE' }`, or null. At a brand template (its owner) these are the
  branches' defaults.
- `PUT /stores/:storeId/costs`: `{ menuItemId | optionId, unitCostPaise, effectiveFrom }` → 204. Exactly one id;
  `unitCostPaise` 0–10000000; `effectiveFrom` a day from 2020 to today (the store's timezone). Sending a day again
  replaces that day's cost. 404 for another store's item or option.
- `GET /stores/:storeId/expenses?from&to`: `{ expenses: [{ id, category, amountPaise, incurredOn, recurrence, note,
createdAt }] }`, newest first, at most 500; `from` and `to` are inclusive days.
- `POST /stores/:storeId/expenses`: `{ id, category, amountPaise, incurredOn, recurrence?, note? }` → 201
  `{ expense }`. `id` is a UUID the client makes; a retry with it answers 200 and writes nothing. `category` is an
  `expense_category`; `amountPaise` 1–1000000000; `recurrence` `ONE_TIME` (default) or `MONTHLY`; `note` at most 200.
  404 at a brand template.
- `DELETE /stores/:storeId/expenses/:expenseId` → 204, also for one already removed; 404 for another store's.

### PUT /stores/:storeId/cancellation-policy

Code: `requireAuth` → `requireStore('policy.edit')` (MANAGER, OWNER; the owner also at the brand template) →
`writeLimiter` → `validate(setCancellationPolicySchema)` → `store.controller.setCancellationPolicy` →
`policy.service.setCancellationPolicy` → `set_cancellation_policy` RPC. The rules and guardrails are
[PAYMENTS.md](PAYMENTS.md#cancellation-policies).

Body `{ template: 'FLEXIBLE' | 'STANDARD' | 'STRICT' }` or `{ template: 'CUSTOM', rules: [{ stage, withinMinutesOfPayment?,
customerMayCancel, refundPercent }] }` (strict objects): custom rules name only `PLACED` and `PREPARING`, 2 to 8 of
them, a window of 1–1440 minutes, a whole percent 0–100. Rules that break a guardrail (a fee above the site maximum, a
refund that grows as the order moves on, a stage without a last rule, more than 3 windows a stage) are 400
`VALIDATION_ERROR` naming each problem, and nothing is saved. 200 `{ cancellationPolicy }` (`CancellationPolicyDto`,
below): the new version, as customers now see it. Saving the active policy again is 200 with the same version and
writes no row, no audit row and no event; a change writes the next version, one `cancellation_policy.changed` audit
row and one `policy.changed` event, and drops `store:<id>`, `stores:list` and the store's menus, so the next store
and menu read show it.

### PUT /stores/:storeId/hours

Code: `requireAuth` → `requireStore('hours.edit')` → `writeLimiter` → `validate(setStoreHoursSchema)` →
`store.controller.setStoreHours` → `storeHours.service.setStoreHours` → `set_store_hours` RPC.

Body `{ hours: [{ dayOfWeek, opensAt, closesAt }] }`: the whole week (`[]` clears it), `HH:MM` times, ISO weekdays, at most 6
intervals a day, `opensAt` different from `closesAt`; a `closesAt` before `opensAt` runs past midnight. Intervals that
overlap (an overnight one over the next morning, Sunday night over Monday included) are 400 `VALIDATION_ERROR` and the
old week stays. A published (`ACTIVE`) store cannot clear its week: `[]` there is 409 `STORE_NOT_READY` with `details: { kind: 'storeNotReady', missing: ['hours'] }` and the week stays (a store with no hours reads open around the clock; unpublish or pause it instead, or add an exception for a day). Answers the saved schedule. A repeat of the saved week is 200 and leaves no audit row and no event; a real
change writes one `store_hours.changed` audit row (`changes.week` = `[old week, new week]`), emits `store.hours_changed`
and drops `store_hours:<id>`, `stores:list`, `store:<id>`, `store` and the store's menus, so `openState` is right on the
next read.

### POST /stores/:storeId/schedule-exceptions

Code: as above with `validate(createExceptionSchema)` → `store.controller.createScheduleException` →
`storeHours.service.createException`.

Body `{ startsOn, endsOn, kind: 'CLOSED' | 'SPECIAL_HOURS', opensAt?, closesAt?, label }` (dates `YYYY-MM-DD`, label 2-60
characters; `CLOSED` takes no times, `SPECIAL_HOURS` needs both; one lasts at most 366 days and ends at most 730 days
from today in the store's zone, `HOURS_LIMITS`, else 400). A store holds at most 50 upcoming exceptions (ending
today or later in its zone): the 51st is 400, and so is one that already ended (it would never count, security scan F6). 201 `{ exception }`. Audited by `store_schedule_exceptions_audit`
(`schedule_exception.changed`, via the `x-actor` and `x-request-id` headers); invalidates the same keys.

### DELETE /stores/:storeId/schedule-exceptions/:exceptionId

Code: as above, no body. 204; an unknown id, or one of another store, is 404. Audited and invalidated like the POST.

### POST /stores/:storeId/pause

Code: `requireAuth` → `requireStore('store.pause')` → `writeLimiter` → `validate(pauseStoreSchema)` →
`store.controller.pauseStore` → `storePause.service.pauseStore` → `pause_store` RPC. `store.pause` is held by STAFF,
MANAGER, OWNER and ADMIN ([PERMISSIONS.md](PERMISSIONS.md)).

Body `{ minutes?, until?, reason? }`: `minutes` a whole number 1 to 720, or `until` an ISO 8601 time with an offset, in the
future; not both (400 `VALIDATION_ERROR`, `field` `until`). With neither, the store is paused until someone resumes.
`reason` is at most 120 characters (`LIMITS.store.pauseReasonMax`) and customers see it: the paused store's `openLabel` is
"<reason> · back at 3:40 PM" (just the reason without an end). Answers 200 `{ store: StoreDto }`, read uncached: `openState`
`PAUSED`, `openLabel` "Paused, back at 3:40 PM" ("Paused" without an end or a reason). While paused, `POST /orders` is 409 `STORE_PAUSED`; paid orders and
carts are untouched. The pause is derived: it ends by itself at `until`, and nothing lifts it. A repeat of the same
pause (same end and reason) is 200 and emits no event; a new end or reason is a change. Emits `store.paused` and drops
`store:<id>`, `store`, `stores:list` and the store's menus.

### POST /stores/:storeId/resume

Code: as above without a body schema → `store.controller.resumeStore` → `storePause.service.resumeStore` →
`resume_store` RPC. Answers 200 `{ store: StoreDto }`. A store that is not paused is 200 and emits nothing; resuming a
pause that already ran out clears its columns without an event. Otherwise emits `store.resumed`. Same invalidation.

### GET /brands/mine

Code: `requireAuth` → `brand.controller.listMyBrands` → `brand.service.listMyBrands`. Returns
`{ brands: MyBrandDto[] }`: the brands the caller owns (`req.user.ownedBrandIds`), by name, each with its `status`
(`ARCHIVED` once the owner deleted the chain), its branches of every status (oldest first, at most `STORE_LIST_MAX`
stores in all; a deleted branch is `ARCHIVED`) and its template. `[]` for everyone who owns none. Never cached.

### POST /brands/:brandId/stores

Code: `requireAuth` → `writeLimiter` → `validate(createStoreSchema)` → `brand.controller.createStore` →
`brand.service.createStore` → `create_store_from_template` RPC ([SCHEMA.md](SCHEMA.md#stores)). Only the brand's owner
may open a branch: anyone else, an admin included, and a malformed or unknown id get 404 `NOT_FOUND` "Brand not found.".

Body (unknown fields are 400): `name` (2–80), `slug?` (3–48 lower-case letters, digits and dashes, no dash at either
end), `area?` (at most 60) and `addressLine?` (at most 200); a blank `area` or `addressLine` is stored as null. Without a
`slug` it is made from the name: NFKD-folded to ASCII, lower-cased, every other run one dash, cut to 48. A name that
makes no slug is 400 `VALIDATION_ERROR` (`field` `slug`). A slug another store uses is 409 `SLUG_TAKEN` with `details`
`{ field: 'slug' }`; nothing is left behind. Answers 201 `{ store: ManagedStoreDto }`: a `DRAFT` copy of the brand's
template (menu, settings, tagline, description, photo; no hours), emitting `store.created`. A chain that was archived
takes no new branch: 404 `NOT_FOUND` "Brand not found." (`stores_refuse_archived_brand`). Limits: [`LIMITS.store`](CONFIGURATION.md#platform-constants).

### POST /brands/:brandId/template/push

Code: `requireAuth` → `writeLimiter` → `validate(pushTemplateSchema)` → `brand.controller.pushTemplate` →
`brand.service.pushTemplate` → `push_template_items` RPC ([SCHEMA.md](SCHEMA.md#stores)). Only the brand's owner may
push: anyone else, a manager of a branch or an admin included, and a malformed or unknown id get 404 `NOT_FOUND`
"Brand not found.".

Body (unknown fields are 400): `itemIds` (1–1000 template item ids), `storeIds` (1–200 branch ids), `fields` (1–7 of
`name`, `description`, `price`, `category`, `diet`, `photo`, `modifiers`); items × stores at most `TEMPLATE_PUSH_COPIES_MAX` (5000), else 400 on `itemIds`. Each chosen branch's copy of each chosen item, found by
lineage, gets the chosen fields from the template; a branch without a live copy gets a new one, with the item's
modifier groups (a group copy the branch already has is reused as it is). `modifiers` makes every chosen copy's groups and options match the template's (an option's
availability stays the branch's; a group the branch made itself is kept), and counts each copy it changed. Stock, availability,
order and popularity are never pushed. An item that is not a live item of the brand's template, or a store that is not
one of its live branches (another brand's, the template, a `SUSPENDED` or `ARCHIVED` one), is 404 `NOT_FOUND` "An item or a store is not part of this
brand." and nothing changes anywhere; so is a push whose new copies would take a branch past 500 live items, 409 `MENU_FULL`. Answers `{ updated }`, the copies changed or created (a copy that already matched is not written: a repeat answers 0 and leaves no event); drops each store's cached
menu. One `menu.changed` per changed store; the audit rows share the request id.

### POST /brands/:brandId/archive

The owner archives ("deletes") a chain once every branch is deleted ("Delete chain" on My brands). Code: `requireAuth` →
`writeLimiter` → `emailCodeLimiter` → `emailCodeHourlyLimiter` → `validate(archiveSchema)` →
`brand.controller.archiveBrand` → `brand.service.archiveBrand` → `archive_brand` RPC ([SCHEMA.md](SCHEMA.md#stores)).
Only the brand's owner may: anyone else, an admin and its managers included, and a malformed or unknown id get 404
`NOT_FOUND` "Brand not found.".

Body as [`POST /stores/:storeId/archive`](#post-storesstoreidarchive), with the chain's name; the same second step. A
branch not yet `ARCHIVED` is 409 `INVALID_STATUS_TRANSITION` ("Delete every branch of this chain first."), checked
before the second step so the refusal spends no emailed code (and again under the brand's lock). The chain
and its template become `ARCHIVED` (the template's reason "Deleted by the owner."), its pending owner invite is
revoked, and it emits `brand.archived`; it takes no new branch afterwards. Answers 200 `{ brand: MyBrandDto }`; a chain
already archived is 200 with no code asked for and no event. The controller logs `Chain archived` with `brandId` and
`by`.

### Analytics

A store's figures over a date range (P7.1), read from the rollups ([ANALYTICS.md](ANALYTICS.md#reading-a-range), which
defines every figure and how a range sums them) and its payable from the ledger. Code: `requireAuth` →
`requireStore('analytics.store')` (MANAGER and OWNER; STAFF, an ADMIN and a customer get 403, a store the caller may
not see 404, as every store route) → `validate(…, 'query')` → `analytics.controller` → `analytics.service`. Every answer
is `Cache-Control: private, no-store` and never read through the cache. No answer carries a customer's name, phone or id.
Money is paise.

Query, on every route: `from` and `to` (both required, `YYYY-MM-DD`, the café's business days), `from` not after `to`
("The start date is after the end date."), at most `ANALYTICS_MAX_RANGE_DAYS` (400) days with both counted ("Choose at
most 400 days."). Each is 400 `VALIDATION_ERROR` on `to`; so is a missing or impossible date, a repeated key and any key
the route does not take.

- **`GET /stores/:storeId/analytics/summary`** (`granularity`: `day`, the default, or `month`): `AnalyticsSummaryDto`
  `{ from, to, granularity, rows, totals }`. `rows` holds every day of the range in order (`period` `YYYY-MM-DD`, a day
  without orders as zeros), or every calendar month it touches (`period` `YYYY-MM`, only its days in the range), each
  with the `AnalyticsFiguresDto` fields; `totals` is the whole range. A month and the totals carry null for
  `avgAcceptSeconds`, `avgPrepMinutes`, `p90PrepMinutes` and `uniqueCustomers`; `rating` is the published ratings'
  average over the span, null with none.
- **`GET /stores/:storeId/analytics/items`** (`sort`: `top`, the default, or `bottom`): `{ from, to, sort, items }`, at
  most `ANALYTICS_ITEMS_LIMIT` (20) `AnalyticsItemDto` `{ menuItemId, name, qtySold, grossSalesPaise, qtyRefunded }`,
  each dish under its current name. `top`: the dishes that sold in the range, most portions first; `bottom`: the fewest
  first, the store's live dishes that sold nothing (at 0) included. Ties by name.
- **`GET /stores/:storeId/analytics/hours`**: `{ from, to, hours }`, the 24 `AnalyticsHourDto`
  `{ hour, orders, avgPrepMinutes }` (0–23, the café's clock), an hour without orders as `0` and null.
- **`GET /stores/:storeId/analytics/payouts`**: `AnalyticsPayoutsDto` `{ from, to, balancePaise, days }`: every day of the
  range as `{ date, creditedPaise, debitedPaise }` (held for the store; paid out or reversed), and what the platform
  owes the store now. A store with no payable account yet answers zeros. Payouts to stores are not built yet (P5 gate
  G2), so `debitedPaise` is 0 today.
- **`GET /stores/:storeId/analytics/export.csv`**: the summary's days as a file, `text/csv; charset=utf-8`,
  `Content-Disposition: attachment; filename="<store slug>-<from>-<to>.csv"`, written line by line: a header, then one
  line per day (CRLF). Money is rupees with two decimals; an empty cell is a null. Every cell goes through
  `utils/csv.ts` `csvCell`: a cell holding a comma, quote or line break is quoted (quotes doubled), and one starting with
  `=`, `+`, `-`, `@`, a tab or a CR gets a leading `'` so a spreadsheet shows it as text.
- **`GET /brands/:brandId/analytics/summary`**: only the brand's owner, as the other brand routes (anyone else, an admin
  or a branch manager included, and a malformed or unknown id: 404 `NOT_FOUND` "Brand not found."). Same `from` and `to`.
  `AnalyticsBrandSummaryDto` `{ from, to, branches, total }`: each branch of the brand (any status, never its template or
  another brand's store), by name, as `AnalyticsBranchDto` (`storeId`, `name`, `slug` and the range's
  `AnalyticsFiguresDto`), and `total`, the sum of the branches. Averages, the percentile and `uniqueCustomers` are null
  in both.

### GET /stores/:storeId/manage, /stores/:storeId/manage/hours

The manage screen's own reads, uncached and at any status: the public `GET /stores/:storeRef` and `/hours` serve only
`ACTIVE` stores, so a `DRAFT` branch (or the template) could not be managed through them.

- `GET /stores/:storeId/manage`: `requireAuth` → `requireStore('store.profile')` → `store.controller.getManagedStore`
  → `store.service.getManagedStore`. Answers `{ store: ManagedStoreDto, brand: { id, name, slug }, missing }`;
  `missing` lists what the store lacks before it can be published (`'address' | 'hours' | 'menu'`, empty when ready),
  from `store_publish_missing`, the same check `POST /publish` applies ([SCHEMA.md](SCHEMA.md#stores)). The owner
  reads the template too (`store.profile` is a template capability); STAFF get 403.
- `GET /stores/:storeId/manage/hours`: `requireStore('hours.edit')` → `store.controller.getManagedHours`. The
  `StoreScheduleResponse` of the public hours route, read uncached (`getStoreSchedule(store, fresh)`); the template has
  no hours capability (404).

### PATCH /stores/:storeId/profile

Code: `requireAuth` → `requireStore('store.profile')` → `writeLimiter` → `validate(updateStoreProfileSchema)` →
`store.controller.updateStoreProfile` → `store.service.updateStoreProfile`. `store.profile` is held by MANAGER and OWNER
(staff: 403); a manager cannot edit a brand template through it, only the brand's owner can (below).

Body, at least one field, unknown fields 400: `name` (2–80), `tagline` (at most 120), `description` (at most 300), `area`
(at most 60), `addressLine` (at most 200), `contactPhone` (the phone rule of [Shared field rules](#shared-field-rules)) and
`supportWhatsappNumber` (P7-B.3b: 10–15 digits with the country code, spaces, `+` and dashes dropped; `null` clears it;
audited as `store_chat.changed`). `tags` (P12.1): at most 3 ids of `discovery.tags` ([GET /config](#get-config)),
each once; `[]` clears them. `location` (P12.2): `{ lat, lng }` (latitude -90 to 90, longitude -180 to 180, no other
keys), stored to five decimals; `null` clears it.
`imageUploadId` (uuid, optional) sets the store photo to a processed upload of the same store (`POST /stores/:storeId/media/uploads`, then the worker; another store's, unknown, unprocessed or swept uploads are 400 `UPLOAD_INVALID`, `details.reason: 'state'`); `null` removes the photo, absent keeps it. The store keeps `image_url` only (its widest variant, no srcset). A blank or `null` `area`, `addressLine` or `contactPhone` clears it. The slug and the status are never edited here. A published (`ACTIVE`) store cannot clear its `addressLine` (400, `details: { field: 'addressLine' }`): unpublish first. The brand's owner may also edit the template's profile, whose tagline and description new branches copy.
Answers `{ store: ManagedStoreDto }`. The write goes through the Data API with the `x-actor` and `x-request-id`
headers: `stores_audit` leaves a `store.changed` audit row, and `stores_changed` emits a `store.changed` event
([JOBS.md](JOBS.md#store-events)) when a value really changed (a same-value write emits none). Drops `store:<id>`,
`stores:list` and the store's menus.

### POST /stores/:storeId/publish

Code: `requireAuth` → `requireStore('store.publish')` → `writeLimiter` → `store.controller.publishStore` →
`store.service.setStoreStatus` → `set_store_status` RPC. `store.publish` is the brand's owner only (MANAGER and STAFF:
403, ADMIN: 404 or 403 as for any capability it lacks). No body. Moves a `DRAFT` store to `ACTIVE` once it has an
address, at least one weekly hour and at least one item that is available, not archived and not sold out; otherwise 409
`STORE_NOT_READY` with `details` `{ kind: 'storeNotReady', missing }`, `missing` any of `address`, `hours`, `menu`, and
nothing changes. A store already `ACTIVE` is 200 and changes nothing. A `SUSPENDED` or `ARCHIVED` store (only an
operator moves it) is 409 `INVALID_STATUS_TRANSITION`. Answers `{ store: ManagedStoreDto }`. Emits `store.changed`
(`status`) and drops the same cache keys as the profile edit; the store then appears in `GET /stores` within the read
cache's TTL at most.

### POST /stores/:storeId/unpublish

As publish, back to `DRAFT`: no readiness check, the store leaves `GET /stores` and `GET /stores/:storeRef`, and
`POST /orders` for it is 404 `NOT_FOUND`. Orders already placed stay on the staff board and move on normally. A `DRAFT`
store is 200 and changes nothing; `SUSPENDED` or `ARCHIVED` is 409 `INVALID_STATUS_TRANSITION`. An `ARCHIVED` store
has left Manage for everyone, so its owner gets 404 `NOT_FOUND` from `requireStore` first.

### POST /stores/:storeId/archive

The owner deletes a branch ("Delete this branch" on Manage → Profile). A delete is an archive: the store becomes
`ARCHIVED`, which is final, and its orders, ledger and audit trail stay. Code: `requireAuth` →
`requireStore('store.archive')` → `writeLimiter` → `emailCodeLimiter` → `emailCodeHourlyLimiter` (the same instances as
[`POST /me/email/verified`](#post-meemailverified)'s, so guesses at either count together) → `validate(archiveSchema)`
→ `store.controller.archiveStore` → `store.service.archiveStore` → `set_store_status` with a reason
([SCHEMA.md](SCHEMA.md#stores)). `store.archive` is the brand's owner only: a MANAGER or STAFF member is 403; anyone
without a standing at a store that is not `ACTIVE` is 404, at a live one 403, as for every store route; a template is 404.

Body (`archiveSchema`, no other key): `confirmName` (the branch's name, trimmed, at most 80) and `code?` (6 digits). The
checks run in this order, and each refusal changes nothing:

1. `confirmName` must be the branch's name, compared trimmed and case-insensitive: else 400 `VALIDATION_ERROR`
   `details.field` `confirmName`.
2. Open orders (`store_open_orders`: an order `PENDING_PAYMENT`, `AWAITING_ACCEPTANCE`, `PLACED`, `PREPARING` or `READY`,
   or one with a refund not yet `PROCESSED`): 409 `ORDERS_OPEN` with `details` `{ kind: 'ordersOpen', count }`. Checked
   before the code, so no code is spent on a delete that cannot happen; `set_store_status` counts again under the row
   lock, so a checkout racing the delete loses.
3. The second step (`auth.service.confirmSecondStep`): an account with a verified TOTP factor must send an `aal2` token
   whose authenticator code was entered in the last `STEP_UP_MAX_AGE_SECONDS` (5 minutes; the token's newest `amr`
   `totp` entry, `domain/stepUp.ts`). Otherwise 403 `MFA_REQUIRED`, and the client asks for a fresh code; an older
   sign-in or an emailed code does not do instead. Any other account sends the 6-digit code
   Supabase Auth emailed it (the client's "Email me a code", `signInWithOtp`); the server checks it as
   `POST /me/email/verified` does. No `code` yet is 400 `VALIDATION_ERROR` with `details.field` `code`, which tells the
   client to ask for one; a wrong, expired or another account's code is 400 `CODE_INVALID`.

Then the store is archived with the reason "Deleted by the owner." (the admin console shows it): its pending team
invites are revoked and its memberships end, so it leaves the board and Manage for everyone (`requireStore` answers 404
for an `ARCHIVED` store on every route but this one) and every public read at once (the same cache keys as the admin's
archive). Emits `store.archived` and `store.changed`; the `store.changed` audit row carries the status and the reason.
No money moves. Answers 200 `{ store: ManagedStoreDto }`. A store already `ARCHIVED` is 200 with no code asked for, no
event and no log line; otherwise the controller logs `Branch deleted` with `storeId` and `by`.

| Status | Code               | When                                                                                               |
| ------ | ------------------ | -------------------------------------------------------------------------------------------------- |
| 200    |                    | `{ store }`, `status` `ARCHIVED`                                                                   |
| 400    | `VALIDATION_ERROR` | bad body; `details.field` `confirmName` (not the branch's name) or `code` (send a code)            |
| 400    | `CODE_INVALID`     | the emailed code is wrong, expired or another account's                                            |
| 401    | `UNAUTHORIZED`     | see [Authentication](#authentication)                                                              |
| 403    | `FORBIDDEN`        | a MANAGER or STAFF member, or no standing at a live store                                          |
| 403    | `MFA_REQUIRED`     | the account has an authenticator and the token holds no authenticator code from the last 5 minutes |
| 404    | `NOT_FOUND`        | a template, or a store the caller cannot see                                                       |
| 409    | `ORDERS_OPEN`      | open orders or unfinished refunds; `details` `{ kind: 'ordersOpen', count }`                       |
| 429    | `RATE_LIMITED`     | the per-user write limit or the email-code limits                                                  |

### GET /stores/:storeId/members

Code: `requireAuth` → `requireStore('team.manageStaff')` → `team.controller.listTeam` → `team.service.listTeam`. Returns
`{ members: MemberDto[], invites: InviteDto[] }`: the store's memberships (oldest first, with the person's name and
email) and its **open** invites (not accepted, not revoked; one past `expiresAt` is still listed but can no longer be
accepted). The brand's owner is not a member. Not cached. `team.manageStaff` is held by MANAGER and OWNER (a site ADMIN holds no team power)
([PERMISSIONS.md](PERMISSIONS.md#team-invites-and-removals)); STAFF get 403, a store the caller may not know is 404.

### POST /stores/:storeId/invites

Code: `requireAuth` → `requireStore('team.manageStaff')` → `writeLimiter` → `validate(createInviteSchema)` →
`team.controller.createInvite` → `team.service.createInvite`.

Body: `email` (trimmed, lower-cased, a valid address of at most 320 characters) and `role` (`MANAGER` or `STAFF`).
Answers 201 `{ invite: InviteDto, token: string }`. The `token` (32 random bytes, base64url) is in this answer only:
the database keeps its sha-256, so it cannot be shown again, and nothing sends mail yet, so the inviter shares the link
out of band. The invite expires after 7 days (`INVITE_EXPIRY_DAYS`, [CONFIGURATION.md](CONFIGURATION.md#platform-constants)).
Expired open invites for that email are revoked first, so it can be invited again.

| Status | Code                | When                                                                                   |
| ------ | ------------------- | -------------------------------------------------------------------------------------- |
| 201    |                     | `{ invite, token }`                                                                    |
| 400    | `VALIDATION_ERROR`  | bad email or role                                                                      |
| 403    | `FORBIDDEN`         | not a `team.manageStaff` holder, or inviting a `MANAGER` without `team.manageManagers` |
| 409    | `MEMBERSHIP_EXISTS` | the email already works at the store, or already has an open invite there              |

### DELETE /stores/:storeId/invites/:inviteId

Code: `requireAuth` → `requireStore('team.manageStaff')` → `writeLimiter` → `team.controller.revokeInvite` →
`team.service.revokeInvite`. Answers 204. Revoking an invite twice is a no-op (204). An invite that was accepted, does
not exist, belongs to another store or has an id that is not a UUID is 404. Revoking a `MANAGER` invite also needs
`team.manageManagers` (403 without it).

### DELETE /stores/:storeId/members/:membershipId

Code: `requireAuth` → `requireStore('team.manageStaff')` → `writeLimiter` → `team.controller.removeMember` →
`team.service.removeMember`. Answers 204. A membership of another store, an unknown one or an id that is not a UUID is 404. Removing a `MANAGER` needs `team.manageManagers`, except that a manager may remove themselves. The person's access
ends on their next request, because `requireAuth` reads memberships on every request.

### DELETE /stores/:storeId/membership

Code: `requireAuth` → `requireStore('team.leave')` → `writeLimiter` → `team.controller.leaveStore` →
`team.service.leaveStore`. A STAFF or MANAGER member leaves the store: it deletes the caller's own membership there
and nothing else (their memberships at other stores stay), with an audit row naming them. Answers 204. The brand's
owner has no membership to leave, so they, an admin and a customer get 403 (`FORBIDDEN`), as does a second leave; a
store the caller may not see is 404. Access ends on the next request. The client's "Your stores" list on `/profile`
calls it.

### POST /me/invites/accept

Code: `requireAuth` → `inviteAcceptLimiter` → `validate(acceptInviteSchema)` → `team.controller.acceptInvite` →
`team.service.acceptInvite` → `accept_store_invite` RPC ([SCHEMA.md](SCHEMA.md#accept_store_invite)).

Body: `token` (1–100 characters). Answers 200 `{ membership: { id, role, store: { id, slug, name } } }`, so the client
can go to the store. The invite must be for the signed-in account's email. **Every refusal is the same 404
`NOT_FOUND`** ("That invite is not valid any more."): an unknown token, another account's invite, an expired, revoked
or already used one, or a member of another role at that store (the invite stays open). So a token cannot be probed.
A repeat by the account that accepted it answers 200 with the same membership. Limited per signed-in user by
`RATE_LIMIT_INVITE_ACCEPT_MAX` (429 `RATE_LIMITED`). The token travels in the body and is never logged
([LOGGING.md](LOGGING.md#never-logged)).

### POST /me/brand-invites/accept

Code: `requireAuth` → `inviteAcceptLimiter` (the same instance as `POST /me/invites/accept`, so the two routes count
together) → `validate(acceptInviteSchema)` → `team.controller.acceptOwnerInvite` → `team.service.acceptOwnerInvite` →
`accept_brand_invite` RPC ([SCHEMA.md](SCHEMA.md#accept_brand_invite)).

Body: `token` (1–100 characters). Answers 200 `{ brand: { id, name, slug } }`, so the client can go to `/staff`. The
account becomes the brand's owner. **Every refusal is the same 404 `NOT_FOUND`** ("That invite is not valid any
more."): an unknown token, another account's invite, an expired, revoked or already used one, a brand that has an
owner by now, or a platform `ADMIN` account ([PERMISSIONS.md](PERMISSIONS.md#owner-invites)). A repeat by the account
that accepted it answers 200 with the same brand. Limited per signed-in user by `RATE_LIMIT_INVITE_ACCEPT_MAX` (429
`RATE_LIMITED`). The controller logs `Owner invite accepted` with `brandId`; the token is never logged.

### Notifications (/me)

Code: `server/src/routes/me.routes.ts` → `requireAuth` → `validate` → `notification.controller` →
`notification.service` (the inbox) and `push.service` (the devices). Every route is the caller's own and scoped by
`userId`; like every `/api` response none is cached (`no-cache`). The rows are written by the worker, never by a
route ([JOBS.md](JOBS.md#notifications)). None of the four uses `writeLimiter`.

- **`GET /me/notifications`** takes `cursor?` (the previous page's `nextCursor`, `<created_at>|<id>`; 400
  `VALIDATION_ERROR` otherwise). Answers 200 `NotificationsPageDto`: up to 20 rows, newest first (the id breaking ties),
  and `nextCursor` (the last row's pair, or null on the last page). Rows sharing one instant are all paged.
- **`POST /me/notifications/read`** takes no body and marks every unread row of the caller's as read. 204; repeating
  it changes nothing.
- **`POST /me/push-subscriptions`** takes the browser's `PushSubscription.toJSON()`: `endpoint` (an `https` URL of at
  most 1024 characters, on a browser push service: `fcm.googleapis.com`, `updates.push.services.mozilla.com`,
  `*.notify.windows.com`, `*.push.apple.com`; no port, no credentials) and `keys.p256dh` and `keys.auth` (base64url of exactly a
  65-byte P-256 key and a 16-byte secret). Anything else is 400 `VALIDATION_ERROR`. The row is keyed by `endpoint`: a
  device that was another account's is re-bound to the caller, and a revoked one is revived. An account keeps at most
  `MAX_PUSH_DEVICES` (10) live devices: subscribing another deletes the least recently seen (deleted, not revoked, so made-up
  endpoints cannot grow the table: scan F8). `writeLimiter` applies, as on `DELETE` and `POST /me/notifications/read`. Answers 201 `{ subscription: { id } }`; the client keeps the
  id for the DELETE. It does not need `push` to be configured or the flag to be on.
- **`DELETE /me/push-subscriptions/:id`** removes one of the caller's own subscriptions: 204. An unknown id or
  another user's is 404 `NOT_FOUND` ("There is no such push subscription."). A malformed id is 400.

`NotificationsPageDto`: `{ notifications: NotificationDto[], nextCursor: string | null }`. `NotificationDto`: `id`,
`type` (the template: `order.confirmed`, `order.new`, `order.ready`, `order.cancelled`), `title`, `body`, `path` (an
app path a tap opens), `read` (boolean) and `createdAt` (ISO 8601). Nothing else of the row's `data` is sent. A
notification never carries a phone number or a pickup code.

### GET /me/stores/:storeId/usuals

"Your usuals" (P7.6). `requireAuth`; `me.routes.ts` → `usuals.controller` → `usuals.service` → the
`user_top_items` RPC. The caller's own, so `Cache-Control: private, no-store` and never the server's read cache.
Answers 200 `{ userId, items: UsualDto[] }` (`userId`: the caller, so the browser shows them only while that
account is signed in): at most six (`USUALS_MAX`), best first, each `{ menuItemId, orderCount }`, an
item of this store's menu that can be bought now (the store `ACTIVE`, the item live and in stock) and was in at least `usuals_min_orders` of the caller's `COLLECTED`
orders there in the last 90 days; `orderCount` is that number of orders. Ranked by the sum of
`exp(−age in days / usuals_half_life_days)` over those orders. `items` is empty while the `usuals` flag is off for
the caller and store, and for a store with nothing to show or an unknown id; never an error. A malformed id is 400
`VALIDATION_ERROR`, no token 401. The client matches each id to its item in the store's menu.

### My restaurants (/me/favourite-stores)

P12.3. `requireAuth` (any role); `me.routes.ts` → `favourite.controller` → `favourite.service`. Only the caller's own
list.

- **`GET /me/favourite-stores`**: `{ storeIds, suggestedStoreIds }` (`FavouriteStoresDto`). `storeIds` is newest
  first, and may name a store no longer listed. `suggestedStoreIds` is `ACTIVE` stores, not kept, with two or more
  collected orders of the caller's in the last 90 days. `Cache-Control: private, no-store`, never the server's read
  cache. Both are empty while the `discovery` flag is off.
- **`PUT /me/favourite-stores/:storeId`** (`writeLimiter`): keeps the store; 204, also when it was already kept. 404
  `NOT_FOUND` "Store not found." for a malformed or unknown id, a store that is not `ACTIVE`, a template, or while
  `discovery` is off. 409 `FAVOURITES_LIMIT_REACHED` at `max_favourite_stores`.
- **`DELETE /me/favourite-stores/:storeId`** (`writeLimiter`): 204, whether or not it was kept, for a store of any
  status and with `discovery` off. A malformed id is 404.

### GET /admin/settings

Code: `requireAuth` → `requireAdmin` → `admin.controller.getSettings` → `settings.service.getSettings`. Returns the
single `site_settings` row as `{ settings: SiteSettingsDto }`. Read through the same 10 s process cache as the menu
and store (key `'site_settings'`; see [Caching](#caching)).

| Status | Code           | When                                  |
| ------ | -------------- | ------------------------------------- |
| 200    |                | `{ settings: SiteSettingsDto }`       |
| 401    | `UNAUTHORIZED` | see [Authentication](#authentication) |
| 403    | `FORBIDDEN`    | caller is not `ADMIN`                 |
| 403    | `MFA_REQUIRED` | `ADMIN` without an `aal2` token       |

### PATCH /admin/settings

Code: `requireAuth` → `requireAdmin` → `validate(updateSettingsSchema)` → `admin.controller.updateSettings` →
`settings.service.updateSettings`. A save that changes a value writes one `audit_log` row naming the admin and the
request id; a save of the same values writes none ([SCHEMA.md](SCHEMA.md#audit_row_change)).

Body (`server/src/schemas/admin.schema.ts`), every field optional but at least one required:

| Field                                                                           | Type   | Rules                                                                                                                            |
| ------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------- |
| ---                                                                             | ---    | ---                                                                                                                              |
| `customerOrderHistoryLimit`                                                     | number | whole number, 1–200                                                                                                              |
| `staffOrderListLimit`                                                           | number | whole number, 1–500                                                                                                              |
| `maxLinesPerOrder`                                                              | number | whole number, 1–100 ("Items per order must be …")                                                                                |
| `orderPollMs`, `ordersPollMs`, `staffBoardPollMs`                               | number | whole number, 2000–60000 ("Order page refresh / Order list refresh / Staff board refresh must be …")                             |
| `clientErrorSamplePercent`                                                      | number | whole number, 0–100 ("Error reporting sample must be …")                                                                         |
| `maxCancellationFeePercent`                                                     | number | whole number, 0–100 ("Maximum cancellation fee must be …")                                                                       |
| `standardCancelMinutes`                                                         | number | whole number, 1–60 ("Free cancellation must be …")                                                                               |
| `grievanceOfficerName`, `grievanceOfficerDesignation`                           | string | trimmed, at most 80 characters; `''` clears                                                                                      |
| `grievanceOfficerEmail`, `supportEmail`                                         | string | a valid email of at most 254 characters, or `''`                                                                                 |
| `grievanceOfficerPhone`                                                         | string | a valid phone number of at most 30 characters, or `''`                                                                           |
| `sellerLegalName`, `sellerAddress`                                              | string | trimmed, at most 120 and 300 characters; `''` clears                                                                             |
| `holdTtlSeconds`                                                                | number | whole number, 120–1800 ("Checkout hold must be …")                                                                               |
| `maxPendingCheckouts`                                                           | number | whole number, 1–50 ("Unpaid checkouts per customer must be …")                                                                   |
| `defaultCommissionBps`                                                          | number | whole number, 0–5000 ("Default commission must be …"); the commission in basis points a store without its own is charged         |
| `complaintWindowHours`                                                          | number | whole number, 1–168 ("Complaint window must be …")                                                                               |
| `complaintReviewLimit`                                                          | number | whole number, 0–20 ("Complaint review limit must be …")                                                                          |
| `orderWindowHorizonWeeks`                                                       | number | whole number, 1–12 ("Pre-order weeks ahead must be …")                                                                           |
| `pickupReminderMinutes`                                                         | number | whole number, 5–240 ("Pre-order pickup reminder must be …")                                                                      |
| `whatsappMonthlyTemplateCap`                                                    | number | whole number, 0–1000000 ("WhatsApp messages a month must be …")                                                                  |
| `maxActiveAnnouncements`                                                        | number | whole number, 1–10 ("Posted slides per store must be …")                                                                         |
| `maxBannerSlides`                                                               | number | whole number, 1–8 ("Slides on a banner must be …")                                                                               |
| `newItemDays`                                                                   | number | whole number, 1–30 ("New item days must be …")                                                                                   |
| `trendingWindowMinutes`                                                         | number | whole number, 30–720 ("Trending window must be …")                                                                               |
| `trendingMinOrders`                                                             | number | whole number, 2–100 ("Trending orders must be …")                                                                                |
| `ratingMinCount`                                                                | number | whole number, 1–100 ("Ratings before a score shows must be …")                                                                   |
| `ratingPriorMean`                                                               | number | 1–5, kept to two decimals ("Starting score must be …")                                                                           |
| `ratingPriorWeight`                                                             | number | whole number, 0–1000 ("Starting score weight must be …")                                                                         |
| `discoveryRadiusKm`                                                             | number | whole number, 1–50 ("Near you radius must be …")                                                                                 |
| `storeRankWeightDistance`, `storeRankWeightRating`, `storeRankWeightPopularity` | number | whole number, 0–100 each; sent all three together, summing to 100 ("Send the three ranking weights together, adding up to 100.") |
| `maxFavouriteStores`                                                            | number | whole number, 1–200 ("Stores in My restaurants must be …")                                                                       |
| `minClientVersion`                                                              | string | `^\d+\.\d+\.\d+$` ("Minimum client version must look like 1.2.3.")                                                               |

- An out-of-range or non-integer value is 400 `VALIDATION_ERROR` ("Customer order history limit must be at least
  1."/"...at most 200."/"...must be a whole number.", and the equivalent messages for the staff limit).
- Sending neither field is 400 `VALIDATION_ERROR` "Send at least one setting to change."
- The bounds mirror the `site_settings` check constraints exactly (see [SCHEMA.md](SCHEMA.md#site_settings)), so a
  bad value is always a 400 here, never a database error.
- Only the fields sent are written (`settings.service.ts` maps each defined field to its column).
- On success, `updated_by` is set to the calling admin's id, `updated_at` advances, and the process cache key
  `'site_settings'` is invalidated at once, so the very next `GET /api/orders` (on this API instance) uses the new
  limit. The controller logs `Site settings changed` at `info` with the names of the saved fields (`changed`, never their values: some are a person's email or phone) and `by: admin.id`.

| Status | Code               | When                                                     |
| ------ | ------------------ | -------------------------------------------------------- |
| 200    |                    | `{ settings: SiteSettingsDto }`                          |
| 400    | `VALIDATION_ERROR` | a field out of bounds, wrong type, or neither field sent |
| 401    | `UNAUTHORIZED`     | see [Authentication](#authentication)                    |
| 403    | `FORBIDDEN`        | caller is not `ADMIN`                                    |

### GET /stores/:storeId/audit

Code: `requireAuth` → `requireStore('audit.store')` → `validate(auditQuerySchema, 'query')` →
`admin.controller.listStoreAudit` → `audit.service.listAudit(query, storeId)`. The same cursor query as
[`GET /admin/audit`](#get-adminaudit) (same parameters, same `Cache-Control: no-store`), narrowed to
`audit_log.store_id = req.store.id`, as `AuditPageDto`: the entries carry no `actorName`, so a store reader learns no
name (an admin's or a customer's) it did not already see. The store comes from the path through `requireStore`, never from the query:
a `storeId` in the query string is dropped by the schema and has no effect. The rows hold statuses, settings, hours
and team changes, no customer data; an invite's row carries the invited email, which the same roles see in the team
list. MANAGER, OWNER and ADMIN may read it; STAFF get 403, a store the caller cannot see is 404 as for the other store
routes.

### GET /admin/audit

Code: `requireAuth` → `requireAdmin` → `validate(auditQuerySchema, 'query')` → `admin.controller.listAudit` →
`audit.service.listAudit`. One page of the `audit_log` ([SCHEMA.md](SCHEMA.md#audit_log)), newest first, as
`AdminAuditPageDto`: each entry is an `AuditEntryDto` plus `actorName`, the actor's profile name (null for a system
actor or a missing profile row; an erased account keeps its row, named `Deleted customer`), from one extra `profiles` read per page (`audit.service.actorNames`; `actor_id` has no
foreign key to join on). Never read through the process cache: every request reads the table. Answered with
`Cache-Control: no-store` instead of the global `no-cache`, so the log never stays in the browser's cache after the
admin signs out (it is not polled, so an ETag would save nothing). The admin console's Audit log reads it.

Query (`server/src/schemas/admin.schema.ts`), every parameter optional:

| Param        | Type          | Rules                                                                                       |
| ------------ | ------------- | ------------------------------------------------------------------------------------------- |
| `entityType` | string        | one of `AUDIT_ENTITY_TYPES` (`server/src/schemas/admin.schema.ts`: the audited entities)    |
| `entityId`   | string        | 1–64 characters; needs `entityType` (the same id can belong to entities of different types) |
| `actorId`    | string (uuid) | the profile that made the change                                                            |
| `from`       | ISO 8601      | date and time with an offset (`2026-11-02T10:00:00Z`); `occurredAt >= from`                 |
| `to`         | ISO 8601      | same format; `occurredAt < to`                                                              |
| `before`     | number        | whole number ≥ 1: the previous page's `nextCursor`; only rows with a smaller `id`           |
| `limit`      | number        | whole number, 1–100, default 50 (`AUDIT_PAGE`)                                              |

- `from` must be before `to` when both are sent (400 otherwise).
- Paging is keyset on `id`: pass `nextCursor` back as `before` until it is `null`. `before` is the only cursor:
  `occurredAt` is rounded to the millisecond, so echoing it back as `to` can skip rows from the same millisecond. A row written mid-walk lands
  before the first page, so a walk never repeats or skips a row. `nextCursor` is `null` exactly on the last page.
- An entity with no rows is 200 `{ entries: [], nextCursor: null }`, never 404.

| Status | Code               | When                                                                                            |
| ------ | ------------------ | ----------------------------------------------------------------------------------------------- |
| 200    |                    | `AdminAuditPageDto`                                                                             |
| 400    | `VALIDATION_ERROR` | a parameter out of bounds or malformed; `entityId` without `entityType`; `from` not before `to` |
| 401    | `UNAUTHORIZED`     | see [Authentication](#authentication)                                                           |
| 403    | `FORBIDDEN`        | caller is not `ADMIN`                                                                           |
| 403    | `MFA_REQUIRED`     | `ADMIN` without an `aal2` token                                                                 |

### GET /admin/flags

Code: `requireAuth` → `requireAdmin` → `admin.controller.listFlags` → `flags.service.listFlags`. Every feature flag
ordered by key, for the admin's Feature switches. `rules` is null when the stored rules do not parse (a hand edit): the
flag is then off for everyone, whatever `enabled` says. Read from the database on every request,
never from the `'feature_flags'` cache, so a flip made on another API instance shows. 200 `{ flags: FeatureFlagDto[] }`,
`Cache-Control: no-store` (it names admins);
403 `FORBIDDEN` for anyone but an ADMIN and `MFA_REQUIRED` without the second factor.

### PATCH /admin/flags/:key

Code: `requireAuth` → `requireAdmin` → `writeLimiter` → `validate(updateFlagSchema)` → `admin.controller.updateFlag` →
`flags.service.setFlag`. Flips one feature flag ([SCHEMA.md](SCHEMA.md#feature_flags)). A change writes one
`audit_log` row (`feature_flag.changed`) naming the admin and the request id; a save of the same values writes none.
The admin's Feature switches send `{ enabled }` alone, so a flag keeps its `rules`. Flags are created by migrations, never here.

Body (`server/src/schemas/admin.schema.ts`), every field optional but at least one required:

| Field           | Type    | Rules                                                                                                                                                                                                          |
| --------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`       | boolean | off is off for everyone                                                                                                                                                                                        |
| `clientVisible` | boolean | whether `GET /api/config` serves it (P1 PR 14)                                                                                                                                                                 |
| `rules`         | object  | replaces the stored rules whole; only `storeIds` (1–100 distinct store uuids), `roles` (1–3 distinct of `CUSTOMER`, `STAFF`, `ADMIN`) and `percent` (whole number 0–100), each optional; `{}` clears targeting |

- Any other key in `rules` is 400 (a misspelt `storeId` would otherwise turn a targeted flag on for everyone).
- A rule kind the flag cannot honour (`supportedRules` of `FeatureFlagDto`, from `server/src/domain/flagRules.ts`) is
  400 `VALIDATION_ERROR` with a sentence saying why, and nothing is written; `{}` is always allowed. A key that is not
  in that registry supports none.
- On success `updated_by` is the admin, and the process cache key `'feature_flags'` is invalidated at once, so the next
  evaluation on this API instance sees the flip. The controller logs `Feature flag changed` at `info` with the key, the
  fields sent and `by: admin.id`.

| Status | Code               | When                                                                                             |
| ------ | ------------------ | ------------------------------------------------------------------------------------------------ |
| 200    |                    | `{ flag: FeatureFlagDto }`                                                                       |
| 400    | `VALIDATION_ERROR` | a field of the wrong type, a malformed rule, a rule kind the flag cannot honour, or nothing sent |
| 401    | `UNAUTHORIZED`     | see [Authentication](#authentication)                                                            |
| 403    | `FORBIDDEN`        | caller is not `ADMIN`                                                                            |
| 403    | `MFA_REQUIRED`     | `ADMIN` without an `aal2` token                                                                  |
| 404    | `NOT_FOUND`        | no flag has that key                                                                             |

### Reconciliation

What the reconciler found that did not agree about money, and refunds a person must look at (P5.10;
[PAYMENTS.md](PAYMENTS.md#reconciliation) has the runbook). No screen until P7.4, so these DTOs have no client copy yet
(`NO_CLIENT_COPY` in `scripts/ci/check-dto-parity.mjs`). All four are `requireAuth` → `requireAdmin`, answer
`Cache-Control: no-store`, and are read straight from the database. Code: `admin.controller` → `recon.service`;
schemas `server/src/schemas/recon.schema.ts`.

`ReconExceptionDto`: `{ id, kind, provider, orderId, detail, createdAt, resolvedAt, resolvedBy, resolutionNote }`;
`detail` holds ids, amounts in paise and states. `AdminRefundDto`: `{ id, orderId, paymentId, amountPaise, reason,
state, attempts, lastError, gatewayRefundId, createdAt, updatedAt, processedAt }`.

- **`GET /admin/recon/exceptions?status=open|resolved`**: open ones (the default) newest first, or resolved ones by
  when they were resolved; at most 100 (`ADMIN_RECON_LIST_MAX`).
- **`POST /admin/recon/exceptions/:exceptionId/resolve`** with `{ note }` (1–500 characters, trimmed; required): closes
  it (`resolve_recon_exception`), writing one `audit_log` row (`recon_exception.resolved`) naming the admin. A repeat on
  one already resolved is 200 with the first note and no second row. Logs `info` "Reconciliation exception resolved".
- **`GET /admin/refunds?state=`**: refunds in that `refund_state`, or every refund not yet `PROCESSED` when none is
  given; newest first, at most 100.
- **`POST /admin/refunds/:refundId/retry`**: a `MANUAL_REVIEW` refund back to `REQUESTED` with `refund.requested`
  emitted (`retry_refund`), so the worker tries it again with fresh attempts; one `audit_log` row
  (`refund.state_changed`). A refund already `REQUESTED` or `PROCESSING` is 200 with nothing changed. Logs `info`
  "Refund retried".

| Status | Code                        | When                                                              |
| ------ | --------------------------- | ----------------------------------------------------------------- |
| 200    |                             | as above                                                          |
| 400    | `VALIDATION_ERROR`          | an unknown `status` or `state`; a note missing, blank or over 500 |
| 401    | `UNAUTHORIZED`              | see [Authentication](#authentication)                             |
| 403    | `FORBIDDEN`                 | caller is not `ADMIN`                                             |
| 403    | `MFA_REQUIRED`              | `ADMIN` without an `aal2` token                                   |
| 404    | `NOT_FOUND`                 | no exception or refund has that id (a malformed id too)           |
| 409    | `INVALID_STATUS_TRANSITION` | a retry of a refund already `PROCESSED`                           |

### Restaurant onboarding (admin)

A platform admin makes a brand, then invites its owner by email (P7.4a), and archives a brand that has no owner. All five routes are `requireAuth` →
`requireAdmin`, answer `Cache-Control: no-store` (they carry owner and invitee emails) and log ids only, never an
email. Nothing sends mail: the admin shares the link out of band. The invitee accepts with [`POST /me/brand-invites/accept`](#post-mebrand-invitesaccept).

`BrandInviteDto`: `{ id, email, expiresAt, createdAt }`. `AdminBrandDto`: `{ id, name, slug, status, createdAt,
branchCount, owner: { id, name, email } | null, invite: BrandInviteDto | null }`; `status` is `ARCHIVED` once the chain
was archived. `branchCount` leaves the template out. `invite` is
the brand's open invite, and an expired one still shows until it is closed. Decisions: one open invite per brand (a new
one closes the old), an invite is refused while the brand has an owner, a new brand is `ACTIVE` with an empty template.

### GET /admin/brands

Code: `requireAuth` → `requireAdmin` → `admin.controller.listBrands` → `adminBrand.service.listBrands`. Answers 200
`{ brands: AdminBrandDto[] }`, by name, capped at `STORE_LIST_MAX` (a `Brands truncated` warning when it bites).

| Status | Code           | When                                  |
| ------ | -------------- | ------------------------------------- |
| 200    |                | `{ brands }`                          |
| 401    | `UNAUTHORIZED` | see [Authentication](#authentication) |
| 403    | `FORBIDDEN`    | caller is not `ADMIN`                 |
| 403    | `MFA_REQUIRED` | `ADMIN` without an `aal2` token       |

### POST /admin/brands

Code: `requireAuth` → `requireAdmin` → `writeLimiter` → `validate(createBrandSchema)` → `admin.controller.createBrand` →
`adminBrand.service.createBrand` → `create_brand` RPC ([SCHEMA.md](SCHEMA.md#stores)).

Body: `name` and optional `slug`, with the same rules as a store's ([`createStoreSchema`](#post-brandsbrandidstores)).
The slug is made from the name when not sent. Answers 201 `{ brand: AdminBrandDto }`: an `ACTIVE` brand with no owner and
an empty template, in one transaction. The controller logs `Brand created` with `brandId` and `by`.

| Status | Code               | When                                                                                                                      |
| ------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| 201    |                    | `{ brand }`                                                                                                               |
| 400    | `VALIDATION_ERROR` | bad name or slug, or a name too short to make a slug (`details.field` `slug`)                                             |
| 401    | `UNAUTHORIZED`     | see [Authentication](#authentication)                                                                                     |
| 403    | `FORBIDDEN`        | caller is not `ADMIN`                                                                                                     |
| 403    | `MFA_REQUIRED`     | `ADMIN` without an `aal2` token                                                                                           |
| 409    | `SLUG_TAKEN`       | another brand uses the slug ("Another restaurant already uses that web address. Choose another."); `details.field` `slug` |
| 429    | `RATE_LIMITED`     | the per-user write limit                                                                                                  |

### POST /admin/brands/:brandId/invites

Code: `requireAuth` → `requireAdmin` → `writeLimiter` → `validate(createBrandInviteSchema)` →
`admin.controller.createOwnerInvite` → `adminBrand.service.createOwnerInvite` → `create_brand_invite` RPC
([SCHEMA.md](SCHEMA.md#stores)).

Body: `email`, with the rules of a store invite's ([`createInviteSchema`](#post-storesstoreidinvites)). Answers 201
`{ invite: BrandInviteDto, token: string }`. The `token` (32 random bytes, base64url) is in this answer only: the
database keeps its sha-256 (`brand_invites.token_hash`). The invite expires after 7 days (`INVITE_EXPIRY_DAYS`,
[CONFIGURATION.md](CONFIGURATION.md#platform-constants)). The brand's open invite, expired or not, is closed first, so a
new link is the answer to a lost one. The controller logs `Owner invite created` with `brandId`, `inviteId` and `by`.

| Status | Code               | When                                                                                               |
| ------ | ------------------ | -------------------------------------------------------------------------------------------------- |
| 201    |                    | `{ invite, token }`                                                                                |
| 400    | `VALIDATION_ERROR` | bad email                                                                                          |
| 401    | `UNAUTHORIZED`     | see [Authentication](#authentication)                                                              |
| 403    | `FORBIDDEN`        | caller is not `ADMIN`                                                                              |
| 404    | `NOT_FOUND`        | no such brand, or a `brandId` that is not a UUID                                                   |
| 400    | `VALIDATION_ERROR` | `field: 'email'`: the email belongs to a platform admin, who can never accept an owner invite (D6) |
| 409    | `BRAND_HAS_OWNER`  | the brand has an owner already ("That restaurant already has an owner.")                           |
| 429    | `RATE_LIMITED`     | the per-user write limit                                                                           |

### DELETE /admin/brands/:brandId/invites/:inviteId

Code: `requireAuth` → `requireAdmin` → `writeLimiter` → `admin.controller.revokeOwnerInvite` →
`adminBrand.service.revokeOwnerInvite`. Answers 204. Revoking twice is a no-op (204). An invite that was accepted, does
not exist, belongs to another brand or has an id that is not a UUID is 404, including one accepted between the read
and the update. The controller logs `Owner invite revoked` with `brandId`, `inviteId` and `by` only when a row
changed (a repeat writes no line).

### POST /admin/brands/:brandId/archive

Code: `requireAuth` → `requireAdmin` → `writeLimiter` → `validate(archiveBrandSchema)` → `admin.controller.archiveBrand`
→ `adminBrand.service.archiveOwnerlessBrand` → `archive_brand` RPC ([SCHEMA.md](SCHEMA.md#stores)). An admin archives a
chain with no owner (`brands.owner_id` null), once every branch is archived (each through
[`POST /admin/stores/:storeId/archive`](#stores-admin)). An owned chain is its owner's to delete
([`POST /brands/:brandId/archive`](#post-brandsbrandidarchive)).

Body: `confirmName` (the chain's name, trimmed and case-insensitive) and `reason` (as a store move's: 1–200 characters),
no other key. The chain and its template become `ARCHIVED` with the reason (`brands.status_reason`, the template's
`status_reason`), its open owner invite is revoked, and it emits `brand.archived`. Answers 200 `{ brand: AdminBrandDto }`;
a repeat is 200 with no event. The controller logs `Chain archived` with `brandId` and `by`.

| Status | Code                        | When                                                                      |
| ------ | --------------------------- | ------------------------------------------------------------------------- |
| 200    |                             | `{ brand }`, `status` `ARCHIVED`                                          |
| 400    | `VALIDATION_ERROR`          | bad body, or `details.field` `confirmName`: not the chain's name          |
| 401    | `UNAUTHORIZED`              | see [Authentication](#authentication)                                     |
| 403    | `FORBIDDEN`                 | caller is not `ADMIN`                                                     |
| 403    | `MFA_REQUIRED`              | `ADMIN` without an `aal2` token                                           |
| 404    | `NOT_FOUND`                 | no such brand, or a `brandId` that is not a UUID                          |
| 409    | `BRAND_HAS_OWNER`           | the chain has an owner                                                    |
| 409    | `INVALID_STATUS_TRANSITION` | a branch is not archived yet ("Delete every branch of this chain first.") |
| 429    | `RATE_LIMITED`              | the per-user write limit                                                  |

### Stores (admin)

A platform admin suspends, restores or archives a branch with a reason, and opens a read-only support view of it (P7.4,
P7 PR 19). Every route is `requireAuth` → `requireAdmin` (an `ADMIN` without an `aal2` token is 403 `MFA_REQUIRED`;
anyone else 403 `FORBIDDEN`) and answers `Cache-Control: no-store`. A template, or a `storeId` that names no store, is
404 `NOT_FOUND`; one that is not a UUID is 400 `VALIDATION_ERROR`. Code: `admin.routes.ts` → `admin.controller` →
`adminStore.service`.

`AdminStoreDto`: `{ id, name, slug, brand: { id, name }, status, statusReason, statusChangedAt, missing }`. `statusReason`
and `statusChangedAt` are the last suspend, restore or archive (null until an admin moved the store); `missing` is the
owner's go-live checklist (`store_publish_missing`: `address`, `hours`, `menu`; empty is ready).

**`GET /admin/stores?status=&cursor=`**: one page of `ADMIN_STORE_PAGE` (50) branches by name, templates left out:
`{ stores: AdminStoreDto[], nextCursor: number | null }`. `status` narrows to one `store_status`; `cursor` is the
previous page's `nextCursor` (an offset: a store created mid-walk can shift one row between pages). A bad `status` or
`cursor` is 400.

**`POST /admin/stores/:storeId/suspend`, `/restore`, `/archive`**: `writeLimiter` → `validate(storeStatusReasonSchema)`.
Body `{ reason }`: trimmed, 1 to `LIMITS.store.statusReasonMax` (200) characters, no other key. Calls `set_store_status`
with the reason ([SCHEMA.md](SCHEMA.md#stores)): suspend is `ACTIVE` → `SUSPENDED`, restore `SUSPENDED` → `ACTIVE`,
archive any status but `ARCHIVED` → `ARCHIVED`, which is final. An archive is refused while the store has open orders or
unfinished refunds, 409 `ORDERS_OPEN` with `details` `{ kind: 'ordersOpen', count }` (the check the owner's delete
shares, `store_open_orders`), and it ends the store's team: pending invites are revoked and memberships end, so the store
leaves its people's board and Manage. Answers 200 `{ store: AdminStoreDto }`. A repeat (the
store is already there) is 200 with the store unchanged, its first reason kept, and no event or log line. Any other
move is 409 `INVALID_STATUS_TRANSITION` ("Only a live store can be suspended." / "Only a suspended store can be
restored. An archived store stays archived."). A move emits `store.suspended`, `store.restored` or `store.archived`
([JOBS.md](JOBS.md#events)) and `store.changed`, and leaves a `store.changed` audit row with the status and the reason.
It drops the store's public cache entries (`store:<id>`, `stores:list`, `menu:<id>`, `store_ref:<slug>`,
`store_eta:<id>`), so a suspended store leaves `GET /stores`, `GET /stores/:storeRef`, its menu, hours and counter
screen at once, and `POST /checkout` answers 404 for it (as for any store that is not `ACTIVE`). Its people keep their
standing there (`requireStore`), so the orders already paid still move to `COLLECTED` (D11). The controller logs
`Store status changed` with `storeId`, `status` and `by`, never the reason.

**`GET /admin/stores/:storeId/view`**: the support view (D8), `AdminStoreViewDto`:
`{ store: ManagedStoreDto, brand: { id, name, slug }, menu: ManagedMenuItemDto[], board: AdminViewOrderDto[] }`. Any
status but a template's. `menu` is the store's items, archived ones left out; `board` is what its staff see on
`GET /stores/:storeId/orders` (open orders, then its latest finished ones), as `AdminViewOrderDto`: an `OrderDto`
without `hasPhone`. Nothing in it names or hints at the customer's number. Each open first writes one audit row
(`record_store_view`: action `admin.store_view`, the admin as actor, the store as entity), so no view is served without
it; the controller logs `Store support view opened`. It is read-only: no route lets an admin move an order, and the
store's own order routes still answer an admin 403 FORBIDDEN, live or suspended, since `MATRIX` gives `ADMIN` no
order capability ([PERMISSIONS.md](PERMISSIONS.md)).

### Staging team tool (not in production)

Code: `requireAuth` → `requireAdmin` → `notInProduction` (`admin.routes.ts`) → `admin.controller.listStagingTeam` /
`assignStagingTeam` (PUT adds `writeLimiter` and `validate(stagingTeamAssignSchema)`) → `stagingTeam.service`. Test
tooling: an admin puts any account, another admin or itself included, on any store's team at once, with no invite. When
`APP_ENV=production` both routes answer 404 `NOT_FOUND` (after the admin check, so a non-admin still gets 403).

`GET` answers `{ people: { id, name, email, role }[], stores: { id, name, brandName }[] }`: accounts admins first, then
by name; stores by name, brand templates left out; each list capped at `STORE_LIST_MAX` (a `Staging team lists
truncated` warning when it bites). `Cache-Control: no-store` (emails).

`PUT` takes `{ userId: uuid, storeId: uuid, role: 'OWNER' | 'MANAGER' | 'STAFF' }`. `OWNER` revokes the brand's open
owner invite, then sets the store's brand `owner_id`, replacing any owner (two writes: a failure leaves the owner as it
was, and a repeat finishes it); `MANAGER`
and `STAFF` add the `store_memberships` row or change its role (one row per account and store). Every write goes
through the audit triggers with the admin as actor; no domain event. An unknown
account or store (or a brand template) is 404. Answers 204; logs `Staging team assigned` with the ids, role and `by`.

### Fake gateway (non-production)

Code: `server/src/routes/fakeGateway.routes.ts` → `validate(…, 'params')` →
`server/src/controllers/fakeGateway.controller.ts`. The payment page of the fake provider
([PAYMENTS.md](PAYMENTS.md#the-fake-provider)), for local development, CI and staging. Both routes answer only while
`PAYMENT_PROVIDER=fake`, read on every request; otherwise the router steps aside and the request continues down the stack: the ordinary 404
`NOT_FOUND`, unless the [client version gate](#client-version-gate) answers first (426 `CLIENT_OUTDATED` when
`min_client_version` is above the legacy `0.1.0` that a header-less request counts as). Production refuses `fake`, so they never exist there. They are mounted before the
[client version gate](#client-version-gate) (a browser's form post carries no `X-Client-Version`) and need no token:
the gateway order id is an unguessable uuid, as at a real provider. Answers are HTML and redirects, not JSON; an error
is the usual envelope.

| Route                                             | Does                                                                                                                                                  |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/fake-gateway/:gatewayOrderId`           | 200 `text/html`: the amount in paise, the status and three forms (Pay, Fail, Leave it pending); no script, no style                                   |
| `POST /api/fake-gateway/:gatewayOrderId/:outcome` | `outcome` is `pay` (`PAID`), `fail` (`FAILED`) or `pending` (`PENDING`). Sets the status, then 303 to the order's return URL. A paid order stays paid |

| Status | Code               | When                                                                                                          |
| ------ | ------------------ | ------------------------------------------------------------------------------------------------------------- |
| 200    |                    | the page (`GET`)                                                                                              |
| 303    |                    | the outcome was recorded (`POST`); `Location` is the return URL                                               |
| 400    | `VALIDATION_ERROR` | `gatewayOrderId` is not a uuid, or `outcome` is not one of the three                                          |
| 404    | `NOT_FOUND`        | an id the fake never issued, or `PAYMENT_PROVIDER` is not `fake` (the gate's 426 comes first when it applies) |

Using the page also posts a signed webhook to [`/api/webhooks/fake`](#post-webhooksprovider), fire and forget, as a real
provider would (the signature uses `FAKE_GATEWAY_SECRET`, [DEPLOYMENT.md](DEPLOYMENT.md)).

### WhatsApp

P7-B.3a, [ADR-013](adr/013-whatsapp-cloud-api.md). Each café can have its own WhatsApp number, held by the
platform's Meta business account, or be on the platform's shared KhaNha number (P16). A café answers on its own `LIVE`
number, else on the shared one when an admin put it there, else on none. A customer links their chat once, and from then on order updates reach them as
WhatsApp template messages from the number the café answers on ([JOBS.md](JOBS.md#whatsapp)). Code: `webhooks.routes.ts`,
`fakeWhatsApp.routes.ts`, `me.routes.ts` and `admin.routes.ts` →
`whatsapp.controller` → `whatsapp.service`; the provider sits behind the `WhatsAppSender` port in
`server/src/integrations/whatsapp/`.

**The webhook (`/api/webhooks/whatsapp`).** Mounted before `express.json` and the client version gate; Meta sends no
token. While `WHATSAPP_PROVIDER=none` both methods fall through to the ordinary 404.

- `GET`: Meta's verification. When `hub.mode` is `subscribe` and `hub.verify_token` equals
  `WHATSAPP_VERIFY_TOKEN` (compared as hashes, in constant time), 200 `text/plain` with `hub.challenge` (digits
  only); otherwise 403.
- `POST`: the raw body (at most 3 MB; nginx has its own `location` for it) is checked against
  `X-Hub-Signature-256`, an HMAC-SHA256 keyed with `WHATSAPP_APP_SECRET`, in constant time. A missing or wrong
  signature is 401 `UNAUTHORIZED` and stores nothing. A signed call is 200 even when it carries nothing we use, so
  Meta does not retry it. Each message goes through `record_whatsapp_event` once per message id: a repeat is
  dropped, a message to a number no store has is dropped (the shared number is not one: a sender with no café chosen
  is kept and counted in `stored`, and the worker asks which), and a sender over `RATE_LIMIT_WHATSAPP_INBOUND_MAX` a
  window is dropped. The work (linking, STOP) runs on the worker, never in the request. Not counted by the
  per-address flood limit: Meta delivers from a small pool of addresses and backs off for hours after a 429. It has its
  own per-address ceiling instead, `RATE_LIMIT_WHATSAPP_WEBHOOK_MAX` (default 6000 a window), applied before the
  signature is checked and so to valid Meta deliveries too: over it, 429 `RATE_LIMITED` with `Retry-After`. The
  signature and the per-sender limit bound the rest.

**The Send SMS hook (`POST /api/webhooks/auth-sms`, P15 part 07).** Supabase Auth calls it for every phone code (a
phone change, or a sign-in by phone for a confirmed number); no SMS provider is set, the code goes out on WhatsApp.
Code: `webhooks.routes.ts` (raw body, at most 20 KB) → `authHook.controller.authSms` →
`phoneCode.service.deliverPhoneCode`. Mounted before `express.json` and the client version gate; the payments router
([`POST /webhooks/:provider`](#post-webhooksprovider)) steps aside for it. The body is `{ user: { id }, sms: { otp, phone } }`
(`phone` is digits only, the number being proved).

- The Standard Webhooks signature (`webhook-id`, `webhook-timestamp`, `webhook-signature`, HMAC-SHA256 keyed with
  `AUTH_SMS_HOOK_SECRET`) is checked first: missing or wrong is 401 `UNAUTHORIZED` and nothing is sent.
- 403 `FORBIDDEN` for an admin (an admin never verifies a phone) and for a deleted or unknown account.
- 409 `PHONE_TAKEN` when another non-admin profile already holds the number verified.
- 403 `FORBIDDEN` for a number outside `PHONE_CODE_COUNTRY_CODES` (security scan F3).
- 409 `WHATSAPP_NOT_AVAILABLE` when no sender or `WHATSAPP_PLATFORM_PHONE_NUMBER_ID` is configured.
- 200 `{}` at once, with no send and no count, for a `webhook-id` already sent (Supabase Auth retrying, or a replay of
  a signed call inside its 5-minute window; `claim_phone_code` answers `REPEAT`). A send Meta refused lets its id go
  (the attempt still counts), so the same call delivered again tries once more; one whose answer never came (a
  network error, a timeout, a cut-off body) keeps it, since the code may have arrived.
- 429 `RATE_LIMITED` ("Too many codes were asked for today. Please try again tomorrow.", `retryAfterSeconds` a day)
  when `claim_phone_code` refuses: the last day's sends reached `RATE_LIMIT_PHONE_CODE_USER_MAX` for
  the account, `RATE_LIMIT_PHONE_CODE_NUMBER_MAX` for the number or `RATE_LIMIT_PHONE_CODE_DAILY_MAX` in all (security
  scan F3, F8). A send that then fails still counted.
- Otherwise it sends Meta's authentication template `phone_code` (the code in the body and on its copy-code button)
  from `WHATSAPP_PLATFORM_PHONE_NUMBER_ID` to `sms.phone`, and answers 200 `{}`. Supabase Auth treats any other
  answer as a failed send. The code and the number are never logged (`otp` is in `REDACT_PATHS`).
- A customer's phone change is proved by the client through Supabase Auth directly (`updateUser({ phone })`, then
  `verifyOtp` type `phone_change`); the trigger `on_auth_user_phone_confirmed` copies the confirmed number to
  `profiles` and sets `phone_verified_at` ([SCHEMA.md](SCHEMA.md#handle_phone_confirmed)). No account is created by
  phone.

**The fake (`POST /api/fake-whatsapp/inbound`, not in production).** Exists only while `WHATSAPP_PROVIDER=fake`
(production refuses `fake`, so it never exists there), mounted before the client version gate. Body:
`{ phoneNumberId, from, fromUserId?, name?, text?, replyId?, media?, messageId?, sentSecondsAgo? }`: one of `text` or `replyId` (a
tap on one of the bot's buttons or rows), or `media` (`image` or `sticker`, with an optional `text` as its caption and
no `replyId`; the fake provider serves a 1×1 PNG as its picture). It builds the body Meta would send, signs it with
`WHATSAPP_APP_SECRET` and hands it to the same code as the real webhook; answers
`{ delivered, received, stored, repeats, unknownNumber, limited }` (`delivered: false` when no secret is set).

**A customer's chat (`/api/me/whatsapp`).** `requireAuth` and `writeLimiter` on all three.

- `POST /me/whatsapp/link-code` `{ storeId }`: 201 `{ link: { url, expiresAt } }`, `no-store`. `url` is
  `https://wa.me/<the number the café answers on>?text=LINK%20<code>`; the 8-character code is valid 10 minutes, one per
  account (a new one replaces the last), and only its SHA-256 is stored. 409 `WHATSAPP_NOT_AVAILABLE` as above;
  404 for a store that does not exist or is not `ACTIVE`. A code sent to the shared number links the account but
  chooses no café. Sending `LINK <code>` to any café's number links the chat to the account
  (`link_whatsapp`): one link covers every café. A wrong, used or expired code gets the same reply; a chat
  already linked to another account (by its id or its number) is refused. A link never marks the profile's phone
  verified, even from the profile's own number (`20261223090200_whatsapp_link_proves_no_phone.sql`): a phone is proved
  only by a code sent to it.
- `PATCH /me/whatsapp` `{ updates: boolean }`: 204. Turns order updates on or off; 404 when no chat is linked.
- `DELETE /me/whatsapp`: 204. Unlinks the chat and clears the opt-in; repeating it is 204.
- `STOP` sent in the chat clears the opt-in and nothing else; the reply says updates are off only when a linked
  account matched, else that the chat is not linked.

**A café's number (admin).** `aal2` like every admin route.

- `GET /admin/stores/whatsapp`: `no-store`, every store as `StoreWhatsAppDto`
  `{ storeId, storeName, brandName, phoneNumberId, number, status, shared }`.
- `PATCH /admin/stores/:storeId/whatsapp` `{ phoneNumberId, number, status, shared? }` (the first three required;
  `shared`, boolean, puts the café on the KhaNha number and left out stays as it is; `status` is `OFF`,
  `PENDING` or `LIVE`; `LIVE` needs both others; `number` is digits with the country code, spaces and `+`
  dropped): 200 `{ store: StoreWhatsAppDto }`. Audited (`store_whatsapp.changed`); 404 for an unknown store or a
  template; 409 `WHATSAPP_NUMBER_TAKEN`. The public store read cache is invalidated, so `StoreDto.whatsapp`
  follows at once.

**The bot (P7-B.3b/3c).** Not an endpoint: the worker answers every message to the number an `ACTIVE` store answers on
while `whatsapp_chat` is on (on the shared number, once the customer has chosen the café: [the picker](ARCHITECTURE.md#whatsapp-chat)), after `LINK` and `STOP` ([ARCHITECTURE.md](ARCHITECTURE.md#whatsapp-chat),
`domain/whatsappBot.ts`). "My orders" and an order's status answer a linked chat only, through `order.service` as that
profile (no store access), for this café's orders; anything else is "not found". "Report a problem" opens a complaint
as the customer through `complaint.service.reportOrder` (kind `OTHER`, the actor marked `channel: 'whatsapp'`).

**The inbox (`/api/stores/:storeId/chats`, P7-B.3b).** `requireStore('chat.reply')` (STAFF, MANAGER, OWNER); every
answer `no-store`; another store's chat is 404. A customer's number or WhatsApp id is never in an answer: a chat is
named by `customerName` (WhatsApp's profile name) and the order's pickup token.

- `GET /stores/:storeId/chats?before=`: 200 `{ inbox: boolean, chats: WhatsAppChatDto[], nextCursor: string | null }`.
  `inbox` is false (`chats` empty, `nextCursor` null) unless `whatsapp_chat` is on, the store answers on a number and
  `whatsappInboxEnabled`; the board shows its WhatsApp link only while it is true. Every chat of the store, whatever its
  `mode`, the customer's latest message first, 100 a page. `nextCursor` (`<ISO time>_<uuid>`) is null on the last page;
  pass it as `before` for the next one. A malformed `before`, or one whose time is not a real time, is 400
  `VALIDATION_ERROR`. The first page also carries the chats the staff have (`mode: STAFF`, up to 100: a chat goes back
  to the bot after 24 hours), so one waiting for an answer never falls past a page of newer bot chats; a later page may list one of them again, so keep one per `id`.
  `lastMessage.body` is the start of the message (120 characters); a `kind: other` message's body is the WhatsApp type, and an `image` or `sticker` one's is its caption, or the kind
  itself when it has none.
  `WhatsAppChatDto`: `{ id, customerName, orderId, orderToken, mode, lastInboundAt, handedOverAt, windowClosesAt,
lastMessage }` (client: `WhatsAppChat`); `windowClosesAt` is 24 hours after `lastInboundAt`. `lastMessage` is the
  newest message, `{ body, at, direction, fromBot, kind }`, or null when none is kept (always null in the thread's
  `chat`).
- `GET /stores/:storeId/chats/:chatId/messages?before=`: 200
  `{ chat: WhatsAppChatDto, messages: WhatsAppChatMessageDto[] }`, for a chat of any mode: the newest 200, oldest
  first. `before` (an ISO 8601 time, the oldest message shown) gives the 200 older than it; anything else is 400
  `VALIDATION_ERROR`. `WhatsAppChatMessageDto`:
  `{ id, direction: 'IN' | 'OUT', body, createdAt, pending, fromBot, kind: 'text' | 'tap' | 'other' | 'image' | 'sticker',
mediaStatus }`. `tap` is the
  label of a choice the customer tapped; `other` is a label for a kind not shown ("Voice message"). `image` and
  `sticker` are a picture (a customer's, or a photo a member sent), `body` the caption or the kind when there is none; their `mediaStatus` is
  `PENDING` (being fetched or processed), `READY` (served by the media route below) or `FAILED` (it cannot be shown),
  and null for every other kind. A caption is never read by the bot as a command. `pending`
  is a staff reply Meta never answered (its send still running, or timed out), which may not have reached the customer
  (the board shows it "Not confirmed"). 409 `CHAT_NOT_IN_INBOX` when the store's `whatsappInboxEnabled` or its
  `whatsapp_chat` flag is off: a switched-off inbox is read by no one.
- `GET /stores/:storeId/chats/:chatId/media/:messageId`: 200, the photo or sticker's bytes, a member's sent photo included (`image/webp`,
  `Cache-Control: private, no-store`), never a URL. 404 for a message of another store or chat, or a picture that is not
  `READY` (still fetching, failed, or removed). 409 `CHAT_NOT_IN_INBOX` while the inbox is off, as the thread.
  [JOBS.md](JOBS.md#whatsapp) says how it is fetched.
- **Photos from the café** (P16 PR 07). The steps of a [store's photo](#photo-uploads) (same body, types, sizes, answers
  and `UPLOAD_INVALID` reasons), but private. The member's own upload only, at this store: anyone else's is 404.
  - `POST /stores/:storeId/chats/:chatId/photo-uploads` `{ contentType, byteSize }`: 201 `{ uploadId, upload }`.
    `uploadLimiter`. Refused as a reply would be now (409 `WHATSAPP_NOT_AVAILABLE`, `CHAT_NOT_IN_INBOX`,
    `CHAT_WINDOW_CLOSED`); another store's chat is 404; 503 `UPSTREAM_UNAVAILABLE` when the media store is unreachable.
  - `PUT /stores/:storeId/chats/:chatId/photo-uploads/:uploadId/file` (local mode only): the raw bytes, up to 8 MB; 204. `writeLimiter`.
  - `POST /stores/:storeId/chats/:chatId/photo-uploads/:uploadId/complete`: 200 `{ upload: MediaUploadDto }`.
    `writeLimiter`.
  - `GET /stores/:storeId/chats/:chatId/photo-uploads/:uploadId`: 200 `{ upload: MediaUploadDto }`, polled until the
    media worker is done. A private photo has no URL: `url` and any `variants[].url` are empty.
- `POST /stores/:storeId/chats/:chatId/messages` `{ body?, clientKey?, handedOverAt?, photoUploadId? }` (without
  `photoUploadId`, `body` is required, 1–4096 characters, not blank; with it, `body` is an optional caption of at most
  1024 characters, `PHOTO_CAPTION_MAX`, Meta's cap; `clientKey` a uuid, one per draft, kept until it is sent; `handedOverAt` the chat's `handedOverAt` as the
  member last read it, ISO 8601): 201 `{ message: WhatsAppChatMessageDto }`, sent as a text
  from the café's number. With `photoUploadId` (the member's own upload at this store, `PROCESSED`; else 400
  `UPLOAD_INVALID`, `reason: 'state'`, and nothing is reserved; someone else's is 404) the re-encoded photo is converted
  to JPEG, uploaded to Meta and sent as an image with the caption: the message is `kind: 'image'`, `mediaStatus: 'READY'`,
  `body` the caption or `image`. The `clientKey` and unconfirmed rules are the same, with one difference: the photo goes up to Meta first, and a failed upload (even a timeout) frees the draft, since an upload reaches no one; only a send whose answer was lost keeps it unconfirmed. The reply is saved (`pending`) before it is sent and confirmed only by Meta's answer: the
  same `clientKey` again returns a confirmed reply, and while it is still pending is 409 `REPLY_UNCONFIRMED`; it is
  never sent twice. A timeout keeps it pending; only Meta's definite refusal removes it, so the draft can be sent
  again. `writeLimiter`. 409 `WHATSAPP_NOT_AVAILABLE` when the store answers on no number, the `whatsapp_chat` flag is off
  for the store, or `WHATSAPP_PROVIDER=none`; 409 `CHAT_NOT_IN_INBOX` when the
  chat is back with the bot or the store's `whatsappInboxEnabled` is off; 409 `CHAT_HANDED_OVER_AGAIN` when `handedOverAt`
  is given and the customer has handed the chat over again since (no `handedOverAt`: the chat as it is); 409
  `CHAT_WINDOW_CLOSED` once 24 hours have passed since the customer last wrote (by Meta's time for the message, so a
  delivery Meta made late does not reopen it); a provider failure is 503 `UPSTREAM_UNAVAILABLE` with `Retry-After: 5`.
  From the shared number the customer gets the text, or the photo's caption, after `*<café name>:* `; the stored
  message has no prefix.
- `POST /stores/:storeId/chats/:chatId/release` `{ handedOverAt? }` (optional body, as on a reply): 204; the chat goes
  back to the bot and stays listed. Idempotent: a chat the bot already has is left as it is. 409
  `CHAT_HANDED_OVER_AGAIN` when `handedOverAt` is given and the customer has handed the chat over again since: it stays
  in the inbox.
  `writeLimiter`. Switching `whatsappInboxEnabled` off (`PATCH /stores/:storeId/settings`) does the same to every
  chat of the store the staff have, and a customer writing to such a chat gets the bot again.
  `hand_back_chats` does the same on its own after 24 hours without a staff reply.

### The cart handoff

P7-B PR 26. "Review and pay" in a WhatsApp chat sends a one-time link, `<client>/cart#handoff=<token>`, that opens the
chat's cart on the website ([ARCHITECTURE.md](ARCHITECTURE.md#whatsapp-chat)). The token is 32 URL-safe characters,
only its SHA-256 is stored, and it lasts 30 minutes. It rides after `#`, which a browser never sends, so no request
line, CDN or web access log holds a live token; the client still reads `?handoff=` from a link sent before that.

**`POST /cart-handoffs/claim`** `{ token }`: public (the link opens before sign-in), behind the flood limit only,
`no-store`. 200 `{ handoff: CartHandoffDto }`: `{ id, store: { id, slug, name }, items: [{ itemId, quantity }] }`,
never a price. The read spends the token, so it is a `POST`, and the token stays out of request paths and logs. An
unknown, used or expired token and a store no longer `ACTIVE` are the same 404 `NOT_FOUND`; a token of the wrong shape
is 400 `VALIDATION_ERROR`. The chat keeps its cart until this claim, which empties it; a newer link or any change to the
chat's cart retires an unopened link, so it is the same 404 and "Review and pay" in the chat sends a fresh one.

**`handoffId` on `POST /checkout`.** After a new checkout's payment session starts, the server records the order on the
handoff: a claimed handoff of the order's store with no order yet; anything else is ignored. A failure is logged and
does not fail the checkout.

**`POST /orders/:id/whatsapp-link`** (no body): `requireAuth`, `writeLimiter`, `no-store`. The order page's "Get updates
on WhatsApp". 200 `{ linked: true }` when the order came from a handoff, the profile's phone is verified and is the
number that chat wrote from (`link_whatsapp_from_order`): the chat is linked and updates are on. Otherwise, including
when another account holds the chat or the one-tap lookup fails (logged), 200 `{ linked: false, link: { url, expiresAt } }`, a new link code as
[`POST /me/whatsapp/link-code`](#whatsapp) makes. It never verifies a phone. Someone else's order is 404; a store that
answers on no number is 409 `WHATSAPP_NOT_AVAILABLE`.

## Response DTOs

From `server/src/types/api.ts`. The serializers in `server/src/utils/serializers.ts` turn snake_case rows into these
camelCase shapes and every timestamp into ISO 8601 (`new Date(ts).toISOString()`). Money is whole rupees as integers:
it is stored in paise (`…_paise` columns, [SCHEMA.md](SCHEMA.md)) and converted by `server/src/utils/money.ts`, so
nothing changes for clients. A new money field carries paise and says so in its name (`amountPaise`,
[ADR-004](adr/004-rupees-and-paise.md)).

`UserDto`

| Field           | Type                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------- |
| `id`            | string (uuid)                                                                                 |
| `name`          | string                                                                                        |
| `email`         | string                                                                                        |
| `emailVerified` | boolean (the person proved the inbox: `profiles.email_verified_at` is set)                    |
| `phone`         | string \| null                                                                                |
| `role`          | `'CUSTOMER'` \| `'STAFF'` \| `'ADMIN'`                                                        |
| `createdAt`     | string (ISO 8601)                                                                             |
| `memberships`   | `{ storeId, storeSlug, storeName, role: 'MANAGER' \| 'STAFF', staffCanEditStock: boolean }[]` |
| `ownedBrands`   | `{ id, name, slug }[]`                                                                        |
| `phoneVerified` | boolean: a code sent to it proved `phone` (P15 part 07; a WhatsApp link no longer does)       |
| `whatsapp`      | `{ linked: boolean, updates: boolean }`: a chat is linked; order updates go to it (P7-B.3a)   |

`memberships` are the stores the account works at; `ownedBrands` are the brands it owns (OWNER of every store of each, no membership row). Each is `[]` only when the account has no corresponding membership or owned brand (a CUSTOMER profile can have either), and both are returned by `GET /auth/me` and `POST /auth/register`. A membership's `staffCanEditStock` is the store's setting, so the staff board knows whether to offer its Stock view (the settings route itself is `settings.edit`); the server checks it again on every stock request. See [PERMISSIONS.md](PERMISSIONS.md#store-roles).

`ADMIN` is the site-wide developer/operator role (the `/admin` dashboard), not a restaurant role — see
[PERMISSIONS.md](PERMISSIONS.md#roles).

`SiteSettingsDto`

| Field                                                                                                   | Type              | Notes                                                                                                                           |
| ------------------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| ---                                                                                                     | ---               | ---                                                                                                                             |
| `customerOrderHistoryLimit`                                                                             | number            | 1–200, default 20; caps `GET /orders` for a customer                                                                            |
| `maxLinesPerOrder`                                                                                      | number            | 1–100, default 30; most lines one order may have                                                                                |
| `orderPollMs`                                                                                           | number            | 2000–60000, default 4000; an open order's page poll interval (ms)                                                               |
| `ordersPollMs`                                                                                          | number            | 2000–60000, default 8000; the customer's order list poll interval (ms)                                                          |
| `staffBoardPollMs`                                                                                      | number            | 2000–60000, default 4000; the staff board poll interval (ms)                                                                    |
| `clientErrorSamplePercent`                                                                              | number            | 0–100, default 100; the share of page loads that report their errors                                                            |
| `maxCancellationFeePercent`                                                                             | number            | 0–100, default 0 (no fees); the most a cancellation policy may keep                                                             |
| `standardCancelMinutes`                                                                                 | number            | 1–60, default 1; the Standard policy's free minutes after paying                                                                |
| `grievanceOfficerName`, `grievanceOfficerDesignation`, `grievanceOfficerEmail`, `grievanceOfficerPhone` | string            | default `''`; shown to everyone on `/policies`                                                                                  |
| `sellerLegalName`, `sellerAddress`, `supportEmail`                                                      | string            | default `''`; shown to everyone on `/policies`                                                                                  |
| `holdTtlSeconds`                                                                                        | number            | 120–1800, default 600; how long a checkout holds its stock ([PAYMENTS.md](PAYMENTS.md#holds))                                   |
| `maxPendingCheckouts`                                                                                   | number            | 1–50, default 5; unpaid checkouts one customer may hold at once (security scan F6)                                              |
| `defaultCommissionBps`                                                                                  | number            | 0–5000, default 0; the commission in basis points (100 = 1%) snapshotted on each paid order unless the store has its own        |
| `complaintWindowHours`                                                                                  | number            | 1–168, default 24; how long after collection an order may be reported to its store                                              |
| `complaintReviewLimit`                                                                                  | number            | 0–20, default 2; a customer with more upheld complaints in 30 days goes to an admin                                             |
| `orderWindowHorizonWeeks`                                                                               | number            | 1–12, default 4; how many weeks ahead each pre-order's runs are made                                                            |
| `pickupReminderMinutes`                                                                                 | number            | 5–240, default 30; minutes before a pre-order's pickup its customers are reminded                                               |
| `whatsappMonthlyTemplateCap`                                                                            | number            | 0–1000000, default 0 (none sent); WhatsApp order updates a UTC calendar month, all cafés together ([JOBS.md](JOBS.md#whatsapp)) |
| `minClientVersion`                                                                                      | string            | default `0.0.0`; clients below it get 426 `CLIENT_OUTDATED` ([gate](#client-version-gate))                                      |
| `updatedAt`                                                                                             | string (ISO 8601) | set whenever a setting is saved                                                                                                 |
| `discoveryRadiusKm`                                                                                     | number            | 1–50, default 5; "Near you" radius in km                                                                                        |
| `storeRankWeightDistance`, `storeRankWeightRating`, `storeRankWeightPopularity`                         | number            | 0–100, defaults 50, 30, 20; percent, summing to 100                                                                             |
| `maxFavouriteStores`                                                                                    | number            | 1–200, default 50; most stores one account keeps                                                                                |

`StoreSummaryDto`: `id`, `slug`, `name`, `tagline`, `imageUrl`, `area`, `brand` (`{ id, name, slug }`), `isOpen`, `openState`, `nextChangeAt`, `openLabel`; the
fields of `StoreDto` a store picker needs, `rating` included, and the discovery fields `tags` (string[]), `location`
(`{ lat, lng }` to four decimals, or null) and `popularity` (0, 1, 2 or 3) (client: `StoreSummary`).

`StoreDto`

| Field                 | Type                                                                                                                                                                                                                                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                  | string (uuid)                                                                                                                                                                                                                                                                                 |
| `slug`                | string                                                                                                                                                                                                                                                                                        |
| `name`                | string                                                                                                                                                                                                                                                                                        |
| `brand`               | `{ id: string, name: string, slug: string }`                                                                                                                                                                                                                                                  |
| `area`                | string \| null                                                                                                                                                                                                                                                                                |
| `address`             | string \| null                                                                                                                                                                                                                                                                                |
| `tagline`             | string                                                                                                                                                                                                                                                                                        |
| `description`         | string                                                                                                                                                                                                                                                                                        |
| `imageUrl`            | string \| null                                                                                                                                                                                                                                                                                |
| `isOpen`              | boolean                                                                                                                                                                                                                                                                                       |
| `openState`           | `'OPEN' \| 'CLOSING_SOON' \| 'CLOSED' \| 'PAUSED' \| 'UNAVAILABLE'`                                                                                                                                                                                                                           |
| `nextChangeAt`        | string (ISO 8601) \| null                                                                                                                                                                                                                                                                     |
| `openLabel`           | string \| null                                                                                                                                                                                                                                                                                |
| `prepTimeMinMinutes`  | number (the same as `etaMinutes.low`, kept for older clients)                                                                                                                                                                                                                                 |
| `prepTimeMaxMinutes`  | number (the same as `etaMinutes.high`, kept for older clients)                                                                                                                                                                                                                                |
| `etaMinutes`          | `{ low: number, high: number }`: the wait now for one typical item, queue included (P6 PR 1, [CONFIGURATION.md](CONFIGURATION.md#store-settings)); `high` is what an order would be promised                                                                                                  |
| `whatsapp`            | `{ number: string, chatUrl: string, shared: boolean } \| null`: the number the café answers on (its own `LIVE` one, else the shared KhaNha number, `shared: true`), its chat link (on the shared number `wa.me/<number>?text=<name> (<slug>)`); `null` when it answers on none (P7-B.3a, P16) |
| `cancellationPolicy`  | `CancellationPolicyDto`                                                                                                                                                                                                                                                                       |
| `pickupWindowMinutes` | number: minutes a `READY` order waits at the counter before it expires (P5.9); the checkout's "collect within"                                                                                                                                                                                |
| `allowOrderNotes`     | boolean: whether the café takes a note with an order; a pre-order also needs its window to allow one                                                                                                                                                                                          |
| `rating`              | `{ value: number, count: number }` \| null: the café's stars from published reviews (P7.5, [Rating](#get-stores-storesstoreref-storesstorerefmenu-storesstorerefhours)); null under `ratingMinCount`                                                                                          |
| `timezone`            | string: the store's IANA zone (`stores.timezone`, e.g. `Asia/Kolkata`); the client shows the store's pickup, cut-off and cancel times in it, whatever the phone's zone (TODO 36)                                                                                                              |

`CancellationPolicyDto` (P5 PR 04): `{ version, template, summary, rules }`. `version` 0 is the default (`STANDARD`)
of a store that never saved one; `summary` is the generated sentence; `rules` are every stage's, the two fixed ones
included. Both are under the site's maximum fee of the moment ([PAYMENTS.md](PAYMENTS.md#cancellation-policies)).

`MenuItemDto`

| Field              | Type                                      | Notes                                                                                                                                            |
| ------------------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`               | string (uuid)                             |                                                                                                                                                  |
| `category`         | string                                    |                                                                                                                                                  |
| `name`             | string                                    |                                                                                                                                                  |
| `description`      | string                                    |                                                                                                                                                  |
| `price`            | number                                    | whole rupees                                                                                                                                     |
| `imageUrl`         | string \| null                            | `null`: no photo yet                                                                                                                             |
| `imageSrcSet`      | string \| null                            | a photo's sizes, `"/media/… 400w, /media/… 900w"`; `null` for a photo with no variants (one still at `/images/`, before `migrate:media`) or none |
| `modifierGroupIds` | string[]                                  | the item's groups, keys of `MenuResponse.modifierGroups`, in order; `[]` while `modifiers` is off and outside the public menu                    |
| `diet`             | `'VEG'` \| `'NON_VEG'` \| `'EGG'` \| null | `null`: not marked                                                                                                                               |
| `isAvailable`      | boolean                                   | false when switched off or tracked stock is 0                                                                                                    |
| `isPopular`        | boolean                                   |                                                                                                                                                  |
| `sortOrder`        | number                                    |                                                                                                                                                  |
| `stockQuantity`    | number \| null                            | units left; `null` = not tracked (only the 10-per-order cap)                                                                                     |
| `preorder`         | `PreorderRunDto[]` \| null                | the runs a pre-order item can be ordered for, in the public menu while `order_windows` is on; else null ([DTO](#pre-order-dtos))                 |
| `likedPercent`     | `number` \| null                          | the share of published thumbs up, 0–100, in the public menu (P7.5); null under `ratingMinCount` and elsewhere                                    |

`ManagedMenuItemDto` (the editor's list): `MenuItemDto` plus `isEnabled` (boolean, the switch alone; `isAvailable` also
counts stock), `prepOffsetMinutes` (0–60, P6 PR 1; never in the public menu), `archivedAt` (ISO 8601 \| null) and `templateItemId` (the brand template item it was copied from, its
lineage; null for a branch's own item or a template's own). The public menu never carries archived items.

`ManagedStoreDto` (a store as its owner and managers see it, any status): `id`, `slug`, `name`, `status` (`DRAFT`,
`ACTIVE`, `SUSPENDED`, `ARCHIVED`), `isTemplate`, `area`, `address` (both string \| null), `contactPhone` (string \|
null), `supportWhatsappNumber` (string \| null: the café's own WhatsApp number, P7-B.3b), `whatsappNumber` (string \|
null: the number the store answers on, its own `LIVE` one or the shared KhaNha number), `whatsappChatUrl` (string \|
null: its chat link as `StoreDto.whatsapp.chatUrl`, for Manage's link and QR code), `tagline`, `description`,
`imageUrl` (string \| null), `createdAt`, `tags` (string[]), `location` (`{ lat, lng }` as stored, to five decimals, or
null) (client: `ManagedStore`).

`MyBrandDto`: `{ id, name, slug, template: ManagedStoreDto | null, stores: ManagedStoreDto[] }`, the branches without the
template (client: `MyBrand`).

`MenuResponse`: `{ rules: { maxQuantityPerItem, lowStockThreshold }, store: StoreDto, popular: MenuItemDto[], categories: { name: string, items: MenuItemDto[] }[], modifierGroups: { [id]: ModifierGroupDto } }`.

`ModifierGroupDto` (P3.2): `{ id, name, minSelect, maxSelect, options: { id, name, priceDelta, isDefault, isAvailable }[] }`;
`minSelect` 0 is optional, `priceDelta` is whole rupees and may be negative, `isDefault` is applied when the group is
required and nothing is chosen.

`OrderDto`

| Field                | Type                                                                                                                         | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                 | string (uuid)                                                                                                                |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `orderNumber`        | number                                                                                                                       | starts at 1001                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `status`             | `OrderStatus`                                                                                                                |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `paymentStatus`      | `'PENDING'` \| `'PAID'`                                                                                                      | `PAID` once the order is placed; `PENDING` while it waits for payment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `total`              | number                                                                                                                       | whole rupees                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `customerName`       | string                                                                                                                       |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `note`               | string \| null                                                                                                               |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `estimatedReadyAt`   | string (ISO 8601)                                                                                                            |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `promisedReadyAt`    | string (ISO 8601) \| null                                                                                                    | the time the café promised when the order was paid (`estimatedReadyAt` carries the same); null for an order paid before promises were kept                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `slaBreachedAt`      | string (ISO 8601) \| null                                                                                                    | when the order was found late, past the promise and `slaBufferMinutes`; the customer may then cancel for a full refund                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `readyAt`            | string (ISO 8601) \| null                                                                                                    | when staff marked it ready; null before, and for an order made ready before this was recorded                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `pickupDeadline`     | string (ISO 8601) \| null                                                                                                    | until when a `READY` order waits at the counter; then it expires and the café is paid. Null before `READY`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `createdAt`          | string (ISO 8601)                                                                                                            |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `updatedAt`          | string (ISO 8601)                                                                                                            | set by the `orders_set_updated_at` trigger                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `store`              | `{ id: string, name: string, slug: string, timezone: string }`                                                               | `name` is the store's name at order time; `slug` is its current one; `timezone` is its IANA zone, for the order's pickup and cancel times (TODO 36)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `items`              | `OrderItemDto[]`                                                                                                             | cart order                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `holdExpiresAt`      | string (ISO 8601) \| null                                                                                                    | while the order waits for payment: when its hold ends and its stock goes back; else null                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `acceptanceDeadline` | string (ISO 8601) \| null                                                                                                    | only while the order is `AWAITING_ACCEPTANCE`: when the store's time to accept ends (the customer's countdown); else null                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `statusReason`       | string \| null                                                                                                               | why the order ended where it did: a rejection's or a store cancel's `OUT_OF_STOCK`, `TOO_BUSY`, `CLOSING` or `OTHER`, a rejection's `ACCEPTANCE_TIMEOUT`, or `CUSTOMER_CANCELLED` for the customer's own cancel; else null. The store's note is never sent                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `payment`            | `{ state: PaymentState, provider: string }` \| null                                                                          | the order's online payment ([SCHEMA.md](SCHEMA.md#payments)); null for an order with none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `refunds`            | `RefundDto[]`                                                                                                                | the order's refunds, oldest first (P5.7): `{ amountPaise, state: RefundState, reason: RefundReason, reference: string                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | null, requestedAt, processedAt: string | null }`. `[]`for an order never refunded;`reference`is the provider's refund id, for the customer's bank, once`PROCESSED`. Paise, as new money fields are |
| `pickup`             | `{ token: string, code: string \| null, qrPayload: string \| null }` \| null                                                 | from the moment the order is placed (null before, or for an order placed before tokens). `token` (`482`) is a random number, three digits (100-999) for a store's first 900 orders of a business day, then four digits (1000-9999) up to 9,900 orders, then five; older orders keep the `A-017` form, so do not validate a fixed format. The token is public: the customer says it at the counter and the counter screen shows it. `code` (six digits) and `qrPayload` (`fp1:<orderId>:<code>`) are the owner's proof: only the order's owner gets them, only while it is `READY` or `EXPIRED`, only where `PICKUP_CODE_SECRET` is set, and only at a store where the `pickup_qr` flag is on (off by default: staff collect with one tap); a staff payload never carries them |
| `prep`               | `{ position: number, batch: { kind: "ITEM" \| "CATEGORY", label: string, quantity: number } \| null }` \| null, optional     | only in [a store's board list](#get-storesstoreidorders): the order's place in the kitchen's line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `review`             | `{ id, rating, comment, tags, items, editableUntil }` (as on `ReviewDto`) \| `{ id: null, until: string }` \| null, optional | only for the order's owner ([GET /orders/:id](#get-ordersid)): their review, or until when they may write one; never in a store's view                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `preorder`           | `OrderPreorderDto` \| null                                                                                                   | a pre-order's run and pickup window, shown instead of the ETA; null for an ordinary order                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

`StoreDisplayDto`: `{ storeName: string, ready: string[] }`, the tokens of the store's `READY` orders.

`OrderItemDto`

| Field           | Type                                                | Notes                                                                                                                                                                                                                                       |
| --------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | string (uuid)                                       |                                                                                                                                                                                                                                             |
| `menuItemId`    | string (uuid)                                       |                                                                                                                                                                                                                                             |
| `name`          | string                                              | snapshot at order time                                                                                                                                                                                                                      |
| `unitPrice`     | number                                              | snapshot at order time                                                                                                                                                                                                                      |
| `quantity`      | number                                              |                                                                                                                                                                                                                                             |
| `lineTotal`     | number                                              | `unitPrice × quantity`                                                                                                                                                                                                                      |
| `imageUrl`      | string \| null                                      | the menu item's photo at order time                                                                                                                                                                                                         |
| `baseUnitPrice` | number \| null                                      | the item's own price before its options (`unitPrice` includes them); null on orders before P3.2                                                                                                                                             |
| `modifiers`     | `{ optionId, groupName, optionName, priceDelta }[]` | the options the line was made with, as they were then (a later rename or delete of the option changes nothing); `[]` without any. `optionId` is the option on the menu ("Order Again" re-adds it), `null` once it was deleted (P3.2, PR 16) |
| `note`          | string \| null                                      | the customer's note on this line                                                                                                                                                                                                            |

`MemberDto`

| Field      | Type              | Notes                                                               |
| ---------- | ----------------- | ------------------------------------------------------------------- |
| `id`       | string (uuid)     | the membership's id, which `DELETE .../members/:membershipId` takes |
| `userId`   | string (uuid)     |                                                                     |
| `name`     | string            |                                                                     |
| `email`    | string            |                                                                     |
| `role`     | `StoreRole`       | `MANAGER` or `STAFF`                                                |
| `joinedAt` | string (ISO 8601) |                                                                     |

`InviteDto`

| Field       | Type              | Notes                |
| ----------- | ----------------- | -------------------- |
| `id`        | string (uuid)     |                      |
| `email`     | string            | lower-case           |
| `role`      | `StoreRole`       | `MANAGER` or `STAFF` |
| `expiresAt` | string (ISO 8601) |                      |
| `createdAt` | string (ISO 8601) |                      |

`AuditPageDto`: `{ entries: AuditEntryDto[], nextCursor: number | null }` (the store read).

`AdminAuditPageDto`: `{ entries: AdminAuditEntryDto[], nextCursor: number | null }` (the admin read), where
`AdminAuditEntryDto` is `AuditEntryDto` plus `actorName: string | null`.

`AuditEntryDto`

| Field        | Type                                                                       | Notes                                                                                        |
| ------------ | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `id`         | number                                                                     | the keyset cursor                                                                            |
| `occurredAt` | string (ISO 8601)                                                          |                                                                                              |
| `actorType`  | `USER` \| `WORKER` \| `RECONCILER` \| `WEBHOOK` \| `SCHEDULER` \| `SYSTEM` |                                                                                              |
| `actorId`    | string (uuid) \| null                                                      | the profile for `USER`, null for system actors                                               |
| `actorRole`  | string \| null                                                             | the actor's role when the change happened                                                    |
| `storeId`    | string (uuid) \| null                                                      | the row's store, when it has one                                                             |
| `action`     | string                                                                     | `site_settings.changed`, `order.status_changed`, `profile.role_changed`, `menu_item.changed` |
| `entityType` | string                                                                     | the first part of `action`                                                                   |
| `entityId`   | string                                                                     | the changed row's id                                                                         |
| `changes`    | `{ [column]: [old, new] }` \| null                                         | the watched columns that changed                                                             |
| `reason`     | string \| null                                                             |                                                                                              |
| `requestId`  | string \| null                                                             | the API request that made the change; null outside the API                                   |

`FeatureFlagDto`

| Field            | Type                                                                | Notes                                                                                                |
| ---------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `key`            | string                                                              |                                                                                                      |
| `description`    | string                                                              |                                                                                                      |
| `enabled`        | boolean                                                             |                                                                                                      |
| `clientVisible`  | boolean                                                             |                                                                                                      |
| `rules`          | `{ storeIds?: string[], roles?: Role[], percent?: number } \| null` | null when the stored rules do not parse (a hand edit): the flag is then off, whatever `enabled` says |
| `supportedRules` | `('storeIds' \| 'roles' \| 'percent')[]`                            | the rule kinds this flag can honour; `PATCH` refuses any other                                       |
| `updatedAt`      | string (ISO 8601)                                                   |                                                                                                      |
| `updatedBy`      | string (uuid) \| null                                               | the admin who last changed it; null for a migration                                                  |
| `updatedByName`  | string \| null                                                      | that admin's name; null when `updatedBy` is                                                          |

### Pre-order DTOs

- `PreorderRunDto` (a menu item's `preorder`): `{ runId, name, state: 'OPEN' | 'UPCOMING', opensAt, cutoffAt, pickupFrom,
pickupUntil, ordersLeft, itemLeft, allowModifiers, allowNotes, price, fixedChoices }`. `ordersLeft` and `itemLeft` are
  null without a limit; `price` is whole rupees with `fixedChoices` (option names) included.
- `OrderPreorderDto` (`OrderDto.preorder`, `CheckoutQuoteDto.preorder`): `{ runId, name, pickupFrom, pickupUntil }`.
- `StoreRunDto`: `{ id, windowId, name, pickupOn, cutoffAt, pickupFrom, pickupUntil, closed, orders: { total, placed,
preparing, ready } }`; `closed` means the cutoff has passed.
- `PrepListDto`: `{ runId, orders, items: { menuItemId, name, quantity, options: { group, name, quantity }[],
notes: string[], noteGroups: { note, quantity, tokens: string[] }[] }[] }`.

### ComplaintDto and HandledComplaintDto

| Field                     | Type                   | Notes                                                                                                                     |
| ------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `id`                      | string                 |                                                                                                                           |
| `order`                   | object \| null         | `{ id, orderNumber, pickupToken, storeName }`; null for one about no single order                                         |
| `kind`                    | string                 | `WRONG_ITEM`, `MISSING_ITEM`, `QUALITY`, `LATE`, `REFUND` or `OTHER`                                                      |
| `body`                    | string                 | the customer's words                                                                                                      |
| `status`                  | string                 | `OPEN` (with the store), `ESCALATED` (with an admin) or `RESOLVED`                                                        |
| `resolution`              | string \| null         | `PUT_RIGHT` or `DECLINED`, once resolved                                                                                  |
| `resolutionNote`          | string \| null         | the answer, shown to the customer                                                                                         |
| `photo`                   | string \| null         | `PROCESSING`, `READY` (fetch it from `GET /complaints/:id/photo`) or `FAILED` (may be sent again); null without one       |
| `createdAt`, `resolvedAt` | string, string \| null | ISO 8601                                                                                                                  |
| `customerName`            | string                 | `HandledComplaintDto` only (the store's and the admin's lists)                                                            |
| `escalationReason`        | string \| null         | `HandledComplaintDto` only: `GRIEVANCE_OFFICER`, `REVIEW_LIMIT`, `REFUND_ASKED` or `STORE_TIMEOUT` (only ever an admin's) |
| `storeNote`               | string \| null         | `HandledComplaintDto` only: what the store told the admin when it asked for a refund                                      |

### OrderWindowDto

A store's pre-order as Manage edits it ([Pre-orders](#pre-orders)): store-local days and times, its items and its next runs.

| Field                                   | Type           | Notes                                                                                      |
| --------------------------------------- | -------------- | ------------------------------------------------------------------------------------------ |
| `id`, `name`                            | string         |                                                                                            |
| `repeatWeekdays`                        | number[]       | ISO weekdays (1 = Monday) it repeats on; `[]` for a one-off on `onceOn`                    |
| `onceOn`                                | string \| null | `YYYY-MM-DD`                                                                               |
| `opensDaysBefore`, `cutoffDaysBefore`   | number         | 0–13                                                                                       |
| `opensAt`                               | string \| null | `HH:MM`; null for a one-off that took orders from the moment it was saved                  |
| `cutoffAt`, `pickupFrom`, `pickupUntil` | string         | `HH:MM`, store-local                                                                       |
| `maxOrders`                             | number \| null | orders per run; null for no limit                                                          |
| `allowModifiers`, `allowNotes`          | boolean        |                                                                                            |
| `items`                                 | object[]       | `OrderWindowItemDto`: `{ menuItemId, maxQty (number \| null), fixedOptionIds (string[]) }` |
| `runs`                                  | object[]       | `OrderWindowRunDto`, the next 4 whose pickup is not over, by pickup time                   |

`OrderWindowRunDto`: `{ id, pickupOn (YYYY-MM-DD, the store's day), opensAt, cutoffAt, pickupFrom, pickupUntil (ISO 8601),
skipped, changed (a manager moved or skipped it alone), orderCount (the paid orders it will cook: an abandoned checkout, a
cancelled or a rejected order is not counted), local }`. `local` is the run as it stands in the store's
clock, in the pre-order's own terms: `{ opensDaysBefore, opensAt, cutoffDaysBefore, cutoffAt, pickupFrom, pickupUntil }`
(HH:MM), so a run moved before is edited from its own times.

## Shared field rules

From `server/src/schemas/common.ts` and `server/src/middleware/validate.ts`:

- **NUL bytes** are removed from every string in the body or query before validation.
- **Nesting:** a body nested deeper than 32 arrays or objects (`MAX_BODY_DEPTH`) is 400 `VALIDATION_ERROR` "The
  request body is nested too deeply." The deepest real body is three levels.
- **Typed text** (`typedText`: `name`, `customerName`, `note`): a lone UTF-16 surrogate is 400 `VALIDATION_ERROR`
  "Invalid characters in input." (as it is in `password`); blank and invisible characters (format characters such as
  the zero-width space, the Braille blank, the Hangul fillers) are trimmed from both ends, and stay inside the value
  (a joiner builds an emoji sequence); tag characters and variation selectors are never trimmed, since they end a
  subdivision flag or a red heart ("❤️"); a minimum counts visible characters only, leaving out whitespace, invisible
  characters and marks that draw nothing on their own (variation selectors, the combining grapheme joiner); lengths
  are UTF-16 units, as a form's `maxLength` counts them (31 emoji are 62 units, over a limit of 60).
- **Optional fields** (`optionalField`): a blank string, or one with no visible character (only whitespace, invisible
  characters or variation selectors), counts as not sent.
- **Phone numbers** (`phone`, `customerPhone`): spaces, dashes and parentheses are stripped, then the value must match
  `^\+?\d{10,15}$` ("Enter a valid phone number."). A bare 10-digit number (or 11 with a trunk 0) is an Indian one and gets `+91`, and a bare 11–15-digit one is a whole international number that gets its `+` (`withCountryCode`, also how a replay and the order gate compare numbers) (every number is stored with its
  country code, P15 part 08; the same rule is in `profile_phone()`, [SCHEMA.md](SCHEMA.md#profile_name-and-profile_phone)).
  The normalised value is stored. Signing up, placing an order or a checkout, and
  `PATCH /me` require one ("Please enter your phone number."); `POST /checkout/quote` and a store's `contactPhone` do
  not. A profile with no number takes the one its next order is placed with (`saveFirstPhone`), never over an
  existing one, and only once the order is placed (a checkout the provider refuses saves none); the save is cut off after
  5 s, and if it fails or times out the order stands, a `warn` is logged and the next order tries again.
- **Validation messages** name the field: a missing field gives "<Field label> is required.", a wrong type gives
  "<Field label> is invalid.", otherwise the schema's own message. Only the first problem is reported. A missing body
  gives "Request body is required."

## Errors

Every error response has this shape (`server/src/middleware/errorHandler.ts`):

```json
{
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Only 1 Cheese Toast left. Reduce the quantity in your cart.",
    "details": { "menuItemId": "…", "name": "Cheese Toast", "available": 1 }
  }
}
```

- `message` is always safe to show to the user. No stack trace or SQL text is sent.
- `details` is present only on the errors below.

### Error details

`details` takes one of the shapes in `ErrorDetails` (`server/src/utils/errors.ts`; the client's `ApiErrorDetails`).
**Rule:** the three shapes that predate P1 stay untagged, because the deployed client reads them by `code`; every new
shape carries a `kind`, and the client narrows on it.

| Shape                    | On                                                                        | Fields                                                                                                                                                                                           |
| ------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ItemErrorDetails`       | `INSUFFICIENT_STOCK`, `ITEM_UNAVAILABLE`, `ITEM_NOT_FOUND`                | `{ menuItemId: string, name?: string, available: number }`; `available` is 0 for a sold-out, unavailable or missing item                                                                         |
| `ReplayedOrderDetails`   | `IDEMPOTENCY_KEY_REUSED`                                                  | `{ orderId, orderNumber }`                                                                                                                                                                       |
| `FieldErrorDetails`      | a `VALIDATION_ERROR` about one request field, `EMAIL_TAKEN`, `SLUG_TAKEN` | `{ field }`: the top-level field at fault (`customerPhone`, `email`, `items` for `items[2].quantity`), so a form shows the message on it; a rule with no single field (the lines limit) has none |
| `StorePausedDetails`     | `STORE_PAUSED`                                                            | `{ kind: 'storePaused', pausedUntil }`: when the pause ends (ISO 8601); null when it lasts until someone resumes                                                                                 |
| `StoreClosedDetails`     | `STORE_CLOSED`                                                            | `{ kind: 'storeClosed', nextChangeAt }`: when the store next opens (ISO 8601); absent when no opening is known                                                                                   |
| `StoreNotReadyDetails`   | `STORE_NOT_READY`                                                         | `{ kind: 'storeNotReady', missing }`: what to add before publishing, any of `address`, `hours`, `menu`                                                                                           |
| `UploadInvalidDetails`   | `UPLOAD_INVALID`                                                          | `{ kind: 'uploadInvalid', reason }`: which rule a photo upload broke, `type`, `sizeMismatch`, `content`, `notUploaded` or `state`                                                                |
| `RateLimitDetails`       | `RATE_LIMITED`                                                            | `{ kind: 'rateLimit', retryAfterSeconds }`: the same number as the `Retry-After` header, the seconds until that key's window resets                                                              |
| `VerificationDetails`    | `VERIFICATION_REQUIRED`                                                   | `{ kind: 'verification', email: boolean, phone: boolean }`: what the order still needs proved; `phone` is always false until P15 part 08                                                         |
| `PreorderErrorDetails`   | `ORDER_WINDOW_CLOSED`, `ORDER_WINDOW_MIXED`, `ORDER_WINDOW_FULL`          | `{ kind: 'preorder', runId, menuItemId, name, available }`, unused fields null                                                                                                                   |
| `OrdersOpenDetails`      | `ORDERS_OPEN`                                                             | `{ kind: 'ordersOpen', count }`: how many of the store's orders are not finished or have a refund not yet processed                                                                              |
| `FavouritesLimitDetails` | `FAVOURITES_LIMIT_REACHED`                                                | `{ kind: 'favouritesLimit', max }`: the most stores one account keeps                                                                                                                            |

### BannerSlideDto and AnnouncementDto

`BannerSlideDto` is one slide of a banner ([Store banner](#store-banner)): `{ id, kind, title, body, imageUrl, menuItemId,
orderWindowRunId }`. `kind` is `CLOSING_SOON`, `PREORDER`, `OPEN_LATE`, `SPECIAL`, `HOLIDAY`, `ANNOUNCEMENT`,
`PROMOTION`, `TRENDING` or `NEW`; `body`, `imageUrl` (a `/media/…` path), `menuItemId` (the item "Order now" opens)
and `orderWindowRunId` (a `PREORDER` slide's run) may be null. A posted slide's `id` is its announcement id.

`AnnouncementDto` is a posted slide as Manage edits it: `{ id, kind, title, body, imageUrl, menuItemId, position,
startsAt, endsAt, createdAt }` (`endsAt` null: until it is taken down).

### Error codes

| Status | Code                        | Raised by                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------ | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`          | zod schemas; the 10-per-item cap; the `site_settings` bounds (`GET`/`PATCH /admin/settings`); malformed JSON ("Malformed request body."); Postgres `22001` ("One of the values is too long."), `22021` / `22P05` and PostgREST `PGRST102` ("Invalid characters in input."); a body nested too deeply; Supabase Auth `email_address_invalid` / `weak_password`                                                                      |
| 400    | `BAD_REQUEST`               | bad percent-encoding in the URL ("The request URL is malformed."); any other 4xx from body-parser ("The request could not be processed."); `POST /webhooks/:provider` with a signature that does not verify ("The webhook could not be verified.")                                                                                                                                                                                 |
| 400    | `ITEM_NOT_FOUND`            | `POST /checkout`                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 400    | `ITEM_UNAVAILABLE`          | `POST /checkout` (the API's check, or `create_checkout`'s)                                                                                                                                                                                                                                                                                                                                                                         |
| 400    | `INSUFFICIENT_STOCK`        | `POST /checkout` (from `create_checkout`)                                                                                                                                                                                                                                                                                                                                                                                          |
| 400    | `STORE_CLOSED`              | `POST /checkout` (the API's check, or `create_checkout`'s)                                                                                                                                                                                                                                                                                                                                                                         |
| 409    | `STORE_PAUSED`              | `POST /checkout` (the API's check, or `create_checkout`'s): "<store name> has paused new orders. Back at 3:40 PM."                                                                                                                                                                                                                                                                                                                 |
| 401    | `UNAUTHORIZED`              | `requireAuth`                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 403    | `MFA_REQUIRED`              | `requireAdmin`: an `ADMIN` whose token is not `aal2` while `ADMIN_MFA_REQUIRED` is on ("Enter the code from your authenticator app to continue.")                                                                                                                                                                                                                                                                                  |
| 400    | `EMAIL_PROOF_INVALID`       | `POST /me/email/verified`: the emailed code belongs to another account, or the address moved before it was recorded                                                                                                                                                                                                                                                                                                                |
| 403    | `VERIFICATION_REQUIRED`     | `POST /checkout`: flag `verify_email_to_order` is on and the email is not verified, or `verify_phone_to_order` is on and `customerPhone` is not the account's verified phone (an admin is exempt); "Please verify your email before ordering.", `details: { email, phone }` (each true while it is still owed)                                                                                                                     |
| 403    | `FORBIDDEN`                 | `requireAdmin`, `requireStore`; the team routes when acting on a manager without `team.manageManagers`                                                                                                                                                                                                                                                                                                                             |
| 429    | `RATE_LIMITED`              | `middleware/rateLimit.ts`: more requests than the window allows from one account (writes) or one address (all of `/api`, `POST /auth/register`); "Too many requests. Please wait a minute and try again." with `Retry-After`, `RateLimit-Policy` and `RateLimit` headers and `details: { kind: 'rateLimit', retryAfterSeconds }` (`RateLimitDetails`). Logged at `warn` for the first refusal per key per window, `debug` after it |
| 426    | `CLIENT_OUTDATED`           | every route mounted after the [client version gate](#client-version-gate): the client's `X-Client-Version` is below `site_settings.min_client_version`. "A new version of KhaNha is available. Refresh the page to continue." Logged at `debug`                                                                                                                                                                                    |
| 404    | `NOT_FOUND`                 | missing store, order or profile; an unmatched route ("No route matches <METHOD> <path>.")                                                                                                                                                                                                                                                                                                                                          |
| 409    | `EMAIL_TAKEN`               | `POST /auth/register`                                                                                                                                                                                                                                                                                                                                                                                                              |
| 409    | `SLUG_TAKEN`                | `POST /brands/:brandId/stores`: another store already uses the slug (given, or made from the name); `POST /admin/brands`: another brand does; `details: { field: 'slug' }`                                                                                                                                                                                                                                                         |
| 409    | `BRAND_HAS_OWNER`           | `POST /admin/brands/:brandId/invites`: the brand has an owner already (an invite never replaces one)                                                                                                                                                                                                                                                                                                                               |
| 409    | `MENU_FULL`                 | `POST /stores/:storeId/menu-items` (and `…/import`), `POST /brands/:brandId/stores` (a template past the cap) and `POST /brands/:brandId/template/push` (a branch the new copies would pass it): the store already has `MENU_ITEMS_MAX` (500) live items; nothing is created (a push is refused whole); `details: { kind: 'menuFull', max }`                                                                                       |
| 409    | `FAVOURITES_LIMIT_REACHED`  | `PUT /me/favourite-stores/:storeId`: "My restaurants can hold at most <max> places. Remove one first.", `details: { kind: 'favouritesLimit', max }`; nothing changes                                                                                                                                                                                                                                                               |
| 409    | `STORE_NOT_READY`           | `POST /stores/:storeId/publish`: no address, no weekly hours or no orderable item; `PUT /stores/:storeId/hours` with `[]` at a published store (`missing: ['hours']`); `details: { kind: 'storeNotReady', missing }`                                                                                                                                                                                                               |
| 400    | `UPLOAD_INVALID`            | a photo upload refused: the bytes are not the declared type, size or format, the upload is not finished, or it is already done; `details: { kind: 'uploadInvalid', reason }` A chat reply with a `photoUploadId` that is not processed answers it too (`state`).                                                                                                                                                                   |
| 409    | `INVALID_STATUS_TRANSITION` | a pre-order batch before its cutoff (`…/order-window-runs/:runId/transition`); the board's commands and `collect` (from `update_order_status`, `collect_order`); `POST /stores/:storeId/publish` and `/unpublish` on a `SUSPENDED` or `ARCHIVED` store (from `set_store_status`); `PATCH /stores/:storeId/order-windows/:windowId/runs/:runId` on a run whose pickup is over (from `change_order_window_run`)                      |
| 409    | `IDEMPOTENCY_KEY_REUSED`    | `POST /checkout`: the `idempotencyKey` already started a checkout that differs from this request. "Your earlier order #<n> already went through. Place the order again to get what is in your cart now." with `details: { orderId, orderNumber }` (`ReplayedOrderDetails`)                                                                                                                                                         |
| 400    | `MODIFIER_REQUIRED`         | `POST /checkout`: a required option group was left empty and has no default. "Choose your <group> for <name>.", `details: { kind: 'modifier', menuItemId, name, group }`; nothing is placed                                                                                                                                                                                                                                        |
| 400    | `MODIFIER_INVALID`          | `POST /checkout`: the options chosen for a line cannot be ordered (not the item's, unavailable, twice, too many in a group, a price below zero, or any option while the store's `modifiers` flag is off). Same `details`; nothing is placed                                                                                                                                                                                        |
| 400    | `MODIFIER_CHOICE_REQUIRED`  | `POST` and `PATCH /stores/:storeId/order-windows…`: customers may not pick options, and an item's option group has fewer or more fixed choices than it allows. "Customers may not choose options here, so pick the choice each item is made with.", `details: { field: 'items' }`                                                                                                                                                  |
| 400    | `MODIFIERS_NOT_ALLOWED`     | `POST /checkout` and `/checkout/quote`: options chosen for an item its pre-order cooks one way; `details: { kind: 'modifier', menuItemId, name, group: null }`                                                                                                                                                                                                                                                                     |
| 400    | `ORDER_WINDOW_CLOSED`       | `POST /checkout` and `/checkout/quote`: the pre-order run is not taking orders ([Pre-orders](#pre-orders))                                                                                                                                                                                                                                                                                                                         |
| 400    | `ORDER_WINDOW_MIXED`        | `POST /checkout` and `/checkout/quote`: a pre-order's items with anything else                                                                                                                                                                                                                                                                                                                                                     |
| 409    | `ORDER_WINDOW_FULL`         | `POST /checkout` (from `create_checkout`): the run or one of its items has no places left                                                                                                                                                                                                                                                                                                                                          |
| 409    | `PRICE_CHANGED`             | `POST /checkout`: an `expectedUnitPrice` is not the item's current price, or (from `create_checkout`) an item's price changed after the API charged for it. "The price of <name> just changed to ₹<price>. Please review your order.", no `details`; nothing is placed                                                                                                                                                             |
| 409    | `WHATSAPP_NOT_AVAILABLE`    | `POST /me/whatsapp/link-code` and `POST /orders/:id/whatsapp-link` for a store that answers on no number, or while `notifications_whatsapp` is off or `WHATSAPP_PROVIDER=none`: "This café is not on WhatsApp yet.", no `details` Also a chat reply or `POST …/chats/:chatId/photo-uploads` while the café's number cannot send ([WhatsApp](#whatsapp)).                                                                           |
| 409    | `WHATSAPP_NUMBER_TAKEN`     | `PATCH /admin/stores/:storeId/whatsapp` with a phone number id another store holds; `details: { field: 'phoneNumberId' }`                                                                                                                                                                                                                                                                                                          |
| 409    | `CHAT_NOT_IN_INBOX`         | `GET /stores/:storeId/chats/:chatId/messages` and `…/media/:messageId` while the store's inbox or `whatsapp_chat` is off; `POST /stores/:storeId/chats/:chatId/messages` to a chat the bot has again (handed back, timed out, or the store's inbox switched off): "This chat went back to the bot.", no `details`; nothing is sent `POST …/chats/:chatId/photo-uploads` answers it too.                                            |
| 409    | `CHAT_HANDED_OVER_AGAIN`    | `POST /stores/:storeId/chats/:chatId/messages` or `…/release` with a `handedOverAt` older than the chat's: "The customer asked for the café again. Read their new messages first.", no `details`; nothing is sent or released                                                                                                                                                                                                      |
| 409    | `REPLY_UNCONFIRMED`         | `POST /stores/:storeId/chats/:chatId/messages` with the `clientKey` of a reply still pending (its send running, or timed out with no answer from Meta): "This reply may not have reached the customer. Check the chat before you write it again.", no `details`; nothing is sent                                                                                                                                                   |
| 409    | `CHAT_WINDOW_CLOSED`        | `POST /stores/:storeId/chats/:chatId/messages` 24 hours or more after the customer last wrote: "It's been more than 24 hours since this customer wrote, so WhatsApp won't deliver a reply.", no `details`; nothing is sent `POST …/chats/:chatId/photo-uploads` too.                                                                                                                                                               |
| 409    | `PAYMENTS_NOT_ENABLED`      | `paymentGateway()` with `PAYMENT_PROVIDER=none` (production until a merchant account is live): "Online payments are not available yet. Please try again later.", no `details`. `POST /checkout` answers it before any stock is held, also for a store without `real_payments` while checkouts take real money (production with a provider) ([PAYMENTS.md](PAYMENTS.md#choosing-a-provider))                                        |
| 409    | `POLICY_CHANGED`            | `POST /checkout`: the `policyVersion` is not the store's active one. "The café changed its cancellation policy: <summary> Please check it and pay again.", `details: { kind: 'policyChanged', version, summary }`                                                                                                                                                                                                                  |
| 409    | `CANCEL_TERMS_CHANGED`      | `POST /orders/:id/cancel`: the refund the customer confirmed (`refundPercent`) is more than the order's terms give now. "The refund for cancelling this order has changed. Check the new amount and try again."                                                                                                                                                                                                                    |
| 409    | `NOT_CANCELLABLE`           | `POST /orders/:id/cancel`: the order's terms no longer let its customer cancel, or it was placed before orders kept their terms. "This order can no longer be cancelled here. Please ask at the counter."                                                                                                                                                                                                                          |
| 409    | `COMPLAINT_WINDOW_CLOSED`   | `POST /orders/:id/complaints`: the order is not collected, or the window is over. "This order can no longer be reported to the café here. Please write to the grievance officer."                                                                                                                                                                                                                                                  |
| 409    | `COMPLAINT_EXISTS`          | `POST /orders/:id/complaints`, `POST /me/complaints`: "You have already reported a problem with this order.", or "You already have 5 complaints waiting for an answer. …"                                                                                                                                                                                                                                                          |
| 409    | `REVIEW_NOT_ALLOWED`        | `POST /orders/:id/review`: not collected, the rating window is over, or ratings are off. "This order can no longer be rated."                                                                                                                                                                                                                                                                                                      |
| 409    | `REVIEW_EXISTS`             | `POST /orders/:id/review`: the review is older than 24 hours. "You have already rated this order."                                                                                                                                                                                                                                                                                                                                 |
| 409    | `CHECKOUT_EXPIRED`          | `POST /checkout`, `POST /orders/:id/payment/confirm` and `/payment/session`: the checkout's hold ran out (counted from `holdExpiresAt`, even before the every-minute sweep abandons it) or it was let go. "This checkout has expired. Nothing was charged. Please check out again.", `details: { orderId, orderNumber }`                                                                                                           |
| 409    | `PAYMENT_NOT_COMPLETED`     | `POST /orders/:id/payment/confirm`: the customer is back from the payment page but the provider still says pending. "Your payment has not gone through yet. If money left your account, we will confirm the order shortly.", `details: { orderId, orderNumber }`; the order keeps waiting                                                                                                                                          |
| 503    | `PAYMENT_UNAVAILABLE`       | `POST /checkout`, `POST /orders/:id/payment/session`: the payment provider could not start a payment. "We could not start the payment. Nothing was charged. Please try again.", no `details`; the checkout was let go and its key freed (unless a payment was attached meanwhile), logged with the provider's error, `orderId` and `provider`                                                                                      |
| 413    | `PAYLOAD_TOO_LARGE`         | JSON body over 100 kB (`JSON_BODY_LIMIT_BYTES`), refused on the declared `Content-Length` before auth runs: the rest of the upload is read and thrown away (at most 1 MB or 2 s), then 413 with `Connection: close`; a chunked body when it passes the limit ("The request body is too large.")                                                                                                                                    |
| 400    | `PICKUP_CODE_INVALID`       | `POST /stores/:storeId/orders/verify-pickup` and `…/collect`: the code matches no order that can be collected here (one answer for a wrong code, another store's order, a collected order). "That code does not match an order ready here."                                                                                                                                                                                        |
| 423    | `PICKUP_LOCKED`             | `POST …/collect`: five wrong codes for the order; only `MANUAL` collects it. Logged at `warn`. "Too many wrong codes for this order. Check the name and token to hand it over."                                                                                                                                                                                                                                                    |
| 409    | `PICKUP_CODES_OFF`          | `verify-pickup`, and `collect` with `QR` or `CODE`: no `PICKUP_CODE_SECRET` in this environment. "Pickup codes are not set up here. Check the name and token to hand it over."                                                                                                                                                                                                                                                     |
| 409    | `ACCOUNT_IN_USE`            | `DELETE /me`: something still needs the account (a live order, money still moving, an open complaint, a brand it owns, the `ADMIN` role); the message says which                                                                                                                                                                                                                                                                   |
| 409    | `ORDERS_OPEN`               | `POST /stores/:storeId/archive` and `POST /admin/stores/:storeId/archive`: the store still has orders not finished or refunds not processed (`store_open_orders`); nothing changed; `details: { kind: 'ordersOpen', count }`                                                                                                                                                                                                       |
| 500    | `INTERNAL`                  | anything else ("Something went wrong. Please try again."), logged with its stack                                                                                                                                                                                                                                                                                                                                                   |
| 503    | `UPSTREAM_UNAVAILABLE`      | any route when the database or Supabase Auth cannot be reached (an `IntegrationError`): "The service is temporarily unavailable. Please try again in a moment.", with `Retry-After: 5`; logged once at `error` with the cause chain                                                                                                                                                                                                |

The client also creates codes the server never sends: `INVALID_CREDENTIALS` for a failed Supabase sign-in, together with `UNREACHABLE`, `UNKNOWN` and `CLIENT_RELOAD_REQUIRED` (the sign-in code failed to load; only a page reload helps, see [FRONTEND_STRUCTURE.md](FRONTEND_STRUCTURE.md#services)) (and `RATE_LIMITED` for Supabase Auth's own 429, the same code the API uses)
(`client/src/services/auth.ts`, `client/src/services/api.ts`, `client/src/lib/useResource.ts`). The client treats
`ApiError.code` as a plain string.

### Database errors (`P0001`)

The database functions report expected failures with `raise exception`: the message is an API error code and the
detail is a JSON object. `raisedByDatabase(err, code)` in `server/src/utils/supabase.ts` matches PostgREST errors with
SQLSTATE `P0001` and that message. `order.service.ts` and `team.service.ts` map them:

| Function                                                                    | Message                                                                                                                                                    | Detail                               | API response                                                                                                                                      |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create_checkout`                                                           | `INSUFFICIENT_STOCK`                                                                                                                                       | `{ menuItemId, name, available }`    | 400 `INSUFFICIENT_STOCK` + details                                                                                                                |
| `create_checkout`                                                           | `PRICE_CHANGED`                                                                                                                                            | `{ menuItemId, name, price }`        | 409 `PRICE_CHANGED`, no details                                                                                                                   |
| `create_checkout`                                                           | `ITEM_UNAVAILABLE`                                                                                                                                         | `{ menuItemId, name, available }`    | 400 `ITEM_UNAVAILABLE` + details                                                                                                                  |
| `create_checkout`                                                           | `STORE_CLOSED`                                                                                                                                             | `{ storeId }`                        | 400 `STORE_CLOSED`, no details                                                                                                                    |
| `create_checkout`                                                           | `STORE_PAUSED`                                                                                                                                             | `{ storeId, pausedUntil }`           | 409 `STORE_PAUSED` + details                                                                                                                      |
| `create_checkout`                                                           | `POLICY_CHANGED`                                                                                                                                           | `{ storeId, version }`               | 409 `POLICY_CHANGED` + the policy now in force (`POST /checkout`)                                                                                 |
| `attach_payment`                                                            | `CHECKOUT_EXPIRED`                                                                                                                                         | `{ orderId, orderNumber }`           | 409 `CHECKOUT_EXPIRED` + details (`POST /checkout`)                                                                                               |
| `confirm_payment`                                                           | `PAYMENT_AMOUNT_MISMATCH`                                                                                                                                  | `{ orderId, paidPaise, totalPaise }` | 500 (an `InvariantError`: a bug or a provider fault for a person to read; no order is changed)                                                    |
| `confirm_payment`                                                           | `INVALID_STATUS_TRANSITION`                                                                                                                                | `{ orderNumber, status }`            | 500 (the service only calls it for a waiting or abandoned order)                                                                                  |
| `confirm_payment`, `mark_payment_failed`                                    | `NOT_FOUND`                                                                                                                                                | none                                 | 500 (the payment or order is ours to find; the service looked it up first)                                                                        |
| `request_refund`                                                            | `PAYMENT_NOT_PAID`                                                                                                                                         | `{ orderId, state }`                 | never reaches a route: raised inside a transition function, so the transition fails with it                                                       |
| `request_refund`                                                            | `REFUND_EXCEEDS_PAYMENT`                                                                                                                                   | `{ orderId, refundablePaise }`       | as above                                                                                                                                          |
| `begin_refund_attempt`, `mark_refund_processed`, `mark_refund_retry`        | `NOT_FOUND`                                                                                                                                                | none                                 | worker only; a webhook naming a refund that is not ours is ignored                                                                                |
| `abandon_checkout`                                                          | `INVALID_STATUS_TRANSITION`                                                                                                                                | `{ orderNumber, status }`            | 409 `INVALID_STATUS_TRANSITION` (`POST /orders/:id/abandon`)                                                                                      |
| `create_checkout`                                                           | `NOT_FOUND`                                                                                                                                                | none                                 | 404 `NOT_FOUND` "Store not found." (the store stopped trading)                                                                                    |
| `update_order_status`                                                       | `NOT_FOUND`                                                                                                                                                | none                                 | 404 `NOT_FOUND` "Order not found."                                                                                                                |
| `accept_store_invite`                                                       | `NOT_FOUND`                                                                                                                                                | none                                 | 404 `NOT_FOUND` "That invite is not valid any more." (`team.service.ts`)                                                                          |
| `update_order_status`, `cancel_order`                                       | `INVALID_STATUS_TRANSITION`                                                                                                                                | `{ orderNumber, status }`            | 409 `INVALID_STATUS_TRANSITION`; `NOT_CANCELLABLE` on `POST /orders/:id/cancel`                                                                   |
| Function                                                                    | Message                                                                                                                                                    | Detail                               | API response                                                                                                                                      |
| ---                                                                         | ---                                                                                                                                                        | ---                                  | ---                                                                                                                                               |
| `create_checkout`                                                           | `POLICY_CHANGED`                                                                                                                                           | `{ storeId, version }`               | 409 `POLICY_CHANGED` + the policy now in force (`POST /checkout`; `place_order` passes no version, so `POST /orders` never raises it)             |
| `attach_payment`                                                            | `CHECKOUT_EXPIRED`                                                                                                                                         | `{ orderId, orderNumber }`           | 409 `CHECKOUT_EXPIRED` + details (`POST /checkout`)                                                                                               |
| `abandon_checkout`                                                          | `INVALID_STATUS_TRANSITION`                                                                                                                                | `{ orderNumber, status }`            | 409 `INVALID_STATUS_TRANSITION` (`POST /orders/:id/abandon`)                                                                                      |
| `accept_store_invite`                                                       | `NOT_FOUND`                                                                                                                                                | none                                 | 404 `NOT_FOUND` "That invite is not valid any more." (`team.service.ts`)                                                                          |
| `open_complaint`                                                            | `NOT_FOUND`, `COMPLAINT_WINDOW_CLOSED`, `COMPLAINT_EXISTS`, `COMPLAINT_LIMIT`                                                                              | none                                 | 404 `NOT_FOUND`; 409 `COMPLAINT_WINDOW_CLOSED`; 409 `COMPLAINT_EXISTS` for both `COMPLAINT_EXISTS` and `COMPLAINT_LIMIT`                          |
| `submit_review`                                                             | `NOT_FOUND`, `REVIEW_NOT_ALLOWED`, `REVIEW_EXISTS`, `REVIEW_ITEM_INVALID`                                                                                  | none                                 | 404 `NOT_FOUND`; 409 `REVIEW_NOT_ALLOWED`, `REVIEW_EXISTS`; 400 `VALIDATION_ERROR` on `items`                                                     |
| `answer_complaint`                                                          | `NOT_FOUND`, `INVALID_STATUS_TRANSITION`                                                                                                                   | none                                 | 404 `NOT_FOUND`; 409 `INVALID_STATUS_TRANSITION`                                                                                                  |
| `attach_complaint_photo`                                                    | `NOT_FOUND`, `INVALID_STATUS_TRANSITION`, `PHOTO_EXISTS`, `UPLOAD_INVALID`                                                                                 | none                                 | 404 `NOT_FOUND`; 409 `INVALID_STATUS_TRANSITION`; 400 `UPLOAD_INVALID` for the last two                                                           |
| `save_order_window`                                                         | `NOT_FOUND`, `ORDER_WINDOW_LIMIT`, `ITEM_NOT_FOUND`, `MODIFIER_NOT_FOUND`, `MODIFIER_CHOICE_REQUIRED`                                                      | none                                 | 404 `NOT_FOUND`; 400 `VALIDATION_ERROR` for the limit and the two not-found items; 400 `MODIFIER_CHOICE_REQUIRED`                                 |
| `change_order_window_run`                                                   | `NOT_FOUND`, `INVALID_STATUS_TRANSITION`, `VALIDATION_ERROR`, `ORDER_WINDOW_RUN_EXISTS`, `ORDER_WINDOW_RUN_READY`                                          | none                                 | 404 `NOT_FOUND`; 409 `INVALID_STATUS_TRANSITION`; 400 `VALIDATION_ERROR` for the last two                                                         |
| `delete_order_window`                                                       | `NOT_FOUND`                                                                                                                                                | none                                 | 404 `NOT_FOUND`                                                                                                                                   |
| `create_checkout`                                                           | `ORDER_WINDOW_CLOSED`, `ORDER_WINDOW_MIXED`, `ORDER_WINDOW_FULL`, `MODIFIERS_NOT_ALLOWED`, `NOTE_NOT_ALLOWED` (the API's 400 `VALIDATION_ERROR` on `note`) | the run, the item                    |
| `transition_run_orders`                                                     | `NOT_FOUND`, `INVALID_STATUS_TRANSITION`                                                                                                                   | none                                 |
| `set_store_status`                                                          | `INVALID_STATUS_TRANSITION`                                                                                                                                | none                                 | 409 `INVALID_STATUS_TRANSITION` (suspended or archived store)                                                                                     |
| `set_store_status`                                                          | `NOT_FOUND`                                                                                                                                                | none                                 | 404 `NOT_FOUND` "Store not found." (unknown store or a template)                                                                                  |
| `set_store_status`                                                          | `INVALID_STATUS_TRANSITION`                                                                                                                                | none                                 | 409 `INVALID_STATUS_TRANSITION` (suspended or archived store)                                                                                     |
| `set_store_status`                                                          | `NOT_FOUND`                                                                                                                                                | none                                 | 404 `NOT_FOUND` "Store not found." (unknown store or a template)                                                                                  |
| `set_store_status` (with `p_reason`, the admin's)                           | `NOT_FOUND`, `INVALID_STATUS_TRANSITION`, `VALIDATION_ERROR`                                                                                               | none                                 | 404 `NOT_FOUND` (unknown store or a template), 409 `INVALID_STATUS_TRANSITION` (a move the store cannot make); the reason is checked by zod first |
| `set_store_status` (with `p_reason`: an admin's archive, an owner's delete) | `ORDERS_OPEN`                                                                                                                                              | `{ count }`                          | 409 `ORDERS_OPEN` + `details: { kind: 'ordersOpen', count }`                                                                                      |
| `archive_brand`                                                             | `NOT_FOUND`, `BRAND_HAS_OWNER`, `BRANCHES_OPEN`, `VALIDATION_ERROR`                                                                                        | `{ count }` with `BRANCHES_OPEN`     | 404 `NOT_FOUND` "Brand not found.", 409 `BRAND_HAS_OWNER`, 409 `INVALID_STATUS_TRANSITION` "Delete every branch of this chain first."             |
| `create_store_from_template` (`stores_refuse_archived_brand`)               | `NOT_FOUND`                                                                                                                                                | none                                 | 404 `NOT_FOUND` "Brand not found." (the chain was archived)                                                                                       |
| `record_store_view`                                                         | `NOT_FOUND`                                                                                                                                                | none                                 | 404 `NOT_FOUND` "Store not found." (unknown store or a template)                                                                                  |
| `add_favourite_store`                                                       | `NOT_FOUND`, `FAVOURITES_LIMIT_REACHED`                                                                                                                    | `{ max }` with the limit             | 404 `NOT_FOUND` "Store not found."; 409 `FAVOURITES_LIMIT_REACHED`                                                                                |

Any other `P0001` or database error is a 500.

## Client version gate

`clientVersionGate` (`server/src/middleware/clientVersion.ts`) runs on every route mounted after it in
`server/src/routes/index.ts`. It reads `X-Client-Version` (missing or malformed counts as `0.1.0`, the deployed V0
client that sends none), compares its numeric triple with `site_settings.min_client_version` (read through the
settings cache: no database round trip per request) and answers 426 `CLIENT_OUTDATED` when it is lower. A prerelease
label is ignored, so a staging build is never older than its own release.

- **Exempt by mount order, not a path list:** `/health`, `/ready`, `/config`, `POST /client-errors` and the
  non-production [`/fake-gateway`](#fake-gateway-non-production) pages and
  [`POST /webhooks/:provider`](#post-webhooksprovider) are registered before the gate. CORS preflights never reach the router (`cors()` answers them), and
  the same-origin client sends none.
- **Before auth:** the gate runs before any router's `requireAuth`, so a stale tab gets 426, not 401.
- **The client:** `services/api.ts` sets the `outdated` flag on any 426 and `App` shows a "New version available"
  banner with Refresh; `useResource` stops polling after a 426. The V0 client has no banner, but it shows the
  envelope's message in `ErrorState`, which is the intended fallback for the first gated release.
- Raise the minimum with `PATCH /admin/settings` `{ "minClientVersion": "x.y.z" }` when a change ships that the
  deployed client cannot survive (CLAUDE.md §2); `0.0.0` gates nothing.
- **Not raised for the required phone (P7-B PR 03):** an older client that omits `customerPhone` or `phone` gets a 400 `VALIDATION_ERROR` with `details.field`, which its forms already show on that field, so `min_client_version` stays.
- **Raises owed:** the client version that stops calling `POST /orders` (P5 PR 13, [removed](#routes)): raise
  `min_client_version` to it on staging before the API deploys there. `0.6.0`, for the retired status route and `customerPhone` (P6 PR 5,
  [above](#patch-storesstoreidordersorderidstatus-removed-in-p6-pr-5)), when that release reaches an environment.
  The client of the release that ships pre-orders and the WhatsApp cart handoff (P7-B G5 and G6): the API takes an
  older open tab's checkout of a pre-order item as a pre-order (it finds the run from the items), but that tab never
  shows the pickup day, the cutoff or the cancel terms the customer is agreeing to, and knows nothing of handoffs. So
  raise `min_client_version` to that release's client version on staging, then on production, before its API deploys
  there.

## Headers and limits

| Item                   | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Source                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `X-Client-Version`     | sent by the client on every request (`client/package.json` version); logged as `clientVersion` on the access line (`none` when missing, or not `^\d+\.\d+\.\d+(-[\w.]+)?$` up to 32 chars)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `client/src/services/api.ts`, `server/src/middleware/clientVersion.ts` |
| `x-request-id`         | echoed on every response; a caller's value is kept if it matches `^[\w.-]{1,64}$`, else a new UUID                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `server/src/app.ts`                                                    |
| CORS                   | the allowed origins, `CLIENT_ORIGIN`, comma-separated (default `http://localhost:5173`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `server/src/app.ts`, `utils/env.ts`                                    |
| `x-powered-by`         | disabled                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `server/src/app.ts`                                                    |
| Security headers       | every response: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`; `Strict-Transport-Security: max-age=86400` only on a request that arrived over TLS (`req.secure`, honouring `X-Forwarded-Proto` through `trust proxy`). The web image's nginx adds the page's own headers ([DEPLOYMENT.md](DEPLOYMENT.md#web-image-headers))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `server/src/middleware/securityHeaders.ts`                             |
| Rate limits            | fixed windows of `RATE_LIMIT_WINDOW_MS` (default 60 s), counted per process: `RATE_LIMIT_IP_MAX` (600) requests on all of `/api`, per signed-in account when the request carries a valid token and per address otherwise (a forged or expired token counts against the address); `RATE_LIMIT_WRITE_MAX` (30) per signed-in user on every write route: each one whose **Code** line above names `writeLimiter` (orders and their status, `PATCH /me`, admin settings and flags, the admin brand and owner-invite writes, and every store, menu, stock, upload, modifier, hours, pause, team and brand write); `RATE_LIMIT_INVITE_ACCEPT_MAX` (10) per signed-in user on `POST /me/invites/accept` and `POST /me/brand-invites/accept`, counted together; `RATE_LIMIT_PICKUP_VERIFY_MAX` (30) per signed-in user on `POST /stores/:storeId/orders/verify-pickup` and `…/collect`, counted together; `RATE_LIMIT_REGISTER_MAX` (10) per address on `POST /auth/register`; `RATE_LIMIT_CLIENT_ERRORS_MAX` (30) per address on `POST /client-errors`; `RATE_LIMIT_WEBHOOK_MAX` (600) per address on `POST /webhooks/:provider`, ahead of the flood limiter; `RATE_LIMIT_COMPLAINT_MAX` (5) per signed-in user on `POST /orders/:id/complaints` and `POST /me/complaints`, counted together; `RATE_LIMIT_REVIEW_MAX` (10) per signed-in user on `POST /orders/:id/review`. Over the limit: 429 `RATE_LIMITED` with `Retry-After` (the seconds left in that key's window, matching `RateLimit`'s `reset`) and the draft-7 `RateLimit-Policy` / `RateLimit` headers; 0 turns a limit off. CORS preflights count against that limit too. The body repeats the wait as `details.retryAfterSeconds`. The 429 log line names the limiter (`limiter`: `flood`, `write`, `register`, `clientErrors`, `inviteAccept`, `pickupVerify`, `webhook`, `complaint`, `review`) and whether it counted an account or an address (`keyedBy`); neither is sent to the client. Only the first refusal per key per window logs at `warn`; the rest log at `debug`, so a client hammering the limit writes one line, not one per request. Per user, not per address, because campus Wi-Fi puts many customers behind one address ([CONFIGURATION.md](CONFIGURATION.md#deployment-settings), [ADR-009](adr/009-rate-limiting-token-buckets.md)) | `server/src/middleware/rateLimit.ts`, `utils/env.ts`                   |
| JSON body size         | 100 kB (`JSON_BODY_LIMIT_BYTES`); larger is 413, refused on the declared `Content-Length` before auth runs. The rest of the upload is read and thrown away first (at most 1 MB or 2 s, then cut), and the 413 goes out with `Connection: close`: closing with the upload unread made the OS reset the connection, and a client still sending could lose the 413 to the reset. `POST /webhooks/:provider` is exempt from this check and reads up to 256 KB raw (413 above), because its signature covers the exact bytes. The web image's nginx caps bodies at the same 100 kB with the same JSON envelope and drops a client silent mid-body for 15 s (`client_body_timeout`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `server/src/app.ts`                                                    |
| Lines per order        | site setting `max_lines_per_order`, default 30 (1–100, `PATCH /admin/settings`), counted before merging duplicates; enforced by `createCheckout` ("An order can have at most N items."); the schema's hard cap is 100 (`MAX_ITEM_LINES_HARD`). Through the settings cache, another instance may apply a new value up to 10 s late                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `order.service.ts`, `order.schema.ts`, `site_settings`                 |
| Quantity per item      | 1–`max_quantity_per_item` after merging duplicates (store setting, default 10, 1–50); one line is sanity-bounded at 50                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `order.schema.ts`, `order.service.ts`                                  |
| Customer order history | site setting, default 20 (1–200), editable at `PATCH /admin/settings`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `settings.service.ts`, `site_settings`                                 |
| Staff order list       | store setting, default 100 (1–500), editable at `PATCH /stores/:storeId/settings`: how many **finished** orders each store's board keeps; every active order always shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `settings.service.ts`, `site_settings`                                 |
| Name                   | 2–60 UTF-16 units (register); at most 60 UTF-16 units (`customerName`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `auth.schema.ts`, `order.schema.ts`                                    |
| Note                   | at most 200 UTF-16 units                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `order.schema.ts`                                                      |
| Password               | 6–72                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `auth.schema.ts`                                                       |
| Phone                  | optional `+` and 10–15 digits after stripping spaces, dashes, parentheses                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `common.ts`                                                            |

The client logs the `x-request-id` of a failed call so it can be matched to the server's log line. See
[LOGGING.md](LOGGING.md#request-ids).

## Caching

A stale copy must never mislead about stock, money or order status, so caching happens deliberately, at two layers.
The client's caching is [FRONTEND_STRUCTURE.md#caching](FRONTEND_STRUCTURE.md#caching); the policy behind both is
[CLAUDE.md](../CLAUDE.md) §2c.

### HTTP layer (every `/api` response)

`server/src/app.ts` sets these before `pino-http`, `cors` and `express.json()`, so a CORS preflight or a
malformed-JSON error response — neither of which reaches the router below — still carries them:

| Header          | Value           | Why                                                                                                                                       |
| --------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `Cache-Control` | `no-cache`      | the caller always revalidates before reusing a cached body; never a `max-age` — stock, the menu and order status can change at any moment |
| `Vary`          | `Authorization` | one account's cached response can never answer another account's request                                                                  |

Express's default ETag support turns this into a real saving: when the client sends back `If-None-Match` and the
body has not changed, the response is a bodiless `304 Not Modified` instead of the full JSON — on every poll
(customer 8 s, staff 4 s), on a metered connection.

A body of 1 KB or more is gzipped for a client that sends `Accept-Encoding: gzip` (`compression`, mounted on `/api`
right after these headers; it adds `Vary: Accept-Encoding`). A menu or staff board at its cap (500 items or orders)
is ~270 KB of JSON and about a tenth of that gzipped. The ETag is the uncompressed body's, so a poll's `304` is
unchanged (`caching.safe.test.ts`).

### Server read cache (`server/src/utils/cache.ts`)

The three `GET /api/stores` routes and the `site_settings` row (read by every `GET /api/orders`, by
`GET /api/admin/settings`, by `GET /api/config` and by the client version gate) are additionally held in an in-process cache, so concurrent requests during a cold cache
share one database round-trip instead of repeating it:

| Export                        | What                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cached<T>(key, ttlMs, load)` | `ttlMs` is a number or a function of the loaded value (the menu's, shorter while the trending slide is on); returns the cached value while younger than `ttlMs`; otherwise calls `load()` once and shares the pending promise between every concurrent miss, however long it takes — the `ttlMs` clock only starts once the load settles, so a slow load is never re-triggered mid-flight. A failed load is dropped, never cached |
| `invalidate(key?)`            | drops one key, or every key with no argument                                                                                                                                                                                                                                                                                                                                                                                      |
| `PUBLIC_READ_TTL_MS`          | the TTL used by the reads below: env `PUBLIC_READ_TTL_MS`, default 10000 ms (0 turns the cache off)                                                                                                                                                                                                                                                                                                                               |

| Cached endpoint                                                           | Key                    | Loader                                                                                                                                                                         | Invalidated by                                                                                                                                                                                        |
| ------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/stores`                                                         | `'stores:list'`        | `store.service.listStores` (every `ACTIVE` store; `area` filters in memory afterwards)                                                                                         | pause, resume, hours, profile, publish and unpublish, an admin's store move and an owner's delete (`invalidate('stores:list')`)                                                                       |
| `GET /api/stores/:storeRef`, `/menu` (the store)                          | `'store:<id>'`         | `store.service.getActiveStore`; the ref → id step is `'store_ref:<slug>'` (`resolveStoreRef`)                                                                                  | settings, pause, resume, hours, profile, publish and unpublish, an admin's store move, an owner's delete and a chain archive (its template) (`invalidate('store:<id>')`; `requireStore` reads it too) |
| `GET /api/stores/:storeRef/hours`, and the open state of every store read | `'store_hours:<id>'`   | `schedule.service.getSchedule` (the week and the exceptions; the list reads them in two paged queries; the menu's open fields are computed per read, outside `menu:<storeId>`) | the hours and exception writes (`storeHours.service`), with `store:<id>`, `stores:list` and the menu                                                                                                  |
| `GET /api/stores/:storeRef/menu`                                          | `'menu:<id>'`          | `menu.service.getStoreMenu` → `loadMenu` (the menu and its banner's source; TTL at most 60 s while the trending slide is on)                                                   | `menu.service.invalidateMenus(storeId)` from `order.service.createOrder` (in a `finally`), a cancel, the hours editor, every banner slide write and every pre-order write                             |
| `GET /api/stores/:storeRef/reviews` (the first page)                      | `'store_reviews:<id>'` | `review.service.listPublicReviews` (`PUBLISHED` only; later pages are read fresh)                                                                                              | `review.service.invalidateRatings(storeId)` on every review write that changed something (submit, report, moderate), with `store:<id>`, `stores:list` and `menu:<id>`                                 |
| `GET /api/stores` (`banner`)                                              | `'banner:platform'`    | `banner.service.platformBanner` (the platform's posted notices; dropped by every admin notice write)                                                                           |
| `GET /api/stores/:storeRef/display`                                       | `'store_display:<id>'` | `pickup.service.storeDisplayTokens`                                                                                                                                            | `pickup.service.invalidateStoreDisplay` from `order.service.updateOrderStatus` on any change (ready, collect, cancel)                                                                                 |
| `GET /api/orders`, `GET /api/admin/settings`, `GET /api/config`           | `'site_settings'`      | `settings.service.getSettings`                                                                                                                                                 | `settings.service.updateSettings` (`PATCH /api/admin/settings`), at once                                                                                                                              |
| `GET /api/config` (`features`), every `flags.service.isEnabled` call      | `'feature_flags'`      | `flags.service.getFlags` (every flag, rules parsed; evaluated per caller, never cached per caller)                                                                             | `flags.service.setFlag` (`PATCH /api/admin/flags/:key`), at once                                                                                                                                      |

`createCheckout`'s own open check reads the store uncached through `getStore()` (and the schedule uncached through `loadSchedule`) — a write
path never trusts a stale read of the data it is about to act on. Nothing user-specific (orders, profiles) is ever
put through `cached()`; the cache is per-process (see the `ponytail:` note in `cache.ts` for the multi-instance
ceiling — a shared cache such as Redis, or LISTEN/NOTIFY, is the upgrade if edits from a second API instance or the
Supabase dashboard ever need to show up faster than the TTL).

Tests: `server/test/unit/cache.safe.test.ts` (the cache primitive), `server/test/api/caching.safe.test.ts` (the HTTP
headers and the 304), `server/test/api/store-cache.test.ts` (the menu cache tracks a real order and its
cancellation), `server/test/api/admin.test.ts` (settings bounds, `requireAdmin`, and the cache invalidation on
save), `server/test/api/flags.test.ts` (a flip shows on the next evaluation after a cached read). See also
[TESTING.md](TESTING.md).
