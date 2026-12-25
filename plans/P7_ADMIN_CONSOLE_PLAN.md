# Admin console Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the one-scroll `/admin` page into a console: a grouped hub, one page per section with a layout fitted to
its job, site settings in groups, and an Audit viewer.

**Architecture:** `AdminPage` becomes a shell that holds the second-factor gate once and renders nested routes under
`/admin/*`; each section is its own lazy chunk driven by one registry (`ADMIN_SECTIONS`). The only server change adds
`actorName` to the admin audit read.

**Tech Stack:** React 19, react-router 7, Tailwind v4 `@theme` tokens, lucide-react, Vitest + Testing Library,
Playwright; Express 5 + Supabase on the server.

**Spec:** [plans/P7_ADMIN_CONSOLE_DESIGN.md](P7_ADMIN_CONSOLE_DESIGN.md) (approved 24 Dec 2026). Read it with this plan.

## Global Constraints

- Branch `feat/admin-console` off `origin/dev`; one PR into `dev`; under 70 files / 5000 lines and under 100 files.
- No commit, push or PR by any implementer (CLAUDE.md §12); the main agent commits once the whole plan is verified.
- Rules: `.claude/rules/frontend.md` (§2b mobile, §5 reuse, §7 visual gate, §8 data fetching), `.claude/rules/backend.md`
  for Task 1. Tokens only, icons from `lucide-react`, tap targets ≥ 44px, no `any` / `eslint-disable`.
- Admin copy is English (no `t()`); admin data is never persisted (`useResource` without `persist`).
- Every section is its own `lazy()` chunk; the customer app's initial JS must not change (`perf-budget.json`).
- Gate per touched package: `pnpm run typecheck && pnpm run lint && pnpm test` (server needs local Supabase, seeded);
  plus `pnpm run check:dto-parity` at the root after Task 1. Format inside the package with its own Prettier.
- Bump: `pnpm run change` with `--server minor --client minor`.

## Review Focus

1. A deep link (`/admin/audit?entityType=feature_flag`) on a session without the second factor shows the code
   prompt, then that section with its query intact, not the hub. Test in Task 3.
2. The second factor lapses mid-session: a section's read answers `MFA_REQUIRED`, and the shell shows the code prompt
   instead of a blank section. Test in Task 3.
3. An audit change whose values are objects, arrays, `null` or long strings renders readably and wraps at 360px. Test
   in Task 8.
4. The hub's complaints read fails or is slow: the section list still renders and navigates; only the count is
   missing. Test in Task 4.
5. Another admin saved a different settings group meanwhile: saving this group sends only its keys and the form shows
   the values the server returned. Test in Task 5.

---

### Task 1: `actorName` on the admin audit read (server; main agent)

**Files:**

- Modify: `server/src/types/api.ts` (after `AuditEntryDto`, line ~743), `server/src/utils/serializers.ts:578`,
  `server/src/services/audit.service.ts`, `server/src/controllers/admin.controller.ts:44-50`,
  `client/src/types/api.ts:839-859`, `docs/API.md` (`GET /admin/audit`)
- Test: `server/test/api/audit-read.test.ts`

**Interfaces:**

- Produces (server and client, same names for the parity check):
  `interface AdminAuditEntryDto extends AuditEntryDto { actorName: string | null }`,
  `interface AdminAuditPageDto { entries: AdminAuditEntryDto[]; nextCursor: number | null }`; client
  `AdminAuditEntry` / `AdminAuditPage` with the same shape.
- `actorNames(ids: string[]): Promise<Map<string, string>>` in `audit.service.ts`: one `profiles` select
  `.in('id', unique ids)`; empty input returns an empty map without a query. (`audit_log.actor_id` has no foreign key,
  so no embed.)
- `toAuditEntryDto` is unchanged; the store route (`admin.controller.ts:72`) keeps `AuditPageDto` with no names.

