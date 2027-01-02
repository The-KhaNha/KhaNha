# Permissions

Who can do what, and where each rule is enforced. The auth flows (sign-in, session restore, an authenticated call)
are drawn in [ARCHITECTURE.md](ARCHITECTURE.md#3-authentication). Status codes and messages are in
[API.md](API.md#authentication).

## Roles

| Role       | Who                                                       | Can                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| anonymous  | anyone without a token                                    | read the store and menu, register, sign in                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `CUSTOMER` | every new account (the `profiles.role` default)           | place orders, list and read their own orders                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `STAFF`    | a store membership role only (no `profiles.role`)         | at their store: read its orders, change order status (see [Store roles](#store-roles))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `ADMIN`    | accounts whose `profiles.role` was set to `ADMIN` by hand | read and edit the site settings (`GET`/`PATCH /api/admin/settings`), read the audit log (`GET /api/admin/audit`), flip feature flags (`PATCH /api/admin/flags/:key`), post the platform's banner notices (`/api/admin/announcements`), create brands and invite their owners (`/api/admin/brands`, [Owner invites](#owner-invites)); suspend, restore or archive a store and open its read-only support view (`/api/admin/stores`, [Admin support view](#admin-support-view)); outside production, put anyone on any store's team (`/api/admin/staging/team`, [Store roles](#store-roles)) |

`ADMIN` is a **site-wide developer/operator role**, not a restaurant role: a separate track from `STAFF` with no
staff powers (an admin without a store standing gets 403 on a store's order routes like a customer) and no special powers over orders — an admin's own orders and profile
work exactly like a customer's. Its only privileges are the admin console (`/admin`: the `site_settings` row, brands with their owner invites and the rest of its [sections](FRONTEND_STRUCTURE.md#the-admin-console)); see
[SCHEMA.md](SCHEMA.md#site_settings).

- The role is `profiles.role` (enum `user_role`) and nothing else. It is never read from the token or from
  `user_metadata`: users can edit their own `user_metadata`, so it must never grant `ADMIN`.
- No application API route changes `profiles.role`. Only privileged database access (the secret key, or an
  administrator using the SQL editor) can change it.
- `requireAuth` reads the role from `profiles` on every request, so promoting or demoting someone takes effect on
  their next request without signing in again.
- Making someone staff: a membership of the store they work at (the profile stays `CUSTOMER`; the `STAFF` profile role was migrated away in P2 PR 16):
  `insert into public.store_memberships (user_id, store_id, role) select id, '<store id>', 'STAFF' from public.profiles where email = '…';` (`'MANAGER'` for a manager). Since P2 PR 09 a manager or the owner can invite people through the API instead ([Team invites and removals](#team-invites-and-removals)); the SQL stays as the fallback, for example for the first manager of a store. See
  [DEPLOYMENT.md](DEPLOYMENT.md#production-first-time-setup) and [Store roles](#store-roles)). `pnpm run seed` sets
  the demo staff accounts up the same way.
- Making someone an admin (production or otherwise): `update public.profiles set role = 'ADMIN' where email = '…';`
  in the SQL editor. `pnpm run seed` creates a demo admin account (`admin@campuscafe.local`) the same way, locally and
  on staging — with the published `admin123` locally and a required `SEED_ADMIN_PASSWORD` on staging. The STAFF
  and CUSTOMER demo accounts follow the same rule (`SEED_STAFF_PASSWORD`, `SEED_CUSTOMER_PASSWORD`), because a
  published staff password on shared staging would expose every customer's name, phone and notes (see
  [DEPLOYMENT.md](DEPLOYMENT.md#production-first-time-setup)).

## Admin second factor

Decision (P7.4a PR 04): every admin power needs `aal2`. Context: one admin password would otherwise change the whole
site and onboard restaurants. Decision: while `ADMIN_MFA_REQUIRED` is on (the default; refused off in production by
`productionProblems`), `requireAuth` treats a profile with role `ADMIN` whose verified access token's `aal` claim is
not `aal2` (no TOTP code this sign-in) as a `CUSTOMER` for that request (`req.user.role = 'CUSTOMER'`,
`adminMfaPending: true`). Consequence: such an admin can do nothing admin, on any route, including the `ADMIN` standing
in `server/src/domain/permissions.ts` (`store.pause`, `audit.store`). `requireAdmin` answers them 403 `MFA_REQUIRED`,
a real customer 403 `FORBIDDEN`. `GET /api/auth/me` reads the profile, so it still says `ADMIN`; `/admin` uses that to
show the code step ([FRONTEND_STRUCTURE.md](FRONTEND_STRUCTURE.md#pages)).

- The factor is TOTP through Supabase Auth, enrolled and verified in the browser on `/admin` (first visit: QR code and
  key; later: the 6-digit code). Hosted projects have TOTP on by default; locally `config.toml` sets
  `[auth.mfa.totp]` `enroll_enabled` and `verify_enabled`. Supabase ends a user's other sessions when a factor is first verified.
- A lost device: delete the admin's factor ([DEPLOYMENT.md](DEPLOYMENT.md#admin-second-factor)); the next `/admin` visit enrols again.
- **Known limit: the first factor is trusted on first use** (the user's choice, 22 November 2026). Enrolling needs
  only the password, so whoever holds an admin's password and reaches `/admin` before the admin does can enrol their
  own authenticator. The window is from an admin account's first password until its first `/admin` visit: enrol at
  once (after each release that turns this on, and for each new admin). If an unknown factor appears ("Enter your
  code" for a factor you never set up), delete it in the dashboard and change the password. The stronger fix, a
  factor approved from a terminal with the secret key, was offered and not taken.

## Store roles

Decision (ADR-001, P2.2): staff and managers are memberships of one store, not a site-wide profile role. Context: a
chain has several stores, and one person may work one of them. Decision: a `store_memberships` row
([SCHEMA.md](SCHEMA.md#store_memberships)) gives `STAFF` or `MANAGER` at one store, and the brand's owner
(`brands.owner_id`) is `OWNER` of every store of the brand with **no row**, so the last owner cannot be removed.
Consequence: a person's standing is per store; `profiles.role` is only `CUSTOMER` or `ADMIN` in practice (the enum still has `STAFF`, unused).

The caller's standings at a store are `OWNER` (owns the store's brand), their membership role and `ADMIN` (profile
role), in that order. `accessFor` picks the first standing that holds the requested capability, else the first standing
it has (so a visible store answers 403), else none. An ADMIN who is also a STAFF member therefore uses STAFF for
`orders.view` and ADMIN for `audit.store`. The map is `MATRIX` in `server/src/domain/permissions.ts` (`can(access, capability)`,
`accessFor(user, store)`); a capability is added with the route that checks it.

| Capability                 | STAFF | MANAGER | OWNER | ADMIN |
| -------------------------- | ----- | ------- | ----- | ----- |
| `orders.view`              | yes   | yes     | yes   |       |
| `orders.transition`        | yes   | yes     | yes   |       |
| `orders.viewCustomerPhone` | yes   | yes     | yes   |       |
| `store.pause`              | yes   | yes     | yes   | yes   |
| `hours.edit`               |       | yes     | yes   |       |
| `preorders.manage`         |       | yes     | yes   |       |
| `announcements.manage`     |       | yes     | yes   |       |
| `settings.edit`            |       | yes     | yes   |       |
| `policy.edit`              |       | yes     | yes   |       |
| `costs.edit`               |       | yes     | yes   |       |
| `complaints.decide`        |       | yes     | yes   |       |
| `reviews.manage`           |       | yes     | yes   |       |
| `chat.reply`               | yes   | yes     | yes   |       |
| `menu.edit`                |       | yes     | yes   |       |
| `store.profile`            |       | yes     | yes   |       |
| `store.publish`            |       |         | yes   |       |
| `store.archive`            |       |         | yes   |       |
| `team.manageStaff`         |       | yes     | yes   |       |
| `team.manageManagers`      |       |         | yes   |       |
| `team.leave`               | yes   | yes     |       |       |
| `audit.store`              |       | yes     | yes   | yes   |
| `analytics.store`          |       | yes     | yes   |       |
| `stock.update`             | yes¹  | yes     | yes   |       |

`ADMIN` holds only `store.pause` and `audit.store`: no kitchen power of its own (an ADMIN with a store membership still has that membership's kitchen access), and no team power either, since an admin who could invite could make itself STAFF or MANAGER of any store (dropped at the P3 close after `/break` showed it). Outside production the one exception is the staging team tool (`/api/admin/staging/team`, [API.md](API.md#staging-team-tool-not-in-production), the Team access section on `/admin`): an admin makes any account, an admin included, a store's OWNER, MANAGER or STAFF with no invite, so admins can test the kitchen and manage screens. In production the routes answer 404 and the rule above holds.

`store.pause` guards `POST /stores/:storeId/pause` and `POST /stores/:storeId/resume` ([API.md](API.md#post-storesstoreidpause)); STAFF, MANAGER, OWNER and ADMIN may pause.

`analytics.store` guards the analytics reads, `GET /stores/:storeId/analytics/summary`, `…/items`, `…/hours`, `…/payouts` and `…/export.csv` ([API.md](API.md#analytics)): a store's takings are its managers' and owner's, so STAFF and an ADMIN get 403 (an operator reads platform figures through `/api/admin`, never a store's through its routes). A brand's side-by-side summary, `GET /brands/:brandId/analytics/summary`, is not a store capability: like the other brand routes it checks that the brand is in the caller's `ownedBrandIds`, and everyone else, an admin or a branch manager included, gets 404. Not a template capability: a template has no sales.

`menu.edit` guards the menu editor, `GET`, `POST`, `PATCH` and `DELETE /stores/:storeId/menu-items` ([API.md](API.md#get-storesstoreidmenu-items)); STAFF get 403.

`stock.update` guards `PATCH /stores/:storeId/menu-items/:itemId/stock`, `GET /stores/:storeId/stock` and `GET /stores/:storeId/stock-movements` ([API.md](API.md#patch-storesstoreidmenu-itemsitemidstock)). ¹ STAFF hold it only while the store's `staff_can_edit_stock` setting is on (the default); a manager or the owner turns it off in the store's settings, and staff then get 403. It is the one cell that depends on a store setting: `can(access, capability, rules)` takes the store's rules, `requireStore` passes them from the store row, and a caller that passes none gets the stricter answer. A brand template has no stock, so `stock.update` is not a template capability.

`store.profile` guards `PATCH /stores/:storeId/profile` ([API.md](API.md#patch-storesstoreidprofile), the cuisine tags and location included) and the manage screen's read of the store, `GET /stores/:storeId/manage` (`hours.edit` guards its hours read, `GET /stores/:storeId/manage/hours`); STAFF get 403. `store.publish` guards `POST /stores/:storeId/publish` and `/unpublish` ([API.md](API.md#post-storesstoreidpublish)) and is the OWNER's alone: making a store public or taking it down is the brand's call, so a MANAGER or an ADMIN cannot. `store.profile` is also a template capability (the owner edits the tagline and description new branches copy); `store.publish` is not. A published store cannot have its address cleared (400 on `addressLine`): unpublish first. Opening a branch (`POST /brands/:brandId/stores`) and pushing template items to branches (`POST /brands/:brandId/template/push`) are not store capabilities: the route checks that the brand is in the caller's `ownedBrandIds`, and everyone else, an admin included, gets 404.

`store.archive` guards `POST /stores/:storeId/archive` ([API.md](API.md#post-storesstoreidarchive)): deleting a branch (an archive, final) is the brand's owner's call, like publishing; MANAGER and STAFF get 403, ADMIN (who archives through `/api/admin/stores`) 403 or 404 as for any capability it lacks, and a template is 404. Holding it is not enough: the owner types the branch's name and passes a second step, the authenticator (an `aal2` token) when the account has a verified TOTP factor, else a code Supabase Auth emailed (checked by the server, with the email-code limiters). A deleted (`ARCHIVED`) store has left the board and Manage for everyone: `requireStore` answers 404 for it on every route but this one, whose repeat is 200, and the archive ends its memberships and pending invites. The chain is archived through `POST /brands/:brandId/archive` ([API.md](API.md#post-brandsbrandidarchive)), its owner's alone (anyone else 404), once every branch is deleted.

`costs.edit` guards the store's costs and expenses, `/stores/:storeId/costs` and `/expenses` ([API.md](API.md#costs-and-expenses)), private figures; STAFF and ADMIN get 403. It is a template capability: the owner's costs at the brand template are the branches' defaults.

`policy.edit` guards `PUT /stores/:storeId/cancellation-policy` ([API.md](API.md#put-storesstoreidcancellation-policy)), the cancellation policy (P5 PR 04): what a customer gets back is a manager's call, like the menu's prices; STAFF and ADMIN get 403. It is a template capability: the owner sets the policy a new branch starts with. The table is written only by `set_cancellation_policy` (`service_role` may only read it). The client's editor is the manage screen's policy tab, `/staff/:slug/manage/policy`. Cancelling an order is not `policy.edit`: the store's cancel is `orders.transition` (`POST …/cancel` takes an optional reason, [API.md](API.md#post-storesstoreidordersorderidstart-ready-cancel)), the customer's is the order's owner alone; `cancel_order` (8 arguments, security definer) is `EXECUTE` for `service_role` only, revoked from `public`, `anon` and `authenticated`, and a store's cancel is limited there to `PLACED` and `PREPARING`.

`complaints.decide` guards `GET /stores/:storeId/complaints` and `POST …/:complaintId/decide` ([API.md](API.md#complaints), P7-B PR 07): a customer's complaint is a manager's call; STAFF and ADMIN get 403. An ADMIN (with the second factor) reads and answers through `/api/admin/complaints` only the ones that reached the platform: written to the grievance officer, past the review limit, a refund asked for, or 48 hours without an answer. A customer reads their own (`GET /me/complaints`) and never sees the store's note to the admin; a complaint to the grievance officer is never shown to the store. `complaints` is closed to the browser like every table.

`reviews.manage` guards `GET /stores/:storeId/reviews/manage` and `POST …/reviews/:reviewId/report` ([API.md](API.md#reviews), P7 PR 03): reading every review of the store, whatever its status, and reporting one to the platform is a manager's call; STAFF and ADMIN get 403, and a brand template has no reviews (404, like every capability outside the template list). Another store's review is 404. An ADMIN (with the second factor) reads every store's queue and publishes or hides a review through `/api/admin/reviews`. The published reviews are public (`GET /stores/:storeRef/reviews`), named by first name and initial only. `store_reviews` is closed to the browser like every table.

`hours.edit` guards `PUT /stores/:storeId/hours` and the schedule-exception POST and DELETE ([API.md](API.md#put-storesstoreidhours)); STAFF get 403.

`preorders.manage` guards the six `/stores/:storeId/order-windows` routes, a store's pre-orders and their runs ([API.md](API.md#pre-orders), P7-B PR 09); STAFF and ADMIN get 403. Skipping or moving a run acts on paid orders (cancel and refund, or new pickup times; [PAYMENTS.md](PAYMENTS.md#pre-orders)), so it rests on `preorders.manage`, not `orders.transition`. The board's run list and prep list use `orders.view` and the batch move `orders.transition` (STAFF included).

`announcements.manage` guards the four `/stores/:storeId/announcements` routes, a store's posted banner slides ([API.md](API.md#store-banner), P7-B.4); STAFF and ADMIN get 403. The platform's notices (`/admin/announcements`) are ADMIN only.

`requireStore(capability)` (`server/src/middleware/auth.ts`, after `requireAuth`) guards a route with `:storeId`:

- A malformed or unknown store id is 404 `NOT_FOUND`, and so is a store that is not `ACTIVE` when the caller has no
  access to it (a draft store does not exist to outsiders).
- A store the caller can see but lacks the capability for is 403 `FORBIDDEN`.
- A brand template (`stores.is_template`, [SCHEMA.md](SCHEMA.md#stores)) is 404 to everyone but the brand's owner,
  and to the owner too for any capability a copy does not inherit: only `settings.edit`, `menu.edit`, `store.profile`, `policy.edit` and `audit.store` reach it
  (`canAtTemplate` in `domain/permissions.ts`). A template has no kitchen and no team, so its orders, pause and team
  routes are 404, and no invite to it can be made.
- It sets `req.store` and `req.storeAccess`; `requestContext` then records `storeRole` in the actor, which the audit row
  stores as `actor_role` ([SCHEMA.md](SCHEMA.md#audit_row_change)).

`requireAuth` reads the caller's memberships and owned brands in the same `profiles` read (`req.user.memberships`,
`req.user.ownedBrandIds`), so a change applies on the next request. `GET /api/auth/me` returns them
([API.md](API.md#get-authme)).

## Admin support view

An ADMIN (with the second factor) has a **read-only, audited support view** of any store (D8, P7 PR 19):
`GET /api/admin/stores/:storeId/view` ([API.md](API.md#stores-admin)) shows its menu and its board as its staff see them,
without `hasPhone` or any customer number, and every open writes an `admin.store_view` audit row naming the admin
(`record_store_view`, the way `reveal_customer_phone` records a staff member reading a number). It is a route of its own
behind `requireAdmin`, not a capability: `MATRIX` gives ADMIN nothing new, so the store's own order routes still answer
an admin 403 and no route lets an admin move an order or read a number. It is not a staff power. The same console
suspends, restores and archives a store (`set_store_status` with a reason); a suspended store's people keep every power
they had there (`requireStore` admits anyone with a standing at a store that is not `ACTIVE`), so its paid orders finish
(D11). An archive is refused while the store has open orders or unfinished refunds (409 `ORDERS_OPEN`, the owner's
delete's check) and ends its team, and an archived store answers 404 to everyone on the store routes. The console also
archives a chain with no owner (`POST /api/admin/brands/:brandId/archive`, once its branches are archived); an owned
chain is its owner's to delete.

## Team invites and removals

Code: `server/src/controllers/team.controller.ts`, `server/src/services/team.service.ts`. Every team route but
leaving is behind `requireStore('team.manageStaff')` (MANAGER, OWNER; STAFF and a site ADMIN get 403). The routes are
in [API.md](API.md#get-storesstoreidmembers).

- **Inviting or revoking an invite for a `STAFF`** needs only `team.manageStaff`. For a **`MANAGER`** it also needs
  `team.manageManagers` (OWNER), else 403.
- **Removing a `STAFF` member** needs `team.manageStaff`. Removing a **`MANAGER`** needs `team.manageManagers`, except
  that a manager may remove themselves (leave the team).
- `team.controller.managesManagers` re-checks `accessFor(user, store, 'team.manageManagers')` instead of reusing
  `req.storeAccess`, so a caller with two standings at the store (the brand's owner who is also a member) is judged by the one that holds the capability.
- The brand's owner has no membership, so no route can remove them. Removal takes effect on the person's next request.
- **Leaving** (`DELETE /api/stores/:storeId/membership`) needs `team.leave` (STAFF, MANAGER): any member may leave on
  their own, from "Your stores" on `/profile`, and it deletes only the caller's own membership.
- Accepting (`POST /api/me/invites/accept`) needs only a signed-in account whose email is the invite's, plus the
  token. Every refusal is 404 ([API.md](API.md#post-meinvitesaccept)); the role comes from the invite, never from the
  request.
- The invite table is reachable only through the API ([SCHEMA.md](SCHEMA.md#store_invites)).
- The shared link is `/join#<token>`, on the staff host in production (`absoluteHref`, `lib/hosts.ts`). The token is in the URL fragment, which the browser never sends, so nginx, a CDN
  and `Referer` never see it. `Join.tsx` reads it, removes it from the address bar with `history.replaceState` before
  anything else, and keeps it in memory only (a reload means opening the link again). Any failure says only that the
  link is no longer valid.

Known limitation: an invite is bound to an email, but sign-up does not verify email ownership yet. Whoever holds the
token **and** registers with that email can accept it, so the token is the real secret: the inviter shares it out of
band, and it is shown once, stored only as a hash and never logged. Follow-up: verify the email at sign-up
([ROADMAP](../plans/ROADMAP.md)).

## Owner invites

Code: `server/src/controllers/admin.controller.ts`, `server/src/services/adminBrand.service.ts`. Only a site `ADMIN` makes
a brand or an owner invite ([API.md](API.md#restaurant-onboarding-admin)); a brand's owner or manager has no route
to either.

- An invite makes someone the brand's **owner** (`brands.owner_id`), the one standing above MANAGER, so it is an admin's
  act and never a store's `team.manageStaff` (a store invite can only make STAFF or MANAGER).
- A brand has one open invite: a new one closes the old, so a lost link is replaced, not duplicated. An invite is
  refused (409 `BRAND_HAS_OWNER`) while the brand has an owner: no invite replaces an owner.
- The token is shown once, stored only as a sha-256, never logged (the log lines carry ids only), and every answer is
  `no-store`. The table is reachable only through the API ([SCHEMA.md](SCHEMA.md#brand_invites)).
- Accepting (`POST /api/me/brand-invites/accept`) needs only a signed-in account whose email is the invite's, plus the
  token ([API.md](API.md#post-mebrand-invitesaccept)). `accept_brand_invite` sets `brands.owner_id` (audited by
  `brands_audit`, the accepter as actor). Every refusal is the same 404: an unknown token, another account's email, an
  expired, revoked or used invite, a brand that has an owner by now (D4: an invite never replaces an owner) and a
  platform `ADMIN` account (D6: an admin never becomes an owner through an invite, so ADMIN keeps no staff powers; outside production the staging team tool can still make one an owner, see [Store roles](#store-roles)).
- The link is `/join/owner#<token>`, which the admin builds from the token on the staff host (`absoluteHref`), though `/admin` is on `admin.`. Like `/join`, the token is in the fragment
  and `Join.tsx` clears it from the address bar before anything else.
- Known limitation: sign-up does not verify the email, so whoever holds the link and registers with that address
  becomes the owner (the same as team invites, with bigger stakes). Share the link only with the person invited. A wrong
  owner is fixed in SQL until ownership transfer exists, in this order, so the wrong owner cannot act in between:
  first `update public.brands set owner_id = null where id = '…'` (the owner's authority ends here, and an owner can no
  longer issue store invites); then revoke the store invites they left open
  (`update public.store_invites set revoked_at = now() where created_by = '…' and accepted_at is null and revoked_at
is null;` with their profile id), since a cooperating account could still accept one; then list the team they built
  (`select m.id, m.role, p.email from public.store_memberships m join public.profiles p on p.id = m.user_id join
public.stores s on s.id = m.store_id where s.brand_id = '…';`) and delete the memberships they should not keep, since
  clearing the owner does not remove them; last, issue a new owner invite. A request the wrong owner had in flight can
  still land just after the first step, so re-run the invite revoke and the membership list once more before the new
  invite.

## Route matrix

| Route                                                                                        | anonymous                                                                  | CUSTOMER                                                                      | STAFF                                                                         | ADMIN                                                                                                 | Enforced by                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health`                                                                            | yes                                                                        | yes                                                                           | yes                                                                           | yes                                                                                                   | –                                                                                                                                                                                  |
| `GET /api/ready`                                                                             | yes                                                                        | yes                                                                           | yes                                                                           | yes                                                                                                   | –                                                                                                                                                                                  |
| `GET /api/config`                                                                            | yes                                                                        | yes                                                                           | yes                                                                           | yes                                                                                                   | – (public: the same config for everyone; before the client version gate)                                                                                                           |
| `GET /api/stores/:storeRef/display`                                                          | yes                                                                        | yes                                                                           | yes                                                                           | yes                                                                                                   | – (public: the READY tokens only, no names and no order ids; 404 for a store not `ACTIVE`)                                                                                         |
| `GET /api/stores/:storeRef/reviews`                                                          | yes                                                                        | yes                                                                           | yes                                                                           | yes                                                                                                   | public; `PUBLISHED` reviews only, the writer as first name and initial (`review.service.listPublicReviews`)                                                                        |
| `POST /api/client-errors`                                                                    | yes                                                                        | yes                                                                           | yes                                                                           | yes                                                                                                   | – (public: no token; before the client version gate; per-address `clientErrorLimiter`)                                                                                             |
| `POST /api/webhooks/:provider`                                                               | yes: no token; the provider's signature is the credential (400 without it) | n/a                                                                           | n/a                                                                           | n/a                                                                                                   | n/a                                                                                                                                                                                |
| `POST /api/auth/register`                                                                    | yes                                                                        | yes                                                                           | yes                                                                           | yes                                                                                                   | –                                                                                                                                                                                  |
| `GET /api/auth/me`                                                                           | 401                                                                        | own profile                                                                   | own profile                                                                   | own profile                                                                                           | `requireAuth`                                                                                                                                                                      |
| `PATCH /api/me`                                                                              | 401                                                                        | own phone number                                                              | own phone number                                                              | own phone number                                                                                      | `requireAuth` + `writeLimiter`                                                                                                                                                     |
| `DELETE /api/me`                                                                             | 401                                                                        | own account, unless it is still needed (409)                                  | own account; a brand owner 409 until an admin hands it over                   | 409 `ACCOUNT_IN_USE`                                                                                  | `requireAuth` + `writeLimiter`; `delete_own_account` decides                                                                                                                       |
| `POST /api/me/email/verified`                                                                | 401                                                                        | own profile, with the emailed code                                            | own profile, with the emailed code                                            | own profile, with the emailed code                                                                    | `requireAuth` + `writeLimiter`; the code is checked by the server ([Email proof](#email-proof))                                                                                    |
| `GET /api/me/favourite-stores`, `PUT`/`DELETE /api/me/favourite-stores/:storeId`             | 401                                                                        | own list                                                                      | own list                                                                      |
| `GET /api/orders`                                                                            | 401                                                                        | own orders                                                                    | own orders                                                                    | own orders                                                                                            | `requireAuth` + `order.service.listOrders`                                                                                                                                         |
| `GET /api/orders/:id`                                                                        | 401                                                                        | own, or `orders.view` at its store (not an unpaid or abandoned one); else 404 | own, or `orders.view` at its store (not an unpaid or abandoned one); else 404 | own, or `orders.view` at its store (not an unpaid or abandoned one); else 404                         | `requireAuth` + `order.service.getOrder`                                                                                                                                           |
| `POST /api/orders/:id/payment/confirm`                                                       | 401                                                                        | own order only; anyone else's is 404                                          | own order only; anyone else's is 404                                          | own order only; anyone else's is 404                                                                  | own order only; anyone else's is 404                                                                                                                                               |
| `POST /api/orders/:id/payment/session`                                                       | 401                                                                        | own order only; anyone else's is 404                                          | own order only; anyone else's is 404                                          | own order only; anyone else's is 404                                                                  | own order only; anyone else's is 404                                                                                                                                               |
| `GET /api/stores/:storeId/orders`                                                            | 401                                                                        | `orders.view` there, else 403 (404 if not visible)                            | `orders.view` there, else 403 (404 if not visible)                            | `orders.view` there, else 403 (404 if not visible)                                                    | `requireAuth` + `requireStore('orders.view')`                                                                                                                                      |
| `POST /api/stores/:storeId/orders/verify-pickup`                                             | 401                                                                        | `orders.transition` there                                                     | `orders.transition` there                                                     | `orders.transition` there                                                                             | `requireAuth` + `requireStore('orders.transition')` + `pickupVerifyLimiter`; the staff DTOs carry no pickup code ([API.md](API.md#post-storesstoreidordersverify-pickup))          |
| `POST /api/stores/:storeId/orders/:orderId/collect`                                          | 401                                                                        | `orders.transition` there; another store's order 404                          | `orders.transition` there; another store's order 404                          | `orders.transition` there; another store's order 404                                                  | `requireAuth` + `requireStore('orders.transition')` + `pickupVerifyLimiter` + `order.service.updateOrderStatus` ([API.md](API.md#post-storesstoreidordersorderidcollect))          |
| `GET /api/stores/:storeId/orders/:orderId`                                                   | 401                                                                        | `orders.view` there; another store's order 404                                | `orders.view` there; another store's order 404                                | `orders.view` there; another store's order 404                                                        | `requireAuth` + `requireStore('orders.view')` + `order.service.getStoreOrder`; the timeline names members by first name                                                            |
| `POST /api/stores/:storeId/orders/:orderId/start`, `/ready`, `/cancel`, `/accept`, `/reject` | 401                                                                        | `orders.transition` there; another store's order 404                          | `orders.transition` there; another store's order 404                          | `orders.transition` there; another store's order 404                                                  | `requireAuth` + `requireStore('orders.transition')` + `order.service.updateOrderStatus`                                                                                            |
| `POST /api/stores/:storeId/orders/:orderId/reveal-phone`                                     | 401                                                                        | `orders.viewCustomerPhone` there; another store's order 404                   | `orders.viewCustomerPhone` there; another store's order 404                   | `orders.viewCustomerPhone` there; another store's order 404                                           | `requireAuth` + `requireStore('orders.viewCustomerPhone')` + `reveal_customer_phone`, which audits each reveal ([API.md](API.md#post-storesstoreidordersorderidreveal-phone))      |
| `GET /api/stores/:storeId/features`                                                          | 401                                                                        | `orders.view` there                                                           | `orders.view` there                                                           | `orders.view` there                                                                                   | `requireAuth` + `requireStore('orders.view')` + `config.service.clientFeatures`                                                                                                    |
| `POST /api/orders/:id/complaints`                                                            | 401                                                                        | own order, else 404                                                           | own order, else 404                                                           | own order, else 404                                                                                   | `requireAuth` + `open_complaint` (`user_id`)                                                                                                                                       |
| `GET`, `POST /api/me/complaints`                                                             | 401                                                                        | own rows; own order, else 404                                                 | own rows; own order, else 404                                                 | own rows; own order, else 404                                                                         | `requireAuth` + `complaint.service` (`user_id`)                                                                                                                                    |
| `POST`, `PUT /api/complaints/:id/photo-uploads…`                                             | 401                                                                        | own complaint, else 404                                                       | own complaint, else 404                                                       | own complaint, else 404                                                                               | `requireAuth` + `complaint.service` (`user_id`), `attach_complaint_photo`                                                                                                          |
| `GET /api/complaints/:id/photo`                                                              | 401                                                                        | own complaint, else 404; or `complaints.decide` at its store                  | own complaint, else 404                                                       | any complaint once escalated; else 404                                                                | `requireAuth` + `complaint.service.complaintPhoto`                                                                                                                                 |
| `GET /api/stores/:storeId/complaints`, `POST …/:complaintId/decide`                          | 401                                                                        | `complaints.decide` there, else 403; another store's complaint 404            | 403 (`complaints.decide` is MANAGER, OWNER)                                   | 403 without a MANAGER or OWNER standing there                                                         | `requireAuth` + `requireStore('complaints.decide')` + `answer_complaint` (`store_id`)                                                                                              |
| `GET /api/stores/:storeId/reviews/manage`, `POST …/reviews/:reviewId/report`                 | 401                                                                        | `reviews.manage` there, else 403; another store's review 404                  | 403 (`reviews.manage` is MANAGER, OWNER)                                      | 403 without a MANAGER or OWNER standing there                                                         | `requireAuth` + `requireStore('reviews.manage')` + `report_review` (`store_id`)                                                                                                    |
| `/api/stores/:storeId/order-windows…` (the six pre-order routes)                             | 401                                                                        | `preorders.manage` there, else 403; another store's pre-order 404             | 403 (`preorders.manage` is MANAGER, OWNER)                                    | 403 without a MANAGER or OWNER standing there                                                         |
| `GET /api/stores/:storeId/order-window-runs`, `…/:runId/prep-list`                           | 401                                                                        | `orders.view` there; another store's run 404                                  | `orders.view` there                                                           | none standing alone                                                                                   |
| `POST /api/stores/:storeId/order-window-runs/:runId/transition`                              | 401                                                                        | `orders.transition` there; another store's run 404                            | `orders.transition` there                                                     | none standing alone                                                                                   |
| `/api/stores/:storeId/announcements…` (the four banner slide routes)                         | 401                                                                        | `announcements.manage` there, else 403; another store's slide 404             | 403 (`announcements.manage` is MANAGER, OWNER)                                | 403 without a MANAGER or OWNER standing there                                                         |
| `GET /api/admin/complaints`, `POST …/:complaintId/resolve`                                   | 401                                                                        | 403                                                                           | 403                                                                           | yes; one still with its store 404                                                                     | `requireAuth` + `requireAdmin` + `answer_complaint`                                                                                                                                |
| `GET /api/admin/reviews`, `PATCH …/reviews/:id`                                              | 401                                                                        | 403                                                                           | 403                                                                           | yes                                                                                                   | `requireAuth` + `requireAdmin` + `moderate_review`                                                                                                                                 |
| `GET /api/admin/settings`                                                                    | 401                                                                        | 403                                                                           | 403                                                                           | yes                                                                                                   | `requireAuth` + `requireAdmin`                                                                                                                                                     |
| `PATCH /api/admin/settings`                                                                  | 401                                                                        | 403                                                                           | 403                                                                           | yes                                                                                                   | `requireAuth` + `requireAdmin`                                                                                                                                                     |
| `GET /api/stores/:storeId/audit`                                                             | 401                                                                        | 403 unless a MANAGER or OWNER standing there                                  | `audit.store` there (MANAGER, OWNER), else 403                                | 403 unless a MANAGER/OWNER/ADMIN standing there                                                       | `requireAuth` + `requireStore('audit.store')`                                                                                                                                      |
| `GET /api/stores/:storeId/analytics/…` (summary, items, hours, payouts, export.csv)          | 401                                                                        | 403 (404 if not visible)                                                      | 403 (`analytics.store` is MANAGER, OWNER)                                     | 403 (404 if not visible)                                                                              | `requireAuth` + `requireStore('analytics.store')`                                                                                                                                  |
| `GET /api/brands/:brandId/analytics/summary`                                                 | 401                                                                        | 404 unless the brand's owner                                                  | 404 unless the brand's owner                                                  | 404                                                                                                   | `requireAuth`; the service checks `ownedBrandIds`                                                                                                                                  |
| `POST /api/stores/:storeId/pause`                                                            | 401                                                                        | `store.pause` there, else 403 (404 if not visible)                            | `store.pause` there, else 403 (404 if not visible)                            | `store.pause` (ADMIN), else 403 (404 if not visible)                                                  | `requireAuth` + `requireStore('store.pause')` + `writeLimiter`; `storePause.service`                                                                                               |
| `POST /api/stores/:storeId/resume`                                                           | 401                                                                        | `store.pause` there, else 403 (404 if not visible)                            | `store.pause` there, else 403 (404 if not visible)                            | `store.pause` (ADMIN), else 403 (404 if not visible)                                                  | `requireAuth` + `requireStore('store.pause')` + `writeLimiter`; `storePause.service`                                                                                               |
| `GET /api/stores/:storeId/members`                                                           | 401                                                                        | 403 unless a MANAGER or OWNER standing there                                  | `team.manageStaff` there (MANAGER, OWNER), else 403                           | 403 unless a MANAGER/OWNER standing there                                                             | `requireAuth` + `requireStore('team.manageStaff')`                                                                                                                                 |
| `POST /api/stores/:storeId/invites`                                                          | 401                                                                        | 403 unless a MANAGER or OWNER standing there                                  | `team.manageStaff` there (MANAGER, OWNER), else 403                           | 403 unless a MANAGER/OWNER standing there                                                             | same + `writeLimiter`; a `MANAGER` invite also needs `team.manageManagers`                                                                                                         |
| `DELETE /api/stores/:storeId/invites/:inviteId`                                              | 401                                                                        | 403 unless a MANAGER or OWNER standing there                                  | `team.manageStaff` there (MANAGER, OWNER), else 403                           | 403 unless a MANAGER/OWNER standing there                                                             | same; a `MANAGER` invite also needs `team.manageManagers`                                                                                                                          |
| `DELETE /api/stores/:storeId/members/:membershipId`                                          | 401                                                                        | 403 unless a MANAGER or OWNER standing there                                  | `team.manageStaff` there (MANAGER, OWNER), else 403                           | 403 unless a MANAGER/OWNER standing there                                                             | same; a `MANAGER` member needs `team.manageManagers`, or is the caller                                                                                                             |
| `DELETE /api/stores/:storeId/membership`                                                     | 401                                                                        | a member there may leave; else 403 (404 if not visible)                       | `team.leave` (STAFF, MANAGER): leaves                                         | 403 unless a member there (404 if not visible)                                                        | `requireAuth` + `requireStore('team.leave')` + `writeLimiter`; deletes only the caller's own membership                                                                            |
| `POST /api/me/invites/accept`                                                                | 401                                                                        | yes, with the invite's token and email                                        | yes, with the invite's token and email                                        | yes, with the invite's token and email                                                                | `requireAuth` + `inviteAcceptLimiter`; every refusal 404                                                                                                                           |
| `POST /api/me/brand-invites/accept`                                                          | 401                                                                        | yes, with the invite's token and email                                        | yes, with the invite's token and email                                        | 404 for a fresh invite (an ADMIN never becomes an owner, D6)                                          | `requireAuth` + `inviteAcceptLimiter`; every refusal 404                                                                                                                           |
| `GET /api/me/notifications`                                                                  | 401                                                                        | own rows only                                                                 | own rows only                                                                 | own rows only                                                                                         | `requireAuth`; scoped by `user_id`                                                                                                                                                 |
| `POST /api/me/notifications/read`                                                            | 401                                                                        | own rows only                                                                 | own rows only                                                                 | own rows only                                                                                         | `requireAuth`; scoped by `user_id`                                                                                                                                                 |
| `POST /api/me/push-subscriptions`                                                            | 401                                                                        | this device, bound to the caller                                              | this device, bound to the caller                                              | this device, bound to the caller                                                                      | `requireAuth`; endpoint allowlist                                                                                                                                                  |
| `DELETE /api/me/push-subscriptions/:id`                                                      | 401                                                                        | own, else 404                                                                 | own, else 404                                                                 | own, else 404                                                                                         | `requireAuth`; scoped by `user_id`                                                                                                                                                 |
| `GET /api/admin/audit`                                                                       | 401                                                                        | 403                                                                           | 403                                                                           | yes                                                                                                   | `requireAuth` + `requireAdmin`                                                                                                                                                     |
| `PATCH /api/admin/flags/:key`                                                                | 401                                                                        | 403                                                                           | 403                                                                           | yes (unknown key 404)                                                                                 | `requireAuth` + `requireAdmin`                                                                                                                                                     |
| `/api/admin/announcements…` (the four platform notice routes)                                | 401                                                                        | 403                                                                           | 403                                                                           | yes (a store's slide 404)                                                                             | `requireAuth` + `requireAdmin`                                                                                                                                                     |
| `GET /api/admin/brands`                                                                      | 401                                                                        | 403                                                                           | 403                                                                           | yes                                                                                                   | `requireAuth` + `requireAdmin`                                                                                                                                                     |
| `POST /api/admin/brands`                                                                     | 401                                                                        | 403                                                                           | 403                                                                           | yes (a taken slug 409)                                                                                | `requireAuth` + `requireAdmin` + `writeLimiter`                                                                                                                                    |
| `GET`/`PUT /api/admin/staging/team`                                                          | 401                                                                        | 403                                                                           | 403                                                                           | yes outside production (404 in production)                                                            | `requireAuth` + `requireAdmin` + `notInProduction` (PUT + `writeLimiter`)                                                                                                          |
| `POST /api/admin/brands/:brandId/invites`                                                    | 401                                                                        | 403                                                                           | 403                                                                           | yes (unknown brand 404, a brand with an owner 409)                                                    | `requireAuth` + `requireAdmin` + `writeLimiter`                                                                                                                                    |
| `DELETE /api/admin/brands/:brandId/invites/:inviteId`                                        | 401                                                                        | 403                                                                           | 403                                                                           | yes (unknown or accepted invite 404)                                                                  | `requireAuth` + `requireAdmin` + `writeLimiter`                                                                                                                                    |
| `POST /api/admin/brands/:brandId/archive`                                                    | 401                                                                        | 403                                                                           | 403                                                                           | yes, a chain with no owner once its branches are archived (unknown 404, owned 409, open branches 409) | `requireAuth` + `requireAdmin` (with `aal2`) + `writeLimiter`; audited (`archive_brand`)                                                                                           |
| `GET /api/admin/stores/whatsapp`, `PATCH /api/admin/stores/:storeId/whatsapp`                | 401                                                                        | 403                                                                           | 403                                                                           | yes (unknown store or a template 404)                                                                 | `requireAuth` + `requireAdmin` (with `aal2`); the `PATCH` + `writeLimiter`; audited                                                                                                |
| `GET /api/admin/stores`, `POST /api/admin/stores/:storeId/suspend`, `/restore`, `/archive`   | 401                                                                        | 403                                                                           | 403                                                                           | yes (unknown store or a template 404)                                                                 | `requireAuth` + `requireAdmin` (with `aal2`); the `POST`s + `writeLimiter`; audited (`set_store_status`)                                                                           |
| `GET /api/admin/stores/:storeId/view`                                                        | 401                                                                        | 403                                                                           | 403                                                                           | yes, read-only, no phone (unknown store or a template 404)                                            | `requireAuth` + `requireAdmin` (with `aal2`); each open audited (`record_store_view`)                                                                                              |
| `POST /api/me/whatsapp/link-code`, `PATCH`/`DELETE /api/me/whatsapp`                         | 401                                                                        | own account                                                                   | own account                                                                   | own account                                                                                           | `requireAuth` + `writeLimiter`; scoped by the caller's id                                                                                                                          |
| `POST /api/orders/:id/whatsapp-link`                                                         | 401                                                                        | own order                                                                     | own order                                                                     | own order                                                                                             | `requireAuth` + `writeLimiter`; anyone else's order is 404                                                                                                                         |
| `POST /api/cart-handoffs/claim`                                                              | yes                                                                        | yes                                                                           | yes                                                                           | yes                                                                                                   | – (public: the one-time token is the capability; flood limit only)                                                                                                                 |
| `GET`/`POST /api/webhooks/whatsapp`                                                          | Meta only                                                                  | Meta only                                                                     | Meta only                                                                     | Meta only                                                                                             | – (no token: the verify token, then `X-Hub-Signature-256` over the raw body, in constant time; 404 while `WHATSAPP_PROVIDER=none`; before the client version gate)                 |
| `POST /api/fake-whatsapp/inbound`                                                            | yes, same                                                                  | yes, same                                                                     | yes, same                                                                     | yes, same                                                                                             | – (only while `WHATSAPP_PROVIDER=fake`, which production refuses, so never there; before the client version gate)                                                                  |
| `GET /api/fake-gateway/:gatewayOrderId`, `POST /api/fake-gateway/:gatewayOrderId/:outcome`   | yes, only while `PAYMENT_PROVIDER=fake`                                    | yes, same                                                                     | yes, same                                                                     | yes, same                                                                                             | – (public: the unguessable gateway order id is the capability, as at a real provider; 404 when the provider is not `fake`, so never in production; before the client version gate) |
| `/staff` (client route, the selector)                                                        | → `/login`                                                                 | the switcher (an account with no store sees how to join one)                  | the switcher                                                                  | the switcher                                                                                          | `RequireMembership` (signed in only)                                                                                                                                               |
| `/staff/:storeSlug` (client route, the board)                                                | → `/login`                                                                 | → `/` unless a member there or the brand's owner                              | the board of the store                                                        | → `/` unless a member                                                                                 | `RequireMembership` (client only; the API checks `orders.view` per store)                                                                                                          |
| `/admin`, `/admin/*` (client routes)                                                         | → `/login`                                                                 | not-found page, no redirect                                                   | not-found page, no redirect                                                   | renders the console after the second factor (`aal2`)                                                  | `RequireRole role="ADMIN"`, then the console's `MFA_REQUIRED` gate (client; the API checks every `/api/admin/*` call)                                                              |

The STAFF column of the two store routes means a store standing (a membership or the brand's owner, whatever the
profile role); a CUSTOMER or ADMIN profile with that standing gets the same. `testStoreIsolation`
([TESTING.md](TESTING.md)) runs the tenant matrix on each store route.

Nothing stops a store member or `ADMIN` account from placing an order: `POST /api/checkout` only requires a signed-in user.
`customerOrderHistoryLimit` is an editable `site_settings` value (default 20; the staff board's length is each store's own setting); see
[API.md#get-adminsettings](API.md#get-adminsettings).

### What a linked WhatsApp chat may do (P7-B.3a)

A chat is linked to an account only by sending a code that account asked for, within 10 minutes, once
([API.md](API.md#whatsapp)); a chat another account holds (by its id or its number) is refused, and a number that
merely equals a profile's links nothing. Linking never verifies an admin's phone. A linked chat can do two things: receive that account's order updates, and send `STOP` to turn them
off. It cannot place, read, cancel or change an order, see another customer's anything, or act for a store. Which
café's number a message came to decides nothing about whose account it is: the chat's id is the same at every café.
A café's number is set only by an admin; owners and managers cannot change it.

From P7-B.3b a linked chat also reads, in that café's chat only, its own orders there ("My orders", an order's status)
and opens a complaint about its own collected order ("Report a problem"), each through the website's services as that
profile with no store access, so another account's order or another café's is "not found". An unlinked chat reads
nothing and is offered the link. Anyone may browse the menu and build a cart in a chat (`whatsapp_ordering`): it
holds no price and places nothing; the website prices and takes the order.

The cart reaches the website by a one-time link (P7-B PR 26, [API.md](API.md#the-cart-handoff)):
`POST /api/cart-handoffs/claim` is public, the unguessable token is the capability, and it returns only the store and
item quantities. `POST /api/orders/:id/whatsapp-link` is the order's customer only (anyone else's order is 404) and
links the chat only when the account's phone is already verified and is the number the chat wrote from, so a forwarded
link links nobody.

`chat.reply` (STAFF, MANAGER, OWNER; P7-B.3b) guards the store's WhatsApp inbox, `/api/stores/:storeId/chats` and its
messages, photos, photo uploads, reply and release ([API.md](API.md#whatsapp)): whoever is at the counter reads every chat of the store, the
bot's too, and answers those handed over. ADMIN has no store power
here either. A customer's number and WhatsApp id never reach a browser, staff included. A
customer's photo or sticker is a private upload, read only through the chat's media route by these members, of their own
store and while the inbox is on; there is no public URL, and ADMIN's support view has no chats and so no photos. A photo a member uploads to send
is private too, and only the member who started the upload can read, complete or send it, at that store. The café's own WhatsApp
number is `store.profile` and the inbox switch `settings.edit` (MANAGER, OWNER).

## Server

Code: `server/src/middleware/auth.ts`.

- `requireAuth` verifies the bearer token against the project's JWKS (`verifyCredentials` from `@supabase/server`),
  loads `id, role` from `profiles`, and sets `req.user`. A token from another Supabase project fails verification.
  A valid token whose profile is gone is 401.
- `requireAdmin` must run after `requireAuth`. It returns 403 `FORBIDDEN` unless `req.user.role === 'ADMIN'`, and 403
  `MFA_REQUIRED` for an admin without a second factor ([below](#admin-second-factor)). It
  guards `adminRouter` (`adminRouter.use(requireAuth, requireAdmin)`), so a store member cannot reach `/api/admin/*` either.
- `currentUser(req)` reads `req.user` and throws 401 if a route forgot `requireAuth`.
- `orderRouter.use(requireAuth)` guards every path under `/api/orders`; `adminRouter.use(requireAuth, requireAdmin)`
  guards every path under `/api/admin`.

### Ownership: someone else's order is a 404

`order.service.getOrder` answers the order to the customer who placed it, or to a caller whose access at the order's
store holds `orders.view` (`accessToOrder`). Anyone else asking gets the same 404 `NOT_FOUND` "Order not found." as for
a missing id, and a non-UUID id is also 404. The cases look identical, so order ids cannot be probed. Never return 403
for another user's resource. `ADMIN` standing alone has no `orders.view`; an admin (or customer) with a store membership or brand ownership can also see orders at that store.

`/accept` and `/reject` (P5 PR 14) are the board's other commands: the same `orders.transition` (STAFF included), the same 404 for another store's order. `accept_order` and `reject_order` are `EXECUTE` for `service_role` only ([SCHEMA.md](SCHEMA.md#accept_order-reject_order-and-expire_acceptance)).

`updateOrderStatus` reads the order's store first and applies `orders.transition` there the same way (404), and on
the store route also requires the order to be of `:storeId`. `test/api/store-orders.test.ts` is the guard.

`listOrders` filters by `user_id` for everyone and applies `limit(settings.customer_order_history_limit)`; a store's board is `listStoreOrders` (`.eq('store_id', …)`, finished orders capped by the store's own `staff_order_list_limit`).

My restaurants (`/api/me/favourite-stores`) is own-only for any signed-in role: every read and write in
`favourite.service.ts` takes `req.user.id`, no route takes a user id, and the list is never cached.

### Why every query scopes by user

The API has one Supabase client, `supabaseAdmin` (`server/src/utils/supabase.ts`), created with the secret key. It
runs as `service_role`, which bypasses RLS. The database therefore does not know who the caller is, and it will
return any row the query asks for. Every service that reads per-user data must filter by `req.user.id` itself
(`order.service.ts` is the pattern). A new query that forgets the filter leaks other users' data.

## Client

Code: `client/src/features/auth/RequireAuth.tsx`, `RequireRole.tsx`, `useAuthRedirect.ts`, `roles.ts`.

| Guard                                       | No token                               | Signed in, wrong role                                                                                                      | Matching role |
| ------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `RequireAuth`                               | redirect to `/login?next=<path+query>` | render                                                                                                                     | render        |
| `RequireMembership` (`/staff[/:storeSlug]`) | redirect to `/login?next=<path+query>` | `/staff`: render; `/staff/:storeSlug`: to `/` unless a member there or an owner (board check); an ADMIN passes to Manage   | render        |
| `RequireRole role="ADMIN"`                  | redirect to `/login?next=<path+query>` | render the `fallback` (`NotFoundPage`) where they are: a redirect to `/` loops on the admin host, whose `/` opens `/admin` | render        |

`RequireStaff.tsx` was replaced by the generic `RequireRole.tsx` (one role prop instead of one component per role);
The staff shell's tabs (`shellTabs` in `manageRules.ts`, presentation only): a STAFF member sees the board and no tab bar; a MANAGER member and a brand owner on a branch see Board and Manage; an owner on the brand template sees Manage only (the board URL sends them there); an ADMIN with no role at the store sees Manage only (the board URL sends them to Manage). The manage screens live only under `/staff/:storeSlug/manage/*`; the old `/manage` paths are gone.

`/staff` renders `<RequireMembership>` (a store role from `user.memberships`, at the route's store) and `/admin` renders `<RequireRole role="ADMIN">`. The guard does not know brands: `StaffDashboard` sends a brand owner home when the slug is not one of their branches.

- Guards read `token` (and `user.role` for a role guard) from `authStore`, which mirrors the supabase-js session so
  the check is synchronous.
- Which routes use which guard: [FRONTEND_STRUCTURE.md](FRONTEND_STRUCTURE.md#routes).
- After sign-in or registration, `useAuthRedirect` sends every account to `?next` when `next` starts with `/` and not
  `//` (same-site paths only: an invite's `/join` comes back this way for staff too), otherwise to `roles.homeFor(user)`
  (`ADMIN` → `/admin`, an owner or any store member → `/staff` (the selector, or straight into the one store), anyone else → `/`).
- On a 401 from the API for a request that carried a token, `services/api.ts` calls `authStore.clearSession()` (unless the session changed while it was in flight), so
  the guard redirects to sign-in on the next render.
- The guards only improve the UX. The API enforces every rule again.

## Session lifetime

A sign-in lasts **7 days without use**; using the app (which refreshes the 1 h access token) restarts the week.

> **Decision.** **Context:** access tokens already expire in 1 h and refresh silently, but nothing capped how long an
> unused device stayed signed in — a lost or shared device stayed logged in forever. **Decision:** cap idle sessions
> at 7 days, enforced on both sides: `client/src/features/auth/sessionActivity.ts` tracks the last active time in
> `localStorage` (`khanha_last_active`) and signs the device out locally (`clearSession()`, `signOut('local')`) once 7
> days pass with no activity; `server/supabase/config.toml`'s `[auth.sessions]` sets `inactivity_timeout = "168h"` so
> Supabase also expires the refresh token server-side (`jwt_expiry`, the 1 h access token lifetime, is unchanged).
> **Consequences:** a device idle for a week is signed out even if it never calls the API; on hosted projects the
> server-side half is missing, because `inactivity_timeout` is a Pro-plan setting and the project runs on Supabase
> Free ([ADR-011](adr/011-free-tiers.md), [DEPLOYMENT.md](DEPLOYMENT.md#hosted-session-timeout)), so the API checks
> it itself (below); a missing `khanha_last_active` record (a session that predates this feature) counts as active, so the
> week starts fresh instead of expiring at once.

- `markActive()` runs on login and whenever `hydrate()` or a tab-visible check finds the session still within its
  week; `clearActivity()` runs on logout and on an idle-expired session.
- Coming back to a hidden tab counts as use: `authStore.ts`'s `visibilitychange` listener re-checks and either signs
  out (the week ran out in the background) or restarts it.
- **The server check** (every environment, Free included): `requireAuth` records each sign-in's last use per session
  (the token's `session_id`, table `session_activity`, [SCHEMA.md](SCHEMA.md#touch_session)) at most every 5 minutes
  per API process. A sign-in unused for `SESSION_IDLE_DAYS` gets 401 and is revoked with
  `auth.admin.signOut(token, 'local')`, so a copied refresh token stops working on its next use; the client then
  clears its session as on any 401. A signed-out or revoked sign-in gets the same 401 even while its access token
  (1 h) is still valid, at the latest 5 minutes after the sign-out on a process that had just checked it. Per session,
  not per user: a phone in use does not keep a stolen laptop session
  alive. Concurrent requests of a session share one in-flight check. A token with no `session_id` claim (every
  Supabase Auth access token has one) skips the check and is bound only by its own expiry. A sign-in made before the check shipped starts its week at its first request. If the check cannot run (the
  database call fails) the request goes on: the token is still verified, and the client cap still holds.
- **A new password ends every other sign-in.** Supabase Auth revokes the account's other sessions when its password
  changes (checked against the local stack), so a reset through "Forgot password?" (`pages/ForgotPassword.tsx`) also
  signs out whoever knew the old password; their access token then fails the server check above. The proved code's
  session lives in memory on a client of its own and never signs the device in (`services/auth.ts` `verifyResetCode`):
  a refused password is tried again on it, and it ends once the password is set or when the page is left. An account with an authenticator (an admin) cannot reset by code alone:
  Supabase wants its second factor first, and the page says so.
- Client code: [COMPONENTS.md](COMPONENTS.md#featuresauth). Server config:
  [DEPLOYMENT.md](DEPLOYMENT.md#hosted-session-timeout).

## Database

Code: `server/supabase/migrations/` (every migration closes what it adds). Details in
[SCHEMA.md](SCHEMA.md#row-level-security-and-grants); `server/test/api/database-lockdown.test.ts` checks it for every
table and function.

```mermaid
flowchart LR
  subgraph Callers
    Anon["Browser, signed out<br/>publishable key → role anon"]
    Authd["Browser, signed in<br/>publishable key + user JWT → role authenticated"]
    Server["Express API<br/>secret key → role service_role"]
  end

  subgraph Postgres["Postgres, public schema"]
    Tables["ledger_* + ledger_balances + database_environment + cancellation_policies (select only for service_role),<br/>profiles, brands, stores, store_memberships, store_invites, brand_invites, menu_items,<br/>orders, order_items, site_settings,<br/>notifications, push_subscriptions, complaints,<br/>domain_events, event_subscriptions, job_failures,<br/>feature_flags, session_activity, favourite_stores, fake_gateway_orders, cart_handoffs, audit_log (service_role: select only)<br/>RLS ON, no policies,<br/>all privileges revoked from anon/authenticated"]
    Fns["create_checkout, confirm_payment, mark_payment_failed, request_refund, begin_refund_attempt, mark_refund_processed, mark_refund_retry, record_payment_event, purge_payment_events, abandon_checkout, expire_holds,<br/>update_order_status, cancel_order,<br/>add_favourite_store, favourite_stores_of, store_collected_counts,<br/>reset_demo_orders, post_journal, ledger_integrity, set_cancellation_policy, attach_payment, emit_event,<br/>queue_*, resolve_job_failure, purge_domain_events,<br/>fake_gateway_refund, purge_fake_gateway_orders,<br/>create_notification, purge_notifications,<br/>open_complaint, answer_complaint, escalate_complaints,<br/>apply_chat_turn, claim_cart_handoff, link_whatsapp_from_order, purge_cart_handoffs<br/>EXECUTE only for service_role"]
    Trg["handle_new_user, handle_user_email_change, audit_row_change,<br/>audit_log_append_only, ledger_append_only<br/>security definer, fired by their triggers only"]
  end

  Anon -. "permission denied" .-> Tables
  Authd -. "permission denied" .-> Tables
  Anon -. "permission denied" .-> Fns
  Authd -. "permission denied" .-> Fns
  Server -->|"bypasses RLS"| Tables
  Server -->|"rpc"| Fns
  Trg --> Tables
```

- RLS is on for every table with **no policies**, and all table privileges are revoked from `anon` and
  `authenticated`. The publishable key in the browser bundle cannot read or write any row.
- `EXECUTE` on the RPCs is granted to `service_role` only. The trigger functions are callable by nobody; only their
  triggers run them.
- `audit_log` is append-only. Only its trigger writes it (as the owner); the secret key may read it but not insert,
  update or delete, and its own triggers refuse an update, delete or truncate even from the owner. An audited write
  names its actor through a transition function's `p_actor` or the `x-actor` header
  ([SCHEMA.md](SCHEMA.md#audit_row_change)); anything else is recorded as `SYSTEM`. Admins read it through
  `GET /api/admin/audit`; a store's MANAGER, OWNER and ADMIN read that store's rows through
  `GET /api/stores/:storeId/audit` (`audit.store`, the store filter forced from `req.store`).
- The ledger is read-only to the API. `ledger_accounts`, `ledger_transactions`, `ledger_entries`, the view
  `ledger_balances` and `database_environment` are `select` only for `service_role`; `post_journal` (the only writer,
  security definer) and `ledger_integrity()` are `EXECUTE` for `service_role` only. The ledger's triggers refuse an
  update, delete or truncate even from the owner. Nothing but the owner writes `database_environment`, so the secret
  key cannot mark production as resettable: `reset_demo_orders()` refuses a database with no row there
  ([SCHEMA.md](SCHEMA.md#ledger-p56), [PAYMENTS.md](PAYMENTS.md#the-ledger)).
- `create_checkout`, `abandon_checkout` and `expire_holds` are `EXECUTE` for `service_role` only; `run_order_deadlines` and `purge_cron_history` have no grant (only pg_cron runs them); `expire_acceptance` is `EXECUTE` for `service_role` only and `return_order_stock` for nobody ([SCHEMA.md](SCHEMA.md#row-level-security-and-grants)).
- `refunds` is `select` only for `service_role`; its writers are `request_refund`, `begin_refund_attempt`, `mark_refund_processed` and `mark_refund_retry` (security definer, `EXECUTE` for `service_role` only). `request_refund` is called only from inside another transition function (`confirm_payment` for a late payment, `cancel_order` for a cancelled paid order, `reject_order` for a rejected one), never by a route; `cancel_order` is `EXECUTE` for `service_role` only. `payment_events` is `select` and `update` for `service_role`; `record_payment_event` is its one inserter. `give_pickup_token` has no grant; `confirm_payment` calls it. The webhook route has no `requireAuth` on purpose: a provider calls it, and the signature over the raw body is the credential (a bad one is refused 400 before anything is kept).
- `payments` is `select` only for `service_role`; `attach_payment` (security definer, `EXECUTE` for `service_role` only) creates it and `confirm_payment` / `mark_payment_failed` change its state. `POST /api/checkout` needs `requireAuth`; `POST /api/orders/:id/abandon`, `/payment/confirm` and `/payment/session` are the owner's only, and `POST /api/orders/:id/cancel` is the order's customer only (anyone else's order is 404, for the store's own staff too) ([SCHEMA.md](SCHEMA.md#payments), [API.md](API.md#post-ordersidabandon)).
- `cancel_order` (both overloads; security definer) has `EXECUTE` for `service_role` only, revoked from `public`, `anon` and `authenticated`; it calls `return_order_stock`, `request_refund` and `post_journal`. `service_role` has `EXECUTE` on `request_refund` and `post_journal` (the API reaches them only through `cancel_order`, by convention, not by a grant), but not on `return_order_stock`, which nobody can execute. `POST /api/orders/:id/cancel` needs `requireAuth` and the order's owner (someone else's is 404).
- `cancellation_policies` is `select` only for `service_role`; `set_cancellation_policy` (security definer, `EXECUTE`
  for `service_role` only) is its one writer. A trigger refuses any change to a saved version but retiring it (and
  clearing its author when their profile is deleted), even from the owner.
- `notifications` and `push_subscriptions` are closed like every table (`service_role` only); `create_notification` (security definer) is the only writer of a notification and of the pushes it queues. The API reads and marks only the caller's own rows (`WHERE user_id = <caller>`), and a push subscription is deleted only by its owner (anyone else's id is 404). A subscription's `endpoint` is a capability URL: the server calls only hosts on the push-service allowlist, checked when it is saved and again before each send ([CONFIGURATION.md](CONFIGURATION.md#platform-constants)).
- `feature_flags` is closed like every table; admins flip a flag through `PATCH /api/admin/flags/:key`, which names
  them in its audit row. A flip made in the SQL editor is recorded as `SYSTEM`, so production flags are flipped
  through the API.
- The queues (`pgmq` schema) and schedules (`cron` schema) are closed to `anon` and `authenticated` and not exposed
  through the Data API; the API and the worker reach the queues only through the `queue_*` wrappers
  ([JOBS.md](JOBS.md)).
- Default privileges are changed so tables and functions created by later migrations also start closed. A migration
  that needs something public must grant it explicitly (and should not: the browser talks to Supabase only for
  sign-in).
- The browser uses Supabase only to sign in, refresh the token and sign out (`client/src/lib/supabase.ts`, which loads supabase-js on first use).

## Sign-ups

- `POST /api/auth/register` creates accounts with the secret key (`auth.admin.createUser`, already confirmed). It
  applies the zod rules in `server/src/schemas/auth.schema.ts`.
- Direct sign-ups with the publishable key (`supabase.auth.signUp`) would skip those rules, so only Google's are
  allowed: `[auth] enable_signup = true` plus the `before_user_created` hook, which refuses every other provider
  ([Email proof](#email-proof)). A hosted project creates the hook first, then turns on "Allow new users to sign up"
  ([DEPLOYMENT.md](DEPLOYMENT.md#google-sign-in)). `/auth/register` keeps working: `auth.admin.createUser` is not a
  sign-up and runs no hook.
- Whichever way an account is made, the trigger bounds its profile: `handle_new_user` passes the metadata through
  `profile_name` and `profile_phone`, and `profiles` checks the result
  ([SCHEMA.md](SCHEMA.md#profile_name-and-profile_phone)).

## Email proof

`profiles.email_verified_at` says the person proved the inbox. Two paths set it. The account itself, through
[`POST /api/me/email/verified`](API.md#post-meemailverified), which trusts nothing the client says: the client sends the
6-digit code from the email and the server checks it with Supabase Auth (`verifyOtp` type `email`) for the profile's
address, then ends the session that code opened. The token's `amr` claim is not trusted: Supabase Auth records an
emailed code, a phone-change code and a sign-in by phone code alike as `otp`, so someone who signs in with the phone
would otherwise get the email marked verified without opening the inbox. A password sign-in proves nothing: every account is created confirmed, so signing in only
shows the person knows the password. An `oauth` token proves nothing to this endpoint either: Google is proved by the
database, below.

- **Google proves the address in the database.** The trigger `on_auth_identity_google` (after insert on
  `auth.identities`, provider `google`) calls `handle_google_identity()`
  ([SCHEMA.md](SCHEMA.md#handle_google_identity)). When Google reports `email_verified` for the profile's address, it
  sets `email_verified_at` and emits `account.email_verified` with `{ method: 'google' }`. Nothing depends on the
  browser finishing `/auth/callback`.
- **Takeover defense.** Someone may register an address that is not theirs and add their own ways in: a password, a
  proved phone (a confirmed number signs in by code, P15 part 07), a linked WhatsApp chat and its link codes, push
  subscriptions and an authenticator factor (which would block the owner's new password and email change at aal1).
  When the real owner first proves the inbox, `forget_unproved_ways_in` removes all of them (an admin's authenticator
  excepted), clears the profile's contact number the squatter may have typed, and ends every session of the user, then `account.secured` is emitted. The first proof is either Google
  (`handle_google_identity`, in the linking transaction, when the account also holds an `email` identity) or an emailed
  code Supabase Auth accepts, "Forgot password?" or a sign-in by email code (`handle_inbox_code_proved`, on
  `auth.users.recovery_token` being cleared; security scan F1, F4, F23, F26, 23 December 2026). The session the proof
  opens is issued after the row, so it stays. It also stamps `profiles.sessions_revoked_at`, and `requireAuth`
  refuses every access token issued before that second (`iat`), on every process: a squatter's token, still valid for
  up to an hour, cannot use the minutes the idle check caches "ok" to link a chat again or delete the account
  (/break, 23 December 2026). A token from that same second passes, as the owner's does, but its session is asked
  about afresh: each cached or in-flight idle check keeps the `sessions_revoked_at` it was made under, and a request
  that reads another value never reuses it. Closing the tab mid-way cannot leave the squatter's password working; the
  owner sets a new one through "Forgot password?". Only the first proof does it (`email_verified_at` still null), so a
  person who proved a phone before their inbox proves the phone again once.
- **A WhatsApp link proves no phone** (security scan F12): the LINK message runs from the phone to a code the account
  holder chose, so it shows the phone's owner sent some code, not that they own the account. A phone is proved only by
  a code sent to it.
- **Phone codes are bounded** (security scan F3, F8): the Send SMS hook sends to `PHONE_CODE_COUNTRY_CODES` only, and
  `claim_phone_code` counts the last day's sends per account, per number and in all (`RATE_LIMIT_PHONE_CODE_*`) before
  each billed template. A changed phone also sends the "phone number changed" notice (F7).
- **Sign-up stays closed except for Google.** `[auth] enable_signup` is on so Google can create an account, and
  `hook_before_user_created` refuses every other new user ([SCHEMA.md](SCHEMA.md#hook_before_user_created)). Supabase
  has no switch that closes email sign-up and leaves Google open: `[auth] enable_signup = false` also blocks Google, and
  `[auth.email] enable_signup = false` turns email login off.
- **Session lifetime.** A verification ends no session except in the takeover case. An email change takes effect only
  after both inboxes' codes are entered, so it needs the old inbox as well as the session.
- **Why the server checks the code (decision, P15 PR 3, 22 December 2026).** Context: part 07 turns on Supabase's phone
  provider, so a confirmed number can also sign in by code, and Supabase writes `amr: otp` for that too. Decision: the
  email proof is the code the server spends itself, not the token's `amr`. Consequence: a phone sign-in can never mark
  an email verified; the endpoint costs one Supabase Auth call.

## Phone verification

`profiles.phone_verified_at` says the person proved the number (P15 parts 07 and 08).

- **How.** The customer's client asks Supabase Auth to change the phone (`updateUser({ phone })`); Auth's Send SMS hook
  calls [`POST /api/webhooks/auth-sms`](API.md#whatsapp), which sends the code on WhatsApp; the client confirms it
  (`verifyOtp` type `phone_change`). The trigger `on_auth_user_phone_confirmed` then copies the number to the profile and
  sets `phone_verified_at` ([SCHEMA.md](SCHEMA.md#handle_phone_confirmed)). The hook is signed with
  `AUTH_SMS_HOOK_SECRET`; an unsigned call is 401.
- **Admins never verify a phone.** The hook refuses an admin (403) and the trigger writes nothing for one, so an admin
  can share a number with a customer and `PATCH /api/me` still saves an admin's number, unverified.
- **One person, one phone.** Supabase Auth keeps `auth.users.phone` unique, and the hook answers 409 `PHONE_TAKEN` for a
  number another non-admin profile has verified; so do `POST /auth/register` and `PATCH /api/me`
  (`auth.service.assertPhoneFree`), so nobody signs up with or switches to such a number. A number only typed, not
  verified, may still be shared. There is no unique index on `profiles.phone`. A verified number is the limit on
  throwaway accounts (the user, 28 December 2026): there is no per-address limit, since a canteen shares one address.
- **Phone sign-in is accepted.** A confirmed number may sign in by code (`[auth.sms] enabled`). No account is created by
  phone: `enable_signup` is off and `hook_before_user_created` refuses it. It cannot mark an email verified (above).
- **Ordering.** Ordering requires a verified phone (the user, 28 December 2026): `verify_phone_to_order` goes on in each
  environment once its WhatsApp codes arrive, and stays on. With it on, `requireVerifiedToOrder` asks a non-admin's `customerPhone` to equal
  the profile's verified phone, else 403 `VERIFICATION_REQUIRED` with `details.phone`
  ([API.md](API.md#post-checkout)).

## Secrets

- `SUPABASE_SECRET_KEY` (`sb_secret_…`) is server-only. It bypasses RLS. It must never reach the browser or git.
  `server/src/utils/env.ts` rejects a key that does not start with `sb_secret_`.
- `VITE_SUPABASE_PUBLISHABLE_KEY` is public: it ships in the JS bundle and is committed in `client/.env.<mode>`.
- The server log redacts the `Authorization` header, cookies, passwords, tokens, emails, phone numbers and
  `SUPABASE_SECRET_KEY` (see [LOGGING.md](LOGGING.md#never-logged)).
