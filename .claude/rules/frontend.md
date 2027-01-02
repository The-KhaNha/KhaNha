---
paths:
  - "client/**"
---

# Frontend rules (client/)

Loaded with any `client/` file. Section numbers match `CLAUDE.md`, where each has a one-line summary.

## 2b. Target devices and network (STRICTLY ENFORCED)

**The primary UI and performance target is a low- to mid-range Android phone (₹8–15k class, 360–412px wide, ~4×
slower CPU than a laptop) on a slow or flaky connection (Slow 4G / 3G, drops).** Desktop and the staff board are
secondary. Budgets are measured at 360×640 on Slow 4G with 4× CPU throttling. The numbers live in one place,
`client/perf-budget.json` (CI reads it; `client/lighthouserc.json` must match it), and `perf-auditor` records the
measurements in `docs/PERF_BASELINE.md`:

| Metric       | Budget                                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------- |
| LCP          | `lcpMs` (3 s)                                                                                  |
| INP          | `inpMs` (300 ms)                                                                               |
| CLS          | `cls` (0.15)                                                                                   |
| Initial JS   | `initialJsGzipKb` (170 KB gzip); staff, auth and checkout routes code-split                    |
| Menu photo   | ≤ 80 KiB at 400w, ≤ 100 KiB at 900w (`client/perf-budget.json` `photoVariantKb`; the seed test checks every seed photo), sized to its box, `loading="lazy"` below the fold, aspect box so nothing shifts |
| API payloads | lean (no over-fetching); no request waterfalls                                                 |

Rules that follow:

- Mobile-first layouts. Tap targets ≥ 44px. Animate only `transform`/`opacity`, and honor
  `prefers-reduced-motion` (the global rule in `client/src/index.css`).
- No heavy dependency without checking its gzip cost first (`perf-auditor` or `pnpm exec vite build` output). supabase-js
  is loaded on demand: go through `getSupabase()` (`lib/supabase.ts`), never import `lib/supabaseClient.ts`.
- The page's largest paint (the store cover) gets `LCP_IMAGE_PROPS`, never sits inside an entrance fade, and does
  not share the link with food photos (`FoodPhotoGate`); see `docs/FRONTEND_STRUCTURE.md` "The largest paint".
- Fonts keep `display=swap` and the preconnect in `client/index.html`.
- Every network call has a visible loading state, an abort/timeout path, and a graceful unreachable state with retry
  (`ErrorState unreachable`). A spinner never hangs forever.
- Polling pauses while the tab is hidden and backs off after failures (`useResource` does both) and uses conservative
  intervals: people pay for data.
- Give instant feedback on taps whose result is predictable (add to cart); do not block the UI on a round-trip.
- Check UI changes on a throttled 360px viewport before calling them done (§7).
## 2c. Caching on the client (STRICTLY ENFORCED)

The principle is in `CLAUDE.md` §2c; the server side is in `.claude/rules/backend.md` §2c.

- What a person typed, or their own data, in browser storage is cleared when a session starts or ends, from
  `features/auth/authStore.ts` (always loaded), never from a lazy chunk: a sign-out before that chunk loads leaks it
  to the next account on a shared phone. `lib/storageKeys.test.ts` fails for any `khanha_` key nobody classified.
- Public data uses `useResource({ persist: true })` (menu, store, the store list: keys `menu`, `store`, `stores`, `store:<ref>`, `menu:<ref>`): the last good copy in `localStorage`
  (`khanha_cache:v4:<key>`) renders instantly on the next visit and is refreshed at once (stale-while-revalidate). Bump
  the version in `CACHE_PREFIX` (`lib/useResource.ts`) when a persisted response shape changes; `lib/cachePrefix.test.ts` fails until you do. Never `persist`
  orders, the profile, or anything else user-specific.