- [ ] **Step 1: Write the failing tests** in `audit-read.test.ts`:
      `it('names the actor of a USER row and gives null for a system row')`: after a known admin's change,
      `entries.find(e => e.actorId === admin.id).actorName === admin's profile name`;
      a row with `actorId === null` has `actorName === null`.
      `it('flipping a flag writes the audit row the viewer reads, with the admin named')`: `PATCH /api/admin/flags/:key`,
      then `GET /api/admin/audit?entityType=feature_flag` has that key's newest row with the admin's `actorName`.
      In `store-audit.test.ts`: `it('store audit entries carry no actorName')`: `'actorName' in entry` is false.
- [ ] **Step 2: Run** `cd server && pnpm vitest run test/api/audit-read.test.ts test/api/store-audit.test.ts`.
      Expected: the new cases FAIL (`actorName` undefined).
- [ ] **Step 3: Implement** the DTOs, `actorNames`, and the admin controller mapping
      `entries: rows.map(r => ({ ...toAuditEntryDto(r), actorName: names.get(r.actor_id ?? '') ?? null }))`; client types;
      `docs/API.md` row and section say `AdminAuditPageDto` and why the store read has no names.
- [ ] **Step 4: Run** the same tests, then `pnpm run typecheck && pnpm run lint` in `server/` and
      `pnpm run check:dto-parity` at the root. Expected: PASS.

### Task 2: Shared atoms `NavRow` and `Pill`

**Files:**

- Create: `client/src/components/NavRow.tsx`, `client/src/components/Pill.tsx`,
  `client/src/components/NavRow.test.tsx`
- Modify: `client/src/pages/Profile.tsx:367-390` (use `NavRow`, delete `ProfileRow`), `docs/COMPONENTS.md`

**Interfaces:**

- `NavRow({ to, icon, label, hint?, count?, className? }: { to: string; icon: ReactNode; label: string; hint?: string;
count?: string; className?: string })`: `ProfileRow`'s markup (h-16 row, icon disc, chevron); `hint` a muted
  caption under the label (the row grows to fit); `count` a brand-tinted badge before the chevron. It renders a
  `NavLink`, so `aria-current="page"` is set on the active route (the rail uses it).
- `Pill({ tone, children, className? }: { tone: 'success' | 'warning' | 'danger' | 'neutral' | 'brand'; children:
ReactNode; className?: string })`: the tinted pill of `HandledComplaints.tsx:59` (`rounded-full px-2.5 py-1 text-xs
font-semibold`) with one token pair per tone. `export type PillTone` is that tone union; Tasks 6 and 7 import it.

- [ ] **Step 1:** Run `reuse-scout` for "a tinted status pill with free tones" and "a link row with icon, hint, count".
      Expected: EXTEND/NO MATCH confirming the two above (`StatusBadge` is order-status only). If it says REUSE, use
      that instead and adjust later tasks' names.
- [ ] **Step 2: Write the failing tests:** `NavRow` renders `hint` and `count`, links to `to`, and has
      `aria-current="page"` under a `MemoryRouter` at `to`; the Profile tests still pass.
- [ ] **Step 3: Run** `cd client && pnpm vitest run src/components/NavRow.test.tsx`. Expected: FAIL (no module).
- [ ] **Step 4: Implement** both atoms; switch Profile to `NavRow`; catalog both in `docs/COMPONENTS.md`.
- [ ] **Step 5: Run** `pnpm vitest run src/components src/pages/Profile.test.tsx`. Expected: PASS.

### Task 3: Registry, shell, gate and routes (sections moved in unchanged)

**Files:**

- Create: `client/src/features/admin/adminRules.ts`, `client/src/features/admin/adminRules.test.ts`,
  `client/src/features/admin/AdminGate.tsx` (context), `client/src/pages/admin/` with one file per section page:
  `AdminHub.tsx`, `AdminComplaints.tsx`, `AdminRestaurants.tsx`, `AdminWhatsApp.tsx`, `AdminFlags.tsx`,
  `AdminNotices.tsx`, `AdminSettings.tsx` (holds the current `SettingsForm` until Task 5), `AdminAudit.tsx`
  (an `EmptyState` placeholder until Task 8)
