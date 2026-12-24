# Admin console: design (P7-B PR 18)

Status: draft for approval, 24 Dec 2026. Builds [P7 PR 18](P7_INSIGHTS_AND_ENGAGEMENT.md#pr-18--admin-console-the-shell-flags-and-audit-p74)
with a layout for each section. UI/UX advice came from a design review of the current page; the user chose the full
PR 18 scope (option B).

## Why

`/admin` (`client/src/pages/Admin.tsx`) has grown into one scroll of seven stacked sections: escalated complaints,
staging team access, restaurants and owner invites, WhatsApp numbers, feature switches, platform notices and a flat
form of 27 site settings. Finding one thing means scrolling past six others, and each section wears the same card
whatever its job. Each section gets its own page and a layout that suits what the admin does there, and the console
leaves room for the P7.4 sections still to come (Stores, Users, Reviews, Payments, Jobs, Usage, Overview).

## Goals

- `/admin` is a hub: the sections listed by the admin's job, with a live count where something waits.
- Each section at `/admin/<section>`, one lazy chunk each, with a layout fitted to its job (below).
- Site settings split into groups, each its own page that saves on its own.
- An Audit viewer over the existing `GET /api/admin/audit`.
- The second-factor gate once, around the whole console; a deep link asks for the code, then opens the section.
- Works first on a 360px phone; on desktop the section list stays beside the section.

## Non-goals

- New admin capabilities: Stores, Users, Reviews, Payments, Jobs, Usage and Overview stay in their own PRs (19–24).
  The registry leaves a slot; no placeholder pages.
- A counts endpoint (the hub's complaint count comes from the complaints read); Overview (PR 21) brings one.
- Translating admin (English until P14).

## Anti-goals (a failure even if it works)

- Switching sections remounts the shell or re-runs the second-factor read. (A section's own read still shows its
  skeleton on entry: `useResource` keeps no in-memory cache, and one request per section is the intended cost.)
- Anything admin lands in the customer app's initial JavaScript.
- A desktop-only navigation that leaves the phone with no way between sections.
- A save in one settings group changes another group's stored values: each group sends only its own keys.
- The one-time owner invite token kept anywhere but component state.

## Constraints

- No API change the deployed client cannot survive: the one server change is an added field.
- The rules of `.claude/rules/frontend.md` (§2b mobile and network, §5 reuse, §7 visual gate, §8 data fetching) and
  `docs/COMPONENTS.md`.
- PR size: under 70 files and 5000 lines, under 100 files for CodeRabbit. Estimate: ~45 files, ~3000 lines.

## Approaches considered

- **A. Client only, no Audit viewer.** Smallest; leaves PR 18's Audit for later. Not chosen.
- **B. The whole of PR 18 with the per-section redesign (chosen by the user).** The Flags API with rules
  (`GET /admin/flags`) and `GET /admin/audit` with its filters and cursor already exist on the server, so B adds the
  Audit viewer and one additive field to A.
- Navigation considered: a Manage-style tab strip (ten tabs already wrap to several rows at 360px in
  `ManageStore.tsx`; admin would reach ~14), a bottom nav (five slots, and admin has none by design), a drawer (hides
  the counts, needs a new component). Chosen: hub and spoke, with a rail on desktop.

## Design

### Routes and registry

`ADMIN_SECTIONS` in a new `client/src/features/admin/adminRules.ts`: `{ path, label, icon, group, hint }` per section,
like `MANAGE_TABS` (`features/manage/manageRules.ts:25`). It drives the routes, the hub, the desktop rail and the shell
titles; a later section is one entry and one lazy page.

| Group       | Section          | Route                                       |
| ----------- | ---------------- | ------------------------------------------- |
| Needs you   | Complaints       | `/admin/complaints`                         |
| Restaurants | Restaurants      | `/admin/restaurants`                        |
| Restaurants | WhatsApp numbers | `/admin/whatsapp`                           |
| Platform    | Feature switches | `/admin/flags`                              |
| Platform    | Platform notices | `/admin/notices`                            |
| Platform    | Site settings    | `/admin/settings`, `/admin/settings/:group` |
| Activity    | Audit log        | `/admin/audit`                              |

An unknown `/admin/<x>` is the not-found page. Staging team access is not a section: it stays a block at the foot of
the Restaurants page, where it already hides itself in production (the API answers 404) and already tells the owner
list to reload.

### Shell, gate and boundaries

- `AdminPage` becomes the shell: it reads site settings as the second-factor check (as today), shows `SecondFactor`
  in place on `MFA_REQUIRED`, then renders the hub or the section. The seven `verifiedAt` remount keys go.
- A section whose read later answers `MFA_REQUIRED` asks the shell to check again (a context callback) instead of
  rendering nothing, as `FeatureSwitches` does today.
- `App.tsx` keys `PageBoundary` on `pathname`, which would remount the shell on every section switch. For admin paths
  the outer boundary keys on `/admin`; the shell puts its own `PageBoundary key={pathname}` around the section.
- `appShell.ts`: an entry per section (title, `backTo: '/admin'`; settings groups back to `/admin/settings`), the hub's
  document title "Admin" (today "Site settings"), and `width: 'wide'` for the console.
- Desktop (`lg` and up): the hub's list renders as a sticky left rail beside the section; the hub route on desktop
  shows the rail and the Complaints section. Phone: the hub is the list, sections use the top bar's back arrow.

### The hub

Grouped rows: icon disc, label, a hint, a count badge when something waits, a chevron. Only Complaints carries a
live count now ("3 open · oldest 31 h", from the open complaints read: the oldest is the minimum `createdAt`, since the
list orders by status before age, and a full page of 200 reads "200+", `complaint.service.ts:29,149-154`); other rows carry a static hint. A group with no
section is not shown. Rows at least 44px tall.

### Sections

- **Complaints (inbox).** `HandledComplaints`, without the outer card (`EscalatedComplaints.tsx:12`). It gains an
  optional `openCount` prop for the Open filter's label (it is shared with Manage, which passes none).
- **Restaurants (list with an action).** The create form folds behind a "New restaurant" button (like `BrandRow`'s
  open state). Each row has a status pill: Owner, Invite open, Invite expired, No owner; rows needing action first.
  Revoke keeps its `ConfirmSheet`; the one-link-at-a-time lock stays. Staging team access below.
- **WhatsApp numbers (status list).** Pills Off, Waiting for Meta, Live; Waiting first. Editing in a `Sheet` instead
  of the row. Setting Live asks first (`ConfirmSheet`): customers see it and messages cost money. The monthly message
  cap shown with a link to its settings group.
- **Feature switches (toggle list).** A summary line ("6 on · 2 off"). Flags with damaged rules first, in a warning
  tone. The confirm before turning off and the focus rule after it stay.
- **Platform notices (list, then editor).** Pills Live and Scheduled from `startsAt`; live first. No Ended pill: the
  read leaves ended notices out (`announcement.service.ts:34`). The
  `dropPersisted('stores')` after a write stays.
- **Site settings (group list, then a form per group).** A `group` on each `SETTING_FIELDS` entry and `SETTING_GROUPS`
  for the order and names; `SettingsForm` takes the group's keys and sends only them (the PATCH is already partial).
  Each group row shows its current values in a line. The save-then-focus-"Saved" behaviour stays.

  | Group                       | Fields                                                                                                   |
  | --------------------------- | -------------------------------------------------------------------------------------------------------- |
  | Ordering                    | `maxLinesPerOrder`, `holdTtlSeconds`, `orderWindowHorizonWeeks`, `customerOrderHistoryLimit`             |
  | Cancellation and commission | `standardCancelMinutes`, `maxCancellationFeePercent`, `defaultCommissionBps`                             |
  | Complaints                  | `complaintWindowHours`, `complaintReviewLimit`                                                           |
  | Banner                      | `maxActiveAnnouncements`, `maxBannerSlides`, `newItemDays`, `trendingWindowMinutes`, `trendingMinOrders` |
  | WhatsApp                    | `whatsappMonthlyTemplateCap`                                                                             |
  | Legal and contact           | the four grievance-officer fields, `sellerLegalName`, `sellerAddress`, `supportEmail`                    |
  | App health                  | `orderPollMs`, `ordersPollMs`, `staffBoardPollMs`, `clientErrorSamplePercent`, `minClientVersion`        |

  A test pins that every `SettingKey` sits in exactly one group. Saving `maxCancellationFeePercent`,
  `defaultCommissionBps` or `minClientVersion` asks first with old → new values.

- **Audit log (filtered feed).** Newest first, "Load more" on `nextCursor`. Filters: entity type (the server's list),
  date range; an entity id or actor from a row's "only this" action. Each row: action, who, when (`TimeText`), and the
  changes as field: old → new, collapsed past three. Entity type and actor filters live in the URL query so a
  filtered view can be shared.

### The one server change

`GET /api/admin/audit` entries gain `actorName: string | null` (the profile's name, null for the system or a deleted
profile), like `FeatureFlag.updatedByName`. Admin route only: `GET /api/stores/:storeId/audit` shares the serializer
and stays without names, so a store manager learns no new names (admins' and customers' included). Additive: the
deployed client ignores it. Serializer, client type, DTO parity, the
API test and `docs/API.md` in the same change.

### Shared parts

- Reused: `TopBar`, `Card`, `Button`, `Input`, `Select`, `Switch`, `Sheet`, `ConfirmSheet`, `InviteLink`,
  `Skeleton`, `EmptyState`, `ErrorState`, `TimeText`, `PageBoundary`, `HandledComplaints`, `useResource`.
- Promoted: Profile's `ProfileRow` (`pages/Profile.tsx`) becomes `components/NavRow` with optional `hint` and
  `count`; Profile, the hub and the rail use it.
- New: a `Pill` atom with tones (four inline copies of the tinted pill exist today; this adds four uses). Checked with
  `reuse-scout` before building.

## Decisions taken in the design (the user may overrule)

- The typed-word `ConfirmSheet` variant moves to PR 19, its first user (suspend and archive): nothing in this PR asks
  for a typed word.
- Audit shows names through the added `actorName` instead of bare IDs.
- Confirmations added on three risky settings and on setting a WhatsApp number Live (new behaviour).
- Staging team access lives on the Restaurants page, not the hub.
- `actorName` on the admin audit only, not the store audit.
- Unsaved edits in a settings group are dropped on leaving it, with no warning (the app's `BrowserRouter` has no
  `useBlocker`; a group holds at most seven fields).
- No Ended pill on notices, so no second server change.
- Section data is read on entry (a skeleton each time); the shell and its second-factor read are not.

## Tests and verification

- Each section is its own chunk; the customer app's initial JS unchanged (`perf-budget.json`, bundle check).
- A non-admin and an admin without `aal2` reach no section; a deep link after the code opens the section.
- Switching sections does not re-read settings (one request).
- Every setting key in exactly one group; a group's save sends only its keys.
- Flipping a flag writes the audit row the viewer then shows.
- The three confirmations and the WhatsApp Live confirmation.
- Visual gate at 390px throttled and 1280px; the e2e admin smoke follows the new routes.

## Docs

`docs/FRONTEND_STRUCTURE.md`, `docs/COMPONENTS.md` (`NavRow`, `Pill`), `docs/API.md` (`actorName`),
`docs/PERMISSIONS.md` (the route matrix); PR 18 in the P7 plan points here. Intent: `--server minor --client minor`.

## Left to the builder

Icons per section, the exact hint copy, the rail's width, and the empty and error copy of the Audit viewer.
