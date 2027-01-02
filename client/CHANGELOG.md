# Changelog

All notable changes to the client (`client/package.json`). Written by `npm run release` from `.changes/`.

## 0.13.0 — 2027-01-02

- Cuisine tags and the café's location in Manage, and search on the home page (P12)
- Admin console: the section list on the left scrolls on its own on a desktop, so its lower sections are reachable without scrolling the page
- The café's WhatsApp chats have their own page: every customer's chat with its history, switching between customers, a clear notice when a chat cannot be answered
- The chat page shows photos and stickers customers send on WhatsApp, kept privately for that café's staff, and staff can send a photo with a caption. Cafés without a number of their own can be on KhaNha's shared WhatsApp number: customers pick the café there or arrive by its link, can switch café, and get order updates from it

## 0.12.0 — 2027-01-01

- My restaurants and the data for restaurant discovery: cuisine tags, a café's location and a popularity rank on the store list, favourite stores for each account, and their site settings (P12)
- The café's WhatsApp chats keep their whole history: the bot's replies and the choices a customer tapped are saved, and the chat list shows every chat, with its latest message, one page at a time

## 0.11.1 — 2026-12-31

- Dependency updates: minimatch 11.0.25 for a moderate denial-of-service advisory, the alpine 3.25 server image, and the current minor and patch releases of the client and server libraries

## 0.11.0 — 2026-12-27

- Pre-orders on the server: checkout for a pickup run with its capacity and late-payment refunds, the cutoff sweep and pickup reminders, the prep list and moving the batch; stores can turn order notes off.
- Pre-orders: customers order ahead for a pickup window, see when to collect it on the menu, cart, checkout and order, and the café's board gets a pre-order lane with a printable prep list at the cutoff.
- Pre-orders go live: a customer cancels a pre-order free until its cutoff (or the pickup a move gave it); skipping a run cancels and refunds its orders, moving one moves them and tells each customer.
- WhatsApp "Review and pay" carries the chat's cart to the website: a one-time link opens it ready to pay, and the order page can link the chat in one tap when the account's proved phone is the chat's number.
- Your usuals: a customer's most-ordered items at a store, first on its menu (behind the usuals flag).
- Import a menu from a CSV file on the Menu tab, with a preview of bad rows and a template.
- Ratings: POST /orders/:id/review writes a customer's review of a collected order (behind the reviews flag); the rating window is a site setting
- Checkout links to the refund and cancellation rules; the staff header's mark goes back to the store list and Manage links to the store's customer page; clearer refusal of Cashfree in production
- Stores can record what dishes and add-ons cost and what they spend
- Reviews can be read: a café's stars on the store list, store page and menu, a dish's share of thumbs up, the published reviews list, a café's report of a review, an admin's decision on it, and a reminder to rate an order half an hour after pickup
- Admins can suspend, restore or archive a store with a reason, and open a read-only support view of its menu and board
- Closing P7-B fixes: handoff keeps a pre-order cart, register focuses the first invalid field, a broken store photo is hidden, the prep list groups its notes; a pre-order's cancel line names the day, a malformed WhatsApp cart link offers no Retry, and at large text the item photo scrolls out of the way of the pickup choices
- Admins can edit a feature switch's rules: cafés, account types and a percentage, limited to what each switch can honour
- Journey test hooks on the order, board and manage flows; the seed keeps the staging journeys' own accounts
- Manage: a Costs tab for dish and add-on costs and the café's expenses
- Analytics read API: summary, dishes, hours, payouts, brand summary and a CSV export
- Rate a collected order; stars on store cards, liked share on dishes, the store's review list; an order's review carries the whole review, so a change starts from what was sent
- Reviews in Manage (report with a reason, filter by rating) and flagged reviews in the admin console; the managed review lists take a rating filter and name the café
- Owners delete a branch and archive a chain; admins archive ownerless chains
- Order again keeps the other store's cart when none of the order's items can be added
- A store photo that fails to load no longer shows a broken-image box on the store card
- A Send SMS hook call delivered again sends and counts no second code, and a refused code says to try tomorrow; a payment confirm answers the order's cancel offer
- Security scan fixes: a cap on a customer's unpaid checkouts (site setting), an authenticator enrolled within the last day no longer passes an owner's step-up (the emailed code is asked instead), staff no longer read unpaid checkouts by id, the erasure placeholder cannot be registered, an unconfigured payment webhook is 404, failed complaint photos count toward the cap, push saves are rate-limited and overflow devices deleted, the sign-in callback shows only its own messages, and a missing asset's 404 is never cached for a year.