- Modify: `client/src/pages/Admin.tsx` (becomes the shell), `client/src/App.tsx:67,140,224-230`,
  `client/src/appShell.ts:119-127`, `client/src/pages/Admin.test.tsx`, `client/e2e/hosts.spec.ts` if it asserts the
  admin page's content
- Test: `adminRules.test.ts`, `Admin.test.tsx`, `client/src/appShell.test.ts` if present (else add the cases to
  `Admin.test.tsx`)

**Interfaces:**

- `type AdminGroup = 'needs-you' | 'restaurants' | 'platform' | 'activity'`;
  `ADMIN_GROUPS: { id: AdminGroup; label: string }[]` in order Needs you, Restaurants, Platform, Activity.
- `ADMIN_SECTIONS: readonly { path: 'complaints' | 'restaurants' | 'whatsapp' | 'flags' | 'notices' | 'settings' |
'audit'; label: string; icon: LucideIcon; group: AdminGroup; hint: string }[]` with the spec's table (labels
  Complaints, Restaurants, WhatsApp numbers, Feature switches, Platform notices, Site settings, Audit log).
- `adminSectionOf(pathname: string): AdminSection | null`.
- `AdminGate` context: `useAdminGate(): { recheck: () => void }`; a section whose read errors with `MFA_REQUIRED`
  calls `recheck()` (the shell retries the settings read and shows `SecondFactor`).
- `AdminNav({ variant }: { variant: 'hub' | 'rail' })`: the grouped `NavRow` list; groups with no section are left
  out. `counts?: Partial<Record<AdminSection['path'], string>>` and `hints` come from props (Task 4 fills them).
- Routes under `<Route path="/admin/*">`: index → `AdminHub` on a phone; at `lg` the shell shows the rail plus the
  Complaints section for the index route; each section `lazy()`; `settings/:group` reserved for Task 5; unknown →
  `NotFoundPage`.
- `App.tsx`: the outer `PageBoundary` keys on `adminSectionOf(pathname) !== null || pathname === '/admin' ? '/admin'
: pathname`; the shell wraps its `<Routes>` in `PageBoundary key={pathname}`.
- `appShell.ts`: `/admin` title "Admin", `width: 'wide'`; one entry per section built from `ADMIN_SECTIONS`
  (`title` and top bar = label, `backTo: '/admin'`), and `/admin/settings/:group` (back to `/admin/settings`).

- [ ] **Step 1: Write the failing tests.**
      `adminRules.test.ts`: every section's `group` is in `ADMIN_GROUPS`; paths are unique; `adminSectionOf('/admin/flags')`
      is the flags entry and `adminSectionOf('/admin/nope')` is null.
      `Admin.test.tsx` (rewrite the layout cases, keep the settings cases for Task 5 to move):
      `it('lists the sections by group on the hub')`; `it('asks for the second factor on a deep link, then opens that
section with its query')` (start at `/admin/audit?entityType=feature_flag`); `it('shows the code prompt when a
section read answers MFA_REQUIRED mid-session')`; `it('reads site settings once across section switches')` (count
      `fetchSiteSettings` calls while navigating hub → flags → notices); `it('gives a non-admin the not-found page at /admin/flags')`; `it('answers an unknown section with the
not-found page')`; `it('sets the top bar title and back target per section')`.
- [ ] **Step 2: Run** `cd client && pnpm vitest run src/features/admin/adminRules.test.ts src/pages/Admin.test.tsx`.
      Expected: FAIL.
