# Jobs

Background work: the outbox, the queues and the schedules ([ADR-002](adr/002-outbox-pgmq-pg-cron.md)). Tables and
functions in detail: [SCHEMA.md](SCHEMA.md). The job runner is [below](#handlers-and-the-runner); the worker process
that runs it is [below](#the-worker-process).

## The outbox

- A transition function calls `emit_event(...)` before it returns. `emit_event` inserts a `domain_events` row and
  sends the event to every queue subscribed to its type or to its family, inside the caller's transaction: the state
  change, its event and its queue messages commit together, or a raise leaves none of them.
- Every queue message is
  `{ eventId, type, aggregateId, storeId, payload, actor, requestId, occurredAt }`.
- Event types are `<aggregate>.<what happened>` in lower case (`order.placed`, `order.ready`). The family is the part
  before the first dot plus `.*` (`order.*`).
- Payloads carry ids and statuses: never a whole row and never an amount (the free tier's 500 MB, ADR-011). A handler
  reads anything else it needs.
- Delivery is at least once: a message whose handler did not finish comes back after its visibility timeout. Every
  handler is idempotent through a natural key (one notification per event, user and channel).

## Order events

Emitted by `create_checkout`, `abandon_checkout`, `attach_payment`, `confirm_payment`, `mark_payment_failed`, `request_refund`, `mark_refund_processed`, `mark_refund_retry`, `record_payment_event` and `update_order_status` ([SCHEMA.md](SCHEMA.md#functions)), in the same transaction as
the change: a transition that raises (a stock refusal, an invalid move) leaves no event.

| Type                        | Emitted when                                                                                                                                                                                                               | Payload                                                                                                                                                                                                                                                                                                                |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `order.placed`              | a paid order is placed (`confirm_payment`; no route places an order any other way since `place_order` was dropped)                                                                                                         | `{ orderNumber, pickupToken }`                                                                                                                                                                                                                                                                                         |
| `order.preparing`           | a status changes to `PREPARING`                                                                                                                                                                                            | `{ orderNumber, from, to }`                                                                                                                                                                                                                                                                                            |
| `order.ready`               | a status changes to `READY`                                                                                                                                                                                                | `{ orderNumber, from, to }`                                                                                                                                                                                                                                                                                            |
| `order.collected`           | a status changes to `COLLECTED`                                                                                                                                                                                            | `{ orderNumber, from, to }`                                                                                                                                                                                                                                                                                            |
| `order.cancelled`           | a status changes to `CANCELLED` (`cancel_order`)                                                                                                                                                                           | `{ orderNumber, from, to, by, reason }`, `by` is `CUSTOMER` or `STORE`, `reason` the store's reason or `CUSTOMER_CANCELLED`; `by` and `reason` come only from the 8-argument `cancel_order`, while the retained 5-argument one (through `update_order_status`) and older events carry just `orderNumber`, `from`, `to` |
| `order.checkout_started`    | a checkout is created, `PENDING_PAYMENT` with a stock hold (`create_checkout`)                                                                                                                                             | `{ orderNumber }`                                                                                                                                                                                                                                                                                                      |
| `payment.created`           | a provider's order is attached to a checkout (`attach_payment`; aggregate `payment`, `aggregateId` the payment id)                                                                                                         | `{ orderId, provider }` (ids only, never an amount)                                                                                                                                                                                                                                                                    |
| `payment.confirmed`         | a payment is marked paid (`confirm_payment`; aggregate `payment`)                                                                                                                                                          | `{ orderId, provider }`                                                                                                                                                                                                                                                                                                |
| `payment.failed`            | the provider says the payment failed (`mark_payment_failed`; aggregate `payment`)                                                                                                                                          | `{ orderId }`                                                                                                                                                                                                                                                                                                          |
| `order.awaiting_acceptance` | a paid order waits for the store (`confirm_payment` with the `acceptance_flow` flag on and the store's mode asking)                                                                                                        | `{ orderNumber, pickupToken }`                                                                                                                                                                                                                                                                                         |
| `order.rejected`            | a payment landed on an abandoned order whose stock was gone, or whose store was deleted since (`confirm_payment`), or the store rejected an order waiting for it, or its deadline passed (`reject_order`)                  | `{ orderNumber, from, to, reason }`, `reason` is `STOCK_UNAVAILABLE_AFTER_PAYMENT`, `STORE_CLOSED_AFTER_PAYMENT`, `OUT_OF_STOCK`, `TOO_BUSY`, `CLOSING`, `OTHER` or `ACCEPTANCE_TIMEOUT`                                                                                                                               |
| `order.accepted`            | the store accepted an order waiting for it: `AWAITING_ACCEPTANCE` to `PLACED` (`accept_order`)                                                                                                                             | `{ orderNumber, from, to }`                                                                                                                                                                                                                                                                                            |
| `order.sla_breached`        | `detect_sla_breaches` flags a `PLACED` or `PREPARING` order past `sla_deadline` (actor `SCHEDULER`)                                                                                                                        | `{ orderNumber, status }`                                                                                                                                                                                                                                                                                              |
| `order.expired`             | a `READY` order's `pickup_deadline` passed (`expire_order`, via `update_order_status`)                                                                                                                                     | `{ orderNumber, from, to }`                                                                                                                                                                                                                                                                                            |
| `order.pickup_soon`         | `remind_order_window_pickups`: a pre-order's pickup is near (actor `SCHEDULER`; [Pre-orders](#pre-orders))                                                                                                                 | `{ orderNumber, status, windowRunId }`                                                                                                                                                                                                                                                                                 |
| `order_window.closed`       | `close_order_window_runs`: a pre-order run with orders reached its cutoff and no checkout for it is still `PENDING_PAYMENT` (one past its hold waits for `expire_holds`) (aggregate `order_window_run`, actor `SCHEDULER`) | `{ windowId, name, orders, pickupFrom, closedAt }`                                                                                                                                                                                                                                                                     |
| `order.pickup_moved`        | `change_order_window_run`: a pre-order's run was moved, one per `PLACED`, `PREPARING` or `READY` order                                                                                                                     | `{ orderNumber, pickupFrom, cancelUntil }`                                                                                                                                                                                                                                                                             |
| `refund.requested`          | a refund is asked for (`request_refund`; aggregate `refund`)                                                                                                                                                               | `{ orderId, reason }`                                                                                                                                                                                                                                                                                                  |
| `refund.processed`          | the provider paid a refund (`mark_refund_processed`; aggregate `refund`)                                                                                                                                                   | `{ orderId }`                                                                                                                                                                                                                                                                                                          |
| `refund.manual_review`      | the last attempt failed, or the provider failed a refund it had accepted, and the refund is `MANUAL_REVIEW` (`mark_refund_retry`)                                                                                          | `{ orderId }`                                                                                                                                                                                                                                                                                                          |
| `payment.webhook_received`  | a webhook was kept (`record_payment_event`; aggregate `payment_event`)                                                                                                                                                     | `{ provider, kind }`                                                                                                                                                                                                                                                                                                   |
| `order.abandoned`           | an unpaid checkout ends: `PENDING_PAYMENT` to `ABANDONED` (`abandon_checkout`)                                                                                                                                             | `{ orderNumber, from, to, reason }`, `reason` is `HOLD_EXPIRED`, `CUSTOMER_CANCELLED` or `PAYMENT_FAILED`                                                                                                                                                                                                              |

- Payloads are ids and statuses only, never an amount or personal data. `aggregateId` is the order id.
- `actor` is `{ type: 'USER', id, role }`, built by `requestContext(req)` (`server/src/middleware/auth.ts`, a
  `RequestContext` from `server/src/types/auth.ts`) and passed down as `p_actor`. `requestId` is the request's `x-request-id`. An API deployed before this change calls
  the functions without them, and its events carry neither.
- `expire_holds`, run by the every-minute sweep, passes `{ type: 'SCHEDULER' }` and no request ID instead, so its `order.abandoned` events carry that actor and a null `requestId`.
- `order.*`, `complaint.*` and `refund.processed` are subscribed to `q_notifications`, consumed by `notifyHandler` ([Notifications](#notifications)). `refund.processed` writes the customer's push "₹X refunded" (`refundOf` reads the refund's order and amount; the template applies whatever the order's status).
- `payment.webhook_received` and `refund.requested` are subscribed to `q_payments` ([Payments](#payments)).
- `account.deleted` is subscribed to `q_accounts` ([Account events](#account-events)).
- An idempotent replay of `POST /checkout`, a second confirmation of a paid order and a repeated status change ([API.md](API.md#patch-ordersidstatus)) emit
  nothing.

## Notifications

Code: `server/src/jobs/notify.ts` → `services/notification.service.ts` (events to rows) and `services/push.service.ts`
(one push); templates in `server/src/domain/notifications.ts`; the sender behind `server/src/integrations/push/`. The
tables and `create_notification` are in [SCHEMA.md](SCHEMA.md#notifications). The inbox API is
[API.md](API.md#notifications-me). The flow is a diagram in [ARCHITECTURE.md](ARCHITECTURE.md#86-notifications).

`notifyHandler` reads four kinds of message from `q_notifications`:

- **`order_window.closed`** (P7-B.5). `notifyRunEvent` writes one inbox row (`preorder.closed`, never a push) to each of
  the store's people: "<name> has closed", the number of orders and the pickup time, linking to the board. Nothing is written
  when the run has since been skipped or its `pickup_from` is no longer the event's: a moved run closes again.
- **An `order.*` event.** `notifyOrderEvent` looks up the templates for the event type (`templatesFor`). A type with no
  template writes nothing. For each template it reads the order, skips the template when it is **stale** (the event is
  more than `NOTIFICATION_STALE_MINUTES`, 10, old) or **overtaken** (the order's status is not in the template's
  `while` list; both log `debug` "Notification skipped" with `quiet`), then calls `create_notification` once per
  recipient: the order's customer, or everyone who works the store (its members and its brand's owner) for a store
  template. A template with `notByRecipient` skips the user who caused the event. `create_notification` inserts the row
  and, when the template pushes and `pushOn` holds (VAPID keys set and the `notifications_push` flag on for that user and
  store), queues one `push.send` per live subscription, in the same transaction.
- **A `push.send`.** `sendPush` sends one notification to one device.
- **A `complaint.*` event** (P7-B PR 07). `notifyComplaintEvent` writes inbox rows only, never a push, and nothing goes
  stale: a store has 48 hours and the platform 30 days. `complaintNotices` (`domain/notifications.ts`) picks them by the
  complaint as it stands, so a late event about one already answered tells its handlers nothing. No row quotes it.
  A person gets one row per event, so the admins' comes first, then the managers', then the customer's.

  | Event                                     | Template (`type`)        | Audience                                  | While          |
  | ----------------------------------------- | ------------------------ | ----------------------------------------- | -------------- |
  | `complaint.opened`                        | `complaint.acknowledged` | the customer                              | always         |
  | `complaint.opened`                        | `complaint.new`          | the store's managers and owner, not staff | `OPEN`         |
  | `complaint.opened`, `complaint.escalated` | `complaint.admin`        | every admin                               | `ESCALATED`    |
  | `complaint.escalated`                     | `complaint.escalated`    | the store's managers and owner            | `ESCALATED`    |
  | `complaint.decided`, `complaint.resolved` | `complaint.answered`     | the customer                              | always         |
  | `complaint.overdue`                       | `complaint.overdue`      | every admin                               | not `RESOLVED` |

Only events that fire today have a template. Refunds come with the P5 PRs that emit them ([the P5 plan](../plans/P5_PAYMENTS.md)).

| Event                                                               | Template (`type`)             | Audience                                                                                                                   | Pushed | Still news while               |
| ------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------ |
| `order.placed`                                                      | `order.confirmed`             | the customer                                                                                                               | no     | `PLACED`, `PREPARING`          |
| `order.placed`                                                      | `order.new`                   | the store's people (members and the brand's owner); never for a pre-order, which `preorder.closed` announces at its cutoff | yes    | `PLACED`                       |
| `order.awaiting_acceptance`                                         | `order.to_accept`             | the store's people                                                                                                         | yes    | `AWAITING_ACCEPTANCE`          |
| `order.awaiting_acceptance`                                         | `order.waiting`               | the customer                                                                                                               | no     | `AWAITING_ACCEPTANCE`          |
| `order.accepted`                                                    | `order.accepted`              | the customer                                                                                                               | yes    | `PLACED`, `PREPARING`          |
| `order.rejected`                                                    | `order.rejected`              | the customer                                                                                                               | yes    | `REJECTED`                     |
| `order.ready`                                                       | `order.ready`                 | the customer                                                                                                               | yes    | `READY`                        |
| `order.sla_breached`                                                | `order.late`                  | the customer                                                                                                               | yes    | `PLACED`, `PREPARING`          |
| `pickup.reminder` (queued, see [Order deadlines](#order-deadlines)) | `pickup.reminder`             | the customer                                                                                                               | yes    | `READY`                        |
| `order.expired`                                                     | `order.expired`               | the customer                                                                                                               | yes    | `EXPIRED`                      |
| `review.prompt` (queued, see [Order deadlines](#order-deadlines))   | `review.prompt`               | the customer, only while the order has no review and `reviews` is on for them                                              | yes    | `COLLECTED`                    |
| `order.pickup_soon`                                                 | `preorder.pickup_soon`        | the customer                                                                                                               | yes    | `PLACED`, `PREPARING`, `READY` |
| `order.pickup_moved`                                                | `preorder.pickup_moved`       | the customer                                                                                                               | yes    | `PLACED`, `PREPARING`          |
| `order.pickup_moved`                                                | `preorder.pickup_moved_ready` | the customer                                                                                                               | yes    | `READY`                        |
| `order.cancelled`                                                   | `order.cancelled`             | the customer, unless they cancelled it themselves                                                                          | yes    | `CANCELLED`                    |

The customer's `order.confirmed` and `order.waiting` are in-app only: they are on the order page when the order is placed. `order.accepted` and `order.rejected` are pushed: the customer may have left the page while the store decided. A notification
carries a title, a body and a `path` (an app path), never a phone number or a pickup code.

### Web Push

Each `push.send` is checked again immediately before sending, on every try. Any failure here sends nothing, logs `debug`
"Push skipped" with a `reason`, and finishes the message:

| `reason`       | Cause                                                                                     |
| -------------- | ----------------------------------------------------------------------------------------- |
| `off`          | the VAPID keys are not set, or the flag is off for the notification's user and store      |
| `purged`       | the notification row is gone                                                              |
| `unsubscribed` | the subscription is gone, revoked, or now belongs to another user than the notification's |
| `orphaned`     | the order is gone, or the notification's template or `path` cannot be found               |
| `stale`        | the event is more than 10 minutes old (`occurredAt` is the event's, not the push's)       |
| `overtaken`    | the order's status is no longer one of the template's `while` list                        |

The send (`webPushSender`) uses the `web-push` library: VAPID signing and RFC 8291 encryption, one `https.request` with
a 10 s timeout, no redirects, urgency `high`, and a `TTL` of what is left of the notification's ten minutes (a retry at
minute 9 lets the push service hold it for one minute, so nothing stale is delivered later). It refuses an endpoint that is not on the push-service
allowlist, again at send time ([CONFIGURATION.md](CONFIGURATION.md#platform-constants)). The **Topic** is the
notification id without hyphens (at most 32 URL-safe characters, RFC 8030): a retry replaces the first push while that
one is still waiting at the push service. Once the first has reached the device, the Topic cannot replace it; the shown
notification's `tag` (the same id) does, so the device still shows one.

| Push service answers                         | Result                                                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 2xx                                          | `sent`; logs `info` "Push sent"                                                                              |
| 404 or 410                                   | `gone`: the subscription is revoked (`revoked_at`), nothing is retried; logs "Push sent" with `result: gone` |
| 429, 5xx, a network error or the timeout     | a retryable `IntegrationError`: the runner retries with backoff                                              |
| any other status (400, 401, 403, 413, a 3xx) | a non-retryable `IntegrationError`: dead-lettered, `error`                                                   |

401 and 403 are not revoked on purpose: they mostly mean our own VAPID keys or subject are wrong, which fails every
device at once, and revoking would wipe them all. A burst of `push.send` dead-letters with 401 or 403 is the alarm: fix
the keys ([DEPLOYMENT.md](DEPLOYMENT.md#web-push-keys)). After a deliberate key rotation the old subscriptions keep
answering 403; revoke them (`update push_subscriptions set revoked_at = now() where revoked_at is null`) and people
turn alerts on again.

The error carries a fresh `Error("Push service answered <status>")`, never the library's, because that one holds the
endpoint. "Push sent" is logged once per send (not per attempt that was skipped): P8.7 counts it
([LOGGING.md](LOGGING.md#jobs)). A repeat of an event writes no second row (the unique key) and so queues nothing.

### WhatsApp

P7-B.3a, [ADR-013](adr/013-whatsapp-cloud-api.md): the third channel beside the inbox and Web Push. Code:
`jobs/whatsapp.ts` → `whatsapp.service`; the provider is the `WhatsAppSender` port (`integrations/whatsapp/`, `meta`
or `fake`, none while `WHATSAPP_PROVIDER=none`).

- **Order updates out.** `create_notification` queues one `whatsapp.send` (`{ notificationId }`, never a number) on
  `q_whatsapp` beside the pushes, only for a customer template with a WhatsApp form (`order.confirmed` →
  `order_confirmed` with the order label, the café and the pickup time ("4:35 PM"; with its day for a pre-order, "25 Dec,
  7:30 PM"); with `acceptance_flow` on, `order.accepted` →
  `order_confirmed` too and `order.rejected` → `order_rejected`; `order.ready` → `order_ready`;
  `order.cancelled` → `order_cancelled`), a linked and opted-in customer, `notifications_whatsapp` on and a café that
  answers on a number. The handler checks all of that again (a STOP or an unlink since then sends nothing), skips a notification
  older than the push staleness rule, takes a place under `whatsapp_monthly_template_cap` with `claim_whatsapp_send`
  (`CAPPED` sends nothing and logs `info` "WhatsApp monthly cap reached"; `SENT` means a retry after Meta accepted it), and
  sends the template **from the number the order's café answers on** (its own `LIVE` one, else the shared KhaNha number) with a "View order" button that opens the order page.
  A network error, 429, 5xx or one of Meta's throttling codes is retried with backoff, then dead-lettered; any other
  refusal is dead-lettered at once. Only a confirmed refusal gives its place under the cap back; a retryable failure may
  have been accepted, so it keeps its place, even dead-lettered, until the claim moves to another month or is purged. Templates are in English; Meta must approve each name before a café goes live
  ([DEPLOYMENT.md](DEPLOYMENT.md#whatsapp)).
- **Messages in.** The webhook stores each message once (`record_whatsapp_event`) and `whatsapp.received` brings it
  to the handler, which reads the row: a chat linked by its number moves to Meta's business-scoped id once a
  message carries one, `LINK <code>` runs `link_whatsapp`, `STOP` clears the opt-in (matched by the id or the
  number), anything else is the bot's (below). The row is marked handled before the reply, so a failed reply is lost, never sent twice.
  On the shared KhaNha number `record_whatsapp_event` answers `NEEDS_STORE` for a sender with no café chosen (the
  webhook counts it as stored). The handler runs `LINK` and `STOP` as usual and gives anything else to `pickCafe`
  (`whatsappPicker.service.ts`): a tap on a café in the current list, or a slug in brackets, saves the route
  (`whatsapp_routes`) and answers with that café's greeting in the same job; otherwise the event is marked handled and
  sent "Which café?" (a failed send is lost, logged `warn`). "Switch café" deletes the route. Unused routes are purged
  with the chats.
  Replies are free-form texts inside the 24-hour window the customer just opened.
  A message waits for the same sender's older unhandled ones (each runs first, oldest first), so a complaint's text
  follows its "Report a problem" tap; only a `STOP` goes on past an older one that fails, and never past a `LINK`
  still unhandled, since that `LINK` says whose updates the `STOP` turns off.
- **Photos and stickers in (P16 PR 06).** The webhook keeps Meta's media id and type
  (`whatsapp_events.media_id`, `media_mime`). The turn records an `image` or `sticker` message with `media_status`
  `PENDING` and, in the same commit, emits `whatsapp.media` (`q_whatsapp`). `whatsappMedia.service.fetchChatMedia`
  downloads it from Meta at once, since the link lasts minutes (`downloadMedia`: `GET /<media_id>`, then the
  `fbsbx.com` link with the token; at most `MEDIA_UPLOAD.maxBytes`, 8 MB; a body cut off is retried), reserves a
  `PENDING` private upload (`media.service.reservePrivateOriginal`), writes the bytes and calls
  [`store_whatsapp_media`](SCHEMA.md#whatsapp-functions-p7-b3a), which makes the upload `UPLOADED` and emits
  `media.uploaded`: the [media worker](#media-events) re-encodes it without its metadata. A retryable download failure is
  retried; on the last attempt, or on a definite refusal (also a type that is not JPEG, PNG or WebP, or an empty
  file), the message is `FAILED` and logged `warn` "WhatsApp photo not kept". A message no longer `PENDING` is
  skipped. The picture lasts as long as its message: after `purge_whatsapp_messages` (90 days) nothing shows the
  upload, and the next `media-sweep` removes it, up to about a day later.
- **The chat (P7-B.3b/3c).** While `whatsapp_chat` is on for an `ACTIVE` store that answers on a number, the handler
  (`whatsappChat.service.chatTurn`) upserts the chat `(store_id, wa_id)` with `last_inbound_at` (Meta's time for the
  message, `sent_at`, so a webhook Meta delivered late does not reopen the café's window), loads only what this
  message needs (`botNeeds`: the linked profile's orders at this café, one order, the menu), runs the pure
  `domain/whatsappBot.ts`, saves what the turn changed of the chat's mode, state and cart (on "Review and pay", the [cart handoff](API.md#the-cart-handoff) in the same commit) and, in that commit, the
  turn's messages (the customer's and the bot's replies, [SCHEMA.md](SCHEMA.md#whatsapp_messages)), opens a complaint for "Report a problem", then sends the replies in order from
  the number the message came to (a failed one stops the rest; logged `warn` "WhatsApp bot reply failed"). A message to a number
  the café no longer holds (it changed before the worker got there; read from the database, not the cached store) is marked handled and answered by no one. A
  handover is stamped when its turn commits, so the inbox's 24 hours (`hand_back_chats`) start when the staff can see
  it. A complaint from the chat counts against `RATE_LIMIT_COMPLAINT_MAX` per account, in the worker's own memory (as
  a second API instance counts on its own); the same message's retry after its complaint committed finds that
  complaint (same order, same words) and is not refused as a second one. A tap on a button or row
  arrives as its id (`type` `interactive`) and is never a command. The handler runs four jobs at once, so two
  messages of one chat (or a turn and a staff release, the hand-back or the inbox switched off) can meet: the save is
  a compare-and-set on `whatsapp_chats.version`, and a turn that lost reads the chat again and answers from that (up
  to 5 times, then the job fails). Nothing is recorded or sent before its save wins. A reply is saved before it is sent, so the history can show one
  Meta then refused. A chat the staff have while the
  store's inbox is off goes back to the bot at its next message.

## Order deadlines

P5 PR 18. Two sweeps and a reminder keep the café to its promise and the counter clear.

- **Late.** `sla-breaches` ([Schedules](#schedules)) emits `order.sla_breached` once per order; the customer gets
  `order.late` ("running late, cancel for a full refund or keep waiting"), and a cancel then refunds 100%
  ([PAYMENTS.md](PAYMENTS.md#the-promise-and-its-breach)).
- **Expired.** `pickup-windows` expires a `READY` order past its `pickup_deadline`; the customer gets `order.expired`
  ("pickup time is over; on your way? talk to them at the counter"). It says nothing of payment, since an order paid at
  the counter expires too; the order page adds "the café has been paid" when an online payment was.
- **The reminder.** `notifyHandler`, after it writes the notification for `order.ready`, calls
  `schedulePickupReminder` (`server/src/services/notification.service.ts`). It reads the order, and if it is still `READY`
  with a `pickup_deadline` it queues a `pickup.reminder` on `q_notifications` with `queue_send_delayed`, to arrive
  `PICKUP_REMINDER_MINUTES` (10, `server/src/domain/notifications.ts`, a platform constant) before the deadline. It queues
  none when the order moved on, has no deadline, or the delay would be under a minute (a short window). The message's
  event id is derived from `order.ready`'s (a hash), so a retried job or a repeated event makes one notification row; its
  `occurredAt` is the reminder time, so the 10-minute stale check counts from then. When it arrives, the template
  (`pickup.reminder`, pushed) is written only while the order is still `READY`.
- **The rating prompt** (P7.5). After `order.collected`, `notifyHandler` calls `scheduleReviewPrompt`, which queues a
  `review.prompt` the same way, due `REVIEW_PROMPT_MINUTES` (30, `server/src/domain/notifications.ts`, a platform
  constant) after the collection itself (`order.collected`'s `occurredAt`, kept as the message's), with an event id
  derived from `order.collected`'s. A worker running late waits only what is left, and a prompt already stale (40
  minutes after collection, well inside the review window of at least a day) is not queued. When it arrives, the
  template (`review.prompt`, "How was your order?", pushed, opening the order page) is written only while the order is
  still `COLLECTED`, has no review (`review.service.orderHasReview`, whatever its status) and the `reviews` flag is on
  for the customer, with their role, at that store (the template's `onlyUnreviewed`, `mayStillReview` in
  `notifyOrderEvent`); otherwise nothing is written. `sendPush` asks `mayStillReview` again before the push goes out,
  so a review written in between stops it.

## Pre-orders

P7-B PR 13. Two every-minute pg_cron jobs ([SCHEMA.md](SCHEMA.md#pre-order-batch-functions)):

- `order-window-close` closes each run past its cutoff once, after its last `PENDING_PAYMENT` checkout is paid or
  abandoned; `order_window.closed` tells the store what to make.
- `order-window-remind` emits `order.pickup_soon` for each order of a run whose pickup starts within
  `pickup_reminder_minutes` ([CONFIGURATION.md](CONFIGURATION.md#site-settings)), once per run; `confirm_payment` emits it
  for a pre-order paid after that sweep.
- Moving a run clears both marks, with or without orders ([SCHEMA.md](SCHEMA.md#pre-order-batch-functions)), so both
  sweeps run again at its new times.

"Ready" is the ordinary `order.ready` notice, one per order, also after "Batch ready".

**Decision.** Context: the plan added both sweeps to `run_order_deadlines()`. Decision: jobs of their own, each waiting
for a worker that handles its event ([below](#jobs-that-wait-for-their-processes)). Consequence: a rollback to an older
worker closes no run and reminds nobody until a newer one is back, whose next tick takes the runs. A reminder is
caught up only while the pickup window is still open (`pickup_until`); after that none is sent.

## Store events

Emitted by `pause_store` and `resume_store`, `create_store_from_template`, `set_cancellation_policy` and the `stores_changed` trigger ([SCHEMA.md](SCHEMA.md#stores)) in the same transaction as the change.
`aggregateId` and `storeId` are the store id. Nothing subscribes to them yet.

| Type              | Emitted when                                                                                                                                                                                     | Payload                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `store.paused`    | a store is paused, or its pause changes                                                                                                                                                          | `{ pausedUntil }`                                                        |
| `store.resumed`   | a paused store is resumed                                                                                                                                                                        | `{}`                                                                     |
| `store.created`   | a branch is opened from the template                                                                                                                                                             | `{ brandId, templateStoreId }`                                           |
| `policy.changed`  | a store saves a new cancellation policy version, or a branch is given its template's (`set_cancellation_policy`)                                                                                 | `{ version }`                                                            |
| `store.changed`   | a store's name, tagline, description, area, address, contact phone or status really changes (a profile edit, a publish, an unpublish, an admin's suspend, restore or archive, an operator's SQL) | `{ fields, status }`: the changed column names, sorted; never the values |
| `store.suspended` | an admin suspends a live store (`set_store_status` with a reason, P7.4): it leaves the public reads and takes no new checkout                                                                    | `{ from, to }`: never the reason                                         |
| `store.restored`  | an admin restores a suspended store                                                                                                                                                              | `{ from, to }`                                                           |
| `store.archived`  | an admin archives a store, or its owner deletes it (final; refused while orders are open)                                                                                                        | `{ from, to }`                                                           |

A repeated pause or resume emits nothing, and neither does a resume of a pause that already ran out. A repeated
suspend, restore or archive emits nothing either, and each real one also emits `store.changed`. A pause that ends
by itself emits nothing either: it is derived, and a sweep comes with the first consumer.

## Brand events

`brand.created` is emitted by `create_brand` ([SCHEMA.md](SCHEMA.md#brands)) in the same transaction as the brand, with the
brand id as `aggregateId`; `brand.owner_invited` by `create_brand_invite` and `brand.owner_joined` by
[`accept_brand_invite`](SCHEMA.md#accept_brand_invite), each with the invite as `aggregateId`. None has a `storeId`.
Nothing subscribes to them yet.

| Type                  | Emitted when                                                                                                                         | Payload                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| `brand.created`       | an admin creates a brand (P7.4a)                                                                                                     | `{ slug }`                     |
| `brand.owner_invited` | an admin issues (or replaces) a brand's owner invite, from `create_brand_invite`                                                     | `{ brandId }`; never the email |
| `brand.owner_joined`  | an invited owner accepts, in `accept_brand_invite` (`aggregateId` is the invite, no `storeId`)                                       | `{ brandId }`                  |
| `brand.archived`      | the owner deletes a chain, or an admin archives one with no owner (`archive_brand`; final, its template too; a repeat emits nothing) | `{ from, to }`                 |

## Account events

`account.deleted` is emitted by [`delete_own_account`](SCHEMA.md#delete_own_account) (`DELETE /api/me`) with the
profile as `aggregateId` and no `storeId`; payload `{ ordersAnonymised, storesLeft }` (counts and store ids, never a
name, email or phone). `q_accounts` (`accountsHandler`) soft-deletes the auth user (`softDeleteAuthUser`): the API has
usually done it already and the handler skips a user already gone, but when Supabase Auth failed during the request
this is what finishes it, so the email never stays taken.

## Menu events

`menu.changed` (`aggregateId` and `storeId`: the store; payload `{ itemIds }`) is emitted by the `menu_items_emit_changed`
statement triggers ([SCHEMA.md](SCHEMA.md#triggers)) in the transaction of any write that changed what a menu shows:
an insert, or an update of anything but `stock_quantity` and `template_item_id`. One statement is one event per store,
so a copy or a bulk edit is one event, and a stock move by an order is none; a stock change by hand (`adjust_stock`) emits its own one. The actor and request id come from
`app.actor` or the Data API's `x-actor` and `x-request-id` headers. Nothing subscribes to it yet (P7.7).

## Review events

`review.submitted` (a customer's first rating of an order) and `review.edited` (a change within its 24 hours) are emitted
by `submit_review` ([SCHEMA.md](SCHEMA.md#submit_review-and-recount_rating)): `aggregateType` `review`, `aggregateId` the
review, `storeId` its café, payload `{ orderId, rating, status }`, never the comment. An exact repeat emits nothing.
`review.reported` (a café's manager or owner flagged a published review, `report_review`) and `review.moderated` (an
admin published or hid one, `moderate_review`) carry `{ from, to }`, the statuses, never the reason (P7 PR 03). Nothing
subscribes to any of them yet: the analytics rebuild (PR 07) will. The rating prompt hangs off `order.collected`
instead ([Order deadlines](#order-deadlines)).

## Media events

`media.uploaded` (`aggregateId`: the upload; payload `{ key, contentType, byteSize }`) is emitted by
`complete_media_upload` when an upload's bytes are in storage (and by `store_whatsapp_media`, payload `{}`, for a
chat's picture), and subscribed to `q_media`. `mediaHandler`
(`jobs/media.ts`) reads the upload row first: anything but `UPLOADED` (or a row that is gone) is acknowledged without
touching the store, so a redelivery after a completed run costs one row read. Otherwise it reads the original, which it
treats as untrusted even after `complete` (a presigned form can replace it at the same size for five minutes): `sharp`
decides the real format (JPEG, PNG or WebP) and refuses more than 6000 pixels on a side (`MEDIA_VARIANTS`). It decodes once
(rotated by the EXIF orientation, cut to the widest variant, kept raw), drops all metadata and writes WebP at 400 and
900 px wide (never enlarged) under
`stores/<store>/variants/<sha256 prefix>-<width>.webp`, content-addressed, so a rerun writes the same keys. Then
`finish_media_upload` marks the upload `PROCESSED` with its variants and emits `media.processed`, and the original is
deleted last; a redelivery of a finished upload removes it again (idempotent, no read), so a crash or a store failure
between the mark and the removal leaves nothing behind. A photo that can never be processed (not an image, too large,
the original missing) is marked `FAILED` with a short reason the manager sees (the decoder's own message is logged
only), its original is removed (`media.failed`), and the job ends normally: nothing is dead-lettered. A store failure
that may pass (a 5xx, a 409 conflict, no answer) is retried; one that will not (a denied role) dead-letters and leaves the upload
`UPLOADED` for the sweep. Variants are content-addressed, so two uploads of the same photo share them: whatever
removes a variant first checks that nothing still points at it (the sweep, PR 10b).
`sharp` runs with its cache off and one thread, one photo at a time: the production host has 1 GB. The test drives a
6000×6000 photo through it under a 400 MB peak.

A `PRIVATE` upload (a complaint's photo, a customer's photo or sticker from a [chat](#whatsapp), or a photo a member uploads to send in one) becomes one WebP at
most 1200 px wide at `private/<complaint or store id>/variants/<upload id>.webp`: named
by the upload, so no other upload shares it. It loses its metadata like every other, a phone's location included. The sweep keeps it
until 90 days after its complaint closed (a chat's while its
message exists), and takes one never attached after 24 hours, its picture included even when the job died before recording it.

`media.sweep` (nightly, from the `media-sweep` schedule, actor `SCHEDULER`) goes to the same handler, because only the
worker can reach the store: `media_sweep_candidates(p_now)` names the uploads to delete, each with the variant keys it
may remove, and `sweepMedia` checks once more that nothing shows the upload (`media_upload_shown`: an item may have
taken it since the batch was read), removes those keys and the original, then deletes the row. A failure on one upload
is logged (`warn` "Media sweep skipped an upload") and leaves its row for the next night; the others go on. It reads
batches of 50 while full ones come back, for at most 60 seconds (inside the 120 s visibility timeout) and until
shutdown; what is left waits for the next night. `p_now` is the event's `occurredAt`, so a late delivery sweeps by the time it was asked for
(tests pass their own). Swept, unless something shows it: an upload `PENDING`, `UPLOADED` or `FAILED` started more than 24 hours earlier, a
public one `PROCESSED` more than 24 hours earlier, and a private one `PROCESSED` and started more than 24 hours earlier.
A menu item, an order line or a store shows a processed upload; a complaint shows its photo whatever the status, until 90
days after it closed; a chat message shows its photo whatever the status, until the message is purged. An upload stays while anything shows it, so a photo replaced later is swept the night after the 24 hours run out. A variant key is removed only when
no upload that stays lists it (two uploads of one photo share keys), checked again for each key just before it
goes, since one of a batch may be kept that night. On S3 the bucket's lifecycle rule (originals
expire after a day, P8) is the backstop. Log line: `info` "Media swept" with `uploads` and `failed`.

## Payments

Code: `server/src/jobs/payments.ts` → `services/payment.service.ts`. The flow is in [PAYMENTS.md](PAYMENTS.md#webhooks)
and [PAYMENTS.md](PAYMENTS.md#refunds). `paymentsHandler` reads `q_payments` and handles two kinds of event, both
idempotent:

- **`payment.webhook_received`** (aggregate: the `payment_events` row). `handlePaymentEvent` reads the event, finds the
  payment by provider and gateway order id, and acts: a `payment` event goes through `confirmPaidOrder`, which asks the
  provider again instead of trusting the event; a `refund` event re-reads the refund the same way and marks it
  processed, or, when the provider failed a refund it had accepted as `PENDING`, leaves it `MANUAL_REVIEW` with a
  `refund.manual_review` event and an `error` line "Refund needs manual review". It stamps `processed_at` and an
  `outcome` (`CONFIRMED`, `FAILED`, `PENDING`, `REFUND_PROCESSED`, `REFUND_FAILED`, `UNKNOWN_ORDER`, `IGNORED`) and logs `info` "Payment event handled" with `paymentEventId`, `provider` and `outcome`.
  An event already processed does nothing.
- **`refund.requested`** (aggregate: the refund). `processRefund` starts an attempt (`begin_refund_attempt`), asks the
  provider for the refund by our id first and creates it only if it has none, so a retried job never refunds twice.
  `PROCESSED` marks it (`mark_refund_processed`); `PENDING` leaves it `PROCESSING` for the provider's webhook; a failure
  becomes a `RetryableError`. The last attempt (`REFUND_MAX_ATTEMPTS = 8`, the handler's `maxAttempts`) leaves the refund
  `MANUAL_REVIEW` instead of dead-lettering it, with an `error` line "Refund needs manual review" (`refundId`,
  `attempts`); the money stays owed in `REFUNDS_PAYABLE` and a person refunds it by hand.

Backoff runs 300 s → 21600 s over the eight attempts, about a day.

## The reconciler

Code: `server/src/reconciler.ts` → `jobs/reconcile.ts`. The third process
([ADR-005](adr/005-modular-monolith-three-processes.md) as amended on 17 November 2026): the same image and runner as
the worker (`jobs/process.ts`), over `q_reconciliation` only, with its own `GET /health` on `RECONCILER_HEALTH_PORT`
(default 8002) and the same shutdown. Command `node dist/src/reconciler.js` (`pnpm run dev:reconciler`,
`start:reconciler`); the AWS host runs it as a container of its own (`infra/host/compose.prod.yml`), `start.sh` does
not. It beats like the worker, and its two cron jobs queue only while it
does ([Jobs that wait for their processes](#jobs-that-wait-for-their-processes)). pgmq shows a message to one reader at a time, which is the
reconciler's lease: two reconcilers never run the same sweep together, and every heal is idempotent in SQL besides.
What it heals and why: [PAYMENTS.md](PAYMENTS.md#reconciliation).

- **`recon.sweep`** (cron `recon-sweep`, every 10 minutes, `emit_recon_sweep()`). `runSweeps` runs four sweeps, each
  through the function a webhook or a job would have used, each as actor `RECONCILER`, paging through every eligible row
  `SWEEP_BATCH` (100) at a time in id order, so rows that stay eligible never hide the rest: unpaid or failed payments
  (a customer may retry on the same provider order and pay) whose hold ended within `PAYMENT_LOOKBACK_HOURS` (24) →
  `confirmPaidOrder`; refunds
  `PROCESSING` for `REFUND_LOOKUP_AFTER_MINUTES` (60) → `getRefund`, then `mark_refund_processed` or `requeue_refund`;
  refunds `REQUESTED` for `REFUND_REQUEUE_AFTER_MINUTES` (15) → `requeue_refund` (only when no `refund.requested` for it
  is still in `q_payments`); `record_unrefunded_orders` (an `error` line each, never healed); and
  `settle_unsettled_orders` (`COLLECTED`/`EXPIRED` unsettled for `SETTLE_AFTER_MINUTES`, 15); and
  `post_late_gateway_fees` (the fee of a payment the nightly match found unconfirmed, once it is confirmed). One `info` line "Reconciler
  healed" with the counts when anything changed, `debug` otherwise.
- **`recon.settlement`** (cron `recon-settlement`, nightly, `emit_recon_settlement()`, payload `{ day }`: yesterday in
  India, and again each of the three days before it, so a night the tick missed is caught up; a day already matched for
  the reconciler's provider is skipped before that provider is asked, while another provider's run of it does not
  count. A replay by hand passes `p_catch_up => false` and queues only its day). `reconcileSettlement(day)` reads the environment's provider's report (`listSettlements`, the day widened by
  `SETTLEMENT_LAG_HOURS`, 6, either side) and records it with `record_settlement` in one transaction, each line on the
  day we confirmed it ([PAYMENTS.md](PAYMENTS.md#reconciliation)). With `PAYMENT_PROVIDER=none` it does nothing. The
  provider is read when the job runs, so switching it away from one that took payments needs that provider's days
  run first ([PAYMENTS.md](PAYMENTS.md#razorpay-the-test-mode-spike), "Switching away, or rolling back").

## Analytics

`q_analytics` subscribes to `order.*`, `refund.*` and `review.*`. `jobs/analytics.ts` calls
`mark_analytics_order` for the event's order (`aggregateId` for an order's event, `payload.orderId` for the others) and
does nothing else, so a repeated message changes nothing. The queue is read every 60 seconds; 30 attempts, backoff 1
minute to 1 hour.

The rollups are built from the tables, not from the 30-day event log ([ANALYTICS.md](ANALYTICS.md)):

- `analytics-rebuild` (every minute) rebuilds up to 200 dirty days; with none it returns at once. It is plain SQL, so
  it waits for no process.
- `analytics-nightly` (04:17 IST) rebuilds yesterday for every café, whatever the events said.
- A moved pre-order marks both its days by trigger (`orders_analytics_day_moved`).
- Both markers also mark the customer's next paid day at that café, whose `new_customers` an earlier paid order
  changes.
- Marking takes a per-store transaction lock ([SCHEMA.md](SCHEMA.md)), so it runs one transaction at a time per café.

The rollups are kept for good: a few rows per café per day.

## Queues and subscriptions

| Queue              | Subscribed to                                                                                                         | Consumer                                                            | Added by                                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `q_notifications`  | `order.*`, `complaint.*`, `refund.processed`, `order_window.closed`                                                   | `notifyHandler` (`jobs/notify.ts`)                                  | `20261024181904_outbox.sql`                                                |
| `q_payments`       | `payment.webhook_received`, `refund.requested`                                                                        | `paymentsHandler` (`jobs/payments.ts`)                              | `20261220100300_payment_events.sql`                                        |
| `q_accounts`       | `account.deleted`, `sessions.sweep_due`                                                                               | `accountsHandler` (`jobs/accounts.ts`)                              | `20261221050350_account_deletion.sql`                                      |
| `q_media`          | `media.uploaded`, `media.sweep` (not `media.*`: the handler's own `media.processed` / `media.failed` would come back) | `mediaHandler` (`jobs/media.ts`)                                    | `20261113170333_media_pipeline.sql`                                        |
| `q_whatsapp`       | `whatsapp.received`, `whatsapp.media`; `create_notification` sends `whatsapp.send` to it directly                     | `whatsappHandler` (`jobs/whatsapp.ts`)                              | `20261221140000_whatsapp_numbers.sql`, `20270102060106_whatsapp_media.sql` |
| ------------------ | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | -----------------------------------------                                  |
| `q_reconciliation` | `recon.*`                                                                                                             | `reconcileHandler` (`jobs/reconcile.ts`), in the reconciler process | `20261222091000_reconciliation_queue.sql`                                  |
| `q_analytics`      | `order.*`, `refund.*`, `review.*`                                                                                     | `analyticsHandler` (`jobs/analytics.ts`)                            | `20261225120200_analytics_rollups.sql`                                     |

A queue is created with its first consumer, never ahead of it, in one migration: `select pgmq.create('q_<name>')`,
then its `event_subscriptions` rows. A subscription naming a queue that does not exist makes `emit_event` raise, and
with it every transition that emits a matching event.

The `pgmq` schema is not exposed through the Data API, and `pgmq_public` is not enabled: the API and the worker
reach the queues only through the `queue_*` wrappers (`security definer`, `EXECUTE` for `service_role` only): read,
delete, retry, dead-letter and metrics. `server/test/api/database-lockdown.test.ts` fails if `anon` or
`authenticated` can use the `pgmq` or `cron` schema.

`queue_read`'s `p_poll_seconds` is how long to wait for a first message; `0` returns at once. A message the worker
gives up on goes to `job_failures` through `queue_dead_letter`, which deletes it and records it only if it was still
in the queue (another reader may have handled it after its visibility timeout ran out).

## Handlers and the runner

A handler (`JobHandler<T>` in `server/src/jobs/runner.ts`) consumes one queue: its `concurrency`,
`visibilityTimeoutSec` (longer than its slowest run, or a second reader takes the message too), `maxAttempts`,
`backoff` and `handle(message, { log, signal })`. `message.event` is what `emit_event` sent, and `message.attempt` is
pgmq's read count, 1 on the first delivery. A message read more than `maxAttempts` times is dead-lettered before its
handler runs (`delivered N times without an outcome`): a delivery that killed the worker (an OOM mid-decode) never
reaches the handler's catch, and would otherwise come back after every visibility timeout (security scan F10).

| `handle` …                                                                                                                                 | The runner                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| resolves                                                                                                                                   | deletes the message                                                              |
| throws `RetryableError` (or a retryable `IntegrationError`, or a database call that got no answer: `asDatabaseUnavailable`), attempt < max | hides it for `min(maxSec, baseSec × 2^(attempt−1))` ±20% seconds (`queue_retry`) |
| throws `PermanentError`, anything else, or a retryable error on the last attempt                                                           | dead-letters it (`queue_dead_letter`: a `job_failures` row, the message deleted) |

Delivery is at least once, so a handler is idempotent by a natural key (one notification per event, user and
channel): a worker that dies mid-message leaves it to come back after its visibility timeout.
A handler must not put personal data in an error message: the message reaches both the log (`err`) and
`job_failures.last_error`.

`runQueue(handler, { signal, log, onActive })` reads up to the free concurrency slots at a time with `pgmq.read`, which
returns at once. A read that found work is followed by another at once; an empty queue is read again after
its handler's `pollSeconds`, else `POLL_SECONDS` (5), the most a new job waits to start: notifications, payments and
WhatsApp 5 s, media 15 s, accounts and the reconciler `SLOW_POLL_SECONDS` (60). Every read is a request to hosted
Supabase, which logs it and counts its reply as egress; at 2 s for every queue the idle reads alone took the Free plan
past its log and egress quotas (24 December 2026), so `worker-health.safe.test.ts` holds the idle reads of every queue
together to `IDLE_READS_PER_SECOND` (1). The worker's and reconciler's container probes, which read each queue's
metrics, run every 60 s for the same reason. Nothing waits in the database (see "Capacity" below). On abort it
stops reading (the idle wait ends at once), leaves anything read during the abort unstarted (back after its visibility
timeout), and resolves once the handlers in flight finish. Every call the runner makes is bounded, so a connection that
dies without closing cannot stall a queue: a read by 5 s, a delete, retry or dead letter by 10 s. Stopping waits for the
read in progress rather than cancelling it: a cancelled read may still take a message in the database, and that message
would stay hidden for its whole visibility timeout with no one to handle it. A failing read (the database unreachable) backs off 1 s → 5 s. If recording an outcome fails, the
message simply comes back. A message never read, or one that is not a domain event, is an `InvariantError`:
dead-lettered, logged with `invariant: true`. Log lines: [LOGGING.md](LOGGING.md#jobs).

| Handler            | Queue              | Concurrency | Visibility | Attempts | Backoff         | Does                                                                                                                                                                                                                                                                        |
| ------------------ | ------------------ | ----------- | ---------- | -------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `notifyHandler`    | `q_notifications`  | 4           | 30 s       | 5        | 5 s → 900 s     | `order.*`: logs `info` "Order event" with `orderId`, writes the notifications; `order_window.closed`: "Pre-order run closed" with `windowRunId`; `complaint.*`: the same, "Complaint event" with `complaintId`; `push.send`: one Web Push ([Notifications](#notifications)) |
| `paymentsHandler`  | `q_payments`       | 2           | 60 s       | 8        | 300 s → 21600 s | `payment.webhook_received`: `handlePaymentEvent`; `refund.requested`: `processRefund` ([Payments](#payments))                                                                                                                                                               |
| `accountsHandler`  | `q_accounts`       | 1           | 60 s       | 30       | 60 s → 3600 s   | `account.deleted`: `softDeleteAuthUser` ([Account events](#account-events)); a user already soft-deleted is skipped. `sessions.sweep_due`: `end_idle_sessions` with `SESSION_IDLE_DAYS`                                                                                     |
| `mediaHandler`     | `q_media`          | 1           | 120 s      | 5        | 10 s → 900 s    | the photo's variants ([Media events](#media-events)); `info` "Photo processed", `warn` "Photo refused" with `uploadId` and `failure`                                                                                                                                        |
| `whatsappHandler`  | `q_whatsapp`       | 4           | 30 s       | 5        | 5 s → 900 s     | `whatsapp.send`: one template message ([WhatsApp](#whatsapp)); `whatsapp.received`: `LINK` or `STOP` from a customer's chat; `whatsapp.media`: fetches a customer's photo or sticker from Meta                                                                              |
| ------------------ | ------------------ | ----------- | ---------- | -------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------                                                                   |
| `reconcileHandler` | `q_reconciliation` | 1           | 600 s      | 3        | 60 s → 600 s    | `recon.sweep`: `runSweeps`; `recon.settlement`: `reconcileSettlement` ([The reconciler](#the-reconciler))                                                                                                                                                                   |

## The worker process

`server/src/worker.ts` is the second entry point ([ADR-005](adr/005-modular-monolith-three-processes.md)), next to `src/server.ts`. It runs
the API's image with another command (`node dist/src/worker.js`; `pnpm run dev:worker`, `start:worker`) and the same
env. It runs wherever the API runs; one or more replicas are safe, because pgmq's visibility timeouts hand each
message to one reader at a time.

- **Consumers.** `WORKER_HANDLERS` in `jobs/handlers.ts`, which `worker.ts` passes to `startJobProcess` (`jobs/process.ts`): `notifyHandler`, `mediaHandler`, `paymentsHandler`, `accountsHandler` and `whatsappHandler`; the reconciler's `RECONCILER_HANDLERS` (`reconcileHandler`) sits beside it. `test/api/queue-consumers.test.ts` holds every pgmq queue to exactly one handler in the two lists, so a queue nobody reads fails CI. The worker also starts its heartbeat (`utils/heartbeat.ts`), stopped first on shutdown (`startJobProcess`'s `onStop`).
- **`GET /health`** on `WORKER_HEALTH_PORT` (default 8001); any other path or method is 404. It answers 200 while every
  queue's loop made progress within `staleAfterSec = max(3 × the queue's poll, visibilityTimeoutSec)`, else 503. Progress
  is `RunOptions.onActive`: a read returned (a failed one too), a job finished, or a running job called `ctx.active()`
  (the reconciler does after each page of a sweep, which can outlast its visibility timeout). Body:
  `{ ok, queues: [{ queue, lastActiveAt, stale, depth, oldestAgeSec }], version, commit }`. `depth` and `oldestAgeSec`
  come from `queue_metrics` with a 1 s timeout and are `null` when the database does not answer. It is liveness only:
  a database outage keeps the loops turning, so it never makes a healthy worker unhealthy. Code: `jobs/health.ts`.
- **Shutdown.** SIGTERM or SIGINT stops reading; jobs in flight finish (a read in progress returns first, in
  milliseconds). The process exits within `SHUTDOWN_DEADLINE_MS` (10 s) or exits 1. Unfinished messages come back after their
  visibility timeout. Shared with the API: `utils/shutdown.ts`.
- **Capacity.** The wait between reads is in the worker, not the database: a read holds a pooled connection for a
  few milliseconds, so an idle worker holds none, however many queues it reads (the roadmap plans seven) and however
  many replicas run. The cost is reads, about 30 a minute per idle queue at the 2 s poll, each about a millisecond in
  the database (`docs/PERF_BASELINE.md` "Worker"). A long-poll would hold one connection per queue per replica from
  PostgREST's pool, which the API shares and which is small ([ADR-011](adr/011-free-tiers.md)). A consumer that needs
  sub-second pickup gets LISTEN/NOTIFY wake-ups on a direct connection, never a return to the long-poll.

Deployment: [DEPLOYMENT.md](DEPLOYMENT.md#local-compose). Log lines: [LOGGING.md](LOGGING.md#the-worker-process).

## Schedules

Registered by migrations with `cron.schedule(name, schedule, command)`. Scheduling an existing name replaces it. A
schedule that purges by age calls a SQL function that takes `p_now timestamptz default now()`, so tests choose the time.

| Job                         | Schedule (UTC)             | Runs                                                                                                                                                                                                                                                                                                  | Added by                                  |
| --------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `purge-domain-events`       | `17 21 * * *` (02:47 IST)  | `public.purge_domain_events()`                                                                                                                                                                                                                                                                        | `20261024181904_outbox.sql`               |
| `purge-notifications`       | `22 21 * * *` (02:52 IST)  | `public.purge_notifications()`: keeps 30 days (P6.3)                                                                                                                                                                                                                                                  | `20261203044412_notifications.sql`        |
| `purge-session-activity`    | `27 21 * * *` (02:57 IST)  | `public.purge_session_activity()`                                                                                                                                                                                                                                                                     | `20261102110929_session_activity.sql`     |
| `end-idle-sessions`         | `37 21 * * *` (03:07 IST)  | emits `sessions.sweep_due` to `q_accounts`: the worker ends every session idle past `SESSION_IDLE_DAYS`, by its last API request or, never seen, by when it began; a refresh never counts (security scan F14)                                                                                         | `20261223090400_end_idle_sessions.sql`    |
| `purge-whatsapp-events`     | `32 21 * * *` (03:02 IST)  | `public.purge_whatsapp_events()`: keeps 14 days (P7-B.3a)                                                                                                                                                                                                                                             | `20261221140000_whatsapp_numbers.sql`     |
| `purge-whatsapp-messages`   | `42 21 * * *` (03:12 IST)  | `public.purge_whatsapp_messages()`: keeps 90 days of chat messages (P7-B.3b)                                                                                                                                                                                                                          |
| `hand-back-chats`           | `*/10 * * * *`             | `public.hand_back_chats()`: a chat the staff left 24 hours goes back to the bot (P7-B.3b)                                                                                                                                                                                                             |
| `purge-whatsapp-sends`      | `37 21 * * *` (03:07 IST)  | deletes `whatsapp_sends` claimed more than 62 days ago, past the cap's month (P7-B.3a)                                                                                                                                                                                                                | `20261221140200_whatsapp_updates.sql`     |
| `purge-cart-handoffs`       | `52 21 * * *` (03:22 IST)  | `public.purge_cart_handoffs()`: deletes handoffs a day past expiry (P7-B PR 26)                                                                                                                                                                                                                       | `20261225120000_cart_handoffs.sql`        |
| `analytics-rebuild`         | `* * * * *` (every minute) | `public.rebuild_dirty_days()` ([Analytics](#analytics))                                                                                                                                                                                                                                               | `20261225120200_analytics_rollups.sql`    |
| `analytics-nightly`         | `47 22 * * *` (04:17 IST)  | `public.rebuild_yesterday()` ([Analytics](#analytics))                                                                                                                                                                                                                                                | `20261225120200_analytics_rollups.sql`    |
| `media-sweep`               | `37 21 * * *` (03:07 IST)  | `emit_event('media.sweep', …)`: the worker sweeps ([Media events](#media-events))                                                                                                                                                                                                                     | `20261113174022_media_sweep.sql`          |
| `fill-order-window-runs`    | `45 21 * * *` (03:15 IST)  | `public.fill_order_window_runs()`: makes each live pre-order's runs up to `order_window_horizon_weeks` ahead; a run that exists is left alone ([SCHEMA.md](SCHEMA.md#order-window-functions))                                                                                                         | `20261218142543_order_windows.sql`        |
| `order-window-close`        | `* * * * *` (every minute) | `public.close_order_window_runs(now())`, once its worker runs ([Pre-orders](#pre-orders))                                                                                                                                                                                                             |
| `order-window-remind`       | `* * * * *` (every minute) | `public.remind_order_window_pickups(now())`, once its worker runs ([Pre-orders](#pre-orders))                                                                                                                                                                                                         |
| `purge-payment-events`      | `32 21 * * *` (03:02 IST)  | `public.purge_payment_events()`: keeps 30 days (P5.4)                                                                                                                                                                                                                                                 | `20261220100300_payment_events.sql`       |
| `purge-fake-gateway-orders` | `47 21 * * *` (03:17 IST)  | `public.purge_fake_gateway_orders()` (P5.1)                                                                                                                                                                                                                                                           | `20261119151656_fake_gateway.sql`         |
| `order-deadlines`           | `* * * * *` (every minute) | `public.run_order_deadlines()`: abandons expired holds ([PAYMENTS.md](PAYMENTS.md#holds))                                                                                                                                                                                                             | `20261201094709_checkout_holds.sql`       |
| `acceptance-deadlines`      | `* * * * *` (every minute) | `public.expire_acceptance(now())`: rejects up to 200 orders the store did not accept by `acceptance_deadline` (`ACCEPTANCE_TIMEOUT`: stock back, full refund) ([SCHEMA.md](SCHEMA.md#accept_order-reject_order-and-expire_acceptance)). Its own job, not a line of `run_order_deadlines`              | `20261220164500_acceptance.sql`           |
| `escalate-complaints`       | `*/10 * * * *`             | `public.escalate_complaints()`: a store's complaint open 48 hours goes to an admin, and admins are warned at 25 days ([SCHEMA.md](SCHEMA.md#complaints))                                                                                                                                              | `20261217115654_complaints.sql`           |
| `purge-cron-history`        | `57 21 * * *` (03:27 IST)  | `public.purge_cron_history()`: keeps 2 days of `cron.job_run_details`                                                                                                                                                                                                                                 | `20261201094709_checkout_holds.sql`       |
| `sla-breaches`              | `* * * * *` (every minute) | `public.detect_sla_breaches(now())`, once its processes run ([below](#jobs-that-wait-for-their-processes)): flags up to 200 `PLACED` or `PREPARING` orders past `sla_deadline` and emits `order.sla_breached` ([SCHEMA.md](SCHEMA.md#order-deadlines)). Its own job, so it fails apart from the holds |
| `pickup-windows`            | `* * * * *` (every minute) | `public.expire_pickup_windows(now())`, once its worker runs ([below](#jobs-that-wait-for-their-processes)): expires up to 200 `READY` orders past `pickup_deadline` (`EXPIRED`, settled, `order.expired`) ([PAYMENTS.md](PAYMENTS.md#settlement-and-the-pickup-window)). Its own job                  |
| `recon-sweep`               | `*/10 * * * *`             | `public.emit_recon_sweep()`: `recon.sweep` for the reconciler ([The reconciler](#the-reconciler))                                                                                                                                                                                                     | `20261222091000_reconciliation_queue.sql` |
| `recon-settlement`          | `7 22 * * *` (03:37 IST)   | `public.emit_recon_settlement()`: `recon.settlement` for yesterday in India ([The reconciler](#the-reconciler))                                                                                                                                                                                       | `20261222091100_reconciliation.sql`       |

- Supabase recommends at most 8 jobs running at once, each under 10 minutes.
- A paused Free project runs nothing; staging's schedules resume after a restore (ADR-002).
- `cron.job_run_details` keeps a row per run, and `order-deadlines`, `acceptance-deadlines`, `sla-breaches` and `pickup-windows` add 1440 a day each, so `purge-cron-history` trims it to
  two days.

### Jobs that wait for their processes

A release's migrations run before its containers start ([DEPLOYMENT.md](DEPLOYMENT.md#applying-migrations)), and a
rollback puts the old code back on the new schema. A job a migration adds can therefore run while an older worker or
API serves: the older worker acknowledges an event it has no template for (the push is lost), and an older API does
not honour a promise the job makes. Such a job waits instead, deployment-aware and with no manual step:

- The API, the worker and the reconciler each call `record_heartbeat` every `PROCESS_HEARTBEAT_SECONDS` (30,
  `utils/heartbeat.ts`), with what they handle: the worker the event types it has notification templates for
  (`handledEventTypes()`), the API the behaviours listed in `API_CAPABILITIES`, the reconciler `RECONCILER_EVENTS`
  (`jobs/reconcile.ts`). One row per process in `process_heartbeats`, its `seen_at` the
  database's clock.
- The job's command is gated: `select f(now()) where public.processes_handle(array['worker:<event>', 'api:<name>'])`.
  `processes_handle` is true when each named process beat within two minutes (four beats) with that capability, so the
  job starts on its own once the new containers run, and pauses again within two minutes if a rollback leaves a
  process that never beats. A skipped tick of a job that looks at what is due now loses nothing; the next one does
  the work. Two cases where it can (the review of #333): `recon-settlement` names one day, so its job asks again, each
  night, for the three days before yesterday (`emit_recon_settlement`); and `sla-breaches` flags an order still
  `PLACED` or `PREPARING` when the tick runs, so a fenced tick during a release can miss an order that turns `READY`
  before the next one, or one the customer cancels before the next tick: that cancel then refunds by the policy, not
  in full, since nothing flagged it late. The window is the fence's pause plus one tick; closing it means the cancel
  checking the deadline itself rather than the flag, a change to `cancel_order` of its own (review of #333).
- Every host start clears the heartbeats first and again after (`infra/host/fence-jobs.sh`,
  [DEPLOYMENT.md](DEPLOYMENT.md#applying-migrations)), so a rollback to a release that never beats pauses its gated jobs
  at once instead of within two minutes. It narrows the handoff, it does not close it: the outgoing containers can still
  beat while compose pulls, and work a gated job queued in that window (an `order.expired` notice) can be read by
  whichever worker runs next.
- Gated now: `sla-breaches` on `api:cancel.sla_breach` only (the breach is the customer's right to cancel, which the
  order page offers from `sla_breached_at`; a worker that is down must not let a late order reach `READY` unflagged, so
  a push an older worker drops costs no right), `pickup-windows` on `worker:order.expired`, and `recon-sweep` and
  `recon-settlement` on `reconciler:recon.sweep` and `reconciler:recon.settlement` (a host that does not run the
  reconciler queues nothing it would never read, and its jobs start on their own once one runs). `order-window-close`
  waits on `worker:order_window.closed` and `order-window-remind` on `worker:order.pickup_soon`.
- `test/api/process-heartbeats.test.ts` runs each gated command as `cron.job` holds it, with and without heartbeats,
  and fails when a job waits for a capability no process advertises (it would never run). A new job that emits a new
  event type, or relies on new API behaviour, gates on it the same way.

## Retention

| What                                            | Kept                                                                                                                         |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `domain_events`                                 | 30 days (`purge_domain_events`, nightly)                                                                                     |
| `notifications`                                 | 30 days (`purge_notifications`, nightly, job `purge-notifications`)                                                          |
| `whatsapp_events`                               | 14 days (`purge_whatsapp_events`, nightly, job `purge-whatsapp-events`)                                                      |
| `whatsapp_sends`                                | 62 days (job `purge-whatsapp-sends`)                                                                                         |
| `whatsapp_messages`                             | 90 days (`purge_whatsapp_messages`, nightly, job `purge-whatsapp-messages`)                                                  |
| `whatsapp_chats`                                | with its store; each message saves what it changed of its state and cart                                                     |
| `whatsapp_link_codes`                           | one row per account, replaced by the next code; gone with the account                                                        |
| `cart_handoffs`                                 | a day past its 30-minute expiry (`purge_cart_handoffs`, nightly, job `purge-cart-handoffs`)                                  |
| `analytics_*` rollups                           | for good: derived, a few rows per café per day                                                                               |
| a handled queue message                         | deleted when handled, never archived                                                                                         |
| `job_failures`                                  | until an operator replays or closes it                                                                                       |
| `audit_log`                                     | 13 months; no purge job yet (P9.5)                                                                                           |
| `session_activity`                              | until Supabase Auth removes the session (`purge_session_activity`, nightly)                                                  |
| `cron.job_run_details`                          | 2 days (`purge_cron_history`, nightly)                                                                                       |
| `payment_events`                                | 30 days (`purge_payment_events`, nightly, job `purge-payment-events`)                                                        |
| `fake_gateway_orders`                           | 7 days (`purge_fake_gateway_orders`, nightly, job `purge-fake-gateway-orders`; [PAYMENTS.md](PAYMENTS.md#the-fake-provider)) |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `recon_runs`, `recon_items`, `recon_exceptions` | for good: the record of what was checked and what a person decided; a few rows a day                                         |

## Runbook

**An account deleted halfway.** `q_accounts` finishes the auth user's soft delete; a dead-lettered `account.deleted`
(Supabase Auth down for about a day) leaves `profiles.deleted_at` set while the auth user still holds the email, which
blocks a new sign-up with it. Replay the job, or finish it from the dashboard (Authentication → the user → Delete);
the sign-in is already refused by `requireAuth`.

Local: `cd server && pnpm exec supabase db query "<sql>"`. Staging: the dashboard's SQL editor. Production is the
user's.

In production the `dead-letter` and `queue-age` alarms email when a job is dead-lettered or a message waits more than
five minutes ([DEPLOYMENT.md](DEPLOYMENT.md#alarms-and-the-dashboard)); the `dead-letters` saved query shows each one
with its `requestId`, and the rows below say what to do next.

| To                                            | Run                                                                                                                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| see each queue's depth and oldest message age | `select queue_name, queue_length, oldest_msg_age_sec from pgmq.metrics_all();`                                                                                 |
| look at waiting messages without taking them  | `select msg_id, read_ct, enqueued_at, message from pgmq.q_q_notifications order by msg_id limit 20;` (table `q_<queue>`)                                       |
| drop every waiting message in a queue         | `select pgmq.purge_queue('q_notifications');`                                                                                                                  |
| check the schedules and their last runs       | `select jobname, schedule, active from cron.job;` and `select status, return_message, start_time from cron.job_run_details order by start_time desc limit 20;` |
| list open dead letters                        | `select id, queue_name, attempts, last_error, failed_at from public.job_failures where resolved_at is null order by id;`                                       |
| replay a dead letter (after fixing its cause) | `select public.resolve_job_failure(<id>, true);` (sends the message back to its queue and closes the row; a second run changes nothing)                        |
| close a dead letter without replaying it      | `select public.resolve_job_failure(<id>, false);`                                                                                                              |
| purge old events now                          | `select public.purge_domain_events();`                                                                                                                         |
