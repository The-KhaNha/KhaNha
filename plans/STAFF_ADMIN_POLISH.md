# Staff and admin polish (4 December 2026)

One PR into `dev` from `feat/staff-admin-shell-polish`. Nine fixes from the owner's walk-through of the staff and
admin hosts, plus a custom dropdown and a UI/UX pass on the screens touched. Work is split into lanes that own
disjoint files, so they can be built in parallel in one working tree.

## Decisions

- **Section, not route, picks the chrome.** A page belongs to a section (`customer`, `staff`, `admin`): the host's
  when the three hosts are set (`lib/hosts.ts`), otherwise the path's (`sectionOfPath`). A shared path (`/profile`,
  `/login`, `/register`, `/notifications` when reached from staff or admin) takes the last section visited in this tab
  (sessionStorage), defaulting to `customer`.
- **Customer section**: unchanged (Home / Orders / Profile tabs, cart button, cart bar).
- **Staff section**: no cart button and no cart bar anywhere. The top bar's right slot is a Profile icon button. The
  bottom nav is Home (`/staff`) / Orders (the current or last-visited store's board) / Manage (only when the account
  may manage that store, `shellTabs` includes `manage`). The board itself (`/staff/:slug`) stays full screen.
- **Admin section**: no cart, no Orders. The top bar's right slot is the Profile button; no bottom nav (one page).
- **Back** goes back in history when the app has history in this tab (`history.state.idx > 0`), otherwise to the
  route's `backTo`.
- **Pickup**: the order's token is a random 3-digit number, unique per store and business day (4 digits once a
  store passes 900 orders in a day). The 6-digit code and the QR stay in the code base and are only issued where the
  store's `pickup_qr` flag is on (off by default), so staff collect with one tap and the customer says the number.

## Lane A: shell and navigation (items 2, 3, 5, 6, 7)

Files: `client/src/appShell.ts`, `client/src/App.tsx`, `client/src/lib/hosts.ts`, `client/src/components/BottomNav.tsx`,
`client/src/components/TopBar.tsx`, `client/src/pages/Profile.tsx`, `client/src/pages/Manage.tsx` and their tests;
`docs/FRONTEND_STRUCTURE.md` (shell section), `docs/COMPONENTS.md` (BottomNav, TopBar entries only).

1. `lib/hosts.ts`: export `currentSection(pathname, place, hosts)` per the decision above (remember the last
   non-shared section in sessionStorage; classify the key in `lib/storageKeys.test.ts`). Unit tests for host mode,
   path mode and the shared-path fallback.
2. `App.tsx` / `appShell.ts`: cart button and cart bar only in the customer section; Profile icon button in the right
   slot elsewhere; `BottomNav` takes the section and renders the staff tabs (Home / Orders / Manage-if-allowed) or
   none for admin. No link in the staff or admin section may point at a customer path (`/orders`, `/`, `/cart`):
   on the hosts that is a jump to the customer site.
3. `Profile.tsx`: hide "Order history" outside the customer section (item 2).
4. `Manage.tsx` (`/staff` home, item 3): each store is a card with large tiles (≥ 96px tall, icon + label, 2 columns
   at 360px) for each of its shell tabs: Orders (the board) and Manage. No auto-redirect when there is one store (the
   Home tab must show the home). Keep the owner's "Open a branch".
5. `TopBar.tsx`: the back arrow is a button that calls `navigate(-1)` when `window.history.state?.idx > 0`, else
   navigates to `backTo` (item 5). Test both paths.

## Lane B: store photo (item 1)

Files: `server/src/schemas/store.schema.ts` (profile schema), the store profile service and its test, `photoRow`
moved out of `server/src/services/menu.service.ts` into a shared spot both use, `client/src/services/manageStores.ts`,
`client/src/pages/ManageProfile.tsx`, a `PhotoField` extracted from `client/src/features/manage/ItemEditor.tsx` and
used by both; `docs/API.md`, `docs/COMPONENTS.md` (PhotoField entry only).

`PATCH /stores/:id/profile` accepts `imageUploadId` (uuid, null removes, absent keeps), resolved like a menu item's
photo; the store's `image_url` is the processed upload. The Manage profile tab gets a photo field.

## Lane C: dropdowns and hours (item 9, custom dropdowns)

Files: new `client/src/components/Select.tsx` (+ test), `client/src/features/manage/WeekGrid.tsx`,
`client/src/features/manage/ExceptionList.tsx`, `client/src/features/manage/hoursRules.ts` (+ test),
`client/src/features/manage/StaffShellNav.tsx`, `client/src/pages/ManageTeam.tsx`; `docs/COMPONENTS.md` (Select entry
only).

1. `Select`: a button that opens a styled listbox (tokens only), with option groups, keyboard support (arrows,
   Home/End, Enter/Space, Escape returns focus, type-ahead by first letter), outside click closes, flips up when there
   is no room below, `aria-haspopup="listbox"`, `aria-expanded`, `aria-activedescendant`. Replaces every native
   `<select>`.
2. Hours: time fields become a `Select` of 15-minute steps (an off-step saved value stays selectable); a day row fits
   at 320px with no horizontal overflow. Buttons: "Add time slot" and "Copy this time to other days", which opens a
   sheet with a checkbox per other day (all ticked) and a Copy button (`copyDayTo(week, from, days)` in hoursRules).

## Lane D: notification switch (item 4)

Files: `client/src/features/orders/useOrderAlert.ts`, `client/src/features/orders/StaffHeader.tsx`,
`client/src/features/notifications/PushSwitch.tsx`, `usePush.ts` and their tests, `lib/storageKeys.test.ts`.

The board's sound switch is remembered per device (localStorage, a device preference kept through sign-out); after a
reload the audio starts on the first tap anywhere. The push switch is checked for the same complaint (a reload, a
sign-in) and fixed if it loses its state.

## Lane E: pickup token (item 8), main agent

A migration replacing `next_pickup_token` (random 3 digits, unique per store and day, the counter upsert kept as the
lock); the pickup code and QR issued only where `pickup_qr` is on for the store; customer copy says the number;
`docs/SCHEMA.md`, `docs/API.md`.

## Done

The §13 gate in `client/` and `server/`, the visual gate at 390px throttled and 1280px on the staff host, Profile, the
hours tab and a dropdown, then the PR into `dev`.
