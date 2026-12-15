# Frontend structure

The web app in `client/`: React 19, TypeScript, Vite 8, Tailwind v4, zustand 5, react-router 7, icons from
`lucide-react`. What each shared component and hook does is in [COMPONENTS.md](COMPONENTS.md). How the pieces talk to
the API is in [ARCHITECTURE.md](ARCHITECTURE.md).

## Tree

```
client/
├── index.html              font preconnect + preload (Plus Jakarta Sans, display=swap), first-paint background,
│                           description and link-preview tags, manifest and Apple icon, a still boot frame in
│                           #root (the page's shape until the app's first render), a <noscript> message,
│                           /boot.js (deferred, in <head>) and /runtime-env.js as classic scripts before the app
├── vite.config.ts          dev server :VITE_DEV_PORT (5173, strictPort), proxies /api → VITE_API_PROXY_TARGET
│                           (http://localhost:8000); refuses to start
│                           or build without VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY for the mode
│                           (except mode "container")
├── vitest.config.ts        unit tests (jsdom), separate from vite.config.ts
├── playwright.config.ts    the WebKit smoke (pnpm run e2e:webkit; e2e:chromium where WebKit cannot launch): 360px, every /api call mocked
├── playwright.preview.config.ts  the same specs against the built app (pnpm run e2e:preview: vite build + vite preview :4173)
├── tsconfig.e2e.json       typechecks e2e/ and the Playwright config with Node types (part of pnpm run typecheck)
├── e2e/                    no backend; every /api call mocked (fixtures.ts)
│   ├── fixtures.ts         shared mocks and helpers (mockApi, signIn, seedCart, watchConsole, …)
│   ├── smoke.spec.ts       home, store list, menu, add to cart, cart; the core path
│   ├── layout.spec.ts      every route at 320px and 200% text, 44px targets, layout shift
│   ├── forms.spec.ts       blur-then-submit on each form, checkout
│   ├── resilience.spec.ts  storage, cache, failed chunk and device-clock failures
│   └── error-reporting.spec.ts  browser crash reports
├── eslint.config.js
├── .env.example            documents the client env vars (see DEPLOYMENT.md)
├── .env.development        Vite mode "development" (pnpm run dev)
├── .env.staging            Vite mode "staging" (pnpm run dev:staging, build:staging)
├── .env.container          Vite mode "container" (build:container): placeholders, replaced at start
├── Dockerfile              the web image (build → nginx-unprivileged); DEPLOYMENT.md "Containers"
├── nginx/                  default.conf.template, security.conf.template (headers, CSP), runtime-env.sh
├── public/runtime-env.js   window.__RUNTIME_ENV__ = {} for dev; the image serves a generated one instead
├── public/boot.js          before the app: a failed download of its code reloads once, else Try again (network switches)
├── public/manifest.webmanifest, icon.svg, icon-192/512.png, icon-maskable-512.png, apple-touch-icon.png
│                           installable app icons; rendered from icon.svg by scripts/make-icons.mjs
├── public/robots.txt       menu and home crawlable; carts, orders, accounts, staff and admin disallowed
└── src/
    ├── main.tsx            installs browser error reporting, applies the preloaded webfont, prefetches landing data, starts supabase-js when signed in, createRoot
    ├── App.tsx             routes, route guards, the shell, app error boundary and reporting sample from useConfig
    ├── appShell.ts         SHELL_BY_ROUTE + getShellConfig: which chrome and title each route gets
    ├── pageChunks.ts       lazyPage: a lazy page a screen can start early, rendering without suspending once loaded (the order page, from the Orders list)
    ├── index.css           Tailwind import, design tokens (@theme), keyframes, utilities, reduced-motion rules
    ├── vite-env.d.ts       typed import.meta.env
    ├── config/fallbacks.json  the server config's defaults and field bounds (the one client copy, parity-tested)
    ├── config/app.ts       APP_TITLE, the product name, named once
    ├── i18n/               the staff section's Hindi: hi.ts (the catalog, its own lazy chunk), serverMessages.ts (the server's fixed sentences, never imported), and the guards (coverage, hindiRender, hindiType and serverMessages tests); see "Language"
    ├── components/         shared presentational atoms (catalog: COMPONENTS.md)
    ├── features/
    │   ├── admin/          settingsRules, useSiteSettings, useAdminBrands, Restaurants, SecondFactor (the /admin dashboard)
    │   ├── auth/           authStore, RequireAuth, RequireMembership, RequireRole, roles (homeFor), sessionActivity, useAuthRedirect, validation, AuthCard, PhoneSheet
    │   ├── cart/           cartStore, cartRules, useReorder, CartBar, AddToCart, ReplaceCartSheet
    │   ├── checkout/       checkoutDraftStore (the form as typed + the idempotency key, sessionStorage), useCheckoutQuote (the wait and total the server quotes for the cart, P6.1)
    │   ├── config/         useConfig (GET /api/config, persisted), fallbacks (config/fallbacks.json)
    │   ├── manage/         manageRules (canManage, canEditHours, canEditSettings, canManageManagers, canRemoveMember, MANAGE_TABS), storeSettingsRules, etaRules (the wait settings, their bounds and the settings screen example; mirrors server domain/eta.ts via the shared cases), hoursRules (the week editor's pure helpers), menuRules (filter, same-category swap), storeProfileRules (fieldErrorsOf, profileChanges), useManage (useMyBrands, useManagedStore), useManageMenu, ItemEditor, OpenBranch, WeekGrid, ExceptionList
    │   ├── stock/          stockRules (stockLevel, canSeeStock, describeMovement), useStock, StockList
    │   ├── menu/           useMenu, useStore, CategoryChips, ItemDetailSheet
    │   ├── stores/         useStores, useStoreByRef, useStoreMenu, useStoreDisplay, storeRules, savedFeatures, HomeHero
    │   ├── version/        versionStore (the 426 "outdated" flag), OutdatedBanner
    │   └── orders/         orderStatus, useOrder, useOrders, pickupRules, PickupCard, VerifyPickup, useQrScanner, OrderHero, StaffHeader, PauseControl, StaffFilters, StaffBoard (lanes), StaffOrderCard, OrderDetailSheet (lazy), OrderTimeline, useOrderAlert
    ├── lib/                framework-free helpers and generic hooks (supabase, logger, useResource, format, uuid, sessionDraft, safeStorage, i18n, ...)
    ├── pages/              one component per route
    ├── services/           the only modules that call the API
    ├── types/api.ts        the API contract types (mirror of server/src/types/api.ts)
    └── test/setup.ts       jest-dom matchers + cleanup for Vitest
```