## 0.10.0 — 2026-12-24

- The admin console: a hub and a page per section, site settings in groups, and an audit log; the admin audit read names each actor
- Store page: How it works says customers pay online, not when they collect.
- Low-priority /break findings: 44 px slide dots, polls stop on 403/404, honest order-page times, worded staff 409, bounded schedule exceptions, reclaim clears the squatter's contact number.
- Admin console follow-ups: a calmer Go live confirm, the hub and Complaints re-read the queue on arrival, Profile's contact rows and the retry button fit their card at large text; feature flags and site settings described in plain words

## 0.9.1 — 2026-12-24

- Food photos that fail to load are retried and never show a broken image

## 0.9.0 — 2026-12-24

- A menu item's category is optional when it is saved.
- An item saved without a category goes in the category Others, an ordinary category.
- Signing up is easy to find from the sign-in page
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
- Customers report a problem with a photo; managers and admins answer complaints
- Forgot password: an emailed code and a new password, from the sign-in page.
- Pre-orders in Manage: a store's managers set up order windows (items, cutoff, a set pickup time, once or weekly) and move or skip one pickup; admins set how many weeks ahead.
- Verify your email by code, change it by two codes, sign in with Google, and an optional verify-to-order gate
- WhatsApp order updates: each café's number, a signed webhook, linking a chat from an order or a store page, and order updates from the café's own number under a monthly cap
- The store banner: cafés post specials, holiday menus, news and offers that show at the top of their menu, alongside automatic slides (closing soon, pre-orders open, open late, trending, new); admins post notices over the store list.
- Dev tooling: vite 8.4.2 and minimatch 11.0.13 (security advisories), Node 24.24 or later 24.x.
- Acceptance: the store accepts or rejects a paid order (refunded in full), with a deadline that rejects it for them.
- Cancelling: the store cancels with a reason, the customer by the policy they paid under (also before acceptance), a kept fee is posted to the ledger; the policy editor.
- Terms of use and Privacy policy pages (/legal/terms, /legal/privacy), linked from sign-up, Profile, Policies and the public page footer; /legal/refunds and /legal/contact lead to /policies.
- Self-service account deletion: DELETE /api/me and Delete account on Profile; profiles.deleted_at and delete_own_account().
- Deadlines and settlement: the café's promise and the late flag, the pickup window and expiry, the store's share settling at collection or expiry, the pickup reminder; the order page, board and settings show them
- Platform notices: admins post the notices shown over the store list
- Cashfree sandbox adapter (P4 step 5): checkout through Cashfree's test environment, refused in production
- WhatsApp in the chat: the bot on each café's number with the website first, My orders and Report a problem for a linked chat, Message the café into a staff inbox on the board or the café's own number, the café's wa.me link and QR code, and ordering by list messages (behind whatsapp_ordering)
- Razorpay test-mode adapter beside Cashfree's: checkout through Razorpay's popup, dark
- The product is named KhaNha everywhere: titles, emails, logs, package and project names.
- Internal names use khanha: browser storage keys, image names and the compose environment variable.
- Phone numbers verified by a WhatsApp code: change or prove the phone from Profile (or at checkout behind verify_phone_to_order), every number kept with its country code (a country picker on sign-up, Profile and checkout; bare 10-digit numbers get +91), and the email code now checked by the server
- WhatsApp chat follow-ups: a staff reply or hand-back is refused once the customer has handed the chat over again, the café's 24-hour window runs from Meta's time for the message, a reply that may have reached the customer keeps the chat in the inbox, a message to a number the café no longer holds gets no answer, and complaints from the chat are rate-limited and never refused on their own retry
- Faster on a slow phone network: photos 400w first then sharper in the background, the landing data starts before the app's code, settings in the page, self-hosted font, smaller sign-in chunk, polls back off
- Forgot password asks for the code first and the new password after it is proved
- Pre-release /break fixes: a reclaim refuses the squatter's tokens at once, the cancel sheet sends what it showed, an abandoned checkout no longer blocks deletion, customer policy cancels wait for their flag, the reset code step survives a reload, unchanged polls keep their data

## 0.8.1 — 2026-12-14

