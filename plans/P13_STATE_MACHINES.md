# P13 — State machine audit: implementation plan

The plan for [ROADMAP.md P13](ROADMAP.md#p13--state-machine-audit): every lifecycle in the codebase is one explicit
state machine, or it is gone. The roadmap gives each pass four steps (find, review with the user, remove, convert).
This file is pass 1: what the search found, what is wrong today, the one pattern every conversion follows, the pull
requests, and the questions the review has to answer. [Pass 2](#pass-2-after-the-last-phase) is outlined at the end.
When a PR merges, tick its box here and collapse its section to a sentence and links
([docs/README.md](../docs/README.md)).

> **Status, 31 December 2026: step 1 (find) is done; step 2 (the review with the user) is next. Nothing is
> converted.**
>
> Searched: `dev` at `9d33e0fa`, the 126 migrations, `server/src` and `client/src`, by three independent read-only
> passes. Every finding marked **read** below was then checked in the code by hand; one marked **reported** was
> not, and its PR starts by proving it with a failing test. Nothing was run against a database.
>
> In short: the codebase has **one** explicit machine, `ORDER_MACHINE`, and it is not yet true (the SQL makes a
> move it does not list, and eleven of the thirteen SQL functions that move an order keep their own list of
> sources). Six more server lifecycles have an enum and no table. The rest are spread over nullable timestamps and
> flags. The client decides staff moves in five places and holds its own flows in groups of booleans.
>
> The user has not reviewed this plan. The verdict column of the [inventory](#the-inventory) and every row of
> [Decisions](#decisions-the-review-step-2) is a recommendation.

## How the team works P13

The standing rules apply (CLAUDE.md §13–§21, `.claude/rules/workflow.md` §21): PR titles `P13 PR <NN> — <title>`,
work branches `feat/p13-<NN>-<slug>` from a fresh `origin/dev`, straight into `dev` (no phase branch), the size
limit of 70 changed files or 5000 changed lines, at most one schema-changing PR in flight, the §13 gate in every
package touched, `/post-change` for a major change, a change intent (`patch` unless a section says otherwise), and
the owning docs in the same PR.

- **A conversion changes no behaviour.** The tests pass before and after, and the PR adds the test that walks
  every pair. A PR that would change what a customer, a café or the money sees is a **fix**: it is named as one in
  its section, it ships with its guard seen failing first (CLAUDE.md §13), and it is never folded into a
  conversion, so reverting one does not take the other with it.
- **Who merges** is the table in workflow.md §21. The [build order](#build-order) marks "user" on every PR that
  touches the order, payment, refund or checkout path in SQL or changes what an admin can do to a store; the agent
  merges the rest once `ci-ok` is green and CodeRabbit is clear.
- **Who implements** is CLAUDE.md §17: the main agent takes every PR in SQL, on the order path, in auth or in
  checkout; a `sonnet` implementer may take the PRs marked so, whose files and tests are named here.
- **Money functions are not re-created to tidy them.** `confirm_payment` is about 250 lines and `create_checkout`
  about 390. The guard below makes their hard-coded lists harmless without touching them. A function is re-created
  only where a section says so, copied whole from its latest definition with only the named lines changed, and
  the PR shows the diff of the two bodies.
- **One hand-written oracle per machine.** A test that derives its expectations from the table it tests proves
  nothing. Each machine keeps exactly one test with the moves written out by hand
  (`orderMachine.safe.test.ts` `MOVES` for orders); every other copy is derived from the table.

## The pattern

[Design principle 5](ROADMAP.md#design-principles) says one transition table on the server, tested for every
from/to pair, enforced by the SQL guards, and a client that only maps states to labels. Today only the first half
exists, for one lifecycle. P13 uses four shapes, by where a lifecycle lives.

**1. A stored state on the server** (orders, payments, refunds, uploads, store status, complaints, reviews).

- The table is `server/src/domain/<name>Machine.ts`, shaped as `ORDER_MACHINE` is: for each state, the states it
  may move to and who may make each move. Its `.safe.test.ts` walks every from × to × actor cell against the one
  hand-written oracle.
- **The SQL guard is one mechanism for all of them** (PR 02): a table
  `lifecycle_transitions (lifecycle, from_state, to_state)`, filled by migration with the same pairs, and one
  trigger function `guard_transition()` attached `before update of <column>` to each table. A move that is not a
  row is refused with the `INVALID_STATUS_TRANSITION` the functions already raise. No writer has to be rewritten,
  and a writer nobody found, a forgotten overload or a future function cannot make an unlisted move.
- **Observe, then enforce.** A guard starts in observe mode (`lifecycle_guards.enforce = false`): an unlisted move
  is let through and written to `audit_log` as a `lifecycle_violation`, which the admin's audit page already
  shows. After a release has run on staging and production with none recorded, a one-line migration turns it on
  (PR 19). A guard that wrongly refused `confirm_payment` would leave a paid order unplaced, so no guard on a
  money path enforces unobserved.
- A **parity test** holds the two copies together: the pairs of the TypeScript table equal the rows in the
  database, and for every pair that is not listed a direct update is recorded (observe) or refused (enforce).
- Who may make a move stays where it is checked today (the route's capability, `p_by`, the cron job). The guard
  checks pairs only.

**2. A state implied by columns on the server** (invites, pre-order runs, announcements, the checkout hold).
No status column is added: most of these states depend on the clock, and a stored copy would need a sweep to stay
true. Instead **one pure function** names the state (`runState(run, now)`), is tested for every combination of its
inputs, and every reader calls it. A second derivation anywhere is the defect.

**3. A flow the client owns** (checkout, the pickup check, an upload, the session). One union type and one
transition table, exported and tested pair by pair; the hook or store exposes the union, never a set of booleans
whose impossible combinations the type allows.

**4. A server decision the client repeats.** The client stops deciding. Either the server sends the answer (as
`order.cancel` already does for a customer's cancel, and PR 04 does for staff moves), or, where a copy has to
stay, a parity test reads the server's list and fails when they differ (as `HIDDEN_STATUSES` has today).

**What is not a lifecycle**, so the audit rules it out by name: categories (`Role`, `StoreRole`, `ActorType`,
`RefundReason`, `diet_marker`, `stock_reason`, `expense_category`, `acceptance_mode`, `ledger_account_type`), a
classification written once (`recon_items.status`), an append-only log (the ledger, `domain_events`), a soft
delete with one writer and no way back (`archived_at`, `deleted_at` on menu items, modifiers, expenses, order
windows), a row that exists or does not (memberships), and a boolean a person flips (`feature_flags.enabled`).

## What is wrong today

"Read" means checked in the code for this plan; "reported" means a searcher's reading, to be proved by its PR's
first test. None was reproduced against a running app.

| #   | Finding                                                                                                                                                                                                                                                          | How sure | PR     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------ |
| F1  | `confirm_payment` moves `PENDING_PAYMENT → REJECTED` when a pre-order's run was skipped while it was being paid (`20261227110000_branch_archive.sql` 336–341, 390–403). `ORDER_MACHINE` and its test's `MOVES` do not list the move, and no test covers the case | read     | 01     |
| F2  | The machine's comment says the SQL functions take their sources from it. Two do (`update_order_status`, `collect_order`); eleven hard-code them. Only staff moves are tested against the real SQL                                                                | read     | 01, 02 |
| F3  | The five-argument `cancel_order` of 20 December was never dropped and is still granted to `service_role`. It cancels through `update_order_status`, whose cancel branch returns stock without zeroing `reserved_quantity` and refunds nothing. No code calls it  | read     | 02     |
| F4  | `set_store_status` has two live overloads, each holding part of the table (publish and unpublish; suspend, restore and archive). The older one leaves `status_reason`, `status_changed_at` and `status_changed_by` as they were                                  | read     | 10     |
| F5  | `payments.state` never receives `PENDING` or `EXPIRED`, yet the reconciler reads them. `brands.status` never receives `DRAFT` or `SUSPENDED`; `refund_reason` never `STOCK_UNAVAILABLE`                                                                          | read     | 06     |
| F6  | `orders.payment_status` is a second copy of the payment's state that stays `PAID` after a refund                                                                                                                                                                 | reported | D3     |
| F7  | The client's `TERMINAL_STATUSES` has the server's name and a different set (it adds `EXPIRED` and `ABANDONED`). An open page for an abandoned order stops polling, though a late payment can still place or reject it                                            | read     | 05     |
| F8  | Checkout: a page restored from the back/forward cache clears `leaving` and not `submitting`, so Pay spins and refuses a tap (`Checkout.tsx` 174–180, 290–294, 364, 623). The page's own comment says Pay must work again; no test covers the restore             | read     | 14     |
| F9  | The staff's action buttons exist twice. `OrderDetailSheet` lacks the card's `waiting` rule and offers "Start Preparing" on a pre-order before its cutoff, which the server refuses                                                                               | read     | 05     |
| F10 | The WhatsApp bot has no words for `AWAITING_ACCEPTANCE` and `EXPIRED` (`whatsappBot.ts` 122–129), so a customer is sent the enum's spelling                                                                                                                      | read     | 03     |
| F11 | An order's timeline has no `expired` entry on either side, though `order.expired` is emitted                                                                                                                                                                     | read     | 03     |
| F12 | A store's 48 hours to answer a complaint is written in two SQL functions and a client constant, with nothing holding them equal                                                                                                                                  | read     | 11     |
| F13 | A late-payment rejection leaves `orders.status_reason` null; the reason is only in the event                                                                                                                                                                     | read     | D9     |
| F14 | `docs/SCHEMA.md` says nothing writes `EXPIRED` and nothing posts to the ledger, and omits the webhook outcome `REFUND_FAILED`                                                                                                                                    | reported | 01     |
| F15 | Both payment adapters turn an unknown provider status into `PENDING` with no log line                                                                                                                                                                            | reported | 07     |
| F16 | A refund the provider reports as failed has two outcomes: the webhook gives up to `MANUAL_REVIEW`, the reconciler queues it again                                                                                                                                | reported | D8     |
| F17 | `usePhotoUpload` keeps two sources of truth, and shows "failed" after one failed poll while polling goes on and may still succeed                                                                                                                                | reported | 15     |
| F18 | The session store has an unnamed state (a token with no user) that its guards read differently, and `login` lacks the epoch check `adoptSession` has                                                                                                             | reported | 16     |
| F19 | `useResource`: a disabled resource with no data reports loading forever; six callers work around it and four pagers re-implement its flags                                                                                                                       | reported | 17     |
| F20 | A breach recorded before a pre-order run is moved stays after the move changes the deadline                                                                                                                                                                      | reported | D10    |
| F21 | `create_checkout` refuses a run by `closed_at` and by the clock; `confirm_payment` checks the clock, `skipped` and the window, not `closed_at`                                                                                                                   | reported | 08     |
| F22 | Label maps for store status, review status and the open state have no fallback: a new server value throws or shows blank. Only order status has one                                                                                                              | reported | 11, 18 |
| F23 | `ChangeEmailSheet` has a dead end (both codes accepted, the change not landed); the Google button is not reset on a restore                                                                                                                                      | reported | 16     |
| F24 | `evaluateCancellation`'s restaurant branch allows moves the machine forbids and is reached only from tests                                                                                                                                                       | reported | 03     |

## The inventory

Every lifecycle found, grouped. "Kind" is the shape from [The pattern](#the-pattern) it belongs to (1–4), or "–"
for one that is ruled out. The verdict is a recommendation until the review.

### Orders and money

| #   | Lifecycle                 | Where its states live                                                              | Today                                                                                                                  | Kind | Verdict                                                                          | PR     |
| --- | ------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------------------------------------------------- | ------ |
| L1  | Order status              | `orders.status`, ten values; `domain/orderMachine.ts`                              | One table, thirteen SQL writers, two of them fed by it (F1, F2); five hand copies of the staff table in tests          | 1    | **Convert** (finish it): the missing move, the guard, lists derived              | 01–03  |
| L2  | Staff moves on the client | `orderStatus.ts` `STATUS_META`, two action blocks, `COMMAND_FOR`, `StaffPreorders` | Five places decide what staff may do (F9); no parity with the server                                                   | 4    | **Remove** the copies: the server sends the moves                                | 04, 05 |
| L3  | Checkout hold and stock   | `orders.hold_expires_at`, `order_items.reserved_quantity`                          | Three copies of the restock, one of which does not zero (F3); "held, not yet swept" computed three times in TypeScript | 2    | **Merge** into `return_order_stock` and one `holdState`                          | 02, 03 |
| L4  | "Was it paid"             | `orders.payment_status`, `orders.paid_at`                                          | A copy of the payment's state (F6)                                                                                     | –    | **Leave** as a fact, renamed in the docs; not a status (D3)                      | 01     |
| L5  | Payment state             | `payments.state`, seven values                                                     | Four writers, each with its own list; "paid" spelt as two different lists in eight places; two values never set (F5)   | 1    | **Convert**                                                                      | 06     |
| L6  | Refund state              | `refunds.state`, four values                                                       | Six writers; one check ties `PROCESSED` to its time                                                                    | 1    | **Convert**                                                                      | 06     |
| L7  | Provider status maps      | `integrations/payments/cashfree.ts`, `razorpay.ts`, `fake.ts`                      | A map per adapter with a silent default (F15)                                                                          | 1    | **Convert**: a map the compiler holds complete, a logged default, a test per map | 07     |
| L8  | Webhook inbox             | `payment_events.processed_at` and a free-text `outcome`                            | Outcomes are strings in one function; the finishing write has no "not yet processed" guard                             | 2    | **Convert** small: a list of outcomes and the guard                              | 07     |
| L9  | Settlement                | `orders.settled_at`                                                                | Set once by one function                                                                                               | –    | **Leave**: one writer, one way                                                   | –      |
| L10 | Deadlines and breach      | `sla_breached_at`, the acceptance and pickup deadlines                             | Set once by their sweeps (F20)                                                                                         | –    | **Leave** (D10)                                                                  | –      |
| L11 | Pickup code lock          | `orders.pickup_failed_attempts`                                                    | The limit of 5 is in `collect_order` and in `pickup.service.ts`                                                        | 4    | **Leave** the lifecycle; the number gets a parity test                           | 18     |
| L12 | Reconciliation exceptions | `recon_exceptions.resolved_at`                                                     | Two writers, a check, a unique open key                                                                                | –    | **Leave**: already constrained                                                   | –      |

### Pre-orders

| #   | Lifecycle        | Where its states live                                                           | Today                                                                                                                   | Kind | Verdict                                                               | PR     |
| --- | ---------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ---- | --------------------------------------------------------------------- | ------ |
| L13 | Pre-order run    | `order_window_runs`: `skipped`, `changed_at`, `closed_at`, `reminded_at`, times | About seven implied states; six SQL writers with no shared guard; "is it closed" derived seven ways on the server (F21) | 2    | **Convert**: one `runState`, sent to the client                       | 08     |
| L14 | A run on a phone | `cartRules.ts`, `useRunClosed.ts`, `StaffDashboard.tsx`                         | The device clock decides the cutoff in four places                                                                      | 4    | **Merge** to the one hook that needs a clock between polls            | 09     |
| L15 | Batch moves      | `transition_run_orders`, `StaffPreorders` `MOVES`                               | The SQL hard-codes `PLACED → PREPARING → READY`; the client repeats it                                                  | 4    | **Remove** the client copy (it reads the run's moves from the server) | 08, 09 |

### Stores and their people

| #   | Lifecycle       | Where its states live                                                    | Today                                                                                                       | Kind | Verdict                                              | PR  |
| --- | --------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ---- | ---------------------------------------------------- | --- |
| L16 | Store status    | `stores.status`, four values                                             | No table; two SQL overloads (F4); the client copies the table (`STORE_MOVES`) and labels it in three places | 1    | **Convert** and **merge** the overloads              | 10  |
| L17 | Brand status    | `brands.status`, the store's enum                                        | Only `ACTIVE → ARCHIVED` is ever made                                                                       | 1    | **Convert** as two rows of the store's table         | 10  |
| L18 | Taking orders   | `accepting_orders`, `paused_until`, `is_open`; `computeOpenState`        | One function names the open state; "can order" is written twice                                             | 2    | **Leave** the function; **merge** the two copies     | 12  |
| L19 | Invites         | `store_invites` and `brand_invites`: `accepted_at`, `revoked_at`, expiry | One lifecycle written twice in two services, with a third revoke; an expired invite is closed as "revoked"  | 2    | **Merge**: one `inviteState`                         | 12  |
| L20 | Policy versions | `cancellation_policy_versions.is_active`                                 | A trigger and a unique index enforce it                                                                     | –    | **Leave**: the best-enforced lifecycle in the schema | –   |
| L21 | Announcements   | `starts_at`, `ends_at`, `deleted_at`                                     | "Is it live" computed in three places                                                                       | 2    | **Merge** to one function                            | 12  |
| L22 | WhatsApp number | `stores.whatsapp_status`: `OFF`, `PENDING`, `LIVE`                       | An admin sets any value from any other; one check                                                           | –    | **Leave**: a setting, not a sequence                 | –   |

### Customers

| #   | Lifecycle              | Where its states live                                | Today                                                                                                   | Kind | Verdict                                | PR  |
| --- | ---------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------- | --- |
| L23 | Complaint              | `complaints.status`, three values                    | Strong checks, three writers; the 48 hours in three places (F12); the client reads an unknown as solved | 1    | **Convert**                            | 11  |
| L24 | Review                 | `store_reviews.status`, three values                 | Two kinds of `FLAGGED` told apart by comparing two times; the client's label map throws on a new value  | 1    | **Convert**                            | 11  |
| L25 | Media upload           | `media_uploads.status`, four values                  | Three writers, linear, no check tying the state to its columns                                          | 1    | **Convert**                            | 11  |
| L26 | Upload on the phone    | `usePhotoUpload.ts`                                  | A union with a second, derived truth beside it (F17)                                                    | 3    | **Convert**                            | 15  |
| L27 | Cart handoff           | `cart_handoffs`: `read_at`, `expires_at`, `order_id` | Three writers; about twenty scenario tests; no impossible state found                                   | –    | **Leave**: short-lived and well tested | –   |
| L28 | Notifications and push | `read_at`; `push_subscriptions.revoked_at`           | One-way flags; the browser owns two of push's three sources                                             | –    | **Leave**                              | –   |

### WhatsApp and accounts

| #   | Lifecycle                                 | Where its states live                                         | Today                                                                                                   | Kind | Verdict                                          | PR  |
| --- | ----------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------ | --- |
| L29 | WhatsApp conversation                     | `whatsapp_chats.mode` and a `state` in untyped JSON           | The bot's step is an implicit switch in `botTurn`; handing a chat back to the bot is written four times | 3    | **Convert**: a typed step, one hand-back         | 13  |
| L30 | WhatsApp sends, link codes, staff replies | claim rows and nullable times                                 | Small claim-then-finish rows, each with scenario tests                                                  | –    | **Leave**: two states each                       | –   |
| L31 | Email and phone proved                    | `profiles.email_verified_at`, `phone_verified_at`             | Several setters, each a different proof arriving from Supabase Auth                                     | –    | **Leave**: mirrors of another system's state     | –   |
| L32 | Session                                   | server: `session_activity`; client: `authStore.ts`            | The server's is a row and a sweep. The client's has an unnamed state (F18)                              | 3    | **Leave** the server's; **convert** the client's | 16  |
| L33 | Account deletion, step-up, admin MFA      | `profiles.deleted_at`; `domain/stepUp.ts`; `SecondFactor.tsx` | One function each; the MFA screen is already a union                                                    | –    | **Leave**: already explicit                      | –   |

### Flows the client owns

| #   | Lifecycle                              | Where its states live                                                   | Today                                                                                  | Kind | Verdict                                                           | PR  |
| --- | -------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ---- | ----------------------------------------------------------------- | --- |
| L34 | Checkout page                          | `pages/Checkout.tsx`: seven flags and a ref                             | Impossible combinations are representable, and one is reached (F8)                     | 3    | **Convert**, after the fix                                        | 14  |
| L35 | Payment step                           | `PaymentStep.tsx`                                                       | A union already; it ignores the order's status, so it can contradict the page above it | 3    | **Leave** the union; it reads the status                          | 14  |
| L36 | Pickup check                           | `VerifyPickup.tsx`: nine flags                                          | "Manual with matches" and two more impossible states are representable at the handover | 3    | **Convert**                                                       | 15  |
| L37 | Board action in flight                 | `StaffDashboard.tsx`: five collections keyed by order                   | "Pending and leaving" is representable                                                 | 3    | **Convert**: one map of order to phase                            | 05  |
| L38 | `useResource`                          | `lib/useResource.ts`                                                    | No idle state (F19)                                                                    | 3    | **Convert**: a `status` beside the fields callers already read    | 17  |
| L39 | Account sheets                         | `VerifyCodeSheet`, `ChangeEmailSheet`, `ForgotPassword`, Google sign-in | Many flags; two faults (F23)                                                           | 3    | **Fix** the two; **leave** the rest (D6)                          | 16  |
| L40 | Confirm dialogs                        | `asking`, `busy`, `error` in at least fifteen sheets                    | Three flags each, local to one sheet, no fault found                                   | –    | **Leave** (D6)                                                    | –   |
| L41 | Version gate, chunk recovery, language | `versionStore.ts`, `reloadPage.ts` and `boot.js`, `i18n.ts`             | Two implementations of the reload, held equal by a test                                | –    | **Leave**: `boot.js` must stand alone, and the parity test exists | –   |
| L42 | Cart, quote, item sheet, SDK launch    | `cartStore.ts`, `useCheckoutQuote.ts`, `ItemDetailSheet.tsx`            | Unions or guarded; the quote is the model for a derived loading state                  | –    | **Leave**                                                         | –   |

The client's remaining copies of a server list, each small: the statuses that ask for push permission
(`notificationRules.ts`), `KEY_SETTLED` in `Checkout.tsx`, the policy stages and templates (`policyRules.ts`), the
review moves (`FlaggedReviews.tsx`) and `STORE_MOVES`. They get parity tests in PR 18.

## Build order

"Built by" and "Merge" follow [How the team works P13](#how-the-team-works-p13). Sizes are files / lines, tests
included. "Fix" marks a PR that changes behaviour on purpose.

| #   | PR                                                            | Covers                   | Depends on         | Built by    | Merge | Size     |
| --- | ------------------------------------------------------------- | ------------------------ | ------------------ | ----------- | ----- | -------- |
| 01  | The order table tells the truth; `docs/LIFECYCLES.md`         | L1, L4                   | –                  | main        | agent | 10 / 450 |
| 02  | The guard, observing orders; dead order paths removed         | L1, L3                   | 01                 | main        | user  | 12 / 600 |
| 03  | Server: every order list derives from the machine (two fixes) | L1, L3                   | 01                 | implementer | agent | 22 / 700 |
| 04  | Server: staff moves on the order                              | L2                       | 03                 | main        | agent | 10 / 400 |
| 05  | Client: one action block, moves from the server (two fixes)   | L2, L37                  | 04                 | implementer | agent | 22 / 800 |
| 06  | Payments and refunds: two tables, observed                    | L5, L6                   | 02                 | main        | user  | 16 / 700 |
| 07  | Provider maps and the webhook inbox                           | L7, L8                   | –                  | main        | user  | 12 / 450 |
| 08  | Pre-order runs: one state function                            | L13, L15                 | –                  | main        | agent | 16 / 650 |
| 09  | Client: a run's state from the server, one clock              | L14, L15                 | 08                 | implementer | agent | 12 / 400 |
| 10  | Store status: one table, one function (fix)                   | L16, L17                 | 02                 | main        | user  | 16 / 650 |
| 11  | Complaints, reviews, uploads: tables and guards               | L23–L25                  | 02                 | main        | agent | 18 / 700 |
| 12  | Invites, announcements, "can order": one function each        | L18, L19, L21            | –                  | implementer | agent | 14 / 450 |
| 13  | WhatsApp conversation: a typed step, one hand-back            | L29                      | –                  | main        | agent | 12 / 550 |
| 14  | Client: checkout as one state (fix)                           | L34, L35                 | –                  | main        | user  | 8 / 500  |
| 15  | Client: the pickup check and the photo upload                 | L26, L36                 | –                  | implementer | agent | 12 / 600 |
| 16  | Client: the session and two account sheets (fixes)            | L32, L39                 | –                  | main        | agent | 12 / 500 |
| 17  | Client: `useResource` gains idle                              | L38                      | –                  | main        | agent | 14 / 450 |
| 18  | Parity tests for the client's remaining copies                | L11, the rest            | 03, 10, 11         | implementer | agent | 10 / 350 |
| 19  | The guards enforce                                            | L1, L5, L6, L16, L23–L25 | a release observed | main        | user  | 4 / 150  |
| 20  | Closing: the lifecycle check in CI                            | all                      | every other PR     | main        | agent | 6 / 300  |

Why this order. Orders first (01–05): it is the lifecycle that moves money and stock, the only one with a table,
and the table is wrong today. PR 02 builds the one guard every later server PR reuses, so 06, 10 and 11 are a
table, some rows and a `create trigger` each. Payments and refunds follow at once (06, 07) so their guard gets the
longest observation. The rest is independent: runs (08, 09), stores (10), the three small enums (11), the merges
(12), WhatsApp (13) and the client's own flows (14–17) can fill any gap while a review waits. Enforcing (19) waits
for a release that has run with the guards observing. The CI check (20) closes the pass, so a lifecycle added
afterwards cannot arrive without its table.

Four tracks can run side by side after PR 02: money (06, 07, 19), the other server lifecycles (08, 10–13), the
staff board (04, 05, 09) and the client's own flows (14–17). At most one of them has a migration open at a time.

**Checkpoints.** After PR 05, PR 11 and PR 17: the gate in both packages on a fresh `origin/dev`, the e2e smoke,
and the staging journeys (an order from checkout to collection, a cancel with its refund, a pre-order through its
batch). After PR 06 has been on staging for a day, and again before PR 19, the audit page is read for
`lifecycle_violation`.

## The pull requests

Each section is the specification until its PR merges. `/before-write` runs first in each.

### PR 01 — The order table tells the truth; `docs/LIFECYCLES.md`

- [ ] Merged

- `domain/orderMachine.ts`: `PENDING_PAYMENT` gains `REJECTED: ['SYSTEM']` (F1, D2), with the comment that says
  when (a pre-order's run skipped while it was being paid). The comment at the top stops claiming that the SQL
  takes its sources from the table and says what holds them together instead (the guard and its parity test, from
  PR 02).
- `orderMachine.safe.test.ts`: the move in `MOVES`. `confirm-payment.test.ts`: the missing case, a run skipped
  between checkout and payment ends `REJECTED` with a full refund requested and the event's reason
  `ORDER_WINDOW_CLOSED_AFTER_PAYMENT`.
- `docs/LIFECYCLES.md` (new, and a row in the ownership map of `docs/README.md`): the inventory above as the
  permanent record of "how it is today": each lifecycle, where its table is, its writers, and for one that is
  left alone the reason. This plan's inventory collapses to a link once the doc exists, and each later PR updates
  its row.
- `docs/SCHEMA.md`: the three stale lines (F14); `orders.payment_status` described as the fact "this order was
  paid", not a status (L4). `docs/ARCHITECTURE.md` "Order lifecycle": the new arrow.

No behaviour changes: the table gains a move the database already makes. Docs: as listed. Intent:
`--server patch`.

**Done when** the new test passes against local Supabase and fails if the `v_run_skipped` branch is removed from a
scratch copy of the function.

### PR 02 — The guard, observing orders; dead order paths removed

- [ ] Merged

`/before-write`: schema-guard, expected NEW TABLE (`lifecycle_transitions`, `lifecycle_guards`).

- Migration `<ts>_lifecycle_guard.sql`:
  - `lifecycle_transitions (lifecycle text, from_state text, to_state text, primary key (all three))` and
    `lifecycle_guards (lifecycle text primary key, enforce boolean not null default false)`; RLS on with no
    policy, `service_role` reads only.
  - `guard_transition()`, a trigger function taking the lifecycle's name and the column as arguments. Same state:
    nothing. A listed pair: nothing. An unlisted pair: with `enforce` it raises `INVALID_STATUS_TRANSITION`
    (`P0001`, with the pair in `detail`); without, it writes one `audit_log` row (entity type
    `lifecycle_violation`, the row's id, the pair, `app.actor`) and lets the update through.
  - The order pairs, written out from `ORDER_MACHINE`, and the trigger `orders_status_guard`,
    `before update of status on orders`.
  - `drop function public.cancel_order(uuid, public.order_status[], public.refund_reason, jsonb, text)` (F3).
  - `update_order_status` re-created with its cancel branch reduced to `perform public.return_order_stock(…)`,
    so the restock has one body and always zeroes what it returned. `abandon_checkout`'s own copy is compared
    with it in this PR and replaced the same way only if the two are equal in effect.
- `schemas/admin.schema.ts`: `lifecycle_violation` in `AUDIT_ENTITY_TYPES`, so the audit page can filter on it.
- `server/test/api/lifecycle-guard.test.ts`: the parity test of [the pattern](#the-pattern) for orders (the
  table's pairs equal the rows; each unlisted pair, updated directly, leaves a violation row and, with `enforce`
  set inside the test's transaction, is refused); the whole existing server suite leaves **no** violation row
  (an `afterAll` in the global setup asserts it, which turns every existing order test into a test of the table).

Tests: as above, plus the stock test for a cancel through `update_order_status` (`reserved_quantity` is 0
afterwards; it fails against the old body).

Docs: `docs/SCHEMA.md` (the two tables, the trigger, the dropped overload), `docs/LIFECYCLES.md`,
`docs/BACKEND_STRUCTURE.md` (how a new lifecycle gets its guard). Intent: `--server patch`.

**Done when** the server suite is green with zero violation rows, and adding a bogus pair to the TypeScript table
alone fails the parity test.

### PR 03 — Server: every order list derives from the machine

- [ ] Merged

No migration. Each hard-coded subset becomes a named list in `orderMachine.ts` or a call to `sourcesOf`:

- `order.service.ts` `STAFF_ROUTE_STATUSES` → `LISTED_STATUSES`; `pickup.service.ts` 58 takes its two statuses from
  `sourcesOf('COLLECTED', 'STAFF')` and keeps its time bound on the expired ones; `eta.service.ts` 35 and 42 → one
  `QUEUED_STATUSES`; `checkout.service.ts` 402 → `HIDDEN_STATUSES`; `domain/cancellation.ts` `POLICY_STAGES` →
  `ACTIVE_STATUSES` (only if the PR's first test shows they are equal); `schemas/orderWindow.schema.ts` 127.
- `checkout.service.ts` 249, 341, 408: one `holdState(order, now)` (L3).
- `domain/notifications.ts`: the fifteen `while:` arrays stay (they are choices), typed
  `readonly OrderStatus[]`, with a test that each names only listed statuses.
- `status: string` → `OrderStatus` in `cancellation.ts` and `whatsappBot.ts`.
- **Fix (F10):** the bot's words become `Record<ListedStatus, string>`, so the compiler asks for every status a
  customer can see; `AWAITING_ACCEPTANCE` and `EXPIRED` get their words.
- **Fix (F11):** `TIMELINE_TYPES` gains `expired`, with its label on the client (an additive DTO value; the
  client's `timelineLabel` already has a default for a type it does not know).
- `evaluateCancellation`'s restaurant branch (F24): removed with its tests if nothing in `src` reaches it.
- The hand copies in `order-fsm.test.ts` and `store-orders.test.ts` are derived from the machine; `MOVES` stays
  the oracle.

Tests: the bot test for both statuses (seen failing first); the timeline test for an expired order; the existing
suites unchanged otherwise. Docs: `docs/BACKEND_STRUCTURE.md`, `docs/API.md` (the timeline type). Intent:
`--server patch --client patch`.

**Done when** `grep` finds no order status spelt in a service outside `orderMachine.ts`, the notification
templates and the SQL calls' named arguments.

### PR 04 — Server: staff moves on the order

- [ ] Merged

- The staff order DTO gains `moves: OrderStatus[]`: what this caller may do to this order now, from
  `ALLOWED_TRANSITIONS`, the caller's capability and the rule that today lives only in SQL (a pre-order before
  its cutoff has none forward). Additive; a deployed client ignores it.
- A run in the board's read gains `moves` the same way (`PREPARING` or `READY` for the batch), for PR 09.
- `serializers.ts`, `types/api.ts`, the client's DTO copy, `node scripts/ci/check-dto-parity.mjs`.

Tests: `store-orders.test.ts`: for every status, `moves` equals what the status route then accepts (the walk
that already exists, read from the new field); a pre-order before its cutoff has no forward move and gains one
after. Docs: `docs/API.md`. Intent: `--server minor`.

**Done when** for all ten statuses the route accepts exactly the moves the DTO lists.

### PR 05 — Client: one action block, moves from the server

- [ ] Merged

`/before-write`: reuse-scout, expected EXTEND (`StaffOrderCard`'s block becomes the shared one).

- `features/orders/StaffOrderActions.tsx`: the one block of buttons, drawn from `order.moves`, used by
  `StaffOrderCard` and `OrderDetailSheet` (**fix**, F9: the sheet can no longer offer what the card hides).
- `orderStatus.ts`: `STATUS_META` keeps labels, copy, icons and classes and loses `next`, `actionLabel` and
  `canCancel`; the label of a move is a map from the target status. `COMMAND_FOR` in `StaffDashboard.tsx` and
  `MOVES` in `StaffPreorders.tsx` read the server's moves.
- `TERMINAL_STATUSES` is renamed to what it means (`SETTLED_STATUSES`: nothing left for the customer to wait
  for) and gets its parity test against the server's `FINISHED_STATUSES`; **fix** (F7, D5): an open page for an
  `ABANDONED` order keeps polling, at the slow interval, so a late payment shows.
- `StaffDashboard.tsx`: the five collections become one `Map<orderId, { phase, error }>` with the phases
  `idle`, `pending`, `failed`, `leaving` (L37).
- `client/e2e/fixtures.ts` `COMMAND_STATUS` and the journeys' own lists follow.

Tests: `StaffOrderActions.test.tsx` (each of the ten statuses with each plausible `moves`; the sheet and the
card render the same buttons for the same order), `orderStatus.test.ts` loses its hand copy of the transition
table, `useOrder.test.ts` for the abandoned page (seen failing first), `StaffDashboard.test.tsx`, the e2e smoke,
the visual gate. Docs: `docs/COMPONENTS.md`, `docs/FRONTEND_STRUCTURE.md`. Intent: `--client patch`.

**Done when** no file under `client/src` outside `orderStatus.ts` and the tests decides what a status may become.

### PR 06 — Payments and refunds: two tables, observed

- [ ] Merged

- `domain/paymentMachine.ts` and `domain/refundMachine.ts`, each with its oracle test. Payment: `CREATED → PAID`,
  `CREATED → FAILED`, `FAILED → PAID` (a late success, intended), `PAID → PARTIALLY_REFUNDED → REFUNDED`,
  `PAID → REFUNDED`. `PENDING` and `EXPIRED` are in the type and in no pair (F5, D7). Refund: `REQUESTED` and
  `PROCESSING` either way, either of them to `PROCESSED` or `MANUAL_REVIEW`, and `MANUAL_REVIEW → REQUESTED` (an
  admin's retry) or `→ PROCESSED` (the provider says so).
- Derived lists replace the two spellings of "paid" (`payment.service.ts` 59, `order.service.ts` 273 and 319,
  `jobs/reconcile.ts` 104 and 116) and of "still open" for a refund. The SQL's own lists stay; the guard covers
  them.
- Migration: the pairs, and the two triggers, both observing.
- The parity test for both, and the zero-violations assertion now covers them.

Tests: as the pattern says; the refund and payment scenario suites unchanged. Docs: `docs/PAYMENTS.md` (the two
diagrams), `docs/SCHEMA.md`, `docs/LIFECYCLES.md`. Intent: `--server patch`.

**Done when** the suite is green with zero violations and a day of staging shows none.

### PR 07 — Provider maps and the webhook inbox

- [ ] Merged

- Each adapter's status map is typed against the list of statuses its provider documents, so a missing one is a
  compile error; an undocumented value still maps to `PENDING` (the safe side: the reconciler asks again) and now
  logs once at `warn` with the provider and the value (F15). A test walks each map.
- `payment.service.ts`: the inbox outcomes become a const list (`REFUND_FAILED` included), and the finishing
  update carries `processed_at is null`, so two deliveries of one event cannot both finish it.
- F16 is **not** changed here: it is a decision about money (D8).

Tests: the map walks, an unknown status (the log line and `PENDING`), two concurrent deliveries of one event.
Docs: `docs/PAYMENTS.md`, `docs/LOGGING.md`. Intent: `--server patch`.

**Done when** each provider's documented statuses appear in exactly one map and one test.

### PR 08 — Pre-order runs: one state function

- [ ] Merged

- `domain/preorder.ts`: `runState(run, window, now)` returns one of `SCHEDULED`, `OPEN`, `CUTOFF`, `CLOSED`,
  `PICKUP`, `OVER`, `SKIPPED`, `MOVED_AWAY` (the last two are today's one `skipped` flag, told apart by
  `changed_at`, D11). Property tests cover every combination of the columns and the clock, and that time alone
  only moves a run forward.
- The seven derivations call it: `preorder.service.ts` 167, `order.service.ts` 174, `eta.service.ts` 43,
  `domain/banner.ts` 126, `banner.service.ts` 62, `notification.service.ts` 316, `menu.service.ts` 125.
- The run DTO gains `state` (additive); `OPEN` and `UPCOMING` stay for deployed clients.
- F21 is proved or dismissed first: a test pays a checkout for a run that the close sweep has closed. If it
  places the order, that is a decision for the user before any SQL changes (`confirm_payment` is a money
  function); the test is kept either way.

Tests: as above; the pre-order suites unchanged. Docs: `docs/API.md`, `docs/LIFECYCLES.md`. Intent:
`--server minor`.

**Done when** `closed_at`, `cutoff_at` and `skipped` are read in one TypeScript function outside the serializer.

### PR 09 — Client: a run's state from the server, one clock

- [ ] Merged

The client reads `run.state` and `run.moves`. `useRunClosed` stays as the one place a device clock is used
(to close a run between two polls, never to open one); `cartRules.ts` `openRuns` and `runClosed`, and the
fallback in `StaffDashboard.tsx`, call it or the server's field. `StaffPreorders` draws its batch buttons from
`run.moves`.

Tests: `useRunClosed.test.ts`, `cartRules.test.ts`, `StaffPreorders.test.tsx`; a device clock an hour wrong
changes nothing the server said. Docs: `docs/COMPONENTS.md`. Intent: `--client patch`.

**Done when** `cutoffAt` is compared with a clock in one client file.

### PR 10 — Store status: one table, one function

- [ ] Merged

- `domain/storeMachine.ts`: `DRAFT ↔ ACTIVE` (the owner), `ACTIVE ↔ SUSPENDED` (an admin), anything but
  `ARCHIVED` `→ ARCHIVED` (the owner with a code, or an admin). A brand's `ACTIVE → ARCHIVED` is two rows of the
  same table under the lifecycle name `brand`.
- Migration: the pairs and the two triggers, observing; the four-argument `set_store_status` re-created as a
  call to the five-argument one, so every move writes `status_reason`, `status_changed_at` and
  `status_changed_by` (**fix**, F4). `store.service.ts` 194 passes its reason.
- Client: `adminStatus.ts` `STORE_MOVES` gets a parity test against the server's table; the three label maps
  become one, with a fallback for an unknown value (F22).

Tests: the oracle and parity tests; publish then suspend then restore leaves the right reason each time (seen
failing first); `store-lifecycle.test.ts` and `admin-stores.test.ts` unchanged. Docs: `docs/SCHEMA.md`,
`docs/PERMISSIONS.md`, `docs/LIFECYCLES.md`. Intent: `--server patch --client patch`.

**Done when** one SQL function body decides a store's moves, and the audit page shows who changed a status and
why for every one.

### PR 11 — Complaints, reviews, uploads: tables and guards

- [ ] Merged

- `domain/complaintMachine.ts`, `reviewMachine.ts`, `uploadMachine.ts`, each with its oracle test; the pairs and
  three triggers, observing. Review: the two kinds of `FLAGGED` are named by one function (`flagSource`), not by
  comparing two times in a service.
- **F12:** the 48 hours becomes one SQL function, `complaint_store_answer_window()`, called by both writers, and
  one server constant that `/api/config` sends; the client's `STORE_ANSWER_HOURS` reads it (D12).
- Client: a fallback label for an unknown complaint, review or upload status (F22); `complaintRules.test.ts`
  (it has none).

Tests: as the pattern says, plus the answer-window boundary on both sides of 48 hours. Docs: `docs/SCHEMA.md`,
`docs/CONFIGURATION.md`, `docs/LIFECYCLES.md`. Intent: `--server patch --client patch`.

**Done when** the three suites are green with zero violations.

### PR 12 — Invites, announcements, "can order": one function each

- [ ] Merged

- `domain/invite.ts` (new): `inviteState(invite, now)` → `OPEN`, `EXPIRED`, `ACCEPTED`, `REVOKED`, used by
  `team.service.ts`, `adminBrand.service.ts` and `stagingTeam.service.ts`. The write that closes an expired
  invite before a new one is made stays (the unique index needs it); reads name it `EXPIRED`.
- `domain/banner.ts`: one `announcementState`, called by `announcement.service.ts` and `banner.service.ts`.
- `domain/schedule.ts`: `canOrder(openState)`, called by `schedule.service.ts` 110 and
  `orderPlacement.service.ts` 173.

Tests: each function over every combination of its inputs; the team, banner and schedule suites unchanged.
Docs: `docs/LIFECYCLES.md`, `docs/BACKEND_STRUCTURE.md`. Intent: `--server patch`.

**Done when** each of the three states is computed in one function.

### PR 13 — WhatsApp conversation: a typed step, one hand-back

- [ ] Merged

- `domain/whatsappBot.ts`: the chat's step becomes a union (`idle`, `awaitingQuantity`, `awaitingReport`) parsed
  from the stored JSON with zod at the edge; `botTurn`'s switch becomes a table of step × kind of message, and
  `botNeeds` reads the same table. A test walks every cell.
- One SQL function, `hand_back_chat(p_chat_id, p_reason)`, called by the cron sweep, the inbox-off trigger and
  `releaseChat`; it clears `handed_over_at`.

Tests: the cell walk; the chat suites unchanged. Docs: `docs/LIFECYCLES.md`, `docs/SCHEMA.md`. Intent:
`--server patch`.

**Done when** `mode = 'BOT'` is written in two places (a turn, and the hand-back).

### PR 14 — Client: checkout as one state

- [ ] Merged

- **Fix first (F8):** `Checkout.test.tsx` gains the restore case (a `pageshow` with `persisted` after Pay was
  tapped; Pay must be tappable). It is seen failing, then the restore clears the whole in-flight state.
- Then the conversion: `features/checkout/checkoutState.ts` holds one union (`editing`, `repricing`,
  `submitting`, `verifying` with which of email or phone, `leaving`, `failed`) and its transition table, tested
  pair by pair; `Checkout.tsx` reads it. `checkoutKeyStore.ts`: `dropKey` and `reset` become one.
- `PaymentStep.tsx` reads the order's status, so it cannot say items are held on an abandoned order.

Tests: as above, the existing 1,478-line suite unchanged, the checkout e2e. Docs: `docs/FRONTEND_STRUCTURE.md`.
Intent: `--client patch`.

**Done when** the restore test passes and `Checkout.tsx` holds no boolean that describes the submit.

### PR 15 — Client: the pickup check and the photo upload

- [ ] Merged

- `VerifyPickup.tsx`: one union (`entering`, `choosing`, `matched`, `manual`, `locked`, `codesOff`) with its
  table; "locked" and "codes off" are mapped once.
- `usePhotoUpload.ts`: the derived `view` becomes the state; a failed poll is `retrying`, not `failed`, while
  polling goes on (**fix**, F17); the busy list and the step labels are exported once.

Tests: a pair walk for each; `VerifyPickup.test.tsx` and `usePhotoUpload.test.ts` unchanged otherwise; the
upload case for a poll that fails once and then succeeds (seen failing first). Docs: `docs/COMPONENTS.md`.
Intent: `--client patch`.

**Done when** neither file holds a combination of flags its type allows and its screen cannot show.

### PR 16 — Client: the session and two account sheets

- [ ] Merged

- `authStore.ts`: `session` is `signedOut`, `restoring`, `signedIn` or `profileUnavailable`; `RequireAuth`,
  `RequireRole`, Login and Register read that one value. `login` gets the epoch check `adoptSession` has, proved
  first by a test that signs out while the profile read is in flight (F18).
- `ChangeEmailSheet.tsx`: "both codes accepted, not landed" gets its retry. `GoogleSignInButton.tsx` resets on a
  restore (F23). Each is proved by a failing test first; if the test cannot be made to fail, the finding is
  struck from this file and nothing is changed.

Tests: `authStore.test.ts`, `roles.test.tsx`, the two sheets'. Docs: `docs/FRONTEND_STRUCTURE.md`. Intent:
`--client patch`.

**Done when** no guard reads `token` and `user` separately.

### PR 17 — Client: `useResource` gains idle

- [ ] Merged

`status` (`idle`, `loading`, `ready`, `failed`) beside the fields callers already read, which keep their
meaning except that a disabled resource with no data is `idle` and `isLoading: false` (F19). The six workarounds
are removed. The four pagers keep their own flags (D6): a shared pager would be a second abstraction for four
callers that differ in what a page is.

Tests: `useResource.test.ts` gains the state walk; every caller's suite unchanged; the e2e smoke. Docs:
`docs/COMPONENTS.md`. Intent: `--client patch`.

**Done when** no caller of `useResource` computes its own "not asked yet".

### PR 18 — Parity tests for the client's remaining copies

- [ ] Merged

One `.safe.test.ts` per copy, each reading the server's source as text, as `preorder-limits-parity` does: the
push-permission statuses against `domain/notifications.ts`, `KEY_SETTLED` against the refusals
`checkout.service.ts` settles a key for, the policy stages and templates, the review moves, and the pickup lock's
5 against `collect_order`. Label maps for the open state get a fallback (F22).

Docs: `docs/TESTING.md` (the parity list). Intent: none (`no-release`): tests only, unless a fallback is added
(`--client patch`).

**Done when** changing any of those server lists alone fails a test that names the client file.

### PR 19 — The guards enforce

- [ ] Merged

One migration: `update lifecycle_guards set enforce = true` for the lifecycles whose guards have observed a
release on staging and production with no `lifecycle_violation` recorded. The user reads production's audit page
and says so; the agent reads staging's. A lifecycle with a violation stays observing until its cause is a merged
fix.

Tests: the parity tests' "refused" half now runs against the real setting. Docs: `docs/LIFECYCLES.md`,
`docs/DEPLOYMENT.md` (how to turn one guard back to observing: one row, no deploy). Intent: `--server patch`.

**Done when** an unlisted move made by hand on local Supabase is refused for every guarded table.

### PR 20 — Closing: the lifecycle check in CI

- [ ] Merged

`scripts/ci/check-lifecycles.mjs`, in the `repo` job: every enum type, and every column named `status`, `state`,
`mode` or `phase`, in the migrations is either a lifecycle with rows in `lifecycle_transitions` and a row in
`docs/LIFECYCLES.md`, or is listed in the script's "not a lifecycle" list with its reason. A new one in neither
fails the PR that adds it. Its own test feeds it a migration with an unlisted enum.

Docs: `docs/TESTING.md`, `.claude/rules/backend.md` §10 (a new stored state ships with its table, its rows and
its guard), `.claude/rules/frontend.md` §4 (a flow with more than two states is a union with a tested table).
Intent: none (`no-release`).

**Done when** the check fails on a scratch migration that adds `create type public.demo_status`.

## Decisions (the review, step 2)

The roadmap's second step is a review with the user: is each lifecycle needed, and is it a copy of another? These
are the questions that review has to answer, each with the default this plan is written for. None is answered.

| #   | Question                                                                       | Default                                                                                                                                          | Changes |
| --- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| D1  | How the SQL is held to the table                                               | One trigger reading a table of pairs, observing first. The alternative, tests only, leaves a forgotten or future writer unguarded                | 02      |
| D2  | F1: the table gains the move, or the function stops making it                  | The table gains it: the comment in `confirm_payment` shows it is meant, and the customer gets a refund either way                                | 01      |
| D3  | `orders.payment_status`                                                        | Kept as "this order was paid" and documented as that; the client reads it, so removing it would take two releases for no gain                    | 01      |
| D4  | Who decides what staff may do to an order                                      | The server sends `moves`; the alternative is a parity test over the client's table, which cannot express the pre-order cutoff                    | 04, 05  |
| D5  | F7: a page open on an abandoned order                                          | Keeps polling at the slow interval                                                                                                               | 05      |
| D6  | The fifteen confirm dialogs, the four pagers, the account sheets with no fault | Left: three flags local to one sheet, no fault found, and a shared hook would touch every one of them for no change a user can see               | 16, 17  |
| D7  | Enum values nothing writes (F5)                                                | Left in the type (Postgres cannot drop an enum value without rebuilding the type), absent from every pair, and no longer named by readers        | 06      |
| D8  | F16: a refund the provider reports as failed                                   | Not changed without an answer: the webhook's "give up" and the reconciler's "try again" are both defensible, and it is the user's money decision | 07      |
| D9  | F13: `status_reason` on a late-payment rejection                               | Left null: setting it means re-creating `confirm_payment`, and the event already holds the reason the order page shows                           | –       |
| D10 | F20: a breach recorded before a run is moved                                   | Kept: the customer was promised the earlier time when it was breached                                                                            | –       |
| D11 | A run's one `skipped` flag with two meanings                                   | Named apart by `runState`; no new column                                                                                                         | 08      |
| D12 | The 48 hours a store has to answer a complaint                                 | A platform constant in one place on each side with a parity test, not a site setting: its comment ties it to the consumer rules                  | 11      |
| D13 | An expired order collected late without the code check                         | Left as it is until the user says whether "Collected late" should ask for the code                                                               | –       |
| D14 | When P13 starts, against P9–P12                                                | PRs 01–03 at once (they are small and the table is wrong today); the rest between other phases' PRs, since most depend on nothing                | all     |

## ADRs this plan touches

A new one, `docs/adr/015-lifecycle-guards.md`, is written with PR 02: one table of pairs and one trigger function
hold every stored state to its machine; guards observe before they enforce; the TypeScript table stays the place
people read and the parity test holds the two together. None is amended. The plan leans on
[ADR-002](../docs/adr/002-outbox-pgmq-pg-cron.md) (the cron sweeps are writers like any other, which is why the
guard lives in the database and not in the API).

## CLAUDE.md edits, aggregated

| Section | Change                                                                                     | PR  |
| ------- | ------------------------------------------------------------------------------------------ | --- |
| §10     | A stored state has one transition table, its rows in `lifecycle_transitions` and its guard | 20  |
| §6      | `docs/LIFECYCLES.md` in the ownership map (`docs/README.md`)                               | 01  |

## Closing pass 1

Once every box is ticked: on a fresh `origin/dev`, the gate in both packages, `pnpm run e2e:chromium`, the WebKit
smoke, the staging journeys, and `/break` on the order and payment routes (the guards are a new way for a write to
be refused). A `claude-security` scan runs on PR 02's and PR 06's branches. Every row of
[the inventory](#the-inventory) then reads converted, merged, removed, or left with its reason, in
`docs/LIFECYCLES.md`; the roadmap's P13 section records pass 1 as done and this file keeps only
[pass 2](#pass-2-after-the-last-phase).

## Pass 2: after the last phase

Due when the last phase ships (P12 in the roadmap's order; a phase added later moves it). Its scope is everything
added since pass 1's search (`9d33e0fa`), and it should be small:

- PR 20's check means no stored state arrived without its table, so the database half is a read of
  `docs/LIFECYCLES.md` against the check's two lists.
- The server and client halves repeat this pass's three searches over `git diff 9d33e0fa..origin/dev`, looking
  for the same three things: a state spread over flags and nullable times, a server decision repeated on the
  client, and one lifecycle written in two places.
- Already known to be waiting for it: P11's tabs and bills (a tab opens, fills, is billed, is settled), P10's
  recommender jobs, P9's compliance checklist, and P12's two client flows, which that plan builds explicit from
  the start ([P12_DISCOVERY.md](P12_DISCOVERY.md#how-the-team-works-p12)).

Pass 2 gets its own findings table and PR list in this file when it starts; nothing is designed for it now.

## User steps (cannot be done from the repository)

- The review: answer [D1–D14](#decisions-the-review-step-2), D8 above all (it is about refunds), and strike any
  inventory row whose verdict is wrong.
- Review and merge PRs 02, 06, 07, 10, 14 and 19.
- Before PR 19: read production's audit page for `lifecycle_violation` after a release has run with the guards
  observing, and say what it shows.

## Risks and gotchas

- **A guard that refuses a legal move stops real orders.** This is why every guard observes first, why the whole
  existing suite must leave zero violations, and why turning one back to observing is one row and no deploy.
- **A trigger runs on every status change.** It is one primary-key lookup in a table of about sixty rows. PR 02
  measures a status move before and after on local Supabase and records it in `docs/PERF_BASELINE.md`.
- **Re-creating a SQL function is the riskiest edit in this plan.** PRs 02 and 10 each re-create one small one.
  Build the new body by splitting and joining text, never with a regex replace: a `$$` in a replacement string
  has corrupted a migration here before.
- **Two tables can drift only through a migration.** The pairs live in TypeScript and in rows. The parity test
  makes a change to one without the other fail CI, and migrations are append-only, so the rows change only by a
  new migration in the same PR as the table.
- **"Read" is not "reproduced".** F8 in particular is a reading of four lines; whether a phone's browser keeps
  the checkout page in its back/forward cache after the provider's page is for PR 14's test, and then a real
  device, to say.
- **The searches were wide, not exhaustive.** Large test files were searched, not read; form components with
  only plain flags were skipped. A lifecycle that turns up while a PR is being built is added to the inventory in
  that PR, with its verdict.
- **A conversion that "only tidies" is where regressions hide.** The checkout, the session and `useResource` are
  the three client files most of the app stands on. Each of their PRs keeps the existing suite untouched and adds
  to it; a PR that needs to change an existing assertion is a fix and says so.
