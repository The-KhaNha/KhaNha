# ADR-013: WhatsApp on Meta's Cloud API, a number per café or the platform's shared number

## Status

Proposed, amended (2 January 2027: [the shared number](#amendment-2-january-2027-a-shared-khanha-number))

## Date

2026-12-21

## Context

Customers in India live in WhatsApp; an order update there is read when a Web Push is not (ADR-010). P7-B.3 adds
WhatsApp in three steps: order updates and linking a chat (3a), a bot and "Message the café" (3b), and ordering in the
chat (3c). The user decided the provider (roadmap decision 7: Meta's Cloud API directly, with a monthly cap on
templates), a number per café (D10, overturning roadmap 25), the bot's own list messages for ordering (D11), both an
inbox and the café's own number for "Message the café" (D12), and English first (D13).

Meta's rules that shape the design ([Cloud API docs][send], [webhooks][webhooks], [opt-in][optin],
[business-scoped user ids][bsuid]):

- A message is sent `POST /<phone_number_id>/messages` with a system user's token; the `phone_number_id` is the
  number it goes **from**. One token reaches every number in the business portfolio.
- Webhooks are signed: `X-Hub-Signature-256: sha256=<HMAC-SHA256 of the raw body with the app secret>`. A delivery
  not answered 200 is retried for up to 7 days, so duplicates happen and the endpoint must dedupe by message id.
- A user who adopted a username may arrive with no phone number: `messages[].from_user_id` carries a business-scoped
  user id (`IN.1234…`), **scoped to the business portfolio**, the same whichever of its numbers they write to. A send
  to it uses `recipient` instead of `to`.
- Outside the 24-hour customer service window only approved templates may be sent, and Meta bills each one.
- Opt-in must name the business the person will hear from; Meta speaks of consent to "a particular business", not
  to a phone number.

## Options considered

1. **The platform's business account holds every café's number** (D16's default). One business verification, one
   token, one webhook and one set of templates serve every café; each number has its café's display name. A café does
   nothing at Meta. Costs: every number waits on Meta's display-name review under the platform, and an account has a
   limit on its numbers.
2. **Each café's own business account, through Meta's embedded sign-up.** A café owns and pays for its number. Costs:
   a token, a webhook subscription and templates per café, a café that must pass Meta's business verification, and
   an onboarding flow to build. Worth it once the number limit is near, a café wants to own its number, or Meta
   refuses a café's name under the platform.
3. **A business solution provider (Twilio, Gupshup, …).** Rejected by decision 7: a margin per message and a second
   vendor between us and Meta.

## Decision

Option 1. Meta's Cloud API through `server/src/integrations/whatsapp/` (a port, `meta`, and an in-memory `fake` for
local, CI and staging; `WHATSAPP_PROVIDER`, with `fake` refused in production). The details that bind later work:

- **A store holds its number**: `stores.whatsapp_phone_number_id` (unique), `whatsapp_number`, `whatsapp_status`
  (`OFF`, `PENDING`, `LIVE`), set by an admin (`aal2`, audited). Only a `LIVE` number is offered or sends.
- **The number written to names the store.** An inbound message is stored once by its id in `whatsapp_events`
  against the store holding `metadata.phone_number_id`; a number no store holds is recorded and nothing else happens.
  The webhook answers 200 once the message is stored and queued, before any work. It is outside the per-address
  flood limit (Meta delivers from a few addresses and backs off for hours after a 429); the signature and the
  per-sender limit bound it.
- **A chat is linked by a code, never by a number.** `profiles.whatsapp_id` is set only when a signed-in customer's
  one-time code (hashed, 10 minutes, single use) arrives from that chat. A number equal to the profile's links
  nothing. The id kept is the business-scoped user id when Meta sends one, else the number; a chat linked by its
  number moves to the id the first time a message carries one, and until then the number still finds it (STOP, and
  the check that refuses a chat another account holds).
- **Consent is per account, for the platform, across every café.** Meta frames consent per business, and every
  number is the platform's business, so one opt-in (`profiles.whatsapp_opt_in_at`) covers each café's number. The
  offer names the platform and says the message comes from the café's number. `STOP`, in any café's chat, clears it.
- **Updates are templates sent from the order's café's number**, queued by `create_notification` beside the pushes
  (one per notification), counted against `site_settings.whatsapp_monthly_template_cap` (0 sends none).
- **Nothing personal is logged**: a WhatsApp id, a phone number, a message's text or a link code
  (`REDACT_PATHS`). Message texts are purged after 14 days.

## Consequences

- Adding a café is an admin task plus Meta's review of the number's display name, which can take days and be
  refused; it is the longest wait in the phase and repeats per café.
- One leaked token or app secret reaches every café's number: both are deployment secrets, never in the repository.
- Moving to option 2 later means per-store tokens and webhooks, and a second consent from each linked customer for
  the café's own business (the business-scoped id differs across portfolios).
- The monthly cap is the bill's ceiling; an admin raises it as cafés join.
- Templates are approved once for all cafés, so a template cannot carry a café's own phone number as a static button;
  a customer who wants the café replies in the same chat (P7-B.3b).
- The chat (P7-B.3b/3c) sends free-form messages only inside the 24 hours after the customer last wrote, so the bot
  and the staff inbox cost no template: a staff reply after that is refused (`CHAT_WINDOW_CLOSED`) rather than paid.
  Bot replies are reply buttons, list messages and URL buttons from Meta's interactive types; a tap comes back as the
  row's id, which the bot looks up again for this store and this profile, never trusts.

## Amendment, 2 January 2027: a shared KhaNha number

**Context.** A number per café means a SIM per café, which does not scale past a few cafés, and an unverified business
portfolio may register only two numbers.

**Decision.** A café has a number of its own, or is on the platform's shared number (P16,
[plan](../../plans/P16_WHATSAPP_SHARED_NUMBER_AND_CHAT.md#decisions) D1–D6):

- **D1.** The shared number is the platform number (`WHATSAPP_PLATFORM_PHONE_NUMBER_ID`), display name KhaNha; it
  also sends the login codes.
- **D2.** An admin puts a café on it (`stores.whatsapp_shared`). A café's own `LIVE` number wins.
- **D3.** A café's chat link on the shared number types in the café's name and slug, which the bot reads. A message
  without one is asked "Which café?". The choice is remembered, and the greeting offers **Switch café**.
- **D4.** The choice is kept in `whatsapp_routes (phone_number_id, wa_id)`, read by `record_whatsapp_event`.
- **D5.** One thread talks to one café: switching hands a chat the staff have back to the bot.
- **D6.** A staff reply from the shared number starts with the café's name in bold.

**Consequences.** This replaces "only a `LIVE` number is offered or sends" and "the number written to names the
store" for the shared number: there the customer's choice names the store. Every café on it shares one quality rating
and daily limit. A `LINK` code sent to it does not choose a café. Another café's link moves a customer to that café even while one is
remembered (a QR code starts on its café), as **Switch café** does; either way the first café's staff chat goes back
to the bot.

## Links

- [Roadmap P7-B.3 (built as P7-B PRs 19–26)](../../plans/ROADMAP.md#p7-b3-whatsapp-a-menu-bot-ordering-updates-and-support)
- [ADR-010](010-polling-plus-web-push.md): WhatsApp is a third channel behind the same notification rows.
- [ADR-002](002-outbox-pgmq-pg-cron.md): the queue `q_whatsapp` and the nightly purges.
- [DEPLOYMENT.md "WhatsApp"](../DEPLOYMENT.md#whatsapp): the secrets, the webhook, the templates, a café's number.

[send]: https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-messages
[webhooks]: https://developers.facebook.com/docs/whatsapp/cloud-api/guides/set-up-webhooks
[optin]: https://developers.facebook.com/docs/whatsapp/overview/getting-opt-in
[bsuid]: https://developers.facebook.com/docs/whatsapp/business-scoped-user-ids
