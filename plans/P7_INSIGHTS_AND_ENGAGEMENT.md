# P7 — Insights and engagement: implementation plan

The PR-by-PR plan for [ROADMAP.md P7](ROADMAP.md#p7--insights-and-engagement): customers find what they want
faster (their usuals, ratings, recommendations), and restaurants and the platform see what is happening (analytics,
costs, a dashboard, an admin console). The roadmap says what P7 builds and why; this file says in which order, in
which pull requests, with which files, tests, docs and checks, and where P7 builds something different from the
roadmap's text (each with its reason and what picks it up). When a PR merges, tick its box here and collapse its
section to a sentence and links ([docs/README.md](../docs/README.md)).

> **Status, 25 December 2026: started; most of it is not built.**
>
> - **Merged:** the onboarding slice (#177–#180, into `dev` as #184;
>   [Already built](#already-built-the-onboarding-slice-p74a). This file was `P7_4A_ONBOARDING.md` until then, and two
>   migrations and one code comment still cite that name) and PR 18, the [admin console](#pr-18--admin-console-the-shell-flags-and-audit-p74)
>   (#364, #369), released to production on 25 December 2026 (client 0.10.0, server 0.11.0, #373).
> - **Open:** PR 01 (#371), PR 02 (#376, draft, stacked on #371), PR 15 (#372, draft).
> - **Not built:** PRs 03–14, 16, 17 and 19–24.
>
> The user decided the plan's shape on 14 December 2026 ([Decisions](#decisions)):
>
> - **P7 starts after P5.** Nothing here begins until [P5's PRs 07–21](P5_PAYMENTS.md#build-order) are in `dev`, so
>   refunds, commission, the SLA and settlement are real rows when analytics first reads them.
> - **Straight into `dev`**, no phase branch.
> - **Customer features first**: usuals, ratings, then analytics, the recommender, costs, the restaurant dashboard
>   and the admin console.
> - **Review comments are public**, as the roadmap has them.
> - **The recommender is the full v1**, with content-based matching while a store has little history.
> - **The admin console reads CloudWatch** for usage and load; P8's PR 08 already ships those metrics.

## How the team works P7

The standing rules apply (CLAUDE.md §13–§21, `.claude/rules/workflow.md` §21): PR titles `P7 PR <NN> — <title>`,
work branches `feat/p7-<NN>-<slug>` from a fresh `origin/dev`, the size limit of 70 changed files or 5000 changed
lines, at most one schema-changing PR in flight, `/before-write` before anything new, the §13 gate in every package
touched, `/post-change` for a major change, a change intent, and the owning docs in the same PR.

- **Who merges** is the table in workflow.md §21: the agent merges a work PR once `ci-ok` is green and CodeRabbit is
  clear, except the PRs the [build order](#build-order) marks "user".
- **Who implements** is CLAUDE.md §17: the main agent takes every PR that decides who may read or change something
  (most server PRs here read one person's history, a store's money or the whole platform); a `sonnet` implementer
  may take a client PR over finished endpoints.
- **Every store route ships `testStoreIsolation`**, and every user-specific read ships the test that a second
  account gets none of the first one's rows.
- **Every new cached read ships its invalidation and the test that fails without it** (CLAUDE.md §2c). Usuals,
  personal recommendations, analytics, costs and every admin read are never cached.
- **Hindi.** Every new text under `/staff` (the Reviews, Costs and Analytics tabs) goes through `t()` with its Hindi
  in `client/src/i18n/hi.ts`; `i18n/coverage.test.ts` fails otherwise
  ([ADR-012](../docs/adr/012-staff-section-in-hindi.md)). Customer screens and `/admin` stay in English until P14.
- **Budgets.** Charts, the Analytics tab and each admin section are lazy chunks; `pnpm run check:bundle` and
  `client/perf-budget.json` decide, and a rail's skeleton matches the rail so nothing shifts.

## Where P7 starts

Read from `dev` on 14 December 2026, and from the P5 plan for what its PRs 07–21 add.

| Area             | Today                                                                                                                                                                                                              | P7                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Analytics        | None. `order_items.category` is snapshotted "for analytics"; `orders.business_date` is the store-local day (04:00 rollover)                                                                                        | Daily and hourly rollups rebuilt per store-day, a read API, CSV                                   |
| Order times      | `created_at`, `estimated_ready_at`, `pickup_verified_at`. P5 adds `paid_at`, `promised_ready_at`, `sla_deadline`, `commission_bps` (PR 08), `sla_breached_at`, `ready_at`, `pickup_deadline`, `settled_at` (PR 18) | Read by the rebuild; nothing new on `orders` unless the acceptance time needs a column (PR 06)    |
| Money            | The ledger exists and nothing posts to it; `payments` holds one row per checkout. P5 adds `refunds` (PR 07), settlement postings (PR 18) and reconciliation (PRs 20, 21)                                           | Figures read from `orders`, `refunds` and the ledger; never computed in the client                |
| Catalog          | No `catalog_items`: a store's menu is `menu_items`, each with `template_item_id` when copied from the brand's template (ADR-001). An item has `category`, `diet`, `is_popular`; no tags                            | Costs, ratings and recommendations key on `menu_items`; a brand view groups by `template_item_id` |
| Events and jobs  | `order.*` reaches `q_notifications`; `q_media`; seven pg_cron jobs; `domain_events` kept 30 days, `audit_log` 13 months                                                                                            | One new queue, `q_analytics`; two new schedules. Rebuilds read tables, never the 30-day event log |
| Wait time        | `domain/eta.ts` `estimate()` returns a low and a high from store settings and the cart; no history                                                                                                                 | A rush factor and a history correction from the rollups (PR 08)                                   |
| Menu page        | `PopularRail` above the categories, from the manual `is_popular` switch                                                                                                                                            | "Your usuals" and "Recommended for you" rails beside it                                           |
| Store roles      | `MATRIX` in `domain/permissions.ts`; no analytics, costs or reviews capability                                                                                                                                     | `analytics.store`, `costs.edit`, `reviews.manage`                                                 |
| Manage           | Tabs Menu, Stock, Profile, Hours, Settings, Team under `/staff/:storeSlug/manage/*`                                                                                                                                | Tabs Reviews, Costs, Analytics; "Import CSV" on Menu                                              |
| Admin API        | Settings, `GET /admin/audit`, `PATCH /admin/flags/:key`, brands and owner invites; every route needs `aal2`. P5 PR 21 adds refund and reconciliation routes with no screen                                         | Stores, users, flags list, reviews, analytics, payments, jobs, metrics                            |
| Admin page       | `Admin.tsx`: Restaurants and Site settings on one page. No audit viewer, no flags page                                                                                                                             | A console with a lazy section per job                                                             |
| ADMIN and stores | `store.pause` and `audit.store` only; no store's orders                                                                                                                                                            | An audited, read-only view of a store's board and menu (the user, D8)                             |
| Store status     | `store_status` has `SUSPENDED` and `ARCHIVED`; no code writes them. Only `ACTIVE` stores are public                                                                                                                | An admin suspends, restores and archives                                                          |
| Accounts         | `profiles` has no `blocked_at`                                                                                                                                                                                     | Block and unblock                                                                                 |
| Metrics          | CloudWatch holds request count, 5xx, p95, queue depth and age, dead letters, host memory (P8 PR 08); no API reads them                                                                                             | `GET /api/admin/metrics/summary`                                                                  |
| Limits           | `createRateLimiter` and seven limiters; none for reviews or recommendation events                                                                                                                                  | `reviewLimiter`, `recEventsLimiter`                                                               |

## What P7-B hands to P7

Moved here on 26 December 2026, when P7-B closed (its plan is deleted; see the roadmap's
[P7-B](ROADMAP.md#p7-b-requested-changes-added-14-december-2026)). Each PR named below checks these when it is
prepared; some were built before P7-B closed, so check each against what is merged.

- **Analytics (PRs 06, 07).** A pre-order's day is its pickup day's `business_date`; a store-day counts complaints;
  "late" for a pre-order is measured from `pickup_until`.
- **The wait (PR 08).** History and the rush factor leave out pre-orders, as the live queue already does.
- **The menu page (PRs 01, 11).** The banner is the first thing on it; "Your usuals" and "Recommended for you" go
  under it, and each rail's skeleton is measured with the banner present.
- **The recommender (PRs 09, 10).** A pre-order item is recommended only while its run is open. Trending keeps its
  own small query until the rollups can feed it.
- **The admin console (PRs 18–20).** The feature switches, escalated complaints, platform notices and a store's
  WhatsApp number move from `Admin.tsx` into it; `GET /api/admin/flags` already exists, and PR 18 is built (#364,
  #369) without the editing of a flag's rules (chosen cafés, roles, a percentage), which is still to do; blocking an
  account also unlinks its WhatsApp chat.
- **Reviews (PRs 02–05).** A complaint and a review of the same order are separate; the review prompt is not sent for
  an order with an open complaint. A review's photo, if one is ever wanted, has P7-B's private path (complaint
  photos, PR 07b).

## Build order

"Built by" and "Merge" follow [How the team works P7](#how-the-team-works-p7). Sizes are files / lines, tests
included.

| #   | PR                                                         | Step       | Depends on    | Built by    | Merge | Size     |
| --- | ---------------------------------------------------------- | ---------- | ------------- | ----------- | ----- | -------- |
| 01  | Your usuals                                                | P7.6       | –             | main        | agent | 20 / 700 |
| 02  | Reviews: the rows and the write                            | P7.5       | –             | main        | agent | 16 / 800 |
| 03  | Reviews: the reads, moderation and the prompt              | P7.5       | 02            | main        | agent | 20 / 800 |
| 04  | Client: the rating sheet, stars on cards, the review list  | P7.5       | 03            | implementer | agent | 22 / 800 |
| 05  | Client: reviews in Manage and in the admin page            | P7.5       | 03            | implementer | agent | 14 / 500 |
| 06  | Analytics: the rollups and their rebuild                   | P7.1       | 02            | main        | agent | 14 / 900 |
| 07  | Analytics: the read API and the CSV                        | P7.1       | 06            | main        | agent | 20 / 800 |
| 08  | The wait learns from history                               | P6.1, P7.1 | 06            | main        | user  | 14 / 600 |
| 09  | Recommender: associations, popularity and their jobs       | P7.7       | 06            | main        | agent | 12 / 700 |
| 10  | Recommender: serving                                       | P7.7       | 01, 09        | main        | agent | 18 / 800 |
| 11  | Client: "Goes well with", "Add something?", "Recommended"  | P7.7       | 10            | implementer | agent | 18 / 650 |
| 12  | Recommender: measuring                                     | P7.7       | 11            | main        | agent | 14 / 550 |
| 13  | Costs and expenses                                         | P7.2       | 06            | main        | agent | 18 / 850 |
| 14  | Client: costs and expenses in Manage                       | P7.2       | 13            | implementer | agent | 16 / 650 |
| 15  | Client: import a menu from CSV                             | P7.4       | –             | implementer | agent | 8 / 400  |
| 16  | Client: charts and the Analytics tab                       | P7.3       | 07            | implementer | agent | 22 / 900 |
| 17  | Client: customers, expenditure, payouts and the brand view | P7.3       | 05, 13, 16    | implementer | agent | 16 / 650 |
| 18  | Admin console: the shell, Flags and Audit                  | P7.4       | –             | main        | agent | 20 / 750 |
| 19  | Admin: stores (suspend, archive, readiness, view-as)       | P7.4       | 18            | main        | user  | 22 / 900 |
| 20  | Admin: users (search, block, memberships, a brand's owner) | P7.4       | 18            | main        | user  | 20 / 850 |
| 21  | Admin: the overview                                        | P7.4       | 07, 18        | main        | agent | 14 / 600 |
| 22  | Admin: payments and reconciliation                         | P7.4       | 18, P5 PR 21  | main        | user  | 22 / 900 |
| 23  | Admin: jobs                                                | P7.4       | 18            | main        | agent | 12 / 450 |
| 24  | Admin: usage and load                                      | P7.4       | 18, P8 closed | main        | user  | 14 / 550 |

Why this order. The customer features come first (the user): usuals (01) is the smallest and needs only order
history; ratings (02–05) need nothing else either, and PR 02's review events are in place before the rollups count
them. Analytics (06, 07) is the base of everything after it: the wait (08) and the recommender (09–12) read its
tables, costs (13, 14) write into them, and the dashboard (16, 17) and the admin overview (21) draw them. The admin
console (18–24) is last because each section is a screen over something built earlier, here or in P5; its shell
(PR 18) is built. PRs 15, 19, 20 and 23 depend on nothing in the tracks before them and can fill a gap while a review
is waiting.

Four tracks can run side by side once PR 06 is in: the wait (08), the recommender (09–12), costs and the dashboard
(13, 14, 16, 17), and the admin console (18–24). At most one of them has a migration open at a time.

**Checkpoints.** After PR 05, PR 08, PR 12, PR 17 and PR 24: the gate in both packages on a fresh `origin/dev`, the
e2e smoke, and a walk of what the track added on staging from a throttled 360px phone. The walk after PR 05 is the
user's: usuals and ratings are what customers see.

## Cross-cutting decisions

- **A rebuild reads tables, not events.** `rebuild_store_day(p_store_id, p_date)` recomputes one store-day from
  `orders`, `order_items`, `refunds`, the cost tables and the reviews, and upserts it. An event only says which day
  to rebuild. So a late, repeated or lost event cannot double-count, and history older than the 30-day event log
  rebuilds the same way.
- **The day is `orders.business_date`**, the store-local day that pickup tokens already use. Nothing in P7 computes
  a day from a UTC timestamp.
- **Money is paise in `bigint`** in every new table (ADR-004); `formatPrice` converts at the edge.
- **Nothing personal leaves its owner.** Usuals and the personal rail are computed for `req.user.id` and never
  cached. Co-occurrence is counted over orders and served only above a minimum number of distinct customers, so one
  person's pair never surfaces. A review shows a first name and an initial.
- **Costs, expenses and margins are private to MANAGER and OWNER**: their own endpoints, their own DTOs, never a
  field of a menu or store payload, every write audited.
- **An admin's power is an explicit route**, behind `requireAdmin` (so `aal2`), with a reason where it changes
  someone else's data, an audit row naming the admin, and a typed confirmation in the console for anything that
  takes a store or an account away.
- **Settings.** Each row below gets its check constraint, its bound in TypeScript, the parity test, its field on
  the admin settings form and its row in `docs/CONFIGURATION.md`, in the PR named.

| Setting                                                            | Tier       | Default                     | Bounds         | PR  |
| ------------------------------------------------------------------ | ---------- | --------------------------- | -------------- | --- |
| `usuals_min_orders` / `usuals_half_life_days`                      | site       | 2 / 30                      | 1–10 / 7–180   | 01  |
| `review_window_days`                                               | site       | 7                           | 1–30           | 02  |
| `rating_min_count`                                                 | site       | 5                           | 1–50           | 03  |
| `rating_prior_mean` / `rating_prior_weight`                        | site       | 4.0 / 10                    | 1–5 / 0–100    | 03  |
| `rush_sensitivity` / `max_rush_factor`                             | site       | 0.5 / 1.5                   | 0–2 / 1–3      | 08  |
| `eta_min_samples` / `eta_max_correction_minutes`                   | site       | 30 / 10                     | 5–500 / 0–30   | 08  |
| `recs_weight_affinity`, `_popularity`, `_cooccurrence`, `_novelty` | site       | 40 / 30 / 20 / 10           | 0–100, sum 100 | 10  |
| `RATE_LIMIT_REVIEW_MAX`                                            | deployment | 10 per window               | ≥ 0            | 02  |
| `RATE_LIMIT_REC_EVENTS_MAX`                                        | deployment | 60 per window               | ≥ 0            | 12  |
| `METRICS_PROVIDER`                                                 | deployment | `none`; `cloudwatch` on AWS | the enum       | 24  |

Platform constants, each with a parity test where the client reads it: six usuals, a 24-hour edit window for a
review, 500 characters for a comment, the fixed tag list, three "Add something?" suggestions, 90 days of history
for usuals and associations.

**Flags** (migration rows, off, client-visible): `usuals` (01), `reviews` (02), `recommendations` (09).

**Capabilities** added to `domain/permissions.ts`, each with its route:

| Capability        | STAFF | MANAGER | OWNER | Platform ADMIN | PR  |
| ----------------- | ----- | ------- | ----- | -------------- | --- |
| `reviews.manage`  | ✗     | ✓       | ✓     | ✗              | 03  |
| `analytics.store` | ✗     | ✓       | ✓     | ✗              | 07  |
| `costs.edit`      | ✗     | ✓       | ✓     | ✗              | 13  |

A brand's analytics need its owner, checked as the brand routes check it. ADMIN reads the platform's figures and a
store's support view through `/api/admin` routes, not through a store capability.

## Where P7 differs from the roadmap

Each row is written into the roadmap's P7 section by the PR that builds it.

| Roadmap says                                                                                | P7 does                                                                                                                                                                                                                 | Picked up by                                      |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `catalog_item_id` on analytics, ratings and associations                                    | `menu_item_id`; a brand view groups a template item with its copies through `template_item_id` (ADR-001)                                                                                                                | –                                                 |
| P7.1 money in whole rupees                                                                  | paise in `bigint` (ADR-004)                                                                                                                                                                                             | –                                                 |
| P7.1 `analytics_platform_daily`                                                             | not built: the overview sums the store-days it asks for at read time                                                                                                                                                    | an overview read that measures slow               |
| P7.1 `eta_stats` in the analytics migration                                                 | arrives with its reader, in PR 08                                                                                                                                                                                       | –                                                 |
| P7.1 `npm run analytics:backfill`                                                           | `pnpm run analytics:backfill -- --from <date>`: it marks the days dirty and the sweep rebuilds them                                                                                                                     | –                                                 |
| P7.2 `catalog_item_costs` with a store override over a brand default                        | `menu_item_costs` on the store's own item; an item with no cost of its own uses its template item's, which is the brand default                                                                                         | –                                                 |
| P7.2 cost routes under `/api/brands/:brandId/costs`                                         | `/api/stores/:storeId/costs`: a brand's template is a store, so its costs are that store's                                                                                                                              | –                                                 |
| P7.3 payouts "held, released and settled, with downloadable statements"                     | what the ledger knows (held for the store, settled by day); statements wait for payouts                                                                                                                                 | P5 gate G2                                        |
| P7.4 Onboarding: a wizard through stores, payout account, menu import, go-live and activate | the brand and the owner invite are built; the owner opens and publishes stores in Manage; the menu import is an owner's tool in Manage (the user, D10); the admin sees each store's readiness and cannot publish for it | payout account and KYC: P5 gate G2                |
| P7.4 manual refunds "a second admin approves above a threshold"                             | one admin: a reason, a typed confirmation, a cap at what the order has left, an audit row (the user, D9)                                                                                                                | a second admin account                            |
| P7.4 disputes                                                                               | not built: a dispute's shape is the provider's                                                                                                                                                                          | P5 gate G1                                        |
| P7.4 Settings: "every site setting from A2"                                                 | every setting that exists; each PR adds its own to the form                                                                                                                                                             | –                                                 |
| P7.4 usage and load "from the metrics backend"                                              | CloudWatch `GetMetricData` through a metrics port, plus what the database knows (the user, D7)                                                                                                                          | –                                                 |
| P7.5 `rating_aggregates.display_rating`, "updated by a debounced analytics job"             | the table stores the count and the sum, updated in the review's own transaction; the shown value is computed at read from the two settings, so changing a setting needs no rebuild                                      | a store whose review volume makes that write slow |
| P7.5 "replies can come later"                                                               | not built, as the roadmap says                                                                                                                                                                                          | after the pilot                                   |
| P7.6 a new index `orders (user_id, store_id, created_at desc)`                              | not added: `orders_user_id_created_at_idx` already narrows to one person's 90 days                                                                                                                                      | a measured slow query                             |
| P7.7 content similarity over "category, tags and diet"                                      | category, diet and price band: an item has no tags                                                                                                                                                                      | a tags column, when a store asks                  |
| P7.7 a queue of its own for recommendation updates                                          | `q_analytics`' handler also counts the pairs of a collected order                                                                                                                                                       | a handler that needs its own retry policy         |
| P7.7 `POST /api/events/recs` storing events                                                 | counts per store, surface and day (`rec_event_daily`); no row per person or per tap                                                                                                                                     | P10.2, if v2 needs sequences                      |
| P6.1 manual rush windows; live re-estimates; `eta_breakdown` (left for P7 by the P6 plan)   | not built: Pause and the base wait cover a known rush, and the promise shown to a customer does not move                                                                                                                | accuracy figures in PR 21 that show the need      |
| Testing strategy: SQL functions under pgTAP                                                 | RPC tests in Vitest against local Supabase, as since P1                                                                                                                                                                 | –                                                 |

## The pull requests

Each section is the specification until its PR merges. `/before-write` runs first in every one; its expected
verdict is named where the plan already knows it.

### PR 01 — Your usuals (P7.6)

- [ ] Merged: open as #371. Built differently (the user, 25 December 2026): for a signed-in customer the menu holds
      one slot from the first paint, showing their usuals or else Popular, so nothing below moves when they answer.

`/before-write`: reuse-scout, expected EXTEND (`PopularRail` gains a `title` and a per-item hint; no new rail
component); schema-guard, expected REUSE (no table; one function).

- Migration `<ts>_usuals.sql`: `user_top_items(p_user_id, p_store_id, p_limit, p_now)` (`service_role` only). It
  scores each item on the caller's `COLLECTED` orders at this store in the last 90 days as
  `Σ exp(−age_days / usuals_half_life_days)`, keeps items on at least `usuals_min_orders` separate orders, joins the
  live listing, drops unavailable and archived items, returns at most six with the order count. The two settings;
  the `usuals` flag.
- Server: `GET /api/me/stores/:storeId/usuals` (`requireAuth`; `me.routes.ts`, a `usuals.service.ts`),
  `private, no-store`, never through `cached()`. Flag off or nothing to show: an empty list, not an error.
- Client: `services/usuals.ts`, `useUsuals` through `useResource`, the rail above Popular on `Menu.tsx` holding the
  same `MenuItem` objects (so the cart, stock limits and the item sheet behave as everywhere), the hint "Ordered 5
  times", a skeleton the size of the rail, hidden when empty, signed out or the flag is off. It loads after the
  public menu and never blocks it. Nothing is persisted.

Tests: `usuals.test.ts`: recency beats frequency at the boundary the half-life sets; one order of an item is not a
usual; a second account sees none of the first one's items; another store's orders do not count; an unavailable
item is left out; an injected `p_now`. Client: the rail renders, hides and adds to the cart; the e2e smoke gets one
case behind the flag.

Docs: `docs/API.md`, `docs/SCHEMA.md`, `docs/COMPONENTS.md`, `docs/CONFIGURATION.md`. Intent:
`--server minor --client minor`.

**Done when** a customer with two collected orders of the same item sees it first on that store's menu on a
throttled 360px phone, with no layout shift, and a different account does not.

### PR 02 — Reviews: the rows and the write (P7.5)

- [ ] Merged: open as draft #376, stacked on #371 (retarget to `dev` once #371 merges).

`/before-write`: schema-guard, expected NEW TABLE (`store_reviews`, `item_ratings`, `rating_aggregates`).

- Migration `<ts>_reviews.sql`: the three tables as the roadmap draws them, with `menu_item_id` where it says
  `catalog_item_id`, `rating_aggregates` holding `rating_count` and `rating_sum` only, RLS on with no policy, grants
  to `service_role`, the audit trigger on `store_reviews.status`.
  `submit_review(p_order_id, p_user_id, p_rating, p_comment, p_tags, p_items, p_actor, p_request_id, p_now)`: under
  the order's lock it checks the order is the caller's, `COLLECTED`, inside `review_window_days`; inserts, or edits
  within 24 hours of the first write; replaces the item ratings; recomputes the store's and each item's aggregate;
  sets `FLAGGED` when the comment trips the word list (a small table, `review_blocked_words`, so the list is data);
  emits `review.submitted` or `review.edited`.
- Server: `POST /api/orders/:id/review` (`requireAuth`, `reviewLimiter`), zod with the real bounds (rating 1–5,
  comment ≤ 500, tags from the fixed list, one thumb per order line). Errors `REVIEW_NOT_ALLOWED` and
  `REVIEW_EXISTS` (409), raised by the function. Someone else's order is 404.
- The `reviews` flag; `review_window_days`; `RATE_LIMIT_REVIEW_MAX`.

Tests: `reviews.test.ts`: the eligibility matrix (not yours, not collected, outside the window, a second review
after the edit window, an edit inside it); two submits under `Promise.all` leave one review and one aggregate; the
aggregate after an edit equals a recount; a flagged comment is `FLAGGED`; the event is emitted once and a repeat
emits nothing; the rate limit.

Docs: `docs/SCHEMA.md`, `docs/API.md` (the route and both codes), `docs/JOBS.md` (the events),
`docs/CONFIGURATION.md`. Intent: `--server minor`.

**Done when** the walk in `.claude/rules/backend.md` §14 for the new route leaves one `domain_events` row per
change and a recount of the aggregates matches the table.

### PR 03 — Reviews: the reads, moderation and the prompt (P7.5)

- [ ] Merged

- Public: `GET /api/stores/:storeRef/reviews?cursor` (published only; the author as first name and initial; the
  first page through `cached('store_reviews:<storeId>')`, invalidated by every review write and moderation).
  `StoreDto.rating` (`{ value, count }`, null under `rating_min_count`) and `likedPercent` on a menu item, the
  shown value computed as `(C × m + Σ) / (C + n)`; a review write invalidates `store:<id>`, `stores:list` and
  `menu:<storeId>`.
- The store: `GET /api/stores/:storeId/reviews/manage` and `POST …/reviews/:reviewId/report` (`reviews.manage`),
  which flags a review with a reason.
- The admin: `GET /api/admin/reviews?status=` and `PATCH /api/admin/reviews/:id` (publish or hide, a reason,
  audited).
- The prompt: a notification template `review.prompt`, queued 30 minutes after `order.collected` with
  `queue_send_delayed` (P5 PR 18) and sent only if the order has no review yet; in-app and push, like every other.
- The owner's order DTO gains `review` (theirs, or what they may still do).

Tests: the cache test for each key (fails without its invalidation); a hidden or flagged review is in no public
read; the name is never a full surname; `testStoreIsolation` on both store routes; a manager of another store gets
404; an admin without `aal2` gets 403; the prompt is not sent for a reviewed order.

Docs: `docs/API.md` (routes, DTOs, caching), `docs/PERMISSIONS.md`, `docs/JOBS.md`, client DTO copies and the DTO
parity check. Intent: `--server minor`.

**Done when** a store with five reviews shows a rating in `GET /api/stores`, a store with four shows none, and
hiding a review changes the public list at once.

### PR 04 — Client: the rating sheet, stars on cards, the review list (P7.5)

- [ ] Merged

`/before-write`: reuse-scout, expected EXTEND (`Sheet`, `StoreCard`, `FoodCard`); NO MATCH for the star input.

The rating card on `Order.tsx` after collection, opening a sheet (`useFocusTrap`): store stars, a thumb per dish,
tag chips, an optional comment; editable for 24 hours. "4.3 ★ (120)" on `StoreCard`, "92% liked" beside the text on
`FoodCard` and in the item sheet, never on the photo (CLAUDE.md §7). A review list on the store page, paged, with
its skeleton, empty state and retry. The notification deep-links to the order.

Tests: the sheet's rules in `reviewRules.ts` with their test; keyboard and focus; submit, edit, and the two error
codes; the cards with and without a rating; an e2e case behind the flag; the visual gate at 390px and 1280px.

Docs: `docs/COMPONENTS.md`, `docs/FRONTEND_STRUCTURE.md`. Intent: `--client minor`.

**Done when** on a throttled 360px phone a collected order can be rated in three taps and the store card shows the
new count after a reload.

### PR 05 — Client: reviews in Manage and in the admin page (P7.5)

- [ ] Merged

A Reviews tab in Manage (`reviews.manage`): the store's reviews with their comments and tags, a filter by rating,
Report with a reason. A flagged-reviews list with Publish and Hide, as a new Reviews section of the admin console
(one `ADMIN_SECTIONS` entry and one lazy page). Every Manage text in both languages.

Tests: `ManageReviews.test.tsx`, the tab is absent for STAFF, `i18n/coverage.test.ts` green, the admin list's
actions.

Docs: `docs/FRONTEND_STRUCTURE.md`, `docs/COMPONENTS.md`. Intent: `--client minor`.

**Done when** a manager reports a review, it leaves the public list, and the admin restores it.

### PR 06 — Analytics: the rollups and their rebuild (P7.1)

- [ ] Merged

`/before-write`: schema-guard, expected NEW TABLE.

- Migration `<ts>_analytics.sql`: `analytics_store_daily`, `analytics_item_daily`, `analytics_store_hourly` (the
  roadmap's columns, money in paise, `menu_item_id` and `template_item_id` on the item rows, `rating_count` and
  `rating_sum` on the store row for the trend) and `analytics_dirty (store_id, business_date)`.
  `rebuild_store_day(p_store_id, p_date)`, `rebuild_dirty_days(p_limit)`, `rebuild_yesterday()`,
  `mark_analytics_dirty(p_store_id, p_from, p_to)`. `pgmq.create('q_analytics')` with subscriptions to `order.*`,
  `refund.*` and `review.*`. Schedules `analytics-rebuild` (every minute) and `analytics-nightly`.
- What a day holds: orders paid, collected, expired, cancelled and rejected; gross sales, refunds, net sales and
  commission (from `orders`, `refunds` and each order's snapshotted `commission_bps`); average acceptance time,
  average and p90 preparation time, SLA breaches; unique and new customers. "Least popular" is a left join over
  every item listed in the range, so an item that sold nothing appears with zero.
- The acceptance time is the gap between `paid_at` and the move out of `AWAITING_ACCEPTANCE`. If P5 PR 14 left no
  column for that moment, this PR adds `orders.accepted_at`, set by `accept_order`, instead of reading `audit_log`.
- Worker: `jobs/analytics.ts`, a handler that marks the event's store-day dirty and nothing else; registered in
  `worker.ts`.
- `server/scripts/analytics-backfill.ts` and the `analytics:backfill` script.
- `docs/ANALYTICS.md` (new): every metric's definition, in words and as the SQL that computes it.

Tests: `analytics.test.ts`: a day rebuilt twice gives identical rows; a refund recorded today for yesterday's order
moves yesterday's net; an order at 03:59 and one at 04:00 land on different days; a store's rows never count
another store's orders; a cancelled unpaid checkout counts nowhere; the nightly run with an injected clock; the
handler handles a message twice.

Docs: `docs/ANALYTICS.md` with its row in `docs/README.md`, `docs/SCHEMA.md`, `docs/JOBS.md` (the queue, the
schedules, the retention), README's docs table. Intent: `--server minor`.

**Done when** after `pnpm run seed` and a day of test orders, the store's row equals a hand count from `orders`, and
`pnpm run analytics:backfill -- --from <date>` reproduces it from empty tables.

### PR 07 — Analytics: the read API and the CSV (P7.1)

- [ ] Merged

`GET /api/stores/:storeId/analytics/summary?from&to&granularity=day|month`, `…/items?from&to&sort=top|bottom`,
`…/hours?from&to`, `…/payouts?from&to` (held for the store and settled by day, read from the ledger) and
`…/export.csv` (streamed), all `analytics.store`; `GET /api/brands/:brandId/analytics/summary` for the owner, one
row per branch. Ranges are bounded (at most 400 days), months are summed from days at read time, every answer is
`private, no-store`.

Tests: the edge-case matrix; `testStoreIsolation`; STAFF gets 403 and another store's manager 404; a brand summary
never includes another brand's store; the range bounds; the CSV escapes a comma, a quote and a leading `=`; no
payload carries a customer's name or phone.

Docs: `docs/API.md`, `docs/PERMISSIONS.md`, `docs/ANALYTICS.md`. Intent: `--server minor`.

**Done when** each route answers a 31-day range from one indexed scan (checked with `explain`), and the brand
summary equals the sum of its branches.

### PR 08 — The wait learns from history (P6.1, P7.1)

- [ ] Merged (the user merges: it changes the promise an SLA refund is measured against)

What P6 left for P7.1 ([ROADMAP.md, P6](ROADMAP.md#p6--order-experience), the table of what P6 built less).

- Migration `<ts>_eta_stats.sql`:
  `eta_stats (store_id, hour_of_week, p50_error_minutes, p90_error_minutes, samples, rebuilt_at)`, rebuilt nightly
  from `promised_ready_at` and `ready_at`; the four settings (roadmap A2 lists them under P6.1).
- `domain/eta.ts`: `estimate()` takes a rush factor (orders in the last 15 minutes against the normal for this hour
  of the week from `analytics_store_hourly`, clamped) and a history correction (the hour's median error), both
  neutral below `eta_min_samples` and the correction capped at `eta_max_correction_minutes`; the range is the p50 to the p90 where history exists, and the estimate plus the
  buffer where it does not, as today.
- `eta.service.ts` reads the two tables through the store's cached wait; the quote and the promise use the same
  function, so what a customer is shown and what they are promised cannot differ.

Tests: `eta.test.ts` properties: the factor is 1 with no history, never below 1, never above the cap; more recent
orders never shorten the wait; a store with a steady 5-minute overrun gets 5 minutes added. `eta.service` tests
with seeded rollups; the existing quote and promise tests stay green unchanged.

Docs: `docs/ARCHITECTURE.md` (the wait), `docs/SCHEMA.md`, `docs/CONFIGURATION.md`, `docs/ANALYTICS.md` (ETA
accuracy). Intent: `--server minor`.

**Done when** a seeded store that ran late every lunch hour for two weeks quotes a longer wait at lunch than at
four in the afternoon, and a new store quotes exactly what it does today.

### PR 09 — Recommender: associations, popularity and their jobs (P7.7)

- [ ] Merged

- Migration `<ts>_recommender.sql`:
  `item_associations (store_id, item_id, related_item_id, co_orders, customers, support, confidence, lift, updated_at)`
  and `item_popularity (store_id, item_id, daypart, score, updated_at)`; `count_order_pairs(p_order_id)`
  (idempotent per order through an `association_orders` key), `rebuild_associations(p_store_id, p_now)` (the last
  90 days with decay; it keeps only pairs above the minimum support, lift and **distinct customers**),
  `rebuild_popularity(p_store_id, p_now)` from `analytics_item_daily` and `analytics_store_hourly`. Both rebuilds
  join `analytics-nightly`. The `recommendations` flag.
- Worker: `jobs/analytics.ts` calls `count_order_pairs` on `order.collected`.

Tests: `recommender-data.test.ts`: an order counted twice changes nothing; a pair ordered ten times by one customer
is not kept; a pair ordered by enough customers is; the nightly rebuild equals a from-scratch count; decay with an
injected clock; another store's orders never pair.

Docs: `docs/SCHEMA.md`, `docs/JOBS.md`, `docs/ANALYTICS.md` (support, confidence, lift, the privacy floor).
Intent: `--server minor`.

**Done when** the seeded demo chain has associations for its busiest pairs and none that a single account produced.

### PR 10 — Recommender: serving (P7.7)

- [ ] Merged

- `domain/recommend.ts`, pure: the score
  `w_affinity × affinity + w_popularity × popularity(daypart) + w_cooccurrence × cooccurrence + w_novelty × novelty`,
  each term in 0–1, and the **cold start ladder**: where a term has no data it is replaced, in order, by content
  similarity (same category, same diet marker, a price within a band of the context item), then popularity for the
  daypart, then the store's own `is_popular` picks, then nothing. A new store therefore recommends from its menu's
  shape on day one, and each real signal takes over as it passes its minimum sample. Every result carries a reason
  code (`OFTEN_WITH`, `POPULAR_NOW`, `SIMILAR`, `YOUR_TASTE`, `NEW`).
- Public, cacheable: `GET /api/stores/:storeRef/recommendations?context=item:<id>` and `?context=cart:<ids>` (at
  most three, nothing already in the cart, only available items). One cache entry per item
  (`recs:<storeId>:<itemId>`, 10 minutes); a cart is the merge of its items' entries, so cart contents never become
  cache keys. Invalidated with `menu:<storeId>`.
- Personal, never cached: `GET /api/me/stores/:storeId/recommendations`, affinity from the caller's usuals and
  category history, co-occurrence against their usuals.
- The four weights as site settings, with a check that they sum to 100.

Tests: `recommend.test.ts`: each rung of the ladder; an unavailable or archived item is never returned; the cart's
own items are excluded; weights that do not sum to 100 are refused. API: the cache test; the personal route gives a
second account nothing of the first one's history; the flag off answers an empty list.

Docs: `docs/API.md` (routes, reason codes, caching), `docs/ARCHITECTURE.md` (the recommender), CLAUDE.md §2c
(recommendation contexts are a cached public read), `docs/CONFIGURATION.md`. Intent: `--server minor`.

**Done when** a store created five minutes ago returns three sensible suggestions for an item (same category and
diet), and the demo chain returns co-ordered items with `OFTEN_WITH`.

### PR 11 — Client: "Goes well with", "Add something?", "Recommended for you" (P7.7)

- [ ] Merged

"Goes well with" in `ItemDetailSheet`, "Add something?" above the cart's total, a "Recommended for you" rail on the
menu for a signed-in customer, each with the reason as a short line, a skeleton of its own size, and nothing at all
when the list is empty or the flag is off. All three load after the content they sit in and never block it. The
rail reuses `PopularRail` as PR 01 extended it.

Tests: the three surfaces with data, empty and failed (a failed recommendation read shows nothing, not an error
state: it is never the reason a customer cannot order); adding from each surface; the visual gate; the bundle
budget.

Docs: `docs/COMPONENTS.md`, `docs/FRONTEND_STRUCTURE.md`, `docs/PERF_BASELINE.md` if `perf-auditor` moves a number.
Intent: `--client minor`.

**Done when** on a throttled 360px phone the menu's LCP and CLS are inside the budget with all three rails on.

### PR 12 — Recommender: measuring (P7.7)

- [ ] Merged

- Migration `<ts>_rec_events.sql`: `rec_event_daily (store_id, business_date, surface, impressions, taps, adds)`.
  `POST /api/events/recs` (anonymous allowed, `recEventsLimiter`, a batch of at most 50, bounded counts) adds to
  the day's row. No user id, no item id, no row per event.
- Client: one batched send per page, on `visibilitychange`, through `services/`; dropped silently when offline.
- `server/scripts/recs-offline.ts`: hit rate at 5 over the last week's orders against a popularity-only baseline,
  printed per store.
- Rollout is the flag's percentage rule (P1.7); the admin overview (PR 21) shows taps and adds per impression.

Tests: a batch over the bounds is refused; the limiter; counts add up under `Promise.all`; the script on a fixture
with a known answer.

Docs: `docs/API.md`, `docs/SCHEMA.md`, `docs/ANALYTICS.md` (how v1 is judged, and the bar for
[P10.2](ROADMAP.md#p102-recommender-v2)). Intent: `--server minor --client patch`.

**Done when** the offline script prints both figures for the demo chain and a week of staging use shows counts.

### PR 13 — Costs and expenses (P7.2)

- [ ] Merged

Built before PR 06 merged: the tables, the write functions, `order_line_cost`, and the costs and expenses routes. Left
for a follow-up once PR 06 is in: `cogs_paise` in `rebuild_store_day` (summing `order_line_cost`), marking days dirty
from the four write functions, `…/analytics/expenditure`, and the four figures in `docs/ANALYTICS.md`.

`/before-write`: schema-guard, expected NEW TABLE.

- Migration `<ts>_costs.sql`: `menu_item_costs (menu_item_id, unit_cost_paise, effective_from, created_by)`,
  `modifier_option_costs` in the same shape, `expense_category` and `store_expenses` as the roadmap draws them, all
  audited. `set_item_cost`, `set_option_cost`, `add_expense`, `delete_expense` (soft), each marking the affected
  days dirty from `effective_from` or across the expense's month. `rebuild_store_day` gains `cogs_paise`: for each
  line, quantity × the cost in effect that day (the item's own, else its template item's), plus its options.
- Server: `GET` and `PUT /api/stores/:storeId/costs`, `GET`, `POST` and `DELETE /api/stores/:storeId/expenses`
  (`costs.edit`), and `…/analytics/expenditure?from&to` (COGS, expenses, gross margin, operating result, and how
  many sold items had no cost). A monthly expense is spread evenly over its month's days.

Tests: the cost in effect on the day before, the day of and the day after `effective_from`; a branch item with no
cost uses its template's; a cost entered today for last month changes last month after the sweep; STAFF gets 403;
`testStoreIsolation`; no menu, store or order payload contains a cost (a test over the public DTOs' keys).

Docs: `docs/SCHEMA.md`, `docs/API.md`, `docs/PERMISSIONS.md`, `docs/ANALYTICS.md` (the four figures).
Intent: `--server minor`.

**Done when** the operating result for a seeded month equals a spreadsheet's, to the paisa.

### PR 14 — Client: costs and expenses in Manage (P7.2)

- [ ] Merged

A Costs tab (`costs.edit`): each item with its current cost and "since", an inline edit with an effective date, the
options under their item, a filter for items with no cost; an expenses list with add and delete. "Based on the
costs you entered" wherever a figure leans on missing costs. Both languages.

Tests: `costRules.ts` (paise parsing, an effective date no later than today) with its test; `ManageCosts.test.tsx`;
the tab is absent for STAFF; `i18n/coverage.test.ts`.

Docs: `docs/FRONTEND_STRUCTURE.md`, `docs/COMPONENTS.md`. Intent: `--client minor`.

**Done when** a manager enters a cost on a 360px phone and the Expenditure view (PR 17) moves after the next sweep.

### PR 15 — Client: import a menu from CSV (P7.4)

- [ ] Merged: open as draft #372. It adds `POST /api/stores/:storeId/menu-items/import` (the bulk route below only
      switches availability), so it is a server change too (`--server minor --client minor`). Its visual gate and
      200-row browser run are still to do.

An "Import CSV" button on the Menu tab (`menu.edit`): the file is parsed in the browser (no library: the format is
the bulk route's fields, quoted values, one header row), previewed with each bad row and its reason, and sent to
the existing `POST /stores/:storeId/menu-items/bulk` in batches. A template file is offered for download. No server
change, and the admin never edits a menu (the user, D10).

Tests: `csvRules.ts` with its test (quotes, commas, a byte-order mark, an empty line, a price that is not whole
rupees, a row over a field's bound); a 200-row import on a throttled profile stays responsive; both languages.

Docs: `docs/COMPONENTS.md`, `docs/FRONTEND_STRUCTURE.md`. Intent: `--client minor`.

**Done when** an owner imports a 60-item file into a new branch's menu from a phone, and a file with three bad rows
imports the rest and names the three.

### PR 16 — Client: charts and the Analytics tab (P7.3)

- [ ] Merged

`/before-write`: reuse-scout, expected NO MATCH for the charts.

`components/charts/` (`Sparkline`, `BarChart`, `Heatmap`): hand-rolled SVG from the `@theme` tokens, each with a
`<title>` and a data-table fallback, no library. An Analytics tab (`analytics.store`, lazy): **Today** (counts by
state, sales so far, acceptance and preparation time, late orders; it polls at the board's interval and pauses when
hidden), **Days and Months** (orders, gross, refunds, net, a trend), **Items** (top and bottom by quantity and
revenue), **Hours** (the heatmap). Stacked cards on a phone, tables that scroll sideways with a sticky first
column, money through `formatPrice`, a CSV download. Both languages.

Tests: each chart with zero, one and many points and its table fallback; the tab's loading, empty and error states;
keyboard reach; the visual gate at 390px and 1280px; the chunk is lazy and inside the bundle budget.

Docs: `docs/COMPONENTS.md` (the charts), `docs/FRONTEND_STRUCTURE.md`, `docs/PERF_BASELINE.md`.
Intent: `--client minor`.

**Done when** the Analytics tab opens inside the route budget on the throttled 360px profile and adds nothing to
the customer app's initial JavaScript.

### PR 17 — Client: customers, expenditure, payouts and the brand view (P7.3)

- [ ] Merged

**Customers** (new against repeat, the rating trend), **Expenditure** (COGS, expenses, gross margin, operating
result, with margin joining the Items view), **Payouts** (held and settled, from PR 07's route), and for an owner
the same views across branches with a branch column. Both languages.

Tests: each view's states; an owner of two brands sees each separately; the visual gate.

Docs: `docs/FRONTEND_STRUCTURE.md`, `docs/COMPONENTS.md`. Intent: `--client minor`.

**Done when** the milestone's dashboard half holds on staging: a manager reads today, the month, the best and worst
items, the rush hours and the margin from a phone.

### PR 18 — Admin console: the shell, Flags and Audit (P7.4)

- [x] Merged (#364, #369)

`/admin` is a hub and one lazy page per section (Complaints, Restaurants, WhatsApp numbers, Feature switches, Platform
notices, Site settings in groups, Audit log) behind one second-factor gate. Owned by
[FRONTEND_STRUCTURE.md](../docs/FRONTEND_STRUCTURE.md#the-admin-console),
[COMPONENTS.md](../docs/COMPONENTS.md), [API.md](../docs/API.md) and [PERMISSIONS.md](../docs/PERMISSIONS.md).

It covers this PR only: none of PRs 19–24 (Stores, Users, Overview, Payments and reconciliation, Jobs, Usage) has a
screen or its new routes. Each adds one `ADMIN_SECTIONS` entry (`features/admin/adminRules.ts`) and one lazy page in
`pages/admin/`. Not built either: editing a flag's rules (cafés, roles, a percentage) in the console; the Flags screen
shows the limit and flips `enabled`, and `PATCH /admin/flags/:key` already takes `rules`.

### PR 19 — Admin: stores (P7.4)

- [ ] Merged (the user merges: it lets an admin read a store's orders)

- Migration `<ts>_store_suspension.sql`: `set_store_status(p_store_id, p_status, p_reason, p_actor, p_request_id)`
  for `ACTIVE` ↔ `SUSPENDED` and → `ARCHIVED`, audited, emitting `store.suspended`, `store.restored`,
  `store.archived`. A suspended store leaves every public read and takes no new checkout; **orders already paid
  finish** (the user, D11): staff keep the board, and settlement is unchanged.
- Server: `GET /api/admin/stores` (each with its brand, status and readiness),
  `POST /api/admin/stores/:storeId/suspend`, `/restore`, `/archive` (a reason), and the support view:
  `GET /api/admin/stores/:storeId/view` returns the store's board and menu **read-only**, with no phone number and
  no way to move an order, and writes an audit row naming the admin on every open (the user, D8). It is a route of
  its own, not a capability: `MATRIX` gives ADMIN nothing new.
- Client: the Stores section, with the typed confirmation for suspend and archive (a new `ConfirmSheet` variant that
  asks for a typed word; PRs 20 and 22 reuse it), and the view.

Tests: a suspended store is in no public list, menu or checkout, and its open orders still move to `COLLECTED`;
restore brings it back; the three public caches are invalidated; the view never contains `customerPhone` and every
open leaves an audit row; an admin still gets 403 on the store's own order routes; an admin without `aal2` gets 403.

Docs: `docs/PERMISSIONS.md` (ADMIN's support view, and that it is not a staff power), CLAUDE.md §2 (the same
sentence), `docs/API.md`, `docs/SCHEMA.md`, `docs/JOBS.md`. Intent: `--server minor --client minor`.

**Done when** `/break`'s security group finds no way from the view to an order's phone number or to a transition.

### PR 20 — Admin: users (P7.4)

- [ ] Merged (the user merges: it changes who may sign in and who owns a brand)

- Migration `<ts>_account_block.sql`: `profiles.blocked_at`, `blocked_reason`; `set_account_block`, audited.
  `clear_brand_owner(p_brand_id, p_reason, …)`, audited: the brand becomes ownerless and a new owner is invited the
  way the first was (an invite still never replaces an owner).
- Server: `requireAuth` refuses a blocked account with 403 `ACCOUNT_BLOCKED` on every route; an admin cannot block
  an admin. `GET /api/admin/users?q=` (an exact email or phone, each search audited), `GET /api/admin/users/:id`
  (the profile and its memberships and brands), `POST …/block`, `/unblock`,
  `DELETE /api/admin/brands/:brandId/owner`. The brand list gains a search and a cursor.
- Client: the Users section; the blocked screen (signed out, with the reason's public half and a contact).

Tests: a blocked account's token is refused at once, on a customer route, a store route and `/api/auth/me`; its
paid orders are still handed over by staff; a search writes its audit row and returns nothing on a partial match;
clearing an owner removes their access on the next request and leaves the stores and their staff as they are.

Docs: `docs/PERMISSIONS.md`, `docs/API.md` (the code), `docs/SCHEMA.md`, `docs/LOGGING.md` (a search term is never
logged). Intent: `--server minor --client minor`.

**Done when** the user can replace the pilot café's owner from the console without SQL.

### PR 21 — Admin: the overview (P7.4)

- [ ] Merged

`GET /api/admin/analytics/overview?from&to` (GMV, orders, active and new customers, checkout conversion from
`order.checkout_started` to paid, refund rate, SLA breach rate, ETA mean absolute error, recommendation taps and
adds per impression) and `…/stores?sort=`, summed from the store-days at read time. The Overview section with the
charts from PR 16 and a per-store table. It also gives the hub its counts in one read; until then only Complaints
carries a live count, taken from the complaints list.

Tests: the overview for one store equals that store's summary; a date range with no data; bounds.

Docs: `docs/API.md`, `docs/ANALYTICS.md` (the platform's figures). Intent: `--server minor --client minor`.

**Done when** the overview for staging's last 30 days loads inside a second and matches the stores' own pages.

### PR 22 — Admin: payments and reconciliation (P7.4)

- [ ] Merged (the user merges: a money PR)

Over the routes [P5 PR 21](P5_PAYMENTS.md#build-order) built (`/api/admin/recon/exceptions` and `/api/admin/refunds`;
they still have no screen), plus:

- `POST /api/admin/orders/:orderId/refund`: a manual refund through `request_refund` with the reason
  `ADMIN_ADJUSTMENT` (the value P5 left out), capped by the function at what the payment has left, with a required
  note, audited. One admin, no second approval (the user, D9).
- `PATCH /api/admin/stores/:storeId/commission`: a store's `commission_bps`, audited; it applies to orders paid
  after the change, since each order snapshots its own.
- Client: **Payments** (refunds by state, retry, the manual refund behind a typed confirmation, a store's
  commission) and **Reconciliation** (runs, exceptions, resolve with a note).

Tests: a manual refund above what is left is refused; two at once cannot exceed the payment; the ledger balances
and `ledger_integrity()` stays empty; a refund after settlement posts the reversal P5's settlement rules define, or
is refused if P5 left that case out; a commission change leaves earlier orders' settlement unchanged.

Docs: `docs/PAYMENTS.md`, `docs/API.md`, `docs/PERMISSIONS.md`. Intent: `--server minor --client minor`.

**Done when** a refund stuck in `MANUAL_REVIEW` on staging is retried from the console, and every figure on the
screen matches the ledger.

### PR 23 — Admin: jobs (P7.4)

- [ ] Merged

`GET /api/admin/jobs` (each queue's depth and oldest message through `queue_metrics`, and the open dead letters),
`POST /api/admin/jobs/failures/:id/resolve` (`{ replay }`, through `resolve_job_failure`, audited). The Jobs section,
with the message shown redacted the way the logger redacts it.

Tests: replay puts the message back once; a resolved failure is a no-op; the payload shown carries no token, phone
or email.

Docs: `docs/JOBS.md` (the runbook points at the screen), `docs/API.md`. Intent: `--server minor --client minor`.

**Done when** a dead letter made on staging is replayed from the console and the alarm clears.

### PR 24 — Admin: usage and load (P7.4)

- [ ] Merged (the user merges, and applies the Terraform change)

Starts once P8's closing checks are done, so the metrics it reads are the ones production really publishes (the
user, D7). If an environment publishes none, the section shows the database's figures and says so.

- `integrations/metrics/`: a port (`summary(window)`), a `cloudwatch` adapter (`GetMetricData` for the request
  rate, p95, 5xx rate and the queues, from the namespace P8 PR 08 writes) and a `none` adapter. `METRICS_PROVIDER`.
- `GET /api/admin/metrics/summary`: the port's figures, plus active users in the last five minutes
  (`session_activity`), queue depth and database connections from the database; answered from a 60-second cache so
  a refresh costs no CloudWatch call.
- Terraform: `cloudwatch:GetMetricData` on the host's role, in the environment roots. The agent plans; the user
  applies (CLAUDE.md §2).
- Client: the Usage section.

Tests: the adapter against recorded responses; `none` answers the database figures; the cache; `productionProblems`
refuses an unknown provider.

Docs: `docs/DEPLOYMENT.md`, `docs/CONFIGURATION.md`, `infra/README.md`. Intent: `--server minor --client minor`.

**Done when** the section on production shows the same request rate and p95 as the CloudWatch dashboard.

## Gated, as an outline

Not pull requests yet; each is written out when its gate lifts.

- **A payout account in onboarding, payout statements** (the P5 plan's gate G2): the Restaurants section gains the
  account step and the Payouts view its statements.
- **Disputes, and the promotion's use against its cap** (gate G1, a provider): a Payments sub-section each.

## Decisions

Answered ones are the user's, 14 December 2026. The rest are defaults the plan is written for; a different answer
changes the PRs named.

| #   | Decision                                              | Answer or default                                                                                                          | Applies to |
| --- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------- |
| D1  | When P7 starts                                        | **answered:** after P5's PRs 07–21 are in `dev`; nothing is built on the simulated payment                                 | all        |
| D2  | Branch model                                          | **answered:** straight into `dev`, no `feat/P7`                                                                            | all        |
| D3  | Order                                                 | **answered:** customer features first                                                                                      | all        |
| D4  | Review comments                                       | **answered:** public, as the roadmap has them, with the word list, the flagged state and a restaurant's report             | 02–05      |
| D5  | Recommender scope                                     | **answered:** the full v1; content-based matching covers a store with little history                                       | 09–12      |
| D6  | Analytics before P5, on today's orders                | **answered:** no (D1)                                                                                                      | 06         |
| D7  | Usage and load                                        | **answered:** read CloudWatch, after P8's work on it is done (PR 08 is merged; the closing checks are open)                | 24         |
| D8  | An admin's view of a store's board                    | **answered:** built, read-only, every open audited, no phone numbers                                                       | 19         |
| D9  | Approval of a manual refund                           | **answered:** one admin with a reason, a typed confirmation, the cap and the audit row; two admins when a second exists    | 22         |
| D10 | Where the CSV menu import lives                       | **answered:** an owner's tool in Manage (#372 adds its own import route)                                                   | 15         |
| D11 | Orders in progress when a store is suspended          | **answered:** they finish; the store takes no new ones                                                                     | 19         |
| D12 | Who sees costs and margins                            | a default: MANAGER and OWNER, as the roadmap says                                                                          | 13, 14     |
| D13 | The name on a public review                           | a default: first name and initial                                                                                          | 03         |
| D14 | The blocked-word list                                 | a default: a table an admin edits by SQL at first; a short English and Hindi list ships with the migration                 | 02         |
| D15 | Manual rush windows, live re-estimates                | a default: not built                                                                                                       | 08         |
| D16 | What a recommendation tap records                     | a default: counts per store, surface and day; nothing about the person                                                     | 12         |
| D17 | Hindi on the new Manage tabs                          | a default: written with each PR and read by the reviewer who read the staff section, before the flag goes on in production | 05, 14–17  |
| D18 | Whether a blocked customer's paid orders are honoured | a default: yes, staff still hand them over; the block stops new sign-ins and orders                                        | 20         |

## ADRs this plan touches

None is amended and none is new. The plan leans on [ADR-001](../docs/adr/001-brands-own-stores.md) (no catalog: P7
keys on `menu_items`), [ADR-002](../docs/adr/002-outbox-pgmq-pg-cron.md) (one more queue, two more schedules),
[ADR-004](../docs/adr/004-rupees-and-paise.md) (paise),
[ADR-010](../docs/adr/010-polling-plus-web-push.md) (the review prompt is a push) and
[ADR-012](../docs/adr/012-staff-section-in-hindi.md) (the new Manage tabs in Hindi). D8 changes what an ADMIN may
see; it is recorded in `docs/PERMISSIONS.md` and CLAUDE.md §2 by PR 19.

## CLAUDE.md edits, aggregated

| Section | Change                                                                                   | PR     |
| ------- | ---------------------------------------------------------------------------------------- | ------ |
| §2      | ADMIN: the console, and the audited read-only view of a store; still no staff powers     | 18, 19 |
| §2c     | Recommendation contexts are a cached public read; usuals and the personal rail never are | 01, 10 |
| §6      | `docs/ANALYTICS.md` in the ownership map (`docs/README.md`)                              | 06     |

## Closing P7

Once every box is ticked: on a fresh `origin/dev`, the gate in both packages, `pnpm run e2e:chromium`, the WebKit
smoke, a `claude-security` scan of the phase's changes and `/break` (P7 adds user-specific reads, public free text,
and admin powers over stores, accounts and refunds), with fixes as normal PRs. Then the roadmap's P7 section gets
its done mark and this file is deleted ([docs/README.md](../docs/README.md)).

The milestone check (M7) on staging, from a low-end Android phone: a returning customer sees their usuals and a
recommendation with a reason; a collected order is rated and the store card shows it; a manager reads today, the
month, the best and worst items, the rush hours and the margin; the admin suspends and restores a store, replaces
an owner, retries a refund and replays a dead letter, and each action is in the audit viewer.

## User steps (cannot be done from the repository)

- Review and merge PRs 08, 19, 20, 22 and 24; apply PR 24's Terraform change.
- Turn `usuals`, `reviews` and `recommendations` on, per store first.
- Have the Hindi of the new Manage tabs read before those flags go on in production (D17).
- Enter the pilot café's costs, or ask its owner to.

## Risks and gotchas

- **A store-day is only as right as the day rule.** Every figure hangs on `orders.business_date`; an order with a
  null one (placed before pickup tokens) is counted on the store-local date of `created_at`, and the test says so.
- **Late costs rewrite history on purpose.** A cost entered today for last month changes last month's margin. The
  Expenditure view says "based on the costs you entered"; a manager who expects frozen months must be told.
- **Public free text is a moderation job.** The word list catches the obvious; the rest is the store's report and
  the admin's queue. Until someone reads that queue daily, keep `reviews` on only where the store asks for it.
- **Co-occurrence on one or two stores is thin.** The distinct-customer floor will hide most pairs at first, which
  is the point; the ladder fills the gap, and PR 12 says whether v1 beats plain popularity before anyone tunes it.
- **The admin console raises the value of an admin account again.** Every route is behind `aal2`; the first factor
  is still trust-on-first-use (`docs/PERMISSIONS.md` "Admin second factor"), so a new admin enrols at once.
- **`requireAuth` runs on every request.** The block check must ride on the profile read it already makes, not add
  one; PR 20 measures it.
- **pg_cron runs every minute for the rebuild sweep.** It must return at once when nothing is dirty, and
  `purge-cron-history` already trims its run rows.
- **CloudWatch is billed per metric requested.** The 60-second cache in PR 24 bounds it to a few thousand calls a
  day at worst; the budget alarm from P8 is the backstop.
- **Bundle and LCP.** Three rails on the menu and a dashboard in Manage are the two places P7 can break §2b; each
  client PR runs the bundle check and the throttled 360px pass before it is called done.

## Already built: the onboarding slice (P7.4a)

Four pull requests into the phase branch `feat/P7`, merged into `dev` as #184 on 23 November 2026. The decisions
that still bind later work: an invite never replaces an owner (PR 20 clears the owner first); an ADMIN account
cannot accept an owner invite; one open owner invite per brand; admin MFA is trust-on-first-use.

- [x] **PR 01 — Server: brands and owner invites for the admin** (#177). The `brand_invites` table, `create_brand`,
      `create_brand_invite` and the four admin routes. Owned by [SCHEMA.md](../docs/SCHEMA.md),
      [API.md](../docs/API.md) and [PERMISSIONS.md](../docs/PERMISSIONS.md).
- [x] **PR 02 — An invited owner accepts and lands in Manage** (#178). `accept_brand_invite`, the accept route and
      `/join/owner#<token>`. Owned by [SCHEMA.md](../docs/SCHEMA.md), [API.md](../docs/API.md),
      [PERMISSIONS.md](../docs/PERMISSIONS.md#owner-invites) and
      [FRONTEND_STRUCTURE.md](../docs/FRONTEND_STRUCTURE.md).
- [x] **PR 03 — Client: the Restaurants section on `/admin`** (#179). Owned by
      [FRONTEND_STRUCTURE.md](../docs/FRONTEND_STRUCTURE.md) and [COMPONENTS.md](../docs/COMPONENTS.md).
- [x] **PR 04 — Admin MFA: every admin route needs `aal2`** (#180). Owned by
      [PERMISSIONS.md](../docs/PERMISSIONS.md#admin-second-factor), [API.md](../docs/API.md) and
      [DEPLOYMENT.md](../docs/DEPLOYMENT.md).

What that slice left, and where it went: suspending or archiving a store and "view as" (PR 19); transferring or
removing an owner, and a search over the brand list (PR 20); the menu import (PR 15); the payout account
([gated](#gated-as-an-outline)); emailing an invite (after the pilot, with a second notification channel).
