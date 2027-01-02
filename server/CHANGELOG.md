# Changelog

All notable changes to the API server (`server/package.json`). Written by `npm run release` from `.changes/`.

## 0.15.0 — 2027-01-02

- The chat page shows photos and stickers customers send on WhatsApp, kept privately for that café's staff, and staff can send a photo with a caption. Cafés without a number of their own can be on KhaNha's shared WhatsApp number: customers pick the café there or arrive by its link, can switch café, and get order updates from it

## 0.14.0 — 2027-01-01

- My restaurants and the data for restaurant discovery: cuisine tags, a café's location and a popularity rank on the store list, favourite stores for each account, and their site settings (P12)
- The café's WhatsApp chats keep their whole history: the bot's replies and the choices a customer tapped are saved, and the chat list shows every chat, with its latest message, one page at a time
- WhatsApp: the greeting offers "Order here" as a button, and typing menu, order or food opens the menu when ordering in the chat is on

## 0.13.1 — 2026-12-31

- Dependency updates: minimatch 11.0.25 for a moderate denial-of-service advisory, the alpine 3.25 server image, and the current minor and patch releases of the client and server libraries

## 0.13.0 — 2026-12-28

- One person, one phone: signing up with, or changing to, a number another account has verified is refused (409 PHONE_TAKEN), as sending it a code already was.

## 0.12.0 — 2026-12-27

- Pre-orders on the server: checkout for a pickup run with its capacity and late-payment refunds, the cutoff sweep and pickup reminders, the prep list and moving the batch; stores can turn order notes off.
- Pre-orders go live: a customer cancels a pre-order free until its cutoff (or the pickup a move gave it); skipping a run cancels and refunds its orders, moving one moves them and tells each customer.
- WhatsApp "Review and pay" carries the chat's cart to the website: a one-time link opens it ready to pay, and the order page can link the chat in one tap when the account's proved phone is the chat's number.
- Your usuals: a customer's most-ordered items at a store, first on its menu (behind the usuals flag).
- Bulk menu import: POST /stores/:storeId/menu-items/import creates up to 100 items in one write.
- Ratings: POST /orders/:id/review writes a customer's review of a collected order (behind the reviews flag); the rating window is a site setting
- Checkout links to the refund and cancellation rules; the staff header's mark goes back to the store list and Manage links to the store's customer page; clearer refusal of Cashfree in production
- Analytics rollups: each cafe's days, items and hours are rebuilt from its orders, refunds and reviews
- Stores can record what dishes and add-ons cost and what they spend
- Reviews can be read: a café's stars on the store list, store page and menu, a dish's share of thumbs up, the published reviews list, a café's report of a review, an admin's decision on it, and a reminder to rate an order half an hour after pickup
- Admins can suspend, restore or archive a store with a reason, and open a read-only support view of its menu and board
- Closing P7-B fixes: handoff keeps a pre-order cart, register focuses the first invalid field, a broken store photo is hidden, the prep list groups its notes; a pre-order's cancel line names the day, a malformed WhatsApp cart link offers no Retry, and at large text the item photo scrolls out of the way of the pickup choices
- Pre-orders: changing only a run's cutoff no longer gives a free cancel; an abandoned checkout no longer keeps a run at its old times; the Manage order count shows only orders to cook
- Admins can edit a feature switch's rules: cafés, account types and a percentage, limited to what each switch can honour
- Journey test hooks on the order, board and manage flows; the seed keeps the staging journeys' own accounts
- Manage: a Costs tab for dish and add-on costs and the café's expenses
- Analytics read API: summary, dishes, hours, payouts, brand summary and a CSV export
- Rate a collected order; stars on store cards, liked share on dishes, the store's review list; an order's review carries the whole review, so a change starts from what was sent
- Reviews in Manage (report with a reason, filter by rating) and flagged reviews in the admin console; the managed review lists take a rating filter and name the café
- Owners delete a branch and archive a chain; admins archive ownerless chains
- A reclaimed account's old session writes no phone number, even when the reclaim lands mid-request
- A Send SMS hook call delivered again sends and counts no second code, and a refused code says to try tomorrow; a payment confirm answers the order's cancel offer
- Security scan fixes: a cap on a customer's unpaid checkouts (site setting), an authenticator enrolled within the last day no longer passes an owner's step-up (the emailed code is asked instead), staff no longer read unpaid checkouts by id, the erasure placeholder cannot be registered, an unconfigured payment webhook is 404, failed complaint photos count toward the cap, push saves are rate-limited and overflow devices deleted, the sign-in callback shows only its own messages, and a missing asset's 404 is never cached for a year.

