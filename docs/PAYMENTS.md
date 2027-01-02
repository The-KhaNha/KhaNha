# Payments

How the API talks to a payment provider (P5.1), and how the platform accounts for every rupee ([the ledger](#the-ledger),
P5.6). The plan is [`plans/P5_PAYMENTS.md`](../plans/P5_PAYMENTS.md). Today
only the fake provider exists. Every order is `POST /api/checkout` ([Checkout](#checkout)), paid at the provider, then
confirmed ([Confirming a payment](#confirming-a-payment)); `POST /api/orders` is gone. Production runs
`PAYMENT_PROVIDER=none` and refuses a checkout (409 `PAYMENTS_NOT_ENABLED`) until go-live; it accepts `razorpay` with
live keys, and then only stores with the `real_payments` flag take money ([Checkout](#checkout), step 1).

Collecting or expiring a paid order settles it ([Settlement](#settlement-and-the-pickup-window)); a cancel refunds
([Refunds](#refunds)).

Code: `server/src/integrations/payments/` (`port.ts`, `fake.ts`, `index.ts`), `server/src/routes/fakeGateway.routes.ts`,
`server/src/controllers/fakeGateway.controller.ts`, `server/src/schemas/fakeGateway.schema.ts`, `server/src/services/payment.service.ts`, `server/src/controllers/webhook.controller.ts`, `server/src/jobs/payments.ts`.

## The port

`PaymentGateway` (`port.ts`) is the only thing the rest of the API knows about a provider.

| Member                                                                             | Does                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `provider`                                                                         | the `PaymentProvider` name (`'fake'` today); stored with a payment so later calls reach the same adapter                                                                                                     |
| `createOrder({ orderId, amountPaise, customer, returnUrl, notifyUrl, expiresAt })` | `{ gatewayOrderId, session }`; `session` is `{ mode: 'redirect', url }`. Idempotent on `orderId` (ours): a retry returns the first order                                                                     |
| `getOrderStatus(gatewayOrderId)`                                                   | `{ gatewayOrderId, status: 'PENDING' \| 'PAID' \| 'FAILED', amountPaise, method }` (`method`: `upi`, `card`, … for analytics only)                                                                           |
| `verifyWebhook(rawBody, headers)`                                                  | the verified `GatewayEvent` (`payment` or `refund`: ids and states only, with the provider's own `eventId` for the delivery), or `null` for a bad signature or an unknown body shape                         |
| `refund({ gatewayOrderId, refundId, amountPaise, note })`                          | `{ refundId, gatewayRefundId, status: 'PENDING' \| 'PROCESSED' \| 'FAILED', amountPaise }` (`gatewayRefundId`: the provider's reference). Idempotent on `refundId` (ours): a repeat returns the first refund |
| `getRefund(gatewayOrderId, refundId)`                                              | the same shape, read back; `null` when the provider has no refund under our id (the refund job creates it only then)                                                                                         |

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

`PAYMENT_PROVIDER` is `none`, `fake`, `cashfree` or `razorpay`; unset, it is `none` in production and `fake` elsewhere
([CONFIGURATION.md](CONFIGURATION.md#deployment-settings), [DEPLOYMENT.md](DEPLOYMENT.md#server-environment-variables)).
`productionProblems` in `utils/env.ts` refuses `fake` and `cashfree` when `APP_ENV=production`, and `razorpay` with test
keys: the API and worker exit. Nothing else in the API needs a provider, so production starts and serves menus with `none`.

**Razorpay now, Cashfree later** (the user, 24 December 2026). Razorpay is the provider for go-live and is temporary;
Cashfree is the planned one, so its adapter stays in the code and keeps passing the contract suite. Nothing about a
payment depends on the default: each payment keeps its own `provider`, so refunds and status checks of Razorpay payments
still go to Razorpay after a switch (`gatewayFor`). Switching needs, before `PAYMENT_PROVIDER=cashfree` in production:
Cashfree accepted by `productionProblems` (its `CASHFREE_ENV=production` rule already holds), Cashfree's `listSettlements`
for the nightly match (not built: the night's run fails loudly under `cashfree`), its checkout origins in
`PAYMENT_SDK_ORIGINS`, live keys and the webhook URL, and a test-mode run on staging first.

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
  without it) the fake signs nothing and verifies no webhook. Using the page also posts a signed
  `payment` webhook to the order's `notifyUrl`, fire and forget (`postFakeWebhook`; a failure is logged `warn`, "Fake
  webhook not delivered" or "Fake webhook refused"), as a provider would; the browser's return confirms the payment too.
- **Retention.** `purge_fake_gateway_orders` deletes rows older than 7 days nightly, in its
  own pg_cron job, `purge-fake-gateway-orders` ([JOBS.md](JOBS.md#schedules)).

To pay locally: with `PAYMENT_PROVIDER` unset (so `fake`) and the API running, open the session URL
(`http://localhost:8000/api/fake-gateway/<gatewayOrderId>`) and press Pay. `POST /api/checkout` returns that session
(`payment.session.url`); tests and scripts may also create the order through `fakeGateway().createOrder(...)`.

## Cashfree (the sandbox spike)

P4's first sandbox adapter (#323): `integrations/payments/cashfree.ts`, merged dark. Cashfree is the planned
provider once Razorpay's interim go-live is over ([ADR-003](adr/003-payment-aggregator-chosen-in-p4.md)). It runs with Cashfree's **test** keys on staging and a developer's
machine, and nowhere money is real: `productionProblems` refuses `PAYMENT_PROVIDER=cashfree`, and `CASHFREE_ENV`
stays `sandbox` until the switch to Cashfree. Facts are from cashfree.com/docs, API version `2026-01-01`.

- **Keys.** `CASHFREE_APP_ID` and `CASHFREE_SECRET_KEY`, the test environment's App ID and Secret Key (merchant
  dashboard, Test mode, Developers → API Keys; Cashfree generates test keys before the account is activated). The env
  schema refuses `PAYMENT_PROVIDER=cashfree` without both. Sent as `x-client-id` and `x-client-secret` with
  `x-api-version`; never logged.
- **Units and ids.** Cashfree takes decimal rupees (`order_amount: 123.45`): `paiseToDecimalRupees` and
  `decimalRupeesToPaise` in `utils/money.ts` convert, exactly. Our order id is Cashfree's `order_id`, so it is the
  `gatewayOrderId`; our refund id loses its dashes for Cashfree's `refund_id` (at most 40 characters) and is
  regrouped on the way back.
- **Session.** Cashfree has no plain checkout URL. `createOrder` returns
  `{ mode: 'sdk', provider: 'cashfree', sessionId, environment }`: the checkout page loads Cashfree's JS SDK only then
  and calls `checkout({ paymentSessionId, redirectTarget: '_self' })`; Cashfree returns the browser to our
  `returnUrl`. The web image's CSP allows the SDK's hosts only when `PAYMENT_SDK_ORIGINS` is set
  ([DEPLOYMENT.md](DEPLOYMENT.md)).
- **Idempotency.** A retried create is Cashfree's 409 `order_already_exists`; the adapter reads the first order back
  and refuses it if the amount differs. A retried refund under the same id is read back the same way.
- **Customer.** Cashfree requires `customer_phone` (ten digits; the adapter keeps the last ten) and an alphanumeric
  `customer_id` (our user id without dashes). Checkout always has the phone.
- **Calls.** `fetch` with a 10 s deadline. Reads are retried up to three times on a transport failure, a 429 or a 5xx;
  writes never. Every failure is an `IntegrationError` (`provider: 'cashfree'`): retryable when Cashfree could not be
  reached or answered 429/5xx, not otherwise. One `debug` line per call: operation, status, duration.
- **Status.** `ACTIVE` is `PENDING`, `PAID` is `PAID`, `EXPIRED` and `TERMINATED` are `FAILED`. A paid order's method
  is the `payment_group` of its `SUCCESS` payment (`GET /orders/{id}/payments`).
- **Webhooks.** `POST /api/webhooks/cashfree`. The signature is Base64 of HMAC-SHA256 over `x-webhook-timestamp`
  followed by the raw body, keyed by the Secret Key, compared in constant time. Cashfree sends no delivery id, so the
  inbox key is the attempt with its state: `payment:<cf_payment_id>:<payment_status>` or
  `refund:<cf_refund_id>:<refund_status>`. The event is read from the payload's `data.payment` or `data.refund`, not
  from its `type`. `SUCCESS` is `PAID`; `FAILED`, `USER_DROPPED`, `CANCELLED` and `VOID` are `FAILED`. A refund's
  `SUCCESS` is `PROCESSED`, `CANCELLED` and `REJECTED` are `FAILED`, the rest `PENDING`.
- **Switching it on.** A client built before the `sdk` session mode only follows `session.url`, so an open tab of it
  could hold a checkout it cannot pay. Before `PAYMENT_PROVIDER` names an SDK provider on an environment, raise
  `min_client_version` to the first release with this adapter ([API.md](API.md#client-version-gate)): a user step, as
  in [DEPLOYMENT.md](DEPLOYMENT.md). A checkout made under the previous provider keeps it, replay included.
- **Test on staging, live in production** (the user, 22 December 2026). With `PAYMENT_PROVIDER=cashfree` the env schema
  requires `CASHFREE_ENV=sandbox` wherever `APP_ENV` is local or staging, and `production` only in production, so
  staging's keys can never reach Cashfree's live API; production still refuses the provider until G1.
- **Not yet known.** Whether Cashfree accepts a hold-length `order_expiry_time`, and how the sandbox sets a refund's
  outcome from `refund_note` (its docs say `SUCCESS`, `FAILED`, `PENDING`): the live run on staging records both.
  Create Refund needs the caller's IP whitelisted (403 `ip_not_whitelisted`): staging's egress address goes on
  Cashfree's list before refunds are tried.

Tests: `server/test/unit/payments-cashfree.safe.test.ts` runs the contract suite against an emulator of Cashfree's
documented API, then its unit conversion, headers, retries and webhook mapping; with test keys in `server/.env` it also
runs the parts a test can drive against the real sandbox (creating, reading, refusing a changed amount).

## Razorpay (the test-mode spike)

P4's Razorpay adapter (#327), the interim live provider since #370: `integrations/payments/razorpay.ts`, beside
Cashfree's, which stays for the later switch. Staging and developers' machines run it with **test** keys; production
accepts it with live keys, and takes real money only at stores with the `real_payments` flag. Facts are from razorpay.com/docs/api
(orders, refunds, webhooks), read 21 December 2026.

- **Keys.** `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` (dashboard, Test Mode, Account & Settings → API Keys), sent as
  Basic auth, and `RAZORPAY_WEBHOOK_SECRET`, the secret typed beside the webhook URL in the dashboard. The env schema
  refuses `PAYMENT_PROVIDER=razorpay` without all three. **Staging is always test mode, production always live** (the
  user, 22 December 2026): the key id must be `rzp_test_…` wherever `APP_ENV` is local or staging and `rzp_live_…` in
  production. Test or live is the key itself: one base URL,
  `https://api.razorpay.com/v1`. The key id is public (Checkout.js is given it); the two secrets are never logged.
- **On staging.** `envs/staging` sets `PAYMENT_PROVIDER=razorpay` and Razorpay's `PAYMENT_SDK_ORIGINS` in Parameter
  Store; the three keys live in the secret `khanha/staging/app`, set **before** that apply reaches the host (the API
  will not start with `razorpay` and no keys). In Razorpay's dashboard, Test Mode: the webhook
  `https://staging.khanha.in/api/webhooks/razorpay` with the five events below and the secret typed there as
  `RAZORPAY_WEBHOOK_SECRET`; automatic capture on. After the apply, infra.yml starts
  deploy-staging's reload, which renders the new parameters on the host (`scripts/ci/deploy-reload.sh`).
- **Switching away, or rolling back.** The nightly job carries only the day; the worker reads the provider when it
  runs. Before `PAYMENT_PROVIDER` leaves `razorpay` on staging, or a release without this adapter is put back: (1) let
  Razorpay's work finish: no `payments` row of provider `razorpay` in `CREATED` or `PENDING` and no refund of one short
  of `PROCESSED` (the sweep and the webhooks finish them; a stuck one goes through the runbook below); (2) let the
  night after the last Razorpay payment run, or run each missed day by hand with Razorpay still selected
  (`select public.emit_recon_settlement('<day + 1>T12:00:00+05:30', false)` emits `recon.settlement` for that day
  alone: without `false` it also queues the three days before it, which could run after the switch) and check
  that `recon_runs` holds a `razorpay` row for it. Only then switch. Switching back later does not catch a day up by
  itself: emit it again as in (2).
- **Units and ids.** Razorpay takes paise: nothing is converted. Razorpay names the order (`order_…`, the
  `gatewayOrderId`); ours is its `receipt` (at most 40 characters). Razorpay does **not** keep receipts unique: a
  repeated one makes another order (seen in test mode, 22 December 2026), and `GET /orders?receipt=` lags by seconds.
- **Session.** `createOrder` returns `{ mode: 'sdk', provider: 'razorpay', keyId, orderId, returnUrl, prefill }` (`prefill`: the
  checkout's name and phone, digits and a leading `+`, filled into the popup so it skips its contact step; never sent
  to Razorpay's API): the checkout
  page loads `https://checkout.razorpay.com/v1/checkout.js` only then and opens the order in Razorpay's popup. Paid
  (`handler`) or closed (`modal.ondismiss`), the customer goes to `returnUrl`, the order's page, which confirms with our
  API; the popup's signed response is not used, because the status read below is the truth.
- **Idempotency.** Orders take no idempotency key and the receipt is not one, so a retry is never sent as a create:
  the checkout passes the provider order it has attached (`gatewayOrderId` on `createOrder`), which the adapter reads
  back by id (consistent) and refuses if the amount differs. Only a checkout with nothing attached creates an order;
  two such requests at once each make one, and the one whose `attach_payment` loses answers with the winner's order
  (`checkout.service`), so the order nothing records is never offered. A refund carries our
  refund id as `X-Refund-Idempotency` and as its `receipt` (unique per payment), and the order id in its `notes`; a
  refused repeat is read back from the payment's refunds by receipt.
- **Status.** An order is `created`, `attempted` or `paid`; only `paid` is `PAID`. A Razorpay order never fails: an
  attempt fails, the customer may try again in the popup, and our hold ends the order. A paid order's method is the
  `method` of its captured payment (`GET /orders/{id}/payments`), which refunds are made against.
- **Calls.** As Cashfree's: `fetch` with a 10 s deadline, reads retried up to three times on a transport failure, a 429
  or a 5xx, writes never; `IntegrationError` with `provider: 'razorpay'`; one `debug` line per call.
- **Webhooks.** `POST /api/webhooks/razorpay`, the URL set once in the dashboard (Razorpay ignores a per-order notify
  URL). The signature is hex HMAC-SHA256 of the raw body keyed by the webhook secret, compared in constant time; the
  inbox key is `x-razorpay-event-id`. Subscribe to `payment.captured`, `payment.failed`, `order.paid`,
  `refund.processed` and `refund.failed`. A refund event is read back to our id by its `receipt` and to the order by
  its `notes.order_id` (or the payment it carries).
- **Not yet known.** Automatic capture must be on in the dashboard (Account & Settings → Payment capture), or a payment
  stays `authorized` and the order never turns `paid`; the live run confirms it. Checkout's CSP origins:
  `PAYMENT_SDK_ORIGINS=https://checkout.razorpay.com https://api.razorpay.com https://lumberjack.razorpay.com` is the
  starting value, and staging's CSP violations name any more. Settlements (`GET /settlements`,
  `/settlements/recon/combined`) wait for P5 PR 20's reconciler port.

Tests: `server/test/unit/payments-razorpay.safe.test.ts` runs the contract suite against an emulator of Razorpay's
documented API, then its receipts, idempotency header, retries and webhook mapping; with `rzp_test_` keys in
`server/.env` it also runs creating, reading and refusing a changed amount against Razorpay's test mode.

## The contract suite

`server/test/unit/payments-port.contract.ts` exports `gatewayContract(make, driver)`, the suite every adapter must
pass. It is not a `.test.ts` file: each adapter's test calls it with a factory and a `GatewayDriver` (`pay` does what a
person would at the provider's page; `signedWebhook` writes and signs the provider's own body for a payment outcome).
The fake runs it in `server/test/api/payments-fake.test.ts`, Cashfree in `server/test/unit/payments-cashfree.safe.test.ts`,
Razorpay in `server/test/unit/payments-razorpay.safe.test.ts`.
It checks that:

- a create retried with the `gatewayOrderId` it returned answers that gateway order again, with a `redirect` or `sdk`
  session and `PENDING` (a provider idempotent on our `orderId` may ignore it; Razorpay is not);
- a status read of an unknown id fails as an `IntegrationError`;
- a refund is idempotent on our refund id, never exceeds what was paid, and an unpaid order refuses one;
- a signed webhook verifies to its event, the same event (and id) on a redelivery, and a body one byte longer, or one
  with no signature, verifies to `null`.

Tests: [TESTING.md](TESTING.md).

## The ledger

A double-entry ledger in Postgres (P5.6) records what the platform holds and owes, order by order. Posting so far: `confirm_payment`, `request_refund`, `mark_refund_processed`, `cancel_order` (the fee), `post_order_settled` and `record_settlement` (the gateway's fees); no route reads it. Tables, columns and grants: [SCHEMA.md](SCHEMA.md#ledger_accounts).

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
| gateway fee (nightly match), GST g      | `GATEWAY_FEES` n, g           | `GATEWAY_CLEARING` n + g                                                |
| cancellation with a 50% fee kept        | `CUSTOMER_FUNDS` 20000        | `REFUNDS_PAYABLE` 10000, `VENDOR_PAYABLE` 9000, `PLATFORM_REVENUE` 1000 |

**Integrity.** `ledger_integrity()` returns one row per violation; none is healthy. Every money function's test file
asserts it is empty at its end, and the reconciler runs it nightly and records each violation as an exception
([Reconciliation](#reconciliation)).

| Violation                | Means                                                                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNBALANCED_TRANSACTION` | a transaction whose debits and credits differ, or with fewer than two entries                                                                                                |
| `NEGATIVE_BALANCE`       | `CUSTOMER_FUNDS` or `REFUNDS_PAYABLE` below zero: more paid out than was ever held                                                                                           |
| `ORDER_FUNDS_MISMATCH`   | an order with postings holds the wrong amount in `CUSTOMER_FUNDS`: its whole total while `AWAITING_ACCEPTANCE`, `PLACED`, `PREPARING` or `READY`, nothing in any other state |

## Cancellation policies

What a customer gets back when they cancel (P5.8, P5 PR 04). Each store has versions of a policy, one active; a store
with none uses `STANDARD` as version 0 (decision D15). Every order keeps the policy it was placed under
(`orders.policy_snapshot`), and a cancellation is always judged on that snapshot, never on the store's policy of the
day. The customer cancels with [`POST /api/orders/:id/cancel`](API.md#post-ordersidcancel) (P7-B PR 05b) for any
order placed under terms, paid or not; the minutes count from `orders.paid_at` (`created_at` for an order from before P5).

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

## Cancelling

P5 PR 16–17 (P5.7, P5.8). One SQL function, [`cancel_order`](SCHEMA.md#cancel_order), moves the order to `CANCELLED`, puts
the stock back, refunds and posts any fee, in one transaction. The customer calls it through
[`POST /api/orders/:id/cancel`](API.md#post-ordersidcancel), the store through
[`POST /api/stores/:storeId/orders/:orderId/cancel`](API.md#post-storesstoreidordersorderidstart-ready-cancel).

- **Who, from where.** The customer from `AWAITING_ACCEPTANCE`, `PLACED` or `PREPARING`, as their
  [terms](#cancellation-policies) allow (a
  [pre-order](#pre-orders) has its own rule); the store from `PLACED` or `PREPARING`. The customer's call names the status they
  saw: if the café moved the order since, it is refused (409 `NOT_CANCELLABLE`) rather than refunded by the wrong stage's terms.
- **The flag.** A [pre-order](#pre-orders) does not wait for it. The customer's cancel by the policy, from `PLACED` or `PREPARING`, waits for `cancellation_by_customer`
  on the order's store (off by default; turned on per store, P5.8), judged for the owner with their own role, so a
  rule by store, role or percentage applies to them. Taking back an order the café has not accepted, and
  the cancel after a breach, are the customer's whatever the flag.
- **Forced 100%.** A store's cancel, any cancel before acceptance, and any cancel after the café broke its promise
  ([the breach](#the-promise-and-its-breach)) refund the whole payment whatever the percentage asked for says.
- **Stock.** With the 8-argument `cancel_order`, it goes back only before `PREPARING` (`return_order_stock`, which also
  zeroes `reserved_quantity`). A cancelled `PREPARING` order keeps its reservation: the food was used. The retained
  5-argument overload (through `update_order_status`) restores stock even from `PREPARING` and leaves `reserved_quantity`.
- **Refund.** `least(left of the payment, round(total × percent / 100))`, reason `STORE_CANCELLED`, `CUSTOMER_CANCELLED` or, after a breach, `SLA_BREACH`
  ([Refunds](#refunds)). `refundPercent` and `refundPaise` of the order's `cancel` field tell the customer the amount
  before they cancel (`percentOfPaise`, the same rounding).
- **Fee.** What is left of the payment after the refund is kept. It is posted as `CANCELLATION_FEE` (key
  `CANCELLATION_FEE:<order>`): debit `CUSTOMER_FUNDS` for the fee, credit the store's `VENDOR_PAYABLE` for the fee less
  the commission and `PLATFORM_REVENUE` for `round(fee × commission_bps / 10000)`, half up (the last row of the
  [postings](#the-ledger)). While `max_cancellation_fee_percent` is 0 ([No fees](#cancellation-policies)) the fee is always 0 and nothing is posted.
- **Bound to what was shown.** The customer's cancel carries the refund percentage the page showed; a cancel the terms
  now judge worse is refused (409 `CANCEL_TERMS_CHANGED`) and nothing moves, so a fee is never kept that the customer
  did not see. Raising the fee cap above 0 needs `min_client_version` raised first
  ([CONFIGURATION.md](CONFIGURATION.md)): a client from before this sends no percentage.
- **Before the fee cap goes above 0.** Fees are off today, and four gaps open only once they are on, each to close
  first (CodeRabbit on #316, accepted for now):
  1. `min_client_version` raised to a client that sends the confirmed percentage;
  2. the cap enforced in SQL too, so a decision taken under a higher cap (another instance's 10 s settings cache, a
     request in flight) cannot keep more than the cap allows when it commits;
  3. the policy editor reading the store's saved rules, not the public copy capped at today's maximum, so a manager
     changing only a window cannot rewrite a saved fee rule to a full refund;
  4. the 5-argument `cancel_order` dropped, so no rollback can pair an old read with a new write or return stock already
     used in `PREPARING`.
- **No paid payment.** An order placed before P5 moves status and stock only.
- **Record.** `orders.status_reason` is the store's reason (`OUT_OF_STOCK`, `TOO_BUSY`, `CLOSING`, `OTHER`; none sent is
  `OTHER`) or `CUSTOMER_CANCELLED`; `status_note` is the store's note. `order.cancelled` carries `by` and `reason`
  ([JOBS.md](JOBS.md#order-events)).

The store's manager sets the terms in the policy tab of the manage screen (`policy.edit`,
[PERMISSIONS.md](PERMISSIONS.md#store-roles)); the customer's Cancel order sheet shows "You'll get ₹X back".

## Holds

A checkout takes its stock at once and keeps it while the customer pays (P5.2, P5 PR 05). The order is `PENDING_PAYMENT`
with `hold_expires_at` set to `hold_ttl_seconds` from the moment the order is written; its lines' `reserved_quantity` records what it took. The hold is
the stock, held in the database: nothing in the API keeps a timer.

Code: SQL only. `create_checkout`, `abandon_checkout`, `expire_holds`, `run_order_deadlines` and `purge_cron_history`
are in [SCHEMA.md](SCHEMA.md#create_checkout); the schedules are in [JOBS.md](JOBS.md#schedules). The checkout route
that calls `create_checkout` is `POST /api/checkout` ([Checkout](#checkout)); `place_order` is gone.

- **Taking it.** `create_checkout` (stock, prices, modifiers, store open and pause checks; it was `place_order`'s body),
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
  snapshot ([Cancellation policies](#cancellation-policies)). `place_order` stored it too from P7-B PR 05b, without the
  version check (the old route asked for no consent); orders from before that have none and their customers cannot cancel.
- **The old route.** `place_order` and `POST /api/orders` were dropped in P5 PR 13 ([SCHEMA.md](SCHEMA.md#place_order)):
  an order is `PLACED` only when [`confirm_payment`](#confirming-a-payment) moves it there.

## Checkout

`POST /api/checkout` ([API.md](API.md#post-checkout), P5.3, P5 PR 06) turns a cart into an unpaid order and a payment
session. Code: `server/src/services/checkout.service.ts`; the table and the SQL are in
[SCHEMA.md](SCHEMA.md#payments).

1. **Provider check.** `paymentGateway()` first: `none` is 409 `PAYMENTS_NOT_ENABLED` before anything is held. While
   checkouts take real money (`takesRealMoney()`: production with a provider; staging's test mode and the fake never
   count), a store without the `real_payments` flag answers the same, also before anything is held: real money goes
   live one pilot store at a time (P5.11). A replay of an order already let through is not asked again.
2. **Checks and pricing.** The cart's ([API.md](API.md#the-cart-the-order-fields-of-post-checkout-and-checkoutquote); `readOrderInputs`, `priceOrder`), then the policy version: the
   one sent must be the store's active one, else 409 `POLICY_CHANGED`. The snapshot kept is the policy as shown to the
   customer, the site's maximum fee applied ([Cancellation policies](#cancellation-policies)).
3. **`create_checkout`.** Holds the stock and writes the order `PENDING_PAYMENT` ([Holds](#holds)).
4. **`gateway.createOrder`**, outside any transaction (a slow provider must not hold row locks). `returnUrl` is the
   first `CLIENT_ORIGIN` + `/orders/<id>`; `notifyUrl` is the first `CLIENT_ORIGIN` + `/api/webhooks/<provider>` (the app
   and the API share one origin, `/api` is proxied). A replay passes the provider order already attached
   (`gatewayOrderId`); the fake's and Cashfree's creates are idempotent on our order id, Razorpay's is not.
5. **`attach_payment`.** Records the provider's order under the order's lock. If the hold ended meanwhile: 409
   `CHECKOUT_EXPIRED`. If another request with the key attached a different provider order first, this one answers
   with that order's session (asked of the provider by its id), never its own.

**The promised time.** The wait `domain/eta.ts` computes for this cart and the queue (`eta.service.estimateFor`, through
`order.service.cartEta`) is counted again when the payment lands, not at checkout: `paidOrderEtaMinutes` passes that
estimate's `high` to `confirm_payment` as `p_promised_minutes`. It is a new estimate, so it can differ from the one
`POST /api/checkout/quote` showed ([API.md](API.md#post-checkoutquote)) if the queue moved in between. The settings are in
[CONFIGURATION.md](CONFIGURATION.md#store-settings).

**Failure.** If step 4 fails, the service calls `abandon_checkout(..., 'PAYMENT_FAILED', p_release_key)`: stock back,
`idempotency_key` freed, so a retry with the same key starts afresh, and the answer is 503 `PAYMENT_UNAVAILABLE`. If
another request with the same key has attached a payment meanwhile, the abandon changes nothing and that checkout
stays payable through the other request's session; this request still answers 503. If the process dies between steps
3 and 5, the hold expires by itself ([Holds](#holds)).

**Replay.** The same key and request answer the same order and a session for it again while it is `PENDING_PAYMENT`
(steps 4 and 5 are idempotent), so a retried request after a lost response finds its payment.

**Coming back.** The customer pays at the provider's page, which returns to `/orders/<id>`. The client calls
`POST /api/orders/:id/payment/confirm` ([API.md](API.md#post-ordersidpaymentconfirm)); Try again is
`POST /api/orders/:id/payment/session`, the same provider order again while the hold lasts. A customer who never comes
back is confirmed by the provider's webhook ([Webhooks](#webhooks)).

**Abandon.** `POST /api/orders/:id/abandon` ([API.md](API.md#post-ordersidabandon)) lets the customer end an unpaid
checkout; it keeps the key.

## Paying at the counter

Payments off, for staging and local (the user, 2 January 2027: "how it was before Razorpay"): the `pay_at_counter`
flag (site-wide or `storeIds`, not `client_visible`, off) makes a store's orders skip online payment. The customer
pays at the counter when they collect, as every order did before P5. `paysAtCounter(storeId)` in
`server/src/services/payment.service.ts` reads it, and reads `false` on production whatever the flag says: real money
never skips its payment.

- **Checkout.** `POST /checkout` skips the provider check (and `real_payments`): `create_checkout` holds the order as
  always, then `place_counter_order` ([SCHEMA.md](SCHEMA.md#place_counter_order)) places it at once and the answer's
  `payment` is null, so the client goes straight to the order. A replay of one whose placing failed places it then,
  while its hold lasts. `POST /checkout/quote` says `payAtCounter: true`, and the checkout button reads "Place order"
  with "You pay at the counter when you collect."
- **What it places.** As `confirm_payment` places a paid order (the same acceptance, promise, commission, pickup token
  and `order.placed`, whose payload carries `payAtCounter: true`), with no `payments` row and no journal entry;
  `payment_status` stays `PENDING`. An order a provider already took, or whose pre-order run was skipped meanwhile, is
  refused (`INVALID_STATUS_TRANSITION`) and its hold runs out as usual.
- **Afterwards.** Such an order has no paid payment, which every money path already handles: `cancel_order` and
  `reject_order` refund nothing (the stock goes back), and `post_order_settled` stamps it settled with no entry. The
  board and the order page show "To collect" / "To pay at pickup" (`paysAtCounter` on the client).
- **Turning it on.** On staging, an admin switches `pay_at_counter` on at `/admin` (site-wide, or for chosen stores).
  Orders checked out through a provider before the switch keep their provider.

## Confirming a payment

`confirm_payment` ([SCHEMA.md](SCHEMA.md#confirm_payment), P5.3, P5 PR 08) is the one function that turns a paid checkout
into an order the kitchen sees. Three signals reach it, all through `confirmPaidOrder` in
`server/src/services/payment.service.ts`: the customer's return (`POST /orders/:id/payment/confirm`), the provider's
webhook (the worker, [Webhooks](#webhooks)) and the reconciler ([Reconciliation](#reconciliation)). `confirmPaidOrder` never believes the
signal: it asks the payment's own provider for the order's status (`gatewayOf(payment.provider)`, never the current
default), then:

- `PAID`: `confirm_payment` with the provider's amount and method. The amount must equal the order's total, else
  `PAYMENT_AMOUNT_MISMATCH` (an `InvariantError`: a person looks). A payment already paid changes nothing, so a
  duplicate or late signal is harmless.
- `FAILED`: `mark_payment_failed`. The order stays `PENDING_PAYMENT`; the customer may try again while the hold lasts,
  because a provider order can still be paid after a failed attempt. A payment already paid is never marked failed.
- `PENDING`: nothing yet; the confirm route answers 409 `PAYMENT_NOT_COMPLETED`.

What `confirm_payment` does to the order: it becomes `PLACED` and paid (`paid_at`, the commission snapshotted from the
store's `commission_bps` or the site's `default_commission_bps`, the promise `promised_ready_at` = now plus the cart's
ETA, `sla_deadline` = the promise plus the store's `sla_buffer_minutes`), the ledger posts `PAYMENT_CONFIRMED`, and it
gets its pickup token. `payment.confirmed`, then `order.placed`, are emitted. With the `acceptance_flow` flag on for the store
(`payment.service` passes it as `p_acceptance_enabled`) and its `acceptance_mode` asking for it, the order is
`AWAITING_ACCEPTANCE` instead ([Acceptance](#acceptance)), and `order.awaiting_acceptance` is emitted instead of
`order.placed`; with the flag off every paid order is `PLACED`.

**A late payment.** Money that lands on an `ABANDONED` order (the hold ran out or the customer left) takes the stock
again, all lines or none. When it cannot, the order is `REJECTED` and the whole total is refunded (`LATE_PAYMENT`) with
no pickup token: the customer is never charged for an order the kitchen cannot make.

## Pre-orders

P7-B.5 (PR 11). A pre-order is an ordinary order with a run: the same hold, payment, statuses and ledger. The rules of the
run are in [API.md](API.md#pre-orders), the SQL in [SCHEMA.md](SCHEMA.md#create_checkout).

- **Price.** When the window bars options, a line is charged the run's price: the item's price plus its fixed choices'
  deltas, computed again by `create_checkout` with `price_order_line`.
- **Policy.** The store's cancellation policy does not apply. The quote and the order's `policy_snapshot` carry "Free to
  cancel until <cutoff>. After that, no cancellation or refund." with the store's policy version. Its stage rules refuse a
  customer's cancel; the rule below replaces them.
- **Customer cancel.** Free (100%) until the run's `cutoff_at`, or until the run's `cancel_until` if that is later, from
  `PLACED` or `PREPARING`; from that instant it is refused (409 `NOT_CANCELLABLE`), unless the café broke its promise
  ([the breach](#the-promise-and-its-breach)). The store's policy and the `cancellation_by_customer` flag play no part.
  [`cancel_order`](SCHEMA.md#cancel_order) decides again on the database clock under the run's lock, so a cancel that
  waited past the cutoff is refused. The refund's reason is `CUSTOMER_CANCELLED`.
- **Skipped run.** Its `PLACED` and `PREPARING` orders are cancelled as the store and refunded in full
  (`STORE_CANCELLED`, note "The café cancelled this pre-order pickup."). It is refused while any of its orders is
  `READY`. A payment that lands for a skipped run is refunded (`LATE_PAYMENT`).
- **Moved run.** While it has `PENDING_PAYMENT`, `PLACED`, `PREPARING` or `READY` orders (only paying ones too), a new
  pickup time sets
  `cancel_until` to the new `pickup_from`, even after the cutoff; a new cutoff alone moves only the cutoff: it neither
  opens nor extends that window, so the free cancel ends at the later of the new cutoff and any `cancel_until` an
  earlier pickup move set. A pre-order's schedule edit that moves the pickup of a run holding only unpaid checkouts
  gives the same window when one of them is still `PENDING_PAYMENT`
  ([SCHEMA.md](SCHEMA.md#order-window-functions)).
- **Confirm.** `confirm_payment` places it without acceptance, promises `pickup_from`, sets `sla_deadline` to
  `pickup_until` and draws the token for the pickup day. A late payment whose place in the run is gone, or any payment for a skipped run, is rejected and
  refunded in full ([SCHEMA.md](SCHEMA.md#confirm_payment)).

**Decision.** Context: pre-orders needed their own timing without a second order system. Decision: the run and its pickup
window are copied onto the order, and the two checkout functions branch on them. Consequence: every queue (the ETA, the
prep order, the board) leaves a pre-order out until its run has closed.

**Decision** (the user, 24 December 2026). Context: a café can skip or move a run that people have paid for, or has
started making. Decision: a skip cancels and refunds the orders but is refused once one is ready; a move gives free
cancelling until the new pickup starts, even after the cutoff, because the customer never agreed to the new time.
Consequence: a café hands over its ready orders before it can skip (no cancel path takes a ready order), and a moved
run's ready order is told the new time without a cancel offer.

## Acceptance

Acceptance (P5.5, P5 PR 14) lets a store look at a paid order before it commits to it. It is off until the
`acceptance_flow` flag is on ([CONFIGURATION.md](CONFIGURATION.md#feature-flags)). Code: SQL (`accept_order`,
`reject_order`, `expire_acceptance`, [SCHEMA.md](SCHEMA.md#accept_order-reject_order-and-expire_acceptance)), the routes
[`accept` and `reject`](API.md#post-storesstoreidordersorderidaccept-reject), `server/src/services/order.service.ts`.

- **Which orders wait.** The store's `acceptanceMode` ([CONFIGURATION.md](CONFIGURATION.md#store-settings)): `AUTO`
  none, `LIMITED_ITEMS` those with a stock-tracked item, `ALL` every one. `confirm_payment` then writes
  `AWAITING_ACCEPTANCE` and `acceptance_deadline` = `paid_at` plus `acceptanceTimeoutSeconds`. The payment is already
  `PAID` and the money is in `CUSTOMER_FUNDS`; the order keeps its stock and has its pickup token.
- **Accept.** `PLACED`, event `order.accepted`. The promise (`promised_ready_at`) was made at payment and does not move.
- **Reject.** `REJECTED` with a reason (`OUT_OF_STOCK`, `TOO_BUSY`, `CLOSING`, `OTHER`) and an optional note of at most
  200 characters. The stock goes back and the whole payment is refunded (`REJECTED_BY_STORE`) in the same transaction.
  The board's reject sheet can also mark the order's items sold out, after the rejection succeeds.
- **Time-out.** The pg_cron job `acceptance-deadlines` runs `expire_acceptance` every minute: an order past its deadline
  is rejected the same way with `ACCEPTANCE_TIMEOUT` (refund reason `ACCEPTANCE_TIMEOUT`). Release can take a minute
  past the deadline. An order another transaction holds (the store accepting at that moment) is skipped.
- **The race.** Everything locks the order row first, so an accept and the time-out are served one after the other: the
  first wins, and the second finds the new status (an accept after a rejection is 409 `INVALID_STATUS_TRANSITION`).
  Repeating the winning move is 200 and does nothing.
- **Who is told.** The store on `order.awaiting_acceptance` (push), the customer in-app, then pushed on `order.accepted`
  or `order.rejected` ([JOBS.md](JOBS.md#notifications)). The order page shows a countdown to `acceptanceDeadline`.

**Decision.** Context: the plan added the deadline sweep to `run_order_deadlines()`. Decision: a pg_cron job of its own.
Consequence: see [SCHEMA.md](SCHEMA.md#accept_order-reject_order-and-expire_acceptance); the sweep and the holds fail
and lock independently.

## The promise and its breach

P5 PR 18 (P5.9). `confirm_payment` makes the promise: `promised_ready_at` (the cart's ETA) and `sla_deadline` (the
promise plus the store's `sla_buffer_minutes`). The pg_cron job `sla-breaches` runs `detect_sla_breaches` every minute:
an order still `PLACED` or `PREPARING` past its `sla_deadline` gets `sla_breached_at` (once) and `order.sla_breached` is
emitted ([JOBS.md](JOBS.md#order-deadlines)). The customer is told ("running late").

From then on the café is at fault: the customer may cancel for a full refund (`refundPercent` 100) whatever the store's
policy and its cancel window say, and `cancel_order` forces 100% in SQL as an `SLA_BREACH` refund
([Cancelling](#cancelling)). An order cancelled before a breach, or one that was never late, follows its policy.

## Settlement and the pickup window

P5 PR 18 (P5.6, P5.9). Code: SQL ([SCHEMA.md](SCHEMA.md#order-deadlines)), `server/src/services/order.service.ts` (the
staff status route), `server/src/services/pickup.service.ts`.

- **The window.** When an order becomes `READY`, `update_order_status` records `ready_at` and `pickup_deadline` = now
  plus the store's `pickup_window_minutes` (10 to 240, default 30, a [store setting](CONFIGURATION.md#store-settings)).
  A pre-order made ready before its pickup keeps until its `pickup_until` if that is later. Every path to `READY` does,
  so there is no separate function. A reminder is queued for ten minutes before the
  deadline ([JOBS.md](JOBS.md#order-deadlines)).
- **Expiry.** The pg_cron job `pickup-windows` runs `expire_pickup_windows` every minute: a `READY` order past its
  `pickup_deadline` goes through `expire_order` to `EXPIRED` (`order.expired`) and is settled as if collected, because
  the food was made. Release can take a minute past the deadline.
- **Settlement.** `collect_order` (to `COLLECTED`) and `expire_order` call `post_order_settled` in the same transaction.
  It locks the order and posts `ORDER_SETTLED` (key `ORDER_SETTLED:<order>`): it debits `CUSTOMER_FUNDS` for what the
  order still holds there (its payment less every refund and fee already taken out, the ledger's own balance), credits
  the store's `VENDOR_PAYABLE` for that less the commission, and `PLATFORM_REVENUE` for
  `round(held × commission_bps / 10000)` (the order's snapshotted `commission_bps`), the second row of the
  [postings](#the-ledger). A zero line is left out.
- **Once.** `settled_at` is set under the order's lock, so a second call returns false and posts nothing. An order with
  no payment in `PAID` or `PARTIALLY_REFUNDED` moves no money but is stamped all the same, so the reconciler never
  revisits it. A status other than `COLLECTED` or `EXPIRED` is refused (`INVALID_STATUS_TRANSITION`).
- **Late collection.** Staff may collect an `EXPIRED` order (`EXPIRED` → `COLLECTED`, [API.md](API.md#post-storesstoreidordersorderidstart-ready-cancel)).
  It was settled when it expired, so no money moves again. [`verifyPickup`](API.md#post-storesstoreidordersverify-pickup) finds an expired order for 24 hours
  counted from its `pickup_deadline` (from `updated_at` for one that expired before deadlines were recorded).

**Decision.** Context: the plan put the two sweeps inside `run_order_deadlines()` and added a `ready_order` function.
Decision: each sweep is a pg_cron job of its own (`sla-breaches`, `pickup-windows`), and `update_order_status` itself
records the window on `READY`. Consequence: one failing sweep never undoes another's minute, and an API deployed before
this change still starts the counter's clock.

## Refunds

A refund (P5.7, P5 PR 07 and 11) always goes back to the original payment, only for a payment that is `PAID` or
`PARTIALLY_REFUNDED`, and never for more than was paid (`REFUND_EXCEEDS_PAYMENT`). Three steps:

1. **Asked.** A transition function calls `request_refund` inside its own transaction ([SCHEMA.md](SCHEMA.md#refund-functions)):
   the `refunds` row `REQUESTED`, the ledger moves the money `CUSTOMER_FUNDS` → `REFUNDS_PAYABLE`, and `refund.requested`
   is emitted. No route calls it. So far `confirm_payment` does (the late payment), `reject_order` (a rejection or the acceptance time-out) and `cancel_order`: a customer's cancel
   (`CUSTOMER_CANCELLED`) and a store's (`STORE_CANCELLED`) refund what is left of the payment in the same transaction
   as the move to `CANCELLED`, the policy's share of the order's total, all of it for a store's cancel and before acceptance ([Cancelling](#cancelling)).
2. **Carried out.** The worker's `q_payments` consumer runs `processRefund` ([JOBS.md](JOBS.md#payments)): it asks the
   payment's own provider for the refund by our id and creates it only if there is none, so a retried job never refunds
   twice. `PROCESSED` marks it (`mark_refund_processed`: the ledger moves `REFUNDS_PAYABLE` → `GATEWAY_CLEARING`,
   `payments.refunded_paise` grows, the payment is `PARTIALLY_REFUNDED` or `REFUNDED`); `PENDING` leaves it `PROCESSING`
   for the provider's webhook; a failure is retried with backoff.
3. **Given up.** After `REFUND_MAX_ATTEMPTS` (8, about a day) the refund is `MANUAL_REVIEW`, a `refund.manual_review`
   event is emitted and the worker logs an `error` line. The money stays owed in `REFUNDS_PAYABLE`; a person refunds it
   by hand. The same happens at once when a refund the provider accepted as `PENDING` later fails (its webhook, outcome
   `REFUND_FAILED`): the provider keeps our id as failed, so a retry under it would only read the failure back.

When a refund is `PROCESSED` the customer gets a push "₹X refunded" (`refund.processed`, [JOBS.md](JOBS.md#order-events))
and the order's `refunds` list shows it ([API.md](API.md#response-dtos)). The copy never promises a time: banks differ.

## Reconciliation

The reconciler (P5.10, P5 PRs 20 and 21) is the third process ([JOBS.md](JOBS.md#the-reconciler)). It finds money that
a lost signal left behind and heals it, but only through the functions a webhook or a job would have used, and every
change it makes carries `actor.type = 'RECONCILER'`. Nothing it does is new money logic.

**Every ten minutes (`recon.sweep`).** Thresholds are platform constants in `server/src/jobs/reconcile.ts`
([CONFIGURATION.md](CONFIGURATION.md)).

| Finds                                                                                                                           | Does                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a payment not `PAID` (`CREATED`, `PENDING`, `EXPIRED`, `FAILED`) whose hold ended in the last 24 hours                          | `confirmPaidOrder`: `PAID` confirms it (a missed webhook; a late one is refunded by `confirm_payment`), `FAILED` marks it, `PENDING` leaves it abandoned; a `FAILED` one is asked again, as the customer may have retried and paid |
| a refund `PROCESSING` for over an hour                                                                                          | looks it up (`getRefund`): `PROCESSED` → `mark_refund_processed`; otherwise queued again                                                                                                                                           |
| a refund `REQUESTED` for over 15 minutes with no `refund.requested` waiting in `q_payments` (its job was dead-lettered or lost) | `requeue_refund`: emits `refund.requested` again                                                                                                                                                                                   |
| a `REJECTED` or `CANCELLED` order whose payment is still wholly `PAID`, with no refund and no cancellation fee                  | a `PAID_ORDER_NOT_REFUNDED` exception and an `error` line. It is a bug, so nothing heals it                                                                                                                                        |
| a `COLLECTED` or `EXPIRED` order unsettled 15 minutes after its move                                                            | `post_order_settled` (`settle_unsettled_orders`)                                                                                                                                                                                   |

**Nightly (`recon.settlement`, 03:37 IST, for yesterday in India).** The provider's settlement report
(`listSettlements({ from, to })` on the port; the fake builds it from `fake_gateway_orders`: a paid order on its
`paid_at`, a refund on its `processedAt`, a fee from `fee_paise`; Razorpay's is its payments and refunds of the window
(`GET /v1/payments`, `GET /v1/refunds`, 100 a page): each captured payment with its fee less the GST in it, which the
ledger adds back, and each processed refund whose receipt is ours, its order read through its payment, the refunds listed from
`RAZORPAY_REFUND_LOOKBACK_DAYS` (14) before the window because Razorpay stamps a refund with its creation and processes
it days later; Cashfree's is not built while Razorpay is the
provider, so its `listSettlements` refuses and the night's run fails loudly) is matched item by item against `payments` and
`refunds` by `record_settlement`, in one transaction:

- a report line belongs to the day we confirmed it (the payment's `paid_at`, the refund's `processed_at`), the
  provider's time only while ours has none: Razorpay's times are creations, so a refund processed days after it was
  made, or a payment captured after midnight, is matched on the day we recorded it, its fee posted then;
- each report line of the day is `MATCHED`, `MISSING_OURS` (we have no such payment or refund), `AMOUNT_MISMATCH` or
  `STATE_MISMATCH` (ours is not paid, or the refund not processed); each payment we confirmed that day (`paid_at`) and
  each refund we processed (`processed_at`) that the report does not hold is `MISSING_THEIRS`. The report is read 6 hours
  either side of the day, so a payment confirmed just across midnight is not missing;
- a matched payment's fee posts `GATEWAY_FEE` (key `GATEWAY_FEE:<order>`): `GATEWAY_FEES` debited the fee and the GST
  on it (`GATEWAY_FEE_GST_BPS`, 18%), `GATEWAY_CLEARING` credited both;
- `ledger_integrity()` runs, and each violation is an exception too;
- every mismatch and violation is a `recon_exceptions` row and an `error` line "Reconciliation exception", which
  fires the `…-reconciliation-exception` alarm ([DEPLOYMENT.md](DEPLOYMENT.md#alarms-and-the-dashboard)). The alarm is
  best effort (the line is logged after the run commits, so a reconciler stopped in between records the exception and
  sends no line, and a rerun skips the recorded day): the open exceptions in `/admin` are the record to read. The run is unique per provider and day (`recon_runs`), so a repeated night changes nothing. An exception still
  open is not recorded twice.

**Runbook.** Admins list open exceptions with `GET /api/admin/recon/exceptions` and close one with a note
(`POST /api/admin/recon/exceptions/:id/resolve`, audited) once it is dealt with ([API.md](API.md#reconciliation)).

| Kind                                                                 | Means                                                                                 | Do                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `MISSING_OURS`                                                       | the provider settled money we have no payment or refund for                           | find it in the provider's dashboard by `gatewayOrderId`; a payment for an order we never made is refunded there by hand; then resolve with what was done                                                                                                                                                                                                                                                                             |
| `MISSING_THEIRS`                                                     | we recorded a payment or refund the provider's report does not hold                   | check the provider's dashboard: if it appears on the next day's report it was late (resolve); if the provider has no such money, the order was never paid: raise it with the provider                                                                                                                                                                                                                                                |
| `AMOUNT_MISMATCH`                                                    | both sides have it, for different amounts                                             | compare `theirAmountPaise` and `ourAmountPaise`; the order's total is ours to trust; raise the difference with the provider                                                                                                                                                                                                                                                                                                          |
| `STATE_MISMATCH`                                                     | the provider settled it, ours is not paid (or the refund not processed)               | usually a lost signal the sweep heals within ten minutes: check the payment or refund again; if it is still not paid, confirm it from the provider's status. A payment with a fee: the fee posts by itself once the sweep confirms it (`post_late_gateway_fees`), which closes the exception. A refund, or a payment with no fee: once ours agrees, resolve it with a note (`POST /api/admin/recon/exceptions/:exceptionId/resolve`) |
| `PAID_ORDER_NOT_REFUNDED`                                            | an order was rejected or cancelled and its money kept with no refund asked for: a bug | refund the customer by hand at the provider, record the bug, then resolve                                                                                                                                                                                                                                                                                                                                                            |
| `UNBALANCED_TRANSACTION`, `NEGATIVE_BALANCE`, `ORDER_FUNDS_MISMATCH` | a `ledger_integrity()` violation ([The ledger](#the-ledger))                          | find the transaction or order (`refId`); an unsettled `COLLECTED` order is settled by the next sweep; anything else is corrected by a reversing posting, never an edit                                                                                                                                                                                                                                                               |

A refund given up as `MANUAL_REVIEW` is listed by `GET /api/admin/refunds?state=MANUAL_REVIEW`; once the cause is fixed,
`POST /api/admin/refunds/:id/retry` sends it back to `REQUESTED` (audited) and the worker tries it again.

**Decision.** Context: the reconciler runs every ten minutes in its own process and may run twice at once. Decision:
each sweep calls the same SQL a webhook or job would, under row locks with `skip locked`, and records exceptions by an
open-problem key. Consequence: a duplicate sweep or a repeated night changes nothing, and the reconciler cannot move
money in a way the rest of the app does not.

## Webhooks

`POST /api/webhooks/:provider` ([API.md](API.md#post-webhooksprovider), P5.4, P5 PR 10) is how a provider tells us about
a payment or a refund when the customer is not on the page.

1. The route runs ahead of the JSON body parser and the client-version gate, behind its own per-IP limiter
   (`RATE_LIMIT_WEBHOOK_MAX`), and reads the raw body (256 KB at most).
2. The provider's adapter `verifyWebhook` checks the signature on the raw bytes. A bad one: 400, a `warn` line, nothing
   kept. The event carries ids and states only.
3. `record_payment_event` keeps it once in `payment_events` (the provider's `eventId` is the key, so a redelivery is
   ignored) and emits `payment.webhook_received`; the route answers 200 at once.
4. The worker's `handlePaymentEvent` acts on it: a payment event runs `confirmPaidOrder`, which asks the provider again;
   a refund event re-reads the refund and marks it processed, or gives it up to `MANUAL_REVIEW` when the provider failed
   it. It records an `outcome` (`CONFIRMED`, `FAILED`, `PENDING`, `REFUND_PROCESSED`, `REFUND_FAILED`, `UNKNOWN_ORDER`,
   `IGNORED`). An event for a payment we do not know is
   `UNKNOWN_ORDER` and dropped.

**Decision.** Context: the signature is over the exact bytes, the provider retries a delivery we refuse, and the work
(asking the provider, taking row locks) must not run inside the request. Decision: the route verifies and keeps, and a
queue does the work; the payment's status is always re-read from the provider, never taken from the event. Consequence:
a forged or replayed event can at worst cause one extra provider lookup; the inbox is kept 30 days
([JOBS.md](JOBS.md#retention)).
