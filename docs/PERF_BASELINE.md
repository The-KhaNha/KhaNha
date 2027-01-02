# Performance Baseline — KhaNha

Date: 2026-09-26
Commit: fb7e874 + uncommitted changes
Machine: Apple M5, macOS 26.4, Node v26.7.0, local Supabase, preview build (`vite preview` on the `vite build --mode development` output), Playwright Chromium

## Budgets

| Budget         | Limit                                                                                                                                                                                 | Measured at                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| LCP            | ≤ 3 s                                                                                                                                                                                 | 360×640, Slow 4G (150 ms RTT, 1.6 Mbps down, 750 kbps up), 4× CPU |
| INP            | ≤ 300 ms                                                                                                                                                                              | same                                                              |
| CLS            | ≤ 0.15                                                                                                                                                                                | same                                                              |
| Initial JS     | ≤ ~170 KB gzipped                                                                                                                                                                     | `vite build` output: entry + modulepreload chunks                 |
| Code splitting | route-level for staff, auth and checkout                                                                                                                                              | `client/src/App.tsx` + build chunks                               |
| Menu photo     | ≤ 80 KiB at 400w, ≤ 100 KiB at 900w (`client/perf-budget.json` `photoVariantKb`; the seed test checks every seed photo), sized to its box, lazy below the fold, aspect box (no shift) | `/media/` 400w/900w WebP variants, rendered at 360px              |
| API payloads   | lean JSON, no over-fetching; no chatty request waterfalls                                                                                                                             | per route                                                         |
| Polling        | paused while the tab is hidden; conservative intervals (metered data)                                                                                                                 | `/orders/:id`, `/orders`, `/staff`                                |

## Bundle

Single chunk — **no route-level code splitting at all** (`client/src/App.tsx` imports every page statically, no `lazy()`/`import()`). `StaffDashboardPage`, `LoginPage`, `RegisterPage`, `CheckoutPage` all ship in the one initial bundle.

| Asset                                   | Gzip                 | Raw       | Notes                                                              |
| --------------------------------------- | -------------------- | --------- | ------------------------------------------------------------------ |
| `assets/index-*.js` (entry, only chunk) | 152,473 B (148.9 KB) | 533,026 B | includes every route                                               |
| `assets/index-*.css`                    | 10,333 B             | 55,635 B  |                                                                    |
| **Initial JS total**                    | **148.9 KB**         |           | within the 170 KB budget by byte count, but structurally not split |

Raw source share (from source maps, top contributors): `@supabase/auth-js` 423K, `react-router` 367K, app code 211K, `react-dom` 131K, `@supabase/storage-js` 113K, `@supabase/postgrest-js` 109K, `@supabase/realtime-js` 100K, `lucide-react` 25K (imported by name everywhere — tree-shaken correctly).

`client/package.json` changed in this diff, but only in `devDependencies` (vitest, eslint, prettier, testing-library, jsdom, typescript-eslint) — no new runtime dependency, no bundle impact.

## Images

> Superseded 2026-12-14 (P3 PR 12b): the bundled `client/public/images/` files below no longer exist; every photo is now a
> `/media/` 400w/900w WebP. The first-run record is kept as it was; the current photo numbers are in History (2026-12-14).

Raw files (`client/public/images/`), all 900×700 px source JPEGs:

| File                  | Bytes   | Over 80 KB? |
| --------------------- | ------- | ----------- |
| cafe-cover.jpg        | 163,623 | yes         |
| veg-sandwich.jpg      | 154,367 | yes         |
| cheese-toast.jpg      | 133,741 | yes         |
| cappuccino.jpg        | 127,546 | yes         |
| french-fries.jpg      | 110,430 | yes         |
| watermelon-juice.jpg  | 108,999 | yes         |
| chocolate-brownie.jpg | 101,000 | yes         |
| berry-smoothie.jpg    | 84,858  | slightly    |
| blueberry-muffin.jpg  | 82,586  | slightly    |
| espresso.jpg          | 69,162  | no          |
| orange-juice.jpg      | 58,228  | no          |
| cold-coffee.jpg       | 55,941  | no          |

At 360×640 on `/menu`: every image is rendered at 112–170 px (device px) but served at its full 900×700 natural size — 5–8× oversized in each dimension, in every case. `loading="lazy"` is correctly applied to grid thumbnails and below-fold images; the above-the-fold popular rail and `cafe-cover.jpg` are eager, correctly. All images have a sized parent box (`boxH` non-zero before load) — no CLS shift observed (CLS ≈ 0 on `/menu`, `/cart`, `/orders/:id`).

`cafe-cover.jpg` is the LCP element on `/` (164 KB, rendered at 328×141 device px vs 900×700 natural).

## Web Vitals (median of 3, cold cache, Slow 4G, 4× CPU, 360×640)

| Route                                                               | LCP (runs)                   | Median LCP  | CLS      | INP (worst)                 | Long tasks >50ms                  |
| ------------------------------------------------------------------- | ---------------------------- | ----------- | -------- | --------------------------- | --------------------------------- |
| `/` (logged out)                                                    | 2380 / 2352 / 2344 ms        | **2352 ms** | 0        | 0 (no interaction scripted) | none                              |
| `/menu` (logged out, tap Add / open sheet / Escape / category chip) | 6192 / 6132 / 6172 ms        | **6152 ms** | ~0.0002  | 112 ms                      | one 112 ms, one 64 ms (both runs) |
| `/cart` (3 items, step quantity ×5 up/down)                         | 2032 / 1968 / 1972 ms        | **1972 ms** | ~0.0002  | 64 ms                       | none                              |
| `/orders/:id` (logged in as customer)                               | 1588 / 1600 / 1568 ms        | **1588 ms** | ~0.00005 | 0                           | none                              |
| `/staff` (secondary, not budget-held)                               | not run this pass (see note) | —           | —        | —                           | —                                 |

Total blocking time: negligible everywhere (single long task per run, all ≤ 112 ms, i.e. ≤ 62 ms over the 50 ms threshold).

## Bytes and requests per route (same cold/throttled load)

| Route         | Requests | Transfer    | API calls (encoded body)                                               |
| ------------- | -------- | ----------- | ---------------------------------------------------------------------- |
| `/`           | 6        | 330,020 B   | `/api/store` 268 B                                                     |
| `/menu`       | 14       | 1,154,926 B | `/api/menu` 4,360 B                                                    |
| `/cart`       | 8        | 508,943 B   | `/api/menu` 4,360 B                                                    |
| `/orders/:id` | 6        | 167,113 B   | `/api/orders/:id` 805 B, `/api/auth/me` 179 B (parallel, no waterfall) |

No serial API waterfalls observed on any route (all `/api/` calls on a page start together). The `/menu` page's 1.15 MB weight is almost entirely the 12 oversized photos (see Images above), and is the direct cause of its 6.15 s LCP.

## Polling (verified on a freshly-placed, non-terminal order; the only pre-seeded order, #1001, is already `COLLECTED`)