## 0.11.0 — 2026-12-24

- The admin console: a hub and a page per section, site settings in groups, and an audit log; the admin audit read names each actor
- Low-priority /break findings: 44 px slide dots, polls stop on 403/404, honest order-page times, worded staff 409, bounded schedule exceptions, reclaim clears the squatter's contact number.
- Admin console follow-ups: a calmer Go live confirm, the hub and Complaints re-read the queue on arrival, Profile's contact rows and the retry button fit their card at large text; feature flags and site settings described in plain words
- Go-live: production accepts Razorpay with live keys; while checkouts take real money, only stores with the real_payments flag can check out.

## 0.10.1 — 2026-12-24

- The worker reads idle queues less often (5 s, 15 s for media, 60 s for accounts and the reconciler) and its health probe runs every minute, cutting hosted Supabase requests about fourfold

## 0.10.0 — 2026-12-24

- A menu item's category is optional when it is saved.
- An item saved without a category goes in the category Others, an ordinary category.
- Outside production, an admin can make any account (another admin included) a store's owner, manager or staff from /admin, with no invite.
- Paid checkout end to end (P5 PRs 07-13): customers pay through the payment provider (the fake one outside production) and the order is placed once the payment is confirmed; refunds, the webhook inbox and the refund job; POST /api/orders retires. Cancelling a paid order, by the customer or the store, now refunds what was paid in the same step.
- A phone number is required to sign up and to order, and can be changed on the profile
- The staff board lines up orders placed close together so alike dishes are cooked in one go, marked "Cook together", with a store setting for how close (0 turns it off).
- Admins can see every feature switch on the admin page and turn one on or off, with who changed it last.
- No cancellation fees, and an admin sets how long cancelling is free on the Standard policy: 1 minute by default, was 2.
- A customer can cancel their own order for the first minute (an admin sets how long), unless the café has started it.
- A public Policies page states the cancellation, refund and complaint rules, with the grievance officer and business details an admin sets
- Customers can report a problem with a collected order, or write to the grievance officer; the café or an admin answers, and an admin sets the window and the review limit
- A customer can add a photo to a complaint; it is private, and only the customer, the café's managers and an admin can open it
- Pre-orders in Manage: a store's managers set up order windows (items, cutoff, a set pickup time, once or weekly) and move or skip one pickup; admins set how many weeks ahead.
- Verify your email by code, change it by two codes, sign in with Google, and an optional verify-to-order gate
- WhatsApp order updates: each café's number, a signed webhook, linking a chat from an order or a store page, and order updates from the café's own number under a monthly cap
- The store banner: cafés post specials, holiday menus, news and offers that show at the top of their menu, alongside automatic slides (closing soon, pre-orders open, open late, trending, new); admins post notices over the store list.
- Dev tooling: vite 8.4.2 and minimatch 11.0.13 (security advisories), Node 24.24 or later 24.x.
- Acceptance: the store accepts or rejects a paid order (refunded in full), with a deadline that rejects it for them.
- Cancelling: the store cancels with a reason, the customer by the policy they paid under (also before acceptance), a kept fee is posted to the ledger; the policy editor.
- Self-service account deletion: DELETE /api/me and Delete account on Profile; profiles.deleted_at and delete_own_account().
- Deadlines and settlement: the café's promise and the late flag, the pickup window and expiry, the store's share settling at collection or expiry, the pickup reminder; the order page, board and settings show them
- Cashfree sandbox adapter (P4 step 5): checkout through Cashfree's test environment, refused in production
- WhatsApp in the chat: the bot on each café's number with the website first, My orders and Report a problem for a linked chat, Message the café into a staff inbox on the board or the café's own number, the café's wa.me link and QR code, and ordering by list messages (behind whatsapp_ordering)
- The payment reconciler: a third process that heals lost payment and refund signals every ten minutes and matches the provider's settlement report nightly, with admin routes for its exceptions and for retrying refunds in manual review
- Razorpay test-mode adapter beside Cashfree's: checkout through Razorpay's popup, dark
- The product is named KhaNha everywhere: titles, emails, logs, package and project names.
- Internal names use khanha: browser storage keys, image names and the compose environment variable.
- Phone numbers verified by a WhatsApp code: change or prove the phone from Profile (or at checkout behind verify_phone_to_order), every number kept with its country code (a country picker on sign-up, Profile and checkout; bare 10-digit numbers get +91), and the email code now checked by the server
- The reconciler posts the gateway fee of a payment the nightly match found unconfirmed, once it is confirmed, and closes that exception
- WhatsApp chat follow-ups: a staff reply or hand-back is refused once the customer has handed the chat over again, the café's 24-hour window runs from Meta's time for the message, a reply that may have reached the customer keeps the chat in the inbox, a message to a number the café no longer holds gets no answer, and complaints from the chat are rate-limited and never refused on their own retry
- Staging and production refuse a published local secret; each PR is assigned to its author
- The nightly settlement match catches up a day a fenced or missed tick left unmatched; a release waits for a healthy reconciler
- Security fixes from the pre-release scan: a reclaimed account loses what a squatter added, phone codes are bounded, idle sessions end, a WhatsApp link proves no phone, and complaint uploads, past exceptions and poison jobs are capped
- Pre-release /break fixes: a reclaim refuses the squatter's tokens at once, the cancel sheet sends what it showed, an abandoned checkout no longer blocks deletion, customer policy cancels wait for their flag, the reset code step survives a reload, unchanged polls keep their data

