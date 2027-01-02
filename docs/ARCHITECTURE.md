# Architecture

How KhaNha works end to end: which piece talks to which, and what happens, step by step, in every workflow the app has today. Each section names the files that implement it, so the diagrams can be checked against the code.

- **Web app**: React 19 + Vite, in `client/`. It signs in with supabase-js and gets all its data from the API.
- **API**: Express 5, in `server/`. It verifies Supabase access tokens, holds all business rules, and reads and writes Postgres with the Supabase **secret** key.
- **Supabase**: Auth (sign-in, tokens, users), PostgREST (the REST layer supabase-js calls) and Postgres. The Postgres side holds the tables, row-level security (RLS), triggers, and the two functions that do the order transactions.

## Docs map

Repository tooling also includes `.agents/` (skill discovery entry files) and `.codex/` (runtime configuration, hooks and
role adapters). Both reuse the canonical `.claude/` resources; setup and runtime behavior are owned by
[CODEX.md](CODEX.md).

This file owns the system overview, the cross-cutting flows and the diagrams. Everything else has one owner:

| Topic                                                           | Doc                                                           |
| --------------------------------------------------------------- | ------------------------------------------------------------- |
| Endpoints, request/response shapes, error codes, limits         | [API.md](API.md)                                              |
| Tables, columns, enums, indexes, triggers, RPCs, migrations     | [SCHEMA.md](SCHEMA.md)                                        |
| Roles, route guards, ownership rules, RLS, grants               | [PERMISSIONS.md](PERMISSIONS.md)                              |
| Shared components, `lib/` hooks and utils, feature rules        | [COMPONENTS.md](COMPONENTS.md)                                |
| `client/src` layout, routes, stores, services                   | [FRONTEND_STRUCTURE.md](FRONTEND_STRUCTURE.md)                |
| `server/src` layout, request pipeline, modules, scripts         | [BACKEND_STRUCTURE.md](BACKEND_STRUCTURE.md)                  |
| Environments, env vars, migrations, seeding, builds, production | [DEPLOYMENT.md](DEPLOYMENT.md)                                |
| Log levels, request ids, redaction                              | [LOGGING.md](LOGGING.md)                                      |
| Tests                                                           | [TESTING.md](TESTING.md)                                      |
| Performance budgets                                             | `PERF_BASELINE.md` (created by perf-auditor on its first run) |

## Contents

