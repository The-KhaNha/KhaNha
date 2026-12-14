# P7-B — Requested changes: implementation plan

The PR-by-PR plan for [ROADMAP.md P7-B](ROADMAP.md#p7-b-requested-changes-added-14-december-2026): eight changes
the user asked for on 14 December 2026 (an optional menu category, a required phone number, WhatsApp, a store
banner, pre-orders, a sign-up that is easy to find, the order policies, and a prep order that groups alike dishes).
The roadmap says what each builds and why; this file says in which order, in which pull requests, with which
files, tests, docs and checks, and where P7-B builds something different from the roadmap's text (each with its
reason and what picks it up). When a PR merges, tick its box here and collapse its section to a sentence and links
([docs/README.md](../docs/README.md)).

> **Status: planned, not started** (15 December 2026). The user decided the plan's shape the same day
> ([Decisions](#decisions)):
>
> - **P7-B is built before the rest of P7.** So nothing here may lean on
>   [P7's plan](P7_INSIGHTS_AND_ENGAGEMENT.md): there are no analytics rollups, no reviews and no admin console
>   yet. [What P7-B hands to P7](#what-p7-b-hands-to-p7) lists what that plan must then take into account.
> - **It runs beside P5, not after it.** P5 resumed on 14 December 2026 (its PRs 07–13, the paid path, are in
>   progress and none is merged). Of the 30 PRs here, four name a P5 PR they wait for (11, 12, 14b and 26; 13 and
>   14 follow 11) and the other 24 need nothing from P5 ([Build order](#build-order)). Four pieces need a P5 PR
>   that is further away and are written as an outline ([Waits for P5](#waits-for-p5-as-an-outline)).
> - **The phone number is not optional, anywhere.** No production account exists yet, so the column itself becomes
>   `not null` (PR 03b). It is checked for shape now; a one-time code by SMS is
>   [planned for later](#later-a-one-time-code-by-sms-as-an-outline).
> - **No cancellation fee.** A customer who may still cancel gets everything back; the Standard policy ends
>   self-cancel at acceptance or two minutes after paying.
> - **A complaint may carry a photo**, kept private (PR 07b).
> - **Pre-orders go live the day a customer can cancel one.** `order_windows` stays off until PR 14b, which turns
>   it on itself.
> - **Every flag turns itself on** in the PR that finishes its feature, and an admin can switch any of them off
>   and on again from the admin page (PR 04b).
> - **WhatsApp:** a number per café; the website is the way to order, with a plain list-message order in the chat
>   behind it; "Message the café" is an inbox on the staff board, the café's own WhatsApp number, or both;
>   English first.
> - **WhatsApp has the longest lead**: Meta's business verification, the templates and each café's number are the
>   user's and start now ([User steps](#user-steps-cannot-be-done-from-the-repository)).

## How the team works P7-B

The standing rules apply (CLAUDE.md §13–§21, `.claude/rules/workflow.md` §21): PR titles
`P7-B PR <NN> — <title>`, work branches `feat/p7b-<NN>-<slug>` from a fresh `origin/dev`, the size limit of 70
changed files or 5000 changed lines, `/before-write` before anything new, the §13 gate in every package touched,
`/post-change` for a major change, a change intent, and the owning docs in the same PR.

- **Who merges** is the table in workflow.md §21: the agent merges a work PR once `ci-ok` is green and CodeRabbit
  is clear, except the PRs the [build order](#build-order) marks "user" (checkout, a refund rule, a customer's
  upload and the bucket's policy, a provider's secrets, or linking an identity).
- **Who implements** is CLAUDE.md §17: the main agent takes every PR that adds a capability, touches checkout,
  moves an order, or handles a webhook or a secret; a `sonnet` implementer may take a client PR over finished
  endpoints, and PR 01.
- **Sharing `dev` with P5.** Both phases merge into `dev` and both change `Checkout.tsx`, `create_checkout` and
  the order DTO.
  - One schema-changing PR is in flight **across both phases**. `check:migrations` refuses a migration that sorts
    before the newest one on `dev`, so a P7-B migration is stamped when its PR is about to open, and re-stamped if
    P5 merged one meanwhile.
  - Whichever PR merges second merges `origin/dev` into its branch first (the standing permission in CLAUDE.md
    §12).
  - `create_checkout` and `confirm_payment` are re-created by exactly one PR here (PR 11), from the body on
    `dev` at that moment.
- **Every store route ships `testStoreIsolation`**, and every user-specific read ships the test that a second
  account gets none of the first one's rows.
- **Every new cached read ships its invalidation and the test that fails without it** (CLAUDE.md §2c). Complaints,
  chats, a customer's pre-orders and everything about WhatsApp are never cached.
- **Hindi.** Every new text under `/staff` (the Complaints, Pre-orders and Banner tabs, the Pre-orders lane, the
  WhatsApp inbox, the "cook together" label) goes through `t()` with its Hindi in `client/src/i18n/hi.ts`;
  `i18n/coverage.test.ts` fails otherwise ([ADR-012](../docs/adr/012-staff-section-in-hindi.md)). Customer screens
  and `/admin` stay in English until P14.
- **Budgets.** Each new Manage tab, the inbox and `/policies` are lazy chunks; the banner is above the fold on the
  menu, so its PR is measured by `perf-auditor` against `client/perf-budget.json`.
- **Phone numbers, WhatsApp ids and message texts are never logged** (CLAUDE.md §19). Each PR that handles one
  adds its field to `REDACT_PATHS` and a case to `logging.safe.test.ts`.

## Where P7-B starts

Read from `dev` on 15 December 2026 (`ab2aff9`), and from the P5 plan for what its open PRs change.

| Area             | Today                                                                                                                                                                                                                | P7-B                                                                                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Menu category    | `menu_items.category` and `order_items.category` are `not null`; `createMenuItemSchema` requires it; `groupByCategory` (`menu.service.ts`) builds the menu; 17 client files read it                                  | Optional; uncategorised items last, in one group                                                                                           |
| Phone            | `phoneField` (`schemas/common.ts`) is optional in `registerSchema`, the order's `customerPhone` and a store's `contactPhone`. The profile shows the number and has no edit route. Checkout already has a phone field | Required to sign up and to order; `PATCH /api/me` changes it                                                                               |
| Sign-up          | `Login.tsx` offers it as `AuthCard`'s footer link; `Register.tsx` keeps name, email and phone in a session draft (`lib/sessionDraft.ts`); both keep `?next=`                                                         | A button of equal weight, and a way on from a failed sign-in                                                                               |
| Placing an order | `create_checkout` holds stock and makes the order `PENDING_PAYMENT`; `place_order` wraps it. P5's PR 08 adds `confirm_payment` (the promise, the token, acceptance) and its PR 09 deletes `place_order`              | `create_checkout` and `confirm_payment` learn order windows, once (PR 11)                                                                  |
| Notes            | One note per order (`orders.note`, `LIMITS.noteMax` 200); no note on a line; no switch                                                                                                                               | A note per line; a store switch; a pre-order's own switch                                                                                  |
| Cancelling       | `domain/cancellation.ts`: FLEXIBLE, STANDARD (free for 2 minutes, then 50%), STRICT, CUSTOM; `max_cancellation_fee_percent` is 50. No customer cancel route (P5's PR 16) and no `EXPIRED` sweep (P5's PR 18)         | No fee at all; a pre-order's own rule once P5's PR 16 is in                                                                                |
| Complaints       | Nothing: no table, no grievance officer, no `/policies` page, no footer                                                                                                                                              | The table, the routes, the page, the officer in site settings                                                                              |
| The board        | `listStoreOrders` sends active orders and the board sorts them itself, oldest first (`queueOrder` in `staffBoardRules.ts`)                                                                                           | The server sends each `PLACED` order's place; the board follows it                                                                         |
| Store page       | `HomeHero`, `PopularRail`, `CategoryChips`. Nothing a café posts. `schedule.ts` already has `CLOSING_SOON` (30 minutes) and SPECIAL_HOURS exceptions                                                                 | A banner of posted and automatic slides                                                                                                    |
| Menu items       | No `created_at` on `menu_items`                                                                                                                                                                                      | Added, for "New on the menu"                                                                                                               |
| Read cache       | `cached(key, ttlMs, load)`; the menu is `menu:<storeId>` for `PUBLIC_READ_TTL_MS` (10 s by default, up to 600 s)                                                                                                     | A TTL that may depend on what was loaded, so a slide ends on time                                                                          |
| Media            | One bucket, all of it readable by CloudFront under `/media/*`; an upload belongs to a store and only a manager makes one (`media_uploads`)                                                                           | A private prefix, a customer's upload and a read through the API, for a complaint's photo                                                  |
| Notifications    | In-app rows and Web Push through `q_notifications` (`create_notification`, `integrations/push/`); templates in `domain/notifications.ts`                                                                             | One more channel, `whatsapp`                                                                                                               |
| Webhooks         | None on `dev`; `express.json()` is global. P5's PR 10 mounts the payment webhook ahead of it                                                                                                                         | `POST /api/webhooks/whatsapp`, mounted the same way                                                                                        |
| Store roles      | `MATRIX` in `domain/permissions.ts`; nothing for complaints, pre-orders, announcements or chats                                                                                                                      | `complaints.decide`, `preorders.manage`, `announcements.manage`, `chat.reply`                                                              |
| Manage           | Tabs under `/staff/:storeSlug/manage/*` (`MANAGE_TABS` in `ManageStore.tsx`)                                                                                                                                         | Tabs Complaints, Pre-orders, Banner                                                                                                        |
| Admin            | `Admin.tsx`: Restaurants and Site settings on one page; every route needs `aal2`                                                                                                                                     | More sections on that page (feature switches, escalated complaints, platform notices, a store's WhatsApp number) until P7 builds a console |
| Jobs             | `run_order_deadlines()` every minute (today: `expire_holds`); `q_notifications`, `q_media`                                                                                                                           | Its sweeps gain the cutoff, the reminder and the complaint escalation; one new queue, `q_whatsapp`                                         |

## Build order

"Built by" and "Merge" follow [How the team works P7-B](#how-the-team-works-p7-b). Sizes are files / lines, tests
included.

| #   | PR                                                                             | Step       | Depends on       | Built by    | Merge | Size      |
| --- | ------------------------------------------------------------------------------ | ---------- | ---------------- | ----------- | ----- | --------- |
| 01  | Optional menu category                                                         | P7-B.1     | –                | implementer | agent | 26 / 800  |
| 02  | Sign-up that is easy to find                                                   | P7-B.6     | –                | main        | agent | 8 / 350   |
| 03  | Required phone number                                                          | P7-B.2     | –                | main        | user  | 18 / 650  |
| 03b | `profiles.phone` is `not null`                                                 | P7-B.2     | 03 on staging    | main        | agent | 4 / 80    |
| 04  | Prep order: alike dishes together                                              | P7-B.8     | –                | main        | agent | 16 / 800  |
| 04b | Admin: feature switches                                                        | P1.7, P7.4 | –                | main        | agent | 10 / 400  |
| 05  | No cancellation fees                                                           | P7-B.7     | –                | main        | user  | 8 / 350   |
| 06  | The policies page and the grievance officer                                    | P7-B.7     | –                | main        | agent | 16 / 600  |
| 07  | Complaints: the rows, the report, the decision, the escalation                 | P7-B.7     | –                | main        | agent | 18 / 950  |
| 07b | Private media, and a photo on a complaint                                      | P7-B.7     | 07               | main        | user  | 18 / 800  |
| 08  | Client: report a problem, a store's complaints, the escalations                | P7-B.7     | 07, 07b          | implementer | agent | 20 / 800  |
| 09  | Order windows: the rows, the runs, the Manage API                              | P7-B.5     | –                | main        | agent | 16 / 900  |
| 10  | Client: Pre-orders in Manage                                                   | P7-B.5     | 09               | implementer | agent | 14 / 750  |
| 11  | Placing a pre-order; notes by the café's choice                                | P7-B.5     | 09, P5 PR 09     | main        | user  | 18 / 1100 |
| 12  | Client: pre-orders on the menu, in the cart and at checkout                    | P7-B.5     | 11, P5 PR 12     | main        | agent | 22 / 850  |
| 13  | The cutoff, the prep list, the batch                                           | P7-B.5     | 11               | main        | agent | 14 / 750  |
| 14  | Client: the Pre-orders lane and the prep list                                  | P7-B.5     | 13               | implementer | agent | 12 / 550  |
| 14b | Cancelling a pre-order; `order_windows` goes on                                | P7-B.5     | 12, 14, P5 PR 16 | main        | user  | 14 / 700  |
| 15  | Announcements and the banner's posted slides                                   | P7-B.4     | –                | main        | agent | 18 / 850  |
| 16  | The banner's automatic slides                                                  | P7-B.4     | 09, 15           | main        | agent | 12 / 650  |
| 17  | Client: the store banner                                                       | P7-B.4     | 16               | implementer | agent | 14 / 600  |
| 18  | Client: the banner editor, and platform notices                                | P7-B.4     | 15               | implementer | agent | 14 / 650  |
| 19  | WhatsApp: the port, the fake, Meta's adapter, the signed hook, a café's number | P7-B.3a    | –                | main        | user  | 22 / 950  |
| 20  | WhatsApp: linking a chat, and consent                                          | P7-B.3a    | 03, 19           | main        | user  | 18 / 750  |
| 21  | WhatsApp: order updates                                                        | P7-B.3a    | 20               | main        | agent | 12 / 600  |
| 22  | WhatsApp: the bot, and the café's own number                                   | P7-B.3b    | 20               | main        | agent | 16 / 950  |
| 23  | WhatsApp: the inbox for "Message the café"                                     | P7-B.3b    | 07, 22           | main        | agent | 16 / 800  |
| 24  | Client: the WhatsApp inbox, and a store's link and QR code                     | P7-B.3b    | 23               | implementer | agent | 14 / 600  |
| 25  | WhatsApp: an order in the chat, with list messages                             | P7-B.3c    | 22               | main        | agent | 8 / 650   |
| 26  | WhatsApp: the cart handoff, end to end                                         | P7-B.3c    | 25, P5 PR 12     | main        | user  | 20 / 900  |

Why this order. PRs 01–04 are small, touch four different parts of the app and need nothing else, so they ship
first and give the pilot café something at once. PR 04b comes with them because every flag after it switches
itself on, and the switch to turn one off must exist first. The policies (05–08) come next because PR 05 changes what P5's
PRs 16 and 17 will build on (no fee), and the page and the complaints path are a legal duty before live payments.
Pre-orders (09–14b) are the largest piece of schema and the one that must meet P5's paid path exactly once (PR
11); they stay dark until PR 14b. The banner (15–18) follows because its "Pre-orders open" slide reads PR 09's
runs. WhatsApp (19–26) is last: it needs the phone (03), reuses complaints (07), and waits longest on someone
else (Meta, once for the business and once for each café's number).

Three tracks can run side by side once PR 04 is in, as long as one migration is open at a time: the policies
(05–08), pre-orders (09–14b) and the banner (15–18). PRs 15 and 19 depend on nothing before them and can fill a
gap while a review, or P5, is waiting.

**Checkpoints.** The gate in both packages on a fresh `origin/dev`, the e2e smoke, and a walk on staging from a
throttled 360px phone:

| After  | Walk                                                                                                                   | Who   |
| ------ | ---------------------------------------------------------------------------------------------------------------------- | ----- |
| PR 04  | an item with no category is ordered; sign-up from a failed sign-in; sign-up without a phone fails; "A × 2" on a board  | user  |
| PR 08  | a complaint with a photo is reported, acknowledged, decided; the photo opens for the manager and for nobody signed out | user  |
| PR 14  | the ramen example of the roadmap up to "Batch ready", on the local stack with the flag on; staging sees it at PR 14b   | agent |
| PR 14b | a cancel a minute before the cutoff refunds everything, one after it is refused; the flag is on                        | user  |
| PR 18  | a scheduled special appears and ends on time; "Open till 23:00 today"; a STAFF member cannot post                      | agent |
| PR 21  | "Order A-017 is ready" arrives on the fake, then from the pilot café's own number once Meta has approved it            | user  |
| PR 26  | the roadmap's "Done when" lines for P7-B.3, as [changed here](#where-p7-b-differs-from-the-roadmap)                    | user  |

## Cross-cutting decisions

- **The server decides; an older client is told in words it already shows.** A refusal an older client can fix is
  a `VALIDATION_ERROR` naming the field (`customerPhone`, `note`), which the deployed checkout already puts on
  that field. A new code is used only where the client must do something new with it. So P7-B bumps
  `min_client_version` nowhere.
- **Times are decided on the database clock.** A cutoff, a pickup window and a complaint window are compared with
  `now()` inside the function that acts on them; each such function takes `p_now timestamptz default now()` for
  its tests, and no route passes it.
- **A pre-order is an ordinary order with a run.** Same statuses, same transition functions, same events, same
  stock holds; `orders.window_run_id` and the two pickup times are the only difference the rest of the system
  reads. Everything that counts "the queue" (the ETA, the prep order, the board's New lane) leaves out an order
  whose run has not closed.
- **Every refund is 100% or nothing.** After PR 05 no customer cancellation returns less than the whole amount,
  and nothing in P7-B adds a fee.
- **WhatsApp is a channel and a second front door, never a second set of rules.** A chat action runs as the linked
  profile through the service the website uses, with `app.actor` set and the event marked `channel: whatsapp`. A
  number that merely matches a profile opens nothing.
- **Money is paise in `bigint`** (ADR-004), and **someone else's order, complaint, chat or handoff is 404**.
- **Settings.** Each row gets its check constraint, its bound in TypeScript, the parity test, its field on the
  form that owns it and its row in `docs/CONFIGURATION.md`, in the PR named.

| Setting                                                          | Tier                       | Default                     | Bounds                   | PR      |
| ---------------------------------------------------------------- | -------------------------- | --------------------------- | ------------------------ | ------- |
| `prep_group_minutes`                                             | store                      | 5                           | 0–30 (0 = off)           | 04      |
| `max_cancellation_fee_percent`                                   | site                       | **0** (was 50)              | 0–100                    | 05      |
| `grievance_officer_name`, `_designation`, `_email`, `_phone`     | site                       | empty                       | text bounds              | 06      |
| `seller_legal_name`, `seller_address`, `support_email`           | site                       | empty                       | text bounds              | 06      |
| `complaint_window_hours`                                         | site                       | 24                          | 1–168                    | 07      |
| `complaint_review_limit`                                         | site                       | 2                           | 0–20                     | 07      |
| `order_window_horizon_weeks`                                     | site                       | 4                           | 1–8                      | 09      |
| `allow_order_notes`                                              | store                      | true                        | –                        | 11      |
| `pickup_reminder_minutes`                                        | site                       | 30                          | 5–240                    | 13      |
| `max_active_announcements` / `max_banner_slides`                 | site                       | 3 / 5                       | 1–10 / 1–8               | 15      |
| `new_item_days`                                                  | site                       | 7                           | 1–30                     | 16      |
| `trending_window_minutes` / `trending_min_orders`                | site                       | 120 / 5                     | 30–720 / 2–100           | 16      |
| `banner_auto_off`                                                | store                      | `{}`                        | the slide list           | 16      |
| `whatsapp_phone_number_id`, `whatsapp_number`, `whatsapp_status` | store (an admin sets them) | unset, `OFF`                | `OFF`, `PENDING`, `LIVE` | 19      |
| `whatsapp_monthly_template_cap`                                  | site                       | 0 (nothing is sent)         | ≥ 0                      | 21      |
| `support_whatsapp_number`                                        | store                      | empty                       | a phone number           | 22      |
| `whatsapp_inbox_enabled`                                         | store                      | true                        | –                        | 23      |
| `WHATSAPP_PROVIDER`                                              | deployment                 | `none`; `fake` outside prod | the enum                 | 19      |
| `WHATSAPP_ACCESS_TOKEN`, `_APP_SECRET`, `_VERIFY_TOKEN`          | deployment                 | unset (server-only secrets) | –                        | 19      |
| `RATE_LIMIT_COMPLAINT_MAX` / `RATE_LIMIT_WHATSAPP_INBOUND_MAX`   | deployment                 | 5 / 30 per window           | ≥ 0                      | 07 / 19 |

Platform constants, each with a parity test where the client reads it: a link code lives 10 minutes, a cart
handoff 30 minutes, chat messages 90 days, a complaint's photo 90 days after its complaint closes, a complaint's
text 1000 characters, an announcement's title 60 and body 200, nine items to a list message, a store decides a
complaint within 48 hours and every complaint closes within 30 days (the law's numbers, so not settings), and the
existing `CLOSING_SOON_MINUTES`.

**Flags** (migration rows, off, client-visible): `order_windows` (09), `announcements` (15),
`notifications_whatsapp` (21), `whatsapp_chat` (22), `whatsapp_ordering` (25). PRs 01–08 ship unflagged: each is
either inert until someone uses it (a blank category, `prep_group_minutes` at 0 is plain FIFO) or a rule that must
hold for everyone (the phone, no fees, complaints).

**A flag turns itself on** (the user, 15 December 2026). The PR that finishes a feature carries the one-line
migration that enables its flag, so the feature is live on staging the day that PR merges and in production with
the release that carries it, and nobody has to remember it:

| Flag                     | Turned on by | Still does nothing until                                                |
| ------------------------ | ------------ | ----------------------------------------------------------------------- |
| `order_windows`          | PR 14b       | a manager sets up a pre-order                                           |
| `announcements`          | PR 18        | never: the automatic slides appear at once; a café switches its own off |
| `notifications_whatsapp` | PR 21        | a café's number is live and the monthly cap is above 0                  |
| `whatsapp_chat`          | PR 24        | a café's number is live                                                 |
| `whatsapp_ordering`      | PR 26        | a café's number is live                                                 |

From then on the flag is the switch to turn the feature off, for everyone at once, from the admin page (PR 04b).
The main agent adds that migration when the finishing PR is an implementer's (18, 24).

**Capabilities** added to `domain/permissions.ts`, each with its route:

| Capability             | STAFF | MANAGER | OWNER | Platform ADMIN | PR  |
| ---------------------- | ----- | ------- | ----- | -------------- | --- |
| `complaints.decide`    | ✗     | ✓       | ✓     | ✗              | 07  |
| `preorders.manage`     | ✗     | ✓       | ✓     | ✗              | 09  |
| `announcements.manage` | ✗     | ✓       | ✓     | ✗              | 15  |
| `chat.reply`           | ✓     | ✓       | ✓     | ✗              | 23  |

The prep list and the batch moves use `orders.view` and `orders.transition`. ADMIN reads escalated complaints,
posts platform notices and sets a store's WhatsApp number through `/api/admin` routes (`aal2`), not through a
store capability.

## Where P7-B differs from the roadmap

Each row is written into the roadmap's P7-B section by the PR that builds it. Rows marked "the user" were decided
on 15 December 2026.

| Roadmap says                                                                                               | P7-B does                                                                                                                                                                                                                                   | Picked up by                                         |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Screens at `/manage/:storeSlug/banner`, `/pre-orders`, `/settings`                                         | `/staff/:storeSlug/manage/banner`, `/pre-orders`, `/settings`: where Manage has lived since P6's PR 16                                                                                                                                      | –                                                    |
| P7-B.2: checkout refuses with `PHONE_REQUIRED`; a sheet asks once; `min_client_version` is bumped          | checkout's own phone field becomes required. An older client gets `VALIDATION_ERROR` on `customerPhone`, which it already shows on that field: no gate, no new code                                                                         | –                                                    |
| P7-B.2: "the profile can change it"                                                                        | there is no profile edit route today; PR 03 adds `PATCH /api/me` for the phone only                                                                                                                                                         | a name or email change, when someone asks            |
| P7-B.2: `profiles.phone` keeps allowing null, and `not null` comes "later", decided by a count             | `not null` now (PR 03b): production has no accounts, and staging's few are asked at checkout or removed first (the user)                                                                                                                    | –                                                    |
| P7-B.2: a one-time code "comes with the SMS or WhatsApp provider"                                          | shape only now; a linked chat verifies the number; the SMS code is outlined for later (the user)                                                                                                                                            | [Later](#later-a-one-time-code-by-sms-as-an-outline) |
| P7-B.5: `place_order` checks the window                                                                    | `create_checkout` does (it is what takes the hold; P5's PR 09 deletes `place_order`), and `confirm_payment` sets the promise, the token's day and skips acceptance                                                                          | –                                                    |
| P7-B.5: a note is refused with `NOTE_NOT_ALLOWED`                                                          | `VALIDATION_ERROR` on `note`, with the sentence to show, so the deployed checkout puts it on its note field. A store may turn notes off as soon as PR 11 is in; no client gate is needed                                                    | –                                                    |
| P7-B.5: "until P5 ships payments, refund means the simulated payment's reversal"                           | P5's paid path lands first (PR 11 needs its PR 09), and the flag stays off until a customer can cancel in the app (PR 14b, on P5's PR 16) (the user)                                                                                        | –                                                    |
| P7-B.5: a reminder before pickup, by a job                                                                 | a sweep in `run_order_deadlines()` marks each run reminded once; no delayed queue message                                                                                                                                                   | –                                                    |
| P7-B.8: the board is FIFO because `listStoreOrders` orders by `created_at`                                 | the board sorts in the client today. The server adds each `PLACED` order's `prep` place and batch; the board sorts by it, and an older client keeps its own FIFO                                                                            | –                                                    |
| P7-B.4: a `closing_soon_minutes` setting                                                                   | the `CLOSING_SOON` open state and its constant, which the open pill already uses, so the pill and the banner never disagree                                                                                                                 | a café that asks for another threshold               |
| P7-B.4: "items created in the last `new_item_days` days"                                                   | `menu_items` has no creation time; PR 16 adds `created_at`, null for today's items, so nothing old is announced as new                                                                                                                      | –                                                    |
| P7-B.4: platform slides "are in the admin console (P7.4)"                                                  | a section of today's `Admin.tsx`; P7's PR 18 moves it into the console                                                                                                                                                                      | P7 PR 18                                             |
| P7-B.4: the TTL "ends at the next change it can predict"                                                   | `cached()` takes a TTL worked out from the loaded value (EXTEND), capped at `PUBLIC_READ_TTL_MS` and 60 seconds                                                                                                                             | –                                                    |
| P1.7 and P7.4: a flag is flipped by an admin, from a Flags section of the admin console                    | each flag is turned on by the PR that finishes its feature; a "Feature switches" section on today's admin page (PR 04b) turns one off and on (the user)                                                                                     | per-store rules in the console: P7 PR 18             |
| P7-B.7: "a one-row migration" sets the fee to 0                                                            | also rewrites the STANDARD template, which would otherwise turn into "free at any time while placed", and re-versions each store's active STANDARD policy through `set_cancellation_policy`                                                 | –                                                    |
| P7-B.7: a complaint's `photo_url` comes from "the media pipeline (P3.3)"                                   | that pipeline is public: CloudFront may read the whole bucket. PR 07b adds a private prefix CloudFront is denied, a customer's upload, and a read through the API for the people who may see the complaint (the user)                       | –                                                    |
| P7-B.7: the store resolves a complaint with a refund                                                       | the store puts it right or declines; "refund" hands the complaint to an admin until a refund of a collected, settled order exists                                                                                                           | [Waits for P5](#waits-for-p5-as-an-outline) 2        |
| P7-B.7: three no-shows suspend pre-ordering                                                                | a no-show is an `EXPIRED` order, which P5's PR 18 creates                                                                                                                                                                                   | [Waits for P5](#waits-for-p5-as-an-outline) 3        |
| P7-B.3: one platform number serves every store; a code in the first message picks the store; "Change café" | **a number per café** (the user): the number a customer writes to is the store, so there is no code and no "Change café". Every number sits in the platform's Meta business account, so the token, the webhook and the templates are shared | –                                                    |
| P7-B.3: each store's menu is synced to a Meta catalogue; the cart is WhatsApp's product list               | **the bot's own list messages** (the user): no catalogue, no sync job. An item with a required option, and a pre-order, are sent to the website                                                                                             | a café that asks for photos in the chat              |
| P7-B.3: the greeting's three reply buttons are Order in WhatsApp, Message the café, Call                   | **the website is pushed harder** (the user): the buttons are Message the café, Call and My orders; "Order in WhatsApp" sits in the list under them, and each step of a chat order repeats the website link                                  | –                                                    |
| P7-B.3: "Message the café" hands the chat to an inbox on `/staff`                                          | **both** (the user): the inbox, and a link to the café's own WhatsApp number where it has one; a café may use either or both                                                                                                                | –                                                    |
| P7-B.3: cancel and ask for a refund from the chat; a `refund.processed` template                           | offered when the website offers them                                                                                                                                                                                                        | [Waits for P5](#waits-for-p5-as-an-outline) 4        |
| "Client copy is written in English and Hindi (P14)"                                                        | the staff section in Hindi through `t()`, as ADR-012 has it; customer copy in English until P14 extracts it; WhatsApp templates and the bot in English first (the user)                                                                     | P14.2, P14.4                                         |

## The pull requests

Each section is the specification until its PR merges. `/before-write` runs first in every one; its expected
verdict is named where the plan already knows it.

### PR 01 — Optional menu category (P7-B.1)

- [ ] Merged

`/before-write`: schema-guard, expected EXTEND (two constraints, no table); reuse-scout, expected REUSE.

- Migration `<ts>_optional_category.sql`: drop `not null` on `menu_items.category` and `order_items.category`;
  check `category is null or btrim(category) <> ''` on both, so blank and null are never two kinds of "none".
  Every SQL function that compares a category is read and, where it uses `=`, moved to `is not distinct from`
  (`reorder_menu`, `push_template_items`, the bulk availability switch); `create_checkout` copies the snapshot
  as it is.
- Server: `category` optional on create and `null` on update clears it (`menuItem.schema.ts`); the bulk "sold
  out: all juices" switch still takes a named category only. `groupByCategory` puts uncategorised items in one
  last group, `{ name: '', uncategorised: true }`; `MenuItemDto.category` and the order line's stay strings (`''`),
  because the deployed client reads them as one (`utils/serializers.ts`, both `types/api.ts`, `check:dto-parity`).
- Client: `ItemEditor` marks Category optional; `Menu.tsx` heads the last group "More items" (D19) and hides
  `CategoryChips` when no item has a category; `StockList`, `ItemDetailSheet`, `useReorder`, `pushRules.ts` and
  `menuRules.ts` handle the empty string; `CACHE_PREFIX` goes to `v6` (the persisted menu's shape changed). New
  staff texts in `hi.ts`.

Tests: `menu-items.test.ts` (create without, edit, clear, a blank string is refused); an order of an uncategorised
item keeps a null snapshot (`order-snapshots.test.ts`); a menu with no categories at all; reorder and template push
with a null category; the DTO parity check; client units for the editor, the menu and the stock list; one e2e case
in `manage.spec.ts`.

Docs: `docs/SCHEMA.md`, `docs/API.md`, `docs/COMPONENTS.md`. Intent: `--server minor --client minor`.

**Done when** an item saved with no category appears last on the menu and can be ordered at 360px, and the
previous client build, pointed at this API, still renders the menu.

### PR 02 — Sign-up that is easy to find (P7-B.6)

- [ ] Merged

`/before-write`: reuse-scout, expected EXTEND (`AuthCard` gains a secondary action; no new component).

- `AuthCard`: an optional `secondary` action drawn as a full-width secondary `ButtonLink` under the submit, at
  the same height (≥ 44px). `Login.tsx` uses it for "Create an account" and drops the footer link; `Register.tsx`
  uses it for "Already have an account? Sign in".
- Opened with `?next=/checkout`, the login heading is "Sign in or create an account to place your order".
- After "Wrong email or password.", a button "New here? Create an account" writes the typed email into the
  register session draft (`lib/sessionDraft.ts`, which `Register.tsx` already reads) and opens `/register` with
  `?next=` kept. The email never goes into the URL, and the server is never asked whether it exists.

Tests: units for both pages (the button, the heading, the draft, `?next=` kept); an e2e case in `forms.spec.ts`:
an unknown email, the button, the email filled in, sign up, back on checkout with the cart whole, at 360px and
1280px.

Docs: `docs/COMPONENTS.md`. Intent: `--client minor`.

**Done when** that e2e case passes and the login page answers a wrong password and an unknown email with the same
words and the same button.

### PR 03 — Required phone number (P7-B.2)

- [ ] Merged (the user merges)

`/before-write`: reuse-scout, expected EXTEND (`phoneField` gains a required twin); schema-guard, expected REUSE.
Skill: `/new-endpoint` for the one route.

- Server: `requiredPhoneField` beside `phoneField` (`schemas/common.ts`), used by `registerSchema.phone` and by
  `customerPhone` where an order is created (`createCheckoutSchema` and, while it lives, `createOrderSchema` on
  `POST /api/orders`). `POST /api/checkout/quote` validates the same `orderFields` today and only prices a cart,
  so the requirement sits on the two creating schemas, not on the shared fields. A store's `contactPhone` stays
  optional. When the order is created and the profile has no number, the service saves this one to the profile
  (never over an existing one), in the same request, audited.
- `PATCH /api/me` (`requireAuth`, `writeLimiter`): `{ phone }`, required, so it changes a number and cannot clear
  one. It writes `profiles` with the `x-actor` and `x-request-id` headers (CLAUDE.md §10).
- Client: Register and Checkout mark Phone required (`validatePhone` gains the required case; the session and
  checkout drafts are untouched); Profile gets "Change" beside the number, in a `Sheet`.
- A staff or owner invite (`Join.tsx`) sends a new person to the same `/register`, so they are asked too
  (decision 22). `server/scripts/seed.ts` gives every seeded account a number.
- Accounts made before this PR: production has none. A staging account with no number is asked for it by
  checkout's phone field at its next order, which is all the handling they get (the user, 15 December 2026).

Tests: sign-up without a phone is 400 on `phone`; checkout without one is 400 `VALIDATION_ERROR` with
`details.field = 'customerPhone'`, and a quote without one still answers; the first order saves the number and
the second does not overwrite it; `PATCH /api/me` with a blank phone is 400, with another account's token changes
only its own row; no phone in any log line (`logging.safe.test.ts`); the previous client build shows the server's
sentence on its phone field. The lifecycle walk (CLAUDE.md §14) for an account that had no number.

Docs: `docs/API.md`, `docs/SCHEMA.md`, `docs/COMPONENTS.md`. Intent: `--server minor --client minor`.

**Done when** sign-up without a phone fails, a staging account with no number types it once at checkout and then
orders normally, and the deployed client is not locked out.

### PR 03b — `profiles.phone` is `not null` (P7-B.2)

- [ ] Merged

`/before-write`: schema-guard, expected EXTEND (one constraint). It opens only when PR 03 is on staging and
staging has no account without a number: a migration that meets a null there would fail the staging deploy. The
user says so, after the count below.

- Migration `<ts>_profiles_phone_not_null.sql`: `alter column phone set not null`. Before it, every path that
  makes a profile is read and shown to pass a number: the sign-up trigger, the seeds, both invite acceptances.
- `docs/DEPLOYMENT.md` gains the count to run on an environment before this migration reaches it
  (`select count(*) from profiles where phone is null`) and what to do with a row it finds (ask the person, or
  remove a test account).

Tests: `database-lockdown.test.ts` or its neighbour: a profile without a phone cannot be inserted by any role; the
seed still runs; sign-up through each invite still works.

Docs: `docs/SCHEMA.md`, `docs/DEPLOYMENT.md`. Intent: `--server patch`.

**Done when** local, staging and production all hold the constraint, and the walk of sign-up and both invites is
green.

### PR 04 — Prep order: alike dishes together (P7-B.8)

- [ ] Merged

`/before-write`: schema-guard, expected EXTEND (`stores.prep_group_minutes`); reuse-scout, expected EXTEND
(`queueOrder`, `StaffOrderCard`).

- Migration `<ts>_prep_group_minutes.sql`: the column (default 5, check 0–30), copied by
  `create_store_from_template`, audited with the other store settings.
- `server/src/domain/prepOrder.ts`: the roadmap's rule as a pure function over `PLACED` orders (id, `created_at`,
  each line's `menu_item_id`, category and quantity) and the gap. It returns each order's place and, for a run of
  neighbours sharing a dish or a category, the batch: `{ kind: 'ITEM' | 'CATEGORY', label, quantity }`.
- `listStoreOrders` runs it per store and the staff order DTO gains `prep: { position, batch } | null` (null for
  any other status, and for an order of an open pre-order run once PR 11 exists). The setting joins
  `storeSettings.service.ts`, its schema and the Manage settings form.
- Client: `queueOrder` sorts the New lane by `prep.position` when both orders have one, else by `createdAt` as
  today; `StaffOrderCard` shows "Cook together · Fried rice × 2" on a batch's cards, lighter for a category batch.
  Staff still move each order on its own.

Tests: `prepOrder.safe.test.ts` with `fast-check` (the output is a permutation; at 0, or with every gap at least
the setting, it is exactly FIFO; no order is placed behind one that arrived more than the gap after it), and
example cases on generated items: same item beats same category beats FIFO, ties go to the older order, an item
with no category matches on items only. `staffBoardRules.test.ts`; `storeSettingsRules.test.ts`; store isolation
on the list.

Docs: `docs/API.md`, `docs/SCHEMA.md`, `docs/CONFIGURATION.md`, `docs/COMPONENTS.md`.
Intent: `--server minor --client minor`.

**Done when** three orders placed within the gap (A, B, A) show as A, A, B with "A × 2"; the same three placed
further apart stay FIFO; and a store with the setting at 0 sees no change.

### PR 04b — Admin: feature switches (P1.7, P7.4)

- [ ] Merged

`/before-write`: reuse-scout, expected EXTEND (`flags.service.ts`, `Switch`, `ConfirmSheet`); schema-guard,
expected REUSE (`feature_flags` already holds everything). The switch itself exists: `PATCH /api/admin/flags/:key`
is audited and behind `aal2`. What is missing is a way to see the flags and a screen to flip one (the user, 15
December 2026); P7's PR 18 planned both for its console, and they are brought forward.

- Server: `GET /api/admin/flags` (`requireAdmin`): every flag's key, description, state, whether the client sees
  it, its rules, and who changed it last and when. Never cached.
- Client: a "Feature switches" section on `Admin.tsx` (`features/admin/`): one row per flag with its description
  in plain words and a `Switch`; turning one **off** asks first through a `ConfirmSheet` that says what stops
  ("Customers can no longer pre-order. Orders already placed are kept."); the row shows who flipped it last. A
  flag limited to some cafés says so and is still switched as a whole.
- Each flag's migration writes a description a person can act on; this PR rewrites the existing three (P5's).

Tests: the list for an admin, and 403 or 404 as the other admin routes answer for anyone else and without `aal2`;
a flip leaves its audit row naming the admin; the section's units (the list, off asks first, on does not, the
error and retry states); `e2e/onboarding.spec.ts` or its neighbour flips one. Visual gate.

Docs: `docs/API.md`, `docs/COMPONENTS.md`, `docs/CONFIGURATION.md` (how a flag is switched). Intent:
`--server minor --client minor`.

**Done when** an admin switches a flag off on a 360px phone and the public config stops carrying it, with the
audit row to show for it.

### PR 05 — No cancellation fees (P7-B.7)

- [ ] Merged (the user merges)

`/before-write`: schema-guard, expected REUSE (one setting's value). It decides what a customer gets back, so it
is a money PR.

- Migration `<ts>_no_cancellation_fee.sql`: `max_cancellation_fee_percent` becomes 0, as the column default too;
  each store whose active policy is STANDARD gets a new version with the new rules, through
  `set_cancellation_policy`, so the change is versioned, audited and announced. An order already placed keeps the
  snapshot it was placed under.
- `domain/cancellation.ts`: STANDARD becomes "free until the store accepts, or for 2 minutes after paying,
  whichever is later; then not offered" (today its second rule is a 50% refund). FLEXIBLE and STRICT already
  refund all or refuse. A CUSTOM rule that refunds less than 100% fails `validateRules` while the maximum fee is 0.
- The admin settings form keeps the field and says why it is 0 (rule 4(8); a lawyer's yes comes first).

Tests: a property test over every template and every valid CUSTOM policy: `evaluateCancellation` for a customer
either refuses or refunds 100%; `cancellation-policy.test.ts` for the migration (a STANDARD store gets one new
version, a FLEXIBLE one none; an old order's snapshot is unchanged).

Docs: `docs/PAYMENTS.md`, `docs/CONFIGURATION.md`; the P5 plan's PR 16 and 17 gain a line (the fee's ledger
posting stays, dormant; the editor hides the refund percentage while the maximum fee is 0). Intent:
`--server minor`.

**Done when** the setting is 0 and the property test finds no customer cancellation that refunds less than 100%.

### PR 06 — The policies page and the grievance officer (P7-B.7)

- [ ] Merged

`/before-write`: schema-guard, expected EXTEND (`site_settings`); reuse-scout, expected NO MATCH for the page.

- Migration `<ts>_policy_page_settings.sql`: the seven text settings, each bounded, empty by default.
- Server: the admin settings schema and form; `GET /api/config` gains an additive `legal` block (the officer, the
  seller's legal name and address, the support contact), public and cached as the config already is, invalidated
  by the settings write.
- Client: a lazy public route `/policies` (`pages/Policies.tsx`): cancellation, refunds, no-shows, complaints and
  the grievance officer, the roadmap's table in plain words, with the numbers read from the config and never
  typed into the copy. Linked from Profile, under the sign-up form ("By creating an account you agree to …", a
  sentence, never a ticked box) and from the store list's foot.

Tests: the config's parity and its invalidation (the test fails without it); the page at 360px and at 200% text;
an empty officer renders no empty labels; `e2e/hosts.spec.ts` still finds no new runtime host.

Docs: `docs/API.md`, `docs/CONFIGURATION.md`, `docs/FRONTEND_STRUCTURE.md`, `docs/COMPONENTS.md`.
Intent: `--server minor --client minor`.

**Done when** the page shows the rules and the officer an admin just typed in, on a throttled 360px phone, signed
out.

### PR 07 — Complaints: the rows, the report, the decision, the escalation (P7-B.7)

- [ ] Merged

`/before-write`: schema-guard, expected NEW TABLE (`complaints`). Skills: `/db-migration`, `/new-endpoint`,
`agent-skills:security-and-hardening` (free text from a customer, read by staff).

- Migration `<ts>_complaints.sql`: the table as the roadmap draws it, without `photo_url` (PR 07b adds the
  photo), plus `decided_by` and `escalated_at`; RLS on with no policy, grants to `service_role`, the audit
  trigger. Functions, each setting `app.actor` and `app.request_id` and emitting its event:
  - `open_complaint(…)`: an order complaint needs the caller's own `COLLECTED` order inside
    `complaint_window_hours` of `pickup_verified_at`; anything else, or later, is a complaint to the grievance
    officer (no store decides it). `acknowledged_at` is set in the same statement, so the 48-hour duty is met by
    construction. A customer past `complaint_review_limit` upheld complaints in 30 days opens straight to admin
    review. Emits `complaint.opened`.
  - `decide_complaint(…)`: `PUT_RIGHT` or `DECLINED` with a reason, by the store's MANAGER or OWNER (the user,
    15 December 2026); `REFUND_ASKED` escalates.
  - `resolve_complaint(…)`: the admin's.
  - `escalate_complaints(p_now, p_limit)` in `run_order_deadlines()`: an order complaint open 48 hours goes to
    `ESCALATED`; one open 25 days emits `complaint.overdue`.
- Server: `POST /api/orders/:id/complaints` and `POST /api/me/complaints` (`requireAuth`, a new
  `complaintLimiter`), `GET /api/me/complaints`; `GET /api/stores/:storeId/complaints` and
  `POST …/complaints/:id/decide` (`complaints.decide`); `GET /api/admin/complaints` and
  `POST /api/admin/complaints/:id/resolve`. Codes `COMPLAINT_WINDOW_CLOSED` and `COMPLAINT_EXISTS` (409).
- Notifications (`domain/notifications.ts`): acknowledged and decided to the customer, new and escalated to the
  store's managers, overdue to admins.

Tests: `complaints.test.ts` on an injected clock: acknowledged at once; decided by the store, or escalated at 48
hours; overdue at 25 days; the window's edge; the review limit; a STAFF member and another store's manager cannot
decide (`testStoreIsolation`); another customer's order is 404; one event per change and none on a repeat; the
rate limit; the text never logged.

Docs: `docs/SCHEMA.md`, `docs/API.md`, `docs/PERMISSIONS.md`, `docs/JOBS.md`, `docs/CONFIGURATION.md`.
Intent: `--server minor`.

**Done when** the walk in `.claude/rules/backend.md` §14 for the new routes leaves one `domain_events` row per
change, and a complaint nobody touches is escalated and then flagged on the fake clock.

### PR 07b — Private media, and a photo on a complaint (P7-B.7)

- [ ] Merged (the user merges)

`/before-write`: schema-guard, expected EXTEND (`media_uploads`, `complaints`); reuse-scout, expected EXTEND (the
media port, `media.service.ts`, the image pipeline). Skills: `agent-skills:security-and-hardening`. It takes a
file from a customer and changes the bucket's policy in Terraform, so the main agent builds it, the user merges
it, and the user's `infra.yml` run applies it. A `claude-security` scan of its diff.

Today every stored photo is public: CloudFront may read the whole bucket under `/media/*`, uploads belong to a
store and only a manager makes one. A complaint's photo is a customer's, and only the people who may read the
complaint may see it.

- Migration `<ts>_private_media.sql`: `media_uploads.visibility` (`PUBLIC` by default, or `PRIVATE`);
  `complaints.photo_upload_id`; `attach_complaint_photo(…)`, which takes the caller's own `UPLOADED` private
  upload, once, while the complaint is open.
- Storage: private keys live under `private/` (`MEDIA_KEY` gains the prefix; the API still makes every key).
  `publicPath()` refuses a private key, and the local store's static route does not serve the prefix.
- Terraform (`modules/cdn`): the bucket policy lets CloudFront read `stores/*` instead of `/*`, and the edge
  function answers 404 for `/media/private/`. The host's role already reads and writes the whole bucket.
- The image pipeline turns a private original into one resized WebP with its metadata removed (a phone's photo
  carries where it was taken), stored private too.
- Server: `POST /api/orders/:id/complaints/photo-uploads` and its `complete` (`requireAuth`, the order's owner,
  `uploadLimiter`, the existing type and size bounds); `GET /api/complaints/:id/photo` streams the bytes
  (`private, no-store`) to the complainant, to a holder of `complaints.decide` at the complaint's store, and to an
  admin. Anyone else gets 404. The media sweep removes a private upload never attached, and a photo 90 days after
  its complaint closes.

Tests: a private key is refused by `publicPath()` and by the local static route; the photo route for the
complainant, the store's manager, a STAFF member (404), another store's manager (404), another customer (404),
signed out (401); an upload attached twice, or to someone else's complaint, is refused; the stored variant has no
EXIF block; the sweep; `csp-sources.test.mjs` and `e2e/hosts.spec.ts` find no new host. A `terraform validate`
and a plan against no state for `modules/cdn`.

Docs: `docs/SCHEMA.md`, `docs/API.md`, `docs/PERMISSIONS.md`, `docs/BACKEND_STRUCTURE.md`,
`docs/DEPLOYMENT.md`, `infra/README.md`, [ADR-006](../docs/adr/006-media-s3-cloudfront.md) (amended: a private
prefix). Intent: `--server minor`.

**Done when**, on staging after the apply, `https://<host>/media/private/<a real key>` is 404 and the same photo
opens through the API for its complainant.

### PR 08 — Client: report a problem, a store's complaints, the escalations (P7-B.7)

- [ ] Merged

An implementer builds it. `services/complaints.ts`; "Report a problem" on the order page (a `Sheet`: what
happened, the text, an optional photo through `usePhotoUpload`, extended for the private route, and the
counter-first hint), with the complaint's state shown there afterwards; a Complaints tab in Manage
(`/staff/:storeSlug/manage/complaints`, `complaints.decide`) with each one's age against the 48 hours and its
photo; an "Escalated complaints" section in `Admin.tsx`; "Contact the grievance officer" on `/policies` for a
complaint about no single order. The photo is drawn from a blob the service fetched with the session's token,
never from a URL in the page.

Tests: units for the sheet, the tab and the section (each state, the empty and error states, a failed upload
keeps the typed text); `manage.spec.ts` gains the tab; the Hindi coverage test. Visual gate at 390px throttled and
1280px.

Docs: `docs/COMPONENTS.md`, `docs/FRONTEND_STRUCTURE.md`. Intent: `--client minor`.

**Done when** a customer reports a wrong item with a photo from a collected order and sees "Received", the
manager sees the photo and declines it with a reason, and the customer sees the reason.

### PR 09 — Order windows: the rows, the runs, the Manage API (P7-B.5)

- [ ] Merged

`/before-write`: schema-guard, expected NEW TABLE (`order_windows`, `order_window_items`, `order_window_runs`).

- Migration `<ts>_order_windows.sql`: the three tables as the roadmap draws them, plus `reminded_at` on a run;
  RLS on with no policy; the audit trigger. `save_order_window(…)` writes a window and its items and rewrites its
  future runs that have no orders; `fill_order_window_runs(p_now)` keeps `order_window_horizon_weeks` of runs,
  daily from pg_cron, working each run's four times out in the store's timezone; `change_order_window_run(…)`
  moves or skips one run. An item may belong to one live window per store (a unique index), so "which run is this
  item's" has one answer. The `order_windows` flag; the setting.
- Server: `GET/POST/PATCH/DELETE /api/stores/:storeId/order-windows[/:id]` and
  `PATCH …/order-windows/:id/runs/:runId` (`preorders.manage`); zod with the table's bounds; an item whose option
  group is required needs its fixed choice when options are off (`MODIFIER_CHOICE_REQUIRED`, 400).
- Events `order_window.saved`, `order_window.run_changed`, `order_window.run_skipped`.

Tests: `order-windows.test.ts`: the runs of a weekly window across a month boundary and a timezone's day edge; an
edit rewrites only runs without orders; a skip; the horizon job run twice adds nothing; the bounds; store
isolation; a STAFF member is refused.

Docs: `docs/SCHEMA.md`, `docs/API.md`, `docs/PERMISSIONS.md`, `docs/JOBS.md`, `docs/CONFIGURATION.md`.
Intent: `--server minor`.

**Done when** a manager's "every Friday, order Tuesday 09:00 to Friday 17:00, collect 19:30–20:30" yields four
runs with the right instants in the store's timezone, and skipping one changes only that one.

### PR 10 — Client: Pre-orders in Manage (P7-B.5)

- [ ] Merged

An implementer builds it. A Pre-orders tab (`/staff/:storeSlug/manage/pre-orders`): the list with each
pre-order's next run, and the roadmap's one form in six steps, with native date and time inputs (`TimeSelect`
where Hours already uses it), the items picked from the menu with a search, the live sentence a customer will
read, and the next four runs with "Change this one" and "Skip". `preOrderRules.ts` holds the sentence and the
bounds, equal to the server's. Until `order_windows` is on (PR 14b), the tab says customers cannot order these yet.

Tests: `preOrderRules.test.ts` (the sentence for once, weekly, a limit, options off; the bounds' parity); the
form's units; `manage.spec.ts` sets one up at 360px; the leave warning on a dirty form; Hindi coverage.

Docs: `docs/COMPONENTS.md`, `docs/FRONTEND_STRUCTURE.md`. Intent: `--client minor`.

**Done when** the ramen example is set up on a 360px phone without typing a time by hand.

### PR 11 — Placing a pre-order; notes by the café's choice (P7-B.5)

- [ ] Merged (the user merges)

`/before-write`: schema-guard, expected EXTEND (`orders`, `order_items`, `stores`) and two functions re-created.
It changes checkout, so it is a money PR, with the P5 plan's three proofs (a race, a repeat, the ledger's
integrity check) and a `claude-security` scan of its diff. It starts only when P5's PR 09 is in `dev`.

Migration `<ts>_preorder_checkout.sql`:

- `orders.window_run_id`, `pickup_from`, `pickup_until`; `order_items.note` (bounded by `LIMITS.noteMax`);
  `stores.allow_order_notes` (default true).
- `create_checkout`, re-created once from the body on `dev`, gains inside its transaction:
  1. every line whose item is in a live window must be in a run open at `p_now` (not skipped), else
     `ORDER_WINDOW_CLOSED` (400); pre-order lines and ordinary lines together, or two runs, are
     `ORDER_WINDOW_MIXED` (400);
  2. the run row is locked; `max_orders` and each item's `max_qty` are counted over the run's orders that still
     hold a place (not `ABANDONED`, `CANCELLED` or `REJECTED`), and a full run is `ORDER_WINDOW_FULL` (409);
  3. options are refused with `MODIFIERS_NOT_ALLOWED` (400) when the window does not allow them, and the item's
     fixed choices are applied; a note, on the order or a line, is refused when the window or the store does not
     allow one;
  4. the run and its pickup times are copied onto the order, and `estimated_ready_at` is `pickup_from`, so every
     client shows the right time;
  5. a window order skips the store's open and pause checks (the window is the rule; the user, 15 December
     2026); a store that is not `ACTIVE` still refuses. Stock and the hold work as today;
  6. the order's policy snapshot is the pre-order rule with its cutoff ("free to cancel until Fri 17:00, then no
     cancellation or refund"), not the store's policy, so checkout, the order page and PR 14b read one source.
- `confirm_payment`, re-created: for a window order the promise is `pickup_from` and `sla_deadline` is
  `pickup_until`; it goes to `PLACED`, never `AWAITING_ACCEPTANCE` (decision 24); its pickup token is drawn for
  the pickup day's `business_date`, not the day it was paid.

Server: the service maps a refused note to `VALIDATION_ERROR` on `note` (or the line), and stops doing the
open-state pre-check for a cart of one run. `POST /api/checkout/quote` answers the pickup window instead of an
ETA. The public menu gains an additive `preorder` on each such item (its open or next run: state, the order-by
and pickup times, what is left, whether options and notes are allowed); an item whose window is closed goes out
`isAvailable: false`, so an older client shows it as unavailable instead of offering something the server will
refuse. The order DTO gains `pickup: { from, until, name } | null` and each line its `note`. `domain/eta.ts`'s
queue and `prepOrder` leave out an order of a run that has not closed. Menu reads are invalidated by a window or
run write, and the menu's TTL ends at the next `opens_at` or `cutoff_at`.

Tests (`preorder-checkout.test.ts`, at the RPC and the route): an order at `cutoff_at − 1 s` succeeds and one at
`cutoff_at` fails, with `p_now`, and two at the boundary under `Promise.all`; `max_orders` and `max_qty` hold
under concurrent checkouts; a mixed cart; two runs; options and notes off, and on with both reaching the order;
an abandoned checkout frees its place; every ordinary order behaves exactly as before (the existing checkout
suite, untouched, stays green); confirm gives the pickup day's token and skips acceptance; `ledger_integrity()`
empty at the end; the menu's cache test fails without the invalidation.

Docs: `docs/SCHEMA.md`, `docs/API.md` (the fields and the four codes), `docs/PAYMENTS.md` (the two functions'
new branches), `docs/JOBS.md`. Intent: `--server minor`.

**Done when** the lifecycle walk for a pre-order (checkout → pay → confirm → `PLACED` with Friday's token) leaves
its `domain_events` rows, and the same walk for an ordinary order is unchanged.

### PR 12 — Client: pre-orders on the menu, in the cart and at checkout (P7-B.5)

- [ ] Merged

The main agent builds it (it drives checkout), after P5's PR 12 has rewritten `Checkout.tsx`.

- Menu: a pre-order item's chip ("Pre-order · Fri 19:30") and line ("Order by Fri 17:00 · pickup 19:30–20:30",
  or "Orders open Tue 09:00"), through `TimeText`; the option picker and the note field follow the window's and
  the store's switches; the item sheet says what is fixed.
- Cart (`cartRules.ts`, `cartStore.ts`): a cart is ASAP or one run. Adding an item that does not fit explains it
  and offers to place the current cart first or to clear it (`ReplaceCartSheet`, extended); nothing moves
  silently. A persisted cart whose run has closed says so.
- Checkout and the order page show the pickup window instead of the ETA, and "Free to cancel until Fri 17:00.
  After that, no cancellation or refund." beside Pay; a note field per line where notes are allowed; the store's
  `allow_order_notes` hides the order note. The Orders page groups a customer's pre-orders by pickup time.

Tests: `cartRules.test.ts` (the three kinds of cart, the refusals); units for the chip, the sheet, checkout and
the order page; `e2e/preorders.spec.ts` with the API mocked: order a pre-order, a mixed cart is stopped before
the server, two pre-orders are two orders. Visual gate at 390px throttled and 1280px; `perf-auditor` on the menu.

Docs: `docs/COMPONENTS.md`, `docs/FRONTEND_STRUCTURE.md`. Intent: `--client minor`.

**Done when** a customer orders Friday's ramen on Tuesday from a throttled 360px phone, sees the pickup window on
the order page, and cannot put a coffee for now in the same cart.

### PR 13 — The cutoff, the prep list, the batch (P7-B.5)

- [ ] Merged

`/before-write`: schema-guard, expected EXTEND (functions and one setting).

- Migration `<ts>_order_window_batch.sql`: `close_order_window_runs(p_now, p_limit)` (sets `closed_at`, emits
  `order_window.closed` once) and `remind_order_window_pickups(p_now, p_limit)` (`pickup_reminder_minutes` before
  `pickup_from`, once per run, through `reminded_at`), both added to `run_order_deadlines()`;
  `transition_run_orders(p_run_id, p_next_status, p_actor, p_request_id)`, which moves each of the run's orders
  through the function the single-order route uses, in one transaction, one event per order and none for an order
  already there.
- Server: `GET /api/stores/:storeId/order-window-runs` (open and just-closed runs with their counts, for the
  lane), `GET …/order-window-runs/:runId/prep-list` (totals per item and option, `orders.view`),
  `POST …/order-window-runs/:runId/transition` (`orders.transition`; `PREPARING` or `READY`).
- Notifications: the run closed, to the store; the reminder and the existing "ready", to each customer.

Tests: each sweep on an injected clock, run twice; the prep list's totals against the orders; the batch move
under `Promise.all` with a single-order move of one of its orders leaves one event per order; a repeated batch
move emits nothing; store isolation; a skipped run closes with no notification.

Docs: `docs/API.md`, `docs/JOBS.md`, `docs/SCHEMA.md`, `docs/CONFIGURATION.md`. Intent: `--server minor`.

**Done when** the cutoff passes on the fake clock, the prep list reads "Ramen × 34, extra egg × 12", and "Batch
ready" leaves one `order.ready` event and one notification per order.

### PR 14 — Client: the Pre-orders lane and the prep list (P7-B.5)

- [ ] Merged

An implementer builds it. On the board: a collapsed "Pre-orders" lane before the cutoff ("Ramen night · Fri
19:30 · 23 orders so far"), kept out of the live lanes; after it, the run's prep list (printable through the
browser's print and a print stylesheet), "Start batch" and "Batch ready" behind a `ConfirmSheet`, and each order
still movable on its own. It polls with the board and pauses when the tab is hidden.

Tests: `staffBoardRules.test.ts` (which lane an order is in, before and after the cutoff); units for the lane and
the list; `e2e/preorders.spec.ts` gains the batch; Hindi coverage. Visual gate.

Docs: `docs/COMPONENTS.md`. Intent: `--client minor`.

**Done when** the roadmap's ramen example works up to "Batch ready" on the local stack with the flag on. Its
cancellations, and the flag, are PR 14b.

### PR 14b — Cancelling a pre-order; `order_windows` goes on (P7-B.5)

- [ ] Merged (the user merges)

`/before-write`: schema-guard, expected EXTEND (`cancel_order`, a column on runs). It decides a refund, so it is
a money PR: the P5 plan's three proofs and a `claude-security` scan. It starts when P5's PR 16 (`cancel_order`
and the customer's cancel route) is in `dev`.

- Migration `<ts>_preorder_cancel.sql`: `cancel_order` gains the window branch, decided on the database clock
  under the order's lock, whatever the store's policy says: a customer's cancel before the run's `cutoff_at`
  refunds 100%, and from the cutoff on it is refused. `order_window_runs.cancel_until`: when the café moves a run
  that has orders, each customer may cancel free until the new pickup time. Skipping a run that has orders
  cancels each of them as the store, 100%, through the same function, one event each.
- Server: the owner's order DTO's `cancel` block (P5's PR 16) reads the window rule; the store's cancel of a
  pre-order is P5's route, unchanged. Notifications: the run was moved (with "Cancel for a full refund"), the run
  was cancelled.
- Client: "Cancel order" on a pre-order's page until the cutoff, with the amount that comes back; after it, the
  line "This order can no longer be cancelled" and why.
- **The same migration turns `order_windows` on.** From this merge a manager's pre-order is live on staging, and
  in production with the release that carries it.

Tests: a cancel at `cutoff_at − 1 s` refunds everything and one at `cutoff_at` is refused, with `p_now`, and a
cancel racing the cutoff sweep does one or the other; a skipped run refunds every order once, and a repeat
refunds nothing; a moved run reopens cancelling until the new time; a store on the STRICT policy still lets a
pre-order be cancelled before its cutoff; `ledger_integrity()` empty at the end; the flag row is on after the
migration.

Docs: `docs/PAYMENTS.md`, `docs/API.md`, `docs/SCHEMA.md`; the roadmap's P7-B.5 cancellation rule gains what is
left for [Waits for P5](#waits-for-p5-as-an-outline) 1. Intent: `--server minor --client minor`.

**Done when** the roadmap's ramen example works end to end with its cancellations, on staging, with no flag
flipped by hand.

### PR 15 — Announcements and the banner's posted slides (P7-B.4)

- [ ] Merged

`/before-write`: schema-guard, expected NEW TABLE (`announcements`); reuse-scout, expected EXTEND (`cached()`, the
media pipeline's upload for the photo).

- Migration `<ts>_announcements.sql`: the table as the roadmap draws it; RLS on with no policy; the audit
  trigger; the `announcements` flag; the two limits.
- `utils/cache.ts`: `cached()` accepts a TTL computed from the loaded value, capped by the caller.
- Server: `GET/POST/PATCH/DELETE /api/stores/:storeId/announcements[/:id]` (`announcements.manage`) and
  `/api/admin/announcements[/:id]` (platform-wide, `store_id` null). One more live than
  `max_active_announcements` is 409 `ANNOUNCEMENT_LIMIT_REACHED`. A slide's item must be the store's own; there is
  no URL field. `domain/banner.ts` builds the slides (pure: what is live at `now`, in the café's order, at most
  `max_banner_slides`); the menu response gains an additive `banner`, and the store list the platform's. Both
  reads are invalidated by every announcement write, and their TTL ends at the next `starts_at` or `ends_at`.

Tests: `announcements.test.ts`: the CRUD matrix, the limit, another store's item refused, a STAFF member and an
admin on a store route refused, store isolation; a scheduled slide appears at its start and goes at its end **from
the cache** (the test fails without the computed TTL); the invalidation test; `banner` absent while the flag is
off.

Docs: `docs/SCHEMA.md`, `docs/API.md`, `docs/PERMISSIONS.md`, `docs/CONFIGURATION.md`,
`docs/BACKEND_STRUCTURE.md` (the cache). Intent: `--server minor`.

**Done when** a manager schedules today's special through the API and the public menu carries it from its start
time to its end time and not a second longer.

### PR 16 — The banner's automatic slides (P7-B.4)

- [ ] Merged

`/before-write`: schema-guard, expected EXTEND (`menu_items.created_at`, `stores.banner_auto_off`).

- Migration `<ts>_banner_auto.sql`: `menu_items.created_at` (default `now()`, null for existing rows);
  `stores.banner_auto_off text[]` checked against the slide names; `trending_items(p_store_id, p_since,
p_min_orders, p_limit)` over `order_items` of placed orders (item totals only, nothing about a customer); the
  three settings.
- `domain/banner.ts` gains the five automatic slides and the roadmap's order (urgent, posted, then trending and
  new): closes soon (the `CLOSING_SOON` open state), open late today (a SPECIAL_HOURS exception that closes later
  than the usual hours), pre-orders open (an open run), new on the menu, trending. The store's switches are a
  field of `PATCH …/settings`. The TTL is capped at 60 seconds while a trending slide could change.

Tests: `banner.test.ts` (unit, on a fixed `now`): each slide's condition at its edges, the order, the cap, a
switched-off slide; `trending_items` below and at its threshold and for another store's orders; an old item is
never "new".

Docs: `docs/API.md`, `docs/SCHEMA.md`, `docs/CONFIGURATION.md`. Intent: `--server minor`.

**Done when** "Open till 23:00 today" appears on a day the hours say so, trending appears only past its
threshold, and a café that switched trending off never gets it.

### PR 17 — Client: the store banner (P7-B.4)

- [ ] Merged

An implementer builds it; `frontend-design:frontend-design` for the direction, inside the `@theme` tokens.
`StoreBanner` above the categories on the menu page and the platform's on the store list: CSS scroll-snap and
dots (no carousel library, no auto-advance), the height reserved by its skeleton, photo slides through
`FoodPhoto` with only the first one eager, text slides on a theme colour with a `lucide-react` icon, each slide's
action (open the item's sheet, start the pre-order, or none). A dismissed posted slide stays hidden on the device
(one storage key, registered in `lib/storageKeys.test.ts`).

Tests: units (each kind, swipe by keyboard, dismiss, no slides renders nothing and reserves nothing);
`layout.spec.ts` gains "the banner moves nothing" at 360px; `perf-auditor` on the menu route against the budget.
Visual gate.

Docs: `docs/COMPONENTS.md`, `docs/PERF_BASELINE.md` (by `perf-auditor`). Intent: `--client minor`.

**Done when** the menu's LCP and CLS on a throttled 360px phone stay inside `client/perf-budget.json` with a photo
slide first.

### PR 18 — Client: the banner editor, and platform notices (P7-B.4)

- [ ] Merged

An implementer builds it. A Banner tab (`/staff/:storeSlug/manage/banner`): the posted slides with kind, title,
text, photo (`PhotoField`), item and start and end (native inputs), reordered the way the menu already is, the
automatic slides' switches, and a preview at phone width that renders `StoreBanner` itself. A "Platform notices"
section in `Admin.tsx` for the platform-wide ones. The PR's one-line migration turns `announcements` on.

Tests: units for the form and its bounds' parity; `manage.spec.ts` posts a special; Hindi coverage. Visual gate.

Docs: `docs/COMPONENTS.md`, `docs/FRONTEND_STRUCTURE.md`. Intent: `--client minor`.

**Done when** the checkpoint after this PR passes.

### PR 19 — WhatsApp: the port, the fake, Meta's adapter, the signed hook, a café's number (P7-B.3a)

- [ ] Merged (the user merges)

`/before-write`: reuse-scout, expected NO MATCH for the adapter and REUSE for its shape (`integrations/push/`);
schema-guard, expected NEW TABLE (`whatsapp_events`) and EXTEND (`stores`). Skills:
`agent-skills:source-driven-development` (Meta's current Cloud API documentation is read first and cited in the
PR), `agent-skills:security-and-hardening`. It carries a provider's secrets and an unauthenticated route, so the
user merges it.

- `server/src/integrations/whatsapp/`: `port.ts` (send a text, an interactive message, a template, each **from a
  given number**; verify a signature; parse an inbound payload), `fake.ts`, `meta.ts`, `index.ts` picking by
  `WHATSAPP_PROVIDER`. The env variables in `utils/env.ts`; production refuses `fake`.
- **A number per café** (the user, 15 December 2026). Every café's number sits in the platform's Meta business
  account, so one token, one webhook and one set of templates serve them all, and each number has its own display
  name. Migration `<ts>_whatsapp_numbers.sql`: `stores.whatsapp_phone_number_id` (unique),
  `stores.whatsapp_number`, `stores.whatsapp_status` (`OFF`, `PENDING`, `LIVE`), audited; the inbox table
  `whatsapp_events`, the queue `q_whatsapp`, the purge schedule.
- `PATCH /api/admin/stores/:storeId/whatsapp` (`aal2`, audited): an admin records the number Meta approved and
  sets it `LIVE`; a field group on the Restaurants section of `Admin.tsx`. The public store DTO gains an additive
  `whatsapp: { number } | null`, non-null only while `LIVE`; the store read's cache is invalidated by the write.
- `GET` and `POST /api/webhooks/whatsapp`, mounted ahead of `express.json()` and the client-version gate with the
  raw body (the way P5's PR 10 mounts the payment webhook; whichever merges second reuses the first's mount). The
  `GET` answers Meta's verification challenge. The `POST` checks `X-Hub-Signature-256` against the raw body in
  constant time, stores each message id once, queues it and answers 200 before any work. The number a message was
  sent **to** names its store; a number no store holds is recorded and nothing else happens.
- A worker handler that reads the queue and, for now, records the message as seen. `whatsappInboundLimiter`, per
  sender.
- A dev-only `POST /api/fake-whatsapp/inbound`, beside the fake gateway's routes, signs and delivers a message
  the way Meta would, so the suite and a local run need no account.
- ADR-013: WhatsApp on Meta's Cloud API, a number per café held by the platform's business account.

Tests: an unsigned and a wrongly signed call are refused and store nothing; a repeated message id is handled
once; the route answers before the handler runs; a message to store A's number never reaches store B; an unknown
number; the admin route (not an admin, no `aal2`, a number another store holds); the limiter; the payload and the
sender never appear in a log line; `docker-env.test.mjs` and `runtime-env.test.mjs` know the new variables.

Docs: `docs/API.md`, `docs/SCHEMA.md`, `docs/JOBS.md`, `docs/DEPLOYMENT.md` (the secrets, and how a café's number
is registered), `.env.example`, `docs/ARCHITECTURE.md`, `docs/BACKEND_STRUCTURE.md`, `docs/PERMISSIONS.md`, the
ADR. Intent: `--server minor --client patch`.

**Done when** a signed message to a store's number through the fake lands once in `whatsapp_events` against that
store, and an unsigned one lands nowhere.

### PR 20 — WhatsApp: linking a chat, and consent (P7-B.3a)

- [ ] Merged (the user merges)

`/before-write`: schema-guard, expected EXTEND (`profiles`) and NEW TABLE (`whatsapp_link_codes`). It decides
which chat may act as which account, so the user merges it.

- Migration `<ts>_whatsapp_link.sql`: `profiles.whatsapp_id` (unique), `phone_verified_at`,
  `whatsapp_opt_in_at`; the codes table (a hash, the user, an expiry, `used_at`); `link_whatsapp(p_code_hash,
p_wa_id, …)`, which under the code's lock links the chat, records the opt-in, marks the phone verified when the
  chat's number is the profile's, and emits `whatsapp.linked`. A customer's WhatsApp id is the same whichever
  café they write to, so one link covers every café's number.
- Server: `POST /api/me/whatsapp/link-code` with `{ storeId }` (a `wa.me/<that store's number>?text=LINK <code>`
  link, valid 10 minutes, rate limited; a store with no live number is 409 `WHATSAPP_NOT_AVAILABLE`),
  `PATCH /api/me/whatsapp` (updates on or off), `DELETE /api/me/whatsapp` (unlink). The worker handles
  `LINK <code>` and `STOP`.
- Client: "Get updates on WhatsApp" on the order page and on a store's page, shown only where that store's
  number is live; Profile shows the state, the switch for updates and "Disconnect".

Tests: a code links once and expires; a wrong code says the same as an expired one; a chat already linked to
another account is refused; `STOP` clears the opt-in and nothing else; a number that merely equals a profile's
links nothing; a link made through café A's number is honoured in café B's chat; the code is stored hashed and
never logged.

Docs: `docs/SCHEMA.md`, `docs/API.md`, `docs/PERMISSIONS.md` (what a linked chat may do),
`docs/COMPONENTS.md`. Intent: `--server minor --client minor`.

**Done when** a customer links a chat from an order page through the fake, and a second chat sending the same
code gets nothing.

### PR 21 — WhatsApp: order updates (P7-B.3a)

- [ ] Merged

`/before-write`: reuse-scout, expected EXTEND (`create_notification`, the notify handler, the templates). Meta's
opt-in rule for several numbers under one business is read first: if consent must be per number, the opt-in moves
from the profile to (profile, store) in this PR.

- `create_notification` queues one `whatsapp.send` beside its `push.send`s when the recipient is linked, opted
  in, `notifications_whatsapp` is on and the order's store has a live number, so "one message per (order, event)"
  is the notification's own idempotency. The message goes out **from the order's café's number**.
- `domain/notifications.ts`: each customer template gains its WhatsApp template name and parameters
  (`order.placed` with the pickup time, `order.ready`, `order.rejected`, `order.cancelled`, the pre-order
  reminder), in English (the user), and the buttons ("View order", which opens the website, and "Call the café").
  The handler sends through the port, retries with backoff, then dead letters; it counts the month's templates
  against `whatsapp_monthly_template_cap` and sends nothing past it.
- The migration turns `notifications_whatsapp` on; nothing is sent until a café's number is live and the cap is
  above 0.

Tests: READY sends one message and a repeated READY none; an opted-out or unlinked customer gets none; an order
at a café with no live number sends none; the message leaves from the right café's number; the cap; a provider
failure retries and then lands in the dead letters; flag off sends nothing; no phone number in a job's payload or
a log.

Docs: `docs/JOBS.md`, `docs/CONFIGURATION.md`, `docs/LOGGING.md`,
[ADR-010](../docs/adr/010-polling-plus-web-push.md) (a third channel). Intent: `--server minor`.

**Done when** an opted-in customer's order going READY produces exactly one message on the fake within a minute,
from that café's number.

### PR 22 — WhatsApp: the bot, and the café's own number (P7-B.3b)

- [ ] Merged

`/before-write`: schema-guard, expected NEW TABLE (`whatsapp_chats`) and EXTEND (`stores`).

- Migration `<ts>_whatsapp_chats.sql`: a chat is one customer at one café, `(store_id, wa_id)`: its mode (`BOT`
  or `STAFF`), its last inbound time; `stores.support_whatsapp_number` (optional: a number the café itself
  answers on a phone); the `whatsapp_chat` flag.
- `domain/whatsappBot.ts`: a pure function from (the chat, the inbound message, what the store and the linked
  profile's orders look like) to the replies and the chat's next state. **The website comes first and keeps
  coming back** (the user, 15 December 2026):
  1. the greeting's first message is the café's name, its open state and one link button, **Order on the
     website**, to that store's page;
  2. the second has three reply buttons: **Message the café**, **Call** (a contact card with `contact_phone`) and
     **My orders**;
  3. a list under them holds **Order in WhatsApp** (once PR 25 is on) and **Help**;
  4. every reply about ordering, a closed café's next opening included, ends with the website link.
- "My orders" and "Where is my order" answer a linked chat only, through `order.service.ts` as that profile and
  for this café's orders; an unlinked chat is offered the link. "menu" or "hi" at any time starts again.
- **Message the café**, first of its two ways: when the café has a `support_whatsapp_number`, the bot answers
  with a link to chat with the café on that number. Its field sits beside the contact phone on Manage → Profile
  (`store.profile`). Without one, and until PR 23, the button is not offered.
- The worker's handler loads the state, calls the function, sends the replies from the café's number, saves the
  state.

Tests: `whatsappBot.test.ts` as a table of conversations (first contact, a closed store, each button, a café
with and without its own number, a linked and an unlinked "My orders", someone else's order id is "not found",
another café's order is not listed); the website link is in every ordering reply (a property over the table); the
handler's idempotency on a redelivered message.

Docs: `docs/JOBS.md`, `docs/SCHEMA.md`, `docs/API.md`, `docs/ARCHITECTURE.md` (the flow),
`docs/COMPONENTS.md`. Intent: `--server minor --client minor`.

**Done when** a first message to a café's number gets that café's greeting on the fake with the website button
first, and "My orders" in an unlinked chat lists nothing.

### PR 23 — WhatsApp: the inbox for "Message the café" (P7-B.3b)

- [ ] Merged

`/before-write`: schema-guard, expected NEW TABLE (`whatsapp_messages`) and EXTEND (`stores`).

- Migration `<ts>_whatsapp_messages.sql`: messages scoped to a store, kept 90 days by a purge schedule;
  `stores.whatsapp_inbox_enabled` (default true); `hand_back_chats(p_now)` in the sweep (24 hours without a staff
  reply).
- **Message the café**, its second way, and both together (the user, 15 December 2026): with the inbox on, the
  button sets the chat to `STAFF` and the bot stops answering it. A café with the inbox on **and** its own number
  gets one question first, "Message here" or "Chat with the café directly". A café may switch the inbox off
  (`settings.edit`) and keep only its own number; with neither, the button is not offered.
- "Report a problem" on an order opens a complaint (PR 07) and hands over with the order attached, when the inbox
  is on; "Back to the menu" hands back.
- Server: `GET /api/stores/:storeId/chats`, `GET …/chats/:id/messages`, `POST …/chats/:id/messages`
  (`chat.reply`; 409 `CHAT_WINDOW_CLOSED` once 24 hours have passed since the customer last wrote),
  `POST …/chats/:id/release`. A customer's number is never in a list (the name WhatsApp gives, and the order's
  token when there is one).

Tests: the handover each way; each of the four combinations of inbox and own number; a reply inside and outside
the 24 hours; store isolation on every route; a STAFF member of another store sees nothing; the purge; message
text never logged.

Docs: `docs/API.md`, `docs/SCHEMA.md`, `docs/PERMISSIONS.md`, `docs/JOBS.md`, `docs/CONFIGURATION.md`.
Intent: `--server minor`.

**Done when** a message sent after "Message here" is readable through the store's route and a staff reply
reaches the fake from the café's number.

### PR 24 — Client: the WhatsApp inbox, and a store's link and QR code (P7-B.3b)

- [ ] Merged

An implementer builds it. A WhatsApp tab beside the board on `/staff/:storeSlug` (a lazy chunk, absent when the
inbox is off): the chats waiting, a thread, a reply box that says when the 24 hours have closed, "Hand back to
the bot"; polled through `useResource`, paused when hidden. Manage → Profile shows the café's `wa.me/<its
number>` link and its QR code (`QrCode`) to print, and Manage → Settings the inbox switch. The PR's one-line
migration turns `whatsapp_chat` on.

Tests: units (the list, a thread, the closed window, the empty and error states, the tab hidden with the inbox
off); Hindi coverage; visual gate.

Docs: `docs/COMPONENTS.md`, `docs/FRONTEND_STRUCTURE.md`. Intent: `--client minor`.

**Done when** the roadmap's line holds on staging: "Message the café" reaches the staff inbox and their reply
reaches the customer.

### PR 25 — WhatsApp: an order in the chat, with list messages (P7-B.3c)

- [ ] Merged

`/before-write`: reuse-scout, expected EXTEND (`domain/whatsappBot.ts`, `whatsapp_chats`). No Meta catalogue and
no sync job (the user, 15 December 2026): the bot reads the same menu the website serves.

- `whatsapp_chats.cart` (the items and quantities, bounded by `max_lines_per_order`); the `whatsapp_ordering`
  flag.
- The bot's "Order in WhatsApp": the categories as a list, then a category's items with their prices, nine to a
  message and a "More" row; a tap on an item asks how many (1, 2, 3, or a typed number up to the store's
  `max_quantity_per_item`); then "Add more" or "Review and pay". An unavailable item is not listed.
- **What the chat does not do is sent to the website**, with the item's own link: an item with a required option
  group, any choice of options, a note, and every pre-order. Each list message says "Photos, options and
  pre-orders are on the website" above that link.
- The chat's cart holds no price: "Review and pay" (PR 26) is where the website prices it.

Tests: `whatsappBot.test.ts` gains the ordering conversations (browse, add, change a quantity, an item that needs
an option, a pre-order, an item sold out between the list and the tap, the line limit); every ordering message
carries the website link; flag off leaves "Order in WhatsApp" out of the list.

Docs: `docs/ARCHITECTURE.md`, `docs/SCHEMA.md`. Intent: `--server minor`.

**Done when** two plain items are added through the fake and "Review and pay" is offered, and an item that needs
a size is answered with its website link instead.

### PR 26 — WhatsApp: the cart handoff, end to end (P7-B.3c)

- [ ] Merged (the user merges)

`/before-write`: schema-guard, expected NEW TABLE (`cart_handoffs`). It links an identity at checkout, so the
user merges it; a `claude-security` scan of its diff.

- Migration `<ts>_cart_handoffs.sql`: the store, the items and quantities, a hashed token, a 30-minute expiry,
  `read_at`, the chat it was sent to (server-side only), the order it became; a purge.
- "Review and pay" turns the chat's cart into a handoff and replies with a link button to
  `/cart?handoff=<token>`; the chat's cart is then empty.
- `GET /api/cart-handoffs/:token` (public, `floodLimiter`, `no-store`): the items, once; unknown, spent and
  expired are the same 404.
- Client: the cart page reads `?handoff=`, merges it into that store's cart through `cartRules.ts` (another
  store's cart goes through `ReplaceCartSheet`), flags an item that is sold out or changed instead of dropping
  it, removes the parameter from the URL and keeps the handoff's id with the cart.
- Checkout sends the handoff's id. When the order is placed, if the account's phone is the number of the chat the
  handoff went to, that chat is linked and the number verified; otherwise nothing is linked and the order page
  offers "Get updates on WhatsApp". The chat's number never reaches the browser.
- The migration turns `whatsapp_ordering` on.

Tests: a handoff is read once; a forwarded link links nobody; the matching number links and verifies; an expired
token; a sold-out item is flagged; prices come from the database, not the handoff; `e2e/whatsapp.spec.ts` with
the API mocked: the cart opens ready to pay, a guest signs up and returns to it.

Docs: `docs/API.md`, `docs/SCHEMA.md`, `docs/COMPONENTS.md`, `docs/ARCHITECTURE.md`.
Intent: `--server minor --client minor`.

**Done when** the checkpoint after this PR passes.

## Waits for P5, as an outline

Not pull requests yet; each is written out when the P5 PR it names is in `dev`.

1. **The café's failures on a pre-order** (P5 PR 18; a money PR). An order not `READY` by `pickup_until` refunds
   100% automatically (the SLA breach, measured from the pickup time); an uncollected pre-order expires at
   `pickup_until` plus the pickup window and the café is paid. PR 14b has already built the customer's cancel, a
   skipped run and a moved one.
2. **A complaint's refund** (P5 PRs 11 and 18; a money PR). A refund of a collected order is a refund after
   settlement, which P5's ledger has no posting for yet. Then `decide_complaint` gains `REFUNDED`, and
   `refund_reason` a complaint value.
3. **The no-show limit** (P5 PR 18). `no_show_limit` expired orders in 30 days suspend pre-ordering for 30 days,
   with the message and the appeal to the grievance officer.
4. **Cancel and "ask for a refund" from the chat, and the `refund.processed` template** (P5 PRs 11 and 16). The
   bot offers exactly what the order DTO's `cancel` block allows.
5. **The collection line beside Pay** (P5 PRs 12 and 18): "Collect within 30 minutes of ready" from the store's
   `pickup_window_minutes`, next to the cancellation line P5's PR 12 adds, with "View policy" opening `/policies`.

## Later: a one-time code by SMS, as an outline

The user wants this planned, not built now (15 December 2026). Until then a number is checked for shape, and
linking a WhatsApp chat (PR 20) is the only thing that proves one.

- **What starts it:** the SMS provider of roadmap decision 7, with its DLT registration (the long wait, begun in
  P4), is live; or wrong numbers start to cost something (no-shows nobody can call, complaints from numbers that
  do not exist); or live payments (P5.11) are near.
- **What it builds:** `integrations/sms/` (a port, a fake, the provider's adapter); a codes table like PR 20's
  (hashed, five minutes, a cap on tries); `POST /api/me/phone/verify` and `…/verify/confirm`, rate limited per
  account, per number and per address; the confirm sets `profiles.phone_verified_at`, the column PR 20 adds, so
  a chat link and a code are two proofs of one fact. Changing the number clears it.
- **The rule it turns on**, to be decided then: verify at sign-up (nobody enters with a wrong number, and
  sign-up fails whenever SMS does), or before the first order (sign-up never depends on SMS). The plan's default
  is before the first order, with "Verify on WhatsApp instead" beside it.
- **What it costs:** a charge per message, a template registered under DLT, and one more thing that can be down
  at the moment someone wants to order; the fake keeps the suite and local runs free of it.

## What P7-B hands to P7

P7 starts later, so its plan is corrected for these when its first PR is prepared:

- **Analytics (P7 PRs 06, 07).** A pre-order's day is its pickup day's `business_date`; a store-day counts
  complaints; "late" for a pre-order is measured from `pickup_until`.
- **The wait (P7 PR 08).** History and the rush factor leave out pre-orders, as the live queue already does.
- **The menu page (P7 PRs 01, 11).** The banner is the first thing on it; "Your usuals" and "Recommended for you"
  go under it, and each rail's skeleton is measured with the banner present.
- **The recommender (P7 PRs 09, 10).** A pre-order item is recommended only while its run is open. Trending keeps
  its own small query until the rollups can feed it.
- **The admin console (P7 PRs 18–20).** The feature switches, escalated complaints, platform notices and a
  store's WhatsApp number move from `Admin.tsx` into it; `GET /api/admin/flags` already exists, so P7's PR 18 adds
  only the editing of a flag's rules (chosen cafés, roles, a percentage); blocking an account also unlinks its WhatsApp chat.
- **Reviews (P7 PRs 02–05).** A complaint and a review of the same order are separate; the review prompt is not
  sent for an order with an open complaint. A review's photo, if one is ever wanted, has PR 07b's private path.

## Decisions

Answered ones are the user's, 15 December 2026; where one overturns a default of
[the roadmap's table](ROADMAP.md#decisions-needed), that row is updated too. The rest are defaults the plan is
written for, put to the user the same day and left as they are; a different answer changes the PRs named.

| #   | Decision                                        | Answer or default                                                                                                                                                                                                                                                                                                                                                                                            | Applies to                                                   |
| --- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| D1  | When P7-B is built                              | **answered:** before the rest of P7                                                                                                                                                                                                                                                                                                                                                                          | all                                                          |
| D2  | P7-B and P5                                     | **answered:** side by side; a PR here waits only for the P5 PR it names                                                                                                                                                                                                                                                                                                                                      | 11, 12, 14b, 26                                              |
| D3  | Existing accounts with no phone                 | **answered:** production has none; staging's are asked at checkout; the column becomes `not null`                                                                                                                                                                                                                                                                                                            | 03, 03b                                                      |
| D4  | Verifying a phone number                        | **answered:** shape only now, a linked chat verifies; an SMS code is planned for later (roadmap 22)                                                                                                                                                                                                                                                                                                          | 03, 20, [Later](#later-a-one-time-code-by-sms-as-an-outline) |
| D5  | The STANDARD policy without a fee               | **answered:** free until acceptance or 2 minutes after paying, then not offered                                                                                                                                                                                                                                                                                                                              | 05                                                           |
| D6  | Who decides a complaint at a store              | **answered:** MANAGER and OWNER                                                                                                                                                                                                                                                                                                                                                                              | 07, 08                                                       |
| D7  | A photo with a complaint                        | **answered:** yes, through a private media path built now                                                                                                                                                                                                                                                                                                                                                    | 07b, 08                                                      |
| D8  | A pre-order while the store is closed or paused | **answered:** allowed; the window is the rule                                                                                                                                                                                                                                                                                                                                                                | 11                                                           |
| D9  | When pre-orders go live                         | **answered:** the flag stays off until a customer can cancel in the app, and the PR that builds that turns it on                                                                                                                                                                                                                                                                                             | 09–14b                                                       |
| D10 | WhatsApp number                                 | **answered:** a number per café (overturns roadmap 25)                                                                                                                                                                                                                                                                                                                                                       | 19–26                                                        |
| D11 | Ordering inside WhatsApp                        | **answered:** the bot's own list messages, and the website pushed harder (overturns roadmap 26)                                                                                                                                                                                                                                                                                                              | 22, 25, 26                                                   |
| D12 | "Message the café"                              | **answered:** both: the inbox on `/staff`, and the café's own number (roadmap 27)                                                                                                                                                                                                                                                                                                                            | 22–24                                                        |
| D13 | The language of WhatsApp templates and the bot  | **answered:** English first; Hindi with P14                                                                                                                                                                                                                                                                                                                                                                  | 21, 22, 25                                                   |
| D14 | Pre-orders: mixing, acceptance, cancelling      | roadmap 24 (the user, 14 December 2026): ordered and paid separately; free cancel until the cutoff; they skip acceptance                                                                                                                                                                                                                                                                                     | 11–14b                                                       |
| D15 | WhatsApp provider                               | roadmap 7 (the user): Meta's Cloud API directly, with a monthly cap on templates                                                                                                                                                                                                                                                                                                                             | 19–26                                                        |
| D16 | Whose Meta account holds a café's number        | a default, and the plan's recommendation for the pilot: the platform's business account (one verification, one token, one webhook, templates approved once, nothing for a café to do). A café's own account, through Meta's embedded sign-up, is worth its cost once the account's number limit is near, a café wants to own or pay for its number, or Meta refuses a café's display name under the platform | 19                                                           |
| D17 | Branch model                                    | a default: straight into `dev`, no `feat/P7B`                                                                                                                                                                                                                                                                                                                                                                | all                                                          |
| D18 | Phone for staff and admin accounts              | a default: required for everyone who signs up (roadmap 22)                                                                                                                                                                                                                                                                                                                                                   | 03                                                           |
| D19 | The heading over uncategorised items            | a default: "More items"                                                                                                                                                                                                                                                                                                                                                                                      | 01                                                           |
| D20 | The customer's ETA under the prep order         | a default: it keeps counting from placement (roadmap 29)                                                                                                                                                                                                                                                                                                                                                     | 04                                                           |
| D21 | What the banner may advertise                   | a default: a store's own promotions and platform notices; no paid placement, no ad network (roadmap 23)                                                                                                                                                                                                                                                                                                      | 15–18                                                        |
| D22 | Admin screens before the console exists         | a default: sections of `Admin.tsx`                                                                                                                                                                                                                                                                                                                                                                           | 04b, 08, 18, 19                                              |
| D23 | Hindi on the new staff screens                  | a default: written with each PR and read by the reviewer who read the staff section, before each flag goes on in production                                                                                                                                                                                                                                                                                  | 08–24                                                        |
| D24 | The lawyer's answers                            | roadmap 28: asked before live payments (P5.11); until then the rules stand as written, with no fees                                                                                                                                                                                                                                                                                                          | 05–07                                                        |
| D25 | When a flag goes on                             | **answered:** each turns itself on in the PR that finishes its feature; an admin switches any of them off or on from the admin page                                                                                                                                                                                                                                                                          | 04b, 14b, 18, 21, 24, 26                                     |

## ADRs this plan touches

One is new: ADR-013, WhatsApp on Meta's Cloud API with a number per café held by the platform's business account,
written by PR 19 (D10–D12, D15, D16, the cost cap, what a café's own Meta account would take). Two are amended:
[ADR-006](../docs/adr/006-media-s3-cloudfront.md) by PR 07b (a private prefix CloudFront cannot read, served
through the API) and [ADR-010](../docs/adr/010-polling-plus-web-push.md) by PR 21 (WhatsApp is a third channel
behind the same notification rows). The plan leans on [ADR-001](../docs/adr/001-brands-own-stores.md) (a window,
an announcement and a WhatsApp number belong to a store), [ADR-002](../docs/adr/002-outbox-pgmq-pg-cron.md) (one
more queue, sweeps in the existing minute job), [ADR-004](../docs/adr/004-rupees-and-paise.md) and
[ADR-012](../docs/adr/012-staff-section-in-hindi.md).

## CLAUDE.md edits, aggregated

| Section | Change                                                                                                                                            | PR         |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| §2      | Stock and order-window races are settled inside `create_checkout`; `place_order` is gone (with P5's PR 09)                                        | 11         |
| §2      | What a MANAGER may now do at a store (complaints, pre-orders, the banner); an ADMIN reads escalated complaints and sets a store's WhatsApp number | 07, 09, 19 |
| §2c     | The banner and a pre-order's state are cached public reads whose TTL ends at their next change                                                    | 15         |
| §9      | A complaint's photo is private: never through `FoodPhoto` or `/media`, only through the API                                                       | 07b        |
| §9      | `wa.me` is a link a customer follows, not a runtime host; a banner slide never links outside the app                                              | 17, 20     |
| §19     | Never log a WhatsApp id or a message's text                                                                                                       | 19         |

## Closing P7-B

Once every box is ticked: on a fresh `origin/dev`, the gate in both packages, `pnpm run e2e:chromium`, the WebKit
smoke, a `claude-security` scan of the phase's changes and `/break` (P7-B adds an unauthenticated webhook, free
text and photos from customers, private media, identity linking, a public token route and a new way into
checkout), with fixes as normal PRs. Every flag of the phase is listed with its state; one still off needs its
reason written here. The outline in [Waits for P5](#waits-for-p5-as-an-outline) moves into the P5 plan, or stays
here if P5 is not there yet, in which case this file is kept until it is done. Then the roadmap's P7-B section
gets its done mark and this file is deleted ([docs/README.md](../docs/README.md)).

The check on staging, from a low-end Android phone: the roadmap's "Done when" of each of the eight steps, as
changed by [Where P7-B differs](#where-p7-b-differs-from-the-roadmap), less the lines that wait for P5.

## User steps (cannot be done from the repository)

- **Now, once:** Meta's business verification for the platform, and the five utility templates submitted for
  approval (they are shared by every café's number). Record the per-message price and the monthly cap with
  roadmap decision 7.
- **Now, for the pilot café, then for each café:** a phone number that is not in use on WhatsApp, registered in
  the platform's Meta business account with the café's display name, which Meta approves. Then type its id into
  the admin page (PR 19) and set it live. This is the longest wait in the phase, and it repeats per café.
- **Now:** send the roadmap's six [questions for a lawyer](ROADMAP.md#questions-for-a-lawyer) (decision 28).
- Review and merge PRs 03, 05, 07b, 11, 14b, 19, 20 and 26.
- Before PR 03b: run its count on staging and say when it is zero.
- After PR 07b merges: approve its `infra.yml` apply for staging, then production (the CloudFront policy).
- Before the release that carries PR 06: type the grievance officer and the seller's legal name and address into
  the admin settings, on staging and then production.
- Before PR 19's release: set the WhatsApp secrets on staging, then production (`docs/DEPLOYMENT.md`), and point
  Meta's webhook at each.
- Walk the checkpoints marked "user". No flag needs turning on (D25); the "Feature switches" section of the admin
  page turns one off if a walk goes wrong.
- Have the Hindi of the new staff screens read before their flags go on in production (D23).

## Risks and gotchas

- **Two phases in one function.** `create_checkout` and `confirm_payment` are P5's; PR 11 re-creates both, and PR
  14b adds a branch to P5's `cancel_order`. Each starts from the body on `dev` that day, keeps P5's whole test
  suite green untouched, and is the user's to merge. If P5 has a PR open on the same function, ours waits.
- **A cutoff is a promise about a second.** The comparison is `now()` inside the transaction, under the run's
  lock; a test at the boundary, concurrent, is part of PRs 11 and 14b and must be seen failing with the check
  moved into the service.
- **Pre-orders are built long before they are live.** PRs 09–14 sit behind `order_windows` until P5's PR 16
  lands. If P5 slips, so does the feature; nothing here works around that, by the user's choice.
- **A flag turned on by a migration reaches production with the release.** That is the point, and it moves the
  gate: each finishing PR's checkpoint on staging is the last look before the release that carries it. If
  production must wait, the admin switches the flag off there after the release, or the release waits.
  `announcements` is the one that shows something to every customer at once (the automatic slides).
- **`not null` on a column a trigger fills.** PR 03b is safe only if every path that makes a profile passes a
  number; a missed one fails sign-up for everyone who takes it. The walk of sign-up and both invites is its
  guard.
- **No fee changes what P5 builds next.** PR 05 should merge before P5's PR 16 opens, so its tests are written
  for 100%-or-refused from the start.
- **Free text and photos from customers reach staff screens** (complaints, chat). Text renders as text, never as
  HTML, and is bounded, rate-limited and never logged; a photo is re-encoded by the pipeline before anyone sees
  it; `/break` tries both.
- **One wrong line in a bucket policy publishes or hides every photo.** PR 07b narrows what CloudFront may read
  from the whole bucket to `stores/*`: menu photos must still load, and a private key must be 404, both checked
  on staging before production's apply.
- **The webhook is the first route anyone on the internet may post to.** A bad signature costs one HMAC and no
  database write; the body limit applies before it.
- **A phone number proves nothing until a chat is linked.** Anything that reads "the customer's WhatsApp" goes
  through `profiles.whatsapp_id`, never `profiles.phone`.
- **A number per café is a queue at Meta per café.** Display-name approval can take days and be refused, a
  number already on WhatsApp must be removed from it first, and a business account has a limit on its numbers
  that grows only with verification. A café without a live number loses nothing but WhatsApp: push and the
  website work as before.
- **Many numbers, one business.** Meta's opt-in and quality rating may be counted per number; PR 21 reads the
  rule first and moves the opt-in per café if it must. One café's blocked number must not stop another's.
- **Ordering by list message is slow by design.** Ten rows a message, no photos, no options. It is there for the
  customer who will not leave the chat; if nobody uses it, `whatsapp_ordering` goes off and PR 26's handoff goes
  with it.
- **Templates cost money per message.** `whatsapp_monthly_template_cap` starts at 0, so nothing is sent until
  someone chooses a number.
- **The banner sits where the LCP is measured.** One eager image, a reserved height, no auto-advance; PR 17 is
  not done until `perf-auditor` says the budget holds.
- **A shorter cache is more requests.** The computed TTL only ever shortens a read near a boundary; the 60-second
  cap applies only while a trending slide exists.
- **Grouping must not starve anyone.** The prep order measures the gap from a group's first order; the property
  test for that bound is the guard, and `prep_group_minutes` at 0 is the way out.
- **Uncategorised is an empty string on the wire and null in the database.** The serializer is the only place
  that converts, and the parity check covers it.