## 0.9.1 — 2026-12-14

- The bundled photos leave the client: store covers move to the media store with the menu photos, and the seed writes every photo to the bucket and fails without one.
- web-push 4 (ESM only): the push adapter imports it by name

## 0.9.0 — 2026-12-04

- Customers pay at the counter, and the app now says so: checkout reads Place order instead of Pay, the success and order pages say to pay at pickup instead of Paid, and staff see To collect on the card and Collect ₹N when they check a pickup code. The duplicate-order message no longer says Pay again.
- Staff and admin hosts get their own chrome (no cart, Profile button, staff tabs with Orders and Manage), /staff home as store tiles, a history-aware back arrow, store photos, a custom dropdown and hours editor, the board's sound switch remembered per device, and random three-digit pickup tokens with the QR check switched off.

## 0.8.1 — 2026-12-03

- No code change: a redeploy of 0.8.0, so the production host reloads its app secret (the Web Push keys and the pickup-code secret added after 0.8.0 shipped).

## 0.8.0 — 2026-12-03

- Checkout API: POST /api/checkout holds stock and starts a payment with the provider; POST /api/orders/:id/abandon; orders carry holdExpiresAt and payment
- The wait: stores estimate pickup time from their queue and six wait settings; POST /api/checkout/quote; items can take longer (prepOffsetMinutes); checkout shows the quote and managers set the wait
- Pickup tokens, the pickup code check at the counter, and the counter screen (P6.2)
- Notifications: an in-app inbox and Web Push for order updates (ready, new order, cancelled), opt-in per device
- P6 PR 4: staff commands (start, ready, cancel), the order detail with its timeline, the audited phone reveal, store-aware flags; the board in lanes with search, the detail sheet, Call and sound; the order page's timeline and receipt
- Staff: the old status route and the customer's phone in order payloads are retired (the board's commands and reveal-phone replace them; raise min_client_version to 0.6.0); one staff shell with a restaurant selector and Board and Manage tabs.
- Staff: the board keeps its café's settings on the device and waits rather than guessing when they cannot load; the features read answers 503 instead of turning features off; staff can pause online orders with a message customers see; the old /manage and /menu redirects are removed.