`client/.env.production` does not exist in the repo yet. `pnpm run build` needs it (see
[DEPLOYMENT.md](DEPLOYMENT.md#builds)).

## Routes

From `client/src/App.tsx`. Guards are described in [PERMISSIONS.md](PERMISSIONS.md#client).

In production the section's host comes first: `HostGate` sends a path of another section to its host (`lib/hosts.ts`,
[DEPLOYMENT.md "The three hosts"](DEPLOYMENT.md#the-three-hosts)) before any route renders; with the hosts unset it
renders the shell straight away.

| Path                         | Page                    | Guard                                        | Top bar                            | Bottom nav | Cart button | Cart bar | Layout       | Loaded |
| ---------------------------- | ----------------------- | -------------------------------------------- | ---------------------------------- | ---------- | ----------- | -------- | ------------ | ------ |
| `/`                          | `StoreListPage`         | none                                         | wordmark, `tone: 'brand'`          | yes        | yes         | yes      | column       | eager  |
| `/s/:storeSlug`              | `HomePage` (one store)  | none                                         | wordmark, `tone: 'brand'`          | yes        | yes         | yes      | column       | eager  |
| `/s/:storeSlug/menu`         | `MenuPage`              | none                                         | "Menu", back to `/`                | yes        | yes         | yes      | column, wide | eager  |
| `/cart`                      | `CartPage`              | none                                         | "Your cart", back to `/menu`       | yes        | no          | no       | column       | eager  |
| `/checkout`                  | `CheckoutPage`          | `RequireAuth`                                | "Checkout", back to `/cart`        | yes        | no          | no       | column       | lazy   |
| `/orders`                    | `OrdersPage`            | `RequireAuth`                                | "Your orders", back to `/`         | yes        | yes         | no       | column       | eager  |
| `/orders/:id`                | `OrderPage`             | `RequireAuth`                                | "Order details", back to `/orders` | yes        | yes         | no       | column       | lazy   |
| `/orders/:id/success`        | `OrderSuccessPage`      | `RequireAuth`                                | none                               | no         | no          | no       | full         | lazy   |
| `/profile`                   | `ProfilePage`           | none                                         | "Profile", back to `/`             | yes        | yes         | no       | column       | eager  |
| `/login`                     | `LoginPage`             | none                                         | none                               | no         | no          | no       | full         | lazy   |
| `/register`                  | `RegisterPage`          | none                                         | none                               | no         | no          | no       | full         | lazy   |
| `/join`                      | `JoinPage`              | none                                         | none                               | no         | no          | no       | full         | lazy   |
| `/join/owner`                | `JoinPage kind="owner"` | none                                         | none                               | no         | no          | no       | full         | lazy   |
| `/staff`                     | `StaffStoresPage`       | `RequireMembership`                          | "Your stores", back to `/profile`  | no         | no          | no       | column       | lazy   |
| `/staff/:storeSlug`          | `StaffDashboardPage`    | `RequireMembership`                          | none                               | no         | no          | no       | full         | lazy   |
| `/display/:storeSlug`        | `DisplayPage`           | none                                         | none (a TV: "Now serving")         | no         | no          | no       | full         | lazy   |
| `/admin`                     | `AdminPage`             | `RequireRole role="ADMIN"`                   | "Admin", back to `/profile`        | yes        | no          | no       | column       | lazy   |
| `/staff/:storeSlug/manage/*` | `ManageStorePage`       | `RequireAuth` + `canManage` (else not found) | "Manage", back to `/profile`       | no         | no          | no       | column       | lazy   |
| `*`                          | `NotFoundPage`          | none                                         | "Not found", back to `/`           | yes        | no          | no       | column       | eager  |

Lazy pages are `lazy()` imports in `App.tsx`, wrapped in `PageBoundary`: the screens a customer does not need to
browse the menu and fill a cart. See [Caching](#caching).

How the shell works (`App.tsx`, with the route table in `appShell.ts`):

- `SHELL_BY_ROUTE` (`appShell.ts`) maps a path pattern to a `ShellConfig`: `topBar` (`{ title?, backTo?, tone? }` or `null`),
  `bottomNav`, `cartButton`, `cartBar`, `layout` (`'column'` or `'full'`) and `width` (`'default'` or `'wide'`).
  `getShellConfig` returns the first pattern that `matchPath` matches exactly, else `NOT_FOUND_SHELL`. Each config's
  `title` names the tab (through `documentTitle`) and is announced on arrival, before the page has loaded anything, so
  it must hold whatever the page turns out to show (`/orders/:id/success` is "Order confirmation", not "Order placed");
  a page whose state outgrows it sets `document.title` itself and restores it on the way out (`OrderSuccess`, `Order`). The section
  (`currentSection` in `lib/hosts.ts`: the host's when the three hosts are set, else the path's, and for a shared path
  (`/profile`, `/notifications`, `/login`, `/register`) the last section this tab showed, kept in sessionStorage
  `fp_section`) then decides the chrome: the cart button and cart bar only in the customer section; staff and admin get a
  Profile icon in the top bar's right slot; `bottomNav` means "this page has the section's tabs" (customer: Home / Orders /
  Profile; staff: Home / Orders / Manage-if-allowed; admin: none). No staff or admin link points at a customer path: a
  back target on one becomes the section's home. `/staff` and the Manage pages carry the staff tabs (`App.test.tsx`).
- `layout: 'full'` renders the page alone; it owns its whole layout.
- `layout: 'column'` renders `TopBar` (with `CartButton` on the right when `cartButton`), a centred `<main>`, the
  `CartBar` (only when `cartBar` and the cart is not empty) and `BottomNav`. The widths are
  `max-w-md md:max-w-lg` (default) and `max-w-md md:max-w-2xl` (wide). `<main>` gets bottom padding for the bar and
  the nav, including `env(safe-area-inset-bottom)`.
- `ScrollToTop` scrolls to the top on every path change.
- `App` calls `useAuthStore.getState().hydrate()` once on mount.
- The shell re-renders when the cart count changes (the cart bar), so it memoises the page element: an Add tap must not
  re-render the page. With `FoodCard` memoised and each group of 12 menu cards `content-visibility: auto` (groups, so
  one category of hundreds skips too; never a single card or a whole section, which WebKit could not scroll into view), each group (and each staff board group) mounting only as it nears the screen (`LazyGroup`), a
  500-item menu (`MENU_ITEMS_MAX`) loads without one long mount and answers an Add tap in
  about 60 ms on a throttled phone, as a 14-item one does (`menuRenders.test.tsx`). Each `StaffOrderCard` skips the
  same way, so a long board scrolls and polls without dropped frames.

A new route needs an entry in both the `<Routes>` list (`App.tsx`) and `SHELL_BY_ROUTE` (`appShell.ts`), or it gets the
Not found shell.

## Pages

| Page                 | Data                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Notes                                                                                                                                                                                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `StoreList.tsx`      | `useStores()`                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | the store list under the paprika hero, grouped by `area` (`groupByArea`), `StoreCard variant="compact"`; the first photo is eager, the rest lazy; one active store redirects to `/s/<slug>`; loading, empty and error-with-retry states                                                                                                          |
| `Home.tsx`           | `useStoreByRef(storeSlug)`                                                                                                                                                                                                                                                                                                                                                                                                                                                            | a store's page: paprika hero with `StoreCard`; an unknown slug shows Not found                                                                                                                                                                                                                                                                   |
| `Menu.tsx`           | `useStoreMenu(storeSlug)`                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `CategoryChips`, `PopularRail`, `FoodCard` list, `ItemDetailSheet`                                                                                                                                                                                                                                                                               |
| `Cart.tsx`           | `useMenu()` (refreshes stock limits), `cartStore`                                                                                                                                                                                                                                                                                                                                                                                                                                     | shows the Order Again notice from router state (`readReorderNotice`)                                                                                                                                                                                                                                                                             |
| `Checkout.tsx`       | `useMenu()`, `createOrder()`                                                                                                                                                                                                                                                                                                                                                                                                                                                          | navigates to success with the order in router state before emptying the cart (a reload lands on the order); while an unanswered Pay's key is kept for the cart on screen, stock flags do not stop the same-key retry                                                                                                                             |
| `OrderSuccess.tsx`   | `useOrder(id, passedOrder)`                                                                                                                                                                                                                                                                                                                                                                                                                                                           | renders the passed order at once, then polls; with nothing passed in, a neutral skeleton (no celebration) until the order loads; a 404 is an `<h1>` not-found state titled "Order not found"; a failed fetch with no checkout handoff is a neutral retryable `<h1>` error, never "Order placed!"                                                 |
| `Order.tsx`          | `useOrder(id)`, `useReorder()`                                                                                                                                                                                                                                                                                                                                                                                                                                                        | tracking page with `OrderHero`, `StatusTracker`, the timeline (`order.timeline`, or the placed moment the order itself stores) and the receipt                                                                                                                                                                                                   |
| `Display.tsx`        | `useStoreDisplay(storeSlug)`                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `/display/:storeSlug`, the counter screen: "Now serving", the store name and the READY tokens (tokens only, never names) in a grid sized for a TV, polled at `polling.staffBoardMs`; a failed poll keeps the last tokens with a "Reconnecting" mark, a first-load failure is an `ErrorState` with retry, empty is "Nothing ready yet." No shell. |
| `Orders.tsx`         | `useOrders()`, `useReorder()`                                                                                                                                                                                                                                                                                                                                                                                                                                                         | In progress / Past orders (`MemoOrderCard`; polls only while an order is not final, see [COMPONENTS.md](COMPONENTS.md)), Order Again                                                                                                                                                                                                             |
| `Profile.tsx`        | `authStore`                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | sign-out; a phone row with Change / Add, which opens `PhoneSheet`; a "Staff dashboard" row for `STAFF`, an "Admin dashboard" row for `ADMIN`; a footer "Food Pickup v0.1.0 (1a2b3c4)" from `lib/appVersion.ts`                                                                                                                                   |
| `Notifications.tsx`  | `useResource(fetchNotifications)`, `markNotificationsRead()`                                                                                                                                                                                                                                                                                                                                                                                                                          | The inbox at `/notifications` (signed in): newest first, "Load more" by `nextCursor`, read once after the first page loads, each row links to its `path`                                                                                                                                                                                         |
| `Login.tsx`          | `authStore.login`                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `AuthCard`, `useAuthRedirect`, `saveSessionDraft` (after a wrong sign-in, the typed email into the register draft)                                                                                                                                                                                                                               |
| `Register.tsx`       | `authStore.register`                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `AuthCard`, `useAuthRedirect`, `validation.ts`                                                                                                                                                                                                                                                                                                   |
| `StaffDashboard.tsx` | `useOrders({ audience: 'staff', storeId })`, `useStoreByRef()`, `commandOrder(storeId, orderId, command)`; `StaffStoresPage` (in `Manage.tsx`) is the `/staff` home (each store a card of big Orders / Manage tiles, even with one store); a brand template or an admin with no role here is sent from the board to Manage; `StaffShellNav` (restaurant selector and Board \| Manage tabs) sits in both pages' headers; the board's lazy sheets sit in `<PageBoundary scope="sheet">` | owns polling, filters and status changes; the `Staff*` components are presentational. A brand owner with no membership finds the branch through `useMyBrands` (`ownedBranch`; a template has no board). An Orders / Stock toggle (when `canSeeStock(membership)`, or for the owner) swaps the board for `StockList`                              |
| `Admin.tsx`          | `useSiteSettings()` (an `MFA_REQUIRED` error shows `SecondFactor` instead of the page), and the `Restaurants` section (`useAdminBrands()`, services `fetchAdminBrands`, `createBrand`, `createOwnerInvite`, `revokeOwnerInvite`; `e2e/onboarding.spec.ts`) above it                                                                                                                                                                                                                   | `AdminPage` + `SettingsForm`; edits every `site_settings` field from the `SETTING_FIELDS` registry (see [COMPONENTS.md#featuresadmin](COMPONENTS.md#featuresadmin))                                                                                                                                                                              |
| `NotFound.tsx`       | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |                                                                                                                                                                                                                                                                                                                                                  |

Polling intervals and the `useResource` engine are drawn in
[ARCHITECTURE.md](ARCHITECTURE.md#72-the-polling-engine-useresource).

## Stores

The auth and cart stores are zustand with the `persist` middleware (localStorage); the checkout draft persists to
sessionStorage; the version store is in memory. Every persisted store passes `storage: safeJSONStorage(...)`
(`lib/safeStorage.ts`): zustand writes inside each `set()` without a catch, so on full storage an ordinary action (the
menu's cart sync, a sign-in) threw; with it the store carries on in memory and only stops surviving a reload.

| Store                   | File                                                 | localStorage key                          | Persisted                                            | Holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------- | ---------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useAuthStore`          | `client/src/features/auth/authStore.ts`              | `fp_auth`                                 | `user`, `token`                                      | the profile and a mirror of the Supabase access token; `login`, `register`, `logout`, `hydrate`, `clearSession`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `useCartStore`          | `client/src/features/cart/cartStore.ts`              | `fp_cart` (version 4)                     | `lines`                                              | cart lines; `add`, `increment`, `decrement`, `remove`, `clear`, `fix`, `setAvailability`, `syncAvailability`; another tab's write to `fp_cart` (the `storage` event) rehydrates it, so a cart paid in one tab is empty in the others                                                                                                                                                                                                                                                                                                                                                                                         |
| `useCheckoutDraftStore` | `client/src/features/checkout/checkoutDraftStore.ts` | `fp_checkout` (sessionStorage, version 1) | `name`, `phone`, `note`, `idempotencyKey`, `keyCart` | the checkout form as typed (a refresh or Back keeps it; `null` = never touched, so the profile fills it) and one idempotency key per attempt (`ensureKey`); `reset` after the order is placed; `dropKey` only after `IDEMPOTENCY_KEY_REUSED` or `INSUFFICIENT_STOCK` (refusals past the server's replay check), kept after any other answer; `releaseCart` after `ITEM_UNAVAILABLE` (also given before the check), so the key stays but its cart's flags show; `keyCart` the cart it was last sent with; reset on every sign-in and sign-out by `authStore.ts` (always loaded), so typed data never reaches the next account |
| `useLang`               | `client/src/lib/i18n.ts`                             | `fp_lang`                                 | `lang`                                               | the staff section's language on this device, `'en'` or `'hi'`; anything unreadable reads as English; set by `LangSwitch`, read by `LangGate` and the shell. `asked` and `settled` are session counters, never saved                                                                                                                                                                                                                                                                                                                                                                                                          |
| `useVersionStore`       | `client/src/features/version/versionStore.ts`        | –                                         | nothing                                              | `outdated` (set by `services/api.ts` on a 426 `CLIENT_OUTDATED`), `markOutdated`; `OutdatedBanner` in `App.tsx` shows "New version available" with Refresh on every screen while it is set.                                                                                                                                                                                                                                                                                                                                                                                                                                  |

- supabase-js keeps the real session in localStorage under its own key (`sb-<project-ref>-auth-token`) and refreshes
  it. `authStore` subscribes to `supabase.auth.onAuthStateChange` to keep `token` in step, and `services/api.ts` reads
  the live token from supabase-js for every request.
- `authStore` also uses a third, plain (non-zustand) localStorage key, `fp_last_active`
  (`features/auth/sessionActivity.ts`): the 7-day idle sign-out timestamp, updated on login and use, cleared on
  logout. Not a store; see [PERMISSIONS.md#session-lifetime](PERMISSIONS.md#session-lifetime).
- `features/stores/savedFeatures.ts` keeps the last good per-caller café features of each store in localStorage as `fp_store_features`
  (the staff board's fallback, `useStoreFeatures`), cleared by `authStore` when a session starts or ends.
- `pages/Register.tsx` keeps name, email and phone (never the password) in sessionStorage as `fp_register`
  (`lib/sessionDraft.ts`), cleared by `authStore` when a session starts or ends.
- `features/notifications/notificationRules.ts` keeps two device-scoped localStorage keys (not stores): `fp_push_dismissed`
  (the ask card's "not now") and `fp_push_subscription` (the id to `DELETE` when push is turned off; dropped on sign-out by
  `forgetDevicePush`).
- `lib/reloadPage.ts` and `public/boot.js` share one device-scoped sessionStorage key (not a store), `fp_auto_reload`: the
  time of the last automatic reload after a failed download, so there is at most one per 30 s
  ([Network switches](#network-switches)). A time, no personal data, so a sign-out leaves it.
- Every storage key is classified in `lib/storageKeys.test.ts` (public, device, session or user-typed); a new `fp_`
  key fails the suite until it is, and the user-typed ones are proven cleared on sign-out without their page loaded.
- The cart's `migrate` fills `maxQuantity: null` for carts saved before stock limits existed.
- Count and total are derived selectors (`selectCount`, `selectTotal`), never stored.

## Services

Only these modules call `request()` from `services/api.ts`. Components and hooks call the service functions.

| File                          | Functions                                                                                                                                                                                                                                                | Endpoints                                                                                                                                                                                                                                                                                |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services/api.ts`             | `request<T>(path, { method, body, auth, signal, keepalive })`, `ApiError`                                                                                                                                                                                | base `/api`; attaches the bearer token when `auth` (default true); forwards `keepalive` to `fetch`                                                                                                                                                                                       |
| `services/auth.ts`            | `signIn`, `signOut` (supabase-js), `register`, `fetchMe`, `updateMe`                                                                                                                                                                                     | `POST /auth/register`, `GET /auth/me`, `PATCH /me`                                                                                                                                                                                                                                       |
| `services/config.ts`          | `fetchConfig`                                                                                                                                                                                                                                            | `GET /config` without a token; concurrent callers share one request                                                                                                                                                                                                                      |
| `services/clientErrors.ts`    | `sendClientErrors(reports)`, `ClientErrorReport`                                                                                                                                                                                                         | `POST /client-errors` without auth, with `keepalive` and `X-Client-Version`; failures are swallowed with no retry; see [LOGGING.md#client-error-reports](LOGGING.md#client-error-reports)                                                                                                |
| `services/orders.ts`          | `createOrder`, `fetchOrders(status?)`, `fetchOrder(id)`, `fetchStoreOrders(storeId)`, `fetchStoreOrder(storeId, id)`, `commandOrder(storeId, id, 'start' \| 'ready' \| 'cancel')`, `verifyPickup(storeId, code)`, `collectOrder(storeId, orderId, body)` | `POST /orders`, `GET /orders`, `GET /orders/:id`, `GET /stores/:storeId/orders`, `GET /stores/:storeId/orders/:orderId`, `POST /stores/:storeId/orders/:orderId/start`, `ready`, `cancel`, `POST /stores/:storeId/orders/verify-pickup`, `POST /stores/:storeId/orders/:orderId/collect` |
| `services/stores.ts`          | `fetchStores`, `fetchStoreByRef`, `fetchStoreMenu`, `fetchStoreHours`, `fetchStoreDisplay(ref, signal?)`, `prefetchForPath`; `pauseStore`, `resumeStore`, `saveStoreHours`, `createScheduleException`, `deleteScheduleException`                         | `GET /stores`, `GET /stores/:storeRef`, `GET /stores/:storeRef/menu`, `GET /stores/:storeRef/hours`, `GET /stores/:storeRef/display` (public); `POST /stores/:storeId/pause`, `/resume`, `PUT /stores/:storeId/hours`, `POST`/`DELETE /stores/:storeId/schedule-exceptions`              |
| `services/manageMenu.ts`      | `fetchManagedMenu`, `createMenuItem`, `updateMenuItem`, `archiveMenuItem`, `setAvailability` (bulk), `reorderMenu`                                                                                                                                       | `/stores/:storeId/menu-items`, `/menu-items/bulk`, `PUT /menu-items/order`                                                                                                                                                                                                               |
| `services/manageModifiers.ts` | `fetchModifierGroups`, `createModifierGroup`, `updateModifierGroup`, `archiveModifierGroup`, `setItemModifierGroups` (P3.2)                                                                                                                              |
| `services/media.ts`           | `startUpload`, `sendPhoto` (the bucket's form `POST`, straight to the bucket with no token, or the API's raw `PUT` in local mode, both with a 120 s timeout), `completeUpload`, `fetchUpload`                                                            | `/stores/:storeId/media/uploads`, `…/:uploadId/complete`, `…/:uploadId`, and the upload target's URL                                                                                                                                                                                     |
| `services/stock.ts`           | `fetchStock`, `changeStock`, `fetchStockMovements`                                                                                                                                                                                                       | `/stores/:storeId/stock`, `PATCH /menu-items/:itemId/stock`, `/stock-movements`                                                                                                                                                                                                          |
| `services/notifications.ts`   | `fetchNotifications`, `markNotificationsRead`, `registerPush`, `unregisterPush`                                                                                                                                                                          |
| `services/manageStores.ts`    | `fetchMyBrands`, `openBranch`, `fetchManagedStore`, `fetchManagedHours`, `updateStoreProfile`, `publishStore`, `unpublishStore`, `pushTemplate`                                                                                                          | `/brands/mine`, `POST /brands/:brandId/stores`, `POST /brands/:brandId/template/push`, `/stores/:storeId/manage`, `/manage/hours`, `PATCH /profile`, `POST /publish`, `/unpublish`                                                                                                       |
| `services/manage.ts`          | `fetchStoreSettings`, `updateStoreSettings`, `fetchTeam`, `createInvite`, `revokeInvite`, `removeMember`, `acceptInvite`, `acceptOwnerInvite`                                                                                                            | `/stores/:storeId/settings`, `/members`, `/invites`; `POST /me/invites/accept`, `POST /me/brand-invites/accept`                                                                                                                                                                          |
| `services/admin.ts`           | `fetchSiteSettings()`, `updateSiteSettings(changes)`                                                                                                                                                                                                     | `GET /admin/settings`, `PATCH /admin/settings`                                                                                                                                                                                                                                           |

`request()`:

- throws `ApiError(0, 'UNREACHABLE', …)` when `fetch` fails, or when the response (headers and body) takes longer
  than `REQUEST_TIMEOUT_MS` (15 s), so a stalled connection ends on `ErrorState` with Retry instead of an endless
  skeleton. An abort from the caller's own `signal` is re-thrown as the `AbortError`;
- sends `blob` as is, with its own `Content-Type`, in place of a JSON `body` (a photo's bytes), and takes `timeoutMs`
  in place of `REQUEST_TIMEOUT_MS` for a request that carries a file;
- on a non-2xx response throws `ApiError(status, code, message, details)` from the error envelope, or
  `UNREACHABLE` for a 5xx without one, or `INTERNAL` otherwise;
- on a 401 for a request that sent a token, calls `useAuthStore.getState().clearSession()`;
- logs 5xx at `error` and 4xx at `debug`, with the response's `x-request-id`.

`ApiError.isUnreachable` is true for status 0 or code `UNREACHABLE`.

`CLIENT_RELOAD_REQUIRED` is a client-only code (status 0, so also unreachable), never sent by the server: an
authenticated `request()` or `signIn` throws it when the supabase-js chunk failed to load (`loadSupabase()`
in `services/api.ts`); `signOut` then removes the stored session itself (`clearStoredSession()`), so the reload cannot
sign the user back in. `getSupabase()` retries a failed `import()` once first (Firefox and Safari fetch it again);
Chromium keeps a failed `import()` for the page's life, so there only a reload helps. The code logs "Sign-in module failed to load" once per page life. An `ErrorState` given `code` =
`CLIENT_RELOAD_REQUIRED` shows "Reload" (`window.location.reload()`) instead of its retry, including Checkout's Pay
error, which otherwise has none; errors from public loads (menu, store) keep their retry. The auth store loads
supabase-js through `loadSupabase()` as well: on app start `hydrate()` keeps the persisted session and resolves (a
network condition, not a crash report), and `login()` shows the code's message in the form. The cart, the checkout draft and its idempotency key are
persisted, so the reload loses nothing.

## Feature folders

| Folder                   | Rules and hooks                                                                                      | UI                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------ | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `features/admin`         | `settingsRules.ts`, `useSiteSettings.ts`, `useAdminBrands.ts`, `Restaurants.tsx`, `SecondFactor.tsx` | (`pages/Admin.tsx` owns the form UI directly)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `features/auth`          | `authStore.ts`, `roles.ts`, `sessionActivity.ts`, `useAuthRedirect.ts`, `validation.ts`              | `AuthCard`, `PhoneSheet`, `RequireAuth`, `RequireMembership`, `RequireRole`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `features/cart`          | `cartStore.ts`, `cartRules.ts`, `useReorder.ts`                                                      | `CartBar`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `features/checkout`      | `checkoutDraftStore.ts`, `useCheckoutQuote.ts`                                                       | (`pages/Checkout.tsx` owns the form)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `features/manage`        | `manageRules.ts`, `storeSettingsRules.ts`, `etaRules.ts`, `hoursRules.ts`                            | `ModifierGroupEditor`, `useModifierGroups`, `WeekGrid`, `ExceptionList` (`pages/Join.tsx` takes `kind?: 'team' \| 'owner'`: `owner` accepts through `acceptOwnerInvite`, adds the brand with `addOwnedBrand` and goes to `/staff`; `pages/Manage.tsx`, the picker: each owned brand's template first, its branches at every status, and "Open a branch" (`OpenBranch`; an owned brand with no branches shows "No branches yet. Set up the menu in the brand template, then open your first branch."); a manager's own stores; an admin's public list. `pages/ManageStore.tsx` owns the shell: an owner's or a manager's own store (found by slug in `/brands/mine` or the memberships, `ownStoreId`) is read through `GET /stores/:storeId/manage` at any status, so a DRAFT branch and the template are managed too; an admin reads the public store. A template shows only `TEMPLATE_TABS`; `pages/ManageProfile.tsx` is the Profile tab (name, tagline, description, and for a branch its area, address and phone; only changes are sent, field errors land on their field); the brand's owner sees `GoLive` above the tabs of a branch; `pages/ManageMenu.tsx` (the Menu tab: search, category filter, availability switch, up/down reorder, "Sold out: this category"; every write drops the saved public `menu:<slug>` and `menu:<id>` copies and reloads the list), `pages/ManageStock.tsx` (the Stock tab: the "Staff can change stock" switch over `StockList`; owner and managers only), `pages/ManageHours.tsx`, `pages/ManageSettings.tsx` and `pages/ManageTeam.tsx` are the tabs, `services/stores.ts` and `services/manage.ts` their calls; an admin, who holds neither `hours.edit` nor `settings.edit`, gets a read-only note on Hours and no Settings tab) |
| `features/notifications` | `notificationRules.ts`, `usePush.ts`                                                                 | `PushAsk`, `PushSwitch` (the worker is `public/sw.js`, served no-cache and registered only when a user opts in)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `features/menu`          | `useMenu.ts`, `modifierRules.ts`                                                                     | `CategoryChips`, `ItemDetailSheet`, `ModifierPicker`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `features/stores`        | `useStores.ts`, `useStoreMenu.ts`, `storeRules.ts`, `savedFeatures.ts`                               | `HomeHero`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `features/orders`        | `orderStatus.ts`, `useOrder.ts`, `useOrders.ts`                                                      | `OrderHero`, `OrderTimeline`, `OrderDetailSheet`, `StaffHeader`, `StaffFilters`, `StaffBoard`, `StaffOrderCard`, `useOrderAlert`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

Details of each export: [COMPONENTS.md](COMPONENTS.md#feature-rules-and-hooks).

## Layering rules

- `pages/*` compose `features/*` and `components/*`. A page owns its data hooks and passes data down.
- `components/*` are shared atoms. They may read the cart store and the rules in `features/cart/cartRules.ts` and
  `features/orders/orderStatus.ts` (for example `AddControl`, `StatusBadge`), but never call services.
- Only `services/*.ts` call `request()`. Nothing else calls `fetch` for the API.
- GETs go through `lib/useResource.ts`, wrapped by a `features/*/use*.ts` hook (`useMenu`, `useStore`, `useOrder`,
  `useOrders`). Mutations are a service call followed by `reload()` or `mutate()` on the resource.
- Business rules live in `features/cart/cartRules.ts` and `features/orders/orderStatus.ts`, not in components.
  `orderStatus.ts` is the single source of truth for status labels, colours and staff actions on the client; the
  server's `ORDER_MACHINE` (`domain/orderMachine.ts`) decides what is actually allowed.
- `lib/*` has no app knowledge except `lib/supabase.ts` (the sign-in client, loaded on demand from `supabaseClient.ts`) and `lib/useResource.ts` (which uses
  `ApiError`).
- Types for API shapes come from `types/api.ts` only.
- Logging goes through `lib/logger.ts`; `console.*` elsewhere fails lint (see [LOGGING.md](LOGGING.md)).

## Language (the staff section)

`/staff`, `/staff/:storeSlug` and `/staff/:storeSlug/manage/*` can be shown in Hindi; every other page is English. The
decision and its alternatives are [ADR-012](adr/012-staff-section-in-hindi.md).

- **Writing a text.** English text is the key: `const t = useT(); t('Mark Ready')`; a value goes in a placeholder,
  `t('Updated {ago}', { ago })`, filled in one pass so a store called "{n}" lands as typed. A text a pure rules file
  returns is marked `tr('…')` (it returns its argument) and the component shows `t(text)`. A rules function whose message
  carries a value (`validateEtaSetting`, `describeMovement`, `formatAgo`) takes an optional last `t` (default
  `interpolate`), so English callers and tests are unchanged. A key is a string literal or a `tr()`-marked value, never
  built at run time (the coverage test says so). Add its Hindi to `i18n/hi.ts` in the same change.
  A sentence whose value moves the verb or the word order is one key with a placeholder
  (`t('Collect {amount}', { amount })`), never two pieces side by side, so Hindi can reorder it. A plural is two keys
  chosen in the component (`PushSheet`).
- **Messages kept in state.** An error is kept as it came, untranslated: `errorText(err, fallback?)` (`lib/errorText.ts`)
  gives the server's sentence or the fallback, a message of the app's own is written `tr('…')`, and the screen draws it
  with `t(message)`. A message translated when it was made would keep its language through a switch, because `LangGate`
  keeps the page mounted. A message with a value keeps its key and gets the value at the draw (`t(key, { n })`).
  `coverage.test.ts` refuses a message setter given a `t()` result.
- **Where it applies.** `LangGate` wraps each staff route (a placeholder on a first visit with Hindi saved, never a flash of
  English; a switch keeps the page mounted). `App.tsx` provides the same language around the top bar, the tabs and the tab
  title on `/staff*` paths (`useEffectiveLang`). Outside them `useT()` is English: `StatusBadge`, `ErrorState`, `TimeText`,
  `Select`, `ConfirmSheet`, `TopBar` and `BottomNav` call it and read as English on every customer page. A dialog drawn
  into `document.body` is outside the page's `lang="hi"` wrapper, so it sets `lang={useLangAttr()}` on its root
  (`Sheet`, `VerifyPickup`, `ItemEditor`, `ModifierGroupEditor`, `PushSheet`).
- **The chunk.** `i18n/hi.ts` is fetched by `loadCatalog('hi')` the first time Hindi is shown; English never loads it. A
  failed fetch shows English and keeps the saved choice. Tapping a language again, the saved one included, tries again (`useLang.asked`); one fetch is shared, and every screen that shows the language re-renders when it finishes (`useLang.settled`), so the shell and a page recover together. A second failure in a row (`useLang.failures`; a load that works resets it) adds a reload button to `LangSwitch`: some
  browsers keep a failed import cached, so asking again cannot help, and the saved choice makes the reloaded page ask for
  Hindi again.
- **Left as entered or as the server wrote it.** Names (stores, brands, items, choices, people), notes, what staff type for
  customers (the outage message, a special day's label), the customer's own copy in `orderStatus.ts` (`customerTitle`,
  `customerCopy`), prices, times and dates (`en-IN`, Latin digits). A server message that is one of the fixed sentences in
  `i18n/serverMessages.ts` reads in Hindi through `t(err.message)`; any other, such as one built from an order or a count,
  reads as the server wrote it.
- **Choosing.** `LangSwitch` (the board's header; the top bar on the store list and Manage) writes `fp_lang`
  (`useLang`).
- **Type.** `index.css` removes letter-spacing under `lang="hi"` ([DESIGN.md](DESIGN.md#type)); there is no Devanagari
  webfont, the system's is used.
- **Guards.** [TESTING.md](TESTING.md#the-hindi-guards-client).

## Caching

Public, non-user data survives across visits and paints instantly; user data never does. The policy is
[CLAUDE.md](../CLAUDE.md) §2c; the server side is [API.md#caching](API.md#caching).

### `useResource({ persist: true })`

`lib/useResource.ts`'s `persist` option writes the last good response to `localStorage` under
`fp_cache:v7:<key>` (`CACHE_PREFIX = 'fp_cache:v7:'` + the resource's `key`) after every successful fetch. On the
next mount or visit with the same `key`, that cached value renders at once — `isLoading` is only true while there is
nothing at all to show — while a real fetch runs and replaces it in the background
(stale-while-revalidate). `useMenu()`, `useStores()` (key `stores`), `useStoreByRef()` (`store:<ref>`), `useStoreMenu()` (`menu:<ref>`, the slug in the URL) and `useConfig()` pass `persist: true`; `useOrder`/`useOrders` never do —
orders are user-specific and must never survive a sign-out on a shared device.

If a refresh fails while a saved copy is showing, `MenuPage`, `HomePage` and `StoreListPage` keep the saved copy and add a compact
`ErrorState` ("Showing your saved menu" + Retry) instead of hiding it; checkout re-checks stock and prices anyway.

### Network switches

A phone that moves between Wi-Fi and mobile data cuts every request in flight at once (Chromium reports
`ERR_NETWORK_CHANGED`). The app recovers without a dead end at each layer (the 2026-12-14 analysis, guarded by
`e2e/network-switch.spec.ts`, which runs on the dev server and on the built app):

- **The app's own code.** `public/boot.js` runs before it: deferred, in `<head>` ahead of the module script (the build
  moves that to the end of `<head>`, and deferred and module scripts run in document order; `scripts/ci/check-bundle.mjs`
  fails a build where it is not). If the module graph fails to download, it reloads once by itself; if that is not allowed (offline, or it already did within 30 s) or does not help, the boot frame says
  "Food Pickup didn't load" with Try again, and reloads when the browser is online again. A load still on the boot frame
  after 20 s gets the same offer while it keeps loading. The app waits for `boot.js` itself, so a `boot.js` that stalls
  would leave no script to make that offer: the boot frame in `index.html` carries its own Try again link, shown by CSS
  alone after the same 20 s, and `boot.js` hides it once it runs.
- **A lazy page's chunk.** `PageBoundary` (page scope) reloads once by itself, then shows "This page didn't load"
  (`lib/reloadPage.ts` `reloadToRecover`, the same once-per-30-s record as `boot.js`, `fp_auto_reload`).
- **Never while leaving.** WebKit cancels a page's downloads the moment a new navigation starts, which looks exactly like
  a cut download, and `beforeunload` does not reliably come first. Both recoveries wait `RECOVERY_DELAY_MS` (1.5 s, on
  the loading frame) before reloading, so a page being left is replaced first; reloading at once dragged the person back
  (the hosts e2e caught it as a goto "interrupted by another navigation"). A `beforeunload` or `pagehide` also stops the
  app's automatic reload for 30 s after it, not for the tab's life: a "Leave site?" prompt answered with Stay
  (`useLeaveWarning`) fires `beforeunload` and nothing after it. The reconnect's reload (`online`, from the failure
  message) skips the same 30 s (`isLeavingPage`): it would replace the navigation the person started.
- **A read.** `useResource` tries a first load that failed fast once more, and reloads a failed resource on `online`.
- **A write.** Pay keeps its idempotency key after a lost answer, so a retry can only return the order it may have placed
  (see the `useCheckoutDraftStore` row); other writes show their error and are retried by the person.

A render crash clears every persisted copy (`PageBoundary` calls `clearPersistedCache()`), so one malformed 200 that
was cached cannot crash every later load: Reload starts clean.

Bump `CACHE_PREFIX` (`fp_cache:v7:` → `fp_cache:v8:`, …) whenever a persisted response's shape changes (`lib/cachePrefix.test.ts` fails until you do: it pins `CACHE_PREFIX` to a hash of the persisted types in `types/api.ts`), so old code
never hands new code a shape it no longer expects. v2 (P2 PR 01): a store gained `slug`, `brand`, `area` and
`address`. v3 (P5 PR 04): a store gained `cancellationPolicy`. v4 (P6 PR 1): a store gained `etaMinutes`. v5 (P6 PR 3): the config gained `push`. v6 (P7-B PR 01): a menu group gained `uncategorised`. v7 (P7-B PR 01b): it lost it again; a blank category is the category "Others". On every page load `dropOldCacheVersions()` removes what an older prefix left behind. Reading or writing the cache never throws: private-mode or a full
quota just means no head start, not a crash.

### Photo variants

The client bundles no photos: every photo reaches the UI as a `/media/…` URL from the database `image_url` (an
upload, or a seed photo moved by `migrate:media`; [DEPLOYMENT.md](DEPLOYMENT.md#moving-the-bundled-photos-to-media)).
The worker makes a 400w and a 900w WebP of each upload ([API.md](API.md#photo-uploads)); a menu item offers both as
`imageSrcSet`, and `components/FoodPhoto.tsx` passes it as `srcSet` with a `sizes` prop that must match the photo's
real rendered width so the browser downloads the small file: the default is `112px` (menu and cart list photos),
`PopularRail` passes `188px`, `ItemDetailSheet` passes `"(min-width: 768px) 480px, 100vw"`. Without a `srcSet` only
`src` loads, so a photo known only by its widest variant's URL gets `lib/photo.ts`'s `photoSrcSet(url)`, which derives
the 400w file from the 900w one: `FoodPhoto` falls back to it (cart lines and order items carry no `imageSrcSet`), and
`StoreCard` and the menu header's cover take it (stores have no `image_variants`) (the worker wrote every width under the same content key); any other URL gets none.
`VARIANT_WIDTHS` there must equal the server's `MEDIA_VARIANTS.widths` (`lib/photo.test.ts` fails otherwise).
`LCP_IMAGE_PROPS` is in [The largest paint](#the-largest-paint).

### The largest paint

On `/` and `/menu` the LCP element is the store cover; on `/orders/:id` it is the order hero, which plays its
entrance only for a status a poll brings, never for the one the page opened on (`OrderHero`'s `entrance`; e2e "the
order page's largest paint is its hero"). The largest paint is never inside an entrance fade: Chrome skips a paint at
opacity 0 and does not count the fade, so the element is recorded only at its next repaint (the web font swap,
seconds later, or never). The cover gets `LCP_IMAGE_PROPS` (`fetchpriority="high"`), is
never inside an entrance fade (so `HomePage`, `MenuPage` and
`StoreCard` fade only what is below it), and `MenuPage` holds its food photos in a `FoodPhotoGate` until the cover is
painted, so it does not share a slow link with ten photos. `main.tsx` starts `/api/stores/:ref/menu` (on `/s/:ref/menu`) or
`/api/stores` (on `/`) before the first render (`prefetchForPath`: the next fetch takes that response, once).
supabase-js loads only when a session may exist or on the sign-in screens (`getSupabase`), keeping the entry chunk
at about 88 KB gzip. When a session may exist, `main.tsx` starts it before the first render, so a signed-in page's
first request does not wait for it after the page's own lazy chunk (e2e "supabase-js loads early …").

### Lazy routes

The screens a customer does not need to browse the menu and fill a cart are code-split in `App.tsx`: `CheckoutPage`,
`OrderSuccessPage`, `OrderPage`, `LoginPage`, `RegisterPage`, `AdminPage`, `StaffDashboardPage` and the
other staff and admin screens are `lazy()` imports (see the [route table](#routes)). `client/perf-budget.json`
`lazyPages` lists them, and `scripts/ci/check-bundle.mjs` fails a build in which one is back in the initial JS. `OrderPage` goes through
`lazyPage` (`pageChunks.ts`): the Orders list starts its download on mount, and once loaded it renders without
suspending. A plain `lazy()` page shows its fallback on every first render, even with its chunk in memory, and React 19
holds a fallback at least 300 ms: the tap into an order took 560 ms instead of 282 (`pageChunks.test.tsx`,
`e2e/prefetch.spec.ts`). `ProfilePage` stays eager: its tab is on every screen, so a lazy one cost ~300 ms per first
tap. `PageBoundary` in page scope wraps the whole `<Routes>` list and owns its loading skeleton;
an outer app scope wraps the router and shell without adding another skeleton. The boundary distinguishes a failed
chunk download from a render bug, so a lost connection and a crash get different fallback copy and reports (props
and fallback behavior: [COMPONENTS.md](COMPONENTS.md#layout-and-navigation)).

`main.tsx` installs `lib/errorReporter.ts` before startup work and rendering. `App` passes
`useConfig().clientErrors.samplePercent` to `setSamplePercent` once loaded or cached server configuration replaces
the `serverVersion: 'unknown'` fallback. The effect (`ClientErrorSampling`) sits in its own app boundary beside the
shell's, so reporting still gets configured when the shell crashes on its first render, and a config that crashes its
reader is reported and renders nothing (`PageBoundary silent`) instead of a blank page. Then `setSamplePercent` never
runs and reports stay buffered, unsent: the safe side of a 0% sample. Startup errors wait for that first server sampling value.
The reporter sends through `services/clientErrors.ts`; its limits and privacy rules live in
[LOGGING.md](LOGGING.md#client-error-reports).

## Tests

Client unit tests live next to the code as `src/**/<name>.test.ts(x)`, for example `lib/format.test.ts`,
`lib/photo.test.ts` and `lib/useResource.test.ts`. The e2e suite is `e2e/*.spec.ts` (core path in `smoke.spec.ts`; `pnpm run e2e:webkit`,
after `pnpm run e2e:install` once). See [TESTING.md](TESTING.md). `src/i18n/` holds the Hindi guards, which run with the rest.