- Photos arrive only through the media store, as the worker's 400w and 900w WebP variants (`MenuItem.imageSrcSet`);
  the client bundles none. `FoodPhoto` takes that `srcSet`, and its `sizes` must be the photo's real rendered width,
  so the small variant downloads. A photo known only by its widest variant's URL (a cover, a cart line, an order item)
  gets `photoSrcSet(url)` from `lib/photo.ts`, which derives the 400w file: `FoodPhoto` falls back to it, and covers
  (`StoreCard`, the menu header) pass it.
- Screens a customer does not need to browse and fill a cart (checkout, order success, login, register, staff) are
  `lazy()` routes in `App.tsx`, behind `PageBoundary` (skeleton while loading, retry if the chunk fails).
- The browser HTTP cache does the rest: never add cache-busting query strings to API calls or images.
- The push worker (`public/sw.js`, P6.3) caches nothing: no `fetch` handler, no `caches`, no `skipWaiting` (a unit test reads the file and fails on one). nginx serves it `no-cache` and the CSP allows `worker-src 'self'`. It is registered only inside `usePush().subscribe()`, on the user's tap, never on load.

## 4. Client layering

`pages/` compose `features/*` and `components/`. Business rules live in `features/*/…Rules.ts` and
`features/orders/orderStatus.ts`, not in components. State: zustand stores in `features/*/…Store.ts`. HTTP only in
`services/` (§8). The map is `docs/FRONTEND_STRUCTURE.md`.

## 5. Reusable components (STRICTLY ENFORCED)

`docs/COMPONENTS.md` is the catalog: the `components/` atoms (props, variants, when to use), the `lib/` hooks and
utils, and the `features/*` rules and hooks.

1. Check the catalog first.
2. If something almost fits, extend it with a variant prop. Never fork an atom because "my screen is a bit
   different".
3. Build new only when nothing fits, then add it to the catalog in the same change.

Mandates:

- Every food photo goes through `FoodPhoto`.
- Every data view has a Skeleton, an EmptyState and an ErrorState.
- Buttons use `Button` / `ButtonLink` / `buttonClasses()`.

## 7. Visual fidelity

- Given a screenshot or design, describe what you see (layout, spacing, type, colors, states) before writing code.
- Colors, type sizes, radii, shadows and fonts come from the `@theme` tokens in `client/src/index.css`, documented in
  `docs/DESIGN.md`. No new hard-coded hex, arbitrary `text-[Npx]`, `rounded-[Npx]` or `shadow-[…]`: add a token or
  use the nearest step (`lib/designTokens.test.ts` fails otherwise).
- Mobile-first: bottom nav, `pb-safe` for the home indicator, sheets on phones and dialogs on desktop.
- Design rules written in component comments are binding. For example: `PopularBadge` is the ONLY thing allowed on
  top of a food photo; `OpenPill`'s pulse is one of only two looping animations in the app.
- Respect `prefers-reduced-motion`.
- **Settled by the user (4 December 2026, #258), do not re-propose** without new evidence such as counter staff
  reports: the order-placed screen's headline stays the order number (`#1004`), not the pickup token; checkout keeps
  the bottom nav, with Place order in the page flow (no pinned bar).
- **Ask before building** when the data shape, edge states (empty/loading/error), logic, layout at narrow widths or
  copy is ambiguous. A short question is cheaper than a redo.
- **Visual gate:** before calling a UI change done, use the Playwright MCP to screenshot the golden path, one edge
  state (empty, error or loading), at 390px, on a tablet (768×1024) and at 1280px, the phone pass throttled (Slow 4G + 4× CPU). Say exactly what
  you verified. Delete the screenshots afterwards.

## 8. Frontend data fetching (STRICTLY ENFORCED)

- Only `client/src/services/*.ts` call `request()` from `services/api.ts`. No `fetch(` and no `'/api'` strings
  anywhere else (one exception: `lib/deviceClockFetch.ts`, the fetch supabase-js is given for its own auth calls).
- GETs use `lib/useResource.ts` through a `features/*/use*.ts` hook.
- After a mutation, call `reload()` / `mutate()` on **every** resource the mutation affects. A missing one is a
  stale-UI bug.
- Errors are `ApiError`. The server's message is user-facing: show it. Failed loads render `ErrorState` (with
  `unreachable` when `err.isUnreachable`); cart-line problems use `describeProblem` in `features/cart/cartRules.ts`.