## 0.7.0 — 2026-12-02

- The order lifecycle gains the payment states (PENDING_PAYMENT, AWAITING_ACCEPTANCE, REJECTED, EXPIRED, ABANDONED) and one transition table; nothing writes them yet, and unpaid or abandoned orders are never listed.
- The double-entry ledger: post_journal, ledger_balances and ledger_integrity, read by no route yet; the demo reset also wipes the ledger and refuses a database not marked local or staging
- Cancellation policies: versioned per store (templates or custom rules under platform guardrails), PUT /api/stores/:storeId/cancellation-policy, the policy on the store and menu payloads, and the site setting maxCancellationFeePercent.
- Checkout holds in SQL: create_checkout, abandon_checkout, expire_holds every minute; site setting hold_ttl_seconds
- Operators close a dead letter with resolve_job_failure, replaying it first when asked.
- Dev tooling: cross-spawn 7.1.2 and minimatch 11.0.9 (security advisories reached through eslint).

## 0.6.0 — 2026-11-28

- A cancel, a menu reorder, a bulk availability switch and a template push take their items' locks in the order a placement does, so none of them can deadlock with an order into a 500; order events and audit rows are stamped when written, so they sort in the order they happened.
- Tests run faster: the env checks parse in-process (parseEnv) instead of spawning a process each, and the job runner's read timeout is an option tests can shorten; production behaviour is unchanged.
- The order transitions are exported so the state-machine suite can hold the service to its table; no behaviour change.
- A published store can no longer clear its weekly hours: an empty week there is 409 STORE_NOT_READY (missing hours), since a store with no hours read as open around the clock.
- Staff and managers can leave a store from their profile (DELETE /api/stores/:storeId/membership).

## 0.5.0 — 2026-11-23

- A payment gateway port and a fake provider for local, CI and staging
- Photo uploads to the bucket are tagged as originals, so an original that is never processed expires after a day.
- db:push:production targets the production Supabase project, now that it exists.
- Production's three hosts: the API allows a list of client origins, and the client sends each section to its own host (the apex for customers, staff. for the board and manage, admin. for admin)
- Platform admins can create a restaurant (brand with its template) and invite its owner by link: list, create, invite and revoke under /api/admin/brands
- An invited owner accepts at /join/owner and becomes the restaurant's owner, landing in /manage; platform admins cannot accept owner invites
- Admin tools need a second factor: an admin signs in, sets up an authenticator app once, and enters its code; without it every admin route answers MFA_REQUIRED
- Production logs, metrics and alarms: each container ships to CloudWatch, the API and the worker log a five-minute Process metrics line (requests, 5xx, p95, queue depth and age) that nine alarms read, and job log lines carry their request id

## 0.4.0 — 2026-11-22

- A payment gateway port and a fake provider for local, CI and staging
- Photo uploads to the bucket are tagged as originals, so an original that is never processed expires after a day.
- db:push:production targets the production Supabase project, now that it exists.

## 0.3.0 — 2026-11-19

- A payment gateway port and a fake provider for local, CI and staging

## 0.2.1 — 2026-11-15

- Update dependencies (Dependabot): Supabase, Express, pino, dotenv 18, lucide-react 1.x and the minor/patch groups.

## 0.2.0 — 2026-11-15