- A reload right after placing an order lands on the order; a lost Pay can be retried even when the item now reads sold out; invite errors link home; no vibration errors before a tap; a finished order history stops polling; owner pages fit large text.
- The bundled photos leave the client: store covers move to the media store with the menu photos, and the seed writes every photo to the bucket and fails without one.
- The app recovers from a network switch by itself: a failed download of its code or a page reloads once (else Try again), and a first read cut off is tried again.
- Network-switch recovery, after review: a stalled boot.js still offers Try again, a reconnect never cancels a navigation, and overlapping reconnect reads can no longer show an older result.

## 0.8.0 — 2026-12-13

- Staff board and Manage can be switched to Hindi from the staff header, and the choice is remembered on the device.
- The web app's Content-Security-Policy is enforcing instead of report-only, after staging and production showed no violation.
- Staff screens: an error already on screen follows a language switch, two sentences read naturally in Hindi, and a reload is offered when the Hindi chunk cannot load.

## 0.7.1 — 2026-12-04

- A store page shows the pitch's line alone, so View Menu is above the fold on a small phone; the store list starts below the pitch, so its first area heading can be read.

## 0.7.0 — 2026-12-04

- Customers pay at the counter, and the app now says so: checkout reads Place order instead of Pay, the success and order pages say to pay at pickup instead of Paid, and staff see To collect on the card and Collect ₹N when they check a pickup code. The duplicate-order message no longer says Pay again.
- Invite links open on the right host: an owner link made on the admin site now points at the staff site, where the owner signs in, instead of opening on the admin site and redirecting.
- Staff and admin hosts get their own chrome (no cart, Profile button, staff tabs with Orders and Manage), /staff home as store tiles, a history-aware back arrow, store photos, a custom dropdown and hours editor, the board's sound switch remembered per device, and random three-digit pickup tokens with the QR check switched off.
- Smaller staff board cards (status beside the token, action and Cancel on one row); no browser autofill in search and category fields; a pointer cursor on every button.

## 0.6.1 — 2026-12-03

- The admin host no longer loads a blank page for an account that is not an admin: it shows Page not found instead of bouncing between /admin and /.

## 0.6.0 — 2026-12-03

- Checkout API: POST /api/checkout holds stock and starts a payment with the provider; POST /api/orders/:id/abandon; orders carry holdExpiresAt and payment
- The wait: stores estimate pickup time from their queue and six wait settings; POST /api/checkout/quote; items can take longer (prepOffsetMinutes); checkout shows the quote and managers set the wait
- Pickup tokens, the pickup code check at the counter, and the counter screen (P6.2)
- Notifications: an in-app inbox and Web Push for order updates (ready, new order, cancelled), opt-in per device
- P6 PR 4: staff commands (start, ready, cancel), the order detail with its timeline, the audited phone reveal, store-aware flags; the board in lanes with search, the detail sheet, Call and sound; the order page's timeline and receipt
- Staff: the old status route and the customer's phone in order payloads are retired (the board's commands and reveal-phone replace them; raise min_client_version to 0.6.0); one staff shell with a restaurant selector and Board and Manage tabs.
- Staff: the board keeps its café's settings on the device and waits rather than guessing when they cannot load; the features read answers 503 instead of turning features off; staff can pause online orders with a message customers see; the old /manage and /menu redirects are removed.

## 0.5.0 — 2026-12-02

- The order lifecycle gains the payment states (PENDING_PAYMENT, AWAITING_ACCEPTANCE, REJECTED, EXPIRED, ABANDONED) and one transition table; nothing writes them yet, and unpaid or abandoned orders are never listed.
- Cancellation policies: versioned per store (templates or custom rules under platform guardrails), PUT /api/stores/:storeId/cancellation-policy, the policy on the store and menu payloads, and the site setting maxCancellationFeePercent.
- Checkout holds in SQL: create_checkout, abandon_checkout, expire_holds every minute; site setting hold_ttl_seconds
- Dev tooling: cross-spawn 7.1.2 and minimatch 11.0.9 (security advisories reached through eslint).

## 0.4.0 — 2026-11-28

- A reply that is not the API's (a captive portal's sign-in page) shows the unreachable state with its retry instead of crashing the screen.
- The admin sign-in's QR code scans in dark mode too (a white quiet zone, larger), and its key is shown in groups of four with a Copy button.
- Staff and managers can leave a store from their profile (DELETE /api/stores/:storeId/membership).
- A cart action that changes nothing no longer writes the cart over a newer one another tab saved.

