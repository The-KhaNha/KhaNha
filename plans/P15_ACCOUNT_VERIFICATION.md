# P15 — Account verification, recovery and Google sign-in: implementation plan

The PR-by-PR plan for [ROADMAP.md P15](ROADMAP.md#p15--account-verification-recovery-and-google-sign-in): the user
asked on 18 December 2026 for email and phone verification, a forgot-password flow, changing the email and the phone
from the profile with verification, and sign-in with Google. When a PR merges, tick its box here and collapse its
section to a sentence and links ([docs/README.md](../docs/README.md)).

> **Status: planned, not started** (18 December 2026). The user decided:
>
> - **The phone is verified by a code sent on WhatsApp**, not SMS (SMS in India needs DLT registration, which the
>   roadmap dropped). It goes out through P7-B's WhatsApp port ([P7-B PR 19](P7B_REQUESTED_CHANGES.md)), so it
>   waits for Meta's approval like the rest of WhatsApp. This replaces P7-B's
>   [SMS outline](P7B_REQUESTED_CHANGES.md#later-a-one-time-code-by-sms-as-an-outline).
> - **Email goes out through Amazon SES**, as Supabase Auth's SMTP server (production is on AWS, P8).
> - **An unverified email or phone may browse and sign in, but not order.** Each requirement is a feature flag that
>   an admin turns on once its channel is live in that environment ([PR 06](#pr-06--verify-the-email-to-order),
>   [PR 08](#pr-08--verify-the-phone-to-order)).
> - **Plan first, then PRs**, each from a fresh `origin/dev`.

## How the team works P15

The standing rules apply (CLAUDE.md §13–§21, `.claude/rules/workflow.md` §21): PR titles `P15 PR <NN> — <title>`,
branches `feat/p15-<NN>-<slug>` from a fresh `origin/dev`, `/before-write` before anything new, the §13 gate in each
package touched, `/post-change` for a major change, a change intent, and the owning docs in the same PR. Every new
string goes through `t()` with its Hindi in `client/src/i18n/hi.ts`. Every PR touches auth, so **the main agent
builds each one** (CLAUDE.md §17) and runs a `claude-security` scan of the branch (CLAUDE.md §12). The user merges
every PR here except 01 and 02.

Emails, phone numbers, codes and tokens are never logged (CLAUDE.md §19); each PR adds its new fields to
`REDACT_PATHS` with a case in `logging.safe.test.ts`.

## Where P15 starts

| Area                | On `dev` today                                                                                                           | What P15 changes                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Sign-up             | `POST /api/auth/register` calls `auth.admin.createUser` with `email_confirm: true`; no email is sent                     | Unchanged; sign-up then sends a code to verify the email (PR 03)                  |
| Supabase Auth       | `enable_signup = false`; `[auth.email] enable_confirmations = false`, `double_confirm_changes = true`; no SMTP; no hooks | SES as SMTP (PR 01); Google (PR 05); the Send SMS hook (PR 07)                    |
| Email on `profiles` | `profiles.email`, copied once by `handle_new_user()`                                                                     | Kept in step with `auth.users.email`; `email_verified_at` (PR 03, PR 04)          |
| Phone               | `profiles.phone`, checked for shape, changed by `PATCH /api/me` (`PhoneSheet`)                                           | Changed by a WhatsApp code; `phone_verified_at` (PR 07)                           |
| Password            | No reset; no change while signed in                                                                                      | Forgot password (PR 02)                                                           |
| Checkout            | Needs a phone of the right shape                                                                                         | Needs a verified email (PR 06), then a verified phone (PR 08), each behind a flag |

## Cross-cutting decisions

- **`auth.users` decides who may sign in; `profiles.*_verified_at` decides who may order.** Supabase refuses a
  password sign-in while `email_confirmed_at` is null, so accounts keep being created confirmed (sign-in must work
  unverified). The proof of ownership is recorded in our own columns:
  - `profiles.email_verified_at`: set when the person proves the inbox (a code, a change link, or Google);
    cleared on an email change until the new address is confirmed.
  - `profiles.phone_verified_at`: the column [P7-B PR 20](P7B_REQUESTED_CHANGES.md#pr-20--whatsapp-linking-a-chat-and-consent)
    also plans. Whichever PR merges first adds it; the other reuses it. Changing the number clears it.
- **Supabase does the codes.** Email codes (`signInWithOtp` with `shouldCreateUser: false`, `verifyOtp`), reset
  links, email-change links and phone-change codes (`updateUser({ phone })`, `verifyOtp({ type: 'phone_change' })`)
  are generated, expired, rate limited and checked by Supabase Auth. We store no code and write no code table.
- **How the server learns an email was proved.** After `verifyOtp` the session's access token carries
  `amr: [{ method: 'otp', timestamp }]`; after Google it carries `oauth`. `POST /api/me/email/verified` sets
  `email_verified_at` only when the token's `amr` holds `otp` or Google `oauth` from the last 10 minutes and the
  token's email is the profile's. The check reads the token the JWKS middleware already verified.
- **The order gate is on the server.** `create_checkout`'s service checks the flags and the profile before the RPC
  and answers 403 `VERIFICATION_REQUIRED` with `details: { email: boolean, phone: boolean }` (what is still
  missing). The client shows the matching verify sheet and retries. A new error code is additive; a deployed client
  without it shows the generic error, so each flag is turned on only after the client that handles it is live.
- **Account takeover through Google.** Today anyone can register someone else's address, and Supabase links a
  Google sign-in to an existing account with the same email. When Google proves an address whose
  `email_verified_at` is null and the account has a password, PR 05 revokes the account's other sessions and its
  password (the owner, now signed in with Google, sets one through forgot password if they want it). A password
  reset (PR 02) likewise ends every other session.
- **A verified phone belongs to one account.** `auth.users.phone` is unique in Supabase. A number already verified
  on another account is refused with 409 `PHONE_TAKEN`. The user decided (18 December 2026) that one person has one
  phone and two people do not share one, so this is the rule, not a limit to work around.
- **Admins are exempt from the one-phone rule** (the user, 18 December 2026). An `ADMIN` profile never verifies
  through Supabase: its number lives in `profiles.phone` only (not unique), set by `PATCH /api/me`. So an admin may
  hold a number another account holds, and an admin's number never makes a customer's verification `PHONE_TAKEN`.
  The phone change flow refuses `updateUser({ phone })` for an admin (the client hides it; the Send SMS hook sends
  nothing for one), and `verify_phone_to_order` skips admins.

## Build order

| #   | PR                                                 | Depends on     | Merge | Size (files / lines) |
| --- | -------------------------------------------------- | -------------- | ----- | -------------------- |
| 01  | SES as Supabase Auth's mailer, and the email texts | –              | agent | 8 / 300              |
| 02  | Forgot password                                    | 01             | agent | 14 / 600             |
| 03  | Verify the email                                   | 01             | user  | 20 / 800             |
| 04  | Change the email                                   | 03             | user  | 14 / 550             |
| 05  | Sign in with Google                                | 03             | user  | 16 / 650             |
| 06  | Verify the email to order                          | 03             | user  | 14 / 500             |
| 07  | Change and verify the phone on WhatsApp            | 03, P7-B PR 19 | user  | 22 / 950             |
| 08  | Verify the phone to order                          | 06, 07         | user  | 8 / 300              |

Why this order: everything except Google and the phone needs email delivery first (01). Forgot password (02) is the
most-requested and least risky piece, so it ships next. Email verification (03) comes before Google (05) because
Google's takeover defense reads `email_verified_at`. The phone waits for P7-B's WhatsApp port and Meta's approval,
the longest lead, so it is last; 01–06 do not wait for it.

## The pull requests

### PR 01 — SES as Supabase Auth's mailer, and the email texts

- [ ] Merged

- `server/supabase/config.toml`: `[auth.email.smtp]` reads host, user and password from env (`env(SMTP_…)`), so
  local runs keep Inbucket; `[auth.email.template.*]` for `confirmation`, `magic_link` (shows `{{ .Token }}`, the
  6-digit code PR 03 sends), `recovery`, `email_change`; `[auth.email.notification.password_changed]` and
  `email_changed` on. Templates in `server/supabase/templates/`, plain and short, English and Hindi in one mail.
- `site_url` and `additional_redirect_urls` gain `/reset-password` and `/profile` on the dev port (5199) and the
  staging and production origins.
- `docs/DEPLOYMENT.md`: SES domain verification (DKIM, SPF, DMARC), leaving the SES sandbox, the SMTP credentials as
  a secret, and the same settings on the hosted project (dashboard or the Terraform root that owns it; no apply by
  an agent). Supabase's own sender (about 2 emails an hour) is never used for real users.

Tests: a `scripts/ci/` check that every template config.toml names exists. **Done when** a recovery email from the
local stack lands in Inbucket with the new text, and staging sends one through SES.

### PR 02 — Forgot password

- [ ] Merged

- Login gains "Forgot password?" → `/forgot-password` (one email field, `AuthCard`) →
  `resetPasswordForEmail(email, { redirectTo: <origin>/reset-password })`. The page always says "If an account
  exists, we sent a link", so it never reveals whether one does.
- `/reset-password`: supabase-js signs in from the link (`PASSWORD_RECOVERY`); the form takes a new password with
  the sign-up rules (`features/auth/validation.ts`) and calls `updateUser({ password })`, then
  `signOut({ scope: 'others' })`, then sends the person home signed in. An expired or used link shows "This link has
  expired" and a way to ask for a new one.
- Calls go in `services/auth.ts`; errors map through its `describeAuthError` (`over_email_send_rate_limit`,
  `same_password`, `otp_expired`).

Tests: unit tests for the pages (the neutral message, the expired link, the password rules); an e2e smoke against
local Supabase that reads the link from Inbucket, sets a password and signs in with it, and the old password then
fails. **Done when** that smoke is green.

### PR 03 — Verify the email

- [ ] Merged (the user merges)

`/before-write`: schema-guard, expected EXTEND (`profiles`).

- Migration: `profiles.email_verified_at timestamptz` (null for every existing row: nobody has proved one yet).
  UserDto gains `emailVerified: boolean` (additive; the client copy changes in the same PR).
- `POST /api/me/email/verified` (rate limited): the `amr` check in [Cross-cutting decisions](#cross-cutting-decisions);
  sets the column through a SQL function that sets `app.actor` and `app.request_id` and emits `account.email_verified`.
  Repeated, it is 200 and emits nothing.
- Client: a `VerifyCodeSheet` (6-digit input, `autocomplete="one-time-code"`, resend with a countdown, the retry
  path) used by Profile's "Verify" badge and shown straight after sign-up ("Verify later" closes it). It calls
  `signInWithOtp({ email, options: { shouldCreateUser: false } })`, then `verifyOtp({ email, token, type: 'email' })`,
  then the endpoint, then `refreshProfile`.

Tests: a token without `otp`, with an old `otp`, or for another email is refused; a second call emits no event; a
second account cannot verify the first's address; e2e: sign up, read the code from Inbucket, see "Verified".
**Done when** that walk is green and `domain_events` holds one `account.email_verified`.

### PR 04 — Change the email

- [ ] Merged (the user merges)

- Profile: "Change email" sheet → `updateUser({ email }, { emailRedirectTo: <origin>/profile })`. With
  `double_confirm_changes` both addresses get a link; the sheet says so. Supabase sends the old address a notice
  once it changes (PR 01).
- Migration: a trigger `after update of email on auth.users` that copies the new email to `profiles.email`, sets
  `email_verified_at = now()` (the link proved the new inbox), sets `app.actor` to the user, and emits
  `account.email_changed` (no address in the payload). `handle_new_user()` is untouched.
- `EMAIL_TAKEN` when the address belongs to another account, with the same message as sign-up.

Tests: the trigger moves both columns and emits once; an address another account holds is refused; the profile
shows the new email after the second link; no email lands in `audit_log` or a log line. **Done when** the e2e walk
(both links read from Inbucket) shows the new address on the profile.

### PR 05 — Sign in with Google

- [ ] Merged (the user merges: it links identities)

Skill: `agent-skills:source-driven-development`. Read Supabase's current docs first and cite them in the PR on
three points: whether `[auth.email] enable_signup = false` keeps password sign-up closed while `[auth] enable_signup`
opens for Google, on the hosted project as well as locally (if it does not, a `before_user_created` hook refuses
any new user whose provider is `email`, because sign-up by email goes through our API with the admin key); how
automatic identity linking decides; and PKCE with `detectSessionInUrl`.

- `config.toml`: `[auth.external.google]` with the client id and secret from env; the callback URL.
- Login and Register: "Continue with Google" (`signInWithOAuth({ provider: 'google', options: { redirectTo } })`,
  the PKCE flow); a callback route that finishes the session and runs the normal `login` path in `authStore`.
- `handle_new_user()` already takes `name` from the metadata Google sends; a Google account has no phone and is asked
  for one at checkout (`PhoneSheet`, as for staging accounts today).
- After a Google sign-in the client calls `POST /api/me/email/verified` (the `oauth` case). When it finds a
  never-verified account with a password, the server ends the other sessions and replaces the password
  (`auth.admin`), and emits `account.secured`.

Tests: the endpoint's `oauth` case; the takeover case (a password account made first, then Google with the same
address: the old password no longer signs in); sign-up by email through the public API stays refused; the button
works with JavaScript chunks loaded lazily (supabase-js is not in the entry chunk). **Done when** a Google sign-in
works on staging with a test Google account, and the takeover test is green.

### PR 06 — Verify the email to order

- [ ] Merged (the user merges: checkout)

- Flag `verify_email_to_order` (off). The checkout service answers 403 `VERIFICATION_REQUIRED` with
  `details.email = true` when the flag is on and `email_verified_at` is null.
- Checkout catches it, opens `VerifyCodeSheet`, and places the order again after a success; the cart and the draft
  are kept.
- `docs/CONFIGURATION.md`: the flag and when to turn it on (SES live in that environment, and this client released).

Tests: flag off orders as before; flag on and unverified is 403 with the code, verified orders; the client
retries after verifying without losing the cart. **Done when** that walk is green on a throttled 360px phone.

### PR 07 — Change and verify the phone on WhatsApp

- [ ] Merged (the user merges: a provider's secret and an unauthenticated route)

Depends on P7-B PR 19 (the WhatsApp port, the fake, Meta's adapter). `/before-write`: reuse-scout, expected REUSE
(`integrations/whatsapp/`); schema-guard, expected EXTEND (`profiles.phone_verified_at`, unless P7-B PR 20 added it).

- Supabase's **Send SMS hook** (`[auth.hook.send_sms]`, an HTTPS hook signed with the standard-webhooks secret) calls
  `POST /api/webhooks/auth-sms`. The route checks the signature against the raw body in constant time, then sends
  the code through the WhatsApp port as Meta's **authentication** template (copy-code button) from the **platform's
  number** (not a café's), and answers 200. Mounted ahead of `express.json()` like the other webhooks.
- `[auth.sms] enable_signup = false` and phone sign-in stays off: the phone is never a way in.
- Profile and `PhoneSheet`: "Change phone" → `updateUser({ phone })` → code step → `verifyOtp({ phone, token,
type: 'phone_change' })`. A trigger `after update of phone, phone_confirmed_at on auth.users` copies the number to
  `profiles.phone`, sets `phone_verified_at`, and emits `account.phone_verified` (no number in the payload).
- `PATCH /api/me` keeps working for deployed clients; it clears `phone_verified_at` when the number changes.
  UserDto gains `phoneVerified: boolean`.
- Local and CI use the fake: it keeps the last code per number in memory, and a dev-only
  `GET /api/fake-whatsapp/last-code` lets the e2e read it.

Tests: an unsigned or wrongly signed hook call sends nothing; a code reaches the fake once; a number verified on
another account is 409 `PHONE_TAKEN`; `PATCH /api/me` clears the mark; the code and the number never appear in a
log line. **Done when** a number is changed and verified end to end through the fake, and on staging through Meta.

### PR 08 — Verify the phone to order

- [ ] Merged (the user merges: checkout)

- Flag `verify_phone_to_order` (off); the same 403 with `details.phone = true`; checkout opens the phone sheet's
  code step. The order's `customerPhone` is the verified number. An `ADMIN` is not asked (the exemption in
  [Cross-cutting decisions](#cross-cutting-decisions)).

Tests: as PR 06, for the phone, and both missing at once (email first, then phone); an admin with an unverified
number that a customer also holds orders. **Done when** that walk is
green.

## User steps (cannot be done from the repository)

| Step                                                                                                            | Needed by |
| --------------------------------------------------------------------------------------------------------------- | --------- |
| SES: verify the sending domain (DKIM, SPF, DMARC), request production access, create SMTP credentials           | PR 01     |
| Put the SMTP settings on the hosted Supabase projects (staging, then production)                                | PR 01     |
| Google Cloud: OAuth consent screen, a web client, redirect URI `https://<project>.supabase.co/auth/v1/callback` | PR 05     |
| Meta: a platform WhatsApp number and an approved authentication template                                        | PR 07     |
| Turn on `verify_email_to_order`, then `verify_phone_to_order`, in each environment from the admin page          | PR 06, 08 |

## Not in P15

- Changing the password while signed in (forgot password covers recovery); sign-in by phone or by email code alone;
  other OAuth providers (Apple). Each is a small PR on top of this when asked.
