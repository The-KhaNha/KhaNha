# Payments

How the API talks to a payment provider (P5.1), and how the platform accounts for every rupee ([the ledger](#the-ledger),
P5.6). The plan is [`plans/P5_PAYMENTS.md`](../plans/P5_PAYMENTS.md). Today
only the fake provider exists. `POST /api/checkout` starts a payment ([Checkout](#checkout)), but nothing confirms one yet
(PR 08) and the webhook route arrives in PR 10: the old `POST /api/orders` still uses `payment.service.ts`
([API.md](API.md#post-orders)). Until a provider is live, customers pay at the counter and the app says so
([ARCHITECTURE.md](ARCHITECTURE.md#61-end-to-end), "Paying at the counter").

Code: `server/src/integrations/payments/` (`port.ts`, `fake.ts`, `index.ts`), `server/src/routes/fakeGateway.routes.ts`,
`server/src/controllers/fakeGateway.controller.ts`, `server/src/schemas/fakeGateway.schema.ts`.

## The port

`PaymentGateway` (`port.ts`) is the only thing the rest of the API knows about a provider.

| Member                                                                             | Does                                                                                                                                          |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider`                                                                         | the `PaymentProvider` name (`'fake'` today); stored with a payment so later calls reach the same adapter                                      |
| `createOrder({ orderId, amountPaise, customer, returnUrl, notifyUrl, expiresAt })` | `{ gatewayOrderId, session }`; `session` is `{ mode: 'redirect', url }`. Idempotent on `orderId` (ours): a retry returns the first order      |
| `getOrderStatus(gatewayOrderId)`                                                   | `{ gatewayOrderId, status: 'PENDING' \| 'PAID' \| 'FAILED', amountPaise }`                                                                    |
| `verifyWebhook(rawBody, headers)`                                                  | the verified `GatewayEvent` (`payment` or `refund`: ids and states only), or `null` for a bad signature or an unknown body shape              |
| `refund({ gatewayOrderId, refundId, amountPaise, note })`                          | `{ refundId, status: 'PENDING' \| 'PROCESSED' \| 'FAILED', amountPaise }`. Idempotent on `refundId` (ours): a repeat returns the first refund |
| `getRefund(gatewayOrderId, refundId)`                                              | the same shape, read back                                                                                                                     |

Rules for every adapter:

- **Paise everywhere.** Amounts are integer paise in and out; only an adapter converts to its provider's unit.
- **Our ids are the idempotency keys.** A retried create or refund cannot charge or refund twice.
- **A provider that cannot be reached, or refuses, is an `IntegrationError`** (`utils/errors.ts`; `retryable` says
  whether asking again can help). Never swallow it, and wrap the cause with `{ cause }`
  ([LOGGING.md](LOGGING.md)).
- **The webhook body is read raw.** `verifyWebhook` takes the bytes the provider signed, never a re-serialized object.

## Choosing a provider

| Call                   | Use                                                                                                                                                             |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `paymentGateway()`     | a new checkout. Reads `PAYMENT_PROVIDER` on every call. With `none` it throws `paymentsNotEnabled()`, 409 `PAYMENTS_NOT_ENABLED` ([API.md](API.md#error-codes)) |
| `gatewayFor(provider)` | a payment that already exists (status checks, refunds, reconciliation): its own provider, never the default. Each adapter is built once, as `mediaStore()` is   |

`PAYMENT_PROVIDER` is `none` or `fake`; unset, it is `none` in production and `fake` elsewhere
([CONFIGURATION.md](CONFIGURATION.md#deployment-settings), [DEPLOYMENT.md](DEPLOYMENT.md#server-environment-variables)).
`productionProblems` in `utils/env.ts` refuses `fake` when `APP_ENV=production`: the API and worker exit. Nothing else
in the API needs a provider, so production starts and serves menus with `none`.

## The fake provider

A provider of our own for local development, CI and staging. It marks orders paid with no money, so production
refuses it.

**Decision.** The fake keeps its orders in the `fake_gateway_orders` table ([SCHEMA.md](SCHEMA.md#fake_gateway_orders)),
not in memory, because the API, the worker and the reconciler are separate processes that must see the same payment.
The cost is one table that exists in production, empty.

- **Session.** `createOrder` returns `{ mode: 'redirect', url: '/api/fake-gateway/<gatewayOrderId>' }`, same origin as
  the app (`/api` is proxied to the API in every environment).
- **Page.** `GET /api/fake-gateway/:gatewayOrderId` serves plain HTML with no script and no style: the amount in
  paise, the status and three buttons. Each button is a form post. Routes: [API.md](API.md#fake-gateway-non-production).
- **Outcomes.** `pay` sets `PAID`, `fail` sets `FAILED`, `pending` leaves it `PENDING`; the browser then goes to the
  order's `returnUrl` (303). A paid order stays paid, as at a real provider.
- **Refunds.** `fake_gateway_refund` ([SCHEMA.md](SCHEMA.md#fake_gateway_refund)) refunds a paid order only, never
  more than was paid in total, idempotently on our refund id; the refunds are a jsonb object keyed by that id. A refusal
  or an unknown order is an `IntegrationError` that is not retryable.
- **Signing.** A webhook is signed with HMAC-SHA256 of the raw body, hex, in the `x-fake-signature` header, keyed by
  `FAKE_GATEWAY_SECRET` (`signFakeWebhook`). The secret defaults only when `APP_ENV=local`; when it is unset (staging
  without it) the fake signs nothing and verifies no webhook. The page does not post its webhook yet: that arrives
  with the webhook route in P5 PR 10.
- **Retention.** `purge_fake_gateway_orders` deletes rows older than 7 days nightly, in its
  own pg_cron job, `purge-fake-gateway-orders` ([JOBS.md](JOBS.md#schedules)).

To pay locally: with `PAYMENT_PROVIDER` unset (so `fake`) and the API running, open the session URL
(`http://localhost:8000/api/fake-gateway/<gatewayOrderId>`) and press Pay. `POST /api/checkout` returns that session
(`payment.session.url`); tests and scripts may also create the order through `fakeGateway().createOrder(...)`.

## The contract suite

`server/test/unit/payments-port.contract.ts` exports `gatewayContract(make, driver)`, the suite every adapter must
pass. It is not a `.test.ts` file: each adapter's test calls it with a factory and a `GatewayDriver` (`pay` does what a
person would at the provider's page; `signedWebhook` signs a body as the provider would). The fake runs it in
`server/test/api/payments-fake.test.ts`; a real adapter's PR runs it against the provider's sandbox. It checks that:

- creating an order twice with one `orderId` returns one gateway order, a `redirect` session and `PENDING`;
- a status read of an unknown id fails as an `IntegrationError`;
- a refund is idempotent on our refund id, never exceeds what was paid, and an unpaid order refuses one;
- a signed webhook verifies to its event and a tampered body, or one with no signature, verifies to `null`.

Tests: [TESTING.md](TESTING.md).

## The ledger

A double-entry ledger in Postgres (P5.6) records what the platform holds and owes, order by order. Nothing posts to
it yet: the money transitions that do (confirming a payment, settling an order, refunds) arrive from P5 PR 05 on, and
no route reads it. Tables, columns and grants: [SCHEMA.md](SCHEMA.md#ledger_accounts).

**Rules.**

- **Only SQL posts, and only through `post_journal`.** A money transition calls it inside its own transaction, so an
  order's state and its money move together or not at all. The API's secret key may read the ledger and nothing more;
  `post_journal` (security definer) writes as the owner.
- **A transaction balances.** Its debits equal its credits, every line is a whole, positive number of paise, and it
  has at least two lines. Anything else is refused and leaves nothing behind.
- **A posting never changes.** Triggers refuse an update, delete or truncate of an entry or a transaction, the
  owner's included. A mistake is corrected by a new, reversing transaction. The one way past is the demo reset
  (`reset_demo_orders`), which wipes the ledger with the orders it points at, and only on a database marked local or
  staging (`database_environment`): production is never marked, so even the secret key cannot wipe its money.
- **Idempotent by key.** Each transition passes a key that names the event (for example `payment:<orderId>`). A
  repeat, or a concurrent second call, returns the first transaction and posts nothing. The same key for another kind
  or order is refused (`LEDGER_KEY_REUSED`).

**Accounts.** One of each for the platform, created by the migration, and one `VENDOR_PAYABLE` per store, made on its
first posting.

| Account            | Normal side | Holds                                                        |
| ------------------ | ----------- | ------------------------------------------------------------ |
| `GATEWAY_CLEARING` | debit       | money at the gateway: paid in, not yet refunded or paid out  |
| `CUSTOMER_FUNDS`   | credit      | customers' money held for orders not yet settled or refunded |
| `VENDOR_PAYABLE`   | credit      | what is owed to a store for its settled orders               |
| `PLATFORM_REVENUE` | credit      | the platform's commission                                    |
| `GATEWAY_FEES`     | debit       | the gateway's fees, from its settlement report               |
| `REFUNDS_PAYABLE`  | credit      | refunds decided and not yet processed by the gateway         |

`ledger_balances` gives each account's debits, credits and balance on its normal side.

**Postings.** A ₹200 order at 10% commission, in paise (the roadmap's table; each arrives with the PR that builds
its transition):

| Event                                   | Debit                         | Credit                                                                  |
| --------------------------------------- | ----------------------------- | ----------------------------------------------------------------------- |
| payment confirmed                       | `GATEWAY_CLEARING` 20000      | `CUSTOMER_FUNDS` 20000                                                  |
| order `COLLECTED` or `EXPIRED`          | `CUSTOMER_FUNDS` 20000        | `VENDOR_PAYABLE(store)` 18000, `PLATFORM_REVENUE` 2000                  |
| full refund requested (before settling) | `CUSTOMER_FUNDS` 20000        | `REFUNDS_PAYABLE` 20000                                                 |
| refund processed                        | `REFUNDS_PAYABLE` 20000       | `GATEWAY_CLEARING` 20000                                                |
| vendor paid                             | `VENDOR_PAYABLE(store)` 18000 | `GATEWAY_CLEARING` 18000                                                |
| gateway fee                             | `GATEWAY_FEES` n              | `GATEWAY_CLEARING` n                                                    |
| cancellation with a 50% fee kept        | `CUSTOMER_FUNDS` 20000        | `REFUNDS_PAYABLE` 10000, `VENDOR_PAYABLE` 9000, `PLATFORM_REVENUE` 1000 |

**Integrity.** `ledger_integrity()` returns one row per violation; none is healthy. Every money function's test file
asserts it is empty at its end, and the reconciler runs it nightly (P5 PR 21).

| Violation                | Means                                                                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNBALANCED_TRANSACTION` | a transaction whose debits and credits differ, or with fewer than two entries                                                                                                |
| `NEGATIVE_BALANCE`       | `CUSTOMER_FUNDS` or `REFUNDS_PAYABLE` below zero: more paid out than was ever held                                                                                           |
| `ORDER_FUNDS_MISMATCH`   | an order with postings holds the wrong amount in `CUSTOMER_FUNDS`: its whole total while `AWAITING_ACCEPTANCE`, `PLACED`, `PREPARING` or `READY`, nothing in any other state |

## Cancellation policies

What a customer gets back when they cancel (P5.8, P5 PR 04). Each store has versions of a policy, one active; a store
with none uses `STANDARD` as version 0 (decision D15). Every order keeps the policy it was placed under
(`orders.policy_snapshot`), and a cancellation is always judged on that snapshot, never on the store's policy of the
day. The customer cancels with [`POST /api/orders/:id/cancel`](API.md#post-ordersidcancel) (P7-B PR 05b) for an order
with no online payment, the only kind the app places today: there is nothing to refund, and the minutes count from
placing. Cancelling a paid order, with its refund, arrives in PR 16.

Code: `server/src/domain/cancellation.ts` (pure: the templates, the guardrails, the sentence, the evaluator),
`server/src/services/policy.service.ts`, `server/src/schemas/cancellationPolicy.schema.ts`; the table and
`set_cancellation_policy` are in [SCHEMA.md](SCHEMA.md#cancellation_policies); the route is
[`PUT /api/stores/:storeId/cancellation-policy`](API.md#put-storesstoreidcancellation-policy).

**Rules.** A policy is a list of rules, each for one stage (`AWAITING_ACCEPTANCE`, `PLACED`, `PREPARING`, `READY`):
whether the customer may cancel, the refund in whole percent, and optionally `withinMinutesOfPayment`. For the
order's stage, the first rule that matches wins; a stage ends with a rule without a window, which always matches.

| Template | Before acceptance | Placed                    | Preparing   | Ready      |
| -------- | ----------------- | ------------------------- | ----------- | ---------- |
| Flexible | 100%              | 100%                      | no          | no         |
| Standard | 100%              | 100% for 1 min\*, then no | no          | no         |
| Strict   | 100%              | no                        | no          | no         |
| Custom   | 100% (fixed)      | the store's rules         | the store's | no (fixed) |

**No fees** (P7-B.7). A store may charge for a cancellation only if it pays the same when it cancels (Consumer
Protection (E-Commerce) Rules 2020, rule 4(8)). So no template keeps a fee, and the site's maximum is 0 until a lawyer
agrees to another number: a customer's cancellation is refused or refunds everything. The fee's ledger lines above
stay, unused. A saved Custom policy that keeps a fee refunds everything for every cancellation it allows, until the store
saves another.

\* **Standard's free time** is the site setting `standard_cancel_minutes` (1 to 60, default 1;
[CONFIGURATION.md](CONFIGURATION.md)), edited in the admin's Site settings. A named template's rules are worked out on
every read, never taken from the store's saved row, so a change reaches every store on Standard at once. An order keeps the minutes it was placed with in its snapshot. The free time ends early when the store starts preparing. The policy's `version` does not change with the setting, so a checkout
also sends the summary the customer read (`policySummary`), and a different one today is 409 `POLICY_CHANGED`.

**Guardrails** no policy can override. `validateRules` checks a policy when it is saved (a 400 naming each problem);
`evaluateCancellation` enforces only the first four below on every evaluation, so a bad snapshot still cannot refund
wrongly on those. The last one (ordering, a complete fallback, refunds that never grow) is save-time only: the
evaluator takes the first matching rule and does not recheck it, so a malformed snapshot is not caught there.

- the restaurant's fault refunds 100%: a rejection, an acceptance time-out, missing stock, a breach of the promised
  time, a store's cancel, a late payment that lost its stock; while the order is live (`AWAITING_ACCEPTANCE` to
  `READY`) only: a finished order is never cancelled again, not even by the store, so it is never refunded twice
  (a late payment is refunded by `confirm_payment` itself, not through `evaluateCancellation`);
- before acceptance the customer may always cancel, for 100%;
- at `READY` the customer may not cancel (the pickup window applies, PR 18);
- the fee is never above the site setting `max_cancellation_fee_percent` (0,
  [CONFIGURATION.md](CONFIGURATION.md)): a custom rule that keeps more is refused when saved; a maximum lowered after a policy was
  saved raises the refunds the store shows and the refunds evaluated alike, so the sentence and the refund agree;
- save-time only: a refund never grows as the order moves on: within a stage the windows only shrink it, and a stage's
  worst outcome is at least the next stage's best.

**The sentence.** `summarise(rules)` writes what the customer reads at checkout, from the rules; a store never types
it. Flexible: "Before preparing starts: a full refund. No cancellation once preparing starts." Standard: "Before
preparing starts: a full refund within 1 minute of paying, then no cancellation."
Strict: "No cancellation once your order is placed."

**Versions.** `set_cancellation_policy` writes the next version and retires the last in one transaction under the
store's lock, audits it (`cancellation_policy.changed`) and emits `policy.changed`; saving the active policy again
changes nothing. A version is never edited afterwards. A new branch starts with its brand template's active policy
as its own version 1 (`create_store_from_template`); there is no push of a policy to existing branches: each store's
manager or owner sets it there.

## Holds

A checkout takes its stock at once and keeps it while the customer pays (P5.2, P5 PR 05). The order is `PENDING_PAYMENT`
with `hold_expires_at` set to `hold_ttl_seconds` from the moment the order is written; its lines' `reserved_quantity` records what it took. The hold is
the stock, held in the database: nothing in the API keeps a timer.

Code: SQL only. `create_checkout`, `abandon_checkout`, `expire_holds`, `run_order_deadlines` and `purge_cron_history`
are in [SCHEMA.md](SCHEMA.md#create_checkout); the schedules are in [JOBS.md](JOBS.md#schedules). The checkout route
that calls `create_checkout` is `POST /api/checkout` ([Checkout](#checkout)); `place_order` still calls it too, through the old route.

- **Taking it.** `create_checkout` is `place_order`'s body (stock, prices, modifiers, store open and pause checks),
  with the order left unpaid. Two checkouts for the last unit race inside the transaction and one wins. A checkout
  waits for an item whose stock an abandon is already returning (the abandon holds that item's lock), so that unit is
  not refused. A checkout that locks a sold-out item before the abandon does can still be refused.
- **Length.** The site setting `hold_ttl_seconds` (default 600, 120 to 1800;
  [CONFIGURATION.md](CONFIGURATION.md#site-settings)).

  **Decision D13.** Context: a hold must outlast a payment but not lock a scarce item for long. Decision: a default of
  10 minutes, an admin edits it between 2 and 30, revisited with the spike's numbers. Consequence: a customer who
  pays after the hold ends gets a late payment (PR 08), not an order.

- **Expiry.** pg_cron runs `run_order_deadlines()` every minute, which calls `expire_holds`: up to 200 expired holds,
  oldest first, `for update skip locked`. Each becomes `ABANDONED` with reason `HOLD_EXPIRED` and its stock goes back.
  A hold is therefore normally released within about a minute after it ends, not at the second. More than 200 due
  holds leave the rest for later runs, and a locked hold is skipped; neither is guaranteed to be taken by the very next
  run, so release can take longer.
- **Abandon.** `abandon_checkout(order, reason)` ends a `PENDING_PAYMENT` order as `ABANDONED` for `HOLD_EXPIRED`,
  `CUSTOMER_CANCELLED` or `PAYMENT_FAILED`. Stock goes back exactly once and in full, even past the stock cap. A
  repeat is a no-op (`false`, no event); any other status is `INVALID_STATUS_TRANSITION`. With `p_release_key` the
  idempotency key is freed, so the customer's retry starts a new checkout. It emits `order.abandoned`
  ([JOBS.md](JOBS.md#order-events)).
- **The policy snapshot.** With a policy version, `create_checkout` refuses with `POLICY_CHANGED` when the store's
  active version is no longer the one the customer was shown, and otherwise stores the policy as shown
  (`orders.policy_snapshot`, the site's maximum fee applied) and its id. Every later cancellation is judged by that
  snapshot ([Cancellation policies](#cancellation-policies)). `place_order` stores it too since P7-B PR 05b, without the
  version check (the old route asks for no consent); orders from before that have none and their customers cannot cancel.
- **The old route.** `place_order` now calls `create_checkout` and at once marks the order `PLACED` and paid, so it
  leaves an `order.checkout_started` event as well as `order.placed`.

## Checkout

`POST /api/checkout` ([API.md](API.md#post-checkout), P5.3, P5 PR 06) turns a cart into an unpaid order and a payment
session. Code: `server/src/services/checkout.service.ts`; the table and the SQL are in
[SCHEMA.md](SCHEMA.md#payments).

1. **Provider check.** `paymentGateway()` first: `none` is 409 `PAYMENTS_NOT_ENABLED` before anything is held. A
   store without the `real_payments` flag will answer the same once a real provider adapter exists (the flag and its
   check arrive with that adapter; today the only provider is the fake one).
2. **Checks and pricing.** The same as `POST /orders` (`readOrderInputs`, `priceOrder`), then the policy version: the
   one sent must be the store's active one, else 409 `POLICY_CHANGED`. The snapshot kept is the policy as shown to the
   customer, the site's maximum fee applied ([Cancellation policies](#cancellation-policies)).
3. **`create_checkout`.** Holds the stock and writes the order `PENDING_PAYMENT` ([Holds](#holds)).
4. **`gateway.createOrder`**, outside any transaction (a slow provider must not hold row locks). `returnUrl` is the
   first `CLIENT_ORIGIN` + `/orders/<id>`; `notifyUrl` is the first `CLIENT_ORIGIN` + `/api/webhooks/<provider>` (the app
   and the API share one origin, `/api` is proxied). The provider's create is idempotent on our order id.
5. **`attach_payment`.** Records the provider's order under the order's lock. If the hold ended meanwhile: 409
   `CHECKOUT_EXPIRED`.

**The promised time.** The order's `estimated_ready_at` (P6 PR 1) is the wait `domain/eta.ts` computes for this cart and the queue (`eta.service.estimateFor`, through `order.service.cartEta`), not a store constant: `createOrder` counts the queue again at placement and passes that estimate's `high` to `place_order` as `p_promised_minutes`. It is a new estimate, so it can differ from the one `POST /api/checkout/quote` showed ([API.md](API.md#post-checkoutquote)) if the queue moved in between. The settings are in [CONFIGURATION.md](CONFIGURATION.md#store-settings). `confirm_payment` (P5 PR 08) will pass the same promise when it moves a paid checkout to `PLACED`.
**Failure.** If step 4 fails, the service calls `abandon_checkout(..., 'PAYMENT_FAILED', p_release_key)`: stock back,
`idempotency_key` freed, so a retry with the same key starts afresh, and the answer is 503 `PAYMENT_UNAVAILABLE`. If
another request with the same key has attached a payment meanwhile, the abandon changes nothing and that checkout
stays payable through the other request's session; this request still answers 503. If the process dies between steps
3 and 5, the hold expires by itself ([Holds](#holds)).

**Replay.** The same key and request answer the same order and a session for it again while it is `PENDING_PAYMENT`
(steps 4 and 5 are idempotent), so a retried request after a lost response finds its payment.

**Abandon.** `POST /api/orders/:id/abandon` ([API.md](API.md#post-ordersidabandon)) lets the customer end an unpaid
checkout; it keeps the key.
