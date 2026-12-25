# P7-B — Requested changes: implementation plan

The PR-by-PR plan for [ROADMAP.md P7-B](ROADMAP.md#p7-b-requested-changes-added-14-december-2026): eight changes
the user asked for on 14 December 2026 (an optional menu category, a required phone number, WhatsApp, a store
banner, pre-orders, a sign-up that is easy to find, the order policies, and a prep order that groups alike dishes).
The roadmap says what each builds and why; this file says in which order, in which pull requests, with which
files, tests, docs and checks, and where P7-B builds something different from the roadmap's text (each with its
reason and what picks it up). When a PR merges, tick its box here and collapse its section to a sentence and links
([docs/README.md](../docs/README.md)).

> **Status: built except 03b** (25 December 2026). Merged: parts 01–08 except 03b (#290–#308), the café's side of
> pre-orders (09, 10: #311), the banner and announcements (15–18: #321, #330) and WhatsApp (19–25: #322, #325,
> follow-ups #340); all released by 25 December 2026. Merged on 25 December 2026 and not yet released: pre-orders
> for customers (11–14: #353, #354), cancelling a pre-order and `order_windows` going on (14b: #365), and the
> WhatsApp cart handoff with `whatsapp_ordering` going on (26: #367). Left: `profiles.phone` `not null` (03b, not
> started), the [outline that waited for P5](#waits-for-p5-as-an-outline), and [closing](#closing-p7-b).
>
> The shape the user decided on 15 December 2026 ([Decisions](#decisions)):
>
> - **P7-B is built before the rest of P7.** So nothing here may lean on
>   [P7's plan](P7_INSIGHTS_AND_ENGAGEMENT.md): there are no analytics rollups, no reviews and no admin console
>   yet. [What P7-B hands to P7](#what-p7-b-hands-to-p7) lists what that plan must then take into account.
> - **It runs beside P5, not after it.** P5 resumed on 14 December 2026 (its PRs 07–13, the paid path, are in
>   progress and none is merged). Of the 30 PRs here, four name a P5 PR they wait for (11, 12, 14b and 26; 13 and
>   14 follow 11) and the other 24 need nothing from P5 ([Build order](#build-order)). Four pieces need a P5 PR
>   that is further away and are written as an outline ([Waits for P5](#waits-for-p5-as-an-outline)). Those P5 PRs
>   are all merged now.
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
| Menu category    | `menu_items.category` and `order_items.category` are `not null`; `createMenuItemSchema` requires it; `groupByCategory` (`menu.service.ts`) builds the menu; 17 client files read it                                  | Optional; a blank one is the category "Others"                                                                                             |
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

> **Grouped on 18 December 2026** (the user: the rest of P7-B in a few PRs, within the size limit of 70 files or
> 5000 lines). PRs 01–08 are merged (03b aside). The rest ship as **six pull requests**, each carrying the parts the
> table below names; every part keeps its own section, tick and "Done when", and the table after this one is now the
> order of the parts. Branches `feat/p7b-g<N>-<slug>`, titles `P7-B PR G<N> — <title>`. One session builds them, one
> at a time.
>
> | PR  | Parts                                                 | Waits for                                | Merge | Size (lines) |
> | --- | ----------------------------------------------------- | ---------------------------------------- | ----- | ------------ |
> | G1  | Pre-orders, the café's side: 09, 10                   | –                                        | agent | ~1650        |
> | G2  | The store banner and announcements: 15, 16, 17, 18    | G1 (16 reads 09's runs)                  | agent | ~2750        |
> | G3  | WhatsApp core: 19, 20, 21                             | Meta's approval to go live, not to merge | user  | ~2300        |
> | G4  | WhatsApp in the chat: 22, 23, 24, 25                  | G3                                       | agent | ~3000        |
> | G5  | Pre-orders, the customer's side: 11, 12, 13, 14       | G1, P5 PRs 09 and 12                     | user  | ~3250        |
> | G6  | Cancelling a pre-order, and the cart handoff: 14b, 26 | G4, G5, P5 PRs 12 and 16                 | user  | ~1600        |
>
> 03b rides with the first group that opens after staging counts no profile without a phone (its own precondition).
> G1–G4 need nothing from P5 and went first: all four are merged (#311, #321 with #330, #322, #325 with #340). The
> P5 PRs that G5 and G6 waited for are merged too. G5 ships as two PRs, G5a #353 (server) and G5b #354 (client), and
> G6 as G6a #365 and G6b #367, stacked in that order; all four were merged on 25 December 2026.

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
| 05b | The customer cancels their own order                                           | P7-B.7     | 05               | main        | user  | 24 / 750  |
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

- [x] Merged ([#290](https://github.com/The-KhaNha/KhaNha/pull/290), 15 December 2026)
- [x] PR 01b merged: "Others" instead of none ([#291](https://github.com/The-KhaNha/KhaNha/pull/291), 15 December 2026)

PR 01 made `category` nullable and listed such items last under "More items". The same day the user decided an item
saved without a category goes in a real category, "Others" (D19), so **PR 01b** (`20261215110244_others_category.sql`)
turns every null into `'Others'`, makes both columns `not null` again with `'Others'` as the default
(`OTHERS_CATEGORY`, `menuItem.schema.ts`, with a test that the two agree), and drops the "More items" group and the
DTO's `uncategorised` flag, which never reached production. What stays from PR 01: `category` optional on create,
`null` on an edit (now "move to Others"), the editor's optional field, the blank checks, and the blank-safe labels; `CACHE_PREFIX` goes to `v7`, as the menu shape changed back.
See [ROADMAP P7-B.1](ROADMAP.md#p7-b1-optional-menu-category), `docs/API.md` and `docs/SCHEMA.md`.

### PR 02 — Sign-up that is easy to find (P7-B.6)

- [x] Merged ([#293](https://github.com/The-KhaNha/KhaNha/pull/293), 15 December 2026)

The sign-in and sign-up pages offer each other as a full-width button (`AuthCard`'s `secondary`), and a wrong sign-in
carries the typed email into the sign-up draft, never into the URL. See `docs/COMPONENTS.md` (`AuthCard`) and the e2e
case in `forms.spec.ts`.

### PR 03 — Required phone number (P7-B.2)

- [x] Merged ([#295](https://github.com/The-KhaNha/KhaNha/pull/295), 16 December 2026)

A phone number is required to sign up and to place an order, not to price a cart. `PATCH /api/me` changes it from a
sheet on the profile, and a profile with none takes the number its next order is placed with, never over an existing
one. Production had no accounts; a staging account without a number is asked at checkout. A phone change writes no audit
row, so no number lands in an append-only table. See `docs/API.md` (`PATCH /me`), `docs/LOGGING.md` and
`docs/COMPONENTS.md` (`PhoneSheet`).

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

- [x] Merged ([#300](https://github.com/The-KhaNha/KhaNha/pull/300), 16 December 2026)

Orders placed within a store's `prep_group_minutes` (default 5, 0 = off) are lined up same dish, then same category, then
oldest; the board follows that line and marks each batch "Cook together". "Others" counts as no category. PR 11 leaves
an order of an open pre-order run out of the line (`prep: null`). See `docs/API.md` ("The prep order"),
`docs/CONFIGURATION.md` and `docs/COMPONENTS.md`.

### PR 04b — Admin: feature switches (P1.7, P7.4)

- [x] Merged ([#301](https://github.com/The-KhaNha/KhaNha/pull/301), 16 December 2026)

`/admin` has a "Feature switches" section over `GET /api/admin/flags`: each flag in plain words, who changed it last, and
a switch that asks before turning one off. A new flag's migration writes its description as "… When off, …", which the
confirm sheet shows. See `docs/API.md` ("GET /admin/flags"), `docs/COMPONENTS.md` and `docs/CONFIGURATION.md`.

### PR 05 — No cancellation fees (P7-B.7)

- [x] Merged ([#302](https://github.com/The-KhaNha/KhaNha/pull/302), 17 December 2026)

Every cancellation refunds everything or is refused: the maximum fee is 0, and the Standard policy is free for
`standard_cancel_minutes` (1 by default, an admin's site setting), then not offered; preparing ends it early. See
`docs/PAYMENTS.md` "Cancellation policies" and `docs/CONFIGURATION.md`.

### PR 05b — The customer cancels their own order (P7-B.7)

- [x] Merged ([#303](https://github.com/The-KhaNha/KhaNha/pull/303), 17 December 2026)

**Cancel order** on the order page and `POST /orders/:id/cancel`, the customer only, judged by the policy the order was
placed under; the minutes count from placing, and preparing ends them. An order with an online payment is refused: its
refund is P5 PR 16. See `docs/API.md` and `docs/PAYMENTS.md` "Cancellation policies".

### PR 06 — The policies page and the grievance officer (P7-B.7)

- [x] Merged ([#304](https://github.com/The-KhaNha/KhaNha/pull/304), 17 December 2026)

`/policies` is public: cancellation, refunds, no-shows, complaints, the grievance officer and the seller, with the numbers
and the names read from `legal` in `GET /api/config` (seven site settings, empty until an admin types them in). **The user
fills them in on `/admin` right after the release that carries this deploys.** See `docs/API.md` and
`docs/CONFIGURATION.md`.

### PR 07 — Complaints: the rows, the report, the decision, the escalation (P7-B.7)

- [x] Merged ([#305](https://github.com/The-KhaNha/KhaNha/pull/305), 17 December 2026)

A customer reports a collected order to its store, or writes to the grievance officer; the store answers within 48 hours or
an admin does. A customer past the review limit goes straight to an admin, and the store never learns of it. API only: the
screens are PR 08. See `docs/API.md` "Complaints", `docs/SCHEMA.md` and `docs/JOBS.md`.

### PR 07b — Private media, and a photo on a complaint (P7-B.7)

- [x] Merged ([#306](https://github.com/The-KhaNha/KhaNha/pull/306), 18 December 2026)

A complaint's photo is private: uploads under `private/`, one WebP without metadata, read only through
`GET /api/complaints/:id/photo` by the people who may read the complaint; CloudFront reads `stores/*` only and answers 404
for `/media/private/`. Applied to staging and checked on 18 December 2026; production's `infra.yml` run comes before
the release that carries it. See `docs/API.md` "Complaints", `docs/DEPLOYMENT.md` "Private photos" and ADR-006.

### PR 08 — Client: report a problem, a store's complaints, the escalations (P7-B.7)

- [x] Merged ([#308](https://github.com/The-KhaNha/KhaNha/pull/308), 18 December 2026)

A customer reports a problem with a photo from the order page; a store's managers answer it on the Complaints tab of Manage; an
admin decides the escalations on the admin page. See `docs/COMPONENTS.md` and `docs/FRONTEND_STRUCTURE.md`.

### PR 09 — Order windows: the rows, the runs, the Manage API (P7-B.5)

- [x] Merged ([#311](https://github.com/The-KhaNha/KhaNha/pull/311), 19 December 2026)

A café's pre-orders (`order_windows`, their items and dated runs), the daily job that fills the runs, the six Manage
routes behind `preorders.manage`, and the `order_windows` flag, still off. An item may be in several live pre-orders.
See `docs/SCHEMA.md`, `docs/API.md` and `docs/JOBS.md`.

### PR 10 — Client: Pre-orders in Manage (P7-B.5)

- [x] Merged ([#311](https://github.com/The-KhaNha/KhaNha/pull/311), 19 December 2026)

The Pre-orders tab in Manage, in Hindi and English. See `docs/COMPONENTS.md` and `docs/FRONTEND_STRUCTURE.md`.

### PR 11 — Placing a pre-order; notes by the café's choice (P7-B.5)

- [x] Merged ([#353](https://github.com/The-KhaNha/KhaNha/pull/353) and [#354](https://github.com/The-KhaNha/KhaNha/pull/354), 25 December 2026)

`/before-write`: schema-guard, expected EXTEND (`orders`, `order_items`, `stores`) and two functions re-created.
It changes checkout, so it is a money PR, with the P5 plan's three proofs (a race, a repeat, the ledger's
integrity check) and a `claude-security` scan of its diff. It starts only when P5's PR 09 is in `dev`.

Migration `<ts>_preorder_checkout.sql`:

- `orders.pickup_from`, `pickup_until` (`orders.window_run_id` came with PR 09, so an edit could already keep the runs that have orders); `order_items.note` (bounded by `LIMITS.noteMax`);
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

- [x] Merged ([#354](https://github.com/The-KhaNha/KhaNha/pull/354), 25 December 2026)

The main agent builds it (it drives checkout), after P5's PR 12 has rewritten `Checkout.tsx`.

- Menu: a pre-order item's chip ("Pre-order · Fri 19:30") and line ("Order by Fri 17:00 · pickup 19:30–20:30",
  or "Orders open Tue 09:00"), through `TimeText`; the option picker and the note field follow the window's and
  the store's switches; the item sheet says what is fixed. An item in more than one open pre-order (the user, 18
  December 2026) shows the soonest pickup on its chip, and its sheet asks which pickup before it is added; the
  public menu's additive `preorder` field is then a list of runs, not one.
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

- [x] Merged ([#353](https://github.com/The-KhaNha/KhaNha/pull/353), 25 December 2026)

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

- [x] Merged ([#354](https://github.com/The-KhaNha/KhaNha/pull/354), 25 December 2026)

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

- [x] Merged ([#365](https://github.com/The-KhaNha/KhaNha/pull/365), 25 December 2026)

`/before-write`: schema-guard, expected EXTEND (`cancel_order`, a column on runs). It decides a refund, so it is
a money PR: the P5 plan's three proofs and a `claude-security` scan. It starts when P5's PR 16 (`cancel_order`
and the customer's cancel route) is in `dev`.

- Migration `<ts>_preorder_cancel.sql`: `cancel_order` gains the window branch, decided on the database clock
  under the order's lock, whatever the store's policy says: a customer's cancel before the run's `cutoff_at`
  refunds 100%, and from the cutoff on it is refused. `order_window_runs.cancel_until`: when the café moves a run
  that has orders, each customer may cancel free until the new pickup time. Skipping a run that has orders
  cancels each of them as the store, 100%, through the same function, one event each.
- Also left here by PR 13's review (PR 353): a moved run that has orders gets its orders' `pickup_from`/`pickup_until`
  moved with it and both sweep marks cleared, so the reminder and the close notice follow the new times
  (`order_window_runs_rearm` clears them only for an empty run today, and `confirm_payment`'s late reminder reads
  `reminded_at`); the worker drops an `order_window.closed` whose `pickupFrom` is no longer the run's; a skipped
  run's orders are cancelled before the close sweep can close it quietly.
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

- [x] Merged ([#321](https://github.com/The-KhaNha/KhaNha/pull/321), 21 December 2026)

Posted slides (`announcements`), at most `max_active_announcements` live, for a store (`announcements.manage`) and
platform-wide (admin), built into an additive `banner` on the menu and store list. See `docs/API.md` and
`docs/SCHEMA.md`.

### PR 16 — The banner's automatic slides (P7-B.4)

- [x] Merged ([#321](https://github.com/The-KhaNha/KhaNha/pull/321), 21 December 2026)

Closing soon, open late, pre-orders open, new on the menu and trending, each switchable per store; the slides are
built on every read from the cached menu. See `docs/API.md` and `docs/CONFIGURATION.md`.

### PR 17 — Client: the store banner (P7-B.4)

- [x] Merged ([#321](https://github.com/The-KhaNha/KhaNha/pull/321), 21 December 2026)

`StoreBanner` on the menu and the store list. See `docs/COMPONENTS.md`. The `perf-auditor` measurement of the
menu's LCP and CLS with a photo slide first was not made with that PR.

### PR 18 — Client: the banner editor, and platform notices (P7-B.4)

- [x] Merged ([#321](https://github.com/The-KhaNha/KhaNha/pull/321), [#330](https://github.com/The-KhaNha/KhaNha/pull/330), 21 December 2026)

The Banner tab in Manage (#321) and "Platform notices" in `/admin` (#330); `announcements` turned on. See
`docs/COMPONENTS.md`.

### PR 19 — WhatsApp: the port, the fake, Meta's adapter, the signed hook, a café's number (P7-B.3a)

- [x] Merged ([#322](https://github.com/The-KhaNha/KhaNha/pull/322), 21 December 2026)

The WhatsApp port with a fake and Meta's Cloud API adapter, the signed webhook, a café's number set by an admin, and
[ADR-013](../docs/adr/013-whatsapp-cloud-api.md). The secrets, Meta's approval and each café's number are the
[user's steps](#user-steps-cannot-be-done-from-the-repository). See `docs/DEPLOYMENT.md` "WhatsApp".

### PR 20 — WhatsApp: linking a chat, and consent (P7-B.3a)

- [x] Merged ([#322](https://github.com/The-KhaNha/KhaNha/pull/322), 21 December 2026)

A chat is linked with a single-use `LINK` code, with an opt-in that `STOP` clears. Since #347 a `LINK` no longer
marks the phone verified. See `docs/API.md` and `docs/PERMISSIONS.md`.

### PR 21 — WhatsApp: order updates (P7-B.3a)

- [x] Merged ([#322](https://github.com/The-KhaNha/KhaNha/pull/322), 21 December 2026)

`order_confirmed`, `order_ready` and `order_cancelled` templates from the café's number, `notifications_whatsapp`
on, `whatsapp_monthly_template_cap` 0 until an admin raises it. No "Call the café" button on a template.

### PR 22 — WhatsApp: the bot, and the café's own number (P7-B.3b)

- [x] Merged ([#325](https://github.com/The-KhaNha/KhaNha/pull/325), [#340](https://github.com/The-KhaNha/KhaNha/pull/340), 23 December 2026)

The bot on each café's number (greeting, order status for a linked chat, the café's own number). See
`docs/API.md`.

### PR 23 — WhatsApp: the inbox for "Message the café" (P7-B.3b)

- [x] Merged ([#325](https://github.com/The-KhaNha/KhaNha/pull/325), [#340](https://github.com/The-KhaNha/KhaNha/pull/340), 23 December 2026)

The staff inbox (`chat.reply`), Meta's 24-hour window, hand-back after 24 hours, messages kept 90 days, a complaint
from the chat. #340 fixed the review's deferred findings. See `docs/API.md`, `docs/SCHEMA.md` and `docs/JOBS.md`.

### PR 24 — Client: the WhatsApp inbox, and a store's link and QR code (P7-B.3b)

- [x] Merged ([#325](https://github.com/The-KhaNha/KhaNha/pull/325), [#340](https://github.com/The-KhaNha/KhaNha/pull/340), 23 December 2026)

The board's WhatsApp tab, the café's own number with its `wa.me` link and QR code, and the inbox switch;
`whatsapp_chat` on. See `docs/COMPONENTS.md`.

### PR 25 — WhatsApp: an order in the chat, with list messages (P7-B.3c)

- [x] Merged ([#325](https://github.com/The-KhaNha/KhaNha/pull/325), 22 December 2026)

Categories and items as list messages, a cart of item ids and quantities. `whatsapp_ordering` stays off until
PR 26's cart handoff.

### PR 26 — WhatsApp: the cart handoff, end to end (P7-B.3c)

- [x] Merged ([#367](https://github.com/The-KhaNha/KhaNha/pull/367), 25 December 2026)

The claim is a `POST`, as the read spends the token.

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

Not pull requests yet. As of 25 December 2026 none is built; the P5 PRs they named (11, 12, 16, 18) are merged, so
each can be written out, the pre-order ones once PR 14b is merged.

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

> **Superseded on 18 December 2026** by P15 (built: #310, #320, #335; see [ROADMAP.md](ROADMAP.md)): the user chose a code sent on WhatsApp,
> not SMS (P15 PR 07). Both plans share `profiles.phone_verified_at`; whichever PR merges first adds it.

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
  store's WhatsApp number move from `Admin.tsx` into it; `GET /api/admin/flags` already exists, and P7's PR 18 is built (#364,
  #369) without the editing of a flag's rules (chosen cafés, roles, a percentage), which is still to do; blocking an account also unlinks its WhatsApp chat.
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
| D5  | The STANDARD policy without a fee               | **answered:** free until acceptance or 1 minute after paying (an admin sets it), then not offered; preparing ends it early                                                                                                                                                                                                                                                                                   | 05                                                           |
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
| D19 | An item saved without a category                | **answered:** it goes in the real category "Others" (PR 01b)                                                                                                                                                                                                                                                                                                                                                 | 01                                                           |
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
- Before PR 03b: run its count on staging and say when it is zero.
- After PR 07b merges: approve its `infra.yml` apply for staging, then production (the CloudFront policy).
- Right after the release that carries PR 06 is deployed (the fields do not exist before it): type the grievance officer and the seller's legal name and address into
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