## 0.3.0 — 2026-11-23

- Upgrade to React 19.
- Each menu card's Add button names its item for screen readers and voice control.
- Keyboard focus moves to the admin settings confirmation in the same commit as a save, never resting on the page body in between
- Production's three hosts: the API allows a list of client origins, and the client sends each section to its own host (the apex for customers, staff. for the board and manage, admin. for admin)
- An invited owner accepts at /join/owner and becomes the restaurant's owner, landing in /manage; platform admins cannot accept owner invites
- Admins onboard restaurants from /admin: create a restaurant, share its owner invite link, see owners and open invites
- Admin tools need a second factor: an admin signs in, sets up an authenticator app once, and enters its code; without it every admin route answers MFA_REQUIRED
- Sign-in edge cases: a second-factor check that answers after the screen gave up still counts when the session reached aal2; a profile read from before a sign-out can no longer restore the old account; an invite failure from an earlier account is ignored

## 0.2.3 — 2026-11-22

- Upgrade to React 19.
- Each menu card's Add button names its item for screen readers and voice control.

## 0.2.2 — 2026-11-19

- Upgrade to React 19.
- Each menu card's Add button names its item for screen readers and voice control.

## 0.2.1 — 2026-11-15

- Update dependencies (Dependabot): Supabase, Express, pino, dotenv 18, lucide-react 1.x and the minor/patch groups.

## 0.2.0 — 2026-11-15