- [ ] **Step 3: Implement** the registry, gate context, shell, routes, boundary key and shell entries. Each section
      page renders today's component without its outer `Card` heading (the top bar carries the title). Drop the
      seven `verifiedAt` keys. `StagingTeam` renders at the foot of `AdminRestaurants`, keeping `onOwnerChanged` →
      the Restaurants list's `reloadSignal`. `FeatureSwitches`' `return null` on `MFA_REQUIRED` becomes `recheck()`.
- [ ] **Step 4: Run** the tests above, the whole client suite, and `pnpm run build`; check `dist` has a separate
      chunk per section page (`ls dist/assets | grep -i admin`). Expected: PASS, seven-plus admin chunks, the entry
      chunk within `perf-budget.json`.

### Task 4: The hub's complaints count and the Complaints section

**Files:**

- Create: `client/src/features/admin/complaintsSummary.ts` (+ `.test.ts`)
- Modify: `client/src/features/complaints/HandledComplaints.tsx:139-187` (optional `openCount`),
  `client/src/features/admin/EscalatedComplaints.tsx` (no outer card; delete if `AdminComplaints` absorbs it),
  `client/src/pages/admin/AdminHub.tsx`, `client/src/pages/admin/AdminComplaints.tsx`

**Interfaces:**

- `complaintsSummary(open: HandledComplaint[], pageMax: number, now: number): { count: string; hint: string } | null`:
  null when `open` is empty; `count` is `"200+"` when `open.length >= pageMax` else the length; `hint` is
  `"Oldest waiting {h} h"` from the minimum `createdAt` (the list orders by status first). `pageMax` is the server's
  `COMPLAINT_LIST_MAX` (200, `complaint.service.ts:29`, not exported to the client today): add a client copy with a
  parity test, per `docs/CONFIGURATION.md`.
- `HandledComplaints` gains `openCount?: number`: the Open button reads "Open (3)" when given. Manage passes none.

- [ ] **Step 1: Write the failing tests:** `complaintsSummary` returns null for `[]`, "200+" at `pageMax`, and the
      oldest by `createdAt` when the list is not in age order. Hub: `it('keeps the section list usable when the
complaints read fails')` (rejected `fetchEscalatedComplaints`: every row still links, no count shown); `it('shows
the open count and the oldest wait on the Complaints row')`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the rule, the hub's read (`useEscalatedComplaints('open')`), the `openCount` prop and
      the section without the card-in-card.
- [ ] **Step 4: Run** them plus `src/features/complaints`. Expected: PASS.

### Task 5: Site settings in groups

**Files:**

- Modify: `client/src/features/admin/settingsRules.ts` (a `group` per field, `SETTING_GROUPS`, `groupSummary`),
  `client/src/pages/admin/AdminSettings.tsx` (group list + per-group form), `client/src/pages/Admin.test.tsx` (move
  the settings cases into `client/src/pages/admin/AdminSettings.test.tsx`)
- Test: `client/src/features/admin/settingsRules.test.ts`, `AdminSettings.test.tsx`

**Interfaces:**

- `type SettingGroup = 'ordering' | 'cancellation' | 'complaints' | 'banner' | 'whatsapp' | 'legal' | 'app-health'`;
  `SETTING_GROUPS: { id: SettingGroup; label: string }[]` with the spec's names and order, and the spec's field table
  as each field's `group`.
- `groupKeys(group: SettingGroup): SettingKey[]`; `groupSummary(group, settings: SiteSettings): string` (the first
  two or three values, e.g. "Free cancel 5 min · fee 0%").
- `SettingsForm` gains `keys: SettingKey[]`; validation, `changedSettings` and the PATCH cover only `keys`.
- `RISKY_SETTINGS: SettingKey[] = ['maxCancellationFeePercent', 'defaultCommissionBps', 'minClientVersion']`; a save
  that changes any of them opens `ConfirmSheet` listing each "label: old → new" first.