- Public, non-user data is cached with `useResource({ persist: true })` (§2c); user data never is.
- Polling goes through `useResource`'s `pollInterval`, with the interval from `useConfig().polling` (site settings,
  edited at `/admin`); never a hard-coded interval.
- Config and rules come from the API (`GET /api/config`), never mirrored by hand. The one client copy is
  `client/src/config/fallbacks.json` (defaults and field bounds), parity-tested by the server suite.

## 9. Icons and assets

- Icons are named imports from `lucide-react`. A genuinely custom icon goes in `client/src/components/icons/` as a
  component. No inline `<svg>` in pages or features.
- Photos are never bundled in `client/public/`: they reach the UI through the database `image_url`, as `/media/…`
  URLs, and `FoodPhoto` with the item's `srcSet` (§2c). The seed's demo photos live in `server/scripts/seed-photos`
  and are moved to the media store by the seed and `migrate:media`.
- Every `<img>` has `alt`, explicit dimensions or an aspect box, and `loading="lazy"` below the fold. A photo loads its
  400w file first and sharpens in the background (`useSharperPhoto`); text, prices and buttons never wait for a photo.
- Runtime hosts allowed: the Supabase project, and the media bucket the browser posts photo uploads to
  (`MEDIA_UPLOAD_ORIGIN`, the CSP's `connect-src`; photos themselves load from `/media` on the app's origin), and,
  only on an environment that sets `PAYMENT_SDK_ORIGINS`, the payment provider's checkout hosts (`script-src`,
  `connect-src`, `frame-src`; `docs/PAYMENTS.md`). Nothing else:
  each other origin costs a phone on a slow link its own DNS, TCP and TLS, so the web font is self-hosted
  (`src/assets/fonts`), and `index.html` loads nothing from another origin (`lib/reloadPage.test.ts`).
  Web Push adds no host: the push service the browser talks to is the browser's own, and the worker never fetches.
- Restaurant uploads (P3.3) go to S3 behind CloudFront (`docs/adr/006-media-s3-cloudfront.md`) and are never
  committed; `MEDIA_STORAGE=local` is a development-only fallback, refused in production.


## 9b. Staff text in Hindi (STRICTLY ENFORCED)

The staff section (`/staff`, `/staff/:slug`, `/staff/:slug/manage/*`) is shown in English or Hindi. Every user-visible
English text in a staff file goes through `t()` (`const t = useT()`), or `tr()` where a pure rules file returns it, and its
Hindi goes into `client/src/i18n/hi.ts` in the same change; `i18n/coverage.test.ts` fails otherwise. A new staff file is
listed in its `DONE` once translated. A key is a string literal (placeholders as `{name}`), never built at run time. A message kept in state
(an error, a refused field) stays untranslated (`errorText`, `tr()`, the server's text) and is shown as `t(message)`, so a
language switch reaches it; a sentence with a value is one key with a placeholder, never two pieces side by side.
Names, notes and what staff type for customers stay as entered. How it works, and what is left in English on purpose:
`docs/FRONTEND_STRUCTURE.md` "Language"; the decision: `docs/adr/012-staff-section-in-hindi.md`.

## 12. Naming

| Thing                | Convention                                             |
| -------------------- | ------------------------------------------------------ |
| Pages                | `pages/<Name>.tsx` exporting `<Name>Page`              |
| Component props      | `<Name>Props`                                          |
| Loading placeholders | `<Name>Skeleton`                                       |
| Hooks                | `useX` in `lib/` or `features/*/`                      |
| Stores               | `features/*/<x>Store.ts`, `use<X>Store`                |
| Response types       | `X` on the client (`XDto` on the server, serializers convert snake_case to camelCase) |
| Tests                | `*.test.ts(x)`                                         |