- P0 foundations: Node 24 pin, CI, versioning, health and version reporting, containers and the configuration registry.
- Rate limits per user and address (429 RATE_LIMITED), an idempotencyKey on order placement so a retried Pay never places twice, security headers on the API and the web image, a 500-item menu cap, a session-scoped checkout and sign-up draft that survives refresh and Back and is cleared on every sign-in and sign-out, a 409 IDEMPOTENCY_KEY_REUSED when a retried Pay carries a changed cart, an early 413 on oversized bodies, and layouts that hold at 200% text.
- Validation errors and EMAIL_TAKEN name the field at fault, and sign-up and checkout show the message on that field; a failed Pay scrolls its reason into view.
- The staff board always shows every active order; the staff list limit now caps finished orders only.
- The capped menu cuts in a stable order and logs a warning when the cap bites.
- A password of only spaces is refused.
- Outbox schema: domain events, event subscriptions, dead letters, the queue wrappers and a nightly event purge (pgmq, pg_cron).
- Queue wrappers for the worker (read, delete, retry, dead-letter, metrics) and the job_failures dead-letter table.
- 429 responses carry details { kind: 'rateLimit', retryAfterSeconds }, and a burst logs warn once per key per window; error details are one ErrorDetails union.
- Security: every known advisory fixed (zod 4, body-parser, qs, ip-address, vite, vitest, undici, minimatch); images with no fixable CVE: the web image on nginx 1.31 alpine-slim (34 MB, was 100), the API on plain Alpine with only the node binary (260 MB, was 309).
- Job runner: handlers, retries with backoff and jitter, dead letters, graceful abort; the q_notifications handler (no process runs it yet).
- The job worker: a second process (src/worker.ts) that consumes the queues, with GET /health on WORKER_HEALTH_PORT and a graceful stop; start.sh and compose run it.
- Order placement and every status change emit their domain event with the actor and request id; repeating a status change that already happened answers 200 instead of 409.
- An oversized upload is drained (at most 1 MB or 2 s) before its 413, so a client still sending gets the 413 instead of a connection reset.
- Audit log: every change to site settings, an order's status, a role or a menu item records who made it, from which request, in an append-only table.
- Admins can read the audit log: GET /api/admin/audit lists who changed what, newest first, filtered by entity, actor and time, one page at a time.
- Past orders keep the item photos and store name they were placed with, even after the menu or store changes.
- Browsers can report their errors to POST /api/client-errors, which logs each one as a scrubbed warning.
- Sign-ins left unused for the idle limit (7 days) are now signed out by the server too, so a copied session stops working on hosted projects; a signed-out session's remaining access token is refused as well.
- Admins can switch features on and off, for chosen stores, roles or a share of users, and each switch is recorded with who made it.
- Admins can set the share of visits that report app errors (Error reporting %), and the app reads it from its configuration.
- GET /api/config now lists the client-visible feature flags under features, and stays up with no features if the flags cannot be read.
- Prices and totals are stored in paise behind the API, which still sends whole rupees, and every order line is priced by the database. An order whose price changed after it was charged is refused with 409 `PRICE_CHANGED`, and the checkout then shows the new price before the next Pay.
- The client-error report bounds live in the shared limits, so the browser reporter and the API cannot drift apart.
- A cancelled order gives back only the stock it took, and an account made outside the API gets a profile within the API's name and phone bounds.
- A deeply nested body, a lone UTF-16 surrogate or an invisible-only name is a 400 instead of a 500 or a blank name, text limits count UTF-16 units on both sides, and the client-error scrub catches percent-encoded tokens, passwords and unusual email addresses.
- Drop the whole-rupee money columns; amounts are stored in paise only
- Checkout refuses a cart that shows an old price (PRICE_CHANGED) instead of charging the new one; an order is refused when its item is switched off or its store closes while it is placed; a menu item can no longer cost ₹0.
- Request logs record the path only, and the error scrub catches phone numbers written with slashes or spaced dashes
- Install with pnpm 12 instead of npm; the images build with it through corepack.
- Messages and comments name pnpm instead of npm.
- Brands, and stores gain a slug, brand, area and address; the seed builds two brands and three stores. An order refuses another store's item (ITEM_NOT_FOUND).
- Public store reads: GET /api/stores, /api/stores/:storeRef and its menu, each cached per store.
- Store memberships and the capability map: requireStore, and /api/auth/me lists the caller's memberships and owned brands.
- Store-scoped order routes; staff see and move only their stores' orders
- Per-store settings: order line cap, low-stock threshold, staff list limit, last-order cutoff
- Store audit trail: GET /api/stores/:storeId/audit
- Opening hours: the open state, the hours read and STORE_CLOSED naming the next opening
- Opening hours: the store_hours and store_schedule_exceptions tables and the open-state rule (served from PR 06b)
- Team: store invites table, members list, invite, revoke and remove routes
- Team: accept a store invite (POST /api/me/invites/accept)
- Opening hours: editing
- Pause and resume a store
- Multi-store contract: legacy single-store routes and the STAFF profile role removed
- Each brand keeps a never-public template store; new branches are copies of it, with lineage
- Menu editor API: list, create, edit and archive a store's items, with diet and a nullable photo; menu.changed on every menu write.
- Owners open branches: list their brands, open a draft branch from the template, edit a store's profile, and publish or unpublish it once it has an address, hours and an available item.
- Menu editors switch many items on or off at once and reorder the whole menu.
- Stock changes by hand keep a trail of who, when and why, and a store can let its staff edit stock or not.
- GET /stores/:storeId/stock for the stock screen, and each membership in /auth/me says whether the store lets staff change stock; the demo seed clears hand-made stock changes.
- POST /brands/:brandId/template/push: the brand's owner sends chosen fields of chosen template items to chosen branches.
- GET /stores/:storeId/manage and /manage/hours: the manage screen reads a store at any status, with its go-live checklist.
- Owners push a template item's price, name or other fields to chosen branches from the template's menu, with a preview of each branch's change.
- Photo uploads for the menu (P3.3): start an upload, send the bytes (a local folder in development), complete it; media.uploaded for the image pipeline.
- Supabase CLI 3.1.0 for the local stack and the generated types.
- Photos go straight to an S3 bucket with a presigned form (RustFS locally and in CI); nginx proxies /media and the CSP allows the upload origin.
- The worker turns each uploaded photo into WebP variants (q_media, sharp) and marks the upload processed or failed.
- An item takes an uploaded photo (imageUploadId) and offers its sizes (imageSrcSet); a nightly sweep removes abandoned uploads and unused variants.
- migrate:media moves the bundled menu photos to the media store; the seed uses it.
- Modifier groups and options: the schema, the pricing rules, and the public menu's modifierGroups (behind the modifiers flag).
- Orders take options per line (modifierOptionIds), priced by the same rules in the API and place_order; order lines carry their options.
- db:push uses --remote and names its environment; auth config uses the CLI's current keys.
- Template copies carry modifier groups; the push takes a modifiers field.
- Modifier editing API: groups with their options, archive, and an item's groups.
- Orders show each line's options (the kitchen card at full size), and Order Again re-adds them.
- Supabase CLI: drop the deprecated --local flag (local is the default).
- A site admin no longer holds team powers (it could make itself staff or a manager of any store); order ids are matched case-insensitively.
- Cart stays in step across tabs; stock change with no answer is re-checked, never retried; checkout flags a line whose options changed; owners open their branch's board; clearer required-choice copy.
- At most 500 live items per store, enforced by the database (409 MENU_FULL); a store already past it keeps the 500 its customers see.
- A production API or worker refuses to start without an https CLIENT_ORIGIN, GIT_COMMIT and TRUST_PROXY_HOPS of at least 1.
- API responses of 1 KB or more are gzipped.

## 0.1.0 — 2026-09-25

- First version (V0).