1. [System overview](#1-system-overview)
2. [Environments and configuration](#2-environments-and-configuration)
3. [Authentication](#3-authentication)
4. [Browsing the store and menu](#4-browsing-the-store-and-menu)
5. [Cart](#5-cart)
6. [Checkout and placing an order](#6-checkout-and-placing-an-order)
7. [Customer order tracking, history and Order Again](#7-customer-order-tracking-history-and-order-again)
8. [Staff dashboard and order status changes](#8-staff-dashboard-and-order-status-changes)
9. [Server request pipeline and error handling](#9-server-request-pipeline-and-error-handling)
10. [Data model](#10-data-model)
11. [Access control](#11-access-control)
12. [Operations](#12-operations)

---

## 1. System overview

```mermaid
flowchart LR
  subgraph Browser["Browser: React SPA (client/)"]
    UI["Pages and components"]
    AuthStore["authStore (zustand)<br/>persisted as khanha_auth"]
    CartStore["cartStore (zustand)<br/>persisted as khanha_cart"]
    SBJS["supabase-js<br/>(publishable key)<br/>session in localStorage"]
    ApiClient["services/api.ts<br/>fetch wrapper"]
  end

  Vite["Vite dev server :5173<br/>proxies /api"]

  subgraph API["Express API :8000 (server/)"]
    Routes["routes → middleware<br/>(requireAuth, requireStore, validate)"]
    Services["controllers → services<br/>(auth, store, menu, order, payment)"]
    Admin["supabaseAdmin<br/>(secret key = service_role)"]
    Verify["@supabase/server<br/>verifyCredentials"]
  end

  subgraph Worker["Worker :8001 health (server/src/worker.ts)"]
    Runner["runQueue per handler<br/>(notify, media, payments)"]
  end

  subgraph Reconciler["Reconciler :8002 health (server/src/reconciler.ts)"]
    ReconRunner["runQueue over q_reconciliation<br/>(sweeps, nightly settlement match)"]
    Gateway["payment provider<br/>(gatewayFor)"]
  end

  subgraph Supabase["Supabase project (local / staging / production)"]
    GoTrue["Auth (GoTrue)<br/>/auth/v1"]
    JWKS["JWKS<br/>/auth/v1/.well-known/jwks.json"]
    PostgREST["PostgREST<br/>/rest/v1"]
    PG[("Postgres<br/>tables + RLS<br/>triggers<br/>create_checkout()<br/>confirm_payment()<br/>update_order_status()")]
  end

  UI --> AuthStore
  UI --> CartStore
  AuthStore --> SBJS
  UI --> ApiClient
  ApiClient -->|"reads access token"| SBJS
  SBJS -->|"sign in, refresh, sign out"| GoTrue
  ApiClient -->|"/api/* + Bearer token"| Vite
  Vite -->|"proxy"| Routes
  Routes --> Verify
  Verify -->|"fetch + cache signing keys"| JWKS
  Routes --> Services
  Services --> Admin
  Admin -->|"auth.admin.createUser"| GoTrue
  Admin -->|"select / rpc"| PostgREST
  PostgREST --> PG
  GoTrue -->|"auth.users + trigger"| PG
  Runner -->|"queue_read / delete / retry (pgmq)"| PostgREST
  ReconRunner -->|"queue_read, confirm / settle / record (rpc)"| PostgREST
  ReconRunner -->|"status, refunds, settlement report"| Gateway
  SBJS -.->|"publishable key: permission denied on every table"| PostgREST
```

The browser talks to Supabase **only** to sign in, refresh its token and sign out. All data goes through the API. The publishable key shipped in the bundle cannot read or write any table (see [Access control](#11-access-control)).

Three processes run from the same image ([ADR-005](adr/005-modular-monolith-three-processes.md)): the API, the worker and the reconciler. The worker reads the pgmq queues in Postgres and has no HTTP surface but `GET /health` ([JOBS.md](JOBS.md#the-worker-process)). The reconciler is the same runner over `q_reconciliation` alone: every ten minutes it heals payments and refunds a lost signal left behind, and nightly it matches the provider's settlement report ([JOBS.md](JOBS.md#the-reconciler), [PAYMENTS.md](PAYMENTS.md#reconciliation)).

The API logs every request with pino. Each request gets an id, echoed in the `x-request-id` response header, and every log line inside the request carries it; the client logs that id when a call fails. See [LOGGING.md](LOGGING.md).

Three records, three purposes, three retentions, joined by that request id:

| Record          | Answers                                          | Written by                                      | Kept                                                      |
| --------------- | ------------------------------------------------ | ----------------------------------------------- | --------------------------------------------------------- |
| logs (pino)     | what the process did, for debugging              | the API and the worker                          | the host's log retention                                  |
| `domain_events` | what happened, for the jobs that react to it     | transition functions (`emit_event`)             | 30 days ([JOBS.md](JOBS.md))                              |
| `audit_log`     | who changed what, for people (support, disputes) | `audit_row_change()` triggers on audited tables | 13 months, append-only ([SCHEMA.md](SCHEMA.md#audit_log)) |

---

## 2. Environments and configuration

```mermaid
flowchart TB
  subgraph Local["local"]
    LDocker["Docker stack<br/>pnpm run db:start<br/>http://127.0.0.1:54321"]
  end
  subgraph Staging["staging"]
    SProj["Supabase project<br/>xkddnlxeeizaqpefhqlv"]
  end
  subgraph Production["production"]
    PProj["Supabase project<br/>PRODUCTION_REF in scripts/db-push.sh"]
  end

  Migrations[["server/supabase/migrations/*.sql"]]
  Migrations -->|"db:reset (rebuild)"| LDocker
  Migrations -->|"db:push:staging"| SProj
  Migrations -->|"deploy-production, after the approval<br/>(scripts/ci/deploy-migrate.sh)"| PProj

  ServerEnv["server/.env<br/>APP_ENV + SUPABASE_URL + SUPABASE_SECRET_KEY"]
  ClientEnv["client/.env.development / .env.staging / .env.production<br/>VITE_SUPABASE_URL + VITE_SUPABASE_PUBLISHABLE_KEY"]

  ServerEnv -. "APP_ENV=local" .-> LDocker
  ServerEnv -. "APP_ENV=staging" .-> SProj
  ServerEnv -. "APP_ENV=production (host env vars)" .-> PProj
  ClientEnv -. "vite --mode development" .-> LDocker
  ClientEnv -. "vite --mode staging" .-> SProj
  ClientEnv -. "vite build (production mode)" .-> PProj
```

The rule that ties it together: **the API and the web app must point at the same project.** Tokens are signed per project, so a token from staging fails verification in an API pointed at local, and the result is "Your session has expired. Please sign in again." `start.sh` enforces this by reading `APP_ENV` and starting Vite in the matching mode.

Config is validated at startup ([server/src/utils/env.ts](../server/src/utils/env.ts)): the process exits with a list of problems if `APP_ENV`, `SUPABASE_URL` or `SUPABASE_SECRET_KEY` is missing or malformed. The client refuses to start or build without its two Supabase variables ([client/vite.config.ts](../client/vite.config.ts)). Every variable, the push flow and production setup are in [DEPLOYMENT.md](DEPLOYMENT.md).

---

## 3. Authentication

Supabase Auth owns identities and passwords. The API owns the **role**, stored in `profiles.role`, which only the secret key can change. Code: [client/src/features/auth/authStore.ts](../client/src/features/auth/authStore.ts), [client/src/services/auth.ts](../client/src/services/auth.ts), [server/src/middleware/auth.ts](../server/src/middleware/auth.ts), [server/src/services/auth.service.ts](../server/src/services/auth.service.ts).

### 3.1 App start and session restore

```mermaid
sequenceDiagram
  autonumber
  participant App as App.tsx
  participant Store as authStore
  participant LS as localStorage
  participant SB as supabase-js
  participant Auth as Supabase Auth
  participant API as Express API
  participant DB as Postgres

  App->>Store: module load
  Store->>LS: rehydrate khanha_auth (user, token), synchronous
  Note over Store: Route guards can render straight away from the persisted token
  SB->>LS: load session sb-ref-auth-token
  Store->>SB: onAuthStateChange(listener)
  SB-->>Store: INITIAL_SESSION (session or null)
  alt no Supabase session (never signed in, signed out, or pre-Supabase login)
    Store->>Store: user = null, token = null
  else session present
    Store->>Store: token = session.access_token
  end
  App->>Store: useEffect → hydrate()
  Store->>SB: auth.getSession()
  opt access token expired
    SB->>Auth: POST /auth/v1/token?grant_type=refresh_token
    Auth-->>SB: new access + refresh token
  end
  alt no session
    Store->>Store: user = null, token = null
  else session
    Store->>LS: readLastActive() (khanha_last_active)
    alt idle more than 7 days (SESSION_IDLE_TTL_MS)
      Store->>Store: clearSession(): signOut(local), clear khanha_last_active
      Note over Store: no GET /api/auth/me call — the device is treated as signed out
    else within 7 days, or no khanha_last_active record yet
      Store->>LS: markActive(): khanha_last_active = now
      Store->>API: GET /api/auth/me (Bearer access token)
      API->>DB: profiles where id = sub
      alt 200
        API-->>Store: { user }
        Store->>Store: user = profile
      else 401 (account deleted or token rejected)
        API-->>Store: 401
        Store->>SB: signOut(local)
        Store->>Store: user = null, token = null
      else network or 5xx
        Note over Store: keep the persisted session so the app stays usable offline
      end
    end
  end
```

A tab coming back from hidden re-runs the same idle check (`document.addEventListener('visibilitychange', ...)` in
`authStore.ts`), so a device left in the background past its week is signed out the moment it is looked at again. See
[PERMISSIONS.md#session-lifetime](PERMISSIONS.md#session-lifetime).

### 3.2 Registration

```mermaid
sequenceDiagram
  autonumber
  actor U as Customer
  participant Page as Register page
  participant Store as authStore
  participant API as Express API
  participant Auth as Supabase Auth (admin)
  participant DB as Postgres
  participant SB as supabase-js

  U->>Page: name, email, phone, password
  Page->>Page: client validation (name 2-60, email, phone 10-15 digits, password 6-72)
  Page->>Store: register(input)
  Store->>API: POST /api/auth/register (no token)
  API->>API: validate(registerSchema)<br/>strip NUL bytes, trim, lowercase email, normalise phone
  API->>Auth: auth.admin.createUser(email, password, email_confirm = true, user_metadata name + phone)
  alt email already registered
    Auth-->>API: email_exists
    API-->>Page: 409 EMAIL_TAKEN
  else invalid email or weak password
    Auth-->>API: email_address_invalid / weak_password
    API-->>Page: 400 VALIDATION_ERROR
  else created
    Auth->>DB: insert auth.users
    DB->>DB: trigger on_auth_user_created → handle_new_user()<br/>insert profiles (role CUSTOMER, name, phone)
    Auth-->>API: user
    API->>DB: select profiles where id = user.id
    API-->>Store: 201 { user }
    Store->>Store: login(email, password), see 3.3
    Store-->>Page: user
    Page->>U: redirect: a same-site ?next, else roles.homeFor(user)
  end
```

The account is created already confirmed and no email is sent, so the customer can order straight away. Direct sign-ups with the publishable key (`supabase.auth.signUp`) would skip the API's validation, so every new user but Google's is refused by the `before_user_created` hook (`hook_before_user_created`); sign-up itself is on so that Google can create an account (locally in `server/supabase/config.toml`, and a required step on hosted projects, [DEPLOYMENT.md](DEPLOYMENT.md#production-first-time-setup)). Proving the email (an emailed code or Google) is separate and recorded on the profile: [PERMISSIONS.md](PERMISSIONS.md#email-proof). The trigger also keeps the profile's name and phone inside the API's bounds for any account, however it was made ([SCHEMA.md](SCHEMA.md#profile_name-and-profile_phone)).

### 3.3 Sign-in

```mermaid
sequenceDiagram
  autonumber
  actor U as Customer or staff
  participant Page as Login page
  participant Store as authStore
  participant SB as supabase-js
  participant Auth as Supabase Auth
  participant API as Express API
  participant DB as Postgres

  U->>Page: email + password
  Page->>Store: login(email, password)
  Store->>SB: auth.signInWithPassword
  SB->>Auth: POST /auth/v1/token?grant_type=password
  alt wrong email or password
    Auth-->>SB: 400 invalid_credentials
    SB-->>Page: ApiError 401 "Incorrect email or password."
  else too many attempts
    Auth-->>SB: 429 over_request_rate_limit
    SB-->>Page: ApiError "Too many attempts..."
  else network failure
    SB-->>Page: ApiError UNREACHABLE
  else success
    Auth-->>SB: session (1 hour access token + refresh token)
    SB->>SB: save session to localStorage
    SB-->>Store: SIGNED_IN event → token mirrored
    Store->>API: GET /api/auth/me
    API->>DB: select profiles (id, role, ...)
    alt profile loaded
      API-->>Store: { user }
      Store->>Store: set user + token
      Store-->>Page: user
      Page->>U: a same-site ?next, else roles.homeFor(user)
    else profile could not be loaded
      Store->>Store: clearSession() so no half-signed-in state remains
      Store-->>Page: error message
    end
  end
```

### 3.3b Forgot password

A code, not a link (P15 PR 02): it works when the email is read on another device, and a mail scanner opening links
cannot spend it. Supabase Auth makes, sends, expires and checks the code; the API is not involved. The code is used on
a supabase-js client of its own whose session lives in memory (`isolatedSupabase`), so the password is set on the
account the code proved even if another tab signs in meanwhile, and the code never signs this device in. Three steps
(the user, 22 December 2026): the email, then the code alone, proved before anything else is asked, then the new
password, which can be tried again on the proved code if Supabase refuses it. The page is open to a signed-in person
too: the "your password was changed" email links to it.

```mermaid
sequenceDiagram
  autonumber
  actor U as Customer or staff
  participant Page as ForgotPassword.tsx
  participant Iso as Reset client (in memory)
  participant Auth as Supabase Auth
  U->>Page: email (handed over from Login)
  Page->>Auth: resetPasswordForEmail(email)
  Auth-->>U: the recovery email with a 6-digit code (sent or not, the page says the same)
  U->>Page: the code ("Verify code")
  Page->>Iso: verifyResetCode: verifyOtp(email, code, type recovery)
  Iso->>Auth: verify
  alt wrong or expired code
    Auth-->>Page: otp_expired, shown on the code field (no password asked yet)
  else code accepted
    Page-->>U: "Choose a new password"
    U->>Page: new password
    Iso->>Auth: updateUser(password), which ends every other session
    alt password refused (same as before, weak, an authenticator needed)
      Auth-->>Page: the reason, on the page; another password is tried on the same proved code
    else password set
      Iso->>Auth: signOut(local): the code's session ends
      Page->>Page: authStore.login(email, password), see 3.3, then ?next
      Note over Page: if that sign-in fails, "Sign in" retries it alone: the code is spent
    end
    Note over Page,Iso: leaving the page or starting again ends the proved code's session (end())
  end
```

### 3.4 An authenticated API call

Every call to a protected route follows this path, on the client and then on the server.

```mermaid
sequenceDiagram
  autonumber
  participant C as services/api.ts request()
  participant SB as supabase-js
  participant Auth as Supabase Auth
  participant MW as requireAuth
  participant V as @supabase/server
  participant J as JWKS endpoint
  participant DB as Postgres
  participant H as route handler

  C->>SB: auth.getSession()
  opt access token expired
    SB->>Auth: refresh_token grant
  end
  SB-->>C: access_token
  C->>MW: fetch /api/... with Authorization: Bearer token
  MW->>MW: readBearerToken()
  alt no token
    MW-->>C: 401 UNAUTHORIZED "Please sign in to continue."
  end
  MW->>V: verifyCredentials(token, auth user, audience authenticated)
  V->>J: fetch signing keys (first call, then cached in memory)
  alt JWKS unreachable or misconfigured
    V-->>MW: AuthError 5xx
    MW-->>C: 500 INTERNAL (server problem, not the caller's)
  else bad signature, expired, other project, not a user token
    V-->>MW: AuthError 401
    MW-->>C: 401 "Your session has expired. Please sign in again."
  else valid
    V-->>MW: userClaims.id
    MW->>DB: select id, role from profiles where id = sub
    alt no profile (account deleted)
      MW-->>C: 401 "That account no longer exists..."
    else found
      opt session not checked by this process in the last 5 min
        MW->>DB: touch_session(session_id, user, SESSION_IDLE_DAYS)
      end
      alt idle longer than SESSION_IDLE_DAYS, or the session is gone from auth.sessions
        MW->>Auth: auth.admin.signOut(token, local) (revokes the refresh token; once per 5 min, replays answered from memory)
        MW-->>C: 401 "Your session has expired. Please sign in again."
      else active, or the check failed (fail-open)
        MW->>H: req.user = { id, role }, next()
        H-->>C: 2xx JSON
      end
    end
  end
  opt response is 401 and a token was sent
    C->>C: authStore.clearSession() → signOut(local)
    Note over C: RequireAuth now redirects to /login?next=...
  end
```

The role is read from `profiles` on every request, so promoting or demoting staff takes effect on the next request, without anyone signing in again.

### 3.5 Token refresh and sign-out

```mermaid
sequenceDiagram
  autonumber
  participant SB as supabase-js
  participant Auth as Supabase Auth
  participant Store as authStore
  participant UI as Profile / Staff header

  loop while a tab is open (autoRefreshToken)
    SB->>Auth: refresh shortly before the 1-hour expiry
    Auth-->>SB: new session
    SB-->>Store: TOKEN_REFRESHED → token updated
  end

  UI->>Store: logout()
  Store->>Store: user = null, token = null (UI updates at once)
  Store->>SB: signOut(scope local)
  SB->>Auth: POST /auth/v1/logout?scope=local (revokes this session's refresh token)
  SB->>SB: remove session from localStorage
  SB-->>Store: SIGNED_OUT (already cleared)
  UI->>UI: navigate to / (customer) or /login (staff)
  Note over SB,Store: A sign-out in another tab fires SIGNED_OUT here too, clearing this tab
```

### 3.6 Route guards

```mermaid
flowchart TD
  Nav["Navigate to a route"] --> Which{"Route"}
  Which -->|"/ , /s/:storeSlug, /s/:storeSlug/menu, /cart, /profile, /login, /register"| Open["Render (public)"]
  Which -->|"/checkout, /orders, /orders/:id"| RA{"RequireAuth:<br/>token in authStore?"}
  RA -->|"no"| ToLogin["Redirect /login?next=current path"]
  RA -->|"yes"| Render["Render page<br/>(API still verifies the token)"]
  Which -->|"/staff"| RS{"RequireRole role=STAFF:<br/>token?"}
  RS -->|"no"| ToLogin
  RS -->|"yes"| RoleS{"user.role = STAFF?"}
  RoleS -->|"no"| Home["Redirect /"]
  RoleS -->|"yes"| Board["Staff dashboard"]
  Which -->|"/admin"| RAd{"RequireRole role=ADMIN:<br/>token?"}
  RAd -->|"no"| ToLogin
  RAd -->|"yes"| RoleA{"user.role = ADMIN?"}
  RoleA -->|"no"| NotFound["Not-found page, no redirect<br/>(a redirect to / loops on the admin host)"]
  RoleA -->|"yes"| AdminPage["Admin console /admin/* (AdminPage):<br/>second-factor gate once, a lazy page per section"]
  ToLogin --> LoginDone["After sign-in: roles.homeFor(role)<br/>(STAFF → /staff, ADMIN → /admin),<br/>else the ?next path if it is same-site, else /"]
```

The guards only improve the UX. The API enforces the same rules with `requireAuth`, `requireStore(capability)` and
`requireAdmin`.

---

## 4. Browsing the store and menu

Code: [client/src/features/stores/useStores.ts](../client/src/features/stores/useStores.ts), [client/src/features/menu/useMenu.ts](../client/src/features/menu/useMenu.ts), [server/src/services/store.service.ts](../server/src/services/store.service.ts), [server/src/services/menu.service.ts](../server/src/services/menu.service.ts).

```mermaid
sequenceDiagram
  autonumber
  actor U as Visitor
  participant Home as Home page
  participant Menu as Menu / Cart / Checkout page
  participant Cart as cartStore
  participant API as Express API
  participant DB as Postgres

  U->>Home: open /
  Home->>API: GET /api/stores (no token)
  API->>DB: ACTIVE stores with their brand (listStores)
  API-->>Home: { stores } each with its open state (none yet: an empty list)

  U->>Menu: View Menu of one store
  Menu->>API: GET /api/stores/:storeRef/menu (no token), loaded once per visit
  API->>DB: resolve :storeRef (slug or id; unknown: 404)
  API->>DB: menu_items where store_id order by sort_order
  API->>API: toMenuItemDto: isAvailable = is_available AND (stock null OR stock > 0)<br/>popular = is_popular items<br/>categories grouped by first appearance
  API-->>Menu: { store, popular, categories }
  Menu->>Cart: syncAvailability(items)
  Note over Cart: each cart line's maxQuantity is refreshed from the live menu<br/>(prices, names and photos are never changed)
  Menu->>U: cards with Only N left (N ≤ 5), Sold out, Unavailable
```

The menu is public and is not polled. The Cart and Checkout pages load it again on arrival, so stock limits are fresh right before paying.

---

### 4.4 The open state

`domain/schedule.ts` (`openState`, pure) turns a store row, its weekly hours, its exceptions, `last_order_minutes_before_close`
and the clock into `{ state, nextChangeAt, label }`; `schedule.service` loads the schedule (cached `store_hours:<id>`)
and the store reads, the menu and `createCheckout` call it. Intervals belong to the local date they start on, so a
past-midnight interval still counts the next morning. `getSchedules` reads exceptions only from the UTC date two days
back, since an earlier one can never matter (at UTC-12 the previous local day, whose overnight exception still runs
into today, can be that date).

```mermaid
flowchart TD
  Row["stores row + schedule"] --> Status{"status ACTIVE?"}
  Status -->|"no"| Off["UNAVAILABLE"]
  Status -->|"yes"| Pause{"paused? (P2.5)"}
  Pause -->|"yes"| Paused["PAUSED"]
  Pause -->|"no"| Manual{"is_open?"}
  Manual -->|"no"| Closed0["CLOSED"]
  Manual -->|"yes"| Day["a CLOSED exception empties the day, SPECIAL_HOURS replace the week,<br/>else the weekly intervals; no weekly rows = open all day"]
  Day --> In{"inside an interval,<br/>before the last-order cutoff?"}
  In -->|"no"| Closed["CLOSED, nextChangeAt = next opening"]
  In -->|"yes"| Soon{"within CLOSING_SOON_MINUTES of the cutoff?"}
  Soon -->|"yes"| CS["CLOSING_SOON, nextChangeAt = last order"]
  Soon -->|"no"| Open["OPEN, nextChangeAt = last order"]
```

`createCheckout` refuses with `STORE_CLOSED` (naming `nextChangeAt`) unless the state is `OPEN` or `CLOSING_SOON`.

### Discovery (P12)

The home page's search, "Near you" and My restaurants are worked out on the device from the one public store list
([ADR-014](adr/014-discovery-ranked-on-the-device.md)). Each `GET /api/stores` row carries `tags`, a `location` (four
decimals) and a `popularity` bucket (0–3); `storeRules.ts` filters (`searchStores`) and ranks (`rankStores`, weights
and radius from `/api/config`'s `discovery`) with no request. The position is asked for on a tap
(`useGeolocation`), kept in memory for the visit (`positionStore`) and never sent, stored or logged. My restaurants
is a per-person read of store ids (`GET /api/me/favourite-stores`, never cached); `homeSections` draws each store
once: My restaurants, then Near you, then the rest by area.

## 5. Cart

The cart lives only in the browser (`khanha_cart` in localStorage) and holds no server state. Code: [client/src/features/cart/cartStore.ts](../client/src/features/cart/cartStore.ts), [client/src/features/cart/cartRules.ts](../client/src/features/cart/cartRules.ts).

### 5.1 Adding and changing quantities

```mermaid
flowchart TD
  Add["add(item, qty)"] --> Avail["maxQuantity = item.isAvailable ? item.stockQuantity : 0<br/>(null = not tracked)"]
  Avail --> Limit["limit = min(10, maxQuantity or 10)"]
  Limit --> Zero{"limit ≤ 0?"}
  Zero -->|"yes"| NoOp["Ignore: sold out / unavailable"]
  Zero -->|"no"| Exists{"Line already in cart?"}
  Exists -->|"no"| NewLine["Append line: name, unitPrice, imageUrl,<br/>quantity = min(limit, qty), maxQuantity"]
  Exists -->|"yes"| Over{"existing quantity ≥ limit?"}
  Over -->|"yes"| Keep["Leave as is (the cart flags it)"]
  Over -->|"no"| TopUp["quantity = min(limit, existing + qty)"]

  Inc["increment(id)"] --> AtLimit{"quantity ≥ lineLimit?"}
  AtLimit -->|"yes"| Shake["No change: stepper shakes,<br/>caption Only N available / Max 10 per order"]
  AtLimit -->|"no"| Plus["quantity + 1"]
  Dec["decrement(id)"] --> One{"quantity ≤ 1?"}
  One -->|"yes"| Remove["Remove line"]
  One -->|"no"| Minus["quantity - 1"]
```

Count and total are always derived (`selectCount`, `selectTotal`) and never stored. The prices shown are the ones captured when the item was added. Checkout sends each line's shown price as `expectedUnitPrice`; the server re-prices every line from the database and refuses the order (409 `PRICE_CHANGED`) when a shown price is no longer the menu's, so a cart older than a price change is never charged a price it did not show.

### 5.2 A cart line going stale

```mermaid
stateDiagram-v2
  [*] --> OK: added within limit
  OK --> OverLimit: menu reload or checkout refusal says fewer are left
  OK --> SoldOut: stock hit 0, switched off, or item removed from the menu
  OverLimit --> OK: Fix trims quantity to what is left
  OverLimit --> OK: customer lowers the quantity
  SoldOut --> [*]: Fix or Remove deletes the line
  OverLimit --> SoldOut: stock runs out meanwhile
  OK --> [*]: removed, cleared, or ordered
```

`lineProblem()` computes these states from `quantity` and `maxQuantity`. A flagged line gets a paprika ring and a label, and it blocks the Pay button with a sentence that names the item.

---

## 6. Checkout and placing an order

Code: [client/src/pages/Checkout.tsx](../client/src/pages/Checkout.tsx), [client/src/features/checkout/](../client/src/features/checkout/), [server/src/schemas/order.schema.ts](../server/src/schemas/order.schema.ts), [server/src/services/checkout.service.ts](../server/src/services/checkout.service.ts), [server/src/services/payment.service.ts](../server/src/services/payment.service.ts), and `create_checkout` and `confirm_payment` in [the migrations](../server/supabase/migrations/) ([SCHEMA.md](SCHEMA.md#create_checkout)).

Every order is made in three steps (P5): **checkout** holds the stock and starts a payment (`POST /api/checkout`), the
customer **pays** at the provider's page, then the server **confirms** the payment (`POST /api/orders/:id/payment/confirm`,
or the provider's webhook) and only then is the order placed. `POST /api/orders` and `place_order` are gone. Production
runs `PAYMENT_PROVIDER=none` and refuses a checkout until go-live ([PAYMENTS.md](PAYMENTS.md)). Until the next PR, a staff
cancel of a paid order requests no refund and collecting a paid order posts no settlement: `ledger_integrity()` flags
such orders ([PAYMENTS.md](PAYMENTS.md#the-ledger)).

### 6.1 End to end

```mermaid
sequenceDiagram
  autonumber
  actor U as Customer
  participant CO as Checkout page
  participant Cart as cartStore
  participant API as Express API
  participant Svc as checkout.service
  participant DB as Postgres

  U->>CO: Proceed to Checkout (RequireAuth: signed in)
  CO->>API: GET /api/stores/:storeRef/menu (refresh stock limits)
  API-->>CO: menu
  CO->>Cart: syncAvailability
  alt some line is flagged
    CO->>U: Pay blocked, error names the item, Fix cart / Back to cart
  end
  U->>CO: Pay (name, optional phone, optional note)
  CO->>CO: validate name, phone, note; key from checkoutKeyStore (khanha_checkout_key)
  CO->>API: POST /api/checkout { items, customerName, customerPhone, note, idempotencyKey, policyVersion, storeId }
  API->>API: requireAuth (3.4), writeLimiter
  API->>API: validate(createCheckoutSchema)<br/>1-30 lines, quantity ≥ 1 whole number,<br/>duplicate items merged, unknown keys such as price dropped
  API->>Svc: createCheckout(user, input)
  Svc->>Svc: paymentGateway(): PAYMENTS_NOT_ENABLED under none
  par one round trip: the reads do not depend on each other
    Svc->>DB: the checkout this idempotency key already started, if any
  and
    Svc->>DB: stores limit 1
  and
    Svc->>DB: profiles.name for this user (when customerName is not sent)
  and
    Svc->>DB: menu_items where id in (ids that are UUIDs)
  end
  alt the key already started a checkout
    Svc-->>CO: 201 that checkout and a session again (409 IDEMPOTENCY_KEY_REUSED if the request differs)
  else store is closed or paused
    Svc-->>CO: 400 STORE_CLOSED / 409 STORE_PAUSED
  end
  Svc->>Svc: priceLines(): per line, in cart order
  alt item missing / unavailable / quantity over the cap / expectedUnitPrice ≠ the current price
    Svc-->>CO: 400 ITEM_NOT_FOUND, ITEM_UNAVAILABLE, VALIDATION_ERROR or 409 PRICE_CHANGED (nothing held)
  end
  Svc->>DB: rpc create_checkout(user, store, name, lines + charged unit_price_paise, policy version, hold seconds), one transaction (6.2)
  alt refused
    DB-->>Svc: raise INSUFFICIENT_STOCK, PRICE_CHANGED, POLICY_CHANGED, STORE_CLOSED...
    Svc-->>CO: the matching 4xx (nothing held)
  else held: the order is PENDING_PAYMENT
    DB-->>Svc: order id
    Svc->>Svc: gateway.createOrder(...), outside any transaction
    Svc->>DB: rpc attach_payment
    Svc-->>CO: 201 { order, payment: { provider, session.url, expiresAt } }
    CO->>U: leavePage(session.url): the provider's page (the cart stays)
  end
```

### 6.2 Paying and confirming

The customer pays at the provider's page, which returns to `/orders/:id`. The order page shows `PaymentStep`, which asks
the server; the provider's webhook may arrive first, or instead. Whichever comes first, `confirm_payment` acts once.

```mermaid
sequenceDiagram
  autonumber
  actor U as Customer
  participant GW as Provider's page
  participant OP as Order page (PaymentStep)
  participant API as Express API
  participant W as Worker (paymentsHandler)
  participant DB as Postgres

  U->>GW: pay
  par the return
    GW->>OP: redirect to /orders/:id
    OP->>API: POST /api/orders/:id/payment/confirm
    API->>GW: getOrderStatus (server to server, the payment's own provider)
    alt paid
      API->>DB: rpc confirm_payment: PAID, commission and promise set, PAYMENT_CONFIRMED posted, pickup token, order.placed
      API-->>OP: 200 { order } PLACED
      OP->>OP: useSettleCheckout: clear cart, key and draft
    else failed
      API-->>OP: 200 { order } still PENDING_PAYMENT, payment FAILED: Try again / Cancel
    else pending
      API-->>OP: 409 PAYMENT_NOT_COMPLETED: Try again / Cancel
    end
  and the webhook
    GW->>API: POST /api/webhooks/:provider (raw body, signed)
    API->>DB: record_payment_event (once) + payment.webhook_received
    API-->>GW: 200 { received: true }
    DB-->>W: q_payments
    W->>GW: getOrderStatus again (the event is never trusted)
    W->>DB: rpc confirm_payment (a second call changes nothing)
  end
```

A payment that lands after the hold ended retakes the stock all-or-none; when it cannot, the order is `REJECTED` and the
whole total is refunded (`LATE_PAYMENT`). Refunds run through `request_refund` and the worker
([PAYMENTS.md](PAYMENTS.md#refunds)).

### 6.3 Inside `create_checkout`

One function call is one Postgres transaction. Any `raise` rolls back every stock decrement and insert made before it. (It was `place_order`'s body, moved; `place_order` is dropped.)

```mermaid
flowchart TD
  Start(["create_checkout(p_user_id, p_store_id, p_customer_name,<br/>p_lines, p_hold_seconds, p_policy_version, ...)"]) --> Open{"stores.is_open, read FOR SHARE?"}
  Open -->|"no"| RaiseClosed["RAISE 'STORE_CLOSED'<br/>detail = { storeId }"]
  Open -->|"yes"| Loop["For each line, ordered by menu_item_id<br/>(same lock order for concurrent orders, avoiding deadlocks)"]
  Loop --> Dec["UPDATE menu_items SET stock_quantity = stock_quantity - qty<br/>WHERE id = line AND stock_quantity ≥ qty"]
  Dec --> Found{"Row updated?"}
  Found -->|"yes"| Next{"More lines?"}
  Found -->|"no"| Look["SELECT stock_quantity for that id"]
  Look --> Why{"Row exists with stock NULL?"}
  Why -->|"yes: not stock-tracked"| Next
  Why -->|"no: too few left, or item gone"| Raise["RAISE 'INSUFFICIENT_STOCK'<br/>detail = { menuItemId, name, available }<br/>→ whole transaction rolled back"]
  Next -->|"yes"| Loop
  Next -->|"no"| Read["read each line's menu_items row once (its price_paise, never p_lines')"]
  Read --> Avail{"Every line's item is_available?"}
  Avail -->|"no: switched off after the API's check"| RaiseOff["RAISE 'ITEM_UNAVAILABLE'<br/>detail = { menuItemId, name, available: 0 }<br/>→ whole transaction rolled back"]
  Avail -->|"yes"| Same{"Every line sent a unit_price_paise<br/>equal to that price_paise?"}
  Same -->|"no, or one missing"| RaisePrice["RAISE 'PRICE_CHANGED'<br/>detail = { menuItemId, name, price }<br/>→ whole transaction rolled back"]
  Same -->|"yes"| InsOrder["INSERT orders: store_name snapshot,<br/>total_paise = Σ price_paise × quantity,<br/>status PENDING_PAYMENT, payment_status PENDING,<br/>hold_expires_at = now() + p_hold_seconds,<br/>policy snapshot (POLICY_CHANGED if not the active version),<br/>order_number from identity (starts at 1001)"]
  InsOrder --> InsItems["INSERT order_items with line_number = cart position,<br/>snapshot name + unit_price_paise + image_url + category,<br/>line_total_paise"]
  InsItems --> Ret(["RETURN order id"])
```

### 6.4 Recovering from a refusal in the browser

```mermaid
flowchart TD
  Err["POST /api/checkout fails"] --> Kind{"error.code"}
  Kind -->|"INSUFFICIENT_STOCK, ITEM_UNAVAILABLE, ITEM_NOT_FOUND"| Record["cartStore.setAvailability(details.menuItemId, details.available)"]
  Record --> Flag["That line now has a problem:<br/>ringed in paprika, labelled Only N left / Sold out"]
  Flag --> Banner["Banner names the item, Pay is blocked"]
  Banner --> Fix{"Customer taps"}
  Fix -->|"Fix cart"| Trim["fix(): trim to what is left, or remove when sold out"]
  Trim --> Retry["Pay again"]
  Fix -->|"Back to cart"| CartPage["Cart page, same flags"]
  Kind -->|"PRICE_CHANGED"| Reprice["Show the message, reload the menu,<br/>cartStore.syncPrices(items): the cart shows the new price.<br/>Pay is off until the load lands; if it fails, the same error card gets a Try Again that reloads the menu"]
  Reprice --> Retry
  Kind -->|"STORE_CLOSED, VALIDATION_ERROR, UNREACHABLE, INTERNAL"| Plain["Show the message, cart unchanged, Pay can be retried"]
  Kind -->|"401"| Session["Session cleared → redirected to sign in, cart kept"]
```

### 6.5 Two customers racing for the last unit

```mermaid
sequenceDiagram
  autonumber
  actor A as Customer A
  actor B as Customer B
  participant API as Express API
  participant DB as Postgres (create_checkout)

  Note over DB: Cheese Toast stock_quantity = 1
  par both pay at the same moment
    A->>API: POST /api/checkout (Cheese Toast × 1)
    API->>DB: create_checkout
    DB->>DB: UPDATE ... WHERE stock ≥ 1 → row locked, stock 0
  and
    B->>API: POST /api/checkout (Cheese Toast × 1)
    API->>DB: create_checkout
    DB->>DB: UPDATE waits for A's row lock
  end
  DB-->>API: A commits → order id
  API-->>A: 201 checkout held (A pays next)
  DB->>DB: B's UPDATE re-checks: stock 0 ≥ 1 is false → 0 rows
  DB->>DB: SELECT stock = 0 → RAISE INSUFFICIENT_STOCK (available 0)
  DB-->>API: B rolled back
  API-->>B: 400 "Cheese Toast just sold out."
  Note over A,B: Exactly one order exists, stock is 0, never negative (CHECK stock_quantity ≥ 0)
```

---

### 6.6 Pricing a line with its options (P3.2)

An order line's price is the item's plus the options chosen for it ("Large +₹30", "Oat milk +₹20"), decided by one
set of rules in two places: `server/src/domain/pricing.ts` (`priceLine`, pure) answers early, before the payment,
with the error the customer can act on, and `create_checkout` applies the same rules through `price_order_line` under its
own locks, which is the truth. The shared case table (`server/test/setup/modifierCases.ts`) runs through both, so they
cannot drift. Both follow the store's `modifiers` flag, evaluated once by `createCheckout` and passed to `create_checkout`:
off, a line is the item alone and options are refused. A required group left empty takes its default, so a client that
sends no options keeps ordering. Lines merge by item and options; stock and the per-item cap are the item's, across
all its lines. Each stored line keeps its base price and its options as they were (`order_item_modifiers`).

## 7. Customer order tracking, history and Order Again

Code: [client/src/lib/useResource.ts](../client/src/lib/useResource.ts), [client/src/features/orders/useOrder.ts](../client/src/features/orders/useOrder.ts), [client/src/features/orders/useOrders.ts](../client/src/features/orders/useOrders.ts), [client/src/features/cart/useReorder.ts](../client/src/features/cart/useReorder.ts).

### 7.1 The order page and live tracking

```mermaid
sequenceDiagram
  autonumber
  actor U as Customer
  participant P as Order page
  participant R as useOrder → useResource
  participant API as Express API
  participant DB as Postgres

  U->>P: /orders/:id (the old /orders/:id/success redirects here)
  P->>R: useOrder(id)
  R->>API: GET /api/orders/:id
  API->>API: requireAuth, id must be a UUID (else 404)
  API->>DB: order with details, where id AND (user_id = caller unless STAFF)
  alt not found or someone else's order
    API-->>R: 404 "Order not found." (the two look identical, so ids cannot be probed)
  else
    API-->>R: { order }
  end
  loop every 4 s while status is PLACED, PREPARING or READY
    R->>API: GET /api/orders/:id
    API-->>R: { order }
    R-->>P: re-render, tracker and hero keyed on status
  end
  Note over R: stops at COLLECTED, CANCELLED, REJECTED, EXPIRED or ABANDONED<br/>pauses while the tab is hidden, fetches immediately when visible again
  P->>U: Placed → Preparing → Ready (Your order is ready!) → Order collected!
```

### 7.2 The polling engine (`useResource`)

```mermaid
flowchart TD
  Mount["Mount or key change"] --> Run["run(): fetch"]
  Run --> Ok{"Success?"}
  Ok -->|"yes"| Stale{"mutate() called since this fetch started?"}
  Stale -->|"yes"| Drop["Ignore result (a local change is newer)"]
  Stale -->|"no"| Save["data = result, error = null, updatedAt = now"]
  Ok -->|"no"| Keep["keep last data, set error<br/>(AbortError ignored)"]
  Save --> Sched
  Drop --> Sched
  Keep --> Sched
  Sched{"data present, pollInterval set,<br/>tab visible?"} -->|"no"| Idle["Stop scheduling"]
  Sched -->|"yes"| Delay{"pollInterval(data)"}
  Delay -->|"null (e.g. terminal order)"| Idle
  Delay -->|"ms"| Back{"failed polls in a row?"}
  Back -->|"none"| Timer["setTimeout(run, ms)"] --> Run
  Back -->|"n"| Slow["setTimeout(run, ms × 2^n, at most 60 s)"] --> Run
  Vis["visibilitychange → visible"] --> Run
  Idle -.-> Vis
```

| Hook                              | Endpoint                                       | Interval                                    |
| --------------------------------- | ---------------------------------------------- | ------------------------------------------- |
| `useOrder`                        | `GET /api/orders/:id`                          | 4 s until a final status                    |
| `useOrders` (customer Orders tab) | `GET /api/orders`                              | 8 s while an order is not in a final status |
| `useOrders` (staff board)         | `GET /api/stores/:storeId/orders`              | 4 s                                         |
| `useStoreMenu`, `useStores`       | `GET /api/stores/:ref/menu`, `GET /api/stores` | once per mount                              |

A poll that failed waits twice as long after each failure in a row, up to `POLL_BACKOFF.maxMs` (60 s), and the next
success brings back its own interval, so a flaky link is not asked every 4 seconds. A persisted resource writes its
copy only when it changed (most staff-board ticks change nothing).

### 7.3 Order history

```mermaid
sequenceDiagram
  autonumber
  participant O as Orders page
  participant API as Express API
  participant DB as Postgres

  loop every 8 s (paused while hidden; stops once every order is in a final status)
    O->>API: GET /api/orders
    API->>DB: orders with details where user_id = caller<br/>order by created_at desc, lines by line_number
    DB-->>API: rows
    API-->>O: { orders }
  end
  O->>O: split into In progress / Past orders
```

### 7.4 Order Again

```mermaid
flowchart TD
  Tap["Order Again on an order"] --> Fetch["GET /api/stores/:storeRef/menu (current prices and stock)"]
  Fetch -->|"fails"| FailNote["Notice: couldn't load the menu, nothing added"]
  Fetch -->|"ok"| Sync["cartStore.syncAvailability(menu items)"]
  Sync --> Each["For each line of the old order"]
  Each --> OnMenu{"Still on the menu?"}
  OnMenu -->|"no"| N1["Notice: X is no longer on the menu, skipped"]
  OnMenu -->|"yes"| Avail{"available = 0?"}
  Avail -->|"yes"| N2["Notice: X is sold out, skipped"]
  Avail -->|"no"| Room["added = min(wanted, limit - already in cart)"]
  Room --> AddIt{"added > 0?"}
  AddIt -->|"yes"| Add["cart.add(item, added) at the CURRENT price"]
  AddIt -->|"no"| N3["Notice: X already in your cart at the limit"]
  Add --> Short{"added < wanted?"}
  Short -->|"yes"| N4["Notice: X only N left / max 10 per order, added M"]
  Short -->|"no"| Done
  N1 --> Done
  N2 --> Done
  N3 --> Done
  N4 --> Done
  FailNote --> Go
  Done["Next line, or finish"] --> Go["navigate /cart with notices in router state<br/>(gold heads-up list, dismissible)"]
```

---

## 8. Staff dashboard and order status changes

Code: [client/src/pages/StaffDashboard.tsx](../client/src/pages/StaffDashboard.tsx), [client/src/features/orders/orderStatus.ts](../client/src/features/orders/orderStatus.ts), `updateOrderStatus` in [order.service.ts](../server/src/services/order.service.ts), `update_order_status` in [the migration](../server/supabase/migrations/20260925120000_init.sql).

### 8.1 The board

```mermaid
sequenceDiagram
  autonumber
  actor S as Staff
  participant B as Staff dashboard
  participant API as Express API
  participant DB as Postgres

  S->>B: /staff/:storeSlug (RequireMembership; /staff alone is the store switcher)
  loop every polling.staffBoardMs, 4 s (paused while hidden)
    B->>API: GET /api/stores/:storeRef (name, open state, pause for the header)
    B->>API: GET /api/stores/:storeId/orders (requireAuth → requireStore('orders.view'))
    API->>DB: that store's active orders (all, oldest first) + its newest staff_order_list_limit finished ones (store setting)
    API-->>B: { orders }
    B->>B: counts per filter: All, New (PLACED + AWAITING_ACCEPTANCE), Preparing, Ready, Done (COLLECTED + CANCELLED + REJECTED + EXPIRED)
    B->>B: sort: active oldest-first (fair queue), finished newest-first
    B->>B: flash orders not seen since the board opened
    B->>B: header clock + last updated, offline badge when a poll fails
  end
```

### 8.2 Changing a status

```mermaid
sequenceDiagram
  autonumber
  actor S as Staff
  participant B as Staff dashboard
  participant API as Express API
  participant Svc as order.service
  participant DB as Postgres

  S->>B: Start Preparing / Mark Ready / Mark Collected / Cancel order
  B->>B: mark card pending, clear its old error
  B->>API: POST /api/stores/:storeId/orders/:orderId/start | ready | cancel | collect
  API->>API: requireAuth → requireStore('orders.transition') (not a member: 404)
  API->>Svc: updateOrderStatus(id, next, storeId)
  Svc->>Svc: id must be a UUID and the order of :storeId (else 404)
  Svc->>Svc: from = every status whose ALLOWED_TRANSITIONS (the staff moves of ORDER_MACHINE) include next
  Svc->>DB: rpc update_order_status(id, next, from, actor, request id), one transaction (8.3)
  alt order does not exist
    DB-->>Svc: raise NOT_FOUND
    Svc-->>B: 404
  else status already moved on
    DB-->>Svc: raise INVALID_STATUS_TRANSITION { orderNumber, current status }
    Svc-->>B: 409 "Order #1001 is ready, so it cannot be started."
    B->>B: show the message on the card, reload the list at once
  else updated
    Svc->>DB: select the order with details
    Svc-->>B: 200 { order }
    B->>B: mutate(): replace the card in the list
    opt new status no longer matches the active filter
      B->>B: 220 ms fade-out, then the card leaves
    end
  end
  Note over B: The customer's tracking page picks up the change on its next 4 s poll
```

### 8.2b The board's commands, the reveal and the timeline (P6.4)

The board calls one command route per move (`POST /api/stores/:storeId/orders/:orderId/start`, `ready`, `cancel`, each through `requireStore('orders.transition')`), and `collect` for the hand-over; they are the only way an order moves (P6 PR 5 retired `PATCH …/status` and `customerPhone` in order payloads). Each ends in `update_order_status` (`collect_order` for `collect`). A card opens an order detail sheet. The customer's phone stays hidden until staff press reveal: `POST …/reveal-phone` (`requireStore('orders.viewCustomerPhone')`) calls `reveal_customer_phone`, which writes an `order.phone_revealed` audit row in the same transaction and returns the number; the controller logs who asked, never the number ([LOGGING.md](LOGGING.md#how-to-log)). The sheet's timeline is built from the order's `domain_events` rows by `order.service.ts` (the only module allowed to read that table), and `GET /api/orders/:id` returns it too. Shapes and rules: [API.md](API.md), [PERMISSIONS.md](PERMISSIONS.md), [SCHEMA.md](SCHEMA.md).

### 8.3 Inside `update_order_status`, and two staff pressing at once

```mermaid
sequenceDiagram
  autonumber
  actor S1 as Staff device 1
  actor S2 as Staff device 2
  participant API as Express API
  participant DB as Postgres

  Note over DB: order 1001 is PLACED
  par both press Start Preparing
    S1->>API: PATCH status PREPARING
    API->>DB: update_order_status(..., actor, request id)<br/>SELECT ... FOR UPDATE
    DB->>DB: row locked until commit
  and
    S2->>API: PATCH status PREPARING
    API->>DB: same call, waits for the lock
  end
  DB->>DB: device 1: PLACED is allowed → UPDATE status, emit_event order.preparing
  DB-->>API: committed, returns true
  API-->>S1: 200 { order PREPARING }
  DB->>DB: device 2: status is already PREPARING → returns false, no update, no event
  API-->>S2: 200 { order PREPARING } (logged "Order status repeated")

  Note over S1,DB: A real invalid move (PLACED to READY, PLACED to PLACED) raises INVALID_STATUS_TRANSITION: 409, no event.
  Note over S1,DB: Cancelling (from PLACED or PREPARING) runs in the same transaction:
  S1->>API: PATCH status CANCELLED
  API->>DB: update_order_status(..., CANCELLED, from PLACED, PREPARING)
  DB->>DB: UPDATE menu_items SET stock += SUM(order_items.reserved_quantity)<br/>WHERE stock_quantity IS NOT NULL (untracked items untouched)
  DB-->>API: committed with its order.cancelled event, stock restored exactly once
  API-->>S1: 200 { order CANCELLED }
```

The event leaves with the change ([JOBS.md](JOBS.md#order-events)):

```mermaid
sequenceDiagram
  autonumber
  participant Svc as order.service
  participant DB as update_order_status / confirm_payment
  participant Ev as emit_event
  participant W as Worker (notifyHandler)

  Svc->>DB: rpc(..., p_actor, p_request_id)
  DB->>DB: set app.actor, app.request_id; change the order
  DB->>DB: orders_audit trigger: INSERT audit_log (same actor and request id)
  DB->>Ev: emit_event('order.ready', ...) in the same transaction
  Ev->>Ev: INSERT domain_events
  Ev->>Ev: pgmq.send to q_notifications (subscription order.*)
  DB-->>Svc: commit: change, audit row, event and message together (a raise leaves none)
  W->>Ev: queue_read q_notifications
  W->>W: notifyHandler(event)
```

### 8.4 Order lifecycle

```mermaid
stateDiagram-v2
    [*] --> PENDING_PAYMENT: checkout (create_checkout), stock held
  PENDING_PAYMENT --> PLACED: system (confirm_payment), paid, no acceptance needed
  PENDING_PAYMENT --> AWAITING_ACCEPTANCE: system, paid, the store must accept
  PENDING_PAYMENT --> ABANDONED: customer or system, cancelled, payment failed or hold expired
  ABANDONED --> PLACED: system, paid late, stock still there
  ABANDONED --> AWAITING_ACCEPTANCE: system, paid late, stock still there
  ABANDONED --> REJECTED: system, paid late, stock gone, full refund
  AWAITING_ACCEPTANCE --> PLACED: staff accepts
  AWAITING_ACCEPTANCE --> REJECTED: staff or system (time out), full refund
  AWAITING_ACCEPTANCE --> CANCELLED: customer, full refund
  PLACED --> PREPARING: staff Start Preparing
  PREPARING --> READY: staff Mark Ready
  READY --> COLLECTED: staff Hand over (pickup code checked, or by name and token, P6.2)
  READY --> EXPIRED: system, pickup window over
  EXPIRED --> COLLECTED: staff, collected late
  PLACED --> CANCELLED: staff Cancel, or the customer by policy (unpaid online; paid in P5), stock restored
  PREPARING --> CANCELLED: staff Cancel, or the customer by policy (unpaid online; paid in P5), stock restored
  COLLECTED --> [*]
  CANCELLED --> [*]
  REJECTED --> [*]
```

`ORDER_MACHINE` in [domain/orderMachine.ts](../server/src/domain/orderMachine.ts) is the single source of truth for these transitions and who may make each one (`STAFF`, `CUSTOMER`, `SYSTEM`). Checkout writes `PENDING_PAYMENT`, `ABANDONED` and (late payment) `REJECTED`, and `confirm_payment` writes `PLACED` or, with the `acceptance_flow` flag on and the store's mode asking, `AWAITING_ACCEPTANCE`. From there the store's `accept` and `reject` commands (P5 PR 14) or the `acceptance-deadlines` job (a time-out is a rejection) move the order on ([PAYMENTS.md](PAYMENTS.md#acceptance)); nothing writes `EXPIRED` until the pickup-window PR ([plans/P5_PAYMENTS.md](../plans/P5_PAYMENTS.md)). The board's start, ready, cancel and collect commands move among the original five states (`ALLOWED_TRANSITIONS` in [order.service.ts](../server/src/services/order.service.ts), read from the machine). Anything else is a 409, except repeating a transition that already happened (200, nothing changes). `PENDING_PAYMENT` and `ABANDONED` orders are never listed (`HIDDEN_STATUSES`): not on a board, not in a customer's history; their owner reads one by id. The client's `STATUS_META` only decides what is shown and which button to offer.

### 8.5 Stock for one tracked item

```mermaid
stateDiagram-v2
  [*] --> InStock: seed or dashboard sets stock_quantity to N
  InStock --> InStock: order takes k (k ≤ stock), stock - k
  InStock --> LowStock: 1 to 5 left, menu shows Only N left
  LowStock --> InStock: a cancellation returns units
  LowStock --> SoldOut: last unit ordered, stock 0
  SoldOut --> LowStock: a cancellation returns units
  SoldOut --> SoldOut: order refused, INSUFFICIENT_STOCK
  InStock --> Untracked: stock_quantity set to NULL
  Untracked --> Untracked: orders never touch stock, only the 10 per order cap applies
```

---

### 8.6 Notifications

Decision (P6 PR 3). **Context:** an order change must tell the right people, once, even when the queue delivers twice
and a phone is offline. **Decision:** the worker turns the event into rows and pushes, not the request that made the
change, and `create_notification` writes the row and queues every push in one transaction; each push is re-checked
before it is sent. **Consequences:** a slow or dead push service never slows an order; a stale push (over 10 minutes) is
dropped rather than shown late; push stays off until VAPID keys exist and the `notifications_push` flag is on. Rules,
statuses and retry policy: [JOBS.md](JOBS.md#notifications). WhatsApp (P7-B.3a,
[ADR-013](adr/013-whatsapp-cloud-api.md)) is a third channel on the same path: `create_notification` also queues one
`whatsapp.send` for a linked, opted-in customer, and `whatsappHandler` sends the template from the number the café
answers on (its own `LIVE` one, else the shared KhaNha number; none, and nothing is sent) ([JOBS.md](JOBS.md#whatsapp)). Messages in arrive at a signed webhook that only stores them;
the worker acts on them ([WhatsApp chat](#whatsapp-chat)).

```mermaid
sequenceDiagram
  autonumber
  participant Ev as emit_event (order.placed, order.ready, order.cancelled)
  participant W as Worker (notifyHandler)
  participant NS as notification.service
  participant CN as create_notification
  participant PS as push.service
  participant WP as integrations/push (webpush)
  participant Dev as Browser push service
  participant SW as Service worker (sw.js)

  Ev->>W: queue_read q_notifications (order.*)
  W->>NS: notifyOrderEvent(event)
  NS->>NS: domain/notifications: templates, stale and overtaken checks
  NS->>CN: rpc create_notification (per recipient)
  CN->>CN: INSERT notifications (unique event_id, user_id)
  CN->>CN: pgmq.send push.send per live push_subscriptions row
  W->>PS: sendPush(notificationId, subscriptionId)
  PS->>PS: re-check ownership, flag, keys, staleness, order status
  PS->>WP: send (VAPID, Topic = id without hyphens)
  WP->>Dev: HTTPS POST to the allowlisted endpoint
  Dev-->>WP: 201, or 404 and 410 (revoke), or 429 and 5xx (retry)
  Dev->>SW: push event, shows the notification
```

### WhatsApp chat

P7-B.3b/3c (D11, D12). Every message to a café's number, or to the shared KhaNha number, is the bot's, a second front door that never has rules of
its own: it reads the menu the website serves and answers as the linked profile through the website's services.
The website comes first and keeps coming back: the greeting is the café, its open state and an **Order on the
website** link button, then three buttons, **Message the café**, **Order here** (`whatsapp_ordering`; **Call** when
it is off) and **My orders**, then a list with **Call** (when ordering took its button), **Help** and, on the shared
number, **Switch café**. Typed "menu",
"order" or "food" opens the categories when ordering is on (the greeting otherwise; "hi" always greets). Every reply
about ordering carries the website link.

```mermaid
flowchart LR
  M[message to a café number or the shared one] --> W[worker: handleInbound]
  W -->|LINK / STOP| L[link_whatsapp / opt-out]
  W -->|anything else, café known| B[botTurn, pure]
  W -->|shared number, no café| P[pickCafe: slug or tap, else Which café?]
  P -->|whatsapp_routes saved, greeting| B
  B -->|Switch café: route deleted| P
  B -->|My orders, Report a problem| S[order.service / complaint.service as the linked profile]
  B -->|Message the café| X{inbox on? own number?}
  X -->|inbox| I[chat STAFF: the staff chats page answers]
  X -->|own number| N[wa.me link to the café own number]
  B -->|Order here, or typed menu| C[chat cart: items and quantities, no price]
  C -->|Review and pay| H[cart_handoffs: one-time link, cart kept until opened]
  H -->|/cart#handoff=| Web[the website claims it, prices and takes the order]
  Web -->|Get updates on WhatsApp| K[link_whatsapp_from_order or a link code]
```

**The shared number (P16, [ADR-013](adr/013-whatsapp-cloud-api.md#amendment-2-january-2027-a-shared-khanha-number)).**
A café answers on its own `LIVE` number, else on the platform's KhaNha number when an admin put it there
(`domain/whatsappNumber.ts`). On the shared number `record_whatsapp_event` takes the store from `whatsapp_routes`
while that café is still on the number, `ACTIVE` and not `LIVE` on its own (a café holding the shared number's own id
wins only while `LIVE`); otherwise the event has no store. When the worker handles it, `routeNow` reads the route again
(after the customer's earlier messages, so a photo sent just after another café's link goes to that café), and
`pickCafe` (`services/whatsappPicker.service.ts`) runs when there is no café, the remembered one no longer answers
there, or the message's link names another café: a café tapped in the current list, or the slug in brackets that its
chat link typed in (which also moves a customer who had a café; their staff chat goes back to the bot). Anything else gets "Which café?" (9 a page, then **More cafés**). The list holds the `ACTIVE` cafés
on the shared number with no `LIVE` number of their own and `whatsapp_chat` on. **Switch café** deletes the route and
asks again; a chat the staff have goes back to the bot first, since one thread talks to one café at a time. Staff
replies from the shared number start with `*<café name>:*`, counted within WhatsApp's limits (a reply the name would
push past them is 400 `VALIDATION_ERROR`). Order updates for a café on the shared number are queued too
(`create_notification`) and sent from it. A `LINK` code sent there links the account but chooses no
café.

With the inbox on and an own number the customer chooses; with neither the button is not offered. While the staff
have a chat the bot only listens for "Back to the menu"; `hand_back_chats` returns a chat left 24 hours. What the
chat does not do goes to the website with the item's own link (`/s/<slug>/menu?item=<id>` opens it): an item with a
required option, options, a note, and every pre-order. Code: `domain/whatsappBot.ts`, `services/whatsappChat.service.ts`;
the jobs side is [JOBS.md](JOBS.md#whatsapp), the routes [API.md](API.md#whatsapp).

**History (P16).** Every turn saves its messages in the turn's own transaction: the customer's (a tap as the label
they saw) and the bot's replies. The café reads every chat, whatever its mode, and replies only to one handed to it
([SCHEMA.md](SCHEMA.md#whatsapp_messages)). A customer's photo or sticker is fetched after the turn into a private upload
and shown in the thread ([JOBS.md](JOBS.md#whatsapp)). A member can send a photo too: a private upload,
re-encoded, then sent as JPEG ([API.md](API.md#whatsapp)). Kept 90 days. Not kept: `LINK` and `STOP` and their answers, which the
worker handles before the bot's turn. The list's first page also carries the chats the staff have (up to 100; each goes
back to the bot after 24 hours), so one waiting for an answer never falls past a page of newer bot chats.

**The cart handoff (P7-B PR 26).** "Review and pay" with ordering on and a non-empty cart saves the cart to
`cart_handoffs` in the turn's own transaction and sends the link; the chat keeps its cart. The website claims it once,
which empties the chat cart in the same transaction, adds the items to this device's cart as Order again does, and
sends `handoffId` with checkout. A newer link, or any change to the chat's cart, retires an unopened one. So a link
reply that never arrives, a link never opened, or a rollback of the code that removes the claim route, leaves the
cart in the chat.

**Decision: the link is claimed by a `POST`, once.** Context: the link carries a chat's cart to a browser that may not be
signed in. Decision: `POST /api/cart-handoffs/claim` spends the token, rather than a `GET` with the token in its path.
Consequences: the read is never cached and the token stays out of request paths and logs; a second open of the link
says it was used, and the cart lives on in the first browser's storage. The one-tap link never proves a phone
([API.md](API.md#the-cart-handoff)).

## 9. Server request pipeline and error handling

Code: [server/src/app.ts](../server/src/app.ts), [server/src/routes/](../server/src/routes/), [server/src/middleware/](../server/src/middleware/), [server/src/utils/serializers.ts](../server/src/utils/serializers.ts). [server/src/server.ts](../server/src/server.ts) only calls `createApp()` from `app.ts`, listens on `PORT`, and on `SIGINT`/`SIGTERM` closes the server and flushes the logger (`utils/shutdown.ts`, shared with the worker). Module-by-module detail is in [BACKEND_STRUCTURE.md](BACKEND_STRUCTURE.md).

### 9.1 Pipeline

```mermaid
flowchart TD
  Req["HTTP request"] --> Pino["pino-http<br/>request id → x-request-id header, req.log"]
  Pino --> Cors["cors(CLIENT_ORIGIN)"]
  Cors --> Json["express.json (100 kB limit)"]
  Json --> Router{"/api router"}
  Router -->|"GET /health"| Health["{ ok: true }"]
  Router -->|"POST /client-errors"| ValCE["clientErrorLimiter → validate(clientErrorsSchema)"] --> CECtl["clientErrors.controller: one warn per report, 204"]
  Router -->|"GET /stores, /stores/:storeRef, /stores/:storeRef/menu"| Public["controller → service"]
  Router -->|"POST /auth/register"| ValReg["validate(registerSchema)"] --> RegCtl["auth.controller.register"]
  Router -->|"GET /auth/me"| AuthMe["requireAuth"] --> MeCtl["auth.controller.me"]
  Router -->|"/orders/*"| AuthO["requireAuth (all order routes)"]
  AuthO -->|"POST /:id/payment/confirm · /payment/session · /abandon"| PCtl["checkout.controller"]
  Router -->|"POST /checkout"| ValC["requireAuth → validate(createCheckoutSchema)"] --> CCtl["createCheckout"]
  Router -->|"POST /webhooks/:provider (before the flood limiter)"| WCtl["webhookLimiter → express.raw → receiveWebhook"]
  AuthO -->|"GET /"| ValQ["validate(listOrdersQuerySchema, query)"] --> LCtl["listOrders"]
  AuthO -->|"GET /:id"| GCtl["getOrder"]
  Router -->|"POST /stores/:storeId/orders/:orderId/start · ready · cancel"| Staff["requireAuth → requireStore('orders.transition')"] --> UCtl["startStoreOrder · readyStoreOrder · cancelStoreOrder"]
  Public --> Svc["services → supabaseAdmin (PostgREST / rpc) → Postgres"]
  RegCtl --> Svc
  MeCtl --> Svc
  CCtl --> Svc
  LCtl --> Svc
  GCtl --> Svc
  UCtl --> Svc
  Svc --> Ser["serializers: snake_case rows → camelCase DTOs,<br/>timestamps → ISO 8601"]
  Ser --> Res["JSON response"]
  Router -->|"no match"| NF["notFoundHandler → 404 NOT_FOUND"]
  Svc -. "throws" .-> EH["errorHandler (9.2)"]
  AuthO -. "throws" .-> EH
  ValC -. "throws" .-> EH
```

`validate()` removes NUL characters from every string, parses with zod, and replaces `req.body` or `req.query` with the parsed value, so handlers only ever see validated, stripped data.

`pino-http` writes one access line per request: `debug` for successful reads, `info` for writes and failures. The error handler is the one place a failed request is logged (see [LOGGING.md](LOGGING.md)).

### 9.2 Error mapping

Every error reaches the client as `{ "error": { "code", "message", "details?" } }`, and the message is safe to show to the user.

```mermaid
flowchart TD
  E["Thrown error"] --> A{"AppError?"}
  A -->|"yes"| A1["its status + code + message (+ details for cart-line errors)"]
  A -->|"no"| Z{"ZodError?"}
  Z -->|"yes"| Z1["400 VALIDATION_ERROR, first issue as a sentence"]
  Z -->|"no"| U{"URIError?"}
  U -->|"yes"| U1["400 BAD_REQUEST malformed URL"]
  U -->|"no"| P{"PostgrestError?"}
  P -->|"22001"| P1["400 One of the values is too long"]
  P -->|"22021 / 22P05 / PGRST102"| P2["400 Invalid characters in input"]
  P -->|"other"| I["500 INTERNAL, logged with stack"]
  P -->|"not a PostgrestError"| H{"body-parser error?"}
  H -->|"entity.too.large"| H1["413 PAYLOAD_TOO_LARGE"]
  H -->|"entity.parse.failed"| H2["400 VALIDATION_ERROR malformed body"]
  H -->|"other 4xx status"| H3["that status, BAD_REQUEST"]
  H -->|"none"| I
```

Database functions report expected failures as `raise exception` with the API code as the message and a JSON detail. The service turns those into `AppError`s before the error handler sees them:

| Raised by             | Message                                                  | Becomes                                 |
| --------------------- | -------------------------------------------------------- | --------------------------------------- |
| `create_checkout`     | `INSUFFICIENT_STOCK` + `{ menuItemId, name, available }` | 400 `INSUFFICIENT_STOCK` with `details` |
| `update_order_status` | `NOT_FOUND`                                              | 404 `NOT_FOUND`                         |
| `update_order_status` | `INVALID_STATUS_TRANSITION` + `{ orderNumber, status }`  | 409 `INVALID_STATUS_TRANSITION`         |

Every code, status and message: [API.md](API.md#errors).

---

## 10. Data model

Schema: [server/supabase/migrations/20260925120000_init.sql](../server/supabase/migrations/20260925120000_init.sql). Generated types: [server/src/types/database.ts](../server/src/types/database.ts) (`pnpm run db:types`).

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "on_auth_user_created trigger"
  PROFILES o|--o| SITE_SETTINGS : updated_by
  PROFILES ||--o{ ORDERS : places
  PROFILES o|--o{ BRANDS : owns
  BRANDS ||--|{ STORES : operates
  STORES ||--o{ MENU_ITEMS : sells
  STORES ||--o{ ORDERS : receives
  ORDERS ||--|{ ORDER_ITEMS : contains
  MENU_ITEMS ||--o{ ORDER_ITEMS : "snapshotted in"

  AUTH_USERS {
    uuid id PK
    text email
    text encrypted_password
    jsonb raw_user_meta_data "name, phone at sign-up"
  }
  PROFILES {
    uuid id PK "FK auth.users, cascade delete"
    text name
    text email UK "kept in sync by trigger"
    text phone
    user_role role "CUSTOMER, STAFF or ADMIN"
    timestamptz created_at
  }
  SITE_SETTINGS {
    boolean id PK "always true"
    int customer_order_history_limit
    int staff_order_list_limit
    timestamptz updated_at
    uuid updated_by FK "nullable, ON DELETE SET NULL"
  }
  BRANDS {
    uuid id PK
    text name
    text slug "unique"
    uuid owner_id FK "nullable, ON DELETE SET NULL"
    uuid template_store_id FK "nullable, unique: the brand template"
    store_status status
  }
  STORES {
    uuid id PK
    uuid brand_id FK
    text slug "unique"
    store_status status
    text area
    text address_line
    text name
    text tagline
    text description
    text image_url
    boolean is_open
    int prep_time_min_minutes
    int prep_time_max_minutes "fallback for estimated_ready_at"
    int eta_base_minutes "with five more eta_* settings: the wait, domain/eta.ts"
    boolean is_template
  }
  MENU_ITEMS {
    uuid id PK
    uuid store_id FK
    text category
    text name
    text description
    bigint price_paise "whole rupees in paise, more than 0"
    text image_url
    boolean is_available
    boolean is_popular
    int sort_order
    int stock_quantity "NULL = untracked, never negative"
  }
  ORDERS {
    uuid id PK
    int order_number UK "identity from 1001"
    uuid user_id FK
    uuid store_id FK
    text store_name "snapshot"
    text customer_name
    text customer_phone
    text note
    bigint total_paise "computed in create_checkout"
    payment_status payment_status "PENDING or PAID"
    order_status status "PLACED to COLLECTED or CANCELLED, and the P5 states"
    timestamptz estimated_ready_at
    timestamptz created_at
    timestamptz updated_at "orders_set_updated_at trigger"
  }
  ORDER_ITEMS {
    uuid id PK
    uuid order_id FK "cascade delete"
    int line_number "cart order, unique per order"
    uuid menu_item_id FK
    text name "snapshot"
    bigint unit_price_paise "snapshot"
    int quantity "at least 1"
    bigint line_total_paise
    text image_url "snapshot"
    text category "snapshot, not sent"
    int reserved_quantity "0 or quantity: what create_checkout took"
  }
```

**Brand templates (P3.1, ADR-001 as amended).** Each brand keeps one never-public store, its template
(`stores.is_template`, always `DRAFT`). A new branch is a copy of the template's menu and settings
(`create_store_from_template`), and every copied item keeps `template_item_id`, its lineage. After the copy a branch
changes freely: there is no override layer, and a template edit reaches an existing branch only through an explicit
push: the owner chooses items, branches and fields (`POST /api/brands/:brandId/template/push`, `push_template_items`),
and a copy is found by lineage, so a branch that renamed it still receives a price. Details: [SCHEMA.md](SCHEMA.md#stores).

**A store's life (P3.1 PR 01b).** The brand's owner opens a branch (`POST /api/brands/:brandId/stores`), which is a
`DRAFT` copy of the template: invisible to the public, so it is out of `GET /api/stores` and `POST /orders` for it is 404. Owners and managers fill in its profile, hours and menu; the owner publishes it (`set_store_status`, `DRAFT` →
`ACTIVE`), which succeeds only with an address, weekly hours and an orderable item, and can unpublish it back to
`DRAFT`: orders already placed stay on the staff board and move on. `SUSPENDED` and `ARCHIVED` are operator states,
set in SQL; the API refuses to publish or unpublish them. Every profile or status change emits `store.changed`.
Details: [SCHEMA.md](SCHEMA.md#stores), [API.md](API.md#post-storesstoreidpublish).

Six tables: `profiles` (one per Auth user, holds the role), `brands` (the business, with its owner) and `stores` (each belongs to a brand; three in the demo seed), `menu_items` (with optional tracked stock), `orders` and `order_items` (name, price, photo and category on each line, and the store name, snapshotted at order time). Columns with their types, defaults and constraints, the indexes, triggers and the `create_checkout` / `confirm_payment` / `update_order_status` / `reset_demo_orders` functions are in [SCHEMA.md](SCHEMA.md).

---

## 11. Access control

The browser's publishable key can touch nothing: RLS is on for every table with no policies, all table privileges are revoked from `anon` and `authenticated`, and only `service_role` (the API's secret key) may execute `place_order`, `update_order_status` and `reset_demo_orders`. Because the API's `supabaseAdmin` client bypasses RLS, the services decide who sees what and scope every per-user query themselves: customers see only their own orders, staff see all, and someone else's order returns the same 404 as a missing one. The role is only ever `profiles.role`, never the token or `user_metadata`. The access diagram, the route matrix and the client guards are in [PERMISSIONS.md](PERMISSIONS.md).

---

## 12. Operations

`./start.sh` starts the API and web app for `local` or `staging` in the matching Vite mode and refuses `production`. `pnpm run seed` resets the demo data (local and staging) or, with `--production`, loads the store and menu into an empty production project. Schema changes are append-only migrations in `server/supabase/migrations/`, rebuilt locally with `db:reset` and applied to hosted projects with `db:push:staging` / `db:push:production`. The flow diagrams for all four (`start.sh`, seeding, promoting a migration, first-time production setup), the environment variables and the build steps are in [DEPLOYMENT.md](DEPLOYMENT.md).