- Routes: `/admin/settings` (the group list as `NavRow`s with `groupSummary` hints), `/admin/settings/:group`
  (unknown group → not found). `appShell.ts` gets an entry for `/admin/settings/:group` (title "Site settings", back
  to `/admin/settings`), built with the existing `admin(title, backTo)` helper.

- [ ] **Step 1: Write the failing tests:** `it('puts every setting key in exactly one group')` (union of `groupKeys`
      equals `SETTING_KEYS`, no duplicates); `it('sends only the group's keys')`; `it('shows the values the server
returned after a save')` (the response carries another group's changed value; the form shows its own fields from
      the response); `it('asks before saving the commission, with old and new values')`; the moved cases (focus on
      "Saved", Save disabled until a change, malformed version rejected, API error shown).
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** groups, routes and the confirm; keep the `useLayoutEffect` focus on "Saved".
- [ ] **Step 4: Run** them. Expected: PASS.

### Task 6: Restaurants and WhatsApp numbers

**Files:**

- Modify: `client/src/features/admin/Restaurants.tsx`, `client/src/features/admin/StoreWhatsApp.tsx`,
  `client/src/pages/admin/AdminRestaurants.tsx`, `client/src/pages/admin/AdminWhatsApp.tsx`
- Create: `client/src/features/admin/adminStatus.ts` (+ `.test.ts`)
- Test: `Restaurants.test.tsx`, `StoreWhatsApp.test.tsx`

**Interfaces:**

- `brandStatus(brand: AdminBrand, now: number): { label: 'Owner' | 'Invite open' | 'Invite expired' | 'No owner';
tone: PillTone; needsAction: boolean }`: owner → Owner/success; invite with `expiresAt > now` → Invite open/brand;
  expired invite → Invite expired/warning, `needsAction`; neither → No owner/danger, `needsAction`. The list sorts
  `needsAction` first, then by name.
- `whatsAppTone(status: StoreWhatsApp['status']): PillTone` (OFF neutral, PENDING warning, LIVE success); labels Off,
  Waiting for Meta, Live; PENDING rows first.
