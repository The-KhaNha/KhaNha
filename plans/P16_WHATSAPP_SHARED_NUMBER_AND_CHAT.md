# P16 — WhatsApp: a shared KhaNha number, and a chat page for the café: implementation plan

The plan for [ROADMAP.md P16](ROADMAP.md#p16--whatsapp-shared-number-and-chat-page). It builds on P7-B.3 (the bot,
"Message the café" and ordering in the chat, [ADR-013](../docs/adr/013-whatsapp-cloud-api.md)) and changes two
things the user asked for on 1 January 2027:

- **A. One KhaNha number for many cafés.** Today every café needs its own WhatsApp number (a SIM each), because the
  number a message arrives on is how the server finds the café. After P16 a café either keeps an **exclusive**
  number of its own (the pilot café, Sakura Corner, does) or shares the **KhaNha number**, where the customer
  chooses the café in the chat, or arrives on it through the café's link or QR code.
- **B. A chat page that looks and works like WhatsApp.** Today the café answers "Message the café" in a tab of the
  staff board, text only, and sees only chats handed to it. After P16 the café has its own chat page: every
  customer's chat with its full history, switching between customers as in WhatsApp, a large notice when a chat is
  not active (the reply box then explains why it is off), emojis, and photos both ways.

When a PR merges, tick its box here and collapse its section to a sentence and links
([docs/README.md](../docs/README.md)).

> **Status, 1 January 2027: planned; nothing built.** The decisions below are recommendations the user asked me to
> proceed with ("write the plan and continue"); any row can still be changed before its PR starts.
>
> Read for this plan: `dev` at `60313de4`, the WhatsApp migrations (`20261221140000` to `20261225120000`),
> `server/src/services/whatsapp*.ts`, `server/src/domain/whatsappBot.ts`, `server/src/integrations/whatsapp/`,
> `server/src/integrations/media/`, `client/src/features/whatsapp/`, and Meta's pages on phone numbers, messaging
> limits, webhook overrides and error codes (1 January 2027).

## What the code does today (the facts the plan rests on)

- **The store is found by the number.** `record_whatsapp_event` (latest body in
  `20261223100000_whatsapp_chat_followups.sql`) looks up `stores.whatsapp_phone_number_id`. A message to any other
  number is stored with no store and nothing else happens (`UNKNOWN_NUMBER`). So the platform number
  (`WHATSAPP_PLATFORM_PHONE_NUMBER_ID`, which sends login codes) answers nobody today.
- **A chat is one café and one customer**: `whatsapp_chats` is `UNIQUE (store_id, wa_id)`, with `mode` `BOT` or
  `STAFF`. On a shared number the café must therefore be chosen **before** the chat row exists.
- **Consent and linking are per customer, for the platform** (`profiles.whatsapp_id`, `whatsapp_opt_in_at`): they
  already cover any number the platform owns. Nothing about them changes.
- **Order updates** go from the order's store's number if it is `LIVE` (`sendWhatsAppNotification`). The four
  templates already carry the store's name (`{{2}}`).
- **History is partial.** `whatsapp_messages` keeps only what the inbox needs: the customer's texts while the chat is
  with the staff, and the staff's replies. Bot turns and taps are not stored; `body` is `NOT NULL`, with no media.
  The list (`listChats`) returns only `STAFF` chats, at most 100, no cursor; a thread returns the newest 200.
  Messages are purged after 90 days; raw `whatsapp_events` after 14.
- **Photos are dropped.** `parseInbound` keeps text and button or list taps; an image arrives as its type with no
  body and no media id. The sender port has no media send.
- **The private-photo pattern exists**: complaint photos upload through the media store to a `private/` key, are
  re-encoded by the media worker (which strips metadata, including location), and are served as `private, no-store`
  bytes to those allowed (`complaint.routes.ts`, `media.service.ts`, `jobs/media.ts`).

## Decisions