- P0 foundations: Node 24 pin, CI, versioning, health and version reporting, containers and the configuration registry.
- Rate limits per user and address (429 RATE_LIMITED), an idempotencyKey on order placement so a retried Pay never places twice, security headers on the API and the web image, a 500-item menu cap, a session-scoped checkout and sign-up draft that survives refresh and Back and is cleared on every sign-in and sign-out, a 409 IDEMPOTENCY_KEY_REUSED when a retried Pay carries a changed cart, an early 413 on oversized bodies, and layouts that hold at 200% text.
- A design system (DESIGN.md, type, radius, focus and shadow tokens, IconButton, cards and ghost buttons from their atoms), page titles and focus that moves with navigation, an empty-menu state, a Saved confirmation on the admin page, sign-in and sign-up that keep the way back to checkout, and a status dot that uses the app's one soft pulse.
- Validation errors and EMAIL_TAKEN name the field at fault, and sign-up and checkout show the message on that field; a failed Pay scrolls its reason into view.
- Installable: a web manifest and app icons, a page description and link-preview tags, a crawl policy, a still loading frame before the app downloads, and a message when JavaScript is off.
- Dark mode that follows the device, with every text pairing at WCAG AA in both schemes, and readable step numbers on the home page.
- The staff board always shows every active order; the staff list limit now caps finished orders only.
- A password of only spaces is refused.
- 429 responses carry details { kind: 'rateLimit', retryAfterSeconds }, and a burst logs warn once per key per window; error details are one ErrorDetails union.
- Security: every known advisory fixed (zod 4, body-parser, qs, ip-address, vite, vitest, undici, minimatch); images with no fixable CVE: the web image on nginx 1.31 alpine-slim (34 MB, was 100), the API on plain Alpine with only the node binary (260 MB, was 309).
- A press on Pay, Sign in or Create account right after a field error is no longer lost: a field's error now clears as it is fixed, not when the press moves focus off it.
- Admins can switch features on and off, for chosen stores, roles or a share of users, and each switch is recorded with who made it.
- Admins can set the share of visits that report app errors (Error reporting %), and the app reads it from its configuration.
- Prices and totals are stored in paise behind the API, which still sends whole rupees, and every order line is priced by the database. An order whose price changed after it was charged is refused with 409 `PRICE_CHANGED`, and the checkout then shows the new price before the next Pay.
- Checkout: after a price change, Pay stays off until the new price has loaded, and a failed load offers a retry instead of the refused amount.
- Report browser crashes safely and show a reload screen for page and app errors.
- A deeply nested body, a lone UTF-16 surrogate or an invisible-only name is a 400 instead of a 500 or a blank name, text limits count UTF-16 units on both sides, and the client-error scrub catches percent-encoded tokens, passwords and unusual email addresses.
- Full browser storage no longer breaks the menu or sign-in, a missing order's success page says it was not found (and no longer celebrates while it loads), the menu stays usable on a phone on its side at large text, and the bottom nav no longer flips layout when an upright phone's keyboard opens.
- Checkout refuses a cart that shows an old price (PRICE_CHANGED) instead of charging the new one; an order is refused when its item is switched off or its store closes while it is placed; a menu item can no longer cost ₹0.
- Recover from a cached malformed response, a failed sign-in chunk and a fast phone clock; isolate customer text on order cards.
- Request logs record the path only, and the error scrub catches phone numbers written with slashes or spaced dashes
- Install with pnpm 12 instead of npm; the images build with it through corepack.
- Brands, and stores gain a slug, brand, area and address; the seed builds two brands and three stores. An order refuses another store's item (ITEM_NOT_FOUND).
- Store memberships and the capability map: requireStore, and /api/auth/me lists the caller's memberships and owned brands.
- Store-scoped order routes; staff see and move only their stores' orders
- Per-store settings: order line cap, low-stock threshold, staff list limit, last-order cutoff
- Cart limits come from the store's menu rules
- Opening hours: the open state, the hours read and STORE_CLOSED naming the next opening
- Store list and store pages
- One cart per store
- Pause and resume a store
- Manage area: store picker and shell
- Staff board per store, pause control
- Manage: settings, team and joining by invite
- Manage: opening hours editor
- Joining a store's team from an invite link
- Store staff see the Staff dashboard link by membership; the single-store store hook is gone
- Sign-in returns staff to an invite link; hours, switcher and pause control fixes for large text and keyboards
- Menu editor API: list, create, edit and archive a store's items, with diet and a nullable photo; menu.changed on every menu write.
- Owners open branches: list their brands, open a draft branch from the template, edit a store's profile, and publish or unpublish it once it has an address, hours and an available item.
- Managers and owners edit the menu from /manage: search, switch items on or off, reorder, mark a category sold out, add and edit items.
- Stock changes by hand keep a trail of who, when and why, and a store can let its staff edit stock or not.
- Stock screen in /manage and a Stock view on the staff board: count up or down, set, mark sold out, see an item's history; a switch for whether staff may change stock.
- Owners see their brand template and draft branches in /manage, and open a new branch there; a draft branch can be managed before it is published.
- Owners publish a branch from /manage once its checklist passes (address, hours, an orderable item), and unpublish it; owners and managers edit a store's profile.
- Owners push a template item's price, name or other fields to chosen branches from the template's menu, with a preview of each branch's change.
- Photo uploads for the menu (P3.3): start an upload, send the bytes (a local folder in development), complete it; media.uploaded for the image pipeline.
- Photos go straight to an S3 bucket with a presigned form (RustFS locally and in CI); nginx proxies /media and the CSP allows the upload origin.
- An item takes an uploaded photo (imageUploadId) and offers its sizes (imageSrcSet); a nightly sweep removes abandoned uploads and unused variants.
- Managers add a photo to a menu item; menus offer an uploaded photo's sizes.
- Modifier groups and options: the schema, the pricing rules, and the public menu's modifierGroups (behind the modifiers flag).
- Orders take options per line (modifierOptionIds), priced by the same rules in the API and place_order; order lines carry their options.
- The cart keeps one line per item and choice of options, sharing the item's limit (cart version 3).
- Items with choices: the option picker, Customisable on the menu, and options on cart and checkout lines.
- Orders show each line's options (the kitchen card at full size), and Order Again re-adds them.
- Managers edit a store's choices (modifier groups) and give them to items.
- An old cart line of an item that now has a required choice reprices with that choice's default, as the server charges.
- A site admin no longer holds team powers (it could make itself staff or a manager of any store); order ids are matched case-insensitively.
- Cart stays in step across tabs; stock change with no answer is re-checked, never retried; checkout flags a line whose options changed; owners open their branch's board; clearer required-choice copy.
- Android Back closes an open sheet instead of leaving the page; manage forms ask before a reload drops unsaved edits.
- Store list, menu editor, profile and cart bar keep their labels at 200% text; long menus and boards skip rendering off-screen cards.
- Menu cards skip rendering in groups that WebKit can scroll; the cart bar stays one line at large text; Back-to-close works in development.
- Long menus and staff boards mount their cards only as they near the screen.
- The staff board re-renders only the order cards that changed on each poll.

## 0.1.0 — 2026-09-25

- First version (V0).