- Both sections drop their outer `Card` and its `h2` (the top bar already carries the section's name); a
  description line, if any, stays as plain muted text.
- Restaurants: the create form sits behind a "New restaurant" button (open state like `BrandRow`'s); revoke's
  `ConfirmSheet` and the one-link lock stay.
- WhatsApp: editing opens a `Sheet` with the existing fields; choosing Live opens a `ConfirmSheet` ("Customers will
  see Get updates on WhatsApp, and each message counts against the monthly cap") before the PATCH. A line shows
  `whatsappMonthlyTemplateCap` from `useSiteSettings` with a link to `/admin/settings/whatsapp`.

- [ ] **Step 1: Write the failing tests:** `brandStatus` for all four cases, including an invite expiring exactly
      at `now` (expired); the list puts an expired-invite brand above an owned one; the create form is hidden until
      "New restaurant"; WhatsApp Live asks first and Cancel sends nothing; PENDING sorts first.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm vitest run src/features/admin`. Expected: PASS.

### Task 7: Feature switches and Platform notices

**Files:**

- Modify: `client/src/features/admin/FeatureSwitches.tsx`, `client/src/features/admin/flagRules.ts`,
  `client/src/features/admin/PlatformNotices.tsx`
- Test: `FeatureSwitches.test.tsx`, `PlatformNotices.test.tsx`, `flagRules` cases

**Interfaces:**

- Both sections drop their outer `Card` and its `h2` (the top bar already carries the section's name).
- `flagSummary(flags: FeatureFlag[]): string` ("6 on · 2 off"); `sortFlags(flags)`: `rules === null` first (shown in
  the warning tone with `flagLimit`'s text), then by name.
- `noticeState(notice: Announcement, now: number): 'live' | 'scheduled'` (`startsAt <= now` is live) with a `Pill`
  (success / neutral); live first, then by `startsAt`.

- [ ] **Step 1: Write the failing tests:** the summary counts; a damaged flag sorts first; the confirm before turning
      off and its focus rule still pass; a notice starting in the future reads Scheduled and sorts after a live one;
      `dropPersisted('stores')` still runs after a write.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them. Expected: PASS.

### Task 8: The Audit viewer

**Files:**

- Create: `client/src/features/admin/auditRules.ts` (+ `.test.ts`), `client/src/features/admin/AuditLog.tsx`
  (+ `.test.tsx`)
- Modify: `client/src/services/admin.ts` (`fetchAdminAudit`), `client/src/pages/admin/AdminAudit.tsx`

**Interfaces:**

- `fetchAdminAudit(query: { entityType?: string; entityId?: string; actorId?: string; from?: string; to?: string;
before?: number }): Promise<AdminAuditPage>` → `GET /admin/audit` with those as query params.
- `AUDIT_ENTITY_TYPES` on the client mirrors the server's list (`server/src/schemas/admin.schema.ts:79`) with a parity
  test (as other mirrored constants do, `docs/CONFIGURATION.md`).
- `formatAuditValue(value: unknown): string`: `null` → "empty", strings as is, numbers and booleans as text,
  arrays and objects as compact JSON; anything over 120 characters cut with "…" (the full value in a `title`).
- `changeLines(changes: AdminAuditEntry['changes']): { field: string; from: string; to: string }[]`.
- Filters live in the URL query (`useSearchParams`): `entityType`, `entityId`, `actorId`, `from`, `to`. A row's
  "Only this" sets `entityType` + `entityId`; its actor link sets `actorId`. "Load more" appends the next page
  (`before = nextCursor`); changing a filter starts over. Rows show action, `actorName ?? actorType`, `TimeText`, and
  the first three change lines with "Show all N".

- [ ] **Step 1: Write the failing tests:** `formatAuditValue` for `null`, an object, an array, a 200-character string;
      `changeLines` for `null` changes; the viewer reads `entityType` from the URL on first load; "Load more" sends
      `before` and appends; changing the filter clears the list; a row with five changes shows three and "Show all 5";
      a long unbroken value wraps (`wrap-anywhere` / `break-words` class present).
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement**, with `Skeleton`, `EmptyState` ("Nothing recorded for these filters") and `ErrorState`
      with retry.
- [ ] **Step 4: Run** them. Expected: PASS.

### Task 9: Docs, e2e, bump and the gates (main agent)

**Files:**

- Modify: `docs/FRONTEND_STRUCTURE.md` (the console, its routes and files), `docs/PERMISSIONS.md` (route matrix:
  every `/admin/*` route is ADMIN + aal2), `plans/P7_INSIGHTS_AND_ENGAGEMENT.md` PR 18 (points at the design;
  the typed-word confirm moves to PR 19), `client/e2e/` (an admin smoke: hub → a section → back, at 390px),
  `.changes/` via `pnpm run change`

- [ ] **Step 1:** Add the e2e case and run `cd client && pnpm run e2e:chromium`. Expected: PASS.
- [ ] **Step 2:** Update the docs and the P7 plan; `pnpm run change -- --server minor --client minor "Add the admin console"`.
- [ ] **Step 3:** Full gates: `client/` and `server/` `pnpm run typecheck && pnpm run lint && pnpm test`; root
      `pnpm run format:check && pnpm test`; `pnpm run check:dto-parity`; `pnpm run check:durations`; `pnpm run check:bundle` (after `cd client && pnpm run build`). Expected: all green.
- [ ] **Step 4:** Visual gate: Playwright at 390px (Slow 4G, 4× CPU) and 1280px on the hub, every section, a
      settings group and the audit viewer with a long change value. No horizontal overflow; rows ≥ 44px.
- [ ] **Step 5:** `/post-change`, then commit, push and open the PR (CodeRabbit budget, workflow.md §21).