| #   | Decision                                                       | Recommendation (proceeding with it)                                                                                                                                                                                                                                                                                                                                                                                                                                                | Applies to |
| --- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| D1  | Which number is the shared one                                 | The platform number (`WHATSAPP_PLATFORM_PHONE_NUMBER_ID`), display name **KhaNha**: it also sends login codes, so one number, one name (the portfolio's own name, the easiest to get approved)                                                                                                                                                                                                                                                                                     | 01–03      |
| D2  | How a café is put on the shared number                         | An admin setting beside the exclusive number: `stores.whatsapp_shared` (boolean). A store with its own `LIVE` number uses that; otherwise, if shared, the KhaNha number. Exclusive wins when both are set                                                                                                                                                                                                                                                                          | 01, 03     |
| D3  | How the customer gets to the right café on the shared number   | (a) The café's page, its QR code and the order page open `wa.me/<KhaNha number>?text=<café name> (<slug>)`: the bot reads the slug in brackets and starts that café. (b) A message without one gets a "Which café?" list of the shared cafés (9 a page, as the menu lists). (c) The last café is remembered; the greeting gains **Switch café**                                                                                                                                    | 02, 03     |
| D4  | Where the chosen café is kept                                  | A new table `whatsapp_routes (phone_number_id, wa_id) → store_id`, written in the same transaction as the turn that chose it; `record_whatsapp_event` reads it for the shared number. Not a column on `whatsapp_chats`, which needs the store to exist first                                                                                                                                                                                                                       | 01, 02     |
| D5  | Switching café while the staff of the first café have the chat | Switching hands the first chat back to the bot (the staff see "The customer went back to the menu"), because one WhatsApp thread cannot talk to two cafés at once. Until they switch, everything they type goes to the café that has the chat                                                                                                                                                                                                                                      | 02         |
| D6  | How the customer knows who is writing on the shared number     | Every staff reply sent from the shared number starts with the café's name in bold (`*Sakura Corner:* …`); on an exclusive number, no prefix. Bot messages already name the café                                                                                                                                                                                                                                                                                                    | 02         |
| D7  | The chat page                                                  | Its own lazy route, `/staff/:storeSlug/chats` (and `/chats/:chatId` to open one), for the same roles as today (`chat.reply`: staff, managers, owners). Two panes from 768 px (list and thread), one pane on phones with Back. The board's WhatsApp tab becomes a link with the count of chats waiting                                                                                                                                                                              | 05         |
| D8  | Which chats are listed                                         | **Every** chat of the café, whatever its mode or age (within the 90-day retention), newest first, paged by a cursor. Each shows the customer's name, order token if any, a preview of the last message, the time and a state: **With you**, **With the bot**, or **Closed**                                                                                                                                                                                                        | 04, 05     |
| D9  | "Not active"                                                   | A chat the staff cannot answer shows a large banner above the reply box and the box is off: **With the bot**: "The customer is with the bot. You can reply once they tap Message the café." **Closed**: "More than 24 hours since the customer's last message. WhatsApp lets you reply only after they write again." History is readable in both. Taking a chat over from the bot without the customer asking is **not** offered (their choice stays theirs); revisit if cafés ask | 05         |
| D10 | What the history holds                                         | Every message of the chat from P16 on: the customer's texts, taps (shown as the choice's label) and photos; the bot's replies (shown as "Bot", greyed); the staff's replies with who sent them. Older chats keep what they stored. Still purged after 90 days                                                                                                                                                                                                                      | 04         |
| D11 | Photos in                                                      | Images and stickers are fetched from Meta by the worker at once (Meta's download link lasts minutes), stored under a `private/` key, re-encoded by the media worker (metadata stripped), shown in the thread, and deleted with their message. Voice notes, video, documents and locations show a labelled placeholder ("Voice message: not shown here")                                                                                                                            | 06         |
| D12 | Photos out                                                     | Staff can attach one image (JPEG or PNG, at most 5 MB, Meta's limit) with an optional caption, inside the 24-hour window only. It goes through the same private upload and re-encode, then to Meta's media upload and an `image` message                                                                                                                                                                                                                                           | 07         |
| D13 | Emojis                                                         | They already travel as text: the page renders them at a readable size and keeps the phone's own emoji keyboard (desktop: the system picker, Win + . or Ctrl + Cmd + Space). No picker library (the bundle budget); revisit if staff ask                                                                                                                                                                                                                                            | 05         |
| D14 | ADR                                                            | Amend ADR-013 ("a number per café") to "a number per café, or the platform's shared number", with D1–D6, in PR 01                                                                                                                                                                                                                                                                                                                                                                  | 01         |
| D15 | Webhooks for staging and production                            | Unchanged: one callback per app. When a number moves from staging to production, a per-number override (`webhook_configuration.override_callback_uri`, Meta's "Webhook overrides") is the fallback if two apps prove awkward; documented, not built                                                                                                                                                                                                                                | docs       |

## How the team works P16

- PR titles `P16 PR <NN> — <title>`, branches `feat/p16-<NN>-<slug>`, each off `origin/dev` in its own worktree
  (`../KhaNha-wt/p16-<NN>`), into `dev` (no phase branch). The size limit is the usual 70 files or 5000 lines.
- One schema PR in flight at a time (01, then 04, 06): migrations are timestamped after everything on `dev` and after
  any other session's unmerged migrations, so none lands out of order.
- Parts A (01–03) and B (04–07) are independent; B starts first because it helps every café at once, including the
  pilot. 06 needs 04's media columns; 07 needs 06.
- The main agent builds every PR: each touches the inbound webhook path, customer messages and private photos (user
  data, CLAUDE.md §17), none touches money. Each PR gets `/post-change`; 01, 04, 06 and 07 also a `claude-security`
  scan of the branch (the webhook, media and a new endpoint).
- Merge: the agent, once clear ([workflow.md §21 "Who merges"](../.claude/rules/workflow.md)), then the next PR.

## Build order

| #   | PR                                                 | Covers          | Depends on | Built by   | Merge | Size |
| --- | -------------------------------------------------- | --------------- | ---------- | ---------- | ----- | ---- |
| 04  | Full chat history and every chat listed            | D8, D10         | –          | main agent | agent | M    |
| 05  | The chat page                                      | D7, D9, D13     | 04         | main agent | agent | L    |
| 06  | Photos from customers                              | D11             | 04         | main agent | agent | M    |
| 07  | Photos from the café                               | D12             | 06         | main agent | agent | M    |
| 01  | The shared number: schema, routing, ADR            | D1, D2, D4, D14 | –          | main agent | agent | M    |
| 02  | The bot on the shared number                       | D3, D5, D6      | 01         | main agent | agent | M    |
| 03  | Links, QR codes and updates from the shared number | D2, D3          | 02         | main agent | agent | M    |

## Part B: the chat page

### PR 04 — Full chat history and every chat listed

- [ ] Merged

`/before-write`: schema-guard EXTEND `whatsapp_messages` (kinds and media columns), no new table; reuse-scout EXTEND
`listChats` / `chatThread` (cursor, state), REUSE `useResource`.

- Migration `<ts>_whatsapp_history.sql`: `whatsapp_messages.sent_by` gains the kinds `CUSTOMER`, `BOT`, `STAFF`
  (today a staff id or null: keep the id in a separate `staff_id` column); `body` becomes nullable with a check that a
  row has a body or media; `kind` (`text`, `tap`, `image`, `sticker`, `other`), `media_key`, `media_status`
  (`PENDING`, `READY`, `FAILED`, `GONE`) for PR 06. `apply_chat_turn` records every inbound message and every bot
  reply of the turn, in its transaction. An index for the list's cursor (`store_id, last_message_at desc, id`).
- Server: `listChats` returns every chat (no `mode` filter) with `state` (`STAFF`, `BOT`, `CLOSED`), the last
  message's preview and time, paged by `?before=<cursor>` (additive; the old shape's fields stay, CLAUDE.md §2).
  `chatThread` returns older pages too (`?before=`). The thread no longer refuses a chat the staff do not have; the
  reply still does (`CHAT_WINDOW_CLOSED`, a new `CHAT_NOT_YOURS` only if needed, with its error code documented).
- Client: DTOs and the service updated; the board's existing tab keeps working with the new fields.
- Tests: the turn stores bot replies and taps (unit and API); the list pages by cursor and keeps `STAFF` chats first
  only by time, not mode; a thread pages back; replies still refused outside the window; retention purge still
  deletes the new rows.
- Docs: `SCHEMA.md#whatsapp_messages`, `API.md` "WhatsApp" (inbox), `ARCHITECTURE.md` "WhatsApp chat",
  `CONFIGURATION.md` (page sizes).
- Intent: `--server minor --client patch`.

**Done when** a chat that never reached the staff shows its whole conversation, bot turns included, through the API.

### PR 05 — The chat page

- [ ] Merged

`/before-write`: reuse-scout REUSE `Sheet`, `Button`, `Textarea`, `EmptyState`, `ErrorState`, `Skeleton`,
`useResource`, the board's polling and hidden-tab pause; BUILD NEW `ChatList`, `ChatThread`, `ChatBubble` in
`features/whatsapp/` (added to `COMPONENTS.md`). `frontend-design` for the direction inside the `@theme` tokens
(chat tokens added to `index.css` and `DESIGN.md` if the existing ones do not serve).

- Route `/staff/:storeSlug/chats` and `/chats/:chatId`, lazy, inside `RequireMembership` and `LangGate` like the
  board. Two panes from 768 px; one pane with Back below. The list: avatar initial, name, token, preview, time, state
  pill, the selected row marked; infinite scroll by the cursor. The thread: bubbles (customer left, café right, bot
  grey with a "Bot" label), day separators, the sender's name on staff bubbles, pending and failed marks with Retry,
  scroll kept at the bottom unless the reader scrolled up ("New messages" chip). The banner of D9 above a disabled
  reply box. Emojis at a larger size when a message is only emojis.
- The board: the WhatsApp tab becomes a link to the page with the waiting count; the old inline inbox is removed.
- Every staff text through `t()` with Hindi in `i18n/hi.ts` (frontend.md §9b); tap targets ≥ 44 px; polling at
  `polling.staffBoardMs`, paused when hidden; loading, empty, error and unreachable states.
- Tests: unit (list state pills, banner per state, the reply box off when not active, Back on phones), the board link,
  an e2e smoke case (open the page, switch chats, the banner on a closed chat), the visual gate at 390 px throttled
  and 1280 px.
- Docs: `FRONTEND_STRUCTURE.md` (route), `COMPONENTS.md`, `DESIGN.md` if tokens added.
- Intent: `--client minor`.

**Done when** the café can open any customer's chat from a list, read its history, switch to another, and sees at a
glance which chats it can answer.

### PR 06 — Photos from customers

- [ ] Merged

`/before-write`: reuse-scout EXTEND `parseInbound` (media id and type), REUSE the media store, `jobs/media.ts`'s
private variant and the complaint photo's serving pattern; EXTEND the WhatsApp port with `downloadMedia`.

- Server: `parseInbound` keeps the media id, mime type and caption for `image` and `sticker`, and the type for the
  rest. The worker's turn stores the message as `PENDING` media and queues a `q_media` job that downloads it from Meta
  (`GET /<media_id>` then the short-lived URL, with the token, size-capped), writes it under
  `private/whatsapp/<storeId>/<messageId>`, re-encodes it (metadata stripped) and marks it `READY` (or `FAILED`).
  `GET /stores/:storeId/chats/:chatId/media/:messageId`, `chat.reply`, `private, no-store`, 404 for another store's.
  The 90-day purge also removes the objects (`GONE`). The fake provider serves a fixed test image.
- Client: an image bubble (loading, failed, tap to view full size in a `Sheet`), a sticker bubble, labelled
  placeholders for the other kinds.
- Tests: parse each type; the download job (success, too large, Meta error, a retry); the endpoint's 404 across
  stores and for a non-member; purge removes the object; the bubble states.
- Docs: `API.md`, `JOBS.md#whatsapp`, `SCHEMA.md`, `LOGGING.md` if fields are added (never the media URL).
- Intent: `--server minor --client minor`. Security scan of the branch.

**Done when** a photo a customer sends appears in the thread within seconds, without its location data, and only
for that café's staff.

### PR 07 — Photos from the café

- [ ] Merged

`/before-write`: REUSE the private upload (`media.service.ts` `createUpload`, presigned POST, `completeUpload`) with
a chat owner; EXTEND the port with `uploadMedia` and `sendImage`.

- Server: an upload slot for a chat (`chat.reply`, the window must be open), the same re-encode, then the reply path
  sends it: upload to Meta (`POST /<phone_number_id>/media`), send `image` with the caption, record the message
  (`STAFF`, image). The shared-number caption carries the café prefix (D6) once PR 02 exists.
- Client: an attach button in the reply box (camera or gallery on phones), a preview with caption and Send, upload
  progress, failure with Retry; off when the chat is not active.
- Tests: the upload slot refuses a closed window and another store; send success and Meta failure; the bubble.
- Docs: `API.md`, `COMPONENTS.md`.
- Intent: `--server minor --client minor`. Security scan of the branch.

**Done when** staff can send a photo from the chat page and the customer receives it in WhatsApp.

## Part A: the shared KhaNha number

### PR 01 — The shared number: schema, routing, ADR

- [ ] Merged

`/before-write`: schema-guard EXTEND `stores` (`whatsapp_shared`), NEW TABLE `whatsapp_routes` (justified: the café
must be known before a chat row can exist, D4); EXTEND `record_whatsapp_event`.

- Migration `<ts>_whatsapp_shared_number.sql`: `stores.whatsapp_shared boolean not null default false`;
  `whatsapp_routes (phone_number_id, wa_id, store_id, updated_at)`, primary key on the first two, RLS on and no
  policies (service role only, like the other WhatsApp tables), purged with the chats. `record_whatsapp_event` takes
  the shared number's id as a parameter (the server passes `WHATSAPP_PLATFORM_PHONE_NUMBER_ID`; SQL has no env): for
  it, the store is the route's if the route's store is still shared and active, else none, and the event is queued as
  `NEEDS_STORE` instead of dropped.
- Server: the admin `PATCH /admin/stores/:storeId/whatsapp` accepts `shared` (audited, `aal2`, like the number);
  `GET /admin/stores/whatsapp` returns it. The webhook passes the platform id.
- Client: `/admin` WhatsApp numbers gains a "On the KhaNha number" switch per store.
- ADR-013 amended (D14); `ARCHITECTURE.md` "WhatsApp chat" and `SCHEMA.md` updated.
- Tests: routing for an exclusive number (unchanged), the shared number with and without a route, a route to a store
  no longer shared; the admin switch (audit row, MFA).
- Intent: `--server minor --client minor`. Security scan of the branch (the webhook path).

**Done when** a message to the KhaNha number from a customer with a route reaches that café's bot, and one without
is queued for the picker.

### PR 02 — The bot on the shared number

- [ ] Merged

`/before-write`: reuse-scout EXTEND `domain/whatsappBot.ts` (a store-less turn), REUSE its list builder and paging.

- Server: a picker turn for `NEEDS_STORE` events: a slug in brackets (D3a) picks that café; otherwise the "Which
  café?" list of active shared cafés (9 a page, **More**); a tap `STORE:<id>` (checked against the list, the bot
  trusts no tap) writes the route and runs the café's greeting in the same turn. The café greeting on the shared number
  gains **Switch café**. Switching releases a `STAFF` chat of the previous café (D5). Staff replies from the shared
  number get the café prefix (D6).
- Tests: the bot's pure turns (slug found, slug unknown, list paging, forged tap, switch with and without a staff
  chat); the service (route written in the turn's transaction; the prefix only on the shared number).
- Docs: `ARCHITECTURE.md` (the flowchart), `API.md` if shapes change.
- Intent: `--server minor`.

**Done when** a new customer can message the KhaNha number, pick Sakura Corner's neighbour from a list, order and
reach its staff, then switch café.

### PR 03 — Links, QR codes and updates from the shared number

- [ ] Merged

`/before-write`: reuse-scout EXTEND `sendWhatsAppNotification` (the FROM number), REUSE the store page's existing
WhatsApp link and the link-code builder.

- Server: order updates go from the store's own `LIVE` number, else the KhaNha number when the store is shared (D2);
  the store DTO gains the chat link (`whatsappChatUrl`, additive) built with the slug text (D3a); the link code
  (`LINK <code>`) goes to the number the store uses.
- Client: the store page's "Chat on WhatsApp" and the order page's "Get updates on WhatsApp" use the new link; the
  owner's Manage → Profile shows the café's link and a printable QR code of it.
- Tests: the FROM number for each store kind; the DTO link; the QR renders.
- Docs: `API.md`, `JOBS.md#whatsapp`, `COMPONENTS.md` (QR), the WhatsApp guide (outside the repo) updated by hand.
- Intent: `--server minor --client minor`.

**Done when** a shared café's customer gets order updates from the KhaNha number and its QR code opens a chat that
starts on that café.

## User steps (cannot be done from the repository)

1. **A SIM for the KhaNha number** (D1), registered on the same WhatsApp account. Until business verification the
   portfolio may register **two** numbers: with Sakura Corner's that is the limit, so delete the free +1 555 number
   first (WhatsApp Manager → Phone numbers → the number → Delete). More cafés with exclusive numbers need
   verification (Phase 2 of the guide), which raises the limit to 20.
2. Its display name **KhaNha**; `WHATSAPP_PLATFORM_PHONE_NUMBER_ID` set in each environment's secret (it already
   exists for login codes).
3. For each shared café: the switch in `/admin` (PR 01), and its QR code printed for the counter (PR 03).

## Risks and gotchas

- **Quality is shared.** Every café on the KhaNha number shares its quality rating and daily limit; one café whose
  customers block the number hurts all of them. Exclusive numbers isolate a café.
- **Order updates cap.** 250 people a day outside the window for the whole portfolio until verification, whichever
  number sends.
- **Bot history volume.** Storing bot turns multiplies `whatsapp_messages` rows by about three; the 90-day purge and the
  list's index keep it bounded. Measure with `perf-auditor` in PR 04.
- **Photos are customer data.** Private keys only, no public URL, metadata stripped, 404 across stores, purged with the
  message; never log a media URL or id with a phone number.
- **Meta's media link expires in minutes**: the download must run at once, with retries; a `FAILED` photo stays a
  placeholder, never a broken image.
- **One thread, one café** (D5): a customer writing to two shared cafés at once is served one at a time; the switch is
  explicit.

## ADRs this plan touches

- [ADR-013](../docs/adr/013-whatsapp-cloud-api.md): amended in PR 01 (D14).