- `/orders/:id` (non-terminal, `POLL_MS = 4000` in `client/src/features/orders/useOrder.ts`): ~7 `/api/orders/:id` requests over 18 s (≈ 23 req/min, ≈ 23 KB/min at 1,005 B/response) — matches the coded 4 s interval.
- Hidden tab: 0 requests over 20 s with `document.hidden` forced true — polling correctly pauses.
- Restored visibility: fetch resumed within 1 s (2 requests observed instead of the ideal 1 — negligible, well below any budget; not investigated further).
- Terminal order (`COLLECTED`): 0 additional requests over 60s+ — `isTerminal()` correctly stops polling. (The pre-seeded order #1001 has already reached `COLLECTED` — was `COMPLETED` at measurement time, the status was later renamed — unlike the `PLACED`/`PREPARING` state described in scope — DB state has moved on since seeding.)
- `/orders` (customer list) and `/staff` share the same `useResource` pause/resume mechanism (`client/src/lib/useResource.ts`); not independently re-verified live given it's the identical, already-verified code path. `/orders` defaults to `pollMs = 8000` (`client/src/features/orders/useOrders.ts`); `/staff` uses `STAFF_POLL_MS`.

## Long tasks and re-renders (menu/cart, 4× CPU)

Scroll + 3 adds + open/close `ItemDetailSheet` on `/menu`, and 5× quantity step up/down on `/cart`: at most one long task per run, ≤ 112 ms, well under the 200 ms INP-risk threshold. No static review of `useCartStore()`/selector patterns triggered (spec only calls for it when long tasks show up over budget).

## API latency (local API, 20 requests each, warm-up excluded)

| Endpoint                       | p50  | p95  | bytes |
| ------------------------------ | ---- | ---- | ----- |
| health                         | 1 ms | 3 ms | 11    |
| store                          | 6 ms | 7 ms | 268   |
| menu                           | 5 ms | 6 ms | 4,360 |
| auth/me (customer)             | 5 ms | 6 ms | 179   |
| orders (customer)              | 6 ms | 8 ms | 1,804 |
| order:customer (single)        | 6 ms | 7 ms | 1,005 |
| orders (staff)                 | 7 ms | 9 ms | 1,804 |
| orders (staff, ?status=PLACED) | 6 ms | 7 ms | 1,008 |

All well within any reasonable latency budget (local network, seeded DB).

## Supabase query patterns (server/src/services/*.ts, static review)

- **Over-fetching:** bare `.select()` (`select *`) in `auth.service.ts:28` (profiles, single row), `menu.service.ts:11` (menu_items, ~12-row table, 3 unused columns vs `toMenuItemDto`), `order.service.ts:59` (menu_items lookup during order placement, bounded by cart size), `store.service.ts:9` (stores, single row, `.limit(1)`). None are on a list/polled endpoint with a large table — impact is minor at current data volumes. `selectOrders()` (`server/src/utils/serializers.ts:11`) already uses an explicit column list with embedded `stores`/`order_items`/`menu_items` relations — a good pattern, one round trip for order + lines + store.
- **N+1:** none found (`grep -n -B4 ".from("` shows no `.from(` inside a loop or `Promise.all(list.map(...))`).
- **Missing indexes:** none found on the hot paths. `orders(user_id, created_at)` and `orders(status, created_at)` cover `listOrders`/`getOrder`'s filters and sort; `menu_items(store_id, category)` covers the menu query's `store_id` filter (the `sort_order` in the same query isn't indexed alongside `store_id`, but `menu_items` is a ~12-row table, not a growing one — not worth an index).
- **Unbounded lists:** `listOrders` (`server/src/services/order.service.ts:98-107`) bounds the staff path with `STAFF_LIST_LIMIT = 100` but the customer path (`else query = query.eq('user_id', user.id);`) has no `.limit(`. `orders` is a growing table with an index on `(user_id, created_at)`, so it will scale in query cost, if not yet in payload size (2 orders total today).
- **Round-trips:** menu route = 2 sequential calls (`getStore()` then `menu_items`, both required); order creation = `getStore` → `menu_items` (pricing) → `place_order` RPC → `selectOrders` (confirm) — 4 calls, all necessary, and `place_order` already folds the stock-reservation + insert into one DB transaction. None exceed the 3-in-series threshold.

## Client fetch patterns (changed files: `CartButton.tsx`, `StatusTracker.tsx`, `ItemDetailSheet.tsx`, `StaffDashboard.tsx`)

All four changes are the react-hooks v7 fixes described in scope (ref/setState-in-effect → render-time derived state). None add a new fetch, change a `pollInterval`, or duplicate a GET already available via router state. No findings.

## Worker (`server/src/worker.ts`, 2026-11-01, P1 PR 04, local Supabase)

Reads are quick `pgmq.read` calls with a wait in the worker when a queue is empty (2 s when measured; since 24 December 2026 each handler's `pollSeconds`, 5 s to 60 s, docs/JOBS.md). The first
version long-polled for 5 s; its numbers are kept for comparison.

| Measure                                     | Quick reads (current)                                                               | Long-poll (first version, replaced)                               |
| ------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Idle `queue_read` per queue                 | 30/min (measured 15 in 30 s)                                                        | ~12/min                                                           |
| Connection held by an idle queue            | 1 of 100 samples (`pg_stat_activity`, every 250 ms)                                 | continuously: 1 per queue per replica                             |
| `GET :8001/health` per probe                | 7-8 ms, one `queue_metrics` RPC per queue (~0.1-0.6 ms in the database)             | same                                                              |
| Event pickup, `emit_event` to "Order event" | at most 2 s by design; 1.8-2.6 s measured through a CLI that takes 1.2-1.9 s itself | 101 / 130 / 106 ms                                                |
| Worker stop on SIGTERM                      | 116 ms                                                                              | 2.8 s (the read in progress finished its poll)                    |
| API `GET /api/orders` (customer), 40 req    | not re-measured (the worker now holds no connection)                                | with worker p50 9.9 / p95 11.8 ms; without p50 11.2 / p95 13.2 ms |

`GET /api/menu` is served from the 10 s in-process cache (1.4 ms), so it does not exercise the shared pool.
Local pooler config: `default_pool_size = 20`, `max_client_conn = 100`; PostgREST's own pool is separate.
Scaling: N queues hold N connections permanently. Revisit a shared poll (one loop reading all queues, or one
`queue_read` per ~5 s round-robin) or LISTEN/NOTIFY when N is about 5 or more on Free, or whenever the pooler or
PostgREST pool (default 10 in hosted Free) is above ~50% held by idle polls.

## Known over budget

- **LCP `/menu` = 6.15 s vs 2.5 s budget (146% over).** Root cause: 12 menu photos served at their full 900×700 source resolution (up to 164 KB each) while displayed at 112–170 px device boxes — 5–8× oversized in every case, 1.15 MB total page weight. Fix: a resize pipeline (or `srcset`/`sizes`) producing ~230–340 px variants would cut photo bytes by roughly 90%.
- **7 of 12 menu photos exceed the ~80 KB budget** (`cafe-cover.jpg` 164 KB down to `chocolate-brownie.jpg` 101 KB) — same root cause as above.
- **No route-level code splitting** — `client/src/App.tsx` imports `StaffDashboardPage`, `LoginPage`, `RegisterPage`, `CheckoutPage` eagerly; the build produces one 533 KB (149 KB gzip) chunk. Currently under the 170 KB byte budget, but structurally non-compliant and will regress past budget as any of those routes grow.
- **`listOrders` customer path has no `.limit(`** (`server/src/services/order.service.ts:98-107`) — unbounded for a growing table, no measured impact yet (2 orders exist).
- **Bare `select()` (select \*)** on `menu_items`, `profiles`, `stores` — minor over-fetch on small tables, no measured impact at current row counts.

None of the above were introduced by this change (the semantic diff is server-side logging + client hooks-correctness fixes); every item pre-dates it and is recorded here as the starting point.

## History

- **2026-09-27** · `fb7e874 + uncommitted changes` (round 2: image compression + 400px thumbnails, client localStorage
  persisted cache, server ETag/304 + in-process read cache, customer order-list cap, route-level code splitting for
  Checkout/OrderSuccess/Login/Register/StaffDashboard) — Initial JS 143.6 KB gzip (was 148.9 KB, −3.5%); `/menu` LCP
  2.88 s / INP 48 ms / CLS ~0.0002 (was 6.15 s / 112 ms / ~0.0002 — LCP −53%, still ~15% over the 2.5 s budget, no
  longer the 146%-over regression it was); `/menu` photo payload 406 KB total page weight (was 1.15 MB, −65%);
  `GET /api/menu` and `GET /api/store` p50 latency ~1 ms (was 5–6 ms, served from the new in-process read cache);
  `/orders/:id` polling unchanged at 15 req/min (4 s interval) but ~4.5 KB/min (was ~23 KB/min, −80%, from ETag 304s);
  hidden-tab pause and resume-on-visible still hold (0 requests hidden, 1 request on resume — the "2 requests"
  baseline quirk is gone). Customer `listOrders` is no longer unbounded (`CUSTOMER_LIST_LIMIT = 50` added). See
  report body (this run) for full deltas, the `cafe-cover.jpg` gap (StoreCard/menu banner still serves the
  full 900×700 original, 103 KB, even though a 400px thumbnail now exists for it), and CONFIRM items.
- **2026-09-27 (follow-up)** · same tree + storefront cover `srcSet`/`sizes` (`StoreCard.tsx`, `pages/Menu.tsx`, now
  using `cafe-cover-400.jpg`) — `/menu` LCP median 2532 ms (runs 2740/2532/2476; LCP element `cafe-cover-400.jpg`),
  page weight 322 KB (was 406 KB). Measured by the main agent with the check-3 method (preview build, 360×640, Slow 4G,
  4× CPU, cold cache) at DPR 1; a DPR 2–3 phone picks the 900px cover, so its gain is smaller. ~1% over budget.
- **2026-09-27 (round 3)** · `355fff5 + uncommitted changes` (ADMIN role + `/admin` site-settings dashboard, `site_settings`
  singleton with a 10 s in-process read cache, `listOrders` now sources its customer/staff list limits from that
  cache instead of fixed constants, COMPLETED→COLLECTED rename, max qty 10, `authStore.hydrate` single-flight) —
  Initial JS 144.3 KB gzip (`index-DVr1sxne.js` 147,789 B; was 143.6 KB, +0.5%, noise-level, still well under the
  170 KB budget); `AdminPage` confirmed lazy (`Admin-CShg55gW.js`, 1,463 B gzip, no `modulepreload`/`src` link in
  `index.html`'s initial set) — it did **not** land in the initial bundle; `roles.ts` (8 lines) and
  `sessionActivity.ts` (38 lines) are eager as scoped, both tiny, no measurable bundle impact. No new runtime
  dependency (`client/package.json` diff is devDependencies only — eslint/vitest/prettier toolchain). `/menu` LCP
  median 2292 ms (runs 2560/2260/2292, was 2532 ms — back within the 2.5 s budget, first time this round); `/orders/:id`
  LCP median 1540 ms (runs 1516/1540/1600, was 1588 ms, within noise). `cafe-cover` still serves the `srcset`
  400w/900w pair unchanged. `GET /api/orders` (customer) p50 6 ms / p95 8 ms / 609 B, `GET /api/orders` (staff) p50
  6 ms / p95 8 ms / 609 B, `GET /api/orders/:id` p50 6 ms / p95 7 ms / 606 B — all within noise of the round-1
  baseline (6–9 ms); `listOrders`'s new `await getSettings()` added no measurable latency because `site_settings`
  shares the same in-process TTL cache as menu/store (`server/src/utils/cache.ts`, 10 s TTL) — confirmed a cache hit
  by code inspection (`cached()` returns the stored promise on every call inside the TTL window) and by latency
  staying flat. `GET /api/admin/settings` p50 3 ms / p95 4 ms / 118 B; `PATCH /api/admin/settings` p50 6 ms / p95
  8 ms / 118 B, and the read cache is invalidated on every PATCH (verified live: PATCH then GET returns the new value
  immediately). Polling unchanged: `/orders/:id` (non-terminal `PLACED` order, freshly placed for this run) ~15
  req/min, transferSize 300 B/response (encodedBodySize 595 B — the ETag/304 still lands: `Content-Length` is 595 B
  but only ~300 B of headers cross the wire on repeat polls) ≈ 4.5 KB/min, matching the round-2 baseline; `/staff`
  ~15 req/min, transferSize 300 B/response (encodedBodySize 1,195 B) ≈ 4.5 KB/min, same ETag/304 behaviour — both 0
  requests over a hidden-tab window and 1 immediate request on resume. `TERMINAL_STATUSES` now reads `['COLLECTED',
'CANCELLED']` (`orderStatus.ts`) so polling still stops correctly at the renamed terminal state. The customer
  `listOrders` path is no longer a fixed `CUSTOMER_LIST_LIMIT` constant — it now reads `customer_order_history_limit`
  from the (cached) site settings, defaulting to 20 — this fully resolves last round's "no `.limit(`" advisory by
  making the cap admin-configurable instead of dropping it. See report body (this run) for the full delta table and
  CONFIRM items.
- **2026-09-27 (round 4)** · `55c3208 + uncommitted changes` (review round: `cache.ts` in-flight load shared past TTL
  via `expiresAt: Infinity` while pending, `app.ts` cache headers moved before pino-http/cors/express.json, stale-copy
  notice on `/` and `/menu` when a refresh fails over a persisted copy, `TopBar` logo `min-h-11`, server prod build via
  `tsconfig.build.json`, plus non-perf test/doc/seed/hook changes) — Initial JS 144.5 KB gzip (`index-ByUvrC2x.js`
  147,996 B; was 144.3 KB, +0.14%, noise-level, still well under the 170 KB budget); splitting unchanged (`Login`,
  `Register`, `Checkout`, `StaffDashboard`, `Admin`, `OrderSuccess` all separate chunks, none in the initial set). No
  new runtime dependency (`client/package.json` untouched this round). `/menu` LCP median 2268 ms (runs
  2268/2268/2292, was 2292 ms — within noise, still within the 2.5 s budget), CLS ~0.00016, INP 48–104 ms, one 57 ms
  long task (well under the 200 ms INP-risk line); `/` LCP median 1608 ms (runs 1616/1608/1608, was not separately
  tracked the last two rounds — within the 2.5 s budget by a wide margin). `/cart` and `/orders/:id` were not
  re-measured this round (untouched by the diff; carrying forward round-3 numbers: 1972 ms / 1540 ms, both
  within budget). Confirmed the stale-copy notice adds no layout shift: with `/api/menu` and `/api/store` aborted
  after a warm persisted-cache visit, "Showing your saved menu" / "Showing saved shop details" render and CLS stays
  ~0.00016 / 0 respectively — no shift from the notice mounting. `cache.ts`: 20 parallel `GET /api/menu` fired
  immediately after an order-placement invalidation (which calls `invalidate('menu')`) all completed in 9–26 ms with
  no serial stacking (consistent with one shared in-flight load, not 20 duplicate DB round trips); warm p50/p95
  settled back to 1 ms/1 ms afterward, matching round 3. `app.ts`: verified live that moving the `Cache-Control`/`Vary`
  middleware before `pino-http`/`cors`/`express.json` did not drop headers on paths that never reach the routers —
  an `OPTIONS` CORS preflight (204) and a malformed-JSON `POST /api/orders` (400) both still carry `Cache-Control:
no-cache` and `Vary: Authorization, Origin`; normal `GET` 304 revalidation on `/api/menu`, `/api/store`,
  `/api/orders` (customer) and `/api/orders/:id` all still return `304` with `0B` body. `cached()`/`invalidate()`
  usage unchanged (`menu`, `store`, `site_settings` cached; `persist: true` still only on `useMenu`/`useStore`, never
  on orders/profile). `server pnpm run build` (now via `tsconfig.build.json`) emits `dist/src/**` and `dist/scripts/**`
  only — no `dist/test/**`, no `*.test.js` anywhere in `dist` (confirmed by `find dist -iname "*test*"` returning
  nothing); `dist/` is gitignored and was removed after the check. No regressions found; nothing newly over budget.
- **2026-09-29 (feat/P0 final, `c68f0e0`)** · comparison run on Intel i9-14900HX (WSL2 Linux, Node v24.21.0, local Supabase, preview build, Playwright
  Chromium; the baseline machine was an Apple M5, so absolute times are only roughly comparable). Changes measured: rate limiter, security headers, early
  413, idempotency key on `POST /orders`, staff list split, menu cap, Button/Card/IconButton/EdgeFades atoms, dark scheme, `color-mix()` keyframes,
  `text-order-number` (cqi), boot frame, manifest/icons, checkout/register drafts. Method: cold cache, 360×640, DPR 1, Slow 4G, 4× CPU, median of 3.
  - **Bundle:** initial JS 91,054 B gzip (88.9 KB; `check:bundle` at level 9: 88.8 KB; was 87.4 KB on 2026-09-28, 144.5 KB in round 4) — budget 170 KB,
    within. CSS 11,066 B. `Login`, `Register`, `Checkout`, `OrderSuccess`, `StaffDashboard`, `Admin` and `supabaseClient` (58.8 KB gzip) are all separate
    lazy chunks, none in `index.html`.
  - **Web Vitals (median, runs):** `/` LCP 1408 ms (1428/1392/1408), CLS 0.054, INP n/a; `/menu` LCP 1484 ms (1484/1440/1604), CLS 0.0022, INP 72 ms,
    long tasks 50–86 ms; `/cart` LCP 1752 ms (1752/1740/6664, one outlier), CLS 0.0015, INP 32 ms; `/orders/:id` LCP **5532 ms** (5488/7496/5532),
    CLS **0.239** (0.2387/0.2387/0.239), INP 0; `/staff` (secondary) LCP 1684 ms, CLS 0.058.
  - **Over budget (new):** `/orders/:id` CLS 0.239 > 0.1 and LCP 5.5 s > 2.5 s. Attribution: the Google Fonts stylesheet is non-blocking
    (`client/index.html`, system font first). When it lands after the order content has rendered, `document.fonts` fills (5.5 s in the diagnosed run),
    text re-wraps, `scrollHeight` drops 838 → 783 px and the whole card stack shifts up 44 px in one frame, which also re-emits the text as a new LCP
    candidate. Reproduced in 5 of 7 diagnosed loads; a run where the stylesheet landed at ~2.2 s showed no shift, so the result depends on
    when the font CSS arrives (real network from this host). `/` (0.054) and `/staff` (0.058) show smaller shifts of the same kind (0.053 was already
    in the 2026-09-28 Lighthouse note).
  - **Bytes/requests:** `/` 7 req 129 KB (`/api/store` 268 B); `/menu` 15 req 271 KB (`/api/menu` 4,416 B); `/cart` 9 req 167 KB; `/orders/:id`
    10 req 168 KB (`/api/config` 202 B, order 595 B, `auth/me` 179 B); `/staff` 12 req 174 KB (`/api/orders` 1,983 B). On the two logged-in routes
    the order fetch starts (~1470 ms) only after the lazy `supabaseClient` chunk lands (~1450 ms): entry JS → chunk → API.
  - **Photos:** all 12 full JPEGs ≤ 81,101 B (`veg-sandwich` 81.1 KB, `cafe-cover` 80.9 KB, `cheese-toast` 79.9 KB); 12 `-400.jpg` thumbnails 11–24 KB.
    On `/menu` every `currentSrc` is a `-400.jpg`, natural width ≤ 1.1× box, below-fold cards `loading="lazy"`, every parent box has a height.
  - **Polling:** `/orders/:id` 15 req/min, 4.5 KB/min; `/orders` 8 req/min, 2.4 KB/min; `/staff` 15 req/min, 4.5 KB/min (300 B per 304); hidden tab 0
    requests in 20 s on all three; 1 request on resume; terminal (`COLLECTED`) order 0 requests in 15 s.
  - **API (p50/p95, 20 reqs):** health 1/1 ms, config 1/1, store 1/1, menu 1/1 (4,416 B), auth/me 5/7, orders (customer) 5/6 (1,983 B), order 6/8
    (595 B), orders (staff) 5/6 (1,983 B), `?status=PLACED` 5/6 (598 B). Menu cold 12.9 ms, warm 0.6 ms.
  - **Caching:** `store`, `menu`, `config`, `orders` (customer + staff), `orders/:id` all `Cache-Control: no-cache`, `Vary: Authorization, Origin`,
    weak ETag, `304` 0 B. `cached()` on menu/store/site_settings; `invalidate('menu')` on place (`finally`) and cancel; `createOrder` reads the
    uncached `getStore()`. `persist: true` only on `useMenu`, `useStore`, `useConfig`. Repeat visit to `/menu`: first card at 405 ms, `/api/menu`
    answers at 513 ms (304, 300 B), no skeleton (cold: skeleton, card at 1195 ms after the API at 1122 ms). Aborted Checkout chunk lands on the
    `PageBoundary` retry state. New security headers present (nosniff, `X-Frame-Options: DENY`, `Referrer-Policy`, CSP, `RateLimit` 600/60 s).
- **2026-09-29 (feat/P0, after fixes, `92da501`)** · re-check of the `/orders/:id` HIGH above after `73c239b` (boot-style
  `font-family` defers to `var(--font-sans)`, metric-matched `Jakarta Fallback Roboto/Arial` faces, hero status badge on
  its own line below `sm`), `1702860` (supabase-js chunk starts before first render when a session may exist) and
  `92da501` (`createOrder` reads in one `Promise.all`). Same machine and method as the entry above (cold cache, 360×640,
  DPR 1, Slow 4G, 4× CPU, median of 3), preview build of `--mode development`. This host has no Roboto/Arial, so Chromium
  was run twice: with `FONTCONFIG_FILE` adding Arimo (Arial-metric, what CI gets as Liberation Sans) and without it
  (DejaVu Sans fallback, which no real device uses).
  - **Bundle:** initial JS 91,059 B gzip (was 91,054 B), `supabaseClient` still a separate lazy chunk (58.96 KB gzip).
  - **CLS, with Arimo (medians, runs):** `/` 0 (0/0/0; was 0.054), `/orders/:id` 0.0054 (0.0054/0.0054/0; was 0.239),
    `/staff` 0.0279 (was 0.058), `/menu` 0.0001. **Without it:** `/` 0.054, `/orders/:id` 0 (0.006/0/0), `/staff` 0.032,
    `/menu` 0.0022; the `/` 0.054 is the DejaVu fallback's own wrap, gone with a metric-matched face.
  - **LCP, with Arimo:** `/` 1480 ms (1504/1396/1480), `/menu` 1580 ms, `/orders/:id` 2600 ms (2600/5536/1992), `/staff`
    1628 ms. **Without:** `/` 1392 ms, `/menu` 1548 ms, `/orders/:id` 1984 ms (5528/1984/1952), `/staff` 1628 ms.
  - **Residual `/orders/:id` LCP outlier (about 1 load in 3, 5.5-6.5 s):** the CLS cause is fixed, but in the slow
    loads the LCP candidate `<p>` (order status copy) is first painted only when the web font lands (font stylesheet
    177-5490 ms in one run; the diagnostic loads show the paragraph at 1996-2068 ms normally, 6512 ms once). Medians are
    2.6 s with Arimo (4% over) and 2.0 s without: within noise of the 2.5 s line; the outlier tracks the font CSS/file
    arrival from this host's real network, not app code. Not root-caused; a trace-level look is advised.
  - **Request timeline, signed-in `/orders/:id`:** `supabaseClient` chunk requested at 915 ms, lands 1372 ms; `/api/config`
    997-1164 ms; order and `auth/me` fetches start 1389 ms (was ~1470 ms; chunk 1450 before). The order fetch still
    starts only after the chunk lands (entry, then chunk, then API), about 80 ms earlier than before. `/staff`: chunk
    918-1409 ms, `/api/orders` starts 1440 ms.
  - **Other:** INP `/menu` 72 ms, long tasks 50-89 ms, none over 200 ms. Polling and API latency not re-measured (untouched).
- **2026-09-29 (feat/P0 fix batch, `b9f7828`)** · re-check of `git diff a9532bd..HEAD` against the loosened budgets (LCP ≤ 3 s,
  INP ≤ 300 ms, CLS ≤ 0.15, initial JS ≤ ~170 KB gzip). Same machine and method as the two entries above (preview build of
  `--mode development`, cold cache, 360×640, DPR 1, Slow 4G, 4× CPU, median of 3, Chromium with the Arimo Arial-metric fontconfig).
  - **Bundle:** initial JS 91,256 B gzip (89.1 KB; was 91,059 B, +0.2%), `supabaseClient` still a separate lazy chunk (58.96 KB gzip).
  - **LCP (median, runs):** `/` 1476 ms (1464/1476/1492), `/menu` 1628 ms (1628/1612/1628), `/orders/:id` 1736 ms (1740/1736/1612;
    was 2600 ms with a 5.5 s outlier, no outlier in these 3 runs), `/staff` 1812 ms (1796/1812/1816; secondary). The `/orders/:id` LCP
    element is the footer `<p class="text-caption text-muted">` ("Placed ... Picking up as ..."), not the hero: it is the largest text
    block on screen, and it now paints at first render rather than after a font swap.
  - **CLS (median):** `/` 0, `/menu` 0.0001, `/orders/:id` 0 (0/0/0.0054; was 0.0054), `/staff` 0.0003 (was 0.0279, first-poll jump gone).
  - **INP (worst tap, lab proxy):** `/menu` 64/64/80 ms in the vitals runs (Add then Escape). Add tap, 4× CPU, 3 taps per run x 3 runs:
    real 14-item menu 64/96/96 ms worst per run; mocked 500-item menu 96/96/96 ms (earlier measurement 48-104 ms). Handler processing is
    only 9-24 ms; the remainder is frame presentation, so 500 items costs nothing measurable over 14. Long tasks 50-88 ms, none over 200 ms.
  - **Idle paint cost, `/orders/:id`, 2 s trace at 4× CPU (3 runs):** 0 `Paint` events, `Layerize` 0.01-0.71 ms in total, `PrePaint`
    0.8-2.6 ms and `UpdateLayoutTree` 0.7-1.9 ms over 5 frames, i.e. the pulse runs on the compositor and no longer repaints each frame.
  - Polling, API latency and caching not re-measured (untouched by this batch).
    | 2026-11-02 | feat/p1-07-audit-read (uncommitted) | Server-only run for GET /api/admin/audit; client bundle unchanged (types only, not rebuilt). Audit endpoint default page (11 rows, 3,571 B): p50 10 ms / p95 12 ms; limit=100 p50 9 ms. Existing routes: store 4.8 ms, menu 9 ms single request. |
- **2026-11-02 (feat/p1-10-client-errors, uncommitted)** · server-only run for `POST /api/client-errors` (unauthenticated, per-IP limiter,
  strict zod body, scrub regex, one `warn` per report, 204, no DB). Client bundle unchanged (no client change, not rebuilt). Local API on :8110, 20 requests each after 2 warm-ups.
  - **Endpoint (5 reports, 13.8-20.4 KB body):** typical stack 1.7 / 2.1 ms (p50 / p95); max-size clean text 1.5 / 1.8 ms; 5 x ('a' x 500 message, 'a' x 3500 stack) 5.9 / 6.5 ms; 5 x 'eyJ' runs 1.4 / 1.6 ms. Limiter: 30 x 204 then 5 x 429 from a fresh window (default 30/60 s).
  - **Other routes (mounted before the gate, no cost seen):** health 1.4 / 1.7 ms, config 1.3 / 1.5 ms (202 B), menu 1.1 / 1.4 ms (4,416 B, in-process cache; 1.4 ms at the last baseline), store 1.1 / 1.5 ms. Within noise (< 5 ms).
  - **Scrub regex, direct microbench (tsx, parsing the schema in-process):** quadratic on a long run of characters that can start an email local part or a JWT. 5 reports at max length: 'a' x N 39 ms p50, `eyJ` x N 52 ms, '+' x N 43 ms, 'a.1-' x N 45 ms (max 60 ms); a 35,000-char run takes 830 ms, 350,000 chars 76 s (not reachable: zod `.max()` rejects before the transform). Not reproduced over HTTP (5.9 ms for the 'a' case), so the in-process figure is the pessimistic bound. Candidate fix: `(?<![\w.+-])[\w.+-]{1,64}@` for the email branch and `(?<![\w-])eyJ` for the JWT branch (0.03-0.07 ms on the same inputs).
    | 2026-11-02 | feat/p1-13-feature-flags @ 4333a4b (uncommitted) | Server-only run (P1 PR 13); client bundle unchanged (types only, not rebuilt). `evaluateFlag` 0.1-1.8 us/call (off/plain/roles ~0.1, percent with sha256 ~1.3-1.8; 10 000 calls, no DB), so isEnabled cost is the cached Map lookup plus that. Cached read `select key, enabled, rules from feature_flags`: Seq Scan, 0.09 ms exec (a handful of rows, pkey covers key lookups, no index needed). `PATCH /api/admin/flags/:key` (22 flips, audit + updated_at triggers, 2.2 ms in-DB): p50 9.1 ms / p95 10.1 ms. Existing routes vs baseline: store p50 1.1 ms, menu 1.0 ms (p95 3.1), me 8.4 ms, orders customer 8.2 ms, staff 9.0 ms: none slower. |
    | 2026-11-02 | feat/p1-15-idle-signout (uncommitted) | Server-only run for the idle sign-out check in `requireAuth` (`LOG_LEVEL=warn`, local API, curl, new session per fresh sample). Warm session, map hit: `GET /api/auth/me` p50 10.3 / p95 12.3 ms, `GET /api/orders` p50 10.6 / p95 13.3 ms. First request of a fresh session (one `touch_session` RPC): `auth/me` p50 15.6 / p95 18.6 ms, `orders` p50 16.6 / p95 19.9 ms, so the RPC costs about +5 to +6 ms once per session per 5 min per process (the second request of a fresh session is back to warm, 9.1 ms). Same-run unauthenticated controls: health/store/menu p50 1.3-1.4 ms. No A/B against the pre-change code (tree is uncommitted), so the map-hit overhead is not isolated; code inspection says one `Map.get` and an early-breaking sweep, microseconds. Eight concurrent first requests of one session each call the RPC (the map is set after it answers): 28-96 ms. `touch_session` statements: `auth.sessions` lookup is an Index Only Scan on `sessions_pkey` (0.02 ms), upsert via `session_activity_pkey` 0.43 ms, whole function 1.9 ms execution, planning ~0.6 ms. `purge_session_activity()` at 50k activity rows / 20k sessions: Hash Anti Join with two seq scans, 11.8 ms for a no-op run, 54 ms deleting 30k orphans, linear and nightly. |
- **2026-11-03 (feat/p1-11-client-error-sample @ bb32a53, uncommitted)** · P1 PR 11, `site_settings.client_error_sample_percent` carried to `GET /api/config` (`clientErrors.samplePercent`), `GET/PATCH /api/admin/settings`, `fallbacks.json` and the admin form. No browser Web Vitals pass (a separate UI check covers the form). Local API on :8111, 30 requests after 2 warm-ups, WSL2.
  - **Bundle:** `check:bundle` (build to a temp dir, `--mode development`): initial JS 91,282 B gzip (89.0 KB at level 9; was 91,256 B, +26 B, +0.03%), budget 170 KB; `fallbacks.json` is in the entry chunk, `supabaseClient` (58.8 KB) and all route chunks still lazy and outside the initial set. No new dependency.
  - **`GET /api/config`:** p50 1.0 / p95 1.1 ms (was 1.3 / 1.5), 239 B (was 202 B, +37 B = the `clientErrors` object). **`GET /api/admin/settings`:** p50 4.1 / p95 5.2 ms, 261 B; the new key is `"clientErrorSamplePercent":100,` = +31 B (the 118 B in the round-3 row predates the later setting columns, so it is not a like-for-like byte count; latency 3 / 4 ms then, +1 ms, under the 5 ms noise floor). `PATCH /api/admin/settings` (20 flips, all 200) p50 11.2 / p95 13.7 ms, 260 B; the round-3 figure was 6 / 8 ms, but the table now has the audit and `updated_at` triggers (the P1 PR 13 flag PATCH, same triggers, was 9.1 / 10.1 ms), so the gap is not this change; an A/B on the base branch was not run.
  - **Behaviour:** PATCH then `GET /api/config` returns the new `samplePercent` at once (37), so the read cache is invalidated; 101, -1 and 1.5 are 400; `config` and `admin/settings` revalidate with `If-None-Match` to 304, 0 B (`Cache-Control: no-cache`, `Vary: Authorization, Origin`). health 1.0 / 1.4, store 0.9 / 1.1, menu 0.9 / 1.0 ms (4,416 B): unchanged.
- **2026-11-03 (feat/p1-12-error-reporter @ 0040f5d)** · P1 PR 12, the browser error reporter and the app-scope
  `PageBoundary`. Base/head A/B on one machine (macOS arm64): initial JS 91,123 → 91,985 B gzip; `/` LCP 1456 →
  1432 ms, `/menu` LCP 1536 → 1552 ms, CLS 0 / 0.0001 both, `/menu` INP 48 → 48 ms. Details:
  [Browser error reporting](#web-vitals-ab-2026-11-03-0040f5d-against-its-base-572a359).

- **2026-11-09 (feat/p1-16-paise-contract @ eef97d9, uncommitted)** · P1 PR 16, server-only: migration drops `menu_items.price`, `orders.total`,
  `order_items.unit_price/line_total` and the `menu_items_sync_price` trigger; `place_order` re-created without the rupee writes. Client and response shape
  untouched, so no bundle/Web Vitals/polling run. Local API, curl, 30 requests after 2 warm-ups, 30 orders in the DB (all placed by this run, left in place).
  `GET /api/menu` p50 0.9 / p95 1.1 ms, 4,416 B (same bytes as PR 09); `GET /api/store` 0.9 / 1.1 ms; `GET /api/orders` customer (20 orders) 8.4 / 11.6 ms,
  13,276 B; `GET /api/orders/:id` 7.6 / 8.6 ms, 788 B; staff `GET /api/orders` 8.2 / 9.2 ms, 19,136 B (limit 100, 30 orders); `?status=PLACED` 8.6 / 11.4 ms.
  The DB held 0 orders before this run, so the order-list rows are not like-for-like with PR 09's (132 orders); per order they cost less than before. `POST /api/orders`
  (1 line, 20 x 201) p50 19.5 / p95 26.3 ms over HTTP (PR 09 14.4 / 17.2, PR 08 18.5 / 26.0: run-to-run session noise on a ~15-20 ms request; the 10-line batch hit the
  order rate limiter, 12 x 429, and is not reported). `place_order` in the database (300 one-line calls per round, rolled back, 3 rounds): p50 0.359 / 0.342 / 0.371 ms,
  p95 0.48-0.59 ms, against PR 09's 0.355 / 0.469 ms: unchanged, the dropped rupee writes are not measurable. Queries: `selectOrders()` keeps its explicit column
  list, no N+1, no new `select *` on a polled path; no index touched. No regression.

- **2026-11-09 (feat/p1-20-order-integrity @ 3f7ade8, uncommitted)** · P1 PR 20, server plus one optional client field: `place_order` now reads `stores.is_open FOR SHARE`
  before the stock loop and carries `is_available` through its existing `menu_items` read; `priceLines` compares `expectedUnitPrice` in memory. No bundle/Web Vitals/polling run.
  `place_order` in the database (300 one-line calls per round, rolled back, 3 rounds, interleaved with the PR 16 body re-created in a rolled-back transaction): PR 16 body
  p50 0.399-0.419 / p95 0.51-0.68 ms, PR 20 body p50 0.406-0.427 / p95 0.53-0.62 ms, about +0.01 ms (+2-3%, inside noise; PR 16's own row read 0.34-0.37 ms on a quieter
  machine, so only the same-session pair is comparable). Contention (pgbench, 10 clients x 200 rolled-back orders, same item and store, begin/place_order/rollback): PR 16
  body 3,573 / 3,239 tps, PR 20 body 3,481 / 3,162 tps (-2.5%); 1 client 546 vs 509 tps (-7%, 0.14 ms per transaction): concurrency scales the same, the share lock does not serialize
  orders. A store row write (admin/SQL) waits for an open place_order transaction and the reverse (measured 1.15 s against a 1.5 s artificial hold); in real use the hold is the
  ~0.4 ms transaction. The API never writes `stores`, and `update_order_status` does not touch it, so the staff PATCH path is unaffected. `POST /api/orders` over HTTP (1 line,
  10 x 201 after 2 warm-ups, per variant): without the field p50 15.2 / p95 20.2 ms, with `expectedUnitPrice` 13.5 / 19.5 ms (PR 16: 19.5 / 26.3 ms; session noise); a stale price is a 409 in 8 ms.
  Queries: `priceLines` adds no query (pure in-memory loop over the `menu_items` already read); `createOrder` still does getStore, menu_items, `place_order`, `selectOrders`.
  The 24 test orders were deleted afterwards (0 orders in the DB, as before). No regression.
- **2026-11-15 (feat/p3-break-postchange @ 4fd3ad3, uncommitted)** · /post-change perf run after the /break fixes (menu cards skip
  rendering in groups of 12, per-card `content-visibility` on staff cards, `syncOptions` effect, cart storage listener,
  `menu_items` insert-cap trigger). Chromium headless, Linux/WSL2, preview build, 360×640, Slow 4G, 4× CPU, 3 runs,
  median. Initial JS 99,753 B gzip (97.4 KiB; 91,985 B on 2026-11-03, +8.5%, within 170 KiB). `/s/campus-cafe/menu` LCP
  1756 ms / INP 112 ms / CLS 0.0022 (2026-11-03 `/menu`: 1552 / 48 / 0.0001; the route is now per store and the INP
  includes the Add sheet), `/` store list LCP 1224 ms / CLS 0.054, `/orders/:id` LCP 1164 ms, `/cart` (3 lines) LCP
  2216 ms / INP 32 ms. Throwaway data (a store with 489 live items in one category, 317 orders; removed afterwards):
  menu scroll top to bottom frame gap p95 33 ms / max 33-100 ms (the /break figure was ~155 ms), staff board scroll p95
  33 ms / max 83-100 ms (was ~357 ms). One load-time long task of 180-237 ms (mounting 489 cards / 317 order cards).
  489-item menu 269,661 B and 317-order board 270,625 B, uncompressed at the API (LCP 3.3 s / 3.5 s, over 3 s: payload
  bound). Polling: `/orders/:id` 15 req/min 4.4 KB/min, `/orders` 7 req/min 2.1 KB/min, `/staff` 30 req/min 8.8 KB/min
  (orders and `/stores/:slug` both at 4 s), all three 0 hidden, resume 1 / 1 / 2 fetches. Repeat visit: first card at
  1016 ms before `/menu` finished at 1145 ms, no skeleton (489 items: 1220 vs 2830 ms). Menu p95 4 ms (489 items), 304
  with 0 bytes on every endpoint. Menu insert trigger costs ~3 ms per insert (local).
- **2026-12-09 (fix/audit-client-fixes @ f055502, uncommitted)** · client-only run: the customer `/orders` list stops polling once
  every order is finished (`useOrders.ts`), `MemoOrderCard` in the history, the checkout success hold removed, `lib/buzz.ts`,
  Button `wrap`, TopBar `flex-wrap`. Chromium headless, Linux/WSL2 (Intel i9-14900HX, Node v24.21.0), preview of a
  `--mode development` build, 360×640, DPR 1, Slow 4G, 4× CPU, cold cache, median of 3. Every number below has an A/B against
  a build of HEAD (`f055502`, same machine, same run).
  - **Bundle:** initial JS 131,938 B gzip (128.9 KiB; entry 104,168 + `Button` 22,641 + `jsx-runtime` 3,437 + `useResource` 1,171 +
    `runtimeEnv` 521) against 131,601 B for HEAD: this change adds +337 B (+0.26%). Against the 2026-11-15 row (99,753 B) it is
    +32.3%, all of it from work merged since (P3 to P8); still within 170 KiB. `Login`, `Register`, `Checkout`, `OrderSuccess`,
    `StaffDashboard`, `Admin`, `ManageStore`, `supabaseClient` (56,046 B) all lazy and outside `index.html`. No dependency change.
  - **Web Vitals now / HEAD (LCP ms, runs):** `/` 1424 (1428/1424/1420) / 1416, CLS 0.0529 both; `/s/campus-cafe/menu` 1864
    (1856/1864/1892) / 1872, INP 128 / 120, CLS 0.0022 both; `/cart` (3 lines, 5 quantity steps) 2664 / 2656, INP 48 both;
    `/orders/:id` (a COLLECTED order) 2016 / 2012, CLS 0; `/orders` (8 orders) 2788 / 2764, CLS 0; `/staff` (secondary) 1644 / 1664.
    The 11-15 row read `/` 1224, `/menu` 1756, `/cart` 2216, `/orders/:id` 1164: LCP is ~200 ms higher on every route in both
    builds, which matches the +32 KB gzip entry at 1.6 Mbps (+160 ms) plus parse at 4×. First long task on every route 144-166 ms
    (11-15: 50-86 ms), in HEAD too. Signed-in routes: entry JS ends ~1094 ms, `supabaseClient` 1239-1724 ms, then the order
    fetch starts at ~1751 ms (entry, chunk, API; unchanged since 2026-09-29).
  - **History polling, 200 orders served by a route override (no writes), 4× CPU:** all finished, 70 s window: HEAD 8 polls (6.9
    req/min), each followed by a 50-91 ms long task; now 1 request, 0 polls, 0 long tasks; hidden tab 0 requests, one fetch on
    return. One active order whose `updatedAt` moves on every poll, 48 s window: HEAD script time 450 ms and 6 long tasks of 54-105
    ms; now 40 ms script and none over 50 ms (8 polls, none over 50 ms in a 70 s window). The active order turning COLLECTED on
    its third poll stops polling (3 requests, then none). The audit's ~400 ms per poll was not reproduced: this host measures a
    production build (50-105 ms), which is likely why. Initial mount of the 200 cards is one 163-280 ms long task, same in both.
  - **Polling (real data):** `/orders/:id` (PLACED) 15 req/min, 4.39 KB/min (300 B per 304); `/orders` (5 active) 7 req/min,
    2.05 KB/min; staff board `/staff/campus-cafe` 30 req/min, 8.79 KB/min (orders and store at 4 s); all three 0 requests in 20 s
    hidden; resume 1 / 1 / 2 fetches; a COLLECTED order 0 requests in 20 s.
  - **Interaction (menu scroll, 5 adds, sheet; cart 5 steps; 4× CPU, 3 runs):** no long task after load, INP 32-40 ms.
  - **Bytes:** `/` 12 req 175 KB; `/menu` 19 req 308 KB (`/api/stores/campus-cafe/menu` 1,842 B); `/cart` 14 req 306 KB; `/orders/:id`
    13 req 210 KB; `/orders` 17 req 427 KB (its order thumbnails are 900px WebP files in 40 px boxes, 23-63 KB each where the 400px
    variants are 8-19 KB: `OrderCard` passes `FoodPhoto` no `srcSet` because the order DTO has no `imageSrcSet`; not from this
    change); `/staff` 15 req 214 KB.
  - **API (p50/p95, 20 reqs):** health 1/2 ms, config 1/1 (313 B), stores 1/1 (3,342 B), `stores/:slug/menu` 2/2 (3,556 B),
    `stores/:slug` 2/3, auth/me 9/11 (213 B), orders customer (8) 10/13 (7,891 B), order 12/16 (1,368 B), staff store orders
    13/14 (32,720 B). `config`, `stores`, `stores/:slug`, menu, orders, one order, staff store orders: `Cache-Control: no-cache`,
    `Vary: Authorization, Origin, Accept-Encoding`, 304 with 0 B.
  - **Caching:** repeat visit to the menu: first card at 585 ms, `/api/menu` ends at 671 ms (304, 300 B), no skeleton (cold: skeleton,
    card 1515 ms, API 1415 ms). `persist: true` only on `useConfig`, `useStores` (twice), `useStoreMenu`. An aborted Checkout chunk
    lands on the "This page didn't load / Try Again" state. `nginx/default.conf.template`: assets immutable 1 year, images 1 week,
    `index.html` no-cache.
  - **Photos:** all 12 full JPEGs ≤ 81,101 B (≤ 81,920), 12 `-400.jpg` thumbnails 11-24 KB, unchanged. On `/` and `/menu` every
    `currentSrc` is a thumbnail or a `-400` variant, every box has a height, below-fold cards are lazy.

## CI numbers

Lighthouse CI (`.github/workflows/perf.yml`, config `client/lighthouserc.json`) runs `/` and `/menu` on the compose
stack at 360×640, simulated Slow 4G (150 ms RTT, 1638 kbps) and 4× CPU, three runs each, on PRs touching `client/**`
and nightly. LCP ≤ 3000 ms, CLS ≤ 0.15 and TBT ≤ 300 ms (from `client/perf-budget.json`) warn for now. The report is the `lighthouse-report` artifact.
perf-auditor records the numbers here and re-baselines on Node 24.

### 2026-09-28: LCP fix on the compose stack

Lighthouse (simulated, `client/lighthouserc.json`, three runs, median), before → after: `/` LCP 2704 → 2253 ms,
FCP 1953 → 1502 ms, score 94 → 98; `/menu` LCP 3755 → 2252 ms (runs 2104–2328), FCP 1953 → 1502 ms, score 88 → 98;
CLS unchanged (0.053 / 0.002), TBT 0. Initial JS 145.5 → 87.4 KB gzip (supabase-js on demand), transferred JS
173 → 88 KB (gzip_static at level 9), page weight `/menu` 528 → 419 KB. Applied throttling (Playwright + CDP, Slow 4G,
4× CPU, 360×640): `/menu` LCP 1.66–2.05 s, `/` 1.63–1.78 s. `lhci autorun` assertions pass with no warnings.

## Order writes with events (P1 PR 05, 2026-11-01, local API)

`place_order` / `update_order_status` now call `emit_event` (one `domain_events` insert + one `pgmq.send` to
`q_notifications`) in the same transaction; `update_order_status` takes `select … for update` first. The baseline
above recorded no order-write latency, so these are the first absolute numbers (30 requests each, one customer,
one staff, sequential).

| Request                                             | p50   | p95   | Notes                                                                             |
| --------------------------------------------------- | ----- | ----- | --------------------------------------------------------------------------------- |
| `POST /api/orders` (1 line)                         | 19 ms | 33 ms | 201                                                                               |
| `PATCH /api/orders/:id/status` (PLACED → PREPARING) | 13 ms | 15 ms | 200                                                                               |
| `PATCH` repeat (same status)                        | 13 ms | 19 ms | 200, writes nothing: no `domain_events` row, no queue row, `updated_at` unchanged |

- `emit_event` alone: ~0.1 ms per call (200 calls in 19.5 ms, rolled back); not a measurable share of the request.
- Growth: 60 `domain_events` rows for 30 orders taken PLACED then PREPARING (1 row per write),
  avg 270 B per row (`order.placed` 256 B, `.preparing` 296 B); a full order (PLACED, PREPARING, READY, COLLECTED)
  is about 1.1 KB. The matching `q_notifications` row averages about 513 B until the worker archives or deletes it.
- Bounds: `purge_domain_events()` (nightly, 30 days) bounds `domain_events`. `q_notifications` is bounded only
  while the worker runs; with the worker stopped it grows by one row per event (80 rows after this run).
- Rate limit: `RATE_LIMIT_WRITE_MAX` = 30 writes per user per 60 s, so a 30-request sample needs a fresh window.
- **2026-11-02** · `feat/p1-08-order-snapshots` + uncommitted changes (P1 PR 08, order snapshots v2: `selectOrders()` reads
  `orders.store_id/store_name` and `order_items.image_url` instead of joining `stores` and `menu_items`; `place_order`
  reads `stores.name` and `menu_items` name/image/category once at insert). Server-only, no client change, so the bundle,
  Web Vitals and polling intervals were not re-measured. Local API on :8108, WSL2, 25 orders placed first, 30 requests
  per read after 2 warm-ups. `GET /api/orders` (customer, 20 orders) p50 9.0 / p95 10.1 ms, 11,732 B; `GET /api/orders`
  (staff, 25 orders) p50 9.3 / p95 11.7 ms, 14,662 B; `?status=PLACED` p50 9.1 / p95 12.7 ms; `GET /api/orders/:id` p50
  8.3 / p95 10.1 ms, 595 B (unchanged from the round-3 595 B: the DTO is identical). `POST /api/orders` (1 line, 25
  requests, all 201) p50 18.5 / p95 26.0 ms (PR 05: 19 / 33 ms, not worse). EXPLAIN ANALYZE of the equivalent list query
  over 25 orders: joined shape (old) 0.347 ms execution / 0.71 ms planning with an extra `stores_pkey` and a
  `menu_items_pkey` index scan per order (20 loops each); snapshot shape (new) 0.264 ms / 0.58 ms, only the
  `order_items_order_id_line_number_key` index scan remains; no Seq Scan on `order_items`. Caveat: the old code was not
  re-run end to end, and the round-3 reads were taken on a different machine with 2 orders, so the HTTP p50s (6-8 ms
  then, 8-9 ms now with 10x the rows) are not a like-for-like comparison; the within-database EXPLAIN pair is the
  evidence that the read got cheaper. Snapshot sample verified through the API (`store.name`, `items[].imageUrl`).
- **2026-11-03** · `feat/p1-14-client-flags-config` @ `bb32a53` + uncommitted changes (P1 PR 14: `GET /api/config` also reads
  `getFlags()` through `cached('feature_flags', PUBLIC_READ_TTL_MS)` in a `Promise.all` with `getSettings()`, keeps the
  client-visible flags and evaluates each with no caller). Server-only, no client change, so the bundle, Web Vitals and
  polling intervals were not re-measured. Local API on :8114, WSL2, Node 24, 30 requests per warm sample after 2
  warm-ups (20 per cold sample), `PUBLIC_READ_TTL_MS` default 10 s. **Warm** (both caches hit): 0 flag rows p50 1.01 /
  p95 1.59 ms, 202 B; 1 hidden row (0 client-visible) 0.94 / 1.43 ms, 202 B; 20 client-visible flags 1.01 / 1.38 ms,
  614 B (about 20 B per flag); baseline `/api/config` 1.3 / 1.5 ms, 202 B (2026-11-02), so no change (< 5 ms).
  **Cold flags** (PATCH `/api/admin/flags/:key` flip, then the next GET; settings still warm): 0 client-visible 3.88 /
  5.46 ms, 20 client-visible 3.93 / 4.75 ms (hidden-flag flip) and 4.95 / 5.58 ms (visible-flag flip), 614 B. **Cold
  both** (`PUBLIC_READ_TTL_MS=0`, every request misses both): 0 rows 4.88 / 7.04 ms, 20 visible 4.74 / 7.35 ms. Cold
  costs about 3.5-4 ms over warm (one PostgREST round trip) and is paid at most once per TTL per API instance or after
  a flip; both-cold is not slower than flags-only cold, so the `Promise.all` fetches in parallel, not in series. The
  flag count does not move the cold time (0 vs 20 rows within 0.2 ms). The cold-flags baseline did not exist (the
  config route had one cached read), so there is no old cold number; the old code was not re-run. **Revalidation:**
  `Cache-Control: no-cache`, `Vary: Authorization, Origin`, ETag identical on back-to-back GETs and after the 10 s
  cache expiry (0 and 20 flags), `If-None-Match` answers 304 with 0 B; after a real flag change the old ETag gets 200
  with the new 615 B body. **Caveat:** flipping a visible flag and flipping it back changes the ETag (the row moves in
  the heap, `getFlags()` selects with no `ORDER BY`, so `features` key order changes; bodies were not diffed), costing
  each client one extra 614 B download; harmless, but `.order('key')` in `getFlags()` would make the ETag depend on
  content only. Run notes: the first visible-flag cold sample was discarded (10 of its 20 PATCHes hit the 30/min write
  limiter, 429) and rerun in a fresh window (20 PATCH 200).
- **2026-11-03 (feat/p1-09-paise-expand, uncommitted)** · server-only run for P1 PR 09 (money in paise, expand: `place_order` prices every line from
  `menu_items.price_paise` in one read and compares each sent `unit_price_paise`, a `BEFORE INSERT OR UPDATE OF price, price_paise` sync trigger on
  `menu_items`, serializers convert paise to rupees on every menu and order read). Client bundle, Web Vitals and polling intervals unchanged (no client
  change, not re-measured). Local API on :8109 (`LOG_LEVEL=warn`, write limiter raised so 100+ POSTs fit), 30 requests per cell after 2 warm-ups, seed
  freshly reset. No HIGH or MEDIUM finding.
  - **Bytes are unchanged, by construction and measured:** the DTO keys and their order are identical (serializer diff only wraps four fields in
    `paiseToRupees`), and in the DB every rupee column equals its paise column over 100 (132 orders, 422 lines, 11 menu rows, 0 mismatches), so the same
    integers are sent. `GET /api/menu` 4,416 B on the untouched seed (the same figure as the 2026-11-02 PR 10 row); all 15 `price` fields whole
    numbers (90-150). `GET /api/orders` customer, 20 orders: 11,832 B (PR 08: 11,732 B for a different cart mix); `GET /api/orders/:id` 600 B (PR 08:
    595 B; the 5 B is order-number digits and cart contents, not the shape). Every order passed `unitPrice x quantity = lineTotal` and `sum(lineTotal) = total`.
  - **`POST /api/orders` (HTTP, all 201):** 1 line p50 14.4 / p95 17.2 ms (second batch 14.0 / 19.3; PR 08 row 18.5 / 26.0, a different session, so
    not like-for-like); 10 distinct lines p50 14.6 / p95 15.9 ms. Needed the 4 stock-tracked items raised to 1,000,000 locally so ten distinct items fit
    (the seed has 11 items, 4 with a stock count).
  - **`place_order` in the database (controlled A/B, 600 one-line and 300 ten-line calls per side, 4 interleaved rounds, rolled back, no HTTP):** PR 09
    1 line p50 0.355 / p95 0.469 ms vs the PR 08 body (plus paise columns derived from rupees so it runs on this schema) 0.329 / 0.471 ms, +0.026 ms
    (+8%); 10 lines 0.882 / 1.069 ms vs 0.816 / 1.047 ms, +0.066 ms (+8%). The extra is the `jsonb_agg` of the priced lines and the second pass over it,
    under half a percent of the 14 ms request; both are well under the 5 ms noise floor of this baseline's regression rule.
  - **Pricing read, `EXPLAIN (ANALYZE, BUFFERS)`:** `menu_items` joined to the sent lines, 11 rows: Hash Join over a Seq Scan, 1 buffer, 0.10 ms
    (1 line) / 0.14 ms (10 lines), planning 0.07-0.13 ms; forced to the index it is `menu_items_pkey`, 16 buffers, 0.065 ms (the planner is right to
    prefer the seq scan on one page). At the 500-item menu cap (506 rows, analysed, rolled back): still a Seq Scan feeding a Hash Join, 11 buffers,
    0.22 ms execution for 10 lines (the planner assumes 1,000 rows from `jsonb_to_recordset`, so it never picks the index; harmless at 500 rows, revisit
    only if the menu cap is raised well past that). No new index needed.
  - **Sync trigger cost on a `menu_items` price UPDATE (committed, pgbench 1 client, 5 s cells, 4 rounds in alternating order):** sync on vs off with
    audit on 1.383/1.387/1.329/1.397 ms vs 1.336/1.371/1.377/1.349 ms (+0.016 ms mean); with audit off 1.243/1.150/1.165/1.220 vs
    1.164/1.137/1.166/1.202 ms (+0.027 ms mean): about +0.02 ms, ~1-2% of a ~1.3 ms statement, inside the round-to-round noise. `EXPLAIN ANALYZE` lists it at
    0.09 ms on a single cold call (the existing `menu_items_audit` trigger 0.13 ms; audit costs about +0.17 ms per price UPDATE in the pgbench cells, not
    new). It does not fire on `place_order`'s stock decrement (`UPDATE OF stock_quantity` has no trigger line, 0.081 ms) nor on any read; only an admin
    price edit pays it.
  - **Reads, 30 requests (PR 08 / PR 13 rows in brackets):** `GET /api/menu` warm p50 0.8 / p95 1.0 ms (1.0 / 3.1), cold after an order invalidated the
    cache 7.7 / 9.2 ms (10 samples; run 1 8.1 / 11.4); `GET /api/store` 0.9 / 1.1 ms; `GET /api/orders` customer 9.6 / 10.2 ms (9.0 / 10.1; run 1
    9.1 / 11.8), `GET /api/orders/:id` 6.5 / 7.1 ms (8.3 / 10.1); `GET /api/auth/me` 5.8 / 6.7 ms. Staff `GET /api/orders` with 132 orders and 422 lines:
    14.7 / 16.8 ms, 137,242 B (run 1 with 6-line carts: 12.6 / 14.4 ms, 110,490 B); PR 08's staff row had 25 orders (9.3 / 11.7 ms, 14,662 B), so it is
    not comparable: about 1 KB and 0.1 ms per order of this size. No read moved by 5 ms or 20%.
  - Run 2's menu was 4,434 B because the stock raise lengthened `stockQuantity`; it is not a code effect. Raw output: `KhaNha-wt/.logs/p1-09-perf.out`.
- **2026-11-03 (feat/p1-09b-reprice-retry)** · client-only run for the `Checkout.tsx` change (after a 409 `PRICE_CHANGED`, Pay
  stays off with "Updating price…" until the one menu reload lands; if that reload fails, the error card gets one more sentence and a Try Again that
  reloads the menu once per tap). No new dependency, route or request type. Bundle built from the tree and from `HEAD~1` the same way (no source
  maps, `check-bundle.mjs`, gzip -9): initial JS 91,163 B vs 91,162 B (`--mode staging`; 91,146 vs 91,149 B in `--mode development`; 89.1 KB, budget
  170 KB), `Checkout` chunk 3,441 B vs 3,334 B (+107 B, +3.2%, lazy, not in the initial set). Requests (real dev server, 360x640, Slow 4G, 4x CPU,
  one run): `GET /api/menu` once per `PRICE_CHANGED`, once per Try Again tap (a double-click still sends one, the button leaves with the first press),
  0 in 12 s idle; every menu GET sent `If-None-Match` and cost 300 B on the wire for a 4,416 B body (304); the dev server's 2 GETs on arrival are
  StrictMode, the production build sends 1. Production build served by route interception (CPU 4x only; no network emulation, no HTTP cache), 5 runs
  each, base vs change, through arrival, one reprice and (change only) two failed reloads: no long task over 50 ms in any phase, INP 24-48 ms (base) vs
  32-48 ms (change), CLS at most 0.0003. `/menu`, `/`, `/cart`, `/orders/:id`, polling and API latency not re-measured (the diff cannot reach them).
  No regression.

## Browser error reporting (P1 PR 12, 2026-11-03)

Scoped comparison at `572a359 + uncommitted changes`, Node v24.21.0, Linux. Reused the final minified
`build:container` output; gzip figures use level 9 and the Vite manifest's static import graph. No dependencies,
images, server queries or polling intervals changed.

| Metric                                          | Budget                | Previous recorded value          | This run                        | Result                                                    |
| ----------------------------------------------- | --------------------- | -------------------------------- | ------------------------------- | --------------------------------------------------------- |
| Initial JavaScript                              | 170 KiB               | 91,163 B (PR 09b, staging build) | 92,134 B (90.0 KiB)             | within budget; +971 B (+1.1%) against that recorded build |
| Reporter module alone, minified and gzipped     | 1 KiB (PR 12 plan)    | absent                           | 1,017 B                         | within budget                                             |
| `supabaseClient` lazy chunk                     | outside initial graph | outside initial graph            | 58,810 B                        | remains lazy                                              |
| Checkout / staff / login / register lazy chunks | outside initial graph | outside initial graph            | 3,425 / 4,199 / 1,362 / 1,294 B | remain lazy                                               |

The earlier bundle was built in staging mode and this output in container mode, so the +1.1% is a comparison with
the recorded size, not a controlled attribution of every byte to PR 12. No measured bundle regression crosses the
20% threshold or its absolute budget.

The reporter scans at most 8,000 characters per field and accepts at most five reports per page load. A direct
Node microbenchmark of five crafted 8,000-character inputs (30 samples per input) measured the slowest case, a
long dotted run, at p50 2.53 ms / p95 2.71 ms; the other cases' p95 was at most 0.17 ms. These are unthrottled
microbenchmarks, not browser INP measurements. Each serialized report is capped at 4,096 UTF-8 bytes including JSON
escaping: five reports plus their envelope stay below 21 KiB, within the browser's 64 KiB keepalive allowance.
Reports batch on a 250 ms debounce or `pagehide`, are never retried or persisted, and cannot load the auth chunk.

The final reporter shares the bounded chunk-failure classifier with `PageBoundary` and excludes chunk failures
from its global error/rejection path. Classification sees at most 8,000 characters, with at most 80 characters
between `chunk` and `load`/`fail`; repeated `chunk ` input measured p50 0.43 ms / p95 0.57 ms (30 samples). The
unbounded intermediate pattern was quadratic (32,000 characters took 116.7 ms); the final implementation and its
long-input regression guard remove that issue. Cap and sampling checks run before message normalization.

`App` uses the existing public persisted config hook and its in-flight-coalesced `fetchConfig`; no new polling
loop or serialized request waterfall is introduced. With no loaded or cached server config, reports remain
buffered rather than using the fallback's 100% setting. Existing settings/flags read caches and invalidation are
unchanged. The change adds no database round trip to the reporting endpoint.

The responsive verification covered page crashes, shell crashes, chunk-load failures and the normal state at
320/360/390/412/768/1024/1280/1440 px, including the 390 px Slow 4G / 4× CPU pass, 200% text and 44 px controls.
The local API accepted render reports with 204 and logged scrubbed route, stack and client version. These are
functional and layout checks. Per-route transfer totals, polling cost and API latency were not remeasured (no
request, poll or query changed).

### Web Vitals A/B (2026-11-03, `0040f5d` against its base `572a359`)

Both commits built with `vite build --mode development` and served with `vite preview` (proxying `/api` to a local
API on seeded local Supabase), measured in one interleaved session: Chromium headless shell 153, macOS arm64, cold
cache, 360×640, DPR 1, Slow 4G (150 ms, 1.6 Mbps / 750 kbps), 4× CPU, three runs per route, median. INP is the worst
interaction (Add, then Escape) on `/menu`. The machine differs from the 2026-09-29 entry (Linux with Arimo), so the
controlled comparison is base against head here, not against that entry.

| Metric                       | Budget  | Base `572a359`           | PR 12 `0040f5d`          | Result       |
| ---------------------------- | ------- | ------------------------ | ------------------------ | ------------ |
| Initial JavaScript (gzip -9) | 170 KiB | 91,123 B                 | 91,985 B                 | +862 B       |
| `/` LCP (runs)               | 3000 ms | 1456 ms (1456/1456/1432) | 1432 ms (1436/1432/1368) | within noise |
| `/menu` LCP (runs)           | 3000 ms | 1536 ms (1536/1536/1532) | 1552 ms (1536/1552/1568) | within noise |
| CLS `/` / `/menu`            | 0.15    | 0 / 0.0001               | 0 / 0.0001               | unchanged    |
| `/menu` INP (runs)           | 300 ms  | 48 ms (64/48/48)         | 48 ms (48/48/48)         | unchanged    |
| Long tasks over 50 ms        | –       | one of 68 ms on `/`      | none                     | –            |

The LCP element on both routes is `cafe-cover-400.jpg` in both builds. The reporter and the app-scope boundary add
no measurable cost to first paint or to the first interaction.

No remaining HIGH or MEDIUM performance finding.

| 2026-11-30 | feat/p5-04-cancellation-policies + uncommitted | Partial run (payload, plan, cache, bundle; no Web Vitals): initial JS 122.0 KB gzip (21 chunks); `/stores/:ref` 590 B gzip (+218 B), `/stores/:ref/menu` 1,184 B gzip (+214 B), 304 = 0 B; policy embed 0.05 ms, cached reads p50 1.5 ms; polling unchanged. |
| 2026-12-01 | feat/p5-05-checkout-holds `5cf796b` | Partial run (API, DB, cron; no Web Vitals, no bundle build): `POST /api/orders` (untracked item, 1 line, local API, 18 samples under the write limiter) p50 20 ms / p95 44 ms / 713 B, first (cold) request 159 ms; no earlier POST figure exists in this file, so this row is the baseline for it (placement now also runs the PENDING_PAYMENT to PLACED update, one extra audit row and domain event, and a `for no key update` per tracked line). `expire_holds` scan: `orders_hold_expires_at_idx` (partial, `status = 'PENDING_PAYMENT'`) is used as an ordered index scan with no sort (`EXPLAIN`, seqscan disabled because the local table holds 20 rows); `order_items` lookups ride `order_items_order_id_line_number_key`. pg_cron `order-deadlines` every minute: 113 runs, all succeeded, empty-batch cost avg 7.1 ms / max 22.8 ms; `purge-cron-history` nightly keeps two days (about 2,900 rows). Client: only the admin settings field (`holdTtlSeconds`) in the lazy `Admin` chunk; initial JS unchanged by construction. Cache invalidation unchanged (`settings.service.ts` still calls `invalidate()` on the settings write). |
| 2026-12-01 | feat/p5-06-checkout-api `ebc7c3c` | Partial run (API, DB; no Web Vitals, no bundle build): `POST /api/checkout` (untracked item, 1 line, fake provider, fresh user under the write limiter, 9 warm samples) p50 37 ms / p95 62 ms / 993 B, first (cold) 98 ms; a replay of a key still holding p50 35 ms; `POST /api/orders/:id/abandon` (10 samples) p50 19 ms / p95 38 ms. No earlier checkout figure exists, so this row is its baseline. Order reads now embed `payments (state, provider)`: `payments_order_id_key` (unique) is the index used (`EXPLAIN`, seqscan disabled, 6-20 row tables locally); PostgREST `orders` limit 50, with vs without the embed, p50 4 ms vs 4 ms (too few rows to separate them; re-measure on a larger table). Customer `GET /api/orders` p50 9 ms / p95 12 ms and staff list p50 11 ms / p95 14 ms (both returned 13 B, an empty list, because the local DB held no paid orders when measured, so these are not comparable with earlier rows); ETag/`no-cache`/`Vary: Authorization` still present. Client: `types/api.ts` gains 25 lines of types and no runtime export; initial JS unchanged. |
| 2026-12-02 | feat/p6-01-eta + uncommitted | Partial run (API and DB; no Web Vitals, no bundle build): local API, 20 warm samples. `GET /api/stores/:ref` p50 1.8 / p95 2.4 ms, 1,128 B; `GET /api/stores/:ref/menu` p50 1.8 / p95 7.1 ms, 3,556 B; both still 304 with 0 B on a matching ETag. `POST /api/checkout/quote` (1 line, qty 2) p50 11.1 / p95 15.1 ms, 616 B (no earlier figure, this row is its baseline; it is behind `writeLimiter`-free `requireAuth`, the flood guard still applies). Cold store read (cache miss, measured after 31 s) 84-107 ms vs 2.4 ms warm; the eta count itself is 0.07 ms (`orders_store_id_status_created_at_idx` index scan), so the serial `await`s in `storeDto`/`loadMenu` add one pool round trip, not measurable against the miss; no A/B against the base. Client: `Checkout` is already a lazy chunk, `useCheckoutQuote` debounces 300 ms and aborts stale requests. |
| 2026-12-02 | feat/p6-02-pickup `78cd479` + uncommitted | P6 PR 2 (pickup), local API and Supabase, 20 warm samples unless noted. **Bundle** (`vite build --mode container`, `check-bundle.mjs`): initial JS 123.0 KB gzip (was 122.0 KB on 2026-11-30, +0.8%, budget 170); new lazy chunks `QrCode` 4.1 KB gzip (the `uqr` encoder, 10.7 KB raw; imported with `lazy()` inside `PickupCard`, absent from `index.html`'s preloads and from the entry, `grep uqr` entry = 0), `VerifyPickup` 3.0 KB, `Display` 1.4 KB; all three off the initial path. **Order page at READY** (360x640, DPR 1, Slow 4G modelled in the harness: 150 ms RTT and a 1.6 Mbps shared queue on a gzip-sized wire, plus 4x CPU, cold cache, logged in, median of 3; the production build `dist` was served by Playwright route interception because no preview server was started, so absolute numbers are indicative): LCP 2040 ms (2044 / 1752 / 2040), CLS 0 (no shift entries), no long task, INP not exercised; control order at PREPARING 1740 ms (1740 / 1736 / 1748), CLS 0. LCP element is the hero token (`OrderHero`, `animate-check-pop`), never the QR; the `QrCode` chunk finishes at about 1880 ms, after `/api/orders/:id` (a serial hop: the chunk is only requested once the order says READY), and the `Skeleton` (`aspect-square`) holds its box, so no shift. READY costs about +0.3 s LCP over PREPARING, 1 more request (12 vs 11) and 4.1 KB wire; within the 3 s budget. **Counter screen** `GET /api/stores/:ref/display`: warm p50 0.7 / p95 1.3 ms, 59 B body (672 B with headers), `Cache-Control: no-cache`, `Vary: Authorization, Origin, Accept-Encoding`, weak ETag, `If-None-Match` answers 304 with 0 B (492 B of headers on the wire); cache miss (after 11 s, 3 samples) 20-26 ms (one `business_date` RPC plus the orders read), 0.7 ms warm. Cache `store_display:<id>` is cleared by `updateOrderStatus` (any real move, including collect): verified live, a READY move showed its token on the next read and a collect removed it at once; only the worker's moves wait out the 10 s TTL. Page poll 14 req/min (7 per 30 s, `staffBoardMs` 4 s), about 7 KB/min at 492 B per 304; 0 requests over 20 s hidden, 1 on resume; not persisted. Plan (seqscan off, 19-row table): the display query uses `orders_store_id_status_created_at_idx` (0.04 ms), not `orders_store_ready_idx`, which the verify read uses (0.14 ms). **`POST /api/stores/:id/orders/verify-pickup`** (6 READY candidates, matching code): p50 13 / p95 14 ms, 807 B; wrong code 400 in 7-9 ms; own limiter 30/min per user (429 beyond it). **Placement** `POST /api/orders` (1 line, untracked item, 18 samples, 201 each, includes the token counter upsert): p50 18 / p95 23 / max 62 (first, cold) ms; the PR 5.05 row measured `POST /api/orders` p50 20 / p95 44 ms, so no regression. Polling of `/orders/:id` unchanged. |
| 2026-12-03 | feat/p6-03-notifications + uncommitted | P6 PR 3 (notifications), local API and Supabase, preview of `vite build --mode development` (gzip -9). **Bundle:** initial JS 128,294 B = 125.3 KiB (entry 102,355 + Button 21,980 + jsx-runtime 3,438 + runtimeEnv 521; 123.0 KB on 2026-12-02, about +2 KB, budget 170); in the entry from this PR: `usePush`, `PushAsk`, `PushSwitch`, `services/notifications` (about 9 KB raw, about 3 KB gzip, because `Order.tsx` and `Profile.tsx` are eager) plus `notificationRules` (3.7 KB raw, in the shared `Button` chunk); `/notifications` is its own lazy chunk `Notifications` 1,284 B gzip (`useNotifications` inside it), not in `index.html`. No new runtime dependency. **Web Vitals** (360x640, Slow 4G, 4x CPU, cold, median of 3): `/` LCP 1,124 ms (1428/1124/1112), CLS 0; `/s/campus-cafe/menu` LCP 1,644 ms (1596/1656/1644), INP 72 ms (120/72/64), CLS 0.0002; 11 and 18 requests, 171 KB and 173 KB transferred (the preview has no `/media` proxy, so photo 404s make the menu LCP element a placeholder). `/api/config` 313 B. **API** (20 warm samples): `GET /api/me/notifications` p50 5.9 / p95 7.0 ms with 4 rows (901 B, about 225 B per row), 38 B empty; `Cache-Control: no-cache`, `Vary: Authorization`, ETag, 304 with 0 B, 401 without a token; `GET /api/auth/me` 7.8 / 20.1 ms, `/api/orders` customer 10.6 / 11.8 ms. **Plans** (12 notifications rows, `seq_scan` off to force the choice at this size): inbox query = Index Scan `notifications_user_created_idx` with no Sort node; `create_notification` subscription read = Index Scan `push_subscriptions_user_idx`; the mark-read update also uses `notifications_user_created_idx`. **Polling:** no new loop (the inbox is a one-shot `useResource` with no `pollMs`; `usePush` reads the local registration only, no request on mount). `sw.js`: `location = /sw.js` with `Cache-Control: no-cache` in `client/nginx/default.conf.template:53`; `worker-src 'self'` added to the CSP. |
| 2026-12-03 | feat/p6-04-staff-board + uncommitted | P6 PR 4 (staff board: lanes, search, detail sheet, alert, store orders and features reads). A/B against a `git archive HEAD` build and API on one machine (macOS arm64, Chromium, local Supabase, preview of `vite build --mode development`, gzip -9); throwaway data: 100 orders in `campus-cafe` (25 per status) plus hand-written timeline events, removed afterwards. **Bundle:** initial JS 129,607 B = 126.6 KiB (HEAD 128,242 B, +1,365 B, +1.1%; budget 170); entry 102,498 + Button 21,980 + jsx-runtime 3,438 + runtimeEnv 521 + `useResource` 1,170 (this shared chunk is now in the modulepreload set: entry +143 B, so net +1.4 KB). `StaffDashboard` chunk 8,794 B (HEAD 6,495, +2.3 KB); `OrderDetailSheet` is its own lazy chunk, 2,003 B gzip, not in `index.html`, requested on the first tap; `Sheet`, `useOrderAlert`, `useMediaQuery` and `OrderTimeline` all land in lazy chunks (none in the initial set); `useNow` 258 B shared. No new runtime dependency. **`/staff` phone, 100 orders** (360x640, Slow 4G, 4x CPU, cold): LCP 2,052 ms (HEAD 2,008), CLS 0.0025 (HEAD 0.035), no long task, 20 requests / 230,081 B (HEAD 17 / 225,106 B); `/api/stores/:id/orders` 6,452 B encoded (79,564 B raw, 100 rows). Idle poll cost, 4x CPU, 20 s, 3 runs: script 97/103/96 ms (HEAD 83/81/78), task 255/275/266 ms (HEAD 278/277/239): about +4 ms script per poll, task equal; DOM 647 nodes (HEAD 619, +28: search field, head button). Cards stay memoized (`StaffOrderCard.memo.test.tsx` passes); `now` moves once a minute so the mounted cards (12 eager plus those within 1200 px) re-render once a minute. **Lanes, 1024 px:** one layout only (3 lanes x 12 cards = 36 `article`, 1,258 nodes, no filter chips); idle task 224 ms per 20 s; opening the sheet: chunk 1,974 B then `GET /api/stores/:id/orders/:orderId` 797 B starting about 300 ms after the chunk (a serial chunk-then-data step); INP 48 ms, no long task over search, Done toggle and sheet. **`/orders/:id`** (customer, 3 runs): LCP 1,932 ms (1924/1932/1948; HEAD 1,940), CLS 0, no long task, 15 requests / 211,862 B (HEAD 14 / 210,024 B); LCP element unchanged (footer caption); page height 823 to 963 px (Timeline below the hero, no shift); the timeline rides in the order response, no extra request. **API** (20 warm samples): owner `GET /api/orders/:id` p50 10.1 / p95 12.9 ms, 925 B (HEAD server same order, 3 interleaved rounds of 60: 8.8 / 10.2 ms, 768 B): +1.3 ms and +157 B for 2 events; 304 with 0 B on both; `GET /api/stores/:id/orders/:orderId` 14.9 / 18.7 ms, 931 B; `GET /api/stores/:id/features` 6.7 / 12.3 ms, 77 B; staff list 12.1 / 16.4 ms. All three new reads: `Cache-Control: no-cache`, `Vary: Authorization, Origin, Accept-Encoding`, ETag, 304 with 0 B. **Plans:** timeline query = Index Scan `domain_events_aggregate_idx`, 0.06-0.14 ms; the `profiles` name read 0.06 ms (Seq Scan on 10 rows). **Polling:** `/orders/:id` 14 req/min, 4.1 KB/min; `/staff` 28 req/min (orders + store at 4 s), 8.2 KB/min; hidden tab 0 requests in 20 s on both; resume 1 and 2 fetches; the board's `features` read is one-shot. **Findings:** a second `/api/config` on `/staff` (`useStoreFeatures` mounts its own `useConfig`, `client/src/features/stores/useStores.ts:31`); a failed `OrderDetailSheet` chunk replaces the whole board with the `PageBoundary` retry (verified with the chunk aborted). No budget regression. |
| 2026-12-03 | feat/p6-05-contract-shell @ 2074318 + uncommitted | P6 PR 5 (status PATCH retired, `customerPhone` out of `OrderDto`, staff shell: `/staff` selector in the lazy `Manage` chunk, `StaffShellNav` + `useStoreEntries` with a `brands` prop, `useStores(enabled)`, `PageBoundary scope="sheet"`). Preview of `vite build --mode development` on port 4179 (stopped), 360x640, Slow 4G, 4x CPU, cold, 3 runs, local Supabase. **Bundle:** initial JS 130,868 B = 127.8 KiB (last row 126.6 KiB, +1.2 KiB, +0.9%; budget 170): entry 103,743 + Button 21,997 + jsx-runtime 3,437 + runtimeEnv 521 + useResource 1,170; CSS 12,754. `StaffDashboard` 8,709 B, `Manage` 2,248 B (selector, lazy), `ManageStore` 17,879 B, `useStoreEntries` 657 B shared, `OrderDetailSheet` 2,023 B: all lazy, none in `index.html`. **`/staff`** (one store: redirects to the board; the `Manage` chunk is fetched first at ~1.1 s, then `StaffDashboard` at ~1.4 s): LCP 2,020 / 2,016 / 2,020 ms, CLS 0.0002, no long task, 23 requests / 228,857 B. **`/staff/campus-cafe`** (staff): LCP 1,988 / 2,000 / 2,008 ms, CLS 0.0002, 20-21 requests / 224,937-225,237 B (last row 2,052 ms, 20 / 230,081 B); orders list 575 B encoded (was 6,452 B with 100 throwaway orders, not comparable). **Owner `/staff` selector** (2 stores): LCP 1,912 ms, CLS 0, `/api/brands/mine` once, 17 requests / 213,579 B. **Owner `/staff/brew-lane-north-gate`:** LCP 2,188 ms but **CLS 0.205 over 0.15** (one shift at 1,992 ms: `main` moves 244 to 416 px when the shell nav row appears after `/api/brands/mine` returns). `/api/brands/mine` once. **Owner `/staff/:slug/manage/hours` direct:** `/api/brands/mine` once, `/api/stores` once; LCP 2.7 s. **Bare `/staff/:slug/manage`** (the href the Manage tab uses, then the index `Navigate` to `hours`): `/api/stores` 3,248 B, `/api/brands/mine` and `/api/stores/:id/manage` each fetched twice (second wave ~250 ms after the first). **Staff `/manage`:** `/api/stores` (3,248 B encoded, 17,948 B raw) is fetched although the account is not an admin (`ManageStore.tsx:62` calls `useStores()` for `retry`). **Polling** (`/staff/campus-cafe`, 30 s): 14 requests = 28 req/min (orders + store at 4 s), 4,200 B = 8.4 KB/min (last row 28 / 8.2); hidden tab 0 requests in 20 s; resume 2 fetches (one per poll resource). **API** (20 warm): `/api/stores/:id/orders` p50 8 / p95 10 ms, 1,105 B, 304 with 0 B, `Cache-Control: no-cache`, `Vary: Authorization, Origin, Accept-Encoding`; customer `/api/orders` 8 / 12 ms, 1,105 B; `/api/brands/mine` 6 / 7 ms, 1,324 B, 304 with 0 B; `/api/stores/:id/features` 4 / 5 ms, 77 B; `/api/stores` 1 / 1 ms (server cache). `persist: true` only on config, stores, store, store menu (public). **Findings:** CLS 0.205 on the owner board; `/api/stores` fetched on every Manage load for non-admins; doubled reads on the bare `/manage` entry; the duplicate `/api/config` on the board is still there (`StaffDashboard.tsx:84` plus `useStoreFeatures`, seen in 2 of 3 staff runs, 313 B, the second is a 304). No budget regression on the budget-held numbers. |
| 2026-12-03 | feat/p6-06-followup @ a798a4f + uncommitted | P6 follow-up (board features read retries per poll and keeps `khanha_store_features`; `PauseControl` message and outage variant; `/manage` and `/menu` redirect routes and `MenuRedirect` removed; features read 503 on a flag failure). Preview of `vite build --mode development` on port 4173 (stopped), 360x640, Slow 4G, 4x CPU, cold cache, 3 runs, local Supabase; `/staff` and `/` measured signed in as staff. **Bundle:** initial JS 130,018 B = 127.0 KiB (last row 127.8 KiB, -0.8 KiB, -0.6%; budget 170): entry 102,753 + Button 22,134 + jsx-runtime 3,438 + runtimeEnv 521 + useResource 1,172; CSS 12,711. `StaffDashboard` 9,126 B (was 8,709, +417 B, lazy), `Manage` 2,263 B, `ManageStore` 17,813 B, `Checkout` 4,119 B, `Login` 1,372 B, `Register` 1,351 B: all lazy, none in `index.html`. No new dependency. **`/staff/campus-cafe`:** LCP 1,992 / 1,968 / 1,984 ms (last row 1,988 / 2,000 / 2,008), CLS 0.0002, no long task, 21-22 requests / 223,427-223,727 B (last row 20-21 / 225 KB); the duplicate `/api/config` is still there in 1 of 3 runs. **`/`:** LCP 1,120 / 1,136 / 1,124 ms, CLS 0, no long task, 14 requests / 230,393 B. **Board polling** (30 s, features healthy): `/stores/campus-cafe` 7 + `/stores/:id/orders` 7 = 28 req/min, features read once at load and never polled (unchanged from last row); hidden tab 0 requests in 20 s; resume 1 fetch per poll resource. **Features read failing** (route fulfilled with 503): one `/features` request per poll interval (at 358, 4,377, 8,384, 12,394, 16,402, 20,410, 24,418 ms, i.e. 4.0 s apart, 15 req/min on top of the 28), none while hidden (0 requests of any kind in 20 s), 1 on becoming visible, and exactly 1 request in the 20 s after the read recovered (it succeeded, the retry stopped). `khanha_store_features` holds only booleans per store id (about 90 B). **API** (20 warm, staff): `/stores/:id/features` p50 2.0 / p95 2.4 ms, 77 B, 304 with 0 B on a matching ETag; `/stores/campus-cafe` 0.9 / 1.2 ms, 1,096 B; `/stores/:id/orders` 4.1 / 4.9 ms, 13 B. **Findings:** none over budget, no regression. ADVISORY: the failing-read retry adds 15 req/min (one 503 per 4 s) while an outage lasts; it is bounded by the poll interval and paused while hidden, so left as is. |
| 2026-12-09 | fix/audit-client-fixes @ af277d6 + uncommitted | Lazy `OrderPage` and `ProfilePage` (`client/src/App.tsx`), A/B against af277d6 on one machine (i9-14900HX, WSL2, Node v24.21.0, Playwright 1.65.1 Chromium, local Supabase, previews of `vite build --mode development`, base built in a detached worktree with its own node_modules). 360x640, DPR 1, Slow 4G, 4x CPU, cold cache (fresh context plus `clearBrowserCache`), 5 runs per route and version in alternating order, Google font hosts made unresolvable for both so the real network adds no noise; the customer is signed in from `sb-*`, `khanha_auth` and `khanha_last_active` only (no `khanha_cache`). **Bundle:** initial JS 131,500 -> 125,019 B gzip -9 (128.4 -> 122.1 KiB, -4.9%, budget 170); a 269 B `circle-exclamation-point` chunk is now in the initial set (+1 parallel request on every first load, no cost seen). New lazy graphs: Order 6 files / 7,636 B gzip (Order 4,254, buzz, notifications, usePush, OrderTimeline, useOrder), Profile 8 files / 5,987 B gzip. **LCP median (runs):** `/orders/:id` COLLECTED 2000 -> 2040 ms (+40, +2.0%; base 1980-2012, new 2036-2048, no overlap), PLACED 2004 -> 2028 (+24, +1.2%, ranges overlap), `/profile` 1460 -> 1416 (-44, the LCP element is the shell `H1`), `/` 1444 -> 1420, `/s/campus-cafe/menu` 1860 -> 1836 (-24 each, `cafe-cover-400.jpg`); CLS 0 on every route and version; long tasks max 182 ms (entry evaluation), unchanged. **Time to first content (median):** `/orders/:id` +42 ms (1991 -> 2034), `/profile` 1463 -> 1781 ms (+318, +22%; HTTP/1.1 preview queues its 8 chunk requests in two waves of 6, behind CloudFront they would be one), in-app Orders -> View Order 324 -> 600 ms (+276, +85%: the chunk lands 250 ms after the tap, the order fetch starts 120 ms after it, against 100 ms after the tap before). **Requests / bytes:** `/orders/:id` 13 -> 20 req, 208,511 -> 212,577 B; `/profile` 12 -> 22 req, 207,545 -> 210,671 B; `/` 12 -> 13 req, 174,197 -> 167,917 B; menu 18 -> 19 req, 283,293 -> 277,013 B; in-app nav 2 -> 8 req, 1,266 -> 11,612 B. Why `/orders/:id` LCP moves: the six chunk files (from 1,313 ms) share the link with the 56 KB `supabaseClient` chunk, which lands 1,708 -> 1,746 ms, and the order fetch waits for it (1,744 -> 1,785 ms). A failed Order or Profile chunk lands on the `PageBoundary` "This page didn't load / Try Again" state (direct and in-app). No budget regression; the in-app tap and `/profile` content latency are the cost of the split. |
| 2026-12-14 | fix/audit-client-fixes @ af277d6 + uncommitted | Prefetch for the lazy `OrderPage` and `ProfilePage` (`client/src/pageChunks.ts`: the Orders list starts the Order chunk on mount, the BottomNav Profile tab starts the Profile chunk on pointerdown or focus), A/B against af277d6 on one machine (i9-14900HX, WSL2, Node v24.21.0, Playwright 1.65.1 Chromium headless, local Supabase, previews of `vite build --mode development`, af277d6 built in a detached worktree with its own node_modules). 360x640, DPR 1, Slow 4G, 4x CPU, cold cache (fresh context plus `clearBrowserCache`), 5 runs per scenario and version in alternating order, Google font hosts unresolvable, the customer signed in from `sb-*`, `khanha_auth` and `khanha_last_active` only; a tap is a real mouse down and up at fixed coordinates, timed in the page from `pointerdown` to the first paint after the element is in the DOM. **Bundle:** initial JS 131,500 -> 125,129 B gzip -9 (128.4 -> 122.2 KiB, -4.8%, budget 170 KiB; +110 B over the 12-09 lazy build, the `pageChunks` module). **In-app tap to content (median, eager af277d6 -> now):** Orders -> View Order -> "Receipt" heading, 3 s after the list renders 282 -> 560 ms (+278, +99%), 300 ms after it 322 -> 576 (+254, +79%) (12-09 without prefetch: 324 -> 600, so the prefetch recovers about 40 ms of the ~276); Profile tab -> email row 79 -> 378 (+299, +378%) after 3 s, 83 -> 598 (+515, +620%) after 300 ms. **Why the prefetch does not close it:** it is not the download. With the Order chunk loaded 3 s earlier nothing is requested after the tap, yet `GET /api/orders/:id` starts at tap+347 ms against tap+69, and no long task falls in the window. `<PageBoundary key={pathname}>` (`App.tsx`) is a fresh Suspense boundary on every route change and `React.lazy` throws on its first render even when the module is in memory, so the fallback commits and React 19 holds the retry until 300 ms after it (`FALLBACK_THROTTLE_MS`, react-dom-client.development.js 18204 and 30031); the 12-09 attribution to the chunk download alone was incomplete, the 250 ms chunk wait sat inside that 300 ms floor. Scratch copy outside the repo (a lazy wrapper that renders the loaded component without suspending, 5 runs, against eager): Orders 275 vs 275 ms after 3 s and 331 vs 319 at 300 ms (parity); Profile still 370 and 594 ms because its chunk is first requested on pointerdown (lands tap+213 ms idle, +550 ms behind the list's images); with Profile also prefetched at the Orders mount: 79 vs 80 ms after 3 s and 85 vs 81 at 300 ms. **Direct loads (median, eager -> now):** `/` LCP 1380 -> 1340, `/s/campus-cafe/menu` 1816 -> 1804 (`cafe-cover-400.jpg`), `/orders` 1452 -> 1420, `/orders/:id` COLLECTED 1924 -> 1968 (+44, +2.3%), PLACED 1932 -> 1972 (+40, +2.1%), `/profile` LCP 1404 -> 1368 (shell H1) but the email row 1410 -> 1682 (+272, +19%); CLS 0 on every route; long tasks max 189 ms (entry evaluation, none over 200 ms, none in a tap window), worst event duration 40 ms. **Prefetch cost on `/orders` (cold load):** requests 17 -> 24 (+7: the six Order files and the 269 B `circle-exclamation-point` chunk now in the initial set), transferSize 425,599 -> 429,776 B (+4,177, +1.0%; the six prefetched files are 10,345 B on the wire, offset by the 6.4 KB smaller entry), list paint 1971 -> 2002 ms (+31, +1.6%): the files, requested at mount (1,410 ms), share the link with the 56 KB `supabaseClient` chunk that gates `/api/orders` (lands 1,679 -> 1,705 ms, the orders request starts 1,706 -> 1,732 ms); `/orders` LCP unchanged. The Profile prefetch on pointerdown adds 7 requests and 7,089 B at the tap with no lead time. Prefetching both at the Orders mount (scratch) costs 17 -> 30 requests, +10,970 B, list paint 1984 -> 2007 ms (+23). **Verdict:** the prefetch does not bring the taps back near eager (about +280 ms on Orders -> View Order, +300 to +515 ms on the Profile tab, +272 ms on a direct `/profile`); the fix is a no-suspend lazy wrapper plus an earlier Profile prefetch, or Profile eager again (its lazy graph is 5,987 B gzip, and the initial JS has 48,951 B of headroom to the 170 KiB budget). No LCP, INP, CLS or initial-JS budget is exceeded. |
| 2026-12-14 | fix/network-switch-resilience @ 3e8a046 + uncommitted | Network-switch resilience (`public/boot.js` deferred in `<head>`, `useResource` quick retry plus `online` refetch, `PageBoundary` chunk-failure wait and one reload, inline CSS for the failure frame), A/B against a `git archive` build of 3e8a046 on one machine (i9-14900HX, WSL2, Node v24.21.0, Playwright 1.65.1, Chromium 159 headless, local Supabase and API, previews of `vite build --mode development`). 360x640, DPR 1, Slow 4G, 4x CPU, fresh context per sample, Google font hosts made unresolvable with `--host-resolver-rules` (not `page.route`: interception turns the HTTP cache off, which made the first polling pass read 13.3 KB/min instead of 4.39), 7 cold runs per variant on `/` and the menu, 5 on `/cart` and `/orders/:id`, variants interleaved. The working tree changed under the run (`useResource.ts`, `reloadPage.ts` edited after the first build), so the bundle was rebuilt from the final tree. **Bundle** (`vite build --mode staging`, `check-bundle.mjs`, gzip -9): initial JS 130,107 B = 127.1 KiB against 129,582 B = 126.5 KiB for HEAD, +525 B (+0.41%), 74.7% of the 170 KiB budget; entry 101,853 (HEAD 101,464), `useResource` 1,242 (1,106); `check-bundle.mjs` exits 0 (boot guard, lazy pages and budget), its 11 unit tests pass; `StaffDashboard`, `Login`, `Register`, `Checkout` and the rest of the lazy list stay outside the initial set. `boot.js` is outside that sum: 3,522 B raw, 1,469 B gzip -9 (nginx serves the Dockerfile's `.gz` twin; `/boot.js` falls to `location /`, `no-cache`), so the JS on the critical path is 131,576 B (128.5 KiB) gzip with it; `index.html` +735 B raw, +299 B gzip (616 B raw of it is the HTML comment above the script tag, which Vite does not strip). **Cold LCP median (runs), now vs HEAD:** `/` 1364 (1352/1364/1420/1308/1300/1396/1372) vs 1320 (1340/1296/1312/1308/1332/2236/1320), run-matched median delta +12 ms; menu 2068 vs 2040 (+16 matched), FCP 1368 vs 1340; `/cart` (3 lines) 2480 vs 2472; `/orders/:id` (PLACED) 1972 vs 1948; CLS 0 on all four. At most +3.3% (unmatched medians), far from the 20% rule; every route stays under 3 s. Requests: +1 on every route (`boot.js`, 1,751 B on the wire with headers) and the API request set and bytes are identical on all four routes. `boot.js` is requested at 167-172 ms (priority Low) and answered at 373-380 ms, the entry's last static module ends at 1,100-1,108 ms (HEAD 1,078-1,085), a run-matched median +22 ms later (1.75 KB at 200 KB/s is 9 ms; the rest is one more request in the preview's HTTP/1.1 queue of 6) and the first API request starts +18-25 ms later. Variants (cold medians, `/` / menu): HEAD 1320 / 2040, boot.js tag removed 1340 / 2032, now 1364 / 2068, boot.js inlined in `index.html` (CSP would need a hash) 1312 / 2052, boot.js minified 1348 / 2052; minifying takes it from 1,469 to 652 B gzip (-817 B, about 4 ms at 1.6 Mbps) and is inside the noise. **Repeat visit** (nginx-like server: gzip twins, assets immutable, `index.html`, `boot.js`, `runtime-env.js` `no-cache` with ETag; warm cache, 14 runs): `/` LCP 564 vs 562 (boot.js tag removed 566), menu 600 vs 582 (580); the first long task (the app's evaluation) starts at 340 ms against 331 ms; the `boot.js` 304 (300 B) ends at 329 ms and the blocking `runtime-env.js` 304 at 337 ms, so the revalidation hides behind one that was already there (+9 ms to the app's start, +0 to +18 ms to LCP). **boot.js is on the app's critical path:** a deferred script runs before the module that follows it in the document, so the module entry does not evaluate until `boot.js` is fetched and run. Measured with `boot.js` held back (cold `/`, 3 runs): 1 s late, first long task at 1,186 ms, LCP 1,404 ms; 3 s late, first long task at 3,188 ms, LCP 3,404 ms (over 3 s) although the entry finished downloading at 1,071 ms. Invisible at 0.37 s, but a stalled `/boot.js` delays the whole app one for one past ~1.1 s cold, and if `runtime-env.js` ever stops being revalidated, `boot.js` becomes the only one-RTT gate of a repeat visit. **useResource:** an `online` event on a healthy page makes 0 requests (5 events); with the menu API refused the page makes 2 requests (the load and one retry 1 s later) and shows its error at 0.64-1.09 s (HEAD: 1 request, error at 0.09 s), then one `online` event refetches once and the 12 cards render. **PageBoundary** with the Checkout chunk aborted: Try Again at 2.2 s (HEAD 0.38 s; one run each), the 1.5 s skeleton plus one reload; nothing on the happy path. **Polling** (60 s windows, 30 s for the board; identical to HEAD and to the earlier rows): `/orders/:id` 15 req/min, 4.39 KB/min; `/orders` 7 req/min, 2.05 KB/min; `/staff/campus-cafe` 28 req/min, 8.2 KB/min (300 B per 304); hidden tab 0 requests in 20 s on all three; resume 1 / 1 / 2 fetches. **Interaction** (menu scroll, 5 adds, photo tap; cart 5 up 4 down; 4x CPU, 3 runs): menu INP 88 ms (88/64/256) against HEAD 72 ms (216/72/64), one task of 220 ms in a now run and 153 ms in a HEAD run, none systematic; cart INP 32-40 ms (HEAD 24-40), no long task. **Caching:** repeat menu visit first card at 488-509 ms, `/api/stores/campus-cafe/menu` ends 581 ms (304, 300 B), no skeleton; config, stores, store, menu, orders, one order and the board's orders all `no-cache`, `Vary: Authorization, Origin, Accept-Encoding`, 304 with 0 B. **API** (20 warm, local, server untouched): health, config, stores, store and menu p50 1 / p95 1 ms; auth/me 6 / 8 (213 B); customer orders 6 / 7; one order 8 / 10 (1,182 B); board orders 8 / 12; menu 27 ms after the 10 s cache lapses, 1.6 ms warm. **Not from this change:** `/orders/:id` requests `/api/config` three times (1,326, 1,589, 1,922 ms; 613 + 300 + 300 B), the same in HEAD; on `/` the three store cards load one 900 px WebP (90,120 B) into 80x80 boxes because `imageSrcSet` is null in `/api/stores`. No budget regression. |
| 2026-12-14 | feat/p3-12b-bundled-photos-out @ f11f5fd + uncommitted | P3 PR 12b (bundled `/images/` photos removed; every photo is a `/media/` 400w/900w WebP; store covers, cart lines and order items carry the 900w URL and get their 400w srcset from `lib/photo.ts` `photoSrcSet`; cart persist v4). Chromium headless, Linux/WSL2, Node 24; local API and Supabase; production build of `vite build --mode development` (HEAD f11f5fd built the same way is the control). No preview server was started, so the build is served by Playwright route interception on the `:5174` origin with a modelled Slow 4G (150 ms RTT, one shared 1.6 Mbps queue over the gzip-sized wire, Google Fonts on the real network) plus 4x CPU: absolute times are indicative and not comparable with earlier rows; the control is the pre-12b state replayed through the same harness (control build, `/api` answers rewritten to the old `/images/x.jpg` URLs with no `imageSrcSet`). 360x640, DPR 1, cold, 3 runs median, plus 6 interleaved pairs for LCP. **Bundle:** initial JS 133,001 B gzip -9 = 129.9 KiB (control 132,946 B, +55 B, +0.04%; budget 170 KiB); entry 104,721 + Button 23,152 + jsx-runtime 3,438 + runtimeEnv 521 + useResource 1,169; CSS 13,062; `StaffDashboard`, `Login`, `Register`, `Checkout` all lazy, none in `index.html`; the `dist` no longer carries the 24 bundled files (948,643 B). **Photos at 360x640 DPR 1 (the `/media` bytes a route pulled, control in brackets):** every `currentSrc` is `-400.webp` on `/`, `/s/campus-cafe`, `/s/campus-cafe/menu` (16 imgs after a full scroll: cover, 4 rail, 11 cards), cold `/cart` and `/orders`; no `/images/` request anywhere, every parent box has a height, nothing below the fold is eager. `/` 3 files 69,330 B (22,115 B: the seed gives all 3 stores the same cover under 3 store directories, so 3 downloads instead of 1 shared; real covers are distinct); `/s/campus-cafe` 23,110 B (22,115); `/s/campus-cafe/menu` 129,458 B at load (132,389), 191,938 B after a full scroll (205,818; -6.7%), page 22 requests 349,341 B (362,940); `/cart` 3 lines 42,158 B (46,278); `/orders` 34,878 B (41,693); `/orders/:id` no photos. 400w files 7,464-26,220 B (all under 80 KiB). **Over the 81,920 B line:** two 900w files, Veg Sandwich 99,948 B and the cover 89,820 B (the old 900 px JPEGs were all at most 81,101 B and `photo.test.ts` enforced it; nothing guards the variants now). **LCP (median of 3; control):** `/` 1428 ms (1464; element is the hero h1, not a photo), `/s/campus-cafe` 1984 ms (1936; element the cover `-400.webp`), `/s/campus-cafe/menu` 2124 ms (1864; runs 2124/1988/3268, the 3268 is one stalled cover fetch of 1.6 s, not seen again), `/cart` 1896 ms (1848), `/orders` 2000 ms over 8 runs (1980), `/orders/:id` 2040 ms (no photos). Interleaved 6 pairs, LCP only: `/s/campus-cafe` 2006 vs 2004 ms, `/s/campus-cafe/menu` 1808 vs 1752 ms (+3.2%), `/cart` 1712 vs 1676 ms (+2.1%): a consistent +36-56 ms, under the 20% line. DPR 2 picks the 900w cover: `/s/campus-cafe` LCP 2316 ms, menu 2272 ms, cover 89,820 B (control 80,874 B); the item sheet picks 900w at DPR 2 (400w at DPR 1). CLS `/` 0.0529 (0.0529/0.0529/0.1047, the same in the control: hero text re-wrap on the host's fallback font, no image in the shift sources), others at most 0.0019. INP `/menu` (Add then Escape, 6 interleaved pairs) 76 ms vs 80 ms; long tasks at most 256 ms once at load (control 156 ms), otherwise at most 160 ms. **API:** `GET /api/stores/campus-cafe/menu` 9,728 B raw / 1,864 B gzip (6,055 / 1,625 B in the old URL shape, +239 B gzip: one `imageSrcSet` per item); `/api/stores` 633 vs 602 B gzip; polling and queries untouched. **Findings:** (1) `flyToCart(photoRef.current, item.imageUrl)` (`components/AddControl.tsx:33`, `lib/flyToCart.ts:44`) paints its 28 px clone with the 900w URL, so the first Add of an item downloads its 900w variant (3 adds: 23,110 + 99,948 + 28,590 = 151,648 B against 42,158 B for the 400w files) and the cart rows then show the cached 900w at 72 px (`currentSrc` `-900.webp`) when the cart is opened in the same session; unchanged by this PR (the control downloads the full JPEGs, 162,093 B) and now slightly lighter; fix: take the card image's `currentSrc` (already loaded). (2) the two 900w files above 80 KiB. (3) after deploy a returning visitor's saved `khanha_cache:v5` menu and store copies still name `/images/...jpg`: nginx now answers those with `index.html` (200 text/html, about 2 KB, one request per page) and the cover is blank until `/api` answers (about 0.3 s), then it heals; `CACHE_PREFIX` v6 would avoid it. The v3 cart with `/images/` lines loads as v4 with no image and no request (verified in the build). Empty `client/public/images/` directory still on disk (untracked). No budget regression. |
| 2026-12-20 | feat/p5-07-13-paid-path @ 804cdef + uncommitted | P5 PRs 07-13 (checkout v2, PaymentStep, order payment states, `OrderSuccess` removed, `payment` + `refunds` embedded in every order read). Chromium headless, Linux/WSL2, Node v24.21.0, local API and Supabase, preview of `vite build --mode development`, 360x640 DPR 1, Slow 4G, 4x CPU, cold, 3 runs. **Bundle:** initial JS 130,321 B gzip -9 = 127.3 KiB (one entry chunk; 129.9 KiB on 2026-12-14, -2.0%; budget 170); lazy `Checkout` 4,282 B, `Order` 6,345 B, `leavePage` 343 B; `Checkout`, `Order`, `Login`, `Register`, `StaffDashboard` all outside `index.html`'s initial set. `client/perf-budget.json` still lists the deleted `src/pages/OrderSuccess.tsx` in `lazyPages`, which `check-bundle.mjs` reads as eager (`eagerPages` returns it): CI fails until it is removed. **Web Vitals:** `/orders/:id` PLACED LCP 2004 ms (runs 2036/2004/1980; 2040 on 2026-12-14), CLS 0; `/orders/:id` PENDING_PAYMENT LCP 2012 ms (2032/2012/2012), CLS 0.0688 (new: the "Confirming your payment" card grows about 111 px into "Payment not completed" when the confirm answers, pushing the tracker; under 0.15); `/checkout` (1 item) LCP 1616 ms (1612/1616/1628), CLS 0, 14 requests, 217,381 B, `/config` twice then menu, the quote 300 ms later (debounce). **API (local, 20 warm samples):** `GET /api/orders/:id` p50 9 ms / p95 11 ms, 1,226 B (PLACED, 3 lines; payment+refunds+pickup embeds add about 80 B per order, a refund about 200 B); `GET /api/orders` customer (6 orders) p50 7 / p95 12 ms, 7,232 B (about 1.2 KB per order; 590 B per order on 2026-12-01, the lines and pickup block grew too); one PostgREST request per read (embeds, no N+1; `payments.order_id` unique, `refunds_order_id_idx`); `POST /api/checkout` 69 ms cold; `POST /api/orders/:id/payment/confirm` (paid at the fake provider, 5 samples) 23-33 ms / 841 B, a replay of it 6-9 ms; confirm is 5 serial database calls on the paid path (ownOrder, payment row, order_items for the ETA, confirm_payment, loadOrder). **Polling `/orders/:id` PENDING_PAYMENT:** 15 req/min, 4,500 B/min (304 at 300 B, 4 s), hidden 20 s = 0, one immediate fetch on resume. **Caching:** `/orders` and `/orders/:id` send `Cache-Control: no-cache`, `Vary: Authorization, Origin, Accept-Encoding`, a weak ETag, and answer 304 with 0 B body. |
| 2026-12-22 | staging.khanha.in @ 6168667, then perf/slow-4g | **First measurement of staging itself** (CloudFront MAA edge, ap-south-1 host, Supabase Mumbai), Chromium with CDP: 400 ms latency, 400/400 kbps (about 50 KB/s), two profiles: 360x640 DPR 2 with 4x CPU, and 412x915 DPR 3 with no CPU throttle; medians of 2-3 runs; DNS/TCP/TLS are not throttled by CDP, so a real phone is about 1 s slower cold. **Cold / warm (s):** `/` FCP 4.6 / 1.25, useful 5.0 / 1.24 (high-end 5.7 / 1.01); menu FCP 4.6 / 1.3, LCP **10.4** (2x) and **14.1** (3x) on the 900w cover, menu items 5.2 / 6.8; `/cart` LCP 6.9; `/login` 6.7. The fast phone is no faster cold: first content is network-bound, and DPR 3 downloads more (menu 668 KB against 398 KB: the cover and the four Popular cards at 900w). **Waterfall:** HTML, then boot.js / Google Fonts CSS / the 131 KB entry (done 4.4 s) / CSS / runtime-env.js, then `/api/.../menu` and `/api/config` only after the entry ran (4.6-5.2 s), then photos; 3 sequential steps, 2 extra origins for the font (49 KB). **Already fine:** brotli for JS, CSS, HTML and JSON (CloudFront), `/assets` and photos immutable a year, API 304s (menu revalidation 0 B), no service-worker caching, API about 40 ms server time, no consistently slow endpoint. **Memory:** heap 2.5 MB after the menu, 3.8 MB after 40 sheet opens, DOM nodes flat, nothing grows idle; staging host 48% of 1 GB, swap 1.5%. **The causes and this PR's fixes** (staging is measured again after it merges): the cover gate's 2 s wait ran from the page's mount, so every photo shared the link with the cover (`useImagePainted` now waits from the image); 3x screens picked 900w for 188px cards (every photo now loads 400w first and sharpens in the background, `useSharperPhoto`); the data waited for the entry (boot.js starts the landing read); runtime-env.js was a round trip (now in the HTML) and boot.js revalidated (now stale-while-revalidate); Google Fonts' two origins and 49 KB (self-hosted, 28 KB); supabase-js 57 KB on a signed-in load (auth-js alone, 23.5 KB); no Supabase preconnect; no vendor chunk (React and the router, 79 KB, now cached across releases); a lone café cost a second round trip; polls never backed off. Bundle after (`check-bundle.mjs`, gzip -9): initial JS 141.6 KiB in 10 preloaded files, the same bytes as the one 142 KB entry before; budget 170. |
| 2026-12-23 | feat/p7b-g5-preorders-customer `4b76577` + uncommitted | P7-B G5 (pre-orders), A/B against origin/dev, Apple M5, `vite build --mode development` previews, 360x640, Slow 4G, 4x CPU, cold, 3 runs interleaved. Initial JS 138.7 KiB (142,048 B; base 140,235, +1.3%; budget 170); `StaffDashboard` 13,231 B (+1,770), `Checkout` 4,943 B (+368), new shared `preOrders` chunk 3,884 B, all lazy. `/s/campus-cafe/menu` LCP 1,884 ms (runs 1760/1912/1884; base 1,876), CLS 0.0002, INP 64 ms (base 80), longest task 131 ms; 15 requests; menu 1,868 B encoded (same as base, no pre-orders in the data). Warm menu p50 2.5 / p95 2.9 ms, 304 = 0 B. Board (`order_windows` faked on): `order-window-runs` every poll, 16 per min, hidden tab 0 requests, one fetch on resume. Open: `runPlacesTaken` puts every run id in the URL and local PostgREST's gateway answers 414 from 206-207 ids (public menu would fail); it and the runs and prep-list reads are cut at `max_rows` 1000. |

- **2027-01-02** · `feat/staff-board-tiles` `7a53efe4` + uncommitted (#428, staff board tiles; client only), **first staff board figures at a large
  queue**. A/B against origin/dev, WSL2, Chromium (Playwright, Pixel 5 profile, DPR 2.75), `vite build --mode development`
  previews served with gzip and a mocked API, 300 active orders (1-5 lines; 10,258 B gzip), Slow 4G, 4x CPU, cold, medians
  of 3 runs. Each cell is origin/dev -> branch.

  | Staff board, 300 orders              | 360x640                       | 1024x768                     |
  | ------------------------------------ | ----------------------------- | ---------------------------- |
  | LCP                                  | 2328 -> 2328 ms               | 2436 -> 2292 ms              |
  | CLS on load                          | 0.0032 -> 0.0028              | 0.066 -> 0.012               |
  | Total blocking time on load          | 62 -> 64 ms                   | 51 -> 31 ms                  |
  | Tiles in the first viewport          | 1 -> 2                        | 6 -> 12                      |
  | DOM elements, all 300 tiles mounted  | 11,882 -> 9,222               | 11,883 -> 8,623              |
  | Full scroll, longest task            | 161/71/108 -> 66/none/none ms | 61/none/none -> none         |
  | Poll changing one order              | 1 card renders, no long task  | 1 card renders, no long task |
  | Open a 5-line order, tap interaction | 88 -> 80 ms                   | 80 -> 56 ms                  |
  | Advance button interaction           | 64 -> 56 ms                   | 120 -> 80 ms                 |

  Initial JS 156,610 -> 156,691 B gzip -9 (153.0 KiB, budget 170); `StaffDashboard` 12,271 -> 12,287 B; lazy
  `OrderDetailSheet` 2,351 -> 2,549 B; CSS 15,280 -> 15,285 B. The board loads no photos; opening an order now loads one
  400w variant per line (64px box, lazy; 7.5-26 KB each, 90.6 KB for five distinct dishes, immutable), no 900w. A hidden tab
  sends 0 polls. Polling interval and API unchanged. No regression.

- **2027-01-02** · `chore/todo-loose-ends-jan` `5346fb37` (TODO 19; no source change), **first store banner figures with a
  photo slide** (P7-B.4, #321). WSL2, Chromium headless (Playwright), `vite build --mode development` preview, local API,
  `/s/campus-cafe/menu` with one PROMOTION slide with a photo, 360x640, Slow 4G, 4x CPU, cold, medians of 3 runs. The
  control is the same load with the slide dismissed.

  | Menu, logged out | Photo slide, DPR 2       | Photo slide, DPR 1       | Slide dismissed, DPR 2   |
  | ---------------- | ------------------------ | ------------------------ | ------------------------ |
  | LCP (runs)       | 2268 ms (2288/2268/2152) | 2144 ms (2144/2148/2132) | 1800 ms (1800/1812/1796) |
  | LCP element      | banner photo (400w)      | banner photo (400w)      | café name `h1`           |
  | CLS (runs)       | 0.0021 (0.0021/0/0.0021) | 0.0021 (all three)       | 0 (all three)            |

  The banner photo is 18,940 B (400w; budget 80 KiB), `loading="eager"` (first slide), in a reserved 130x137 px box; its
  900w (63,494 B) is not requested. The small shift is at about 1.9 s, before the photo arrives, and moves the prep-time
  pill and category chips, not the photo's box. The banner never moved on its own (`scrollLeft` 0 after 8 s idle); with
  one slide, swiping and dots were not measured. Within budget (LCP 3000 ms, CLS 0.15). These runs had a store cover that answered 404.

  **With a working cover** (same day and setup, cover repointed to files that exist):

  | Menu, photo slide and cover | DPR 2                    | DPR 1                    |
  | --------------------------- | ------------------------ | ------------------------ |
  | LCP (runs)                  | 2024 ms (2024/2020/2088) | 2012 ms (2012/2068/2000) |
  | LCP element                 | store cover (400w)       | store cover (400w)       |
  | CLS (runs)                  | 0.0021 (0.0021/0.0021/0) | 0.0021 (0.0021/0/0.0021) |

  The banner photo waits for the cover: its request starts 30 to 45 ms after the cover's response ends (DPR 2: cover done
  at 1985/1985/2023 ms, banner requested at 2015/2028/2064 ms, cover painted at 2024/2020/2088 ms). At DPR 2 the 900w
  cover (89,820 B) is fetched alongside the banner photo and does not move the LCP. Within budget. **Local-data caveat:**
  the menu item photos answered 404 (their files sit under older seeded store ids), so no total-bytes figure was taken.
  The 1,884 ms menu figure of 2026-12-23 was on another machine and data, so it is not a like-for-like comparison.
