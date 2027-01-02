# P12 — Restaurant discovery and My restaurants: implementation plan

The PR-by-PR plan for [ROADMAP.md P12](ROADMAP.md#p12--restaurant-discovery-and-my-restaurants): once many
restaurants are live, the home page helps a customer find one, with a search, a "Near you" list ranked on the
device, and their own "My restaurants". The roadmap says what P12 builds and why; this file says in which order, in
which pull requests, with which files, tests, docs and checks, and where P12 builds something different from the
roadmap's text (each with its reason and what picks it up). When a PR merges, tick its box here and collapse its
section to a sentence and links ([docs/README.md](../docs/README.md)).

> **Status, 1 January 2027: being built, as three PRs** (the user: "implement entire P12 in 3–7 PRs"; D1–D12 taken at
> their defaults).
>
> | PR  | Plan PRs | Theme                                                                                                                      | State         |
> | --- | -------- | -------------------------------------------------------------------------------------------------------------------------- | ------------- |
> | A   | 01 + 04  | Server: discovery fields, settings and My restaurants (both migrations in one PR, so only one schema PR is ever in flight) | merged (#418) |
> | B   | 02 + 03  | Client: tags and location in Manage, search on the home page                                                               | open (#420)   |
> | C   | 05 + 06  | Client: hearts, My restaurants, the suggestion, Near you                                                                   | open          |

## How the team works P12

The standing rules apply (CLAUDE.md §13–§21, `.claude/rules/workflow.md` §21): PR titles `P12 PR <NN> — <title>`,
work branches `feat/p12-<NN>-<slug>` from a fresh `origin/dev`, the size limit of 70 changed files or 5000 changed
lines, at most one schema-changing PR in flight, `/before-write` before anything new, the §13 gate in every package
touched, `/post-change` for a major change, a change intent, and the owning docs in the same PR.

- **Who merges** is the table in workflow.md §21: the agent merges each work PR once `ci-ok` is green and
  CodeRabbit is clear. No P12 PR moves money.
- **Who implements** is CLAUDE.md §17: the main agent takes PR 01 (a migration, a public DTO and site settings),
  PR 04 (who may read and write a person's list) and PR 06 (the promise that a location never leaves the device); a
  `sonnet` implementer may take PRs 02, 03 and 05, which are client work over finished endpoints.
- **One public read, unchanged in kind.** The store list stays one public, cached, persisted read. P12 adds fields
  to it and never a parameter that would split its cache entry (CLAUDE.md §2c).
- **Nothing personal is cached or leaves its owner.** My restaurants is read for `req.user.id`, never through
  `cached()`, never in `useResource({ persist })`. The device's coordinates are held in memory for the session and
  are in no request, no log line and no storage key.
- **Every lifecycle P12 adds is explicit from its first commit** ([P13](P13_STATE_MACHINES.md), pass 2 audits this
  phase): asking for the location is one union type with one reducer, and a heart tap is the existing optimistic
  pattern (`mutate()`, then the call, then a rollback), never a pair of booleans.
- **Hindi.** The two new fields in Manage → Profile go through `t()` with their Hindi in `client/src/i18n/hi.ts`
  ([ADR-012](../docs/adr/012-staff-section-in-hindi.md)). The home page stays in English until P14.
- **Budgets.** The `/` payload stays under about 8 KB of JSON for 20 stores (P2.6); PR 01 adds the test that says
  so. Search and ranking are pure functions in `storeRules.ts`, a few hundred bytes of the initial chunk;
  `pnpm run check:bundle` and `client/perf-budget.json` decide. The first card's photo is still the page's largest
  paint and still loads eagerly.

## Where P12 starts

Read from `dev` on 31 December 2026.

| Area               | Today                                                                                                                                                                        | P12                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| The home page      | `pages/StoreList.tsx` at `/`: the pitch, the platform's banner, then every store as a compact `StoreCard`, grouped by area (`groupByArea`). One active store redirects to it | A search field, My restaurants, Near you, then the rest by area                       |
| The list read      | `GET /api/stores` → `{ stores, banner }`; `listStores` under the one key `stores:list`, capped at `STORE_LIST_MAX` (200); the client persists it under `stores` (prefix v14) | Three more fields on each row and one prefix bump (PR 01)                             |
| A list row         | `StoreSummaryDto`: id, slug, name, tagline, imageUrl, area, brand, the open fields, `rating`                                                                                 | `tags`, `location`, `popularity`                                                      |
| `stores`           | `area` and `address_line`; no tags, no latitude or longitude (P2 left them for P12.2)                                                                                        | `tags`, `latitude`, `longitude`                                                       |
| Ratings            | `StoreRatingDto` (`{ value, count }`, null under `rating_min_count`) on every list row                                                                                       | Read by the ranking; nothing new                                                      |
| Popularity         | `analytics_store_daily.orders_collected` per store and day, read only by a store's managers and the admin                                                                    | A public 0–3 bucket per store; the count itself stays private                         |
| The profile editor | `PATCH /api/stores/:storeId/profile` (`store.profile`, `updateStoreProfileSchema`, a strict object); `pages/ManageProfile.tsx` and `storeProfileRules.ts`                    | Cuisine tags and the café's location                                                  |
| A person's reads   | `GET /api/me/stores/:storeId/usuals` is the pattern: `requireAuth`, `private, no-store`, never `cached()`                                                                    | `GET`, `PUT` and `DELETE` under `/api/me/favourite-stores`                            |
| Account deletion   | `delete_own_account` keeps the `profiles` row and clears each table by name, so an `on delete cascade` from `profiles` never fires                                           | It deletes the person's favourites too (PR 04)                                        |
| Flags              | Rows in `feature_flags`; which rules a flag takes is `FLAG_RULES` (`domain/flagRules.ts`); the client's fallback is `config/fallbacks.json`                                  | `discovery`, site-wide                                                                |
| Site settings      | A column with its check, then `settings.service.ts`, `admin.schema.ts`, `settingsRules.ts` (the admin form) and `docs/CONFIGURATION.md`                                      | Five columns (PRs 01 and 04)                                                          |
| The device         | Nothing calls `navigator.geolocation`. nginx sends `Permissions-Policy: camera=(self)`, which leaves geolocation at its default (the page itself may ask)                    | One hook, asked only on a tap                                                         |
| Passing messages   | No toast component; a failed tap shows its message in place (`role="status"`, as `QuantityStepper` and `CartItem` do)                                                        | The heart does the same (D7)                                                          |
| QR visits          | P11 is not built                                                                                                                                                             | The "you came through the QR" suggestion waits for it ([gated](#gated-as-an-outline)) |

## Build order

"Built by" and "Merge" follow [How the team works P12](#how-the-team-works-p12). Sizes are files / lines, tests
included.

| #   | PR                                                            | Step         | Depends on | Built by    | Merge | Size     |
| --- | ------------------------------------------------------------- | ------------ | ---------- | ----------- | ----- | -------- |
| 01  | Server: tags, location and popularity on the store list       | P12.1, P12.2 | –          | main        | agent | 18 / 700 |
| 02  | Client: cuisine tags and the café's location in Manage        | P12.1, P12.2 | 01         | implementer | agent | 10 / 450 |
| 03  | Client: search on the home page                               | P12.1        | 01         | implementer | agent | 10 / 450 |
| 04  | Server: My restaurants                                        | P12.3        | –          | main        | agent | 16 / 650 |
| 05  | Client: the heart, the My restaurants section, the suggestion | P12.3        | 03, 04     | implementer | agent | 16 / 650 |
| 06  | Client: Near you                                              | P12.2        | 02, 05     | main        | agent | 14 / 700 |

Why this order. PR 01 changes the public list's shape once, for search and for ranking together, so the client's
persisted copy is dropped once (one `CACHE_PREFIX` bump) and not three times. Search (03) is the smallest thing a
customer sees and needs only the tags. My restaurants (04, 05) needs nothing from PR 01 and can be built beside it;
PRs 01 and 04 both carry a migration, so they are opened one after the other, never together. Near you (06) is
last: it reads all three new fields, it needs cafés that have entered a location (02), and the page's final order
of sections is settled only once the favourites section exists (05).

**Checkpoints.** After PR 03 and after PR 06: the gate in both packages on a fresh `origin/dev`, the e2e smoke, and a
walk of `/` on staging from a throttled 360px phone with at least six stores listed (staging has fewer today; the
walk seeds them, [User steps](#user-steps-cannot-be-done-from-the-repository)).

## Cross-cutting decisions

- **Rank on the device, from public data** (the roadmap's design). The server never learns where a customer is and
  never returns a list ordered for one person.
- **A favourite is a pair of ids.** The API returns store ids only; the cards come from the public list the page
  already holds, so nothing is sent twice and nothing personal is in a cacheable answer.
- **Additive DTO fields ship without the flag.** `tags`, `location` and `popularity` are on every list row from
  PR 01. The `discovery` flag hides the screens that read them (search, hearts, Near you) and turns the favourites
  routes off: with it off `GET` answers empty lists and `PUT` answers 404.
- **Sections never repeat a store.** A store is drawn once, in the first section it belongs to: My restaurants,
  then Near you, then the rest by area (D6).
- **Closed and paused stores are never hidden.** Inside a section they sink below the open ones and show when they
  open.
- **Settings.** Each row below gets its check constraint, its bound in TypeScript, the parity test, its field on
  the admin settings form (a new group, "Discovery") and its row in `docs/CONFIGURATION.md`, in the PR named.

| Setting                                                | Tier | Default      | Bounds         | PR  |
| ------------------------------------------------------ | ---- | ------------ | -------------- | --- |
| `discovery_radius_km`                                  | site | 5            | 1–50           | 01  |
| `store_rank_weight_distance`, `_rating`, `_popularity` | site | 50 / 30 / 20 | 0–100, sum 100 | 01  |
| `max_favourite_stores`                                 | site | 50           | 1–200          | 04  |

Platform constants, each with a parity test where the client reads it: the cuisine tag list and at most three tags
a store (D3); a location kept to five decimals and published to four; seven business days and a floor of ten
collected orders for the popularity bucket; two collected orders in 90 days before a store is suggested.
Presentation constants (client only): the search field appears from six listed stores; the location request's
timeout and maximum age.

**Flags** (a migration row, off, client-visible): `discovery` (PR 01), with no rules in `FLAG_RULES`: the home page
belongs to no store, and `/api/config` decides its flags for nobody.

**Capabilities.** None is new. Tags and the location are part of a store's profile, so `store.profile` (MANAGER
and OWNER) covers them. My restaurants needs only a signed-in account, whatever its role.

## Where P12 differs from the roadmap

Each row is written into the roadmap's P12 section by the PR that builds it.

| Roadmap says                                                                 | P12 does                                                                                                                                               | Picked up by                               |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `store_rank_weights` (distance, rating, popularity) 0.5 / 0.3 / 0.2, "sum 1" | three integer columns in percent that a check holds to a sum of 100, as P7's `recs_weight_*` are; a float triple cannot be checked exactly             | –                                          |
| Cuisine tags as free text ("South Indian", "Cafe", "Desserts")               | a fixed list, at most three a store (D3): the same word everywhere, nothing to moderate, one list to translate in P14                                  | a store that asks for a tag the list lacks |
| Search "debounced"                                                           | `useDeferredValue`: filtering at most 200 rows in memory needs no timer and no duration constant                                                       | –                                          |
| `favourite_stores` cleared by `on delete cascade` from `profiles`            | the cascade stays, and `delete_own_account` also deletes the rows: an account's `profiles` row is kept when it is deleted                              | –                                          |
| `PUT` and `DELETE` as plain writes                                           | the add is a SQL function that takes the person's lock and counts, so two taps at the cap cannot both pass; the remove is one scoped `delete`          | –                                          |
| `GET /api/me/favourite-stores` → `{ storeIds }`                              | `{ storeIds, suggestedStoreIds }`: the suggestion is decided in the same read, off the order page's polling path                                       | –                                          |
| A "My restaurants" rail                                                      | a section of the same compact cards, three shown and the rest behind "Show all" (D5); a horizontal rail would be a second store card to build and keep | a design that asks for the rail            |
| "stores in My restaurants get a boost" in the ranking                        | no boost: they have their own section above, and a store is never drawn twice                                                                          | –                                          |
| The heart "rolls back with a toast"                                          | it rolls back with a message in place (D7); the app has no toast                                                                                       | a toast, if another feature needs one      |
| A suggestion after "a visit through its QR (P11)"                            | only the second-order suggestion; P11 is not built                                                                                                     | P11.1                                      |
| `GET /api/stores?q=&near=` "when the payload passes its budget"              | not built; PR 01's payload test is the trigger, and the list's truncation warning the second one                                                       | [gated](#gated-as-an-outline)              |

## The pull requests

Each section is the specification until its PR merges. `/before-write` runs first in every one; its expected
verdict is named where the plan already knows it.

### PR 01 — Server: tags, location and popularity on the store list (P12.1, P12.2)

- [x] Merged (in PR A, #418)

**As built, where it differs from the text below:** `StoreDto` (the single store) does not gain the three fields:
nothing on the store page reads them, and a bucket is a rank among the listed stores. Tags are stored as ids
(`south-indian`), and `/api/config` sends `{ id, label }`, so a label can change and P14 translates labels only. The
counts are summed in SQL (`store_collected_counts`): 200 stores × 7 days passes the Data API's 1000-row cap. The
payload budget is 8 KB **gzipped** for twenty full rows (raw is about 12.7 KB; the API gzips every body of 1 KB or
more). A listed store is visible to everyone, so another store's manager gets 403 on its profile, not 404. The three
weights are sent together or not at all (zod), and the admin form sends all three when one changes.

`/before-write`: schema-guard, expected EXTEND (three columns on `stores`, four on `site_settings`; no table).

- Migration `<ts>_store_discovery.sql`:
  - `stores.tags text[] not null default '{}'` with `check (cardinality(tags) <= 3)`;
  - `stores.latitude numeric(8, 5)` and `stores.longitude numeric(8, 5)`, each nullable, with their ranges
    (±90, ±180) and a check that both are set or neither is;
  - `site_settings.discovery_radius_km` and the three `store_rank_weight_*` columns, with their bounds and the
    sum check;
  - the `discovery` row in `feature_flags`.
- `stores` already has its audit trigger, so a changed tag or location is in `audit_log` with no new code.
- `domain/discovery.ts` (new, pure): `STORE_TAGS`, `roundLocation(lat, lng)` and
  `popularityBuckets(counts)`: 0 below the floor of ten collected orders in the period, and 1, 2 or 3 by thirds
  among the stores at or above it. A bucket is a rank among the listed stores; the count never leaves the server.
- `schemas/store.schema.ts`: `updateStoreProfileSchema` gains `tags` (from `STORE_TAGS`, at most three, no
  repeats) and `location` (`{ lat, lng }` in range, or null to clear it). `store.service.ts` `updateStoreProfile`
  writes them; it already calls `invalidateStore`, which drops `stores:list`.
- `listStores`: one more read beside the schedules and the ratings, the sum of `orders_collected` per store over
  the last seven business days of `analytics_store_daily`, bucketed in memory. It lives inside the same cached
  entry, so a bucket is at most `PUBLIC_READ_TTL_MS` old plus the rollup's own delay; a rebuild invalidates
  nothing (the figure moves once a day).
- `toStoreSummaryDto` and `toStoreDto`: `tags: string[]`, `location: { lat, lng } | null` (four decimals),
  `popularity: 0 | 1 | 2 | 3`. `ManagedStoreDto` gains `tags` and the exact `location` for its editor.
- `/api/config`: `discovery: { radiusKm, rankWeights: { distance, rating, popularity }, tags }`, and the same
  block in `client/src/config/fallbacks.json`; `features.discovery` follows the flag.
- The client's DTO copies in `client/src/types/api.ts`, and `CACHE_PREFIX` to v15 with its line of history: a
  list saved before this PR has no `tags`, and code that reads `store.tags.length` must never meet one.

Tests: `store-discovery.test.ts`: the profile write accepts and refuses each bound (a fourth tag, a tag off the
list, a latitude alone, 91 degrees), a STAFF member gets 403 and another store's manager 404 (`testStoreIsolation`
already covers the route; this adds the fields); the list shows a changed tag at once (it fails without the
invalidation); a location is published to four decimals and stored to five. `discovery.safe.test.ts`: the bucket
function's properties (below the floor is 0, a higher count never gets a lower bucket, ties share a bucket, one
store alone is 1). `stores-payload.safe.test.ts`: twenty rows with a photo, three tags, a location and a rating
serialise under 8 KB. The settings parity test, the config parity test and `node scripts/ci/check-dto-parity.mjs`.

Docs: `docs/SCHEMA.md`, `docs/API.md` (the fields, the profile body, the config block), `docs/CONFIGURATION.md`,
`docs/ANALYTICS.md` (the bucket is the first public figure derived from the rollups). Intent:
`--server minor --client patch`.

**Done when** `GET /api/stores` on local Supabase shows a store's tags, rounded location and bucket, an edit to a
tag shows on the next read, and the payload test is green.

### PR 02 — Client: cuisine tags and the café's location in Manage (P12.1, P12.2)

- [ ] Merged (in PR B, #420)

`/before-write`: reuse-scout, expected REUSE for the tag picker (the chips the review sheet uses for its tags) and
NO MATCH for the location hook.

- `lib/useGeolocation.ts` (new, shared with PR 06): one state,
  `idle | asking | located | denied | unavailable | timed_out`, moved by one reducer whose table is exported and
  tested for every pair; `ask()` calls `getCurrentPosition` with the timeout and the maximum age; nothing is asked
  on mount; the position is never written to storage.
- `pages/ManageProfile.tsx` and `storeProfileRules.ts` (`toProfileDraft`, `profileChanges`):
  - **Cuisine**: up to three tags from the config's list, as chips.
  - **Location**: "Use this device's location" (to be tapped while standing in the café), the two numbers shown
    and editable by hand for a correction, and "Remove location". The help line says what it is for: "Customers
    who choose 'Near you' see how far you are." No map: the app loads nothing from a map provider (CLAUDE.md §9).
- A store with no location is listed as today and is left out of Near you; nothing nags the owner beyond a line
  on the field.

Tests: `storeProfileRules.test.ts` (only changed fields are sent; a cleared location is sent as null; a fourth
tag cannot be chosen), `useGeolocation.test.ts` (the transition table, pair by pair; a denial; a timeout),
`ManageProfile.test.tsx`, `i18n/coverage.test.ts`, the visual gate at 390px and 1280px.

Docs: `docs/COMPONENTS.md` (the hook and the two fields), `docs/FRONTEND_STRUCTURE.md`. Intent: `--client minor`.

**Done when** an owner on a 360px phone adds two tags and a location, and both are in `GET /api/stores` on the
next read.

### PR 03 — Client: search on the home page (P12.1)

- [ ] Merged (in PR B, #420)

`/before-write`: reuse-scout, expected REUSE for the field (the staff board's search input) and EXTEND for
`StoreCard` (a `highlight` prop).

- `storeRules.ts`: `foldText(text)` (lower case, accents stripped with `normalize('NFD')`) and
  `searchStores(stores, query)`: every word of the query must be found in the store's name, brand, area or tags;
  the answer keeps the list's order and carries the matched ranges of the name and the area for the highlight.
- `pages/StoreList.tsx`: the field above the list once six stores are listed and `discovery` is on, a clear
  button, the query kept for the visit with `useSessionDraft` (back from a store returns to the same results),
  typed text deferred with `useDeferredValue`. While a query is present the page shows one flat list of matches,
  no sections. Empty: "No restaurants match 'dosa'", with Clear.
- `StoreCard` (compact): `highlight` marks the matched text with `<mark>`; a compact card also shows its tags on
  one truncated line.
- No request is made, so it works on the saved copy when the phone is offline.

Tests: `storeRules.test.ts`: accents ("cafe" finds "Café"), mixed case, two words in any order, a tag match, a
brand match, a query of only spaces, the ranges; `StoreList.test.tsx`: the field is absent with five stores or
with the flag off, typing narrows, Clear restores, the empty state; an e2e case in `stores.spec.ts` that types,
checks no request left the page, and repeats offline.

Docs: `docs/COMPONENTS.md`, `docs/FRONTEND_STRUCTURE.md` (home v2, first slice). Intent: `--client minor`.

**Done when** on a throttled 360px phone typing narrows twenty stores with no request and no dropped frame an
INP trace would flag.

### PR 04 — Server: My restaurants (P12.3)

- [x] Merged (in PR A, #418)

**As built:** as written; a malformed id is 404 from the service (`isUuid`), not the params validator's 400.

`/before-write`: schema-guard, expected NEW TABLE (`favourite_stores`); reuse-scout, expected REUSE of the
`me.routes.ts` pattern and NO MATCH for a service.

- Migration `<ts>_favourite_stores.sql`:
  - the table as the roadmap draws it (the pair as the primary key, `created_at`), RLS on with no policy, grants
    to `service_role` only;
  - `site_settings.max_favourite_stores`;
  - `add_favourite_store(p_user_id, p_store_id)`: it locks the person's `profiles` row (so one person's adds
    queue, and a deleted account writes nothing, as `submit_review` does), raises `P0001` `NOT_FOUND` unless
    the store is `ACTIVE` and not a template, returns at once when the pair exists, raises
    `FAVOURITES_LIMIT_REACHED` at the setting's count, then inserts;
  - `favourite_stores_of(p_user_id, p_now)`: the person's store ids, and the suggested ones (an `ACTIVE` store
    with two or more `COLLECTED` orders of theirs in the last 90 days that is not already a favourite), in one
    round trip;
  - `delete_own_account` re-created with one more line, `delete from public.favourite_stores where user_id = …`.
- The table is not audited and its writes emit no domain event: nothing reacts to a favourite, and the list is
  the person's own business.
- Server: `favourite.service.ts`, `favourite.controller.ts`, and in `me.routes.ts`:
  - `GET /api/me/favourite-stores` → `{ storeIds, suggestedStoreIds }`, `private, no-store`;
  - `PUT /api/me/favourite-stores/:storeId` (`writeLimiter`) → 204, idempotent;
  - `DELETE /api/me/favourite-stores/:storeId` (`writeLimiter`) → 204, idempotent, and allowed for a store that
    is no longer active (a person must be able to tidy their list).
- Errors: a store that is not active, or a malformed id, is 404; the cap is 409 `FAVOURITES_LIMIT_REACHED` with
  the limit in `details`. With `discovery` off: `GET` answers two empty lists, `PUT` 404, `DELETE` still works.
- A suspended or archived store's row stays: the client draws only ids the public list holds, so the store drops
  out of the section and returns if it reopens, as the roadmap asks. Such rows still count toward the cap.

Tests: `favourite-stores.test.ts`: 401 signed out; `PUT` twice leaves one row and answers 204 both times;
`DELETE` twice the same; the cap (and, under `Promise.all`, two adds at one below the cap leave exactly the cap);
404 for a draft, suspended, archived or template store and for an unknown id; a second account reads none of the
first one's ids and cannot remove them; a suggestion appears after the second collected order, not after the
first, not for another store, not once it is a favourite; deleting the account leaves no row; the flag-off
answers; an injected `p_now`.

Docs: `docs/SCHEMA.md`, `docs/API.md` (the three routes and the code), `docs/PERMISSIONS.md` (own-only),
`docs/CONFIGURATION.md`. Intent: `--server minor`.

**Done when** the walk in `.claude/rules/backend.md` §14 for the three routes passes with two accounts, and
`select count(*) from favourite_stores` for a deleted account is 0.

### PR 05 — Client: the heart, the My restaurants section, the suggestion (P12.3)

- [ ] Merged (in PR C)

**As built:** on a compact card the heart stands where the chevron was (a 360px row has room for one); the storage
keys are `khanha_favourite_count` and `khanha_favourite_answered`; Add or Not now is remembered per store.

`/before-write`: reuse-scout, expected EXTEND (`StoreCard` gains an `action` slot; `IconButton` gains
`aria-pressed`) and NO MATCH for the hook.

- `services/favourites.ts` and `features/stores/useFavouriteStores.ts`: `useResource` keyed by the account's id,
  enabled only when signed in and the flag is on, never `persist`. `toggle(storeId)` applies the change with
  `mutate()`, makes the call, and on a failure puts the old value back and returns the message; a store whose
  call is in flight ignores a second tap (a set of pending ids, not a boolean a store). Sign-out drops the data
  with the key.
- `components/FavouriteButton.tsx`: a 44px heart (`lucide-react` `Heart`), `aria-pressed`, the label "Add Campus
  Cafe to My restaurants" or "Remove …"; a failure shows in place under the card, `role="status"`.
- `StoreCard`: the compact card is one `<Link>` today, and a button inside a link is invalid. The card becomes a
  wrapper holding the link and, beside it, the `action` slot; the full card on the store page gets the same
  heart. A signed-out tap goes to `/login?next=<here>`.
- `pages/StoreList.tsx`: the "My restaurants" section above the rest: three cards, then "Show all (7)". Its space
  is held from the first paint by a skeleton sized from a remembered count (a number only, on the device, cleared
  at sign-out as `savedFeatures.ts` is), so the list below does not move when the answer arrives.
- `pages/Order.tsx`: once the order is `COLLECTED` and its store is in `suggestedStoreIds`, one card: "Add Campus
  Cafe to My restaurants?" with Add and Not now. "Not now" is remembered per store on the device; the card is
  shown once.
- `storeRules.ts`: `homeSections(stores, favouriteIds)` returns the sections in order with no store repeated; PR
  06 gives it the position.

Tests: `useFavouriteStores.test.tsx` (the optimistic change, the rollback with its message, a second tap while
pending, nothing in storage, a new account's key starts empty), `storeRules.test.ts` (`homeSections`: no store
twice, a favourite missing from the public list is skipped), `StoreCard.test.tsx` (no interactive element inside
the link; the heart's name and pressed state), `StoreList.test.tsx`, `Order.test.tsx` (the card shows once and
never for a store already kept), an e2e case behind the flag, the layout check on `/` for the shift budget, the
visual gate.

Docs: `docs/COMPONENTS.md` (the button, the card's slot), `docs/FRONTEND_STRUCTURE.md` (home v2, second slice;
the storage key in the key registry). Intent: `--client minor`.

**Done when** on a throttled 360px phone a heart fills on the tap, the store is first on `/` after a reload, the
same account on a second device sees it, and with the network cut the heart empties again with its message.

### PR 06 — Client: Near you (P12.2)

- [ ] Merged (in PR C)

**As built:** the reason line is "400 m away" (with "Popular near you · " in front for bucket 3), under the card's
open pill, which already says "Closes at 9:00 PM"; the row is shown only when some listed café has a location, and
once located with none in reach it says so. The logger needs no test of its own: nothing passes it the position,
and the e2e case checks every request (client error reports included) and both storages for its digits.

`/before-write`: reuse-scout, expected REUSE (`useGeolocation` from PR 02) and EXTEND (`storeRules.ts`).

- `features/stores/positionStore.ts`: the session's position, in memory only (a zustand store with no `persist`),
  so a visit to a store and back does not ask again and a reload forgets it.
- `storeRules.ts`:
  - `distanceKm(a, b)` (haversine);
  - `rankStores(stores, { position, now, weights, radiusKm })`: a store with a location inside the radius scores
    `distance × (1 − d / radius) + rating × (value − 1) / 4 + popularity × bucket / 3`, the weights as fractions
    of 100. A store with no shown rating scores that part at the middle, so a new café is not buried (D9). Open
    stores first, then closed and paused ones by when they open; ties by name, so the order is stable.
  - `reasonLine(store, position)`: "0.4 km · Open till 9 PM", or "Popular near you" in front for the top bucket.
    Distance is shown to 100 m under a kilometre and to 0.1 km above, and never refuses anything.
  - `homeSections` gains the position: My restaurants, then Near you (stores inside the radius, ranked), then
    the rest by area as today.
- `pages/StoreList.tsx`: under My restaurants, one row, "See what's near you" with the button "Use my location".
  - Asking shows the row busy.
  - Located: the Near you section, each card with its reason line.
  - Denied: the row says how to allow location in the browser and does not ask again by itself.
  - Unavailable or timed out: "We couldn't find where you are" with Try again.
- In every case but located, the page is the list by area, exactly as before P12.
- The weights and the radius come from `/api/config`'s `discovery` block.

Tests: `storeRules.test.ts`: properties over a table of generated cases, with no new dependency (`fast-check` is the
server's only) (closer ranks higher when all else is equal; a closed store never ranks above an open one; a store
outside the radius or with no location is never in Near you; no store appears in two sections; the order is the same
on a second call), the haversine against three known pairs, the reason lines. `StoreList.test.tsx`: each of the five
states of the row. `stores.spec.ts`: with a granted position, the list re-ranks and **no request URL, body or header
holds the coordinates** at any precision of two decimals or more, and `localStorage` and `sessionStorage` hold none;
with a denied permission the areas show. A test that the client logger's fields never include the position.

Docs: `docs/FRONTEND_STRUCTURE.md` (home v2, complete), `docs/COMPONENTS.md`, `docs/ARCHITECTURE.md` (a short
"Discovery" section: what is ranked where, and what never leaves the device), CLAUDE.md §2c (one line, below).
Intent: `--client minor`. `perf-auditor` re-baselines `/` in `docs/PERF_BASELINE.md`.

**Done when** the roadmap's check passes on a throttled 360px phone: the favourites come first, search narrows
twenty stores with no request, "Use my location" re-ranks by distance with no coordinates in any request, and a
denied permission falls back to areas.

## Gated, as an outline

Each becomes PR sections when its gate opens.

- **Server-side search** (`GET /api/stores?q=&near=`, `pg_trgm`, a geo index, pagination). Gate: PR 01's payload
  test fails for a realistic list, or `Store list truncated` appears in the logs (the list reached 200). Until
  then the device does it. It changes the privacy promise (a `near` parameter is a location in a request), so it
  starts with a decision, not a PR.
- **Searching dishes across restaurants.** Gate: a catalog big enough to need an index (the roadmap, P12.1).
- **The suggestion after a visit through a store's QR.** Gate: P11.1.
- **Tuning the weights from use.** Gate: enough taps to compare positions; it would count taps per section and
  day, with no row per person, as P7's `rec_event_daily` does.

## Decisions

Every row is a default the plan is written for; the user has answered none yet. A different answer changes the
PRs named.

| #   | Decision                                     | Default                                                                                                        | Applies to |
| --- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------- |
| D1  | When P12 starts                              | when the user says; nothing it needs is missing, and it does not wait for P9–P11                               | all        |
| D2  | Branch model                                 | straight into `dev`, no `feat/P12`, as P5 and P7                                                               | all        |
| D3  | Cuisine tags                                 | a fixed list of about twenty, at most three a store; the list is in the config so P14 can translate it         | 01–03      |
| D4  | Who sets a café's location                   | its owner or manager, from a phone in the café or by typing the two numbers; optional, never needed to publish | 02         |
| D5  | The shape of My restaurants on the home page | a section of the same cards, three shown and "Show all"; not a horizontal rail                                 | 05         |
| D6  | A store that belongs to two sections         | drawn once, in the higher one                                                                                  | 05, 06     |
| D7  | The message when a heart tap fails           | in place under the card; no toast component is added                                                           | 05         |
| D8  | A signed-out tap on a heart                  | goes to sign-in and returns; the heart is shown to everyone                                                    | 05         |
| D9  | A store with too few ratings, in the ranking | scored at the middle of the rating part                                                                        | 06         |
| D10 | The search field with few stores             | hidden under six listed stores                                                                                 | 03         |
| D11 | What popularity shows                        | a 0–3 rank among listed stores; "Popular near you" only for the top third; never a count                       | 01, 06     |
| D12 | The location's lifetime on the device        | this visit only, in memory; a reload asks again on the next tap                                                | 06         |

## ADRs this plan touches

None is amended. A new one, `docs/adr/014-discovery-ranked-on-the-device.md`, is written with PR 06: the store list
stays one public read, the device ranks it, and a customer's location is never sent; its consequences (no
server-side personalisation, a payload budget as the trigger for server search) are the ones this plan lists. The
plan leans on [ADR-001](../docs/adr/001-brands-own-stores.md) (a store is the unit a customer keeps, not a brand)
and [ADR-012](../docs/adr/012-staff-section-in-hindi.md).

## CLAUDE.md edits, aggregated

| Section | Change                                                                                          | PR     |
| ------- | ----------------------------------------------------------------------------------------------- | ------ |
| §2c     | My restaurants is user-specific and never cached; the device's location never leaves the device | 04, 06 |

## Closing P12

Once every box is ticked: on a fresh `origin/dev`, the gate in both packages, `pnpm run e2e:chromium`, the WebKit
smoke (Safari asks for location differently, and its denial is sticky), and `/break` on the three favourites
routes and the profile write. A `claude-security` scan runs on PR 04's branch (a new per-person read and write).
Then [P13's second pass](P13_STATE_MACHINES.md#pass-2-after-the-last-phase) audits what P12 added, the roadmap's
P12 section gets its done mark and this file is deleted ([docs/README.md](../docs/README.md)).

The milestone check (M11) on staging, from a low-end Android phone: the roadmap's "Done when", plus an owner
adding a location from inside their café and seeing the distance from across the campus.

## User steps (cannot be done from the repository)

- Answer D1, D3, D5 and D8 before PR 01 starts.
- Seed or publish at least six stores on staging for the two checkpoints; the pilot itself may have fewer, and
  the search field then stays hidden by design.
- Ask each pilot café's owner to add their tags and location (PR 02), or enter them with the owner.
- Turn `discovery` on once the cafés have locations.

## Risks and gotchas

- **Indoor GPS is off by hundreds of metres.** Distance is shown rounded, orders nothing strictly, and refuses
  nothing. On one campus every café may be inside the radius, and then Near you is mostly the rating and the
  bucket; that is acceptable, and the weights are settings.
- **A browser remembers a denial.** After "Block", `getCurrentPosition` fails at once, forever. The row must say
  how to allow it in the browser's settings and must not loop.
- **The Permissions-Policy header.** `client/nginx/security.conf.template` lists only the camera, which leaves
  geolocation at its default. A later edit that adds `geolocation=()` would silently break Near you; the e2e case
  runs against the built image in CI and would catch it.
- **A heart inside a link.** The compact card is an anchor today. Nesting the button passes a casual test and
  fails a screen reader and the HTML spec; PR 05 restructures the card and tests for it.
- **The saved list after PR 01.** Without the prefix bump, a returning customer's saved list has rows with no
  `tags`, and the first `store.tags.map` throws inside the page boundary. The DTO parity check does not see this;
  the bump is in PR 01's checklist.
- **Popularity is a business signal.** Even a 0–3 rank tells a café where it stands among its neighbours. It is
  shown to customers only as "Popular near you" for the top third (D11); the bucket is in the public payload all
  the same, and the pilot's cafés should hear that before the flag goes on.
- **The suggestion query runs on a customer's read, not a poll.** `favourite_stores_of` is called when the home
  or order page loads, bounded to one person's 90 days by `orders_user_id_created_at_idx`; it must never move
  into the order poll.
- **The cap counts rows the customer cannot see.** A store that is suspended still holds a place. At a cap of 50
  this is theoretical; the 409's message says "remove one", and `DELETE` works for any id.
