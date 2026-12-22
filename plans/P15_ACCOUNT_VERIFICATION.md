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
>   an admin turns on once its channel is live in that environment ([part 06](#part-06--verify-the-email-to-order),
>   [part 08](#part-08--verify-the-phone-to-order)).
> - **Plan first, then PRs**, each from a fresh `origin/dev`.

## How the team works P15

The standing rules apply (CLAUDE.md §13–§21, `.claude/rules/workflow.md` §21): PR titles `P15 PR <N> — <title>`,
branches `feat/p15-<N>-<slug>` from a fresh `origin/dev`, `/before-write` before anything new, the §13 gate in each
package touched, `/post-change` for a major change, a change intent, and the owning docs in the same PR. A new string on a
staff or admin screen goes through `t()` with its Hindi in `client/src/i18n/hi.ts`; the customer pages stay English
until P14, like the rest of them. Every PR touches auth, so **the main agent
builds each one** (CLAUDE.md §17) and runs a `claude-security` scan of the branch (CLAUDE.md §12). The user merges
every PR here except PR 1.

Emails, phone numbers, codes and tokens are never logged (CLAUDE.md §19); each PR adds its new fields to
`REDACT_PATHS` with a case in `logging.safe.test.ts`.

## Where P15 starts

| Area                | On `dev` today                                                                                                           | What P15 changes                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Sign-up             | `POST /api/auth/register` calls `auth.admin.createUser` with `email_confirm: true`; no email is sent                     | Unchanged; sign-up then sends a code to verify the email (part 03)                    |
| Supabase Auth       | `enable_signup = false`; `[auth.email] enable_confirmations = false`, `double_confirm_changes = true`; no SMTP; no hooks | SES as SMTP (part 01); Google (part 05); the Send SMS hook (part 07)                  |
| Email on `profiles` | `profiles.email`, copied once by `handle_new_user()`                                                                     | Kept in step with `auth.users.email`; `email_verified_at` (parts 03, 04)              |
| Phone               | `profiles.phone`, checked for shape, changed by `PATCH /api/me` (`PhoneSheet`)                                           | Changed by a WhatsApp code; `phone_verified_at` (part 07)                             |
| Password            | No reset; no change while signed in                                                                                      | Forgot password (part 02)                                                             |
| Checkout            | Needs a phone of the right shape                                                                                         | Needs a verified email (part 06), then a verified phone (part 08), each behind a flag |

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
- **How the server learns an email was proved.** The client sends the 6-digit code to `POST /api/me/email/verified`;
  the server spends it with Supabase Auth (`verifyOtp` type `email`, on a client of its own) for the profile's address
  and then sets `email_verified_at` (Google is proved in the database, see part 05). The token's `amr` is not trusted:
  Supabase writes the same `otp` for an email code, a phone-change code and a sign-in by phone code (decided with PR 3,
  22 December 2026, when phone sign-in was accepted).
- **The order gate is on the server.** `create_checkout`'s service checks the flags and the profile before the RPC
  and answers 403 `VERIFICATION_REQUIRED` with `details: { email: boolean, phone: boolean }` (what is still
  missing). The client shows the matching verify sheet and retries. A new error code is additive; a deployed client
  without it shows the generic error, so each flag is turned on only after the client that handles it is live.
- **Account takeover through Google.** Today anyone can register someone else's address, and Supabase links a
  Google sign-in to an existing account with the same email. When Google proves an address whose
  `email_verified_at` is null and the account has a password, part 05 revokes the account's other sessions and its
  password (the owner, now signed in with Google, sets one through forgot password if they want it). A password
  reset (part 02) likewise ends every other session.
- **A verified phone belongs to one account.** `auth.users.phone` is unique in Supabase. A number already verified
  on another account is refused with 409 `PHONE_TAKEN`. The user decided (18 December 2026) that one person has one
  phone and two people do not share one, so this is the rule, not a limit to work around.
- **Admins are exempt from the one-phone rule** (the user, 18 December 2026). An `ADMIN` profile never verifies
  through Supabase: its number lives in `profiles.phone` only (not unique), set by `PATCH /api/me`. So an admin may
  hold a number another account holds, and an admin's number never makes a customer's verification `PHONE_TAKEN`.
  The phone change flow refuses `updateUser({ phone })` for an admin (the client hides it; the Send SMS hook sends
  nothing for one), and `verify_phone_to_order` skips admins.

## Build order

**Three pull requests** (the user, 18 December 2026: P15 in 2–4 PRs, within the size limit of 70 files or 5000
lines). Each PR carries the parts below it; the parts keep their own sections, ticks and "Done when".

| PR  | Parts                                                                                                  | Depends on                 | Merge | Size (files / lines) |
| --- | ------------------------------------------------------------------------------------------------------ | -------------------------- | ----- | -------------------- |
| 1   | 01 SES and the email texts, 02 Forgot password ([#310](https://github.com/The-KhaNha/KhaNha/pull/310)) | –                          | agent | 30 / 1300            |
| 2   | 03 Verify the email, 04 Change the email, 05 Sign in with Google, 06 Verify the email to order         | PR 1                       | user  | 64 / 2500            |
| 3   | 07 Change and verify the phone on WhatsApp, 08 Verify the phone to order                               | PR 2, P7-B's WhatsApp core | user  | 30 / 1250            |

Why this order: everything except Google and the phone needs email delivery first (PR 1, with forgot password, the
least risky piece). Email verification comes before Google inside PR 2 because Google's takeover defense reads
`email_verified_at`. The phone waits for P7-B's WhatsApp port and Meta's approval, the longest lead, so it is last;
PRs 1 and 2 do not wait for it. PR 2 is the largest; if it passes the limit, Google moves to a PR of its own.

## The parts

### Part 01 — SES as Supabase Auth's mailer, and the email texts

- [ ] Merged

- `server/supabase/config.toml`: `[auth.email.smtp]` reads host, user and password from env (`env(SMTP_…)`), so
  local runs keep Inbucket; `[auth.email.template.*]` for `confirmation`, `magic_link` (shows `{{ .Token }}`, the
  6-digit code part 03 sends), `recovery`, `email_change`; `[auth.email.notification.password_changed]` and
  `email_changed` on. Templates in `server/supabase/templates/`, plain and short, English and Hindi in one mail.
- `site_url` and `additional_redirect_urls` gain `/reset-password` and `/profile` on the dev port (5199) and the
  staging and production origins.
- `docs/DEPLOYMENT.md`: SES domain verification (DKIM, SPF, DMARC), leaving the SES sandbox, the SMTP credentials as
  a secret, and the same settings on the hosted project (dashboard or the Terraform root that owns it; no apply by
  an agent). Supabase's own sender (about 2 emails an hour) is never used for real users.

Tests: a `scripts/ci/` check that every template config.toml names exists. **Done when** a recovery email from the
local stack lands in Inbucket with the new text, and staging sends one through SES.

### Part 02 — Forgot password

- [ ] Merged

Built in [#310](https://github.com/The-KhaNha/KhaNha/pull/310) as **a code, not a link** (decided while building:
it works when the mail is read on another device, needs no redirect URL, and a mail scanner cannot spend it).
`/forgot-password` takes the email, then the 6-digit code with a new password (`verifyOtp` type `recovery`, then
`updateUser`), then signs in and follows `?next`. Supabase Auth itself ends every other session when the password
changes (checked against the local stack), so no explicit sign-out of the others is needed; a refused password drops
the code's session. See `docs/ARCHITECTURE.md` 3.3b and `docs/PERMISSIONS.md` "Session lifetime".

### Part 03 — Verify the email

- [ ] Merged (the user merges)

`/before-write`: schema-guard, expected EXTEND (`profiles`).

- Migration: `profiles.email_verified_at timestamptz` (null for every existing row: nobody has proved one yet).
  UserDto gains `emailVerified: boolean` (additive; the client copy changes in the same PR).
- `POST /api/me/email/verified` (rate limited, body `{ code }`): the server-checked code in [Cross-cutting decisions](#cross-cutting-decisions);
  sets the column through a SQL function that sets `app.actor` and `app.request_id` and emits `account.email_verified`.
  Repeated, it is 200 and emits nothing.
- Client: a `VerifyCodeSheet` (6-digit input, `autocomplete="one-time-code"`, resend with a countdown, the retry
  path) used by Profile's "Verify" badge and shown straight after sign-up ("Verify later" closes it). It calls
  `signInWithOtp({ email, options: { shouldCreateUser: false } })` to send the code, then sends the typed code to the
  endpoint (the server spends it with Supabase Auth; the client never calls `verifyOtp` for it), then `refreshProfile`.

Tests: no code, a wrong or expired code, or another account's code is refused (a session's own `otp` proves nothing);
a second call emits no event; a second account cannot verify the first's address; e2e: sign up, read the code from Inbucket, see "Verified".
**Done when** that walk is green and `domain_events` holds one `account.email_verified`.

### Part 04 — Change the email

- [ ] Merged (the user merges)

- Profile: "Change email" sheet → `updateUser({ email }, { emailRedirectTo: <origin>/profile })`. With
  `double_confirm_changes` both addresses get a link; the sheet says so. Supabase sends the old address a notice
  once it changes (part 01).
- Migration: a trigger `after update of email on auth.users` that copies the new email to `profiles.email`, sets
  `email_verified_at = now()` (the link proved the new inbox), sets `app.actor` to the user, and emits
  `account.email_changed` (no address in the payload). `handle_new_user()` is untouched.
- `EMAIL_TAKEN` when the address belongs to another account, with the same message as sign-up.

Tests: the trigger moves both columns and emits once; an address another account holds is refused; the profile
shows the new email after the second link; no email lands in `audit_log` or a log line. **Done when** the e2e walk
(both links read from Inbucket) shows the new address on the profile.

**Decided while building PR 2.** The email change is two codes, not links: the `email_change` template shows a 6-digit `{{ .Token }}`, both the old and the new address get one, and the app asks for both (secure email change). The trigger `handle_user_email_change` sets `email_verified_at` once Supabase writes the new address.

### Part 05 — Sign in with Google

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
- Linking Google verifies the address in the database (`on_auth_identity_google`). When the account also has a
  password, the same trigger clears it, ends the other sessions and emits `account.secured`.

Tests: the Google verification case; the takeover case (a password account made first, then Google with the same
address: the old password no longer signs in); sign-up by email through the public API stays refused; the button
works with JavaScript chunks loaded lazily (supabase-js is not in the entry chunk). **Done when** a Google sign-in
works on staging with a test Google account, and the takeover test is green.

**Decided while building PR 2.**

- Google goes through a dedicated PKCE client finished on `/auth/callback`.
- Sign-up is opened with the `before_user_created` hook, not with `[auth.email] enable_signup = false`: Supabase documents that `[auth] enable_signup = false` also blocks Google, and `[auth.email] enable_signup = false` disables email login ([hook docs](https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook), [external.go](https://github.com/supabase/auth/blob/master/internal/api/external.go)). The hook refuses every new user whose provider is not `google`; `/auth/register` is unaffected (`auth.admin.createUser` runs no hook).
- Google proves the address in the database, not through the endpoint: the trigger `on_auth_identity_google` runs `handle_google_identity()` after the identity row is inserted. It sets `email_verified_at` and, when the account also has a password, clears it and ends every session (the Google session is issued after the identity row, so it stays), emitting `account.secured`. Decided after CodeRabbit's review on #320 (the user chose the trigger): the defense no longer depends on the callback finishing. `mark_email_verified` lost `p_keep_session`, `POST /api/me/email/verified` accepts only a fresh emailed code (`otp`), and the callback no longer calls it.
- Hazard for part 07: Supabase writes `amr: otp` for phone codes as well as email codes. Resolved in part 07: the server checks the emailed code itself instead of reading `amr` ([PERMISSIONS.md](../docs/PERMISSIONS.md#email-proof)).

### Part 06 — Verify the email to order

- [ ] Merged (the user merges: checkout)

- Flag `verify_email_to_order` (off). The checkout service answers 403 `VERIFICATION_REQUIRED` with
  `details.email = true` when the flag is on and `email_verified_at` is null.
- Checkout catches it, opens `VerifyCodeSheet`, and places the order again after a success; the cart and the draft
  are kept.
- `docs/CONFIGURATION.md`: the flag and when to turn it on (SES live in that environment, and this client released).

Tests: flag off orders as before; flag on and unverified is 403 with the code, verified orders; the client
retries after verifying without losing the cart. **Done when** that walk is green on a throttled 360px phone.

### Part 07 — Change and verify the phone on WhatsApp

- [ ] Merged (the user merges: a provider's secret and an unauthenticated route)

Depends on P7-B PR 19 (the WhatsApp port, the fake, Meta's adapter). `/before-write`: reuse-scout, expected REUSE
(`integrations/whatsapp/`); schema-guard, expected EXTEND (`profiles.phone_verified_at`, unless P7-B PR 20 added it).

- Supabase's **Send SMS hook** (`[auth.hook.send_sms]`, an HTTPS hook signed with the standard-webhooks secret) calls
  `POST /api/webhooks/auth-sms`. The route checks the signature against the raw body in constant time, then sends
  the code through the WhatsApp port as Meta's **authentication** template (copy-code button) from the **platform's
  number** (not a café's), and answers 200. Mounted ahead of `express.json()` like the other webhooks.
- `[auth.sms] enabled = true` (the CLI deprecates `[auth.sms] enable_signup`; the hook closes phone sign-up). Decided 22 December 2026 (the user): a confirmed number may sign
  in by code, which is acceptable; no account is ever created by phone (`hook_before_user_created` refuses it), and a
  phone sign-in cannot verify an email (the server checks the email code itself). Supabase's own phone codes are used,
  not ours. The code goes to `sms.phone`, the number being proved (the new number for a change).
- Every number is stored with its country code (the user, 22 December 2026): a bare 10-digit number gets `+91`, in the
  migration's backfill of `profiles.phone`, the API's `phoneNumber` schema and `profile_phone()`. The client's
  `PhoneField` sends `+<code><digits>`. There is no partial unique index on `profiles.phone`: Supabase's
  `auth.users.phone` uniqueness and the hook's `PHONE_TAKEN` check hold "one person, one phone".
- Profile and `PhoneSheet`: "Change phone" → `updateUser({ phone })` → code step → `verifyOtp({ phone, token,
type: 'phone_change' })`. A trigger `after update of phone, phone_confirmed_at on auth.users` copies the number to
  `profiles.phone`, sets `phone_verified_at`, and emits `account.phone_verified` (no number in the payload).
- `PATCH /api/me` keeps working for deployed clients; it clears `phone_verified_at` when the number changes.
  UserDto gains `phoneVerified: boolean`.
- Local and CI use the fake sender, which records what would have been sent.

Tests: an unsigned or wrongly signed hook call sends nothing; a code reaches the fake once; a number verified on
another account is 409 `PHONE_TAKEN`; `PATCH /api/me` clears the mark; the code and the number never appear in a
log line. **Done when** a number is changed and verified end to end through the fake, and on staging through Meta.

### Part 08 — Verify the phone to order

- [ ] Merged (the user merges: checkout)

- Flag `verify_phone_to_order` (off, in part 07's migration); the same 403 with `details.phone = true` (both may be true;
  the email is proved first); checkout opens `PhoneSheet`. The order's `customerPhone` must equal the verified number. An `ADMIN` is not asked (the exemption in
  [Cross-cutting decisions](#cross-cutting-decisions)).

Tests: as part 06, for the phone, and both missing at once (email first, then phone); an admin with an unverified
number that a customer also holds orders. **Done when** that walk is
green.

## User steps (cannot be done from the repository)

| Step                                                                                                                        | Needed by   |
| --------------------------------------------------------------------------------------------------------------------------- | ----------- |
| SES: verify the sending domain (DKIM, SPF, DMARC), request production access, create SMTP credentials                       | part 01     |
| Put the SMTP settings on the hosted Supabase projects (staging, then production)                                            | part 01     |
| Google Cloud: OAuth consent screen, a web client, redirect URI `https://<project>.supabase.co/auth/v1/callback`             | part 05     |
| Meta: a platform WhatsApp number and an approved authentication template named `phone_code`                                 | part 07     |
| Supabase: Phone provider on, Send SMS hook to `https://<api>/api/webhooks/auth-sms`, its secret into `AUTH_SMS_HOOK_SECRET` | part 07     |
| Turn on `verify_email_to_order`, then `verify_phone_to_order`, in each environment from the admin page                      | part 06, 08 |

## Not in P15

- Changing the password while signed in (forgot password covers recovery); sign-in by phone or by email code alone;
  other OAuth providers (Apple). Each is a small PR on top of this when asked.
