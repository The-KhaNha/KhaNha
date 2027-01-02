# ADR-014: Restaurant discovery is ranked on the device, and a customer's location never leaves it

## Status

Accepted

## Date

2027-01-01

## Context

P12 gives the home page a search, a "Near you" list and each account's "My restaurants"
([plans/P12_DISCOVERY.md](../../plans/P12_DISCOVERY.md)). Ranking by distance needs where the customer is. Sent to the
server, a position would be personal data in a request (logs, proxies, the read cache's key) and would split the one
public, cached, persisted store list into one answer per person (CLAUDE.md §2c). The list is small: at most
`STORE_LIST_MAX` (200) rows, about 8 KB gzipped for twenty.

## Decision

- The store list stays one public read. The server adds what ranking needs to every row (`tags`, a `location` to four
  decimals, a `popularity` bucket 0–3) and never takes a position or a search text: discovery asks for the whole list
  (the existing `?area=` filter is not used for it).
- The device searches (`searchStores`) and ranks (`rankStores`: distance, stars and the bucket, weighted by site
  settings) the list it already holds. Search sends no request and works offline on the saved copy.
- The customer's position for Near you is asked for only on a tap ("Use my location"), held in memory for the visit (`positionStore`, no
  `persist`), and is in no request, no log line and no storage key. An e2e case checks every request's URL, headers
  and body, and both storages, for its digits (`client/e2e/stores.spec.ts`).
- My restaurants is read per person (`GET /api/me/favourite-stores`, `private, no-store`) as store ids only; the
  cards come from the public list.
- A café's own location is different: its owner or manager enters it in Manage → Profile (typed, or read from their
  device on a tap), it is sent to the server and stored on the store (five decimals; four in the public list). This
  decision is about the customer's position only.

## Consequences

- No server-side personalisation: the server cannot order the list for a person, and never learns where anyone is.
- The payload budget is the trigger for server-side search (`pg_trgm`, a geo index, `?q=&near=`): the test in
  `server/test/api/store-discovery.test.ts`, or the `Store list truncated` warning. A `near` parameter would change
  the promise above, so that step starts with a new decision, not a PR.
- A café's location is public to four decimals (about 11 m), entered by its owner or manager.
