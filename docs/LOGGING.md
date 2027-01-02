# Logging

There is one logger per package. `console.*` anywhere else fails lint (`no-console` is an error in both ESLint
configs; the client logger file is the only exception, set in `client/eslint.config.js`).

| Package | Logger                       | Library                                  |
| ------- | ---------------------------- | ---------------------------------------- |
| server  | `server/src/utils/logger.ts` | [pino](https://getpino.io) + `pino-http` |
| client  | `client/src/lib/logger.ts`   | a thin wrapper over the browser console  |

## Levels

| Level   | Use it for                                                                                                                                                                                     | Examples in this app                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `error` | a 5xx, or anything unexpected. Server: always with `err` (gives the stack); a 5xx `Request failed` line also carries the error's own log fields (`PAYMENT_UNAVAILABLE`: `orderId`, `provider`) | unhandled error in a route, JWKS fetch failure, database unreachable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `warn`  | expected but worth noticing; a degraded path                                                                                                                                                   | 401 / 403 responses; a 423 `PICKUP_LOCKED` (five wrong pickup codes on one order); `Webhook signature refused` (`{ provider }`, a webhook whose signature did not verify: answered 400, nothing kept); a PostgREST `PGRST102` answered as a 400 (`{ status, code, dbCode }`: validation should have refused the value first, so it may be a server bug); the first 429 per key per window (it adds `limiter` and `keyedBy`: which limit refused, and whether it counted an account or an address; later 429s in that window are `debug`); "Feature flags unreadable, no features" (`{ err }`, `/api/config` answered with no features; once per outage per process); "Feature flag rules malformed, flag off" (`{ flag }`, at most once per flags cache load); \"Menu truncated\" (`{ storeId, total, shown }`, when the menu passes `MENU_ITEMS_MAX`; at most once per cache load); `Client error` (a browser's report, [below](#client-error-reports))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `info`  | lifecycle and business events                                                                                                                                                                  | API listening / shutting down, `Complaint opened`, `Complaint answered` (ids and the decision, never the text), `Checkout started`, `Payment confirm` (`{ orderId, orderNumber, storeId, status, payment }`, the answer to `POST /orders/:id/payment/confirm`), `Payment session renewed` (`{ orderId, orderNumber, provider }`), `Webhook received` (`{ provider, kind, status, duplicate }`), `Payment event handled` (`{ paymentEventId, provider, outcome }`, a handler line), `Refund processed` (`{ refundId, reason, amountPaise }`, once per refund the worker completes; a repeated job logs nothing), `Checkout replayed` (a retried checkout), `Checkout abandoned` and `Checkout abandon repeated` (`{ orderId, orderNumber, storeId }`; the first two add `lines`, `total`, `provider`), `Order cancelled by its customer` and `Order cancellation repeated` (`{ orderId, orderNumber, storeId }`), `Order status changed` (a board command: `{ orderId, orderNumber, status, storeId, by }`, plus `pickupMethod` for a collection and `reason` for a rejection or a cancel, only when the request stated one: the controller logs the stated reason, not the `OTHER` fallback a store cancel without one is recorded with), `Invite created` (`{ storeId, inviteId }`), `Invite accepted` (`{ storeId, membershipId }`), `Feature flag changed` (`{ key, enabled?, clientVisible?, rules?: [the rule names that changed], by }`), `Cancellation policy saved` (`{ storeId, template, version }`; a repeat logs the active version again), `Store paused` (`{ storeId, by, minutes?, until?, withMessage }`: whether staff left customers a message, never its text) and `Store resumed` (`{ storeId, by }`), `Branch deleted` (`{ storeId, by }`, the owner's delete; a repeat logs nothing), `Chain archived` (`{ brandId, by }`, an owner's or an admin's), `Order status repeated` (a transition that had already happened: nothing changed, no event), `Pre-order batch moved` and `Pre-order batch repeated` (`{ runId, storeId, status, moved, by }`: one line per batch, each order's move is its own `domain_events` row), 4xx such as `INSUFFICIENT_STOCK` or `INVALID_STATUS_TRANSITION`, access lines for writes and failures |
| `debug` | tracing while developing                                                                                                                                                                       | access lines for successful reads (the menu, polled order lists, and `POST /api/checkout/quote`, a read the checkout asks on every cart change) and for a failure logged at `debug`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

Successful `GET`s are logged at `debug` on purpose: the staff board polls every 4 s and the customer screens every
8 s, so at `info` they would flood production logs. For the same reason, a failure the error handler logs at `debug`
(a stale tab's 426, a 429 after the first in its window) takes its access line down to `debug` with it
(`loggedAtDebug` in `middleware/errorHandler.ts`, read by `accessLevel` in `app.ts`): a client that keeps asking writes
nothing above `debug`.

`GET /api/config` is fetched on every app start, so a failure on it is counted per outage, not per request: `warn`
"Feature flags unreadable, no features" (`{ err }`, `services/config.service.ts`) when the flags read fails and the
response goes out with `features: {}`, once until a read succeeds again (per process). Recovery logs nothing; a later outage warns again.

## Tuning per environment

| Environment            | Server `LOG_LEVEL` default | Server output          | Client `VITE_LOG_LEVEL` default |
| ---------------------- | -------------------------- | ---------------------- | ------------------------------- |
| local (`pnpm run dev`) | `debug`                    | pretty (`pino-pretty`) | `debug`                         |
| staging                | `info`                     | JSON lines             | `warn`                          |
| production             | `info`                     | JSON lines             | `warn`                          |

- Server: set `LOG_LEVEL` in `server/.env` or the host's env: one of `fatal`, `error`, `warn`, `info`, `debug`,
  `trace`, `silent`. `utils/env.ts` validates it and fills in the default. `pnpm test` runs with `silent` unless
  `LOG_LEVEL` is set (`LOG_LEVEL=debug pnpm test`).
- Client: set `VITE_LOG_LEVEL` in `client/.env.<mode>`: one of `debug`, `info`, `warn`, `error`, `silent`. It is read
  at build time. In a production build `logger.debug` and `logger.info` are no-ops whatever the level says.

## Shipping and the metrics line

On the AWS host each container writes to its own CloudWatch log group, `/khanha/<environment>/api`, `/web`,
`/worker` and `/reconciler`, kept 30 days in production (`infra/terraform/modules/observability`) and 14 days on
staging (`infra/terraform/envs/staging`), written by `infra/host/compose.prod.yml`'s `awslogs` driver.
The driver is non-blocking: when CloudWatch is slow, lines are dropped from a 4 MB buffer rather than stalling the
app. `docker logs` on the host still works. Saved queries in CloudWatch Logs Insights, under
`khanha-production/`: `errors-by-code`, `slowest-routes` (writes and failures only: successful reads are `debug`),
`one-request` (the API's `req.id` and a job's `requestId`) and `dead-letters`.

Every `PROCESS_METRICS_LOG_MS` (five minutes) the API and the worker each log one `info` line, "Process metrics",
from a timer (`utils/processMetrics.ts`), never once per poll:

| Process | Fields                                                                                                                                                                                                          |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| both    | `rssMb`, `heapUsedMb`: which process grew (the host's memory alarm reads `/proc/meminfo`, not this)                                                                                                             |
| api     | `requests`, `serverErrors` (5xx) and `p95Ms` (left out when there were no requests) since the last line, counted for every request whatever its access line's level (`countRequests` in `app.ts`)               |
| worker  | `queues` (each queue's `depth` and `oldestAgeSec`, as on `GET /health`), `queueDepth` (their total) and `oldestAgeSec` (the oldest, 0 when all are empty); both totals are left out when a queue did not answer |

The production alarms read these fields and the worker's "Job dead-lettered" line through metric filters
([DEPLOYMENT.md](DEPLOYMENT.md#alarms-and-the-dashboard)). `test/logging.safe.test.ts` fails when a field or a
message changes here without the Terraform, which would leave an alarm silently blind. A failure building the line
is `warn` "Process metrics failed" (`{ err }`).

## Request ids

- `pino-http` gives every request an id. It keeps a caller's `x-request-id` if it is 1–64 characters of
  `[A-Za-z0-9_.-]`; otherwise it generates a UUID. The id is echoed in the `x-request-id` response header.
- A write also carries the id into the database, so the log line, the `domain_events` row and the `audit_log` row of one
  request can be matched ([SCHEMA.md](SCHEMA.md#audit_row_change)).
- Every access line logs the request's path only (`req.url` with no query string or hash, no parsed `query`, and the
  `Referer` header cut the same way): a query can carry an email, a phone or a token, and redaction covers keys, never
  the inside of a URL (`pathOnly` in `server/src/app.ts`; `server/test/api/client-errors.safe.test.ts` "request logs"
  and "request log serializer").
- Every access line also carries `clientVersion`: the request's `X-Client-Version` (`none` when it is missing or
  malformed; `server/src/middleware/clientVersion.ts`). It tells a stale browser tab from a current one.
- Log through `req.log` inside a request (controllers, middleware, the error handler). Every line then carries
  `req.id`. Use the module `logger` only outside requests (startup, shutdown, `scripts/seed.ts`).
- The server-side idle check (`middleware/auth.ts` `enforceSessionIdle`): `error` "Session idle check failed"
  (`{ err, userId, suppressed }`, the `touch_session` call failed, so the request went on: at most once per 5 minutes
  per process, whatever the number of sessions, with `suppressed` counting the failures it skipped since its last line) and `warn` "Idle session not revoked" (`{ err, userId }`, the sign-out after an idle 401 really failed, so the
  refresh token may still work; a session already gone answers `AuthSessionMissingError` and logs nothing; the same
  session is checked and revoked again after the 5-minute window). The 401 itself is the error handler's usual `warn`. The
  session id is never logged.
- The client logs `requestId` from the response header when an API call fails, so a browser report can be matched to
  the server line.
- Other client events: `warn` "Session activity storage unavailable" (`features/auth/sessionActivity.ts`,
  `{ operation, error }`, once per session when `localStorage` refuses the write, so the client-side 7-day cap is off;
  locally `inactivity_timeout` still applies, on hosted Supabase Free only the API's idle check does, see ADR-011); `warn` "Session expired from inactivity" (`features/auth/authStore.ts`, `{ idleDays }`, once when
  an unused device is signed out after 7 days); `error` "Page chunk failed to load" (`components/PageBoundary.tsx`, once per failed lazy
  route); `error` "Page render failed" (`components/PageBoundary.tsx`, `{ scope }`, once per caught render crash, no
  message or stack); `error` "Sign-in module failed to load" (`services/api.ts` `loadSupabase`, `{ name }`, once per
  page life after the retried import fails); `debug` "Resource cache unavailable" (`lib/useResource.ts`, once per key when `localStorage` is full or
  blocked).
- After "Page chunk failed to load" a page-scope boundary reloads the page once by itself (`lib/reloadPage.ts`,
  [FRONTEND_STRUCTURE.md](FRONTEND_STRUCTURE.md#network-switches)). The reload clears the console, and the failure is never
  sent to the server ([Client error reports](#client-error-reports)). `public/boot.js` runs before the app and logs nothing by design: its on-screen Try
  again is its only output.

## How to log

- Pass structured fields first and a short constant message second:
  `req.log.info({ orderId, status }, 'Order status changed')`, not string concatenation.
- Log a failure once, at the boundary. `middleware/errorHandler.ts` logs every failed request. Services and
  controllers throw (`AppError` or the raw error) and do not also log it. Never log and rethrow. The level each
  error factory lands on is pinned by the table in `server/test/unit/errors.safe.test.ts`: a new factory gets a row.
- Do not log inside loops or on polling paths above `debug`.
- Revealing a customer's phone to staff logs one `info` line, `Customer phone revealed`, with `orderId`, `storeId`, `by` (the actor's id) and `revealed` (whether a number existed), never the number. The audit row is the record ([SCHEMA.md](SCHEMA.md), [API.md](API.md)).
- `DELETE /me` logs one `info` line, `Account deleted`, with `userId` and `authUserDeleted` (false: Supabase Auth failed just now and `q_accounts` finishes it).
- `PATCH /me` logs one `info` line, `Phone number changed`, with `userId` (no number, no audit row: `profiles_audit` watches `role` only). When an order phone cannot be saved to a profile that had none, `saveFirstPhone` logs one `warn`, `Order phone not saved to the profile`, with `userId`, `requestId` and the database `code` only (`UNREACHABLE` when the save timed out or never reached the database); the order stands and the next order tries again.

## Error classes

| Error                                                                            | Thrown by                                                                                                                             | Answer                                                                      | Logged                                                                                                                             |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `AppError` (factories in `utils/errors.ts`)                                      | services, middleware                                                                                                                  | its status and code                                                         | 401/403, 423 and a first 429 `warn`; a repeat 429 (`AppError.logLevel`) and 426 `debug`; other 4xx `info`                          |
| `IntegrationError { provider, operation, retryable, cause }`                     | `utils/supabase.ts` `asDatabaseUnavailable` (the error handler applies it to every error), `middleware/auth.ts` (`JWKS_FETCH_FAILED`) | 503 `UPSTREAM_UNAVAILABLE`, `Retry-After: 5`                                | once, `error`; a repeat of an outage already logged (`repeat: true`: the staff board's feature read) is `debug`                    |
| `RetryableError`, `PermanentError`                                               | job handlers (`server/src/jobs/`)                                                                                                     | a retry or a dead letter ([JOBS.md](JOBS.md#handlers-and-the-runner))       | see [Jobs](#jobs)                                                                                                                  |
| `InvariantError` (a programmer error: a state assumed impossible)                | the job runner's impossible states; any code that asserts one                                                                         | a job is dead-lettered; in a request, 500 `INTERNAL` like any unknown error | once, `error`; the job runner and the request log (`Request failed`) add `invariant: true`                                         |
| `PostgrestError` `22001`, `22021`, `22P05`, `PGRST102` (a value the client sent) | `.throwOnError()` on a write or RPC                                                                                                   | 400 `VALIDATION_ERROR` ([API.md](API.md#error-codes))                       | `info`; `PGRST102` `warn` with `dbCode` (validation refuses a lone surrogate first, so one reaching PostgREST may be a server bug) |
| anything else                                                                    | –                                                                                                                                     | 500 `INTERNAL`                                                              | once, `error`                                                                                                                      |

The database counts as unreachable when a call fails in transport: with `.throwOnError()`, postgrest-js retries an
idempotent read three times (1, 2, 4 s) and then rethrows undici's own `TypeError: fetch failed`, whose `cause` is the
socket error; a non-throwing call returns an error with an empty `code` and that same message. Timeouts
(`TimeoutError`, `AbortError`) count too. The `error` line carries `err` (serialized with `errWithCause`, so the
whole chain appears: `err.cause.message`, `err.cause.cause.message`), `route`, `status`, `code` and `userId`.
pino-http runs with `wrapSerializers: false` so its own `err` serializer cannot drop the cause.

## Jobs

The job runner (`server/src/jobs/runner.ts`) is the boundary for a job, as the error handler is for a request: it logs
each outcome once. Every line about a message carries `queue`, `jobId`, `eventId`, `eventType`, `requestId` (the API request that raised the event) and `attempt` (a child
logger, also handed to the handler); never the payload.

| Line                       | Level   | Fields                            | When                                                                                                         |
| -------------------------- | ------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| "Job handled"              | `debug` | `durationMs`                      | the handler resolved and the message was deleted                                                             |
| "Job failed, retrying"     | `warn`  | `err`, `durationMs`, `retryInSec` | a retryable failure with attempts left                                                                       |
| "Job dead-lettered"        | `error` | `err`, `durationMs`, `invariant`  | the failure was recorded in `job_failures`: once, and only when `queue_dead_letter` says it took the message |
| "Job outcome not recorded" | `warn`  | `err`, `durationMs`               | the delete, retry or dead-letter call failed; the message comes back after its visibility timeout            |
| "Queue read failed"        | `warn`  | `err`, `queue`                    | once per outage                                                                                              |
| "Queue reachable again"    | `info`  | `queue`, `failedReads`            | the first good read after an outage                                                                          |

An empty poll logs nothing.

Notifications (P6.3, [JOBS.md](JOBS.md#notifications)) log these lines, all with structured fields and no endpoint,
key, title or body:

| Line                        | Level   | Fields                                       | When                                                                                                             |
| --------------------------- | ------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| "Push sent"                 | `info`  | `notificationId`, `subscriptionId`, `result` | once per push actually handed to the push service (`sent`, or `gone` when it revoked the device); P8.7 counts it |
| "Push skipped"              | `debug` | `notificationId`, `reason`                   | a `push.send` that was checked and not sent (`off`, `purged`, `unsubscribed`, `orphaned`, `stale`, `overtaken`)  |
| "Notification skipped"      | `debug` | `orderId`, `template`, `quiet`               | a template dropped for being `stale` or `overtaken`                                                              |
| "Push subscription saved"   | `info`  | `subscriptionId`                             | `POST /api/me/push-subscriptions` (request logger)                                                               |
| "Push subscription removed" | `info`  | `subscriptionId`                             | `DELETE /api/me/push-subscriptions/:id` (request logger)                                                         |

A failed send is logged once by the runner as "Job failed, retrying" or "Job dead-lettered"; its `err` is a fresh error
(`Push service answered <status>`), because the library's own error carries the endpoint.

### The worker process

The reconciler (`src/reconciler.ts`) is the same process code with its own handler, so the lines below are its own too,
told apart by `process`.

| Line                    | Level   | Fields                                                                                        | When                                                                                     |
| ----------------------- | ------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| "KhaNha worker running" | `info`  | `process` (`worker` or `reconciler`), `healthPort`, `queues`, `logLevel`, `version`, `commit` | the health port is listening (both job processes, `jobs/process.ts`)                     |
| "Worker loop crashed"   | `error` | `err`, `process`                                                                              | a `runQueue` loop threw (it should not); the process then exits 1                        |
| "Process metrics"       | `info`  | memory and queue totals ([above](#shipping-and-the-metrics-line))                             | every `PROCESS_METRICS_LOG_MS`                                                           |
| "Shutting down"         | `info`  | `signal`                                                                                      | SIGTERM or SIGINT, once: API and worker alike (`utils/shutdown.ts`); repeats are ignored |
| "Shutdown failed"       | `error` | `err`                                                                                         | the stop function rejected; exit 1                                                       |

`GET /health` and a failed `queue_metrics` read are deliberately not logged: it is a polling path, and the depth is
`null` in the body when the read fails. A handler's own lines (`notifyHandler`'s `info` "Order event", "Complaint event" and "Pre-order run closed" (`windowRunId`); `mediaHandler`'s `info` "Photo processed" with
`uploadId` and `variants`, and `warn` "Photo refused" with `uploadId` and `failure`, a photo that can never be processed; `info` "Media swept" with
`uploads` and `failed`, once a night, and `warn` "Media sweep skipped an upload" with `err` and `uploadId`:
expected, but worth noticing; `paymentsHandler`'s `info` "Payment event handled" and `error` "Refund needs manual review" with `refundId` and `attempts`, the last attempt of a refund, which then waits for a person; `whatsappHandler`'s `info` "WhatsApp photo stored" with
`messageId` and `uploadId`, and `warn` "WhatsApp photo not kept" with `messageId` and `reason`, never the media id or
its link; `info` "WhatsApp café chosen" with `eventRowId` and `storeId`, and `warn` "WhatsApp café picker not sent" with `err` and `eventRowId`) use the logger it is given.

### The reconciler

| Line                                           | Level   | Fields                                                                                                            | When                                                                                                |
| ---------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| "Reconciler healed"                            | `info`  | `paymentsConfirmed`, `paymentsFailed`, `refundsProcessed`, `refundsRequeued`, `unrefundedOrders`, `ordersSettled` | a sweep changed something; `debug` "Reconciler found nothing to heal" otherwise (every ten minutes) |
| "Paid order closed without a refund"           | `error` | `exceptionId`, `orderId`, `orderNumber`                                                                           | the sweep found a `PAID_ORDER_NOT_REFUNDED`, once per order: a bug                                  |
| "Reconciler could not check a payment"         | `warn`  | `err`, `orderId`                                                                                                  | the provider would not answer for one payment; the next sweep asks again                            |
| "Reconciler found a payment it cannot confirm" | `error` | `err`, `orderId`                                                                                                  | `confirmPaidOrder` raised an `InvariantError` (the amount does not match the total)                 |
| "Reconciler could not look up a refund"        | `warn`  | `err`, `refundId`                                                                                                 | the provider would not answer for one refund                                                        |
| "Reconciliation exception"                     | `error` | `exceptionId`, `kind`, `orderId`, `day`, `provider`                                                               | the nightly match recorded an exception; fires `…-reconciliation-exception`                         |
| "Settlement reconciled"                        | `info`  | `day`, `provider`, `matched`, `mismatched`, `feePaise`                                                            | once a night                                                                                        |
| "Settlement day already reconciled"            | `info`  | `day`, `provider`                                                                                                 | a repeated `recon.settlement` for a day that ran                                                    |
| "No payment provider to reconcile"             | `info`  | `day`                                                                                                             | `PAYMENT_PROVIDER=none`                                                                             |
| "Reconciliation event not handled"             | `warn`  | `eventType`                                                                                                       | a `recon.*` event the handler does not know                                                         |

The admin routes log `info` "Reconciliation exception resolved" (`exceptionId`, `kind`, `by`) and "Refund retried"
(`refundId`, `orderId`, `by`); a repeat logs nothing, and the note stays in `audit_log`.

## Client error reports

`lib/errorReporter.ts` listens for browser `error` and `unhandledrejection` events; `PageBoundary` reports caught
render bugs with kind `render` (component behavior: [COMPONENTS.md](COMPONENTS.md#layout-and-navigation)). The
reporter draws one random sample per page load and compares it with `useConfig().clientErrors.samplePercent`,
passed by `App` only after loaded or cached server configuration is available (`serverVersion !== 'unknown'`).
Errors before that first server sampling value are buffered, so the fallback percentage cannot bypass a configured
zero. With no cached configuration and a configuration outage, those reports stay unsent. A zero percentage
discards them; later configuration updates reuse the same random draw. The same error object is reported once,
with a pending browser report promoted to `render` when the boundary catches it.
Chunk-import failures are excluded by the shared `CHUNK_FAILURE` matcher in both the boundary and global handlers;
they retain the connection-error fallback and the boundary's constant client log message.

At most five reports are queued over a page load. Each is at most 4096 bytes of UTF-8 JSON, including escaping,
with message at most 500 characters, optional stack at most 3500, and route at most 200. The route comes only from
`location.pathname`. Before those field cuts, the client scans at most 8000 characters and replaces URL query
strings and fragments, JWTs, `sb_…` keys, `Bearer` values, email addresses (also `%40`-encoded, with `%` or `'` in
the local part) and phone numbers (10 to 15 digits with up to three spaces, dashes, dots, slashes or parentheses
between each two: `+91 - 98765 - 43210`, `98765/43210`; a lone date, time or order number stays, a date with its hour or a range of dates may not) with `[Redacted]`. A sensitive keyed value (`name=` or URL-encoded `name%3D`) is
removed through the end of its line, including spaces and semicolon cookie fragments. This deliberately over-redacts
rather than leaving a bearer token behind after removing its header name. `lib/errorReporter.test.ts` checks every
field in the server's `REDACT_PATHS`, complete header values and the encoded shapes. The scrub uses no regex
lookbehind: Safari before 16.4 cannot compile one, and the reporter would drop every report there
(`lib/regexSupport.test.ts` fails on a lookbehind anywhere in client source).

Reports are batched after 250 ms and flushed on `pagehide`. `services/clientErrors.ts` uses the normal `request()`
transport with `auth: false` and `keepalive: true`, retaining `X-Client-Version` without loading auth. Sending never
throws or retries and does not report its own failure. Startup installation and the app boundary are described in
[FRONTEND_STRUCTURE.md](FRONTEND_STRUCTURE.md#lazy-routes).

`POST /api/client-errors` ([API.md](API.md#post-client-errors)) writes one `warn` `Client error` line per report with
`{ kind, message, stack, route, at }`, plus the `clientVersion` every request line carries. Never `error`: a browser
cannot be allowed to page anyone. The body schema replaces anything shaped like a JWT, an `sb_…` key, a `Bearer`
value, a token, code or password in a URL parameter, an email address or a phone number (each matched loosely: a cut-short JWT, an encoded `%3D` or `%40`, an apostrophe in an address, a bracketed, slashed or spaced-dash phone; a lone date, time or order number is left alone, a date with its hour or a range of dates may not be) in `message`, `stack` and `route` (cut to its path) with `[Redacted]` before the line is written (redaction below covers keys, not
strings), behind the client's own scrub; `server/test/api/client-errors.safe.test.ts` fails if a token-shaped string
reaches the log, and the same for an email or phone; `test/unit/client-errors-scrub.safe.test.ts` fails for each encoded or unusual shape and keeps the scrub linear on crafted input. `at` is the client's clock, as sent. At most 5 reports per request and `RATE_LIMIT_CLIENT_ERRORS_MAX` requests per address per window.

## Never logged

The server redacts these paths to `[Redacted]` (`REDACT_PATHS` in `server/src/utils/logger.ts`, tested in
`server/test/logging.safe.test.ts`):

- `req.headers.authorization`, `req.headers.cookie`, `res.headers["set-cookie"]`
- `password`, `token`, `access_token`, `refresh_token`, `email`, `phone`, `SUPABASE_SECRET_KEY`, at the top level
  and one level down (`body.email`, `user.phone`, …)
- payment and pickup secrets, ahead of P5: `signature`, `checksum`, `secret`, `apiKey`, `api_key`, `key_secret`,
  `webhookSecret`, `webhook_secret`, `vpa`, `pickupCode`, `pickup_code`, `customerPhone`, `customer_phone`, and
  `headers.authorization` (an outbound call's headers), each at the top level and one level down
- WhatsApp (P7-B.3a): `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, a chat's id (`waId`,
  `wa_id`, `whatsappId`, `whatsapp_id`, `from_user_id`), the sender's number (`senderPhone`, `sender_phone`), a link
  code (`linkCode`, `code_hash`), and a message's text, which no line names at all. Webhook lines carry counts only
  (`received`, `stored`, `repeats`, `unknownNumber`, `limited`); a send logs `notificationId` and the template name;
  a Meta error keeps only its status and code, never the body (it may echo the recipient).
  Phone codes (P15 part 07): `otp` and `AUTH_SMS_HOOK_SECRET` are redacted at the top level and one level down; the Send SMS hook
  logs `Phone code sent` with the user id only, never the code or the number.
  `server/test/api/whatsapp.test.ts` fails if a number, a chat id, a code or a text reaches a log line. From P7-B.3b
  also the name WhatsApp shows for a sender (`senderName`, `sender_name`); the bot logs only the event row id and
  what it did, a staff reply only the store, the chat id, the member and `photo` (a boolean: a photo was sent), and `server/test/api/whatsappChat.test.ts`
  fails if a text or a name reaches a line.
- Web Push (P6.3): `VAPID_PRIVATE_KEY`, and a push subscription's `endpoint` (a capability URL: whoever has it can push
  to that device) and `p256dh` (its encryption key), each at the top level and one level down

An invite token travels in the request body (`POST /api/me/invites/accept` and `POST /api/me/brand-invites/accept`) and comes back once in the answer of `POST /api/stores/:storeId/invites` and of `POST /api/admin/brands/:brandId/invites` (the admin's `Owner invite created` line carries ids only, and the answer is `no-store`); `token` and `*.token` are in the list above, and `server/test/api/team-logs.test.ts` fails if a token reaches a log line. The shared link carries the token in the URL fragment (`/join#<token>`, `/join/owner#<token>`), which a browser never sends, so it is in no request line or access log either ([PERMISSIONS.md](PERMISSIONS.md#team-invites-and-removals)).

Redaction only covers object keys. Never put a token, password, email or phone number into a message string, and
never log a whole request body. The client `logger` does no redaction: never pass tokens or PII to it. The browser
error reporter's separate scrub does not make arbitrary console logging safe.
