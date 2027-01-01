# KhaNha roadmap

From the single-store V0 to a multi-store, multi-branch pickup platform with real escrowed payments, restaurant and
platform dashboards, background jobs and production hosting on AWS. This file is the plan for every item in the
product roadmap (`Roadmap.pdf`, 33 items), plus two added on 2026-11-01, one on 2026-11-18 and seven on 2026-12-14. It covers the target design (HLD), the detailed design of each feature
(LLD) and the build order as small, verifiable steps.

> **Status: partly built** (25 December 2026; production runs client 0.10.0 and server 0.11.0, released that day, #373). [Where each phase stands](#where-each-phase-stands) says which phases
> are done; anything described as _target_ in a phase that is not done does not exist yet. [`docs/`](../docs/)
> describes the app as it is today, and when the two disagree the code wins (CLAUDE.md). When a phase ships, its
> owning docs (CLAUDE.md §6) become the source of truth for it, its plan file is deleted, and this file keeps the
> done mark, what the phase left for a later one, and the links.
>
> **Companion:** [PAYMENT_OPTIONS.md](PAYMENT_OPTIONS.md) is the payment research record: provider rankings, fee
> models, the model A vs B requirements and trade-offs, the fallback ladder and the switching options.

Roadmap items are cited as **R1**–**R33** in the PDF's order, with sub-items such as **R4.1** and **R11.2**; **R34** and
**R35** were added on 2026-11-01, **R36** on 2026-11-18 and **R37**–**R43** on 2026-12-14; they are not in the PDF. Phases are **P0**–**P14** and steps are numbered like **P5.3**. [Traceability](#traceability) maps every item to the steps that
deliver it.

## Contents

- [How to use this roadmap](#how-to-use-this-roadmap)
- [Where we start](#where-we-start)
- [Traceability](#traceability)
- [Phases and milestones](#phases-and-milestones) ([where each phase stands](#where-each-phase-stands))
- [Design principles](#design-principles)
- [Target architecture (HLD)](#target-architecture-hld)
- [P0 — Foundations and guardrails](#p0--foundations-and-guardrails)
- [P1 — Platform core](#p1--platform-core)
- [P2 — Multi-store and multi-branch](#p2--multi-store-and-multi-branch)
- [P3 — Catalog, menu management and media](#p3--catalog-menu-management-and-media)
- [P4 — Payment aggregator research and selection](#p4--payment-aggregator-research-and-selection)
- [P5 — Payments, escrow and refunds](#p5--payments-escrow-and-refunds)
- [P6 — Order experience](#p6--order-experience)
- [P7 — Insights and engagement](#p7--insights-and-engagement)
- [P8 — Infrastructure and delivery](#p8--infrastructure-and-delivery)
- [P14 — Internationalisation: Hindi first](#p14--internationalisation-hindi-first) (runs between P8 and P9)
- [P9 — Pilot readiness and launch](#p9--pilot-readiness-and-launch)
- [P10 — Scale after the pilot](#p10--scale-after-the-pilot)
- [P11 — In-restaurant QR ordering and dine-in](#p11--in-restaurant-qr-ordering-and-dine-in)
- [P12 — Restaurant discovery and My restaurants](#p12--restaurant-discovery-and-my-restaurants)
- [P13 — State machine audit](#p13--state-machine-audit)
- [P15 — Account verification, recovery and Google sign-in](#p15--account-verification-recovery-and-google-sign-in)
- [P16 — WhatsApp: shared number and chat page](#p16--whatsapp-shared-number-and-chat-page)
- [Testing strategy](#testing-strategy)
- [Docs and rule changes](#docs-and-rule-changes)
- [Risks](#risks)
- [Decisions needed](#decisions-needed)
- Appendices: [A1 Hardcoded values](#a1-hardcoded-values-inventory) ·
  [A2 Settings registry](#a2-settings-registry) · [A3 Error codes](#a3-new-error-codes) ·
  [A4 Endpoints](#a4-endpoint-inventory) · [A5 Domain events](#a5-domain-events) · [A6 Glossary](#a6-glossary)

## How to use this roadmap

- **Order.** Phases run in dependency order (see [Phases and milestones](#phases-and-milestones)). Two phases are
  parallel tracks:
  - **P4** (payment aggregator research) starts **now**, in parallel with P0: its sales, CA and lawyer questions,
    the KYC policy pages have no code dependency and are the longest lead items in the
    plan. Only the sandbox spike (P4.6) waits for the P5.1 port shape. P4 must finish before P5.
  - **P8** (infrastructure) builds production only, before the pilot. P5's webhook work tests against a tunnel to a
    local stack or an AWS staging brought forward; the P5 plan chooses (D12 in the P8 plan). Amended on 17 November
    2026: the AWS staging is brought forward, built once P8's PRs 02, 04, 05 and 07 are applied, so sandbox webhooks
    are tested there with no tunnel (D8 and D12 in the P8 plan).

  **P11** and **P12** were added after the pilot plan, so they sit at the end, but they need only P6 (P11) and P2 plus
  P7 (P12); either can start once those ship.

  **P13** is a clean-up to remember, not a feature phase: it runs once when P8 merges and again after the last
  phase.

  **P14** (internationalisation, Hindi first) was added on 18 November 2026 and runs **between P8 and P9**: after
  the screens of P2–P7 have settled, and before the pilot is tested and launched. Its number is the next free one,
  not its place in the order. It is client-only. From P14.1 on, every phase writes its client copy in both languages.

  Within a phase the steps are in build order, and each one is sized to be roughly one pull request.

- **Each step** says what to build and where it lives, plus its migration, API change, UI, tests and the docs to
  update. It ends with a "Done when" check.
- **The execution loop** for every step reuses the project's own workflow (CLAUDE.md §15–§17):
  1. Run `/before-write <intent>` (reuse-scout + schema-guard) before any new table, column, endpoint, component,
     hook or service, and record the verdict in the PR.
  2. Follow the `/db-migration` and `/new-endpoint` recipes for schema and endpoint work.
  3. Write the failing test first for business rules: state machines, money and stock.
  4. Run the gate, `npm run typecheck && npm run lint && npm test`, in every touched package.
  5. Run `/post-change` for major changes; every product step here is one.
  6. Record a version intent ([P0.3](#p03-semantic-versioning-with-change-intents)) and update the owning docs in
     the same change (CLAUDE.md §6).
- **Branches.** Feature branches → PR into `dev` (CI required; staging is the Supabase staging project, nothing deploys from `dev` until the AWS staging exists, which is brought forward, P8.5) → a release PR into `main`
  (production, merged by the user) → a back-merge PR into `dev`. Hotfixes branch off `main`. Details in
  [P0.2](#p02-continuous-integration), [P0.3](#p03-semantic-versioning-with-change-intents) and
  [P8.5](#p85-continuous-deployment).
- **Production is never touched by an agent** (CLAUDE.md §2). The user runs every step tagged **(user)**:
  production migrations, production seeds, live payment keys and DNS.
- **Backward compatibility** with the deployed client holds on every step (CLAUDE.md §2): add fields, and never rename
  or remove anything the client reads. The rare breaking moment goes through the client-version gate from
  [P0.7](#p07-health-readiness-and-client-version).
- **Numbers** in this file (timeouts, windows, limits, weights) are proposed defaults. Each one becomes a setting (see
  [A2](#a2-settings-registry)), not a constant ([R3](#p04-configuration-registry-and-no-hardcoding)).
- **Sizes** are rough guides for a team of two or three: **S** under a week, **M** 1–2 weeks, **L** 2–4 weeks,
  **XL** more than 4 weeks. Dates are for the team to set.

## Where we start

What V0 does today, with the file that proves it, and which roadmap items change it.

| Area                 | Today (V0)                                                                                                                                                                                                   | Roadmap           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- |
| Stores               | One `stores` row, read with `limit(1)` (`server/src/services/store.service.ts`); `GET /api/store` and `GET /api/menu` assume it                                                                              | R1                |
| Payment              | `simulatePayment()` returns `PAID` synchronously before `place_order` runs (`server/src/services/payment.service.ts`)                                                                                        | R2, R4, R5        |
| Order lifecycle      | `PLACED → PREPARING → READY → COLLECTED`, with `CANCELLED` from `PLACED`/`PREPARING` (`ALLOWED_TRANSITIONS` in `order.service.ts`); stock is taken and restored inside `place_order` / `update_order_status` | R4, R5, R12, R15  |
| Order snapshots      | `order_items` snapshots `name` and `unit_price`, but the line photo and the store name are live joins (`selectOrders()` in `utils/serializers.ts`)                                                           | R23               |
| Roles                | `profiles.role` is `CUSTOMER`, `STAFF` or `ADMIN` and applies site-wide: staff see every order, and admins edit `site_settings`                                                                              | R11, R14          |
| Settings             | `site_settings`: a singleton holding two list limits                                                                                                                                                         | R3, R14           |
| Constants            | About 20 business values live in code (full list in [A1](#a1-hardcoded-values-inventory))                                                                                                                    | R3                |
| Background work      | None; everything happens inside the request                                                                                                                                                                  | R28, R29          |
| Logging              | pino with request ids, redaction and one log per failure (`docs/LOGGING.md`)                                                                                                                                 | R6, R27           |
| Tests                | Vitest + Supertest against local Supabase, with the edge-case matrix (`docs/TESTING.md`); no CI                                                                                                              | R9, R19, R32      |
| Versioning           | Both packages are at `0.1.0` and have never been bumped                                                                                                                                                      | R8                |
| Hosting              | None beyond the Supabase projects; Docker and nginx are only a note in `docs/DEPLOYMENT.md`                                                                                                                  | R16–R18, R20, R21 |
| Images               | The media store: worker-made 400w and 900w WebP variants served at `/media/` (the seed photos live in `server/scripts/seed-photos`)                                                                          | R17               |
| Live updates         | Polling (4 s order, 8 s list, 4 s staff) with ETag 304s                                                                                                                                                      | R13               |
| Abuse protection     | None in the API (Supabase Auth rate-limits its own endpoints)                                                                                                                                                | R33               |
| Hours and wait time  | A single `stores.is_open` switch, and `estimated_ready_at = now() + prep_time_max_minutes`                                                                                                                   | R25, R26, R31     |
| Pickup               | The global `order_number` identity (from 1001), read out at the counter                                                                                                                                      | R15               |
| Insight & engagement | No analytics, feedback, recommendations or costs                                                                                                                                                             | R7, R10, R22, R30 |

What we keep, because later phases lean on it:

- **Correctness lives in the database.** Stock races are settled by conditional updates inside one SQL function per
  transition, and expected failures come back as `P0001` with the API code as the message (`raisedByDatabase`).
  Every new state machine follows the same pattern.
- **Locked-down data.** RLS is on with no policies, the publishable key can touch nothing, and the API scopes every
  query. Multi-tenancy builds on this model rather than replacing it.
- **One error envelope** (`{ error: { code, message, details? } }`), with messages that are safe to show.
- **Mobile-first budgets** (CLAUDE.md §2b) and the caching policy (§2c) remain gates for every phase.
- **Docs discipline**: one owner per topic, updated in the same change.

## Traceability

Every roadmap item, and the steps that deliver it.

| Item   | Roadmap item (short)                                                                                                                                                               | Delivered by                                                                                                                                                                                                                                                                                                                                 |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1     | Multiple stores, including multi-branch, with proper LLD                                                                                                                           | [P2](#p2--multi-store-and-multi-branch) (all steps), [P3.1](#p31-catalog-for-multi-branch-brands)                                                                                                                                                                                                                                            |
| R2     | Real payment gateway (the PDF names Razorpay; the provider is chosen in P4)                                                                                                        | [P4](#p4--payment-aggregator-research-and-selection) (research and selection), [P5.1](#p51-payment-gateway-port-and-adapter), [P5.3](#p53-checkout-v2), [P5.4](#p54-webhooks-inbox-and-payment-state), [P5.11](#p511-go-live-from-test-mode-to-live), [P5.12](#p512-switching-providers-after-the-promotion)                                 |
| R3     | No hardcoded values anywhere                                                                                                                                                       | [P0.4](#p04-configuration-registry-and-no-hardcoding), [P2.3](#p23-store-scoped-orders-and-settings), [P8.6](#p86-secrets-and-configuration), [A1](#a1-hardcoded-values-inventory), [A2](#a2-settings-registry)                                                                                                                              |
| R4     | Prepay, hold the money, credit the vendor on collection                                                                                                                            | [P5.2](#p52-order-lifecycle-v2-and-stock-holds), [P5.6](#p56-ledger-and-escrow), [P5.9](#p59-sla-breaches-and-pickup-windows)                                                                                                                                                                                                                |
| R4.1   | Refunds: not ready past the buffer, restaurant refuses, stock mismatch                                                                                                             | [P5.5](#p55-restaurant-acceptance-for-limited-items), [P5.7](#p57-refunds), [P5.9](#p59-sla-breaches-and-pickup-windows)                                                                                                                                                                                                                     |
| R4.2   | Still pay the restaurant when the customer does not collect in the window                                                                                                          | [P5.9](#p59-sla-breaches-and-pickup-windows)                                                                                                                                                                                                                                                                                                 |
| R4.2.1 | Restaurant resells at full price or as a limited-time discounted item                                                                                                              | [P3.6](#p36-surplus-and-limited-time-deals), [P5.9](#p59-sla-breaches-and-pickup-windows)                                                                                                                                                                                                                                                    |
| R5     | Limited-quantity items need the restaurant's acceptance, else refund                                                                                                               | [P5.5](#p55-restaurant-acceptance-for-limited-items)                                                                                                                                                                                                                                                                                         |
| R6     | Clean error logging                                                                                                                                                                | [P0.5](#p05-error-logging-clean-up), [P8.7](#p87-observability), [P10.4](#p104-observability-v2-sentry-prometheus-and-grafana-low-priority) (low priority)                                                                                                                                                                                   |
| R7     | Feedback and ratings per dish and restaurant                                                                                                                                       | [P7.5](#p75-feedback-and-ratings)                                                                                                                                                                                                                                                                                                            |
| R8     | Semantic versioning; Claude records FE/BE increments in a temp file, a script bumps                                                                                                | [P0.3](#p03-semantic-versioning-with-change-intents)                                                                                                                                                                                                                                                                                         |
| R9     | CI: lint, build, perf, load testing                                                                                                                                                | [P0.2](#p02-continuous-integration), [P9.1](#p91-load-testing-from-100-to-1000-concurrent)                                                                                                                                                                                                                                                   |
| R10    | "Your usuals" category, like Swiggy                                                                                                                                                | [P7.6](#p76-your-usuals)                                                                                                                                                                                                                                                                                                                     |
| R11    | Restaurant dashboard, staff and admin separate                                                                                                                                     | [P2.2](#p22-memberships-and-store-roles), [P3.4](#p34-restaurant-admin-menu-and-stock), [P6.4](#p64-staff-dashboard-v2), [P7.3](#p73-restaurant-analytics-dashboard)                                                                                                                                                                         |
| R11.1  | Staff: statuses, collection, order list and summary, details with a call button                                                                                                    | [P6.4](#p64-staff-dashboard-v2)                                                                                                                                                                                                                                                                                                              |
| R11.2  | Admin: menu, stock (staff may too), analytics                                                                                                                                      | [P3.4](#p34-restaurant-admin-menu-and-stock), [P3.5](#p35-staff-stock-updates), [P7.3](#p73-restaurant-analytics-dashboard)                                                                                                                                                                                                                  |
| R12    | Cancellation policies customisable by the restaurant                                                                                                                               | [P5.8](#p58-cancellation-policies)                                                                                                                                                                                                                                                                                                           |
| R13    | Proper notification system                                                                                                                                                         | [P6.3](#p63-notifications)                                                                                                                                                                                                                                                                                                                   |
| R14    | Platform admin dashboard: onboarding, analytics, load, site settings                                                                                                               | [P7.4](#p74-platform-admin-dashboard)                                                                                                                                                                                                                                                                                                        |
| R15    | Order tokens, possibly a pickup QR                                                                                                                                                 | [P6.2](#p62-pickup-tokens-and-qr-verification)                                                                                                                                                                                                                                                                                               |
| R16    | Dockerise FE and BE separately                                                                                                                                                     | [P0.6](#p06-docker-images-and-local-compose), [P8.2](#p82-container-registry-and-image-pipeline)                                                                                                                                                                                                                                             |
| R17    | Images on S3                                                                                                                                                                       | [P3.3](#p33-images-on-s3), [P8.3](#p83-media-bucket-and-cdn)                                                                                                                                                                                                                                                                                 |
| R18    | Deploy on EC2 + ECR + S3                                                                                                                                                           | [P8.1](#p81-aws-foundation-with-terraform)–[P8.4](#p84-compute-on-ec2)                                                                                                                                                                                                                                                                       |
| R19    | Load testing, 100 then 1000 concurrent                                                                                                                                             | [P9.1](#p91-load-testing-from-100-to-1000-concurrent)                                                                                                                                                                                                                                                                                        |
| R20    | Kubernetes after the pilot, if load needs it                                                                                                                                       | [P10.1](#p101-kubernetes-migration)                                                                                                                                                                                                                                                                                                          |
| R21    | Continuous deployment                                                                                                                                                              | [P8.5](#p85-continuous-deployment)                                                                                                                                                                                                                                                                                                           |
| R22    | Recommender: similarity, popularity, other users' orders                                                                                                                           | [P7.7](#p77-recommender-v1), [P10.2](#p102-recommender-v2)                                                                                                                                                                                                                                                                                   |
| R23    | Snapshot orders for history instead of referencing the live menu                                                                                                                   | [P1.5](#p15-order-snapshots-v2)                                                                                                                                                                                                                                                                                                              |
| R24    | Customisations and modifiers (+₹x extra cheese)                                                                                                                                    | [P3.2](#p32-modifiers)                                                                                                                                                                                                                                                                                                                       |
| R25    | Wait time from store base, item offsets, analytics, rush hours and a buffer                                                                                                        | [P6.1](#p61-eta-engine)                                                                                                                                                                                                                                                                                                                      |
| R26    | Temporarily pause accepting orders                                                                                                                                                 | [P2.5](#p25-pause-accepting-orders)                                                                                                                                                                                                                                                                                                          |
| R27    | Audit logging                                                                                                                                                                      | [P1.3](#p13-audit-log)                                                                                                                                                                                                                                                                                                                       |
| R28    | Async jobs: notifications, analytics, expired holds and pickups, reconciliation, refunds, recommendations                                                                          | [P1.2](#p12-background-jobs-outbox-queues-and-scheduler) (engine); consumers in [P6.3](#p63-notifications), [P7.1](#p71-analytics-pipeline), [P5.2](#p52-order-lifecycle-v2-and-stock-holds), [P5.9](#p59-sla-breaches-and-pickup-windows), [P5.10](#p510-payment-reconciliation-service), [P5.7](#p57-refunds), [P7.7](#p77-recommender-v1) |
| R29    | A separate service just for payment reconciliation                                                                                                                                 | [P5.10](#p510-payment-reconciliation-service)                                                                                                                                                                                                                                                                                                |
| R30    | COGS for expenditure analytics                                                                                                                                                     | [P7.2](#p72-cogs-and-expenses)                                                                                                                                                                                                                                                                                                               |
| R31    | Operating hours, special occasions, extra hours, festivals                                                                                                                         | [P2.4](#p24-operating-hours-and-special-schedules)                                                                                                                                                                                                                                                                                           |
| R32    | Failure and recovery testing                                                                                                                                                       | [P9.2](#p92-failure-and-recovery-testing)                                                                                                                                                                                                                                                                                                    |
| R33    | Rate limiting and abuse protection                                                                                                                                                 | [P1.6](#p16-rate-limiting-and-abuse-protection-v1), [P9.3](#p93-edge-protection-and-security-review)                                                                                                                                                                                                                                         |
| R34    | Scan a QR in the restaurant to order; dine-in tabs with many orders, paid at the end (app or counter)                                                                              | [P11](#p11--in-restaurant-qr-ordering-and-dine-in) (all steps)                                                                                                                                                                                                                                                                               |
| R35    | Restaurant search, location-based recommendations and a "My restaurants" list                                                                                                      | [P12](#p12--restaurant-discovery-and-my-restaurants) (all steps), [P7.5](#p75-feedback-and-ratings) (ratings feed the ranking)                                                                                                                                                                                                               |
| R36    | The client in Hindi as well as English, with a further language a new message file away                                                                                            | [P14](#p14--internationalisation-hindi-first) (all steps)                                                                                                                                                                                                                                                                                    |
| R37    | Menu category optional                                                                                                                                                             | [P7-B.1](#p7-b1-optional-menu-category)                                                                                                                                                                                                                                                                                                      |
| R38    | Phone number required                                                                                                                                                              | [P7-B.2](#p7-b2-required-phone-number)                                                                                                                                                                                                                                                                                                       |
| R39    | WhatsApp: a bot offering to order on the website or in the chat, message or call the café; a chat cart carried over to the website; order updates; cancel and refund from the chat | [P7-B.3](#p7-b3-whatsapp-a-menu-bot-ordering-updates-and-support)                                                                                                                                                                                                                                                                            |
| R40    | A banner on each store page: trending items, specials, new items, today's hours, open pre-orders, announcements and promotions                                                     | [P7-B.4](#p7-b4-store-banner-specials-live-updates-and-announcements)                                                                                                                                                                                                                                                                        |
| R41    | Pre-orders: chosen items ordered until a cutoff, cooked as one batch, collected at a set time; set up by the manager                                                               | [P7-B.5](#p7-b5-pre-orders-order-windows-with-a-set-pickup-time)                                                                                                                                                                                                                                                                             |
| R42    | Sign-up easy to find: a "Create an account" button beside "Sign in", and a failed sign-in offers sign-up                                                                           | [P7-B.6](#p7-b6-sign-up-that-is-easy-to-find)                                                                                                                                                                                                                                                                                                |
| R43    | Order policies: cancellation, refunds, no-shows, food that cannot be made, complaints and the grievance officer, researched and decided                                            | [P7-B.7](#p7-b7-order-policies-cancellation-refunds-no-shows-and-complaints)                                                                                                                                                                                                                                                                 |
| R44    | Orders placed less than a store-set number of minutes apart (default 5) are prepared same item first, then same category, then FIFO                                                | [P7-B.8](#p7-b8-prep-order-group-orders-that-arrive-close-together)                                                                                                                                                                                                                                                                          |
| R45    | Email and phone verification, forgot password, changing email and phone with verification, sign in with Google                                                                     | [P15](#p15--account-verification-recovery-and-google-sign-in)                                                                                                                                                                                                                                                                                |

## Phases and milestones

```mermaid
flowchart LR
  P0["P0 Foundations"] --> P1["P1 Platform core"]
  P1 --> P2["P2 Multi-store"]
  P2 --> P3["P3 Catalog and media"]
  P4["P4 Aggregator research<br/>starts now, parallel to P0"]
  P4 -->|"provider chosen, KYC done"| P5
  P3 --> P5["P5 Payments"]
  P5 --> P6["P6 Order experience"]
  P6 --> P7["P7 Insights and engagement"]
  P2 -.->|"ratings and usuals can start early"| P7
  P1 --> P8["P8 Infrastructure track"]
  P8 -->|"media bucket"| P3
  P8 -.->|"AWS staging, if P5 brings it forward"| P5
  P6 --> P9["P9 Pilot readiness and launch"]
  P7 --> P9
  P8 --> P9
  P8 --> P14["P14 Hindi and i18n"]
  P14 --> P9
  P15["P15 Verification and recovery"] --> P9
  P9 --> P10["P10 Scale after the pilot"]
  P6 --> P11["P11 QR ordering and dine-in"]
  P7 --> P12["P12 Discovery and My restaurants"]
  P2 -.->|"search and favourites can start early"| P12
```

| Milestone            | Exit criteria                                                                                                                                                                                           | Phases        | Size |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ---- |
| M0 Gated repo        | CI is required on every PR into `dev` and `main`; versions bump from change intents through a release PR; the FE and BE images build and run locally in compose; no new business constant lands in code | P0            | L    |
| M1 Platform core     | Events leave every state change through the outbox; audit, idempotency, snapshots, rate limits and feature flags are live                                                                               | P1            | L    |
| M2 Many stores       | Two brands, one with two branches, run on staging with store-scoped staff, hours, pause and per-store carts; legacy clients still work                                                                  | P2            | L    |
| M3 Real menus        | Managers edit catalog, modifiers, photos (S3), stock and deals from the dashboard                                                                                                                       | P3 (+ P8.3)   | L    |
| M4 Aggregator chosen | Aggregator chosen on measured fees, integration and escrow fit; ADR-003 accepted; merchant KYC submitted; sandbox spike merged behind the gateway port                                                  | P4            | M    |
| M5 Real money        | Test mode end to end on staging with the chosen aggregator: holds, acceptance, refunds, escrow, policies, reconciliation; live payments behind a per-store flag                                         | P5 (+ P8.4–5) | XL   |
| M6 Pickup flow       | ETA engine, tokens + QR verification, notifications and staff dashboard v2 are live                                                                                                                     | P6            | L    |
| M7 Insights          | Store and platform analytics, COGS, ratings, "Your usuals" and recommendations are live; so are P7-B's optional category, required phone, WhatsApp updates, announcements and order windows             | P7            | L    |
| M8 Pilot live        | Production on AWS, load-tested to 1000 concurrent, failure drills done, runbooks and alerts in place; the app runs in Hindi and English; versions go to 1.0.0                                           | P8, P14, P9   | L    |
| M9 Scale             | The Kubernetes decision gate has been evaluated and acted on; recommender v2 if the data supports it; Sentry, Prometheus and Grafana (low priority) once their triggers fire                            | P10           | L–XL |
| M10 Dine-in          | Walk-in QR orders at every store; dine-in at a pilot store: a host-approved shared tab, orders named per person, bills split and paid in the app or at the counter                                      | P11           | XL   |
| M11 Discovery        | Search, a "near you" ranking whose location never leaves the device, and a "My restaurants" list on the home page                                                                                       | P12           | M    |

### Where each phase stands

As of 25 December 2026, checked against `dev`. A phase whose plan file is deleted keeps its done mark, and what it left
for a later phase, in its section below.

| Phase  | State                                                                                                                                                                                                                                                                           | Plan                                                                             |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| P0     | **Done**                                                                                                                                                                                                                                                                        | deleted                                                                          |
| P1     | **Done** (P1.8 included)                                                                                                                                                                                                                                                        | deleted                                                                          |
| P2     | **Done**                                                                                                                                                                                                                                                                        | deleted                                                                          |
| P3     | **Done** (P3.6, surplus and deals, deferred past the pilot)                                                                                                                                                                                                                     | deleted                                                                          |
| P4     | ADR-003 accepted for the provider (#374): Razorpay interim, Cashfree target. Legal pages (#315) and both sandbox adapters (#323, #327) merged; Paytm not built. Open: the money model and the written answers                                                                   | deleted                                                                          |
| P5     | PRs 01–21 merged and released, and production accepts Razorpay (#370). Open: go-live (G3, live keys and the production change) and payouts (G2, waits on the CA)                                                                                                                | [P5_PAYMENTS.md](P5_PAYMENTS.md)                                                 |
| P6     | **Done** (#231–#236); its closing `/break` was the pre-release run of 23 December (#348, #368); the M6 phone check and the user's setup steps are open                                                                                                                          | deleted                                                                          |
| P7     | Onboarding and admin MFA (#184) and the admin console's first slice (PR 18: #364, #369) built; PRs 19–24 not. In PRs: usuals (#371), reviews (#376, draft), CSV import (#372, draft); the rest not started                                                                      | [P7_INSIGHTS_AND_ENGAGEMENT.md](P7_INSIGHTS_AND_ENGAGEMENT.md)                   |
| P7-B   | **Done** (26 December 2026): every PR merged (#290–#367); PR 03b dropped (`profiles.phone` stays nullable, [P7-B.2](#p7-b2-required-phone-number)); all five flags on; closed with the gate, a security scan and `/break`                                                       | deleted                                                                          |
| P8     | Every PR merged; one closing check is open (the first month's bill)                                                                                                                                                                                                             | deleted                                                                          |
| P9     | Not started as a phase; account deletion (#318) and the legal and policy pages (#304, #315) are in                                                                                                                                                                              | none yet                                                                         |
| P10–11 | Not started                                                                                                                                                                                                                                                                     | none yet                                                                         |
| P12    | Planned (31 December 2026), not started; what it needs from P2 and P7 is merged                                                                                                                                                                                                 | [P12_DISCOVERY.md](P12_DISCOVERY.md)                                             |
| P13    | Pass 1: the search is done and the plan is written (31 December 2026); the review with the user is next                                                                                                                                                                         | [P13_STATE_MACHINES.md](P13_STATE_MACHINES.md)                                   |
| P14    | The staff board and `/manage` are in Hindi (#260, #271, ADR-012); the customer app and `/admin` are English                                                                                                                                                                     | none yet                                                                         |
| P15    | Every part merged (#310, #320, #335) and released. Rollout: SES done (the user, 25 December 2026) and Google sign-in working; WhatsApp phone codes not set up ([DEPLOYMENT.md "WhatsApp"](../docs/DEPLOYMENT.md#whatsapp), steps 1, 4 and 6); both verification flags still off | deleted                                                                          |
| P16    | Planned (1 January 2027), not started: a shared KhaNha number beside exclusive ones, and a WhatsApp-style chat page with photos                                                                                                                                                 | [P16_WHATSAPP_SHARED_NUMBER_AND_CHAT.md](P16_WHATSAPP_SHARED_NUMBER_AND_CHAT.md) |

Small loose ends (follow-ups, checks not yet run, user steps still owed) are queued in [TODO.md](TODO.md), oldest
first.

**Next:**

1. Go-live (P5 G3): the user puts the live keys into `khanha/production/app`, then a production Terraform PR
   (`PAYMENT_PROVIDER=razorpay` and the SDK origins), then `real_payments` on for a pilot store. Every staging
   test-mode run passed on 24 December 2026 except the no-show, which is the user's and still pending.
2. The CA's answer on the money model, which unblocks payouts (P5 G2).
3. The user's open setup steps and checks: P6's ([P6](#p6--order-experience)), P15's WhatsApp rollout
   ([P15](#p15--account-verification-recovery-and-google-sign-in)), the first AWS bill, and in early February 2027 the
   decision whether staging stays before the credits expire on 18 February ([ADR-011](../docs/adr/011-free-tiers.md)).

## Design principles

These apply to every phase. Most of them extend a rule the codebase already follows.

1. **The server decides money, stock and status.** Prices, totals, refunds and payouts come from the database, and the
   client only displays them (existing rule).
2. **One transaction per transition.** Every multi-step state change is one SQL function, with `p_` parameters,
   expected failures raised as `P0001` and conditional updates for races (existing pattern). This covers
   `create_checkout`, `confirm_payment`, `accept_order`, `collect_order`, `request_refund` and `post_journal`.
3. **Transactional outbox.** A state change that needs a side effect (a notification, a payout, an analytics update)
   writes its domain event in the same transaction. Background work never runs off a "fire and forget" call made
   after commit.
4. **Idempotent at every boundary.** Client writes carry an `Idempotency-Key`; webhooks are deduplicated by event id;
   job handlers are safe to repeat; gateway calls carry our own reference and are checked before they are retried.
5. **Explicit state machines.** Orders, payments, refunds and payouts each have one transition table on the server,
   written as a pure, exhaustively tested function, and the SQL guards enforce it. The client only maps states to
   labels (as `orderStatus.ts` does today).
6. **Snapshot at commitment.** Anything that can change after the customer commits is copied onto the order: names,
   prices, photos, modifiers, the cancellation policy, the commission rate and the promised ready time.
7. **Expand → migrate → contract.** Add the new column or endpoint, move readers and writers over, then remove the old
   one in a later release. Migrations stay append-only (CLAUDE.md §2).
8. **Configuration over constants.** There are three tiers: environment (deployment), site settings (platform) and
   store settings (restaurant). Every setting has a default and bounds, and one reader.
9. **Tenant isolation by construction.** Every store-scoped query goes through a scoping helper that adds the store
   filter, and another store's resource answers 404, as another user's order does today.
10. **Ports and adapters for integrations.** Payments, storage, push, SMS and email sit behind interfaces, with an
    in-memory fake used in tests, local development and load tests.
11. **Observable by default.** Logs carry request, job and event ids; each state transition emits a metric; traces
    cross API → queue → worker.
12. **Lean infrastructure.** New infrastructure (Redis, Kubernetes, a second database) arrives only when a
    measurement says so, and each such item states the trigger that justifies it (the ponytail rule).
13. **Budgets are gates.** The low-end Android budgets in CLAUDE.md §2b apply to every customer screen. Dashboards and
    payment scripts are lazy, and every new dependency is priced in gzip bytes before it lands.
14. **Reuse before build, docs in the same change** (CLAUDE.md §5, §6, §15).

## Target architecture (HLD)

The end state after P9. Each part is designed in detail in the phase that builds it.

### System context

```mermaid
flowchart TB
  Customer(["Customer<br/>phone browser"])
  Staff(["Store staff<br/>counter tablet or phone"])
  Manager(["Restaurant owner or manager"])
  Admin(["Platform admin (us)"])
  subgraph Platform["KhaNha platform"]
    App["Web app, API and background services"]
  end
  Supabase[("Supabase<br/>Auth + Postgres")]
  PA["Payment aggregator<br/>(chosen in P4)<br/>UPI checkout, refunds, settlement"]
  AWS["AWS<br/>CloudFront, S3, EC2, ECR"]
  Notify["Notification providers<br/>Web Push, SMS, email"]
  Customer --> App
  Staff --> App
  Manager --> App
  Admin --> App
  App --> Supabase
  App --> PA
  PA -->|"webhooks"| App
  App --> Notify
  App -.->|"hosted on"| AWS
```

Four kinds of people use one web app, and each gets a different surface:

- **Customer:** discovery, menus, the cart, checkout and tracking.
- **Store staff:** the order board.
- **Restaurant owner or manager:** the `/manage` dashboard.
- **Platform admin:** the `/admin` console.

Supabase stays the system of record for identities and data. A payment aggregator, chosen on evidence in
[P4](#p4--payment-aggregator-research-and-selection), moves the money.

### Containers and processes

```mermaid
flowchart LR
  subgraph Browser
    SPA["React SPA"]
    SW["Service worker<br/>(web push only)"]
  end
  CF["CloudFront + WAF"]
  subgraph Host["EC2 host (docker compose)"]
    Web["web: nginx<br/>SPA + /api proxy"]
    Api["api: Express"]
    Worker["worker: queue consumers"]
    Recon["reconciler: payment reconciliation"]
  end
  subgraph Supa["Supabase"]
    Auth["Auth"]
    Rest["PostgREST"]
    PG[("Postgres<br/>tables, RPCs,<br/>pgmq queues, pg_cron")]
  end
  S3[("S3 media")]
  RZ["Payment aggregator"]
  Prov["Push, SMS, email providers"]
  Redis[("Redis<br/>only once more than<br/>2 API instances run")]

  SPA --> CF
  CF -->|"/ and /api/*"| Web
  CF -->|"/media/*"| S3
  Web --> Api
  SPA -->|"sign-in"| Auth
  SPA -->|"checkout SDK, UPI intent"| RZ
  Api --> Rest
  Worker --> Rest
  Recon --> Rest
  Rest --> PG
  Api --> RZ
  RZ -->|"webhooks"| CF
  Worker --> RZ
  Recon --> RZ
  Worker --> S3
  Worker --> Prov
  Api -.-> Redis
```

| Process      | Entry point (target)        | Does                                                                                                                        | Scales                                                             |
| ------------ | --------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `web`        | `client/Dockerfile` (nginx) | serves the SPA with the cache headers from DEPLOYMENT.md, and proxies `/api/*` to `api` so calls stay same-origin, as today | with `api`                                                         |
| `api`        | `server/src/server.ts`      | HTTP: every request/response endpoint and the payment webhook receiver; no long-running work                                | horizontally; stateless                                            |
| `worker`     | `server/src/worker.ts`      | consumes the pgmq queues: notifications, analytics, payment side effects, refunds, media, recommendations                   | horizontally; each queue's visibility timeout prevents double work |
| `reconciler` | `server/src/reconciler.ts`  | payment reconciliation only (R29): stuck-state sweeps, daily settlement matching, ledger integrity                          | one instance does each piece of work, via its own queue (ADR-005)  |
| scheduler    | `pg_cron` inside Postgres   | time-based transitions (expired holds, acceptance timeouts, SLA breaches, pickup windows), and enqueues periodic jobs       | runs in the database                                               |

**One codebase, three processes.** `api`, `worker` and `reconciler` share `server/` (its domain logic, SQL functions
and serializers) but deploy and fail independently. Each gets its own container, command, environment and scaling.
That meets "a separate service for reconciliation" without a monorepo migration. See ADR-005 in
[Architecture decisions](#architecture-decisions).

### Deployment on AWS (pilot)

```mermaid
flowchart TB
  DNS["Route 53"] --> CF["CloudFront<br/>ACM certificate, WAF"]
  CF -->|"default and /api/*"| ALB["Application Load Balancer"]
  CF -->|"/media/* and /assets/* via OAC"| S3[("S3: media and release assets")]
  subgraph VPC["VPC, 2 availability zones"]
    ALB --> ASG
    subgraph ASG["Auto Scaling group, 1 to 2 EC2 instances"]
      EC2A["EC2: web, api, worker, reconciler"]
    end
  end
  ECR[("ECR: web and server images")] --> EC2A
  SSM["SSM Run Command<br/>and Secrets Manager"] --> EC2A
  EC2A --> CW["CloudWatch<br/>logs, metrics, alarms"]
  EC2A --> SB[("Supabase project<br/>same AWS region")]
  GH["GitHub Actions<br/>OIDC deploy role"] --> ECR
  GH --> SSM
```

- **Region.** Keep the EC2 hosts in the same AWS region as the Supabase project. Every request makes one to four
  database round trips, so cross-region latency would multiply.
- **Same origin.** The browser only ever talks to one origin. CloudFront routes `/api/*` to the load balancer, and
  `/media/*` and `/assets/*` to S3. This keeps `services/api.ts`'s relative `/api` base and a strict CSP.
- **Pilot sizing.** One or two small instances. [P9.1](#p91-load-testing-from-100-to-1000-concurrent) measures the
  real numbers, and [P10.1](#p101-kubernetes-migration) decides whether Kubernetes is warranted.

### Server module map

The layering from CLAUDE.md §4 stays as it is: routes → validate → controllers → services → serializers. It gains
three folders:

- `src/domain/`: pure logic with no I/O (state machines, pricing, ETA, schedules, the policy engine, ledger posting
  rules).
- `src/jobs/`: the worker's queue handlers.
- `src/integrations/`: adapters behind ports (`payments/<provider>/`, `s3/`, `push/`, `sms/`, `email/`).

| Module          | Owns (tables)                                                                                              | Main services / domain files                                                         | Emits                           |
| --------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------- |
| identity        | `profiles`                                                                                                 | `auth.service.ts` (existing)                                                         | –                               |
| tenancy         | `brands`, `stores`, `store_settings`, `store_memberships`, `store_invites`                                 | `store.service.ts`, `membership.service.ts`, `domain/permissions.ts`                 | `store.*`, `membership.*`       |
| schedule        | `store_hours`, `store_schedule_exceptions`                                                                 | `schedule.service.ts`, `domain/schedule.ts`                                          | `store.paused`, `store.resumed` |
| catalog         | `menu_categories`, `catalog_items`, `menu_items`, `modifier_*`, `deals`, `surplus_lots`, `stock_movements` | `catalog.service.ts`, `stock.service.ts`, `deal.service.ts`, `domain/pricing.ts`     | `menu.changed`, `stock.low`     |
| media           | `media_uploads`                                                                                            | `media.service.ts`, `integrations/s3`, `jobs/media.ts`                               | `media.processed`               |
| ordering        | `orders`, `order_items`, `order_item_modifiers`, `stock_reservations`, `store_token_counters`              | `checkout.service.ts`, `order.service.ts`, `domain/orderMachine.ts`, `domain/eta.ts` | `order.*`                       |
| payments        | `payments`, `payment_attempts`, `payment_events`, `refunds`                                                | `payment.service.ts`, `refund.service.ts`, `integrations/payments`                   | `payment.*`, `refund.*`         |
| ledger          | `ledger_accounts`, `ledger_transactions`, `ledger_entries`, `payout_accounts`, `payout_transfers`          | `ledger.service.ts`, `payout.service.ts`, `domain/postings.ts`                       | `payout.*`                      |
| policies        | `cancellation_policies`                                                                                    | `policy.service.ts`, `domain/cancellation.ts`                                        | `policy.changed`                |
| notifications   | `notifications`, `notification_deliveries`, `notification_preferences`, `push_subscriptions`               | `notification.service.ts`, `jobs/notify.ts`                                          | –                               |
| reviews         | `store_reviews`, `item_ratings`, `rating_aggregates`                                                       | `review.service.ts`                                                                  | `review.submitted`              |
| analytics       | `analytics_*` rollups, `eta_stats`, `catalog_item_costs`, `store_expenses`                                 | `analytics.service.ts`, `jobs/analytics.ts`                                          | –                               |
| recommendations | `item_associations`, `item_popularity`                                                                     | `recommendation.service.ts`, `jobs/recommendations.ts`                               | –                               |
| platform        | `site_settings`, `feature_flags`, `audit_log`, `idempotency_keys`, `domain_events`                         | `settings.service.ts`, `flags.service.ts`, `audit.service.ts`                        | `settings.changed`              |
| reconciliation  | `recon_runs`, `recon_items`, `recon_exceptions`                                                            | `reconciler.ts`, `jobs/reconcile.ts`                                                 | `recon.exception`               |

### Data model (target)

The three diagrams below show the target schema's entities and keys. Every table follows the existing rules: RLS on
with no policies, all privileges revoked from `anon` and `authenticated`, an FK index on every foreign key, and a
`set_updated_at` trigger where a row is edited.

**Tenancy and catalog**

```mermaid
erDiagram
  PROFILES ||--o{ STORE_MEMBERSHIPS : "holds"
  BRANDS ||--o{ STORES : "operates"
  PROFILES |o--o{ BRANDS : "owns"
  STORES ||--o{ STORE_MEMBERSHIPS : "store role"
  STORES ||--|| STORE_SETTINGS : "configured by"
  STORES ||--o{ STORE_HOURS : "weekly hours"
  STORES ||--o{ STORE_SCHEDULE_EXCEPTIONS : "special days"
  BRANDS ||--o{ MENU_CATEGORIES : "groups items in"
  BRANDS ||--o{ CATALOG_ITEMS : "defines"
  MENU_CATEGORIES ||--o{ CATALOG_ITEMS : "contains"
  CATALOG_ITEMS ||--o{ MENU_ITEMS : "listed at a store as"
  STORES ||--o{ MENU_ITEMS : "sells"
  CATALOG_ITEMS }o--o{ MODIFIER_GROUPS : "offers"
  MODIFIER_GROUPS ||--o{ MODIFIER_OPTIONS : "has"
  STORES ||--o{ DEALS : "runs"
  STORES ||--o{ SURPLUS_LOTS : "holds"
  STORES }o--o| PAYOUT_ACCOUNTS : "paid through"

  BRANDS {
    uuid id PK
    text name
    text slug UK
    store_status status
  }
  STORES {
    uuid id PK
    uuid brand_id FK
    text slug UK
    text timezone "default Asia/Kolkata"
    boolean accepting_orders "pause switch"
    timestamptz paused_until
    store_status status
  }
  STORE_MEMBERSHIPS {
    uuid user_id FK
    uuid store_id FK "one store; never null"
    store_role role "MANAGER or STAFF"
  }
  CATALOG_ITEMS {
    uuid id PK
    uuid brand_id FK
    uuid category_id FK
    text name
    bigint base_price_paise
    int prep_offset_minutes
    boolean requires_acceptance
  }
  MENU_ITEMS {
    uuid id PK "the id carts and orders use"
    uuid store_id FK
    uuid catalog_item_id FK
    int price_override "null means base price"
    int stock_quantity "null means untracked"
    boolean is_available
  }
```

**Ordering, payments and money**

```mermaid
erDiagram
  STORES ||--o{ ORDERS : "receives"
  PROFILES ||--o{ ORDERS : "places"
  ORDERS ||--|{ ORDER_ITEMS : "contains"
  ORDER_ITEMS ||--o{ ORDER_ITEM_MODIFIERS : "customised by"
  ORDERS ||--o{ STOCK_RESERVATIONS : "holds"
  ORDERS ||--o| PAYMENTS : "paid by"
  PAYMENTS ||--o{ PAYMENT_ATTEMPTS : "tried as"
  PAYMENTS ||--o{ REFUNDS : "refunded by"
  ORDERS ||--o| PAYOUT_TRANSFERS : "settled to the store by"
  ORDERS }o--o| CANCELLATION_POLICIES : "snapshots"
  ORDERS ||--o{ LEDGER_TRANSACTIONS : "accounted by"
  LEDGER_TRANSACTIONS ||--|{ LEDGER_ENTRIES : "balanced lines"
  LEDGER_ACCOUNTS ||--o{ LEDGER_ENTRIES : "posted to"
  PAYMENTS ||--o{ PAYMENT_EVENTS : "webhooks about"

  ORDERS {
    uuid id PK
    int order_number UK "global, support reference"
    text pickup_token "per store per business day"
    order_status status
    payment_status payment_status
    bigint subtotal_paise
    bigint discount_total_paise
    bigint total_paise
    int commission_bps "snapshot"
    timestamptz promised_ready_at
    timestamptz pickup_deadline
    jsonb policy_snapshot
  }
  PAYMENTS {
    uuid id PK
    uuid order_id FK
    text gateway_order_id UK
    bigint amount_paise
    payment_state state
  }
  REFUNDS {
    uuid id PK
    uuid payment_id FK
    bigint amount_paise
    refund_reason reason
    refund_state state
    text gateway_refund_id UK
  }
  LEDGER_ENTRIES {
    uuid transaction_id FK
    uuid account_id FK
    entry_direction direction "DEBIT or CREDIT"
    bigint amount_paise
  }
```

**Engagement and operations**

```mermaid
erDiagram
  ORDERS ||--o| STORE_REVIEWS : "reviewed in"
  ORDER_ITEMS ||--o| ITEM_RATINGS : "rated in"
  PROFILES ||--o{ PUSH_SUBSCRIPTIONS : "receives on"
  PROFILES ||--o{ NOTIFICATIONS : "inbox"
  NOTIFICATIONS ||--o{ NOTIFICATION_DELIVERIES : "sent via"
  DOMAIN_EVENTS ||--o{ NOTIFICATIONS : "causes"
  PROFILES ||--o{ AUDIT_LOG : "acts in"
  STORES ||--o{ ANALYTICS_STORE_DAILY : "rolled up as"
  MENU_ITEMS ||--o{ ANALYTICS_ITEM_DAILY : "rolled up as"
  CATALOG_ITEMS ||--o{ CATALOG_ITEM_COSTS : "costed by"
  STORES ||--o{ STORE_EXPENSES : "spends"
  MENU_ITEMS ||--o{ ITEM_ASSOCIATIONS : "goes well with"
```

Money: every money column is **paise** (`bigint`, named `*_paise`), because commissions and fees are fractional
(ADR-004 as amended). The API's existing menu and order fields stay in whole rupees, converted by the serializers, so
the contract does not change; new API fields carry paise and say so in their name. Only one module,
`server/src/utils/money.ts`, converts between the two. Each gateway adapter converts paise to its provider's own
unit.

### Key flows

**Checkout to confirmed order.** It is designed in detail in [P5.3](#p53-checkout-v2).

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer
  participant SPA as Web app
  participant API as API
  participant DB as Postgres
  participant PA as Payment aggregator
  participant W as Worker

  C->>SPA: Pay
  SPA->>API: POST /api/checkout (Idempotency-Key)
  API->>API: price lines, check hours and pause, policy version
  API->>DB: rpc create_checkout: hold stock, order PENDING_PAYMENT, emit order.created
  API->>PA: create order (our order id, amount, expiry)
  API-->>SPA: 201 order + payment session
  SPA->>PA: open checkout (UPI intent on mobile, QR on desktop)
  C->>PA: approve in the UPI app
  PA-->>SPA: back to the order page
  SPA->>API: POST /api/orders/:id/payment/confirm
  API->>PA: get order status (never trust the redirect alone)
  API->>DB: rpc confirm_payment: commit stock, token, ETA, ledger, next status, emit events
  API-->>SPA: order PLACED or AWAITING_ACCEPTANCE
  PA-)API: signed webhook (same outcome, idempotent)
  DB-)W: queued events
  W->>C: notification
  Note over W,PA: on pickup or no-show, the worker releases the store's share (P5.6)
```

**Every side effect goes through the outbox.** It is designed in detail in
[P1.2](#p12-background-jobs-outbox-queues-and-scheduler).

```mermaid
sequenceDiagram
  autonumber
  participant Caller as API or pg_cron
  participant Fn as SQL function
  participant Q as pgmq queues
  participant W as Worker handler
  participant X as Provider

  Caller->>Fn: rpc transition (one transaction)
  Fn->>Fn: update rows, write audit and ledger
  Fn->>Fn: insert the domain_events row
  Fn->>Q: send one message per subscribed queue
  Note over Fn,Q: committed together or not at all
  loop poll
    W->>Q: read with a visibility timeout
    Q-->>W: message
    W->>X: side effect with an idempotency key
    alt success
      W->>Q: archive
    else retryable failure
      W->>Q: set_vt with backoff
    else attempts exhausted
      W->>Q: move to dead letters and alert
    end
  end
```

**Where the money sits** (R4). It is compared in [P4.4](#p44-money-model-options) and designed in detail in
[P5.6](#p56-ledger-and-escrow).

```mermaid
flowchart LR
  Cust["Customer pays ₹200 by UPI"] --> PA["Payment aggregator<br/>escrow (nodal) account"]
  PA -->|"refund, to the same UPI account"| Back["Customer refunded"]
  PA -->|"model A, marketplace:<br/>vendor share held until pickup"| Hold["Deferred split"]
  Hold -->|"COLLECTED or EXPIRED"| Store["Store's bank account<br/>(PA settles, T+1)"]
  PA -->|"model B, merchant of record:<br/>whole amount settles to the platform"| Plat["Platform account"]
  Plat -->|"daily payout after pickup,<br/>minus commission"| Store
```

The PDF's "money is stored with us" (R4) has two lawful shapes, and P4 chooses between them with a CA and counsel:

- **Model A: a marketplace.** The money is held **in the aggregator's escrow**, and the store's share is released
  on pickup through a split-with-hold feature. RBI's 2025 Payment Aggregator Directions expect a marketplace to
  leave sellers' money with the PA, not in its own bank account.
- **Model B: merchant of record.** The platform is the seller. The money is its own revenue, and it pays restaurants
  as suppliers after pickup.

In both models, money goes back to a customer only as a **refund through the aggregator's API, to the original UPI
account**, never as a separate transfer.

### Configuration model

| Tier           | Where it lives                                                                                | Who changes it                              | Examples                                                                              |
| -------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------- |
| Environment    | env vars read only by `server/src/utils/env.ts`; client runtime env (`/runtime-env.js`, P0.6) | deploy pipeline, from Secrets Manager / SSM | ports, origins, keys, `PUBLIC_READ_TTL_MS`, `TRUST_PROXY_HOPS`, `PAYMENT_PROVIDER`    |
| Site settings  | the `site_settings` row (typed columns with check constraints)                                | platform admin (`/admin`)                   | reservation TTL, poll intervals, default commission, refund speed, min client version |
| Store settings | the `store_settings` row per store (typed, bounded)                                           | store owner or manager (`/manage`)          | max quantity per item, acceptance timeout, pickup window, SLA buffer, ETA parameters  |
| Feature flags  | `feature_flags` rows (key, enabled, rules for stores, roles and percent)                      | platform admin                              | `real_payments`, `acceptance_flow`, `pickup_qr`, `recommendations`                    |

Reads go through one function per tier (`env`, `getSettings()`, `getStoreSettings(storeId)`, `isEnabled(flag, ctx)`),
each cached like the existing settings read, and every write invalidates its cache key. The client gets what it needs
from the API: store rules come with the menu, and global config and flags from `GET /api/config`. The full list is in
[A2](#a2-settings-registry).

### Roles and permissions (target)

| Role                          | Stored in                             | Scope                  | Can                                                                                                               |
| ----------------------------- | ------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| anonymous                     | –                                     | –                      | browse stores and menus, register, sign in                                                                        |
| `CUSTOMER`                    | `profiles.role` (default)             | own data               | order, pay, cancel by policy, track, review own orders                                                            |
| `STAFF`                       | `store_memberships.role`              | one store              | order board, accept/reject, status changes, pickup verification, stock (when the store allows it)                 |
| `MANAGER`                     | `store_memberships.role`              | one store              | everything staff can, plus menu listings, stock, deals, hours, pause, policy, settings, analytics, team           |
| `OWNER`                       | `brands.owner_id` (no membership row) | every store of a brand | everything a manager can at every branch, plus the brand template, payout account, brand analytics                |
| `ADMIN` (platform)            | `profiles.role`                       | whole platform         | onboarding, site settings, flags, support views (read-only across stores), refunds console, reconciliation, audit |
| worker / reconciler / webhook | process identity (service key)        | system                 | the transitions their jobs own; every write audited with `actor_type`                                             |

Rules carried over:

- The role always comes from the database, never from the token (CLAUDE.md §10).
- Another store's orders answer 404.
- `ADMIN` gets no kitchen powers. Support actions an admin can take (a manual refund, suspending a store) are
  explicit, audited endpoints ([P7.4](#p74-platform-admin-dashboard)).

The legacy `profiles.role = 'STAFF'` is migrated to memberships in [P2.2](#p22-memberships-and-store-roles).

### Architecture decisions

Each of these is written up in P0.8 as an ADR in `docs/adr/` (context, options, decision, consequences).

| ADR | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Main alternative rejected, and why                                                                                                                                                                                |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 001 | Brands own stores (branches). A brand holds a template that a new store is copied from, and the store then changes freely. The owner is recorded on the brand. Store roles are memberships per store                                                                                                                                                                                                                                                                 | Per-store menus only: every chain edit becomes N edits, and cross-branch analytics has no key                                                                                                                     |
| 002 | Background work: transactional outbox into **pgmq** queues in the existing Postgres, a Node worker, and **pg_cron** for time triggers                                                                                                                                                                                                                                                                                                                                | BullMQ/Redis or SQS: a dual write (commit, then enqueue) plus new infrastructure                                                                                                                                  |
| 003 | The payment aggregator and money model are **chosen on evidence in P4**. The proposal is Cashfree with Easy Split and 0% UPI in writing, with a fallback ladder. Every design choice here holds for any provider: UPI intent and QR; payment captured, then refunded on rejection; server-side status plus signed webhooks as the truth; refunds via the PA API to the original method; one payout port for model A (deferred split) and model B (scheduled payouts) | Razorpay at list price (a 2% UPI platform fee, and Route needs ₹40 lakh of turnover); holding marketplace money in our own account (RBI PA Directions); returning money by separate transfer (no dispute linkage) |
| 004 | Every money column is paise in `bigint`; whole rupees exist only at the API boundary, for the fields the client already reads. One conversion module                                                                                                                                                                                                                                                                                                                 | Rupees for menus and orders, paise for payments (two units in one database), or paise in the API too (a breaking API change)                                                                                      |
| 005 | One codebase, three processes (`api`, `worker`, `reconciler`): a modular monolith                                                                                                                                                                                                                                                                                                                                                                                    | Separate repos or services per domain: network hops, and duplicated auth and scoping code                                                                                                                         |
| 006 | Media in S3 behind CloudFront on the app's own origin. Uploads by presigned POST, variants by the worker (replaces the Supabase Storage plan in CLAUDE.md §9)                                                                                                                                                                                                                                                                                                        | Supabase Storage: the roadmap asks for S3, and the CDN and hosting are on AWS anyway                                                                                                                              |
| 007 | Pilot on EC2 with docker compose behind ALB + CloudFront, images in ECR, deploys via SSM. Kubernetes (EKS) only after a measured gate                                                                                                                                                                                                                                                                                                                                | Kubernetes first: the operational cost arrives before any load justifies it                                                                                                                                       |
| 008 | Semantic versioning per package from committed change-intent files, applied by a bump script inside a release PR into `main` (`dev` receives the bump by back-merge)                                                                                                                                                                                                                                                                                                 | Bumping in every PR: version-line merge conflicts between parallel branches                                                                                                                                       |
| 009 | Rate limiting: in-process token buckets (switchable to Redis) plus DB-enforced business limits, with WAF rules at the edge                                                                                                                                                                                                                                                                                                                                           | IP-only limits: campus Wi-Fi puts thousands of students behind a handful of NAT IPs                                                                                                                               |
| 010 | Live updates: keep polling with ETags, and add Web Push for the moments that matter. SSE only if load tests show polling cost                                                                                                                                                                                                                                                                                                                                        | WebSockets now: a new stateful component for a need polling already meets                                                                                                                                         |
| 012 | The staff section (`/staff` and its Manage tabs) is in Hindi as well as English, through a small in-house `t()` helper with the English text as the key and a lazily loaded Hindi catalog; written ahead of P14, which covers the customer app                                                                                                                                                                                                                       | Extracting every string into message files first (P14.1–P14.2): the staff screens were needed in Hindi before the customer app's copy had settled                                                                 |
| 013 | Dine-in is post-pay (written in P11.2). A store offers pickup and, optionally, dine-in. Dine-in orders join a table tab and go to the kitchen unpaid; the tab is paid through bills (one per payer, over order lines) in the app or at the counter. A payment belongs to an order or to a bill, and dine-in money is never held in escrow                                                                                                                            | Prepaying each dine-in round: a payment per round of food, and no single bill to split by person                                                                                                                  |

## P0 — Foundations and guardrails

**Goal:** every later change is gated, versioned, configurable and containerised. **Items:** R3 (start), R6, R8, R9
(lint, build, perf), R16. **Depends on:** nothing. **Size:** L. **Build order:** P0.1 → P0.8 (docs only, in parallel
with the rest; ADR-002 and ADR-007 are accepted before P0.6 commits to pgmq and compose) → P0.2 → P0.3 → P0.7 → P0.6
→ P0.5 → P0.4 (the largest and least blocking step comes last).

> **Done.** Sixteen pull requests, all in `dev` and released. Its plan file is deleted; the owning docs describe
> what was built (`docs/TESTING.md` "Continuous integration", `docs/CONFIGURATION.md`, `docs/DEPLOYMENT.md`
> "Containers", `.changes/README.md`, `docs/adr/`). Two things differ from the text below: the root `package.json`
> has one devDependency, `prettier`; and rulesets and CodeQL follow
> [ADR-011](../docs/adr/011-free-tiers.md), not P0.2's list.
>
> **Left for later:** the checkout copy is still a constant until [P5.3](#p53-checkout-v2)
> ([A1](#a1-hardcoded-values-inventory)); and ADR-003 stays Proposed until
> [P4.7](#p47-decision-and-adr-003). (Since done: the Content-Security-Policy enforces, P8; ADR-003 is accepted for
> the provider, #374.)

### P0.1 Toolchain pinning

Node stays on **24**; there is no upgrade plan. Not every developer uses fnm, so the pin must hold for nvm, fnm, Volta
and a plain install from nodejs.org.

- [x] Add `.nvmrc` and `.node-version`, both containing `24` (nvm reads the first, fnm and nodenv read both; CI reads
      one through `actions/setup-node`'s `node-version-file`). Volta reads neither, so the real enforcement is the next
      bullet.
- [x] Add `"engines": { "node": "24.x" }` to `client/package.json` and `server/package.json`, and `engine-strict=true`
      in `client/.npmrc` and `server/.npmrc`, so `npm ci` and `npm install` refuse another major (`EBADENGINE`). Bump
      `@types/node` to `^24`.
- [x] Add a root `package.json` (`"private": true`) for repository-level scripts: `change`, `release`, `release:dry`
      and `change:check` from P0.3, `check:bundle`, `check:migrations` and `check:durations` from P0.2 and P0.4, and
      `format` / `format:check` for `scripts/**`, `.github/**` and `plans/**`, with `prettier` as its only
      devDependency. It is not a workspace root; each package keeps its own lockfile.
- [x] Line endings are **LF everywhere**: `.gitattributes` gains `* text=auto eol=lf`, an explicit `eol=lf` for
      `*.sh`, `*.template` and `Dockerfile*`, and `binary` for images and fonts; run `git add --renormalize .` once
      (a shell script with CRLF fails silently inside an Alpine container).
- [x] README prerequisites: "Node 24 with any installer (nvm, fnm, Volta or nodejs.org); `npm ci` refuses other
      majors". Fix the current line that says "Node 20+ … built and tested with Node 26".

**Done when** a fresh clone on Node 24 installs and passes the gate, a Node 22 shell fails `npm ci` with
`EBADENGINE`, CI builds with the same major, and `git ls-files --eol` shows no CRLF in the working tree.

### P0.2 Continuous integration

GitHub Actions, one workflow per concern. Development happens on feature branches that merge into `dev` through pull
requests; `dev` reaches `main` through a release PR ([P0.3](#p03-semantic-versioning-with-change-intents)). CI runs
on pull requests into `dev` and into `main`, and on pushes to both. One aggregate job, `ci-ok`, is the only required
check, so a PR-only or path-filtered job never leaves a required check pending. **(user)** steps: rulesets on `dev`
and `main` requiring `ci-ok` (and `main` accepting PRs only from `release/*` and `hotfix/*`), making `dev` the GitHub
default branch so new PRs target it, and the `no-release` and `dependencies` labels.

| Workflow       | Trigger                                               | Jobs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`       | PRs into `dev` and `main`; pushes to `dev` and `main` | `client`: `npm ci`, typecheck, lint, `format:check`, test, `build:staging`, bundle budget. `server-static`: `npm ci --ignore-scripts`, typecheck, lint, `format:check`, build. `server-tests`: the `supabase` devDependency starts the local stack without the services the tests do not use, `cp .env.example .env`, seed, `npm test`, generated-types drift. `migrations` (PRs only): append-only and ordering against the PR's base branch. `version-intent` (PRs only, P0.3). `repo`: root `format:check` and `node --test scripts`. `images` (from P0.6): build both images without pushing, `hadolint`, smoke. `ci-ok`: the aggregate, and the one required check |
| `perf.yml`     | PRs touching `client/**`, and nightly; not required   | Lighthouse CI against the compose stack from P0.6 (so it lands after P0.6): `/` and the menu at 360×640, Slow 4G, 4× CPU, three runs, median                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `security.yml` | PRs, and weekly; not required                         | `npm audit --omit=dev --audit-level=high` per package; gitleaks secret scan (the binary from its release, because the action needs a licence for organisation repos); CodeQL default setup **(user)** only if the repository is public or has GitHub Code Security                                                                                                                                                                                                                                                                                                                                                                                                      |

**LLD details**

- **Concurrency.** `group: ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}` with
  `cancel-in-progress: ${{ github.event_name == 'pull_request' }}`: a new push to a PR cancels its old run, and a push
  to `dev` or `main` is never cancelled. The deploy workflows (P8.5) never cancel in progress either.
- **Caching.** `actions/setup-node` with `node-version-file: .node-version` and `cache: npm`, keyed on each lockfile.
- **Supabase in CI.** The `supabase` CLI is already a devDependency, so `server-tests` runs it from the lockfile
  (`supabase start -x studio,storage-api,imgproxy,mailpit,realtime,edge-runtime,logflare,vector,supavisor,postgres-meta`;
  the `-x` names are CLI-version specific, one more reason to pin through the lockfile). It runs the same
  `server/supabase/config.toml` as local, so the test-target guard sees `APP_ENV=local` and a `127.0.0.1` URL and
  runs every suite; `cp .env.example .env` works because the example already holds the local CLI's default keys.
  `run-lock.ts` needs nothing extra, because one job runs one test process. Realistic wall time: images 2–4 min,
  seed seconds, tests 1–3 min; the whole `ci.yml` run 8–10 min.
- **Generated-types drift.** In the same job, run `supabase gen types typescript --local > src/types/database.ts`,
  then `git diff --exit-code`. It fails when a migration landed without `npm run db:types`, and it is stable because
  the CLI version equals the one that generated the committed file.
- **Append-only migrations.** On pull requests only (`github.base_ref` is empty on pushes), with `fetch-depth: 0`:
  `git diff --name-status --no-renames origin/<base>...HEAD -- server/supabase/migrations/` may contain only `A`
  (added) rows, every added file's timestamp must sort after the newest one on the base branch, and files already
  present on `origin/main` are ignored (a hotfix back-merge brings them into `dev`). This enforces CLAUDE.md §2
  mechanically, and catches the silent out-of-order case that `merge-conflict-resolver` looks for. It is a Node
  script (`scripts/ci/check-migrations.mjs`) with a scratch-repo self-test, not shell.
- **Bundle budget.** `scripts/ci/check-bundle.mjs` reads `client/dist/.vite/manifest.json` (turn on
  `build.manifest` in `vite.config.ts`). It takes the entry chunk plus its static imports (the modulepreload set),
  gzips each at level 9, sums them, and compares the total with `client/perf-budget.json` (`{ "initialJsGzipKb": 170 }`).
  The budget lives in a file, not in the script. It prints a table and exits 1 when over. Lazy chunks are listed for
  information only.
- **Lighthouse CI.** `client/lighthouserc.json` sets `formFactor: mobile`, a 360×640 screen,
  `throttling: { rttMs: 150, throughputKbps: 1638, cpuSlowdownMultiplier: 4 }` and `numberOfRuns: 3`. Assertions:
  LCP ≤ 2500 ms and CLS ≤ 0.1 are errors, and total blocking time ≤ 200 ms is a warning (it stands in for INP, which a
  lab run cannot measure). Every assertion starts as a warning for the first two weeks while CI noise is calibrated,
  and the workflow is not a required check. `docs/PERF_BASELINE.md` (owned by `perf-auditor`) records the CI numbers
  next to the manual ones, re-baselined on Node 24.
- **Dependencies.** `.github/dependabot.yml` covers npm in `client/` and `server/`, GitHub Actions and Docker,
  weekly and grouped by minor/patch, with `target-branch: dev` and the labels `dependencies` and `no-release` (a bot
  cannot write a change intent; the next human intent carries the bump).
- **Load tests** join CI in [P9.1](#p91-load-testing-from-100-to-1000-concurrent) (a k6 smoke run on PRs, full runs
  on a schedule).

**Done when** a PR that breaks lint, types, a test, the build, the bundle budget, migration order or the generated
types cannot merge into `dev` or `main`, and the whole `ci.yml` run takes under 15 minutes.

### P0.3 Semantic versioning with change intents

R8 asks for semantic versions for the frontend and backend, where Claude stores each change's version increment in
a temp file and a script applies the bump.

**Design**

- **Versions.** `client/package.json` and `server/package.json` keep independent semver lines. They are at `0.1.0`
  today, and both go to `1.0.0` at the pilot launch ([P9.5](#p95-launch-checklist-and-runbooks)).
- **The temp store.** It is the `.changes/` folder: one small committed file per change, consumed and deleted by the
  release script. One file per change, rather than one shared file, means two parallel branches never conflict on
  the same lines. This is the Changesets pattern without its workspace requirement.

  ```md
  ---
  client: minor
  server: patch
  ---

  Store list and per-store menus.
  ```

- **Level rules.** They go into CLAUDE.md in a new "Versioning and branches" section:

  | Package | major                                                                                                                                                   | minor                                                                    | patch                                    |
  | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------- |
  | server  | a breaking contract change for the deployed client (a field removed or renamed, a changed meaning or error code); should not happen, given CLAUDE.md §2 | a new endpoint, field, error code, setting or migration adding behaviour | a fix, performance, refactor, logging    |
  | client  | a removed route, or persisted storage (`khanha_cart`, `khanha_cache`) reset without a migration                                                         | a new user-visible feature or screen                                     | a fix, copy, style or performance change |

  Docs-only changes need no intent.

- **Branches.** Feature branches → PR into `dev` (CI required; staging is the Supabase staging project, nothing deploys from `dev` until the AWS staging exists, which is brought forward, P8.5) → a release PR into
  `main` (production) → a back-merge PR into `dev`. Hotfixes branch off `main` as `hotfix/*`, carry their own intent
  and their own release run, and are back-merged the same way. Only the user merges into `main`. Migrations are
  immutable once merged into `dev`.
- **How Claude records it.** When a change touches `client/src`, `server/src`, `server/scripts`,
  `server/supabase/migrations` or a `package.json`, Claude runs
  `npm run change -- --client minor --server patch "summary"` before finishing. Three places enforce this:
  - a CLAUDE.md rule;
  - an added step at the end of `/post-change` (record the intent if one is missing);
  - `.claude/hooks/major-change-gate.js`, which reminds once per set of files when source changed but no new
    `.changes/*.md` exists.
- **Scripts** (Node, no dependencies), in `scripts/version/`, tested with `node --test` in the `repo` CI job:
  - `change.mjs` writes `.changes/<yyyymmdd>-<hhmmss>-<random>.md` and validates the levels.
  - `release.mjs` reads every intent, takes the highest level per package (major > minor > patch), and writes the
    new `version` into each `package.json` and `package-lock.json` directly (no `npm version`, so no lifecycle
    scripts and no git checks). It prepends `## <version> — <date>` with the summaries to `client/CHANGELOG.md` and
    `server/CHANGELOG.md`, deletes the consumed files, and writes a gitignored `release.json` with the tags to create
    (`client-v0.4.0`, `server-v0.5.3`). `--dry-run` only prints the plan. Before 1.0.0 it refuses a `major` without
    `--allow-major`, because a major is a red flag under the backward-compatibility rule.
  - `check.mjs` is the `version-intent` CI job, on pull requests only. Into `dev`, or from `hotfix/*` into `main`: it
    fails when package source changed without a new intent file, unless the PR has the `no-release` label (Dependabot
    PRs carry it). From `release/*` into `main`: it checks that `.changes/` is empty and that both versions are above
    the latest `client-v*` / `server-v*` tags.
- **When the bump happens.** Inside a **release PR**, never in a feature PR and never as a bot commit on `main` (a
  protected `main` would need a bypass token for that). `release.yml`'s `prepare` job (`workflow_dispatch`, `dry_run`
  on by default) branches `release/<date>` off `dev`, runs `npm run release`, commits the bump, the changelogs and the
  deleted intents, and opens the PR into `main`. The user merging that PR is the production approval. On the merge,
  the `tag-and-backmerge` job (`push` to `main`) creates the missing `client-vX` / `server-vY` tags and opens the
  back-merge PR `main` → `dev` (labelled `no-release`; conflict-free by construction, because `dev` never edits the
  `version` lines and the consumed intents are clean deletes). P8.5 hangs the production deploy off the tags. Both PRs
  are opened with a GitHub App token **(user)**, because PRs opened with `GITHUB_TOKEN` do not trigger CI; without
  the App, the workflow pushes the branch and prints the compare URL for the user to open.
- **Staging builds** from `dev` are tagged `dev-<sha7>` (plus a moving `dev`); `package.json` keeps the last released
  version, and `/api/health.commit` plus the version shown in Profile disambiguate. The 426 gate (P0.7) compares the
  numeric triple only, so staging is never "outdated" against a fresh `min_client_version`.
- **At runtime.** The versions are visible (P0.7): `GET /api/health` returns the server version and commit, and the
  client sends `X-Client-Version` and shows its version in Profile.

**Steps**

- [x] Add `.changes/README.md` (the format and the level rules), the three scripts with their `node --test` files,
      the root `package.json` scripts (`change`, `release`, `release:dry`, `change:check`), and the seeded
      `client/CHANGELOG.md` and `server/CHANGELOG.md`.
- [x] Add the CLAUDE.md "Versioning and branches" section, the `/post-change` step and the reminder in
      `major-change-gate.js`, with its `--self-test` extended for the new check. Point every `origin/main` in
      `.claude/**` at "the PR's base branch" (`origin/dev` for features, `origin/main` for hotfixes).
- [x] Add the `version-intent` CI job and `.github/workflows/release.yml` (`prepare` and `tag-and-backmerge`).
- [x] Record the first intent for P0 itself.

**Done when** two branches that both record intents merge without conflict, `npm run release:dry` shows one combined
bump per package, `release.yml` with `dry_run` prints the same plan, and a PR into `dev` that touches `server/src`
without an intent fails `version-intent`.

### P0.4 Configuration registry and no hardcoding

**Policy (R3).** It goes into CLAUDE.md §11 and the new `docs/CONFIGURATION.md`:

- **Business rules and operational limits** (quantities, windows, timeouts, thresholds, fees, intervals) live in
  site or store settings, with a default and bounds.
- **Deployment values** (ports, URLs, keys, TTLs, trust-proxy hops, and the session idle limit, which must equal
  Supabase's `inactivity_timeout`) are environment variables, read through `utils/env.ts` on the server and runtime
  env on the client (P0.6).
- **Platform and presentation constants** (validation bounds that mirror Supabase Auth or E.164, animation
  milliseconds, layout pixels, design tokens, regexes, storage key names) stay as named constants next to their use.
  They are not "hardcoding" under this policy; a parity test keeps the client's copy equal to the server's.
- **Seed and demo data** live in a fixture module, not in the seeding logic.
- **The client never mirrors a server rule.** It reads the rule from the API. The one allowed copy is
  `client/src/config/fallbacks.json`, used for the very first paint and for the platform constants above, and a test
  keeps it equal to the server's defaults.

**Design**

- **`GET /api/config`** (public; registered before the client-version gate; derived from the already-cached
  `getSettings()`, so it needs no second cache key and no second invalidation; the client uses
  `useResource({ key: 'config', persist: true })` through a new `useConfig()`) returns:

  ```ts
  interface ConfigDto {
    serverVersion: string;
    minClientVersion: string;
    features: Record<string, boolean>; // flags marked client_visible (P1.7); empty until then
    payment: { provider: string; publicKey: string | null } | null; // the P4 choice, or 'fake'; null until P5
    limits: { maxLinesPerOrder: number };
    polling: { orderMs: number; ordersMs: number; staffBoardMs: number };
    session: { idleDays: number }; // env SESSION_IDLE_DAYS, which must equal Supabase's inactivity_timeout
  }
  ```

  It loads in parallel with the page's own data (no waterfall). Until it arrives, and on the first visit only, the
  client uses the fallbacks.

- **Store rules travel with the menu.** `MenuResponse.rules = { maxQuantityPerItem, lowStockThreshold }` is an
  additive field. That covers the cart without an extra request, and these rules become per-store in P2.3.
- **Polling intervals come from `/api/config.polling`**, with the fallback file for the first paint. Server-driven
  `pollAfterMs` on order responses (so the server can back off under load) is deferred until
  [P9.1](#p91-load-testing-from-100-to-1000-concurrent) measures a need (principle 12).
- **Two bounds for each configurable limit.** zod keeps a fixed sanity bound (for example, at most 100 lines, to cap
  payloads). The configurable business bound (`max_lines_per_order`) is enforced in the service with the same
  `VALIDATION_ERROR` message style. The schema stays static and the business rule stays editable.
- **Settings storage.** New typed `site_settings` columns with check constraints, matching the existing pattern
  (schema-guard: prefer a column to a new table). `store_settings` arrives in P2.3. `min_client_version` is P0.7's
  column.

**Steps** (four PRs)

- [x] Migration: add `max_lines_per_order` (30, 1–100), `order_poll_ms` (4000), `orders_poll_ms` (8000) and
      `staff_board_poll_ms` (4000), the last three bounded to 2000–60000. Then `db:types`, the serializer, and
      `SiteSettingsDto` plus the admin form fields (the form renders from the `settingsRules.ts` registry).
- [x] Add `GET /api/config` (route, controller, service) and env `SESSION_IDLE_DAYS`. Add the `useConfig()` hook and
      `client/src/config/fallbacks.json`, plus a server test comparing the served defaults with that file and a unit
      test comparing the client's validation constants with the server's `schemas/limits.ts`. The three client poll
      constants go.
- [x] Add `MenuResponse.rules`; enforce `max_lines_per_order` in `createOrder` with zod's sanity bound at 100.
- [x] Move the seed data into a typed `server/scripts/seed-data.ts` fixture; seeding behaviour does not change. Read
      `PUBLIC_READ_TTL_MS` and `TRUST_PROXY_HOPS` from env. Read ports from env: `vite.config.ts` proxies to
      `VITE_API_PROXY_TARGET` (default `http://localhost:8000`) and listens on `VITE_DEV_PORT`, and `start.sh` reads
      `PORT` and `SUPABASE_URL` from `server/.env`. The defaults live in the `.env.example` files only. Name
      `APP_TITLE` once in `client/src/config/app.ts`.
- [x] CI guard: `scripts/ci/check-durations.mjs` fails on duration-looking literals (`\b\d+_000\b`) in
      `server/src/services/**`, `server/src/domain/**` and `client/src/features/**/*Rules.ts`. No ESLint
      `no-magic-numbers` rule: the grep catches the class of mistake that matters, and the rule is noisy.
- [x] Write `docs/CONFIGURATION.md` (the registry: key, tier, type, default, bounds, reader, editor) and add its row
      to CLAUDE.md §6.

**Done when** every A1 row marked P0.4 is resolved, the parity tests and the duration guard run in CI, and changing a
setting in `/admin` changes the behaviour with no deploy.

### P0.5 Error logging clean-up

R6. The logging base is already good (`docs/LOGGING.md`). This step makes upstream failures classifiable and traceable
across processes. Client-side crash reporting moves to [P1.6](#p16-rate-limiting-and-abuse-protection-v1), because
an unauthenticated write endpoint needs the rate limiter that lands there.

- [x] **Error classes** in `server/src/utils/errors.ts`:
  - `AppError`: expected, 4xx (existing).
  - `IntegrationError`: `provider`, `operation`, `retryable`, `cause`. It maps to 503 `UPSTREAM_UNAVAILABLE` with
    `Retry-After`, or 502 `PAYMENT_UNAVAILABLE` for the gateway (P5). Its first throwers are the Supabase transport
    failures (`utils/supabase.ts`, where PostgREST is unreachable) and Supabase Auth 5xx responses in
    `middleware/auth.ts`, so a database outage answers 503 quickly instead of 500 (P9.2 drill 2).
  - `InvariantError` (a programmer error: 500, logged at `error` with `invariant: true`) arrives with its first
    thrower, the worker in P1.2.

  The `errorHandler` maps them, and still logs each failure once.

- [x] **Log shape.** `err` carries the cause chain (pino's `errWithCause` serializer). Every error line carries
      `route`, `code`, `status` and `userId` (ids only; `storeId` from P2). The worker (P1.2) logs `jobId`,
      `eventId`, `eventType`, `queue` and `attempt` the same way. Nothing personal goes into message strings
      (existing rule).
- [x] **Redaction.** Add the provider-agnostic keys now: `signature`, `checksum`, `secret`, `apiKey`, `api_key`,
      `key_secret`, `webhookSecret`, `webhook_secret`, `vpa`, `pickupCode`, `pickup_code`, `customerPhone`,
      `customer_phone` and outgoing `authorization` headers, to `REDACT_PATHS`, with cases in `logging.safe.test.ts`.
      Provider-specific header names (`x-verify` and the like) are added with the adapter once P4 picks the provider.
- [x] Drop `INVALID_CREDENTIALS` from the server's `ErrorCode`: it is only ever synthesised on the client
      (`docs/API.md` records this).
- [x] Update `docs/LOGGING.md` with the error classes and the job log fields.

**Done when**

- an upstream failure logs once, with its cause chain, and answers the 503 envelope;
- a test proves that none of the new secret or PII keys reaches output.

Sentry remains an option for the client-side reporting in P1.6, but it adds a runtime host (CLAUDE.md §9) and about
25 KB gzip; see [Decisions needed](#decisions-needed).

### P0.6 Docker images and local compose

R16: the frontend and backend each get their own image.

**`server/Dockerfile`** (one image; the command picks the process)

```dockerfile
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# The supabase CLI devDependency downloads a binary in postinstall; the build does not need it.
RUN npm ci --ignore-scripts

FROM deps AS build
COPY . .
RUN npm run build

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT:-8000}/api/health || exit 1
CMD ["node", "dist/src/server.js"]
```

`worker` and `reconciler` use the same image with `command: ["node", "dist/src/worker.js"]` (and
`dist/src/reconciler.js`). When `sharp` arrives (P3.3), its install scripts must run for the platform binary, so drop
`--ignore-scripts` for it or use `npm rebuild sharp`.

**`client/Dockerfile`** (build once, promote the same image to staging and production)

- **Stage 1:** `node:24-alpine`, `npm ci`, `vite build --mode container`. That mode skips `vite.config.ts`'s
  required-env check (a committed `client/.env.container` holds placeholders), so the Supabase values are not baked
  in (see runtime env below).
- **Stage 2:** `nginxinc/nginx-unprivileged:alpine`, serving `dist/` with `client/nginx/default.conf.template`:
  - `try_files $uri /index.html` (SPA fallback);
  - `location /api/ { proxy_pass ${API_UPSTREAM}; }` (same-origin API, so the browser needs no CORS);
  - the cache headers already planned in DEPLOYMENT.md: `/assets/*` gets `public, max-age=31536000, immutable`,
    `index.html` gets `no-cache`, and `/images/*` gets a week;
  - gzip on;
  - security headers, included in **every** `location` (an `add_header` inside a location discards inherited
    ones): `X-Content-Type-Options`, `Referrer-Policy`, a `Permissions-Policy` with `camera=(self)` for the staff QR
    scanner, and a CSP with `default-src 'self'` plus the hosts CLAUDE.md §9 allows. The CSP ships as
    `Report-Only` first: the inline font `onload=` in `index.html` moves into `main.tsx` in this step, and enforcing
    is a later **(user)** decision once staging shows no reports;
  - a `HEALTHCHECK` on `/healthz`, and `runtime-env.sh` copied with `--chmod=755` (the exec bit is lost on some
    checkouts). `API_UPSTREAM` has no trailing slash, or nginx strips `/api`.
- **Runtime env.** On container start, `client/nginx/runtime-env.sh` (running as nginx's uid 101, which cannot
  write the html directory) writes `/tmp/runtime-env/runtime-env.js`
  (`window.__RUNTIME_ENV__ = { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, LOG_LEVEL, REQUEST_TIMEOUT_MS }`), and nginx
  serves it at `/runtime-env.js` through an `alias` with `no-cache`. It fails fast when a value is empty or contains
  a quote. `index.html` loads it as a classic `<script src>` before the module bundle: it is same-origin, about 200
  bytes and never blocks the bundle download. A new `lib/runtimeEnv.ts` reads `window.__RUNTIME_ENV__` first and
  then `import.meta.env`; `lib/supabase.ts`, `lib/logger.ts` and `services/api.ts` (`REQUEST_TIMEOUT_MS`) read
  through it. Development keeps `client/.env.<mode>` through an empty `client/public/runtime-env.js`.
  `vite.config.ts` keeps its "missing variables" check for every mode except `container`.

**`compose.yaml`** (repository root, production-like local runs)

- **Services:** `web` (port 8080), `api`, and later `worker`, `reconciler` and `minio` (P3.3). `api` sets
  `TRUST_PROXY_HOPS=1` because nginx is in front of it; `web` depends on `api` being healthy, because nginx resolves
  the upstream at start.
- **Supabase** stays `supabase start` on the host, and the containers reach it at `host.docker.internal:54321`
  (`extra_hosts: ["host.docker.internal:host-gateway"]` on Linux). If `@supabase/server` checks the JWT issuer, the
  API must reach Supabase at the browser's URL instead (`network_mode: host` on Linux): test this in the first hour
  and record the result in DEPLOYMENT.md.
- **Day-to-day development** keeps `./start.sh`, for Vite HMR and `tsx watch`. Compose is for end-to-end, load and
  failure tests.

**Steps**

- [x] Add both Dockerfiles, their `.dockerignore`s, the nginx template and entry script, and runtime env in
      `lib/supabase.ts` and `lib/logger.ts` (with a unit test for the precedence).
- [x] Add `compose.yaml` and the `images` job in `ci.yml` (build both images without pushing, `hadolint`, a smoke
      run of each, size assertions). No Trivy step: the registry scan in P8.2 covers the images that ship.
- [x] Update `docs/DEPLOYMENT.md`: replace "Future: Docker + nginx" with a "Containers" section, and add a README
      line.

**Done when**

- `docker compose up web api` serves the app on `http://localhost:8080` against local Supabase;
- the README demo script passes there;
- both images run as non-root with passing health checks;
- the web image is under 50 MB and the server image under 200 MB.

### P0.7 Health, readiness and client version

- [x] **Health and version.** `GET /api/health` returns `{ ok: true, version, commit }` (additive). The version is
      read from `package.json` at start, and the commit comes from the `GIT_COMMIT` build argument.
- [x] **Readiness.** `GET /api/ready` checks one cheap database round trip with a 1 s timeout. It answers 200
      `{ ready: true }`, or 503 `{ ready: false }` when the database cannot be reached, without going through the
      error handler. The load balancer checks this endpoint; liveness stays `/health`, so a database blip never
      restarts containers.
- [x] **Keep-alive.** `server.keepAliveTimeout` is 65 s and `headersTimeout` one second more (both env, with
      defaults). They must exceed the ALB's 60 s idle timeout, or the load balancer reuses closed sockets and returns
      sporadic 502s.
- [x] **Client version.** Vite `define` injects `__APP_VERSION__` and `__APP_COMMIT__` (also defined in the Vitest
      config). `services/api.ts` sends `X-Client-Version` on every request (same origin through the Vite proxy and
      nginx, so no preflight), and Profile shows the version.
- [x] **Client-version gate.** Migration: `site_settings.min_client_version` (`'0.0.0'`, semver check). Middleware
      reads `X-Client-Version` (validated against `^\d+\.\d+\.\d+(-[\w.]+)?$`; a missing or malformed header counts as
      the legacy `0.1.0`), compares the numeric triple with the cached settings and answers 426 `CLIENT_OUTDATED`:
      "A new version of KhaNha is available. Refresh the page to continue." Exemption is by mount order:
      `/health`, `/ready`, `/config` and later the webhooks are registered before the gate, so there is no path list
      (and no `OPTIONS` case: `cors()` answers preflights before the router). The server logs a 426 at `debug`,
      because a stale tab will keep asking. From here on, any release the old client cannot survive ships with a
      `min_client_version` bump.
- [x] **The client handles 426 centrally.** `request()` sets an "outdated" flag next to its 401 handling; `App.tsx`
      shows a top banner with a Refresh button; `useResource` stops polling once it has seen a 426 (otherwise a stale
      staff board would keep polling every 4 s with data on screen, because `ErrorState` only renders without data).
      The deployed V0 client, which lacks this, still shows the envelope's message in `ErrorState`, which is the
      intended fallback for the very first gated release.
- [x] **Defensive rendering.** A `statusMeta(status)` accessor returns `STATUS_META[status] ?? FALLBACK_STATUS_META`
      (its parameter typed as `string`, because the `Record<OrderStatus, …>` type would make the fallback dead code),
      and the same for every enum-keyed map, so an unknown future value renders as a neutral "Updating…" instead of
      crashing.
- [x] **Access lines** carry `clientVersion` (pino-http `customProps`).

**Done when**

- raising `min_client_version` makes an older build show the refresh banner and stop polling;
- `/api/ready` answers 503 while local Supabase is stopped, and `/api/health` still answers 200;
- Profile shows the version and commit.

### P0.8 Architecture decision records

Docs only, so it runs in parallel with P0.2–P0.3. ADR-002 (pgmq and pg_cron) and ADR-007 (compose on EC2) must be
accepted before P0.6 commits to compose.

- [x] Add `docs/adr/0000-template.md` (context, options, decision, consequences, status), and write ADR-001 to ADR-010
      from [Architecture decisions](#architecture-decisions) with status `Proposed`.
- [x] Add a CLAUDE.md §6 row: "a decision worth recording → `docs/adr/NNN-title.md`" (with
      `agent-skills:documentation-and-adrs`).
- [x] The user reviews them: each ADR moves to `Accepted`, or is amended. (ADR-003 last, for the provider only, on
      24 December 2026, #374; its money model is still open.)

**Done when** all ten ADRs are accepted or amended, and every later phase links to the ADRs it depends on.

## P1 — Platform core

**Goal:** give every later feature the shared machinery it needs: background jobs, audit, idempotency, snapshots,
rate limits and flags. **Items:** R23, R27, R28 (engine), R33 (v1). **Depends on:** P0. **Size:** L.

> **Done** (10 November 2026; `feat/P1` merged into `dev` as #40, and P1.8 after it). Seventeen pull requests on the
> `feat/P1` branch, then three from the closing `/break` run (#36, #37, #38). Its plan file is deleted. P1 also added
> the server-side idle sign-out ADR-011 left for it, and moved every amount to paise (ADR-004 as amended). Each
> subsection below opens with an **As built** note where the build differs from its text; the checkboxes under it
> are the original build list, not a to-do list.
>
> **Left for later:** a queue, an audit trigger and a rate-limit bucket each arrive with the feature that needs
> them; the 13-month `audit_log` purge ([P9.5](#p95-launch-checklist-and-runbooks)); a Redis-backed limiter, and with
> it the fail-open and fail-closed modes, when a third API instance exists (ADR-009); `GET /api/me/config` with the
> first client-visible flag targeted by role or user; the flags page ([P7.4](#p74-platform-admin-dashboard)); the
> `event_handled` table and `WORKER_CONCURRENCY_<QUEUE>` when a handler or a queue measures the need.

### P1.1 Error details and codes

> **As built:** the three detail shapes that predate P1 (item, replayed order, field) stay untagged, because the
> deployed client reads them by `code`; every new shape carries a `kind`, starting with `RateLimitDetails` (P1 PR 01).

Today `AppError.details` can only be `ItemErrorDetails`. Later phases need details for payments, policies, rate
limits and pickups.

- [ ] Widen `AppError.details` to a discriminated union, and mirror it in `client/src/types/api.ts`. The shape stays
      `details?`, and existing item errors keep exactly today's fields, so the change is compatible.

  ```ts
  type ErrorDetails =
    | { kind?: 'item'; menuItemId: string; name?: string; available: number } // today's shape, unchanged
    | { kind: 'rateLimit'; retryAfterSeconds: number }
    | { kind: 'policy'; policyVersion: number; refundPercent: number }
    | { kind: 'order'; orderNumber: number; status: string }
    | { kind: 'checkout'; expiresAt: string };
  ```

- [ ] Add each new code to `ErrorCode` as its phase lands (the list is in [A3](#a3-new-error-codes)), each with a
      factory in `utils/errors.ts` and a row in `docs/API.md`'s error table.

**Done when** `errorHandler` passes any details kind through untouched and the client narrows on `kind`.

### P1.2 Background jobs: outbox, queues and scheduler

> **As built:** one queue, `q_notifications`, created with its first consumer; no `event_handled`
> table; handled messages are deleted (`queue_delete`, not `queue_archive`); the queue wrappers are `queue_read`,
> `queue_delete`, `queue_retry`, `queue_dead_letter` and `queue_metrics`; a per-handler `concurrency` field instead of
> `WORKER_CONCURRENCY_<QUEUE>`; job durations on the log lines and queue depth in the worker's `/health` instead of
> metrics (P8.7); the A5 event names (`order.placed`, `order.preparing`, …) instead of `order.status_changed`.

R28 needs asynchronous work for notifications, analytics, expired holds and pickups, reconciliation, refund retries
and recommendations. ADR-002 chooses three pieces:

- **pgmq** (Supabase Queues) inside the existing Postgres, so that enqueuing is part of the same transaction as the
  state change;
- **a Node worker process** to consume the queues;
- **pg_cron** (Supabase Cron) for time-based triggers.

Nothing is added outside Supabase. Verify that both extensions are available on the Supabase plan tier and in the
local CLI stack before starting.

**Schema**

```sql
create extension if not exists pgmq;     -- check Supabase's docs for the schema each extension must live in
create extension if not exists pg_cron;

-- The durable event log: audit trail, replay source, analytics input.
create table public.domain_events (
  id uuid primary key default gen_random_uuid(),
  type text not null,                     -- 'order.ready'
  aggregate_type text not null,           -- 'order'
  aggregate_id uuid not null,
  store_id uuid references public.stores (id),
  payload jsonb not null,
  actor jsonb,                            -- { "type": "USER" | "WORKER" | ..., "id": uuid }
  request_id text,
  occurred_at timestamptz not null default now()
);
create index domain_events_aggregate_idx on public.domain_events (aggregate_type, aggregate_id, occurred_at);
create index domain_events_type_occurred_idx on public.domain_events (type, occurred_at);

-- Fan-out: an event type goes to every subscribed queue (pgmq is point-to-point).
create table public.event_subscriptions (
  event_type text not null,               -- 'order.ready', or a family such as 'order.*'
  queue_name text not null,
  primary key (event_type, queue_name)
);

-- Dead letters, for the admin console.
create table public.job_failures (
  id bigint generated always as identity primary key,
  queue_name text not null,
  message jsonb not null,
  attempts integer not null,
  last_error text not null,
  failed_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles (id) on delete set null
);
```

- **`emit_event(p_type, p_aggregate_type, p_aggregate_id, p_store_id, p_payload, p_actor, p_request_id)`**
  inserts the `domain_events` row. It then calls `pgmq.send()` once for every queue subscribed to the exact type or to
  its family. Every transition function calls it before returning, so the state change and its events commit
  together or not at all.
- **Queue wrappers.** `queue_read(p_queue, p_vt_seconds, p_qty)`, `queue_archive(p_queue, p_msg_id)`,
  `queue_retry(p_queue, p_msg_id, p_delay_seconds)` (via `pgmq.set_vt`) and
  `queue_dead_letter(p_queue, p_msg_id, p_error)` are `security definer` functions with `search_path = ''`, and
  `EXECUTE` goes to `service_role` only. That follows the existing lockdown rather than exposing the `pgmq_public`
  schema.
- **Queues** are created in the migration: `q_notifications`, `q_analytics`, `q_payments`, `q_media`,
  `q_recommendations`, `q_reconciliation` and `q_maintenance`.

**Worker** (`server/src/worker.ts` plus `server/src/jobs/*.ts`)

```ts
interface JobHandler<T> {
  queue: QueueName;
  concurrency: number; // env WORKER_CONCURRENCY_<QUEUE>, with a default
  visibilityTimeoutSec: number; // longer than the slowest expected run
  maxAttempts: number; // then dead-letter
  handle(message: QueueMessage<T>, ctx: JobContext): Promise<void>; // throws RetryableError | PermanentError
}
```

- **The loop, per queue.** Read a batch. When the queue is empty, back off from 1 s to 5 s. Each message is handled
  with a child logger that carries `jobId`, `eventId`, `eventType`, `queue` and `attempt`. Then:
  - on success, `queue_archive`;
  - on a retryable error, `queue_retry`, with a delay of `min(max, base × 2^(attempt−1))` ±20% jitter (base 5 s,
    max 15 min, per handler);
  - on a permanent error or the last attempt, `queue_dead_letter` plus one `error` log line.

  It logs once at that boundary and never logs and rethrows (CLAUDE.md §19).

- **Delivery is at least once.** Handlers must be idempotent through natural unique keys: one notification per
  (event, user, channel), one refund per (order, reason), and gateway calls carry our own reference and are looked up
  before any retry. A small `event_handled (event_id, handler)` table lets a handler skip cheaply, but it is only an
  optimisation, never the guarantee.
- **Operations.**
  - SIGTERM stops reading and waits for in-flight messages.
  - `GET :WORKER_HEALTH_PORT/health` reports the last successful poll per queue.
  - Metrics: processed, failed and dead-lettered counts, handler duration, and queue depth and oldest-message age
    (from `pgmq.metrics`).
- **Local development.** `start.sh` starts the worker next to the API with `npm run dev:worker`
  (`tsx watch src/worker.ts`). CLAUDE.md §18 lists it as a long-running process.

**Scheduler (pg_cron)**

- **Registered by migrations**, for example
  `select cron.schedule('expire-holds', '* * * * *', $$select public.expire_holds()$$)`. Each schedule either calls
  a SQL transition function (for work that needs no external call) or enqueues a message (for work that does, such
  as reconciliation).
- **Testable time.** Every time-based SQL function takes `p_now timestamptz default now()`. Tests call it with a
  chosen time instead of sleeping or back-dating rows. `cron.job_run_details` feeds a "cron job failed" alarm
  ([P8.7](#p87-observability)).

**Job catalog (R28)** — the engine lands here; each consumer lands with its feature.

| Job                                                                                                                       | Trigger                                                                         | Runs in                                            | Idempotency key                              | Phase                                           |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------- | ----------------------------------------------- |
| Notifications                                                                                                             | `order.*`, `refund.*`, `review.*` events → `q_notifications`                    | worker `jobs/notify.ts`                            | (event id, user, channel)                    | [P6.3](#p63-notifications)                      |
| Analytics aggregation                                                                                                     | terminal `order.*` events mark (store, day) dirty; nightly rebuild of yesterday | worker `jobs/analytics.ts`, SQL rebuild functions  | (store, business date)                       | [P7.1](#p71-analytics-pipeline)                 |
| Expired stock holds                                                                                                       | pg_cron every minute                                                            | SQL `expire_holds()`                               | the hold row's state                         | [P5.2](#p52-order-lifecycle-v2-and-stock-holds) |
| Expired pickup windows                                                                                                    | pg_cron every minute                                                            | SQL `expire_pickup_windows()`, then payout release | the order's state                            | [P5.9](#p59-sla-breaches-and-pickup-windows)    |
| Payment reconciliation                                                                                                    | pg_cron every 10 minutes, plus nightly settlement recon                         | the `reconciler` service                           | (run type, window)                           | [P5.10](#p510-payment-reconciliation-service)   |
| Refund retries                                                                                                            | `refund.requested` → `q_payments`, with backoff                                 | worker `jobs/refunds.ts`                           | the refund id (our reference at the gateway) | [P5.7](#p57-refunds)                            |
| Recommendation updates                                                                                                    | `order.collected` (incremental), nightly rebuild                                | worker `jobs/recommendations.ts`                   | (store, day)                                 | [P7.7](#p77-recommender-v1)                     |
| Also: acceptance timeouts, SLA breach detection, payout release, media variants, deal expiry, cleanup of idempotency keys | pg_cron / events                                                                | SQL functions / worker                             | per job                                      | P5, P3                                          |

**Steps**

- [ ] Migration: the extensions, `domain_events`, `event_subscriptions`, `job_failures`, `event_handled`, the queues,
      `emit_event` and the queue wrappers, with grants to `service_role` only and RLS on.
- [ ] Worker skeleton: the loop, registry, backoff, dead-lettering, health, metrics, shutdown, plus
      `npm run dev:worker` and `start:worker`. `InvariantError` (a programmer error: 500 `INTERNAL`, logged at
      `error` with `invariant: true`, P0.5) lands here with its first throwers, the impossible states of the loop.
- [ ] A first real consumer to prove the pipe: `order.placed` → an `info` log line, with a test that places an order
      and sees the message consumed.
- [ ] Emit `order.placed` and `order.status_changed` from today's `place_order` and `update_order_status` (additive:
      only a `perform public.emit_event(...)` line in a new version of each function).
- [ ] Add `docs/JOBS.md` (new doc: queues, subscriptions, schedules, handlers, retry policy, runbook links), and CLAUDE.md
      §6, §17 and §18 updates.

**Done when**

- killing the worker mid-message redelivers the message after its visibility timeout, and it is processed exactly
  once in effect;
- a handler that always fails lands in `job_failures` after `maxAttempts`, with one `error` log line;
- a transaction that raises leaves no event behind.

### P1.3 Audit log

> **As built:** no store-scoped `GET /api/stores/:storeId/audit` until memberships exist (P2.2); triggers
> on the tables that exist (`site_settings`, `orders.status`, `profiles.role`, `menu_items`, then `feature_flags`);
> stock changes are not audited by trigger (P3.5); the 13-month retention job waits for P9.5.

R27. This is the business record of who changed what, which the operational logs are not.

```sql
create type public.actor_type as enum ('USER', 'WORKER', 'RECONCILER', 'WEBHOOK', 'SCHEDULER', 'SYSTEM');

create table public.audit_log (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_type public.actor_type not null,
  actor_id uuid,                 -- profiles.id for USER, null for system actors
  actor_role text,               -- CUSTOMER / STAFF / MANAGER / OWNER / ADMIN at the time
  store_id uuid,                 -- for per-store audit views
  action text not null,          -- 'order.status_changed', 'menu_item.price_changed', 'store.paused', ...
  entity_type text not null,
  entity_id text not null,
  changes jsonb,                 -- { field: [old, new] }, PII fields masked
  reason text,
  request_id text
);
-- Keyed on id, the order GET /api/admin/audit pages in (P1 PR 07 rebuilt PR 06's occurred_at-keyed ones).
create index audit_log_entity_idx on public.audit_log (entity_type, entity_id, id desc);
create index audit_log_entity_type_idx on public.audit_log (entity_type, id desc);
create index audit_log_store_idx on public.audit_log (store_id, id desc);
create index audit_log_actor_idx on public.audit_log (actor_id, id desc);
```

- **Append-only.** Revoke `update, delete, truncate` on `audit_log` from `service_role`, so the API can only insert,
  and add a trigger that raises on update or delete as a second guard. Verify that service_role's privileges behave
  this way on hosted Supabase.
- **Where rows come from.**
  - Transition functions take `p_actor jsonb` and `p_request_id`, and call `audit(...)` in the same transaction.
  - A generic `audit_row_change()` trigger on sensitive tables records the diff: `stores`, `store_settings`,
    `catalog_items`, `menu_items` (price, availability, stock), `store_memberships`, `cancellation_policies`,
    `site_settings`, `feature_flags` and `payout_accounts`. It reads the actor from
    `current_setting('app.actor', true)`, which the RPCs set with `set_config(..., true)`. Route every audited write
    through an RPC, so no audited change can arrive without an actor.
- **What to audit.**
  - role and membership changes;
  - store settings, hours, pause and resume;
  - menu, price and stock changes;
  - order transitions, with actor and reason;
  - cancellations, refunds and payout releases;
  - site settings and flags;
  - policy versions;
  - when staff open a customer's phone number (privacy; [P6.4](#p64-staff-dashboard-v2));
  - admin support actions.
- **Reading it.** `GET /api/admin/audit?entityType&entityId&storeId&actorId&from&to&cursor` (platform `ADMIN`), and
  `GET /api/stores/:storeId/audit` (`MANAGER`/`OWNER` of that store). Both are cursor-paginated and never cached.
- **Retention.** 13 months online. Add monthly partitions once the table passes about 10M rows, and an optional export
  to S3.

**Done when** each listed action produces exactly one audit row with its actor and request id, and an `update` on
`audit_log` fails.

### P1.4 Idempotency keys

> **As built** (decision D4): not built in P1. `POST /api/orders` is already idempotent through
> `orders.idempotency_key`, and `POST /api/checkout` (P5.3) requires the same body field, `idempotencyKey`. The
> table, the middleware and the `Idempotency-Key` header wait for a write that the body field cannot cover.
> `IDEMPOTENCY_KEY_REUSED` stays 409, as shipped.

On a flaky 3G connection, a tap that timed out may still have succeeded. Every write that creates something or moves
money must be safe to retry.

```sql
create type public.idempotency_state as enum ('IN_PROGRESS', 'COMPLETED');
create table public.idempotency_keys (
  user_id uuid not null references public.profiles (id) on delete cascade,
  scope text not null,                 -- 'checkout', 'order.cancel', 'refund.manual', ...
  key text not null check (char_length(key) between 8 and 128),
  request_hash text not null,          -- sha256 of the canonical body
  state public.idempotency_state not null default 'IN_PROGRESS',
  response_status integer,
  response_body jsonb,
  locked_until timestamptz not null,   -- lease for IN_PROGRESS
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,     -- 24 h
  primary key (user_id, scope, key)
);
```

- **Middleware.** `idempotent(scope)` runs after `requireAuth` and `validate`. It requires the `Idempotency-Key`
  header on its routes and claims the row with `insert ... on conflict`:
  - an existing `COMPLETED` row with the same hash → replay the stored status and body;
  - the same key with a different hash → 409 `IDEMPOTENCY_KEY_REUSED` (as `POST /api/orders` shipped it);
  - `IN_PROGRESS` inside its lease → 409 `REQUEST_IN_PROGRESS`;
  - `IN_PROGRESS` with an expired lease → take it over. The business write underneath must itself be idempotent,
    for example `orders.idempotency_key` is unique, so a retry finds the order the crashed attempt created.
- **Routes:** `POST /api/checkout`, payment confirm and retry, order cancel, reject and accept, manual refunds, and
  reviews.
- **Client.** `request()` gains an `idempotencyKey` option. Checkout makes one UUID per payment attempt and keeps it in
  `sessionStorage` until the attempt resolves, so a retry after a timeout reuses it.
- **Cleanup.** pg_cron deletes expired rows daily.

**Done when** two identical `POST /api/checkout` calls made at the same moment with the same key produce one order,
and the second returns the first's response.

### P1.5 Order snapshots v2

> **As built:** the photo and the store name are snapshotted; `store_slug`, `currency`, `subtotal`,
> `discount_total`, `base_unit_price`, `deal_id` and `catalog_item_id` wait until something gives them a value (P2.1,
> P3.6, P5), and `menu_items.archived_at` waits for the first delete path (P3.4). Amounts move to paise in P1 (ADR-004).

R23. Order history must never change when the restaurant edits its menu.

Today `order_items` already snapshots `name` and `unit_price`, but `selectOrders()` joins `menu_items (image_url)` for
the line photo and `stores (id, name)` for the store name, so both change later.

- [ ] **Migration: new columns.**
  - `order_items.image_url`, `order_items.category`, and later `base_unit_price`, `deal_id` and `catalog_item_id`;
  - `orders.store_name`, `orders.store_slug` and `orders.currency` (default `'INR'`);
  - `orders.subtotal` and `orders.discount_total` (0 until deals), for receipts.

  Backfill `order_items.image_url` from the current `menu_items.image_url` (the best copy left) and `orders.store_name`
  from `stores`.

- [ ] **Writers.** A new version of `place_order` writes the snapshots. Later, `create_checkout`
      ([P5.2](#p52-order-lifecycle-v2-and-stock-holds)) also snapshots modifiers, deals, policy and commission.
- [ ] **Readers.** `selectOrders()` reads the snapshot columns and drops the `menu_items (image_url)` join, which is
      also a query saving. `OrderItemDto.imageUrl` keeps its name, but its meaning becomes "the photo at order time"
      (compatible; recorded in API.md).
- [ ] **Soft delete.** Menu items are archived instead of deleted (`menu_items.archived_at`): history keeps its FK
      targets, the menu hides archived rows, and `place_order` refuses them as `ITEM_NOT_FOUND`.
- [ ] **Media lifecycle** ([P3.3](#p33-images-on-s3)) never deletes an image variant that an order line references.

**Done when** changing an item's price, name and photo, and the store's name, after an order was placed leaves that
order's API response byte-for-byte the same (tested).

### P1.6 Rate limiting and abuse protection v1

> **As built** (ADR-009 as amended): the `express-rate-limit` limiter shipped in P0 stays (fixed windows,
> in memory) until a third API instance needs Redis, so there is no fail-open or fail-closed mode yet; the limits stay
> deployment env and only the client error sample rate is a site setting; the 429 carries
> `details: { kind: 'rateLimit', retryAfterSeconds }` and logs `warn` once per key per window (P1 PR 01); the buckets
> for routes that do not exist yet arrive with them.

R33, first layer. Campus Wi-Fi puts thousands of students behind a few NAT addresses, so per-IP limits must be
generous, and the real limits are per user.

- [ ] **Trust proxy.** Set `app.set('trust proxy', env.TRUST_PROXY_HOPS)`: 0 locally, and the number of proxies in
      front of the API in AWS (CloudFront + ALB + nginx). `req.ip` is then the real client, and a spoofed
      `X-Forwarded-For` is ignored when the hop count is 0 (tested).
- [ ] **Limiter.** Use `rate-limiter-flexible`, with an in-memory store now and a Redis store later, chosen by
      `RATE_LIMIT_STORE=memory|redis`. It is token buckets per key, and every limit is a setting (A2):

  | Bucket                    | Key        | Default                                             |
  | ------------------------- | ---------- | --------------------------------------------------- |
  | All API requests          | IP         | 600 per minute (NAT-friendly)                       |
  | `POST /api/auth/register` | IP         | 10 per hour                                         |
  | Checkout                  | user       | 10 per minute, 60 per day                           |
  | Payment confirm and retry | user       | 30 per minute                                       |
  | Pickup-code verification  | staff user | 20 per minute, plus a lock per order after 5 misses |
  | Reviews                   | user       | 10 per day                                          |
  | `POST /api/client-errors` | IP         | 30 per minute                                       |

- [ ] **Limits in the database** where correctness matters more than speed: at most N `PENDING_PAYMENT` orders per user
      (setting `max_active_checkouts_per_user`, default 2), checked inside `create_checkout`, so nobody can hoard
      limited stock with unpaid holds.
- [ ] **Response.** 429 `RATE_LIMITED` with `Retry-After`, `RateLimit-Policy` and `RateLimit` headers, and
      `details: { kind: 'rateLimit', retryAfterSeconds }`. The server logs `warn` once per key per window, not once
      per request.
- [ ] **Failure mode.** When the limiter's store is unavailable, reads fail open and auth and money writes fail closed
      (ADR-009).

- [ ] **Client error reporting** (moved here from P0.5, because it needs the limiter; no new dependency).
      `client/src/lib/errorReporter.ts` listens to `error`, `unhandledrejection`, `PageBoundary` and a new root
      `AppErrorBoundary`. It sends a batch to `POST /api/client-errors`: at most 5 per page load and 4 KB each,
      sampled by the site setting `client_error_sample_percent`, with query strings and anything token-like
      stripped, and with `X-Client-Version` and the route. The server validates the report, applies the
      `client-errors` bucket above, and logs `warn` `Client error`. Done when a thrown render error on a phone
      appears in the server log with the client version, the route and a stack. Sentry is the alternative
      ([Decisions needed](#decisions-needed)).

**Done when** a burst past each bucket gets 429 with correct headers, other users are unaffected, and 1000 simulated
users behind one IP stay under the IP bucket during the P9.1 load test.

The edge layer (WAF) is [P9.3](#p93-edge-protection-and-security-review).

### P1.7 Feature flags

> **As built:** flags are flipped through `PATCH /api/admin/flags/:key` (ADMIN), so the audit row names who
> flipped one; `GET /api/me/config` waits for the first client-visible flag targeted by role or user.

```sql
create table public.feature_flags (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{2,63}$'),
  description text not null,
  enabled boolean not null default false,
  client_visible boolean not null default false,
  rules jsonb not null default '{}',   -- { "storeIds": [...], "roles": [...], "percent": 0-100 }
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);
```

- **Evaluation.** `isEnabled(key, { userId, role, storeId })` runs on the server. It checks `enabled`, then the store
  and role lists, then a stable percentage (`hash(key + userId) mod 100`). It is cached like settings, and
  invalidated on write.
- **Client.** It gets the `client_visible` flags, already evaluated for the caller, through `GET /api/config`. A
  signed-in caller's flags come from `GET /api/me/config`, which is not persisted, because it is user-specific.
- **Planned flags:**
  - `modifiers` (P3)
  - `real_payments` (per store, P5)
  - `acceptance_flow`, `cancellation_by_customer` (P5)
  - `pickup_qr`, `notifications_push` (P6)
  - `reviews`, `usuals`, `recommendations` (P7)
  - `announcements`, `order_windows`, `notifications_whatsapp`, `whatsapp_chat`, `whatsapp_ordering` (P7-B)
- **Admin.** Flags are edited through SQL until the admin console gets its flags page ([P7.4](#p74-platform-admin-dashboard)).
  Every change is audited.

**Done when** a flag limited to one store changes behaviour for that store only, and the audit log shows who flipped
it.

### P1.8 Tooling: pnpm (after the phase merges)

> **Done** (#43 and #44; its plan file is deleted): two PRs into `dev`, pinned to pnpm
> 12.17.0. Three places differ from this section: the version is named (pnpm 12, the newest at least 7 days old); the settings
> (`engineStrict`, the release age, `overrides`, `allowBuilds`) live in a settings-only `pnpm-workspace.yaml` per root,
> not in `.npmrc`, which pnpm 12 reads only for registry and auth; and commands are `pnpm run <script>`, not the bare
> `pnpm <script>`.

Not part of the `feat/P1` branch: its own PR into `dev`, once `feat/P1` is in, so it never conflicts with phase PRs.

**Why.** Three independent package roots (root, `client/`, `server/`) each install their own `node_modules`. pnpm
keeps one content-addressable store per machine and hard-links into every `node_modules`, so a version installed
once is on disk once, across this repo and every other project on the laptop; `--frozen-lockfile` installs are faster
in CI. The repo stays three roots (no workspace) in this step: a workspace comes with the first shared package
(P2 types, P3 media).

**Step 1 — swap the package manager, per root.**

- `"packageManager": "pnpm@<version>"` in each `package.json` (corepack, shipped with Node 24, pins it for everyone);
  `.npmrc` keeps `engine-strict=true`; `pnpm-lock.yaml` replaces `package-lock.json` in all three roots.
- CI: every `actions/setup-node` gets `cache: pnpm` with `cache-dependency-path: <root>/pnpm-lock.yaml`, every
  `npm ci` becomes `pnpm install --frozen-lockfile` (`ci.yml`, `perf.yml`, `browsers.yml`, `release.yml`,
  `security.yml`); the Playwright cache key hashes the new lockfile.
- Dockerfiles: `corepack enable` then `pnpm fetch` + `pnpm install --frozen-lockfile --prod` (`--ignore-scripts`
  where `npm ci` had it); `compose.yaml` unchanged.
- `scripts/version/release.mjs` stops writing the version into the lockfile (`pnpm-lock.yaml` does not carry it);
  `version.test.mjs` follows. `.claude/hooks/major-change-gate.js` uncounts `pnpm-lock.yaml` instead of
  `package-lock.json` (`PR_UNCOUNTED` and its fixtures). `start.sh`, `server/scripts/db-push.sh` and
  `client/scripts/make-icons.mjs` call `pnpm`.
- Prose sweep: `npm run X` → `pnpm X`, `npx` → `pnpm dlx`/`pnpm exec`, in `README.md`, `CLAUDE.md`, `docs/`,
  `.claude/` (agents, skills, rules), `.changes/README.md`, the PR template, the `.env.example` comments.
- Change intent: `patch` for both packages (the Dockerfiles change what ships). The migrations job and the
  `version-intent` check are unaffected.

**Step 2 (later, with the first shared package) — workspace.** A root `pnpm-workspace.yaml`, one lockfile,
`pnpm --filter`, `pnpm deploy` in the Dockerfiles, and one CI cache path.

**Done when** a fresh clone installs with `pnpm install` in all three roots from the committed lockfiles, `ci-ok` is
green, both images build and pass `/healthz`, `pnpm release:dry` prints the same bump as before, and
`du -sh */node_modules` on a laptop with another pnpm project shows shared store links (`pnpm store path`).

## P2 — Multi-store and multi-branch

**Goal:** many restaurants, some of them chains with several branches, each with its own staff, hours, stock and
settings, served by one app. **Items:** R1, R3 (store settings), R26, R31, and the role split R11 depends on.
**Depends on:** P1. **Size:** L. **Flag:** none (the plan drops `multi_store_ui`).

> **Done** (#75, merged into `dev` on 12 November 2026). Its plan file is deleted. This section
> follows [ADR-001](../docs/adr/001-brands-own-stores.md) as amended (per-store memberships, the owner on the brand,
> brand templates). Where its text and `docs/` disagree, `docs/` describe what was built: the single-store API was
> removed inside the phase (no `default_store_id`, no `multi_store_ui` flag); a store with no weekly hours follows
> its manual switch alone; the resume after a timed pause is derived, with no sweep; SQL functions are tested in
> Vitest against local Supabase, not pgTAP.
>
> **Left for later:**
>
> | Not built in P2                                                                | Picked up by                                                            |
> | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
> | `stores.latitude` and `longitude`                                              | [P12.2](#p122-near-you)                                                 |
> | `stores.fssai_license_no`                                                      | [P9.4](#p94-compliance-checklist)                                       |
> | `rating` on the store payload and the store card                               | [P7.5](#p75-feedback-and-ratings)                                       |
> | An invite sent by email or to a phone number (today the inviter shares a link) | after the pilot, with the second notification channel (P6.3 sends none) |
> | Changing or removing a brand's owner                                           | [P7.4](#p74-platform-admin-dashboard), the Users section                |
> | `stores.acceptance_mode`                                                       | [P5.5](#p55-restaurant-acceptance-for-limited-items)                    |
> | A customer's `GET /api/orders?storeId=`                                        | the first screen that filters a customer's history by store             |
> | A pg_cron sweep that emits `store.resumed` when a timed pause ends             | the first consumer of that event                                        |
> | `date-fns-tz` (the schedule uses `Intl.DateTimeFormat` only)                   | a failing property test                                                 |

### Design (HLD)

- **Brands own stores.** A **brand** is the business (and, by default, the payee). A **store** is one physical pickup
  point: a branch, with its own address, hours, pause switch, stock, staff and settings. A single café is a brand with
  one store, so today's data migrates as exactly that.
- **Roles are memberships per store, and the owner is on the brand.** Manager and staff roles move out of
  `profiles.role` into memberships of one store; nobody but the owner reaches across stores. The brand's owner
  (`brands.owner_id`) is treated as `OWNER` of every store of the brand, with no membership rows. `profiles.role` keeps only platform-level meaning: `CUSTOMER` or `ADMIN`. `STAFF` survives for the transition
  (P2.7).
- **Every store-scoped route names its store** (`/api/stores/:storeId/...`). One middleware resolves the caller's
  memberships and permissions for that store, and every query inside goes through a scoping helper that adds
  `store_id`.
- **Legacy endpoints keep working inside the phase.** `GET /api/store`, `GET /api/menu`, `POST /api/orders` and
  `PATCH /api/orders/:id/status` serve the oldest store until the plan's PR 16 removes them (nothing is deployed
  before P8, so there is no contract release and no configured default store).

### P2.1 Brands and stores v2

```sql
create type public.store_status as enum ('DRAFT', 'ACTIVE', 'SUSPENDED', 'ARCHIVED');

create table public.brands (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  slug text not null unique check (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$'),
  description text not null default '',
  logo_url text,
  owner_id uuid references public.profiles (id) on delete set null,   -- the brand owner (ADR-001)
  status public.store_status not null default 'DRAFT',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index brands_owner_id_idx on public.brands (owner_id);

alter table public.stores
  add column brand_id uuid references public.brands (id),
  add column slug text unique,
  add column status public.store_status not null default 'ACTIVE',
  add column timezone text not null default 'Asia/Kolkata',
  add column address_line text,
  add column area text,                              -- grouping on the discovery page ("North campus")
  add column contact_phone text,
  add column created_at timestamptz not null default now(),
  add column updated_at timestamptz not null default now();
create index stores_brand_id_idx on public.stores (brand_id);
```

- **Migration (expand, in one file).** Add the columns as nullable, backfill (one brand for the existing store, with
  its name and slug; `stores.brand_id` and `slug` set), then set `brand_id` and `slug` to `not null`. No API runs
  between the steps. `latitude`, `longitude` and `fssai_license_no` wait for P12.2 and P9.4.
- **Public DTOs (additive).** `StoreDto` gains `slug`, `brand: { id, name, slug }`, `area`, `address`,
  `openState` (from P2.4) and `nextChangeAt`; `etaMinutes` (P6.1) and `rating` (P7.5) come with their phases. The new
  `StoreSummaryDto` is the lean card for lists.
- **Endpoints (public, cached, persisted on the client).**
  - `GET /api/stores?area=` → `{ stores: StoreSummaryDto[] }`, cache key `stores:list`.
  - `GET /api/stores/:storeRef`, where `storeRef` is an id or a slug → `{ store }`, key `store:<id>`.
  - `GET /api/stores/:storeRef/menu` → `MenuResponse` plus `rules`, key `menu:<storeId>`.

  Every write that changes one of them invalidates its key (CLAUDE.md §2c), and each cached read ships with the test
  that fails without its invalidation, as `menu-cache.test.ts` does today.

- **Legacy.** `GET /api/store` and `GET /api/menu` return the oldest store's data until the plan's PR 16 removes
  them.
- **Seed.** Two brands: one with a single café, and one chain with two branches in different areas. Also their
  owners, store memberships, hours and one closed-day exception, so every P2 flow can be demonstrated.

### P2.2 Memberships and store roles

```sql
create type public.store_role as enum ('MANAGER', 'STAFF');   -- OWNER is the brand's owner, not a row

create table public.store_memberships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  store_id uuid not null references public.stores (id) on delete cascade,
  role public.store_role not null,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null,
  unique (user_id, store_id)
);
create index store_memberships_store_id_idx on public.store_memberships (store_id);

create table public.store_invites (         -- by email; the inviter shares the link (nothing sends mail before P6.3)
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  role public.store_role not null,
  email text not null check (email = lower(email) and char_length(email) between 3 and 320),
                                            -- the account that may accept it
  token_hash text not null unique,          -- sha-256 of the token, which is shown once
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references public.profiles (id) on delete set null,
  revoked_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  check (expires_at > created_at),
  check (accepted_at is null or revoked_at is null)
);
create unique index store_invites_open_email_key
  on public.store_invites (store_id, email) where accepted_at is null and revoked_at is null;
create index store_invites_store_id_idx on public.store_invites (store_id);
create index store_invites_created_by_idx on public.store_invites (created_by);
create index store_invites_accepted_by_idx on public.store_invites (accepted_by);
```

**Permissions** (`server/src/domain/permissions.ts`) are one capability map, the single source of truth, unit-tested
as a matrix. The full target matrix is below; P2 adds only the rows its routes check (the plan's six), and each later
phase adds its own:

| Capability                                                                          | STAFF                       | MANAGER   | OWNER (the brand's owner) | Platform ADMIN |
| ----------------------------------------------------------------------------------- | --------------------------- | --------- | ------------------------- | -------------- |
| `orders.view`, `orders.transition`, `pickup.verify`                                 | ✓                           | ✓         | ✓                         | view only      |
| `orders.viewCustomerPhone` (audited)                                                | ✓                           | ✓         | ✓                         | ✗              |
| `stock.update`                                                                      | when `staff_can_edit_stock` | ✓         | ✓                         | ✗              |
| `store.pause`                                                                       | ✓                           | ✓         | ✓                         | ✓ (support)    |
| `listings.edit`, `deals.edit`, `hours.edit`, `policy.edit`, `settings.edit`         | ✗                           | ✓         | ✓                         | ✗              |
| `team.manage`                                                                       | ✗                           | own store | ✓                         | ✓              |
| `catalog.edit`, `payouts.view`, `analytics.brand`                                   | ✗                           | ✗         | ✓                         | view           |
| `analytics.store`, `reviews.manage`, `audit.store`                                  | ✗                           | ✓         | ✓                         | ✓              |
| `stores.onboard`, `stores.suspend`, `settings.site`, `flags.edit`, `refunds.manual` | ✗                           | ✗         | ✗                         | ✓              |

- **Middleware.** `requireAuth` loads the profile, its memberships and the brands it owns in one query, into
  `req.user`. `requireStore(capability)` reads `:storeId` and answers:
  - a store that does not exist, or one that is not `ACTIVE` where the caller is not its member, its brand's owner or
    an admin → 404;
  - a visible store where the caller lacks the capability → 403 `FORBIDDEN`;
  - otherwise it sets `req.store`.

  Inside, resources of another store, such as an order id that belongs elsewhere, answer 404, never 403 (CLAUDE.md
  §10).

- **Scoping helper.** `scoped(req).from('orders')` returns a builder that already has `.eq('store_id', req.store.id)`.
  An ESLint `no-restricted-syntax` rule flags `supabaseAdmin.from('orders' | 'menu_items' | ...)` outside the service
  files that own those tables.
- **Where users land.** `homeFor(user)` sends platform admins to `/admin`, owners and managers to `/manage`, staff to
  `/staff`, and customers to `/`. With several stores, the page opens with a store switcher.
- **Team API** (`team.manageStaff`, `team.manageManagers`). `GET /api/stores/:storeId/members` and `POST .../invites`
  (an email and a role). `DELETE .../members/:membershipId`. A manager manages staff; only the owner or an admin
  manages managers. An invite yields a link the inviter shares, and accepting needs a signed-in account with that
  email. Invites are accepted through `POST /api/me/invites/accept`, with the token in the body, never in a path that
  is logged. Follow-up: verify email ownership at sign-up (invites are bound to an email that sign-up does not verify, so whoever holds the token and registers with that email can accept it). Every change is audited. Removing a membership never removes the brand's owner, because the owner is not a membership. A brand can still
  have no owner: the one the P2 migration creates starts without one, and deleting the owner's profile clears
  `owner_id` (`on delete set null`). Setting `brands.owner_id` is an admin action.

### P2.3 Store-scoped orders and settings

```sql
create type public.acceptance_mode as enum ('AUTO', 'LIMITED_ITEMS', 'ALL');   -- used from P5.5

create table public.store_settings (
  store_id uuid primary key references public.stores (id) on delete cascade,
  max_quantity_per_item integer not null default 10 check (max_quantity_per_item between 1 and 50),
  low_stock_threshold integer not null default 5 check (low_stock_threshold between 0 and 50),
  staff_order_list_limit integer not null default 100 check (staff_order_list_limit between 1 and 500),
  staff_can_edit_stock boolean not null default true,
  last_order_minutes_before_close integer not null default 15 check (last_order_minutes_before_close between 0 and 120),
  -- P5, P6 and P3.6 add their own columns (acceptance, pickup window, SLA, ETA, tokens, surplus); see A2.
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);
```

- **Settings.** One row per store, created by the same transaction that creates the store. It is read through
  `getStoreSettings(storeId)` (cached per store, invalidated on write), and edited with
  `PATCH /api/stores/:storeId/settings` (`settings.edit`; zod bounds that mirror the check constraints).
- **Orders.**
  - `GET /api/stores/:storeId/orders?status=` is the new staff list, scoped and capped by
    `staff_order_list_limit`.
  - The customer's `GET /api/orders` keeps listing their own orders across stores, with an optional `storeId`
    filter.
  - `GET /api/orders/:id` stays owner-or-member.
  - Legacy staff clients calling `GET /api/orders` with `role = 'STAFF'` get the orders of every store they belong
    to, until the contract step.
- **Transitions.** `PATCH /api/stores/:storeId/orders/:orderId/status` checks membership. The legacy
  `PATCH /api/orders/:id/status` resolves the order's store and applies the same check.
- **Rules come from the store.** `MenuResponse.rules` now reads `store_settings`. `createOrder`'s quantity cap and
  the client's `lineLimit` both come from it, so the `MAX_QUANTITY_PER_ITEM` / `MAX_LINE_QUANTITY` pair is gone
  ([A1](#a1-hardcoded-values-inventory)).
- **Index** for store-scoped lists: `orders (store_id, status, created_at desc)`.

### P2.4 Operating hours and special schedules

R31: weekly hours, several intervals a day (lunch and dinner), intervals past midnight, and exceptions for festivals,
exam weeks, extra hours or closures.

```sql
create table public.store_hours (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  day_of_week smallint not null check (day_of_week between 1 and 7),   -- ISO: 1 = Monday
  opens_at time not null,
  closes_at time not null,              -- closes_at <= opens_at means the interval runs past midnight
  check (opens_at <> closes_at)
);
create index store_hours_store_day_idx on public.store_hours (store_id, day_of_week);

create type public.schedule_exception_kind as enum ('CLOSED', 'SPECIAL_HOURS');
create table public.store_schedule_exceptions (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  kind public.schedule_exception_kind not null,
  opens_at time,
  closes_at time,
  label text not null check (char_length(label) between 2 and 60),     -- "Diwali", "Exam week late hours"
  check ((kind = 'CLOSED') = (opens_at is null and closes_at is null))
);
create index store_schedule_exceptions_store_dates_idx on public.store_schedule_exceptions (store_id, starts_on, ends_on);
```

**Rule** (`server/src/domain/schedule.ts`, a pure function):
`openState(store, hours, exceptions, now) → { state, nextChangeAt, label }`.

- For the local date in the store's `timezone`:
  - any `CLOSED` exception covering it closes the day;
  - otherwise the `SPECIAL_HOURS` exceptions covering it replace the weekly intervals. Extra hours are expressed as
    a special-hours day that includes them.
- Yesterday's past-midnight interval also counts.
- The states are `OPEN`, `CLOSING_SOON` (display only), `CLOSED`, `PAUSED` (P2.5) and `UNAVAILABLE` (store not
  `ACTIVE`).
- New orders are accepted while `OPEN` or `CLOSING_SOON`, and only until `closes_at - last_order_minutes_before_close`.
- Time zones are computed on the server only. Prefer the built-in `Intl.DateTimeFormat` with `timeZone` (Node 24
  ships full ICU, and India has no DST, so a small offset helper suffices); add `date-fns-tz` only if a test shows a
  gap. Zero client bytes either way. The client shows `openState` and `nextChangeAt` exactly as it receives them.

```mermaid
flowchart TD
  Now["now, in the store time zone"] --> Status{"store ACTIVE?"}
  Status -->|"no"| Off["UNAVAILABLE"]
  Status -->|"yes"| Pause{"paused right now?"}
  Pause -->|"yes"| Paused["PAUSED until paused_until"]
  Pause -->|"no"| Ex{"exception covering today?"}
  Ex -->|"CLOSED"| Closed["CLOSED with its label"]
  Ex -->|"SPECIAL_HOURS"| Win["intervals from the exception"]
  Ex -->|"none"| Week["weekly intervals for today,<br/>plus yesterday past midnight"]
  Win --> In{"inside an interval?"}
  Week --> In
  In -->|"no"| Closed2["CLOSED, with the next opening time"]
  In -->|"yes"| Soon{"before the last-order cutoff?"}
  Soon -->|"no"| Last["CLOSED for new orders"]
  Soon -->|"yes, but close is near"| CS["CLOSING_SOON"]
  Soon -->|"yes"| Open["OPEN"]
```

- **API.** `GET /api/stores/:storeId/hours` is public (weekly hours plus upcoming exceptions).
  `PUT /api/stores/:storeId/hours` replaces the weekly set atomically in one RPC.
  `POST` and `DELETE /api/stores/:storeId/schedule-exceptions` add and remove exceptions (`hours.edit`). Every write
  invalidates `store:<id>` and `stores:list`, and is audited.
- **Placing orders.** The check service computes `openState` and refuses with `STORE_CLOSED`, now carrying
  `nextChangeAt` in the message, such as "Campus Cafe opens at 9:00 AM".
- **Migration.** `stores.is_open` becomes a manual "closed now" override (an emergency close that is not a pause),
  so `StoreDto.isOpen` keeps its meaning: it is now computed as `openState ∈ {OPEN, CLOSING_SOON}`.
- **UI.**
  - The `/manage` hours editor has a week grid with add and remove interval, a copy-to-all-days shortcut, and a
    special-day list with presets ("Closed for Holi", "Late hours").
  - Store cards and the store page show the state: "Closes at 9 PM", "Opens tomorrow at 8 AM", "Closed for Diwali".
- **Tests** (property-based with `fast-check`):
  - intervals past midnight, exceptions over weekly hours, CLOSED over SPECIAL_HOURS;
  - the day of a clock change, even though India does not change clocks (the code is generic);
  - `nextChangeAt` always in the future;
  - the cutoff boundary to the minute.

### P2.5 Pause accepting orders

R26.

```sql
alter table public.stores
  add column accepting_orders boolean not null default true,
  add column paused_until timestamptz,          -- null while paused = until someone resumes
  add column pause_reason text check (char_length(pause_reason) <= 120),
  add column paused_by uuid references public.profiles (id) on delete set null;
```

- **API.** `POST /api/stores/:storeId/pause { minutes | until, reason? }` and `POST .../resume` (`store.pause`,
  audited, both emitting events). The presets are 15, 30 and 60 minutes, and "until I resume".
- **Placing orders.** The checkout service refuses a paused store with 409 `STORE_PAUSED`: "Campus Cafe has paused
  new orders. Back at 3:40 PM." `place_order` and later `create_checkout` re-check
  `accepting_orders or paused_until < now()` inside the transaction, so a pause that lands during a checkout can
  never slip an order through on a stale cache (the per-instance cache TTL only delays the badge).
- **Paid orders are honoured.** A pause stops new checkouts only. Orders already paid, and holds already started,
  complete normally.
- **Auto-resume.** It is derived, and needs no job to lift the pause. A pg_cron sweep emits `store.resumed` when
  `paused_until` passes, for notifications and analytics only.
- **UI.**
  - The staff header gets a pause toggle with the presets and the remaining time.
  - Customers see "Paused · back at 3:40 PM" on the card and store page, and checkout is disabled with that reason.
  - Carts are kept.

### P2.6 Store discovery and per-store cart

- **Routes** (`App.tsx` routes plus `SHELL_BY_ROUTE`):
  - `/` → the store list (`StoreCard` gains a compact variant: photo, name, open state, ETA, rating), grouped by
    `area`. When only one store is active, it goes straight to today's single-store Home.
  - `/s/:storeSlug` → the store page, and `/s/:storeSlug/menu` → its menu.
  - The legacy `/menu` redirects to the oldest store's menu (PR 16 removes the old routes).
  - `/staff` (with a store switcher) and `/staff/:storeSlug`.
- **Data hooks.** `useStores()` and `useStoreMenu(storeRef)` are `useResource` with `persist: true`, keyed
  `stores` and `menu:<storeId>`. Bump `CACHE_PREFIX` to `khanha_cache:v2:`, because the menu shape gains `rules`.
- **Cart.** `cartStore` moves to v2 (`khanha_cart`, version 2):
  - It holds `{ storeId, storeSlug, storeName, lines }`, and `migrate` gives v1 carts the oldest store.
  - Adding an item from another store opens a sheet: "Start a new cart? Your cart has items from Campus Cafe"
    (Replace or Keep).
  - `Order Again` switches to the order's store, after the same confirmation.
- **Budgets.**
  - The store list is the new LCP candidate on `/`, so its first card photo loads eagerly with a 400px `srcset`, and
    the rest lazily.
  - The `/` payload stays under about 8 KB of JSON for 20 stores (lean `StoreSummaryDto`).
  - perf-auditor re-baselines `/`.

### P2.7 Compatibility and contract

> **As built:** nothing is deployed before P8, so there is no contract release, no 14-day wait and no
> `min_client_version` bump. The old routes serve the oldest store while P2 is built, and the plan's last PR (16)
> removes them.

Until PR 16, the old calls keep working:

| Legacy call                          | Serves until PR 16                                                          |
| ------------------------------------ | --------------------------------------------------------------------------- |
| `GET /api/store`, `GET /api/menu`    | the oldest store                                                            |
| `POST /api/orders` without `storeId` | an order at the oldest store                                                |
| `GET /api/orders` as `STAFF`         | orders of the stores the caller is a member of                              |
| `PATCH /api/orders/:id/status`       | the membership-checked transition                                           |
| `UserDto.role = 'STAFF'`             | still reported for migrated staff, so the V0 client routes them to `/staff` |

**PR 16 (the contract):**

- [x] Remove the legacy endpoints (announced in API.md as "Removed in P2").
- [x] Migrate each `profiles.role = 'STAFF'` user to `CUSTOMER`, since the membership now holds their access. The
      enum value stays, unused.
- [x] Remove `requireStaff`.
- [x] Record a server minor bump with a CHANGELOG note. It is not a major, because no deployed client calls the
      removed routes.

**Tests for P2**

- **Tenant isolation.** Staff of store A get 404 for store B's orders and 403 on store B's management endpoints. A
  brand owner reaches every branch, and a store manager reaches one.
- **Roles.** The capability matrix is covered cell by cell.
- **Legacy.** Every legacy endpoint still passes its old suite unchanged.
- **Pause race.** A pause during an in-flight checkout either lets it complete or refuses it with `STORE_PAUSED`,
  never half-done.
- **Schedule.** The property tests in P2.4.
- **Cart.** Migration from v1, and replacing the cart across stores.

**Docs:** ARCHITECTURE (multi-store flows, ER diagram), API (new endpoints, deprecations), SCHEMA, PERMISSIONS
(memberships and the matrix), FRONTEND_STRUCTURE (routes, stores), BACKEND_STRUCTURE, COMPONENTS (`StoreCard`
variant), CONFIGURATION (store settings), README (demo script for two stores).

## P3 — Catalog, menu management and media

**Goal:** restaurants run their own menus (items, photos, customisations, stock, deals) from the dashboard, and chains
edit an item once for every branch. **Items:** R1 (multi-branch catalog), R4.2.1, R11.2 (menu and stock), R17, R24.
**Depends on:** P2, and P8.3 for the staging bucket. **Size:** L. **Flag:** `modifiers`.

> **Done** (every PR merged on `feat/P3`, then into `dev`; the last, 12b, on 14 December 2026). Its plan file is
> deleted. P3.1 below is the brand template of [ADR-001](../docs/adr/001-brands-own-stores.md) as amended (a live
> catalog with per-store overrides was rejected there). P3.2 to P3.5 below still say "brand" and `catalog_items` in
> places: where this section and `docs/` disagree, `docs/` describe what was built. The user decided (12 November 2026) that P3.6 waits for P5.9 and that a brand's owner opens and publishes branches from `/manage`.
>
> **Left for later:** P3.6 (surplus and deals) whole, after P5.9; a `menu_categories` table when a category needs data
> of its own; HEIC uploads and drag-to-reorder on a measured need; `stock_movements` rows for sales if P7.1's reports
> need one table; brands and owners created by the admin console (P7.4; the seed creates them until then);
> `stock.low` and `media.processed` events when something consumes them.

### P3.1 Catalog for multi-branch brands

A brand keeps a **template**, and a store is a copy of it ([ADR-001](../docs/adr/001-brands-own-stores.md) as
amended). What the brand sells is set once in the template; each new branch starts from a copy and then changes
anything freely, so there is no override layer.

```sql
-- The template is a store row that can never be public (ADR-001).
alter table public.stores
  add column is_template boolean not null default false,
  add constraint stores_template_is_draft check (not is_template or status = 'DRAFT');
alter table public.brands
  add column template_store_id uuid references public.stores (id);

alter table public.menu_items
  add column template_item_id uuid references public.menu_items (id) on delete set null,   -- lineage
  add column diet public.diet_marker,                                 -- 'VEG' | 'NON_VEG' | 'EGG'
  add column archived_at timestamptz,
  add column image_variants jsonb,                                    -- { "400": url, "900": url }
  alter column image_url drop not null;                               -- a new item may have no photo yet
create index menu_items_template_item_id_idx on public.menu_items (template_item_id);
```

- **The template is a store that is never public.** The brand points at one `stores` row marked `is_template`, which
  can never become `ACTIVE`. Its menu and settings live in the same tables as any store's, so there are no template
  tables, and the owner edits it with the same screens. Only the brand's owner reaches it; it has no members, and an
  invite to it is refused.
- **Copy at creation, push on demand.** The brand's owner opens a branch from `/manage`; it starts as an unlisted
  draft, and the owner publishes it once it has an address, weekly hours and an available item. A new store is created as a copy of the template's menu and
  its settings columns (P2 keeps them on `stores`). A later template edit reaches only stores created after it, unless the owner pushes it to chosen
  stores; a push overwrites the pushed fields in those copies and is audited (`template.push`, owner only).
- **Lineage.** Each copied item keeps `template_item_id`, so analytics compare the same dish across stores after a
  rename or a price change. `category` stays text on the item.
- **The API shape does not change.** `MenuItemDto` keeps its fields and gains `diet` and `imageSrcSet`. Carts and
  orders keep using `menu_items.id`. Money is paise in the database, rupees at the API (ADR-004 as amended).
- **Today's café** becomes a brand with one store: its menu is both the template and the store's copy (the
  migration's backfill).
- **Differences from this section's earlier text** (live `catalog_items`, `menu_categories`, `price_override`,
  `base_price`, `prep_offset_minutes`, `requires_acceptance`): none of these was built; `docs/SCHEMA.md` and
  `docs/API.md` describe what was.

### P3.2 Modifiers

R24, for example "Extra cheese +₹20" or a milk choice.

```sql
create table public.modifier_groups (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),    -- "Add-ons", "Size", "Milk"
  min_select integer not null default 0 check (min_select >= 0),
  max_select integer not null default 1 check (max_select >= 1),
  sort_order integer not null default 0,
  archived_at timestamptz,
  check (min_select <= max_select)
);
create table public.modifier_options (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.modifier_groups (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  price_delta integer not null default 0 check (price_delta between -10000 and 10000),  -- "Small -₹20" is allowed
  is_default boolean not null default false,
  is_available boolean not null default true,
  sort_order integer not null default 0,
  archived_at timestamptz
);
create table public.catalog_item_modifier_groups (
  catalog_item_id uuid not null references public.catalog_items (id) on delete cascade,
  group_id uuid not null references public.modifier_groups (id) on delete cascade,
  sort_order integer not null default 0,
  primary key (catalog_item_id, group_id)
);
create table public.order_item_modifiers (          -- snapshots, like order_items
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null references public.order_items (id) on delete cascade,
  modifier_option_id uuid references public.modifier_options (id),
  group_name text not null,
  option_name text not null,
  price_delta integer not null
);
create index order_item_modifiers_order_item_id_idx on public.order_item_modifiers (order_item_id);
alter table public.order_items add column base_unit_price integer;   -- price before modifiers, for receipts
```

- **Pricing** (`server/src/domain/pricing.ts`, pure and property-tested) is one function, used by the checkout quote
  and by checkout itself.
  - `unitPrice = listingPrice + Σ selected price_delta`, and the result must be ≥ 0.
  - `lineTotal = unitPrice × quantity`.
  - Every attached group needs `min_select ≤ selected ≤ max_select`. Each option must belong to one of the item's
    groups and be available.
  - When a required group has no selection and has a default option, the default applies. This keeps old clients
    working.
  - Otherwise 400 `MODIFIER_REQUIRED` ("Choose a size for Cold Coffee"), with details naming the item.
  - `order_items.unit_price` includes the modifiers, so totals and `line_total` keep today's meaning.
- **Cart line identity.** `lineKey = menuItemId + ':' + sortedOptionIds.join(',')`. Two Cold Coffees with different
  milk are two lines. **Stock limits apply per menu item across all its lines**: `cartRules.lineLimit` works from
  the item's remaining allowance, not the line's. This is a subtle rule; test it.
- **Checkout request (additive).** `items[].modifierOptionIds?: string[]`. `mergeDuplicateItems` merges by
  `lineKey`, not by `menuItemId`.
- **Menu payload.** Modifier groups are listed once at the top level (`modifierGroups: { [id]: group }`), and items
  refer to them by id, which keeps `GET /menu` lean when many items share "Add-ons". Menu JSON for a 60-item store
  stays under about 25 KB before gzip.
- **UI.**
  - `ItemDetailSheet` gains a `ModifierPicker`: radio buttons when `max_select = 1`, checkboxes otherwise. It shows a
    live price and inline "Choose one" errors, with 44px targets.
  - An item with required choices shows "Customisable" under its price. Its `AddControl` opens the sheet instead of
    adding directly.
  - Cart lines, the checkout summary, `OrderCard` and the order page list the chosen options under the line.
  - `useReorder` re-adds the same options when they are still available and names the ones it had to drop.
- **Admin.** `/manage` edits modifier groups (brand-wide) and attaches them to items. The endpoints are
  `GET/POST/PATCH /api/brands/:brandId/modifier-groups` and
  `PUT /api/brands/:brandId/catalog-items/:itemId/modifier-groups`.

### P3.3 Images on S3

R17. Photos move from the bundle to S3, and restaurants upload their own.

- **Bucket and CDN** ([P8.3](#p83-media-bucket-and-cdn)): the private bucket `khanha-media-<env>-<account_id>` is served
  through CloudFront (OAC) at `/media/*` **on the app's own origin**. `img-src 'self'` still holds, and no new runtime
  host is needed for viewing.
- **Keys are content-addressed**: `brands/<brandId>/items/<catalogItemId>/<sha256-prefix>-<width>.webp`. Each object
  gets `Cache-Control: public, max-age=31536000, immutable`, so a new photo is a new URL and nothing is ever stale.

```mermaid
sequenceDiagram
  autonumber
  actor M as Manager
  participant SPA as Manage app
  participant API as API
  participant S3 as S3
  participant DB as Postgres
  participant W as Worker
  M->>SPA: choose a photo
  SPA->>SPA: downscale to 2000px max on a canvas (saves upload data)
  SPA->>API: POST /api/brands/:brandId/media/uploads (type, size, target)
  API->>DB: media_uploads row, PENDING
  API-->>SPA: presigned POST (exact key, content-length-range, content-type)
  SPA->>S3: upload the original
  SPA->>API: POST .../uploads/:uploadId/complete
  API->>DB: emit media.uploaded
  DB-)W: q_media message
  W->>S3: read the original
  W->>W: sharp: auto-rotate, strip metadata, 400w and 900w WebP
  W->>S3: write the variants (immutable cache headers)
  W->>DB: set image_url and image_variants, invalidate menus, emit menu.changed
```

- **Validation.**
  - Allowed input types are JPEG, PNG, WebP and HEIC (iPhone), at most 8 MB, checked by the presign policy.
  - The worker re-checks the real type from the bytes with `sharp` metadata.
  - SVG is rejected (script payloads).
  - The maximum is 6000×6000 px.
  - Re-encoding strips hidden payloads and EXIF location data.
- **Upload CSP.** The browser uploads straight to the bucket's S3 endpoint, which is one new `connect-src` /
  `form-action` host (a CLAUDE.md §9 change, see [Docs and rule changes](#docs-and-rule-changes)). The alternative,
  proxying uploads through the API, avoids the host but puts upload bandwidth on the API instances. Decide in
  [Decisions needed](#decisions-needed).
- **Serving.** `MenuItemDto.imageSrcSet` is built by the server from `image_variants`
  (`"/media/...-400.webp 400w, /media/...-900.webp 900w"`). `FoodPhoto` takes a `srcSet` prop and still falls back
  to `photoSrcSet(src)` for bundled photos during the transition. The `sizes` rule from CLAUDE.md §2c is unchanged.
- **Migrating bundled photos.** `server/scripts/migrate-media.ts` uploads every `client/public/images/*.jpg`
  original, builds the variants, and rewrites `image_url` for one environment per run. The user runs it for
  production **(user)**. Remove the bundled photos only once every environment has migrated; `lib/photo.test.ts`
  then becomes a variant check.
- **Local development.** Add a `minio` service to `compose.yaml` (S3-compatible). Vite proxies `/media` to MinIO in
  development, so the same-origin rule holds locally too.
- **Lifecycle.**
  - A job deletes `PENDING` uploads older than 24 h.
  - It deletes an old variant only when no catalog item **and no order line** references it (P1.5).
  - Bucket versioning is on for recovery.

### P3.4 Restaurant admin: menu and stock

R11.2 (menu and stock). The analytics dashboard comes later, in [P7.3](#p73-restaurant-analytics-dashboard).

- **Routes** (lazy; `RequireMembership`; mobile-first because owners run menus from phones):
  - `/manage` picks the brand and store.
  - `/manage/:storeSlug/menu`, `/stock`, `/deals`, `/hours`, `/settings` and `/team`.
  - Later: `/analytics`, `/payouts`, `/reviews`, `/policy`.
- **Screens.**
  - **Menu list:** search, filter by category, availability toggles and drag to reorder (with up/down buttons for
    accessibility).
  - **Item editor:** a sheet on phones and a side panel on desktop, with name, description, price, category, diet,
    photo, modifiers, prep offset, "needs acceptance" and branch listings.
  - **Stock screen:** a list with quick −/+ and "Set", a "Sold out" toggle, and low-stock highlighting.

  Every view has Skeleton, EmptyState and ErrorState (CLAUDE.md §5).

- **API** (brand-scoped catalog, store-scoped listings; never cached; every write audited, invalidates
  `menu:<storeId>` for the affected stores, and emits `menu.changed`):

  | Method + path                                               | Capability      | Does                                                                     |
  | ----------------------------------------------------------- | --------------- | ------------------------------------------------------------------------ |
  | `GET /api/brands/:brandId/catalog`                          | `catalog.edit`  | items with categories, modifiers and branch listings, including archived |
  | `POST`/`PATCH /api/brands/:brandId/catalog-items[/:itemId]` | `catalog.edit`  | create or edit; `DELETE` archives                                        |
  | `PUT /api/brands/:brandId/categories/order`                 | `catalog.edit`  | reorder categories                                                       |
  | `GET /api/stores/:storeId/listings`                         | `listings.edit` | this store's listings, with stock and overrides                          |
  | `PATCH /api/stores/:storeId/listings/:menuItemId`           | `listings.edit` | availability, price override, popular, sort order                        |
  | `POST /api/stores/:storeId/listings/bulk`                   | `listings.edit` | bulk availability (for example, "sold out: all juices")                  |
  | `PATCH /api/stores/:storeId/listings/:menuItemId/stock`     | `stock.update`  | `{ set: n \| null }` or `{ adjust: ±n }`, with a `reason`                |

- **Stock is always atomic and explained.**
  `adjust_stock(p_store_id, p_menu_item_id, p_set, p_delta, p_reason, p_actor)` does one conditional update (never
  negative) and writes a `stock_movements` row:

  ```sql
  create type public.stock_reason as enum
    ('SALE', 'HOLD_RELEASED', 'CANCEL_RESTORE', 'MANUAL_SET', 'MANUAL_ADJUST', 'WASTE', 'SURPLUS');
  create table public.stock_movements (
    id bigint generated always as identity primary key,
    store_id uuid not null references public.stores (id),
    menu_item_id uuid not null references public.menu_items (id),
    delta integer not null,
    resulting_quantity integer,
    reason public.stock_reason not null,
    order_id uuid references public.orders (id),
    actor_id uuid references public.profiles (id) on delete set null,
    created_at timestamptz not null default now()
  );
  create index stock_movements_item_time_idx on public.stock_movements (menu_item_id, created_at desc);
  ```

  "Set to N" means N available now. Holds were already subtracted when they were taken (P5.2), so the number the
  staff type is the number customers can buy. Every stock change, including ones made by `place_order`,
  `create_checkout` and hold releases, writes a movement, which gives waste and sell-through analytics
  ([P7.1](#p71-analytics-pipeline)) an exact trail.

- **Client behaviour.** Edits are optimistic and roll back on error. After each mutation, `reload()`/`mutate()` runs
  on every resource it affects (CLAUDE.md §8).

### P3.5 Staff stock updates

R11.2 says staff may also update stock.

- The `stock.update` capability goes to `STAFF` when `stores.staff_can_edit_stock` is on (the default).
- On the staff board:
  - a Stock tab with the same quick controls;
  - "Mark sold out" on any order line in the order detail ([P6.4](#p64-staff-dashboard-v2)).

  Both call the same endpoint.

- The audit log and `stock_movements` record who changed what.

### P3.6 Surplus and limited-time deals

R4.2.1: after a no-show the restaurant has already been paid (P5.9), and can resell the food at full price to
someone who ordered the same item, or list it as a discounted, limited-time deal.

```sql
create type public.surplus_status as enum ('AVAILABLE', 'LISTED', 'USED', 'SOLD_OUT', 'DISCARDED', 'EXPIRED');
create table public.surplus_lots (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  menu_item_id uuid not null references public.menu_items (id),
  source_order_id uuid references public.orders (id),
  quantity integer not null check (quantity > 0),
  quantity_left integer not null check (quantity_left between 0 and quantity),
  expires_at timestamptz not null,            -- food-safety window: store setting surplus_shelf_minutes
  status public.surplus_status not null default 'AVAILABLE',
  created_at timestamptz not null default now()
);
create table public.deals (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  menu_item_id uuid not null references public.menu_items (id),
  surplus_lot_id uuid references public.surplus_lots (id),   -- null = a plain promotion using regular stock
  deal_price integer not null check (deal_price >= 0),
  quantity integer not null check (quantity > 0),
  quantity_left integer not null check (quantity_left between 0 and quantity),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  created_by uuid references public.profiles (id) on delete set null,
  cancelled_at timestamptz,
  check (ends_at > starts_at)
);
create index deals_store_active_idx on public.deals (store_id, ends_at) where cancelled_at is null;
```

- **After a no-show.** An expired order ([P5.9](#p59-sla-breaches-and-pickup-windows)) creates one surplus lot per
  line (when `create_surplus_on_no_show` is on), and staff get a prompt with three choices:
  - **Use for the next order** (resale at full price). While a lot is `AVAILABLE`, a new order containing that item
    shows the chip "1 ready from surplus — use it". Tapping it (`POST /api/stores/:storeId/orders/:orderId/use-surplus`)
    consumes the lot, and the order can go straight to `READY`. Money is unaffected: the new customer pays list
    price as usual.
  - **Put on a deal.** `POST /api/stores/:storeId/deals` sets a price at or below list, a quantity no larger than
    the lot, and an end time no later than the lot's expiry. The menu gains a "Limited-time deals" section at the
    top (store open only), and a deal line's price is the deal price, snapshotted with `list_unit_price` for
    "You saved ₹X".
  - **Discard**, which records a `WASTE` stock movement.
- **Reservation.** Deal lines reserve against `deals.quantity_left`, with the same conditional-decrement pattern as
  stock. Deals backed by surplus never touch regular stock. Surplus-backed deal lines skip acceptance and preparation
  (the food is ready).
- **Expiry.** pg_cron's `expire_surplus_and_deals()` expires lots past their shelf time (a `WASTE` movement) and ends
  deals.
- **Guardrails (settings).** `max_active_deals` per store, a deal price no higher than list, and a deal no longer than
  its lot's shelf time.

**Tests for P3:**

- the catalog flattening gives byte-identical `MenuItemDto`s before and after the migration;
- the pricing properties, and the per-item stock limit across modifier lines;
- the upload validation cases, and variants never deleted while referenced;
- `adjust_stock` concurrency, which never goes below zero;
- deal overselling under `Promise.all`.

**Docs:** SCHEMA, API, COMPONENTS (`ModifierPicker`, the `StoreCard` variant, the `FoodPhoto` `srcSet` prop),
FRONTEND_STRUCTURE (`/manage` routes), DEPLOYMENT (media migration, MinIO), CLAUDE.md §9 (S3 replaces the Supabase
Storage plan).

## P4 — Payment aggregator research and selection

**Goal:** choose the payment aggregator (PA) and the money model on evidence, before any payment code is written.
The product owner set three constraints:

- Razorpay's ~2% per transaction is not viable.
- **99% of payments will be UPI, and 99% will be under ₹2,000.**
- The pilot may run for 6–12 months on a temporary 0% rate before switching.

**Items:** R2, and where the money sits for R4. **Depends on:** nothing for the non-code work in P4.1–P4.6, which
starts now, in parallel with P0; only the sandbox spike waits for the P5.1 port shape. It runs alongside P0–P3,
because sales, KYC and legal review take weeks. **Blocks:** P5. **Size:** M.

> **Where it stands** (25 December 2026): [ADR-003](../docs/adr/003-payment-aggregator-chosen-in-p4.md) is accepted
> for the provider (#374): Razorpay for go-live, as an interim, Cashfree the target; this replaces the "Razorpay is
> not viable" constraint above for the interim. The legal pages (#315) and the Cashfree (#323) and Razorpay (#327)
> adapters are merged; Paytm was not built (dropped), and neither adapter was deleted (Cashfree stays for the switch).
> Open: the money model (the CA's answer) and the written answers below. No spike measurements are on file (tap to
> the UPI app on a low-end phone, checkout.js weight, popup against redirect, failure and abandon behaviour, webhook
> delay and order): take them for Razorpay with the pilot's first real order and for Cashfree before the switch, and
> record them in [PAYMENT_OPTIONS.md](PAYMENT_OPTIONS.md). The P4.6 and P4.7 boxes below stay open where only part
> is done.
>
> **How it was built:** the P4 plan (done and deleted 25 December 2026; in git history): who did each step, what
> each one gated in P5, and its pull requests. Its open items moved to [P5_PAYMENTS.md](P5_PAYMENTS.md) "Gates". Decided on 17 November 2026 (the user): the spike covers
> Cashfree, Paytm and Razorpay, each adapter merged into `dev` and refused in production; sandbox webhooks are
> tested on an AWS staging, brought forward; the DLT registration is dropped, because the pilot sends no SMS.
> Nothing in P4 had been answered on that date. Where the
> plan and this section disagree, the plan is newer.

**Output:**

- ADR-003 accepted, naming the provider, the money model and the hold mechanism;
- a UPI rate in writing;
- the merchant application submitted;
- a sandbox spike merged behind the gateway port;
- the CA's and lawyer's view on file;

**The research lives in [PAYMENT_OPTIONS.md](PAYMENT_OPTIONS.md)**, gathered on 28 September 2026. It holds the
requirements, regulatory facts, provider rankings, fee models, the model A vs B requirements and trade-offs, the
fallback ladder and the switching options. This phase is the plan for turning that research into a signed decision,
and the summaries below link to it.

### P4.1 Requirements and scoring

**Must-haves:**

1. an RBI-authorised PA;
2. UPI intent on mobile web, with QR on desktop;
3. a server-side status API and signed webhooks;
4. refunds by API to the original payment method;
5. a sandbox.

**Weights:**

| Criterion                  | Weight |
| -------------------------- | ------ |
| UPI fee under ₹2,000       | 40%    |
| Holding the vendor's share | 20%    |
| Mobile-web UPI checkout    | 15%    |
| API quality                | 10%    |
| Onboarding                 | 10%    |
| Regulatory standing        | 5%     |

Details: [Requirements](PAYMENT_OPTIONS.md#requirements).

### P4.2 Findings

- **UPI up to ₹2,000 carries zero MDR, and still will after 15 October 2026.** The new 0.4% MDR applies only above
  ₹2,000.
- **The ~2% is each PA's own platform fee** (all plus GST):

  | PA       | UPI platform fee |
  | -------- | ---------------- |
  | Razorpay | 2%               |
  | PayU     | 2%               |
  | Paytm    | 1.99%            |
  | PhonePe  | 1.99%            |
  | Cashfree | 1.95%            |

  **No RBI-authorised PA publishes a permanent 0% online UPI rate.** 0% comes only as:
  - **Cashfree:** the first ₹20 lakh GMV, cumulative, for new merchants, with Easy Split excluded;
  - **Razorpay:** 90 days or ₹5 lakh;
  - **PhonePe:** terms not public;
  - a negotiated contract.

  The lowest permanent published rate is **Zoho Payments at 0.5%**, which offers no split or hold.

- **Google Pay is a UPI app, not a gateway.** Every PA's UPI intent already reaches its users.
- **Hold-then-release is documented at four providers:**
  - Cashfree (Easy Split: up to 45 days, then released to the vendor automatically);
  - Paytm (`POST_TXN`; a lapsed hold goes to the platform);
  - PayU (`release_settlement`);
  - Razorpay (Route, behind a ₹40 lakh turnover gate).

  PhonePe only markets it.

- **RBI's Payment Aggregator Directions:**
  - refunds go to the original payment method;
  - a marketplace keeps sellers' money in the PA's escrow;
  - payouts from escrow to third parties require ₹40 lakh of turnover.

Full tables: [Provider ranking](PAYMENT_OPTIONS.md#provider-ranking) and
[Regulatory facts](PAYMENT_OPTIONS.md#regulatory-facts).

### P4.3 Cost model

At 99% UPI and a ₹200 average order:

| Case                                 | 3,000 orders a month | 10,000 orders a month |
| ------------------------------------ | -------------------- | --------------------- |
| List prices (2.35–2.6% of GMV)       | ₹14–16k              | ₹47–53k               |
| Written 0% UPI, model A (0.1% split) | ₹779                 | ₹2,596                |
| Written 0% UPI, model B              | ₹142 + payouts       | ₹472 + payouts        |
| Zoho at 0.5%                         | ₹3,646               | ₹12,154               |

Each 0.1% of UPI fee costs about ₹700 a month at 3,000 orders. **Negotiating the UPI rate is the whole game.** For
promotion coverage by volume, payout costs and refund costs, see [Fees](PAYMENT_OPTIONS.md#fees).

### P4.4 Money model options

- **A. Marketplace with the PA's deferred split.** The long-term model. The money stays in the PA's escrow. It needs:
  - split activation, where turnover gates are likely;
  - every restaurant's KYC at the PA;
  - GST under s.9(5), and 194-O TDS.
- **B. Merchant of record with scheduled payouts.** The pilot model, if the CA and a lawyer agree.
  - It works with any plain gateway.
  - The platform is the seller, with the seller's GST, FSSAI and consumer liability.
  - Switching providers is cheap.
  - It is the only way to use Cashfree's promotion, which excludes Easy Split.
- **C. The proposal read literally** (collect into our own account, return money by payout): **no.** It may be direct
  aggregation, and a payout does not close a UPI dispute, so a complaint can still become a chargeback and the
  customer is refunded twice. Keep "pay the restaurant after pickup"; drop "refund by payout".
- **In both A and B, money goes back only as a refund through the PA's API, to the original payment method.**

Requirements and trade-offs per model: [Money models A and B](PAYMENT_OPTIONS.md#money-models-a-and-b) and
[Refunds, not payouts](PAYMENT_OPTIONS.md#refunds-not-payouts). [P5.6](#p56-ledger-and-escrow) builds both models
behind one payout interface.

### P4.5 Recommendation and fallback ladder

**Pilot strategy** (the product owner's direction): 6–12 months on a temporary 0%, then pivot.

1. **Pick the promotion by its coverage at the pilot's volume.** Cashfree's ₹20 lakh cap covers 6 months at up to
   about 1,650 orders a month, but its end date (31 March or 31 May 2027) may come first. Ask for an extension to the
   pilot's length.
2. **Run the pilot on model B,** if the CA and the lawyer agree. Cashfree's promotion excludes Easy Split, and
   switching providers is cheap under B.
3. **Build for the switch from day one** ([P5.12](#p512-switching-providers-after-the-promotion)).
4. **Negotiate 60 days before the promotion ends,** with the pilot's numbers in hand.

**Long-term first choice:** Cashfree, under model A with Easy Split or under model B, signed with a written UPI rate
(target 0%) and a split fee of at most 0.1%.

- **Paytm** is the fallback, if it contracts 0% on online UPI.
- **PhonePe** is negotiated in parallel.

**If a true 0% cannot be had:**

- **Model B:** direct bank UPI (0% by law, more integration work), then Zoho Payments at 0.5%.
- **Model A:** the lowest written UPI rate with a safe hold (Cashfree, then PayU, then Paytm, then Razorpay). If
  fees still stay high, move to model B or add a small flat per-order fee.

The full ladder with its trade-offs is in
[Pilot strategy and fallback ladder](PAYMENT_OPTIONS.md#pilot-strategy-and-fallback-ladder), and the switching paths
(provider to provider, B → A, A → B, promotion stacking) are in [Switching options](PAYMENT_OPTIONS.md#switching-options).

### P4.6 Validation steps

- [ ] **Sales and contracts.** Send the questions in [Open questions](PAYMENT_OPTIONS.md#open-questions) and get
      written answers, above all:
  - the post-promotion UPI rate;
  - Cashfree's promotion terms: a cumulative or monthly cap, an end date of 31 March or 31 May 2027, what the Easy
    Split exclusion covers, and an extension to 6–12 months;
  - split fees and turnover gates, and hold behaviour;
  - refund fees and payout pricing.
- [ ] **CA and lawyer:**
  - model A or B, and whether our merchant-of-record structure is real;
  - whether model C would be direct aggregation;
  - GST under s.9(5) vs as the seller, 194-O, GST cascading, and invoicing;
  - the FSSAI licence.
- [ ] **Sandbox spike** (a week per provider, for the top two) on a throwaway branch that implements
      `PaymentGateway` ([P5.1](#p51-payment-gateway-port-and-adapter)):
  1. create order → checkout (lazy SDK) → UPI intent into PhonePe, Google Pay and Paytm on a low-end Android phone
     with a throttled network → return → status check → webhook;
  2. a full and a partial refund;
  3. a split after payment (model A only).

  Record the time from tap to UPI app, the script weight (gzip), the failure-path behaviour and any gaps in the
  docs. Under model B, include a bank's UPI merchant API if it is still a candidate.

- [ ] **Applications:**
  - the platform's merchant KYC, with the website policy pages first (Terms, Privacy, Refund and Cancellation,
    Contact), because every PA asks for them;
  - split activation (model A).

### P4.7 Decision and ADR-003

- [ ] Score the finalists against P4.1 with the written numbers, and record ADR-003: the provider, the plan and its
      rate, the money model (A or B), the hold mechanism, the pilot's promotion and its end date, and the reasons.
      ADR-003 cites [PAYMENT_OPTIONS.md](PAYMENT_OPTIONS.md). Keep that file current whenever a term changes.
- [ ] Update everything that depends on the choice:
  - the P5 adapters and the `PAYMENT_PROVIDER` / `active_payment_provider` values;
  - the env names (P8.6) and the CSP hosts (CLAUDE.md §9);
  - README's "What V0 deliberately leaves out".

**Done when**

- ADR-003 is accepted with a written UPI rate or promotion terms;
- the CA's and lawyer's views are on file;
- the spike has run on a real low-end Android phone;
- the merchant application has been submitted.

## P5 — Payments, escrow and refunds

**Goal:** real prepaid orders through the aggregator chosen in P4:

- the money is held until pickup;
- the customer is refunded whenever the restaurant is at fault;
- the restaurant is paid on collection, and on a no-show;
- every rupee is reconciled.

**Items:** R2, R4, R4.1, R4.2, R5, R12, R28.3–R28.6, R29. **Depends on:** P4 (the provider and the money model), P2,
P3, and P8's staging environment (a public webhook URL). **Size:** XL. **Flags:** `real_payments` (per store),
`acceptance_flow`, `cancellation_by_customer`.

> **Where it stands** (25 December 2026): PRs 01–21 are merged (01–06 first, the last in #224, then #313, #314, #316, #319 and
> #326) and released. Production accepts Razorpay, and real money moves only at stores with the `real_payments` flag
> (#370). Razorpay is interim; the Cashfree adapter is kept. Open: G3 go-live (the user's live keys, a production
> Terraform PR, then a pilot store), G2 payouts (the CA's answer on the money model), and the user's staging no-show run.
>
> **How it is built:** [P5_PAYMENTS.md](P5_PAYMENTS.md), PR by PR straight into `dev`, with no phase branch, so
> staging always runs what `dev` holds (the user, 17 November 2026). Its PRs 01–21 are the
> same for every provider and both money models and are built against a fake gateway; the provider's adapter,
> payouts and go-live wait for P4 ([the plan's gates](P5_PAYMENTS.md#gates)). Decided on 17 November 2026 (the
> user): surplus and deals (P3.6) and partial line refunds wait until after the pilot; custom cancellation rules
> are built; the agent merges each work PR except those that move money. The full list of what P5 builds
> differently, with what picks each item up, is the plan's
> [Where P5 differs from the roadmap](P5_PAYMENTS.md#where-p5-differs-from-the-roadmap). Where the plan and this
> section disagree, the plan is newer.

Provider details below use P4's recommendation (Cashfree) as the worked example. The gateway port keeps the other
finalists a configuration change.

### P5.1 Payment gateway port and adapter

```ts
// server/src/integrations/payments/port.ts
interface PaymentGateway {
  readonly provider: 'cashfree' | 'paytm' | 'phonepe' | 'razorpay' | 'bank_upi' | 'fake';
  createOrder(input: {
    orderId: string;
    amountPaise: number;
    customer: { id: string; phone?: string };
    returnUrl: string;
    notifyUrl: string;
    expiresAt: Date;
  }): Promise<{ gatewayOrderId: string; session: CheckoutSession }>;
  getOrderStatus(gatewayOrderId: string): Promise<GatewayOrderStatus>; // the server-side truth
  verifyWebhook(rawBody: Buffer, headers: IncomingHttpHeaders): VerifiedEvent | null;
  refund(input: {
    gatewayOrderId: string;
    refundId: string;
    amountPaise: number;
    note: string;
  }): Promise<GatewayRefund>;
  getRefund(gatewayOrderId: string, refundId: string): Promise<GatewayRefund>;
  listSettlements(range: { from: Date; to: Date }): Promise<GatewaySettlement[]>;
}

// Model A only (P5.6): the PA holds the vendor's share until we release it.
interface VendorSplits {
  onboardVendor(profile: PayoutProfile): Promise<{ vendorId: string; kycStatus: VendorKycStatus }>;
  splitAfterPayment(input: {
    gatewayOrderId: string;
    vendorId: string;
    amountPaise: number;
    ref: string;
  }): Promise<SplitResult>;
  vendorBalance(vendorId: string): Promise<{ pendingPaise: number; settledPaise: number }>;
}
```

- **Adapters.**
  - `cashfree/`, per P4.
  - `fake/`: in-memory and deterministic. It posts signed test webhooks to our own route, and serves tests, local
    development and load tests.
  - The fallback adapter, only if P4 keeps one alive.

  The port is the common shape of every finalist: a server-created order, a checkout session the client opens, status
  looked up by the server, signed webhooks, and refunds carrying our own refund id.

- **Money units.** Every amount is paise, as stored (ADR-004 as amended); `utils/money.ts` converts to the API's
  rupees. The adapter alone converts paise to the provider's unit:
  Cashfree and Paytm take decimal rupees, and Razorpay takes paise.
- **HTTP.**
  - `fetch` with a 10 s timeout. Only idempotent reads (status, refund lookup) are retried, on 5xx or network
    errors, with backoff.
  - Every call logs the provider, operation, latency and outcome, with no PII.
  - Failures throw `IntegrationError` (P0.5).
- **Environment** ([P8.6](#p86-secrets-and-configuration)): `PAYMENT_PROVIDER`, the provider's client id and secret,
  its webhook secret, and the API base (sandbox or production). Guards: production refuses sandbox keys and the fake,
  and every other environment refuses production keys.
- **Several providers at once.**
  - Each `payments` row records its `provider`. Refunds, status checks and reconciliation always use that payment's
    provider, never the current default.
  - The provider for new checkouts is a site setting, `active_payment_provider`, with an optional per-store override
    so a switch can go one store at a time ([P5.12](#p512-switching-providers-after-the-promotion)).
  - Every provider configured in the environment keeps its adapter loaded.

### P5.2 Order lifecycle v2 and stock holds

R4 (prepay first) and R28.3 (expired holds).

```mermaid
stateDiagram-v2
  [*] --> PENDING_PAYMENT: checkout, stock held
  PENDING_PAYMENT --> AWAITING_ACCEPTANCE: paid, needs the store to accept
  PENDING_PAYMENT --> PLACED: paid, accepted automatically
  PENDING_PAYMENT --> ABANDONED: payment failed or the hold expired
  AWAITING_ACCEPTANCE --> PLACED: staff accepts
  AWAITING_ACCEPTANCE --> REJECTED: staff rejects or time runs out, full refund
  PLACED --> PREPARING: staff starts
  PLACED --> CANCELLED: customer by policy, or staff, with a refund
  PREPARING --> READY: staff marks it ready
  PREPARING --> CANCELLED: staff, or the customer after an SLA breach, with a refund
  READY --> COLLECTED: pickup verified, payout released
  READY --> EXPIRED: pickup window over, payout released
  EXPIRED --> COLLECTED: late pickup while the food is still there
  ABANDONED --> [*]
  REJECTED --> [*]
  CANCELLED --> [*]
  COLLECTED --> [*]
```

- **Enum.** New `order_status` values: `PENDING_PAYMENT`, `AWAITING_ACCEPTANCE`, `REJECTED`, `EXPIRED` and
  `ABANDONED`. They go in their own migration, because Postgres does not allow a new enum value to be used in the
  transaction that adds it, as the `20260927094610` migration already notes. `payment_status` gains `FAILED`,
  `PARTIALLY_REFUNDED` and `REFUNDED`.
- **One source of truth.** `server/src/domain/orderMachine.ts` holds the transition table, with who may trigger each
  transition and its side effects. It replaces `ALLOWED_TRANSITIONS`. The SQL functions enforce the same table with
  conditional updates (`where status = any(...)`), as `update_order_status` does today. Each transition has its own
  function: `accept_order`, `reject_order`, `start_order`, `ready_order`, `collect_order`, `cancel_order`,
  `expire_order` and `abandon_checkout`. Each one audits and emits its event.
- **Holds.**

  ```sql
  create type public.hold_status as enum ('HELD', 'COMMITTED', 'RELEASED');
  create table public.stock_reservations (
    id uuid primary key default gen_random_uuid(),
    order_id uuid not null references public.orders (id) on delete cascade,
    menu_item_id uuid references public.menu_items (id),
    deal_id uuid references public.deals (id),
    quantity integer not null check (quantity > 0),
    status public.hold_status not null default 'HELD',
    expires_at timestamptz not null,
    released_at timestamptz,
    release_reason text,
    check (num_nonnulls(menu_item_id, deal_id) = 1)
  );
  create index stock_reservations_expiry_idx on public.stock_reservations (expires_at) where status = 'HELD';
  create index stock_reservations_order_id_idx on public.stock_reservations (order_id);
  ```

  - `create_checkout` takes stock with today's conditional decrement (in `menu_item_id` order, never negative), writes
    `HELD` rows expiring `hold_ttl_seconds` from now, and inserts the order as `PENDING_PAYMENT`. The available
    count the menu shows is therefore always `stock_quantity`, with holds already subtracted.
  - `confirm_payment` locks the order row and commits the holds. If they had already expired, it tries to take the
    stock again. When that fails, the order goes to `REJECTED` with the reason `STOCK_UNAVAILABLE_AFTER_PAYMENT`, and
    a refund is requested automatically.
  - `expire_holds(p_now)` runs every minute from pg_cron. It releases expired holds (stock back, `HOLD_RELEASED`
    movements), marks their orders `ABANDONED` and emits `order.abandoned`. The row lock on the order serialises it
    against a late payment.

- **Stock returns.** Cancelling or rejecting before preparation returns the stock. After `PREPARING` the food exists,
  so nothing returns unless `restore_stock_on_prep_cancel` is on. This is a deliberate change from V0, which restores
  stock on cancellation from `PREPARING` as well; document it in API.md.
- **Hidden from the V0 client.** `PENDING_PAYMENT` and `ABANDONED` orders are not customer-visible and never appear
  on staff boards. The customer sees them only through "Payment not completed — Try again", on the order they were
  just paying for.
- **Compatibility.** The v2 lifecycle ships together with a `min_client_version` bump (P0.7), so a stale V0 tab is
  asked to refresh instead of meeting a status it cannot render. The new client also renders unknown statuses safely
  (P0.7).

### P5.3 Checkout v2

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer
  participant SPA as Web app
  participant API as API
  participant DB as Postgres
  participant PA as Payment aggregator
  C->>SPA: Pay ₹200
  SPA->>API: POST /api/checkout (Idempotency-Key, policy version)
  API->>DB: rpc create_checkout: hold stock, order PENDING_PAYMENT
  API->>PA: create order (our order id, amount, return and notify URLs, expiry)
  API-->>SPA: 201 order and payment session
  SPA->>PA: open checkout with the session (lazy SDK)
  PA->>C: UPI intent opens the UPI app (QR on desktop)
  C->>PA: approve in the UPI app
  PA-->>SPA: back to the order page
  SPA->>API: POST /api/orders/:id/payment/confirm
  API->>PA: get order status (server-side)
  alt paid
    API->>DB: rpc confirm_payment: commit holds, token, ETA, ledger, next status, events
    API-->>SPA: order PLACED or AWAITING_ACCEPTANCE
  else still pending
    API-->>SPA: 409 PAYMENT_NOT_COMPLETED, keep polling the order
  else failed
    API-->>SPA: still PENDING_PAYMENT, retry allowed while the hold lasts
  end
  PA-)API: signed webhook, the same confirm_payment (idempotent)
```

- **`POST /api/checkout/quote`** has no side effects. It prices the lines (pricing module), estimates the ETA
  (P6.1; the current prep window until then), and returns the policy summary and version and the store's open state.
  The final pay screen is drawn from it.
- **`POST /api/checkout`** requires `Idempotency-Key`. The body is
  `{ storeId, items[{ menuItemId | dealId, quantity, modifierOptionIds? }], customerName?, customerPhone?, note?, policyVersion }`.
  The server:
  1. applies the rate limit, the open and pause checks, pricing, and the policy-version check (409 `POLICY_CHANGED`);
  2. calls the `create_checkout` RPC, and then `gateway.createOrder` outside that transaction;
  3. if the gateway call fails, calls `abandon_checkout`, which releases the hold at once, and answers 502
     `PAYMENT_UNAVAILABLE`. If the process dies between the two calls, the hold simply expires (P5.2);
  4. answers `{ order, payment: { provider, session, expiresAt } }`.
- **Client** (`pages/Checkout.tsx`):
  - **SDK loading.** It loads the provider's JS SDK lazily when the checkout page mounts: preloaded, never in the
    initial bundle, with its gzip cost checked. A timeout plus `ErrorState unreachable` with Retry covers a failed
    script load.
  - **Opening checkout.** It uses the SDK's modal or redirect mode, whichever the P4 spike showed works best for UPI
    intent on low-end Android browsers.
  - **After the payment**, it goes **straight to the order page in a "Confirming your payment…" state**. It calls
    confirm, and keeps polling the order until it leaves `PENDING_PAYMENT`. It never asks the customer to pay again
    without checking the status first (P9.2, drill 11).
  - **The cart is cleared** only once the order is confirmed, not when checkout starts.
  - **"Payment not completed"** offers:
    - **Try again:** the same order, with a new session if the gateway needs one, while the hold lasts.
    - **Cancel:** `POST /api/orders/:id/abandon`, which returns the stock now.

    After the hold expires, the answer is 409 `CHECKOUT_EXPIRED` and the customer goes back to the cart, which is
    still intact.

  - **Copy.** "Payment is simulated…" goes. "No taxes or fees" stays only while the quote says it is true.
- **CSP and CLAUDE.md §9.** Add the provider's SDK and checkout hosts, the exact list taken from its docs. They are
  the only new runtime hosts payments need.
- **Retiring the old endpoint.** The simulated `POST /api/orders` retires with the `min_client_version` bump that
  ships lifecycle v2 (P0.7). The fake gateway keeps tests and local development off real money.

### P5.4 Webhooks inbox and payment state

```sql
create type public.payment_state as enum
  ('CREATED', 'PENDING', 'PAID', 'FAILED', 'EXPIRED', 'PARTIALLY_REFUNDED', 'REFUNDED');
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders (id),
  provider text not null,
  gateway_order_id text not null unique,
  amount_paise bigint not null check (amount_paise > 0),
  state public.payment_state not null default 'CREATED',
  method text,                         -- 'upi', 'card', ... for analytics; no card or VPA data is stored
  paid_at timestamptz,
  refunded_paise bigint not null default 0 check (refunded_paise >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (refunded_paise <= amount_paise)
);
create table public.payment_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_event_id text not null,     -- the provider's event id, or a hash of type + payload when it has none
  event_type text not null,
  gateway_order_id text,
  payload jsonb not null,              -- PII fields stripped before insert
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  outcome text,
  unique (provider, provider_event_id)
);
```

- **The route.** `POST /api/webhooks/:provider` is mounted **before** `express.json()`, with
  `express.raw({ type: 'application/json', limit: '256kb' })`. It has no auth and no rate limit, and it is exempt from
  the WAF rules (P9.3).
- **Signature check.** `gateway.verifyWebhook(raw, headers)` applies the provider's scheme:
  - Cashfree: base64 HMAC-SHA256 over the timestamp plus the raw body;
  - Paytm: a checksum;
  - Razorpay: hex HMAC over the raw body.

  The comparison uses `crypto.timingSafeEqual`. A bad signature gets 400, a `warn` log line, and nothing stored.

- **Processing.**
  1. A valid event is inserted into `payment_events`; a duplicate is ignored through the unique key.
  2. It emits `payment.webhook_received` and answers 200 within a second.
  3. On `q_payments`, the worker runs the handler for the event type. The handler calls the same SQL function the
     confirm path uses (`confirm_payment`, `mark_payment_failed`, `mark_refund_processed`, …), guarded by the current
     state, so duplicate or out-of-order events change nothing.
- **The browser redirect is never trusted alone.** Confirm always re-reads the status from the gateway, and the
  webhook and the reconciler (P5.10) are the backstops.

```mermaid
stateDiagram-v2
  state "Payment" as Pay {
    [*] --> CREATED
    CREATED --> PENDING: customer in the UPI app
    PENDING --> PAID: gateway confirms
    PENDING --> FAILED: attempt failed
    FAILED --> PENDING: retry while the hold lasts
    PENDING --> EXPIRED: hold expired unpaid
    PAID --> PARTIALLY_REFUNDED: partial refund processed
    PAID --> REFUNDED: full refund processed
    PARTIALLY_REFUNDED --> REFUNDED: the rest refunded
  }
  state "Refund" as Ref {
    [*] --> REQUESTED
    REQUESTED --> PROCESSING: sent to the gateway
    PROCESSING --> PROCESSED: gateway confirms
    PROCESSING --> RETRYING: failed or timed out
    RETRYING --> PROCESSING: backoff retry
    RETRYING --> MANUAL_REVIEW: attempts exhausted
  }
```

- **A payment after the hold expired.** The order is `ABANDONED`, so `confirm_payment` tries to take the stock again.
  If it cannot, the order becomes `REJECTED` with the reason `STOCK_UNAVAILABLE_AFTER_PAYMENT`, and a full refund is
  requested automatically.
- **Local development.** The fake gateway posts signed webhooks to the same route. A tunnel (cloudflared) to a laptop
  is needed only for testing the real sandbox; staging has a public URL (P8). Amended on 17 November 2026: the sandbox
  is tested on the AWS staging, brought forward, with no tunnel.

### P5.5 Restaurant acceptance for limited items

R5: items with limited quantity must be accepted by the restaurant first, and the order only goes ahead then;
otherwise the customer is refunded.

- **Which orders need acceptance** (`domain/acceptance.ts`). It depends on `acceptance_mode`:
  - `ALL`: every order.
  - `LIMITED_ITEMS` (the default): any line whose listing tracks stock (`stock_quantity` not null at checkout), or
    whose catalog item has `requires_acceptance` set.
  - `AUTO`: never.

  Deal lines backed by surplus never need acceptance, because the food already exists.

- **Flow.**
  1. After payment the order is `AWAITING_ACCEPTANCE`, with
     `acceptance_deadline = now() + acceptance_timeout_seconds`.
  2. Staff get a push and a sound, and the ticket sits in the top lane with a countdown.
  3. **Accept** (`accept_order`) → `PLACED`.
  4. **Reject** with a reason (`OUT_OF_STOCK`, `TOO_BUSY`, `CLOSING`, `OTHER`, plus a note) → `REJECTED` and a 100%
     refund. `OUT_OF_STOCK` offers to mark the items sold out in the same tap.
  5. **Timeout:** `expire_acceptance(p_now)`, every minute, moves the order to `REJECTED` with the reason
     `ACCEPTANCE_TIMEOUT`, requests the refund and alerts staff.
- **Partial acceptance** (a follow-up step), for a stock mismatch on one line. Staff mark a line unavailable
  (`POST .../orders/:orderId/lines/:lineId/unavailable`). That line is refunded, the order continues, and the customer
  is told which item was dropped and how much comes back. The same action is available until `READY`, for stock
  found missing while preparing (R4.1).
- **Customer copy:** "Waiting for Campus Cafe to confirm (2:31 left). Limited items need the café's OK. If they can't
  make it, you get a full refund automatically."
- **Metric:** time to accept, per store (P7.1), which feeds the acceptance timeout chosen for each store.

### P5.6 Ledger and escrow

It has two parts: an internal double-entry ledger, which always exists, and a payout strategy chosen by the money
model ([P4.4](#p44-money-model-options)).

```sql
create type public.ledger_account_type as enum
  ('GATEWAY_CLEARING', 'CUSTOMER_FUNDS', 'VENDOR_PAYABLE', 'PLATFORM_REVENUE', 'GATEWAY_FEES', 'REFUNDS_PAYABLE');
create table public.ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  type public.ledger_account_type not null,
  store_id uuid references public.stores (id),        -- set for VENDOR_PAYABLE only
  unique nulls not distinct (type, store_id)
);
create table public.ledger_transactions (
  id uuid primary key default gen_random_uuid(),
  kind text not null,          -- PAYMENT_CONFIRMED, ORDER_SETTLED, REFUND_REQUESTED, REFUND_PROCESSED, VENDOR_PAID, FEE_RECORDED, ...
  order_id uuid references public.orders (id),
  external_ref text,           -- gateway payment, refund, split or payout id
  idempotency_key text not null unique,
  occurred_at timestamptz not null default now()
);
create table public.ledger_entries (
  id bigint generated always as identity primary key,
  transaction_id uuid not null references public.ledger_transactions (id),
  account_id uuid not null references public.ledger_accounts (id),
  direction text not null check (direction in ('DEBIT', 'CREDIT')),
  amount_paise bigint not null check (amount_paise > 0)
);
create index ledger_entries_account_idx on public.ledger_entries (account_id);
create index ledger_entries_transaction_idx on public.ledger_entries (transaction_id);
```

- **The only writer.** `post_journal(p_kind, p_order_id, p_lines jsonb, p_idempotency_key, p_external_ref)`:
  - it refuses unbalanced lines (Σ debits ≠ Σ credits) with a `P0001` error;
  - it is idempotent by key;
  - it is called inside the transition functions, so an order's state and its money move in one transaction.

  `ledger_entries` is append-only, like the audit log. Balances come from a view (`ledger_balances`), which is
  materialised later only if it gets slow.

- **Posting rules.** The commission comes from `orders.commission_bps`, snapshotted at payment. The example is a
  ₹200 order at 10%, in paise:

  | Event                                       | Debit                         | Credit                                                                  |
  | ------------------------------------------- | ----------------------------- | ----------------------------------------------------------------------- |
  | payment confirmed                           | `GATEWAY_CLEARING` 20000      | `CUSTOMER_FUNDS` 20000                                                  |
  | order COLLECTED or EXPIRED                  | `CUSTOMER_FUNDS` 20000        | `VENDOR_PAYABLE(store)` 18000, `PLATFORM_REVENUE` 2000                  |
  | full refund requested (before settling)     | `CUSTOMER_FUNDS` 20000        | `REFUNDS_PAYABLE` 20000                                                 |
  | refund processed                            | `REFUNDS_PAYABLE` 20000       | `GATEWAY_CLEARING` 20000                                                |
  | vendor paid (split released or payout sent) | `VENDOR_PAYABLE(store)` 18000 | `GATEWAY_CLEARING` 18000                                                |
  | gateway fee (from the settlement report)    | `GATEWAY_FEES` n              | `GATEWAY_CLEARING` n                                                    |
  | cancellation with a 50% fee kept            | `CUSTOMER_FUNDS` 20000        | `REFUNDS_PAYABLE` 10000, `VENDOR_PAYABLE` 9000, `PLATFORM_REVENUE` 1000 |

- **Payout strategy**, one interface with two implementations:

  ```ts
  interface PayoutStrategy {
    release(order: OrderRef): Promise<void>; // on order.collected or order.expired
    onRefund(order: OrderRef, refund: RefundRef): Promise<void>; // after a refund is processed
  }
  ```

  - **Model A: `SplitHoldPayouts`** (for example Cashfree Easy Split).
    - The order is created with no split. On `order.collected` or `order.expired`, the worker calls
      split-after-payment for the vendor share (amount minus commission), carrying our reference so the call is
      idempotent.
    - It records `payout_transfers (order_id unique, provider_ref, amount_paise, state)`, and posts `VENDOR_PAID`
      once the PA confirms. The PA then settles the vendor on its schedule (T+1).
    - A refund before release needs nothing more. After release, the PA recovers the share from the vendor's next
      settlement, and the ledger mirrors that.
    - **Watchdog.** The reconciler alerts days before a provider's hold cap. Cashfree releases to the vendor
      automatically after 45 days, and a lapsed Paytm hold goes to the platform. Orders are normally released within
      minutes of pickup, so a cap only matters when our release is broken.
  - **Model B: `ScheduledBankPayouts`** (merchant of record).
    - The whole payment settles to the platform. A daily pg_cron `payout.run`, at a store-setting time, sums each
      store's `VENDOR_PAYABLE` for orders collected or expired up to the cut-off, minus refunds and adjustments since
      the last run.
    - It sends one bank transfer per store through a `PayoutSender` adapter (a payouts API or the bank), posts
      `VENDOR_PAID`, and gives the store a downloadable statement.
    - Restaurants' bank accounts are verified by penny drop during onboarding.
  - **Both share the ledger, the payouts view and reconciliation.** Moving from B to A is configuration plus
    onboarding every store as a PA vendor, not a rewrite. A test runs one order history through both strategies and
    asserts identical ledger balances.

- **Payout accounts.**
  `payout_accounts (id, brand_id, store_id, model, provider_vendor_id, bank_last4, ifsc, penny_drop_verified_at, kyc_status, status)`.
  Only the last 4 digits of an account number are kept, plus the provider's reference. For model B, where the platform
  itself sends the transfers, full account numbers live in an encrypted column, or at the payouts provider if it can
  hold them.
- **Invariants,** checked by property tests and nightly:
  - money is conserved in every transaction;
  - a store is paid only for COLLECTED or EXPIRED orders;
  - refunds never exceed payments;
  - vendor share + commission = order total − refunds.
- **Restaurant view** (`/manage/:storeSlug/payouts`): held (paid, not yet collected), payable (collected, not yet
  paid out), paid out (with provider references), refunds and fees, and downloadable statements.

### P5.7 Refunds

- **Always through the PA's refund API, to the original payment method,** never a separate transfer. See P4.4 for
  why: RBI's directions, dispute linkage, speed and cost.
- **Table.** `refunds (id, order_id, payment_id, amount_paise, reason, state, gateway_refund_id unique, attempts, last_error, requested_by, created_at, processed_at)`.
  The reasons are `REJECTED_BY_STORE`, `ACCEPTANCE_TIMEOUT`, `STOCK_UNAVAILABLE`, `SLA_BREACH`, `STORE_CANCELLED`,
  `CUSTOMER_CANCELLED`, `LINE_UNAVAILABLE`, `LATE_PAYMENT` and `ADMIN_ADJUSTMENT`.
- **Requesting one.** `request_refund(p_order_id, p_amount_paise, p_reason, p_actor)`:
  - locks the payment row;
  - refuses anything above what remains refundable (the amount, minus what has been refunded, minus pending
    refunds);
  - inserts the row as `REQUESTED`, posts the ledger lines, and emits `refund.requested`.

  The transition functions call it in their own transaction.

- **Executing one** (worker `jobs/refunds.ts`):
  1. Look up existing refunds at the gateway by our refund id first, so retries stay idempotent.
  2. Create the refund; its state is `PROCESSING`.
  3. The webhook or a status poll marks it `PROCESSED`, and the customer is notified.
  4. On failure, retry with backoff (at most 8 times, over about 24 h), then `MANUAL_REVIEW`, with an alert and an
     entry in the admin console.
- **Amounts** come from the policy engine (P5.8): 100% when the restaurant is at fault, the snapshot policy's figure
  for a customer cancellation, and per line for an unavailable item.
- **Customer copy.** "₹200 refund started. UPI refunds usually arrive within a day; bank processing times vary." It
  never promises a fixed time, and it shows the refund reference.
- **Cost.** At list prices the original fee is not returned on a refund, so each one costs about 2.4% of the order;
  at a negotiated 0% UPI rate it costs nothing. Rejections and SLA breaches are measured per store (P7.1) because each
  one is a cost.

### P5.8 Cancellation policies

R12: cancellation policies each restaurant can customise.

```sql
create table public.cancellation_policies (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  version integer not null,
  template text not null check (template in ('FLEXIBLE', 'STANDARD', 'STRICT', 'CUSTOM')),
  rules jsonb not null,            -- validated by zod before insert; evaluated by domain/cancellation.ts
  summary text not null,           -- the customer-facing sentence, generated from the rules
  is_active boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (store_id, version)
);
create unique index cancellation_policies_one_active_idx on public.cancellation_policies (store_id) where is_active;
alter table public.orders
  add column cancellation_policy_id uuid references public.cancellation_policies (id),
  add column policy_snapshot jsonb;           -- the rules as they were when the customer paid
```

- **Rules.** The first matching rule wins.

  ```ts
  type PolicyRule = {
    stage: 'AWAITING_ACCEPTANCE' | 'PLACED' | 'PREPARING' | 'READY';
    withinMinutesOfPayment?: number; // e.g. a free cancellation within 2 minutes
    customerMayCancel: boolean;
    refundPercent: number; // 0-100, whole percent
  };
  ```

  | Template | Before acceptance | Placed (accepted)                                 | Preparing  | Ready      |
  | -------- | ----------------- | ------------------------------------------------- | ---------- | ---------- |
  | Flexible | 100%              | 100%                                              | no         | no         |
  | Standard | 100%              | 100% until 2 min after paying (if later), then no | no         | no         |
  | Strict   | 100%              | no                                                | no         | no         |
  | Custom   | 100% (fixed)      | 100% or no                                        | 100% or no | no (fixed) |

  Changed on 14 December 2026 ([P7-B.7](#p7-b7-order-policies-cancellation-refunds-no-shows-and-complaints)): no
  template charges a fee, because India's E-Commerce Rules allow one only when the platform bears the same on its own
  cancellations. `max_cancellation_fee_percent` is 0, so the fee path built in P5 PR 04 takes nothing.

- **Platform guardrails** that no policy can override (`domain/cancellation.ts`):
  - **Restaurant fault always refunds 100%**: rejection, a store cancellation, an SLA breach, a stock mismatch or a
    late payment losing its stock.
  - Before acceptance the customer can always cancel for free, because no food has been committed.
  - At `READY` there is no customer cancellation; the no-show path applies (P5.9).
  - The fee never exceeds `max_cancellation_fee_percent`, which is 0 (P7-B.7).
- **Evaluation.** `evaluateCancellation(policySnapshot, order, actor, now)` returns
  `{ allowed, refundPercent, refundAmount, reasonCode }`. It is pure, property-tested, and uses the snapshot taken at
  payment, never the current policy (principle 6).
- **API.**
  - `GET /api/stores/:storeRef/cancellation-policy` (public: the summary and rules).
  - `PUT /api/stores/:storeId/cancellation-policy` (`policy.edit`): creates a new version and activates it, audited.
  - `GET /api/orders/:id/cancel-preview` returns "You'll get ₹195 back (50%)".
  - `POST /api/orders/:id/cancel` (idempotent) transitions the order and requests the refund.
- **Consent.** The quote carries `policyVersion` and the checkout sends it back. If the policy changed in between,
  checkout answers 409 `POLICY_CHANGED` with the new summary, so the customer always agrees to the rules that apply.
  The pay button shows `Cancellation: <summary> · View policy`.
- **The fee.** The vendor keeps the fee minus commission, and the rest is refunded. The postings are in P5.6, and the
  split is a decision.

### P5.9 SLA breaches and pickup windows

R4.1: a refund when the order is not ready past the expected wait plus a buffer. R4.2: the restaurant is still paid
when the customer does not collect within the window. R28.4: expired pickup windows.

- **The promise.** `confirm_payment` sets `promised_ready_at` from the ETA engine (P6.1; until P6 ships, from today's
  `prep_time_max_minutes`) and `sla_deadline = promised_ready_at + sla_buffer_minutes`.
- **Breach.** `detect_sla_breaches(p_now)`, every minute, finds `PLACED`/`PREPARING` orders past `sla_deadline` that
  are not flagged yet. It sets `sla_breached_at` and emits `order.sla_breached`. The customer is notified with a
  "Cancel for a full refund" action, and the ticket shows a late badge.
  - A customer cancelling after a breach is refunded 100% whatever the policy says (restaurant fault).
  - With `auto_cancel_after_breach_minutes` set, the order is cancelled and refunded automatically after that long.
    It is off by default, because the food is often a minute away.
- **Pickup window.**
  - `ready_order` sets `pickup_deadline = ready_at + pickup_window_minutes`.
  - A reminder goes out 10 minutes before the deadline, as a delayed queue message.
  - `expire_pickup_windows(p_now)`, every minute, moves `READY` orders past their deadline to `EXPIRED` and emits
    `order.expired`. The consumers:
    - release the vendor's payout (P5.6), so the vendor is paid;
    - create surplus lots (P3.6);
    - tell the customer: "Not collected. The café has been paid; if you're on your way, show your code at the
      counter."
  - **Late pickup:** `EXPIRED → COLLECTED` stays possible until the surplus has been used or discarded. No money
    moves, and the lot is marked used.
- **Why the vendor is paid on a no-show.** The food was made to order. Both rules are shown at checkout ("Collect
  within 30 minutes of it being ready").

### P5.10 Payment reconciliation service

R29: a separate service, `server/src/reconciler.ts`, in its own container. One instance does each piece of work: it
consumes its own queue, `q_reconciliation`, where a message is visible to one consumer at a time (ADR-005 as amended
on 17 November 2026; first written as a `reconciler` lease).

```mermaid
flowchart TD
  Cron["pg_cron: every 10 min, and nightly"] --> Q["q_reconciliation"]
  Q --> R["reconciler"]
  R --> S1["Sweep stuck states:<br/>PENDING past expiry, refunds PROCESSING over 1 h,<br/>releases or payouts not done, holds near the provider cap"]
  R --> S2["Settlement match for a day:<br/>provider settlement report vs payments, refunds, splits"]
  R --> S3["Ledger integrity:<br/>every transaction balanced, clearing vs settlements"]
  S1 -->|"safe fix"| Heal["heal through the same SQL functions as webhooks"]
  S1 -->|"not safe"| Exc["recon_exceptions + alert"]
  S2 --> Match{"matched?"}
  Match -->|"yes"| Fees["post fees and GST on fees to the ledger"]
  Match -->|"no"| Exc
  S3 -->|"broken"| Exc
```

- **Sweeps, every 10 minutes:**
  - payments `CREATED`/`PENDING` past their hold, with a gateway order: look up the status, then confirm (a missed
    webhook) or expire;
  - refunds `PROCESSING` for more than an hour: look them up;
  - orders collected or expired for 15 minutes with no release or payout: run it again;
  - `REJECTED`/`CANCELLED` orders with no refund row: create one and alert (a bug detector);
  - model A holds within 7 days of the provider's cap: alert.
- **Daily settlement match.** Each finalist provides a settlement report (Cashfree, for example, has a settlements
  API). The day's report is matched item by item against `payments`, `refunds` and `payout_transfers`:
  - `recon_runs (id, provider, day, status, totals)`;
  - `recon_items (run_id, entity, ref, ours_paise, theirs_paise, status)`, where the status is `MATCHED`,
    `MISSING_OURS`, `MISSING_THEIRS`, `AMOUNT_MISMATCH` or `STATE_MISMATCH`.

  Matched fees, and the GST on them, are posted to the ledger. A mismatch goes to `recon_exceptions`, into the admin
  console queue (P7.4), and raises an alarm.

- **Rules.**
  - Each run is idempotent per (provider, day).
  - Only safe cases that a rule covers are healed automatically, such as a missed confirmation or a stuck release;
    anything else waits for a person.
  - Every action is audited with `actor_type = RECONCILER`.
- **Why a separate process.** It makes long, rate-limited provider calls, and must neither starve nor be starved by
  the API.

### P5.11 Go-live from test mode to live

- [x] **Merchant KYC pages:** Terms, Privacy, Refund and Cancellation, and Contact, as static `/legal/*` routes (#315;
      refunds and contact lead to the policies page, #304).
- [ ] **Provider dashboard:**
  - live keys **(user)**;
  - a webhook URL and secret per environment, and the events subscribed;
  - settlement and split settings as ADR-003 decides.
- [ ] **Test-mode plan on staging:**
  - success, failure, pending-then-success, and abandoned payments;
  - duplicate and out-of-order webhooks;
  - full and partial refunds, and a refund after release;
  - a store's share released on collection, and on a no-show;
  - a dry-run reconciliation of the test days.
- [ ] **Live pilot:**
  - `real_payments` on for one store;
  - one small internal test order;
  - watch the payment-success and webhook-lag alarms (P8.7);
  - a person reads the daily reconciliation for the first two weeks.
- [ ] **CA sign-off** on invoicing and tax for the chosen money model (P9.4).

### P5.12 Switching providers after the promotion

The pilot runs on a temporary 0% ([P4.5](#p45-recommendation-and-fallback-ladder)), so the move to the next provider
is planned rather than improvised.

- [ ] **Watch the promotion.** The admin console (P7.4) shows how much of it is used: GMV against the cap from
      `payments` per provider, and the days left to its end date. An alarm fires at 80% of the cap, and again 60 days
      before the end date.
- [ ] **Decide 60 days ahead.** Either negotiate with the current provider using the pilot's data, or pick the next
      rung of the ladder (P4.5). Record the choice in a new ADR that supersedes ADR-003.
- [ ] **Prepare the new provider:**
  - its merchant KYC;
  - under model A, onboarding every store again as its vendor, which takes the longest;
  - its adapter and webhook route (`/api/webhooks/<provider>`) deployed dark;
  - test mode on staging.
- [ ] **Switch gradually.** Move one store with the per-store `active_payment_provider` override, watch payment
      success for a few days, then move the rest.
- [ ] **Run both until the old provider drains.** Refunds on old payments go back through the provider that took them
      (refund to source), so the old account stays active, with its webhooks and reconciliation, until its refund
      window closes and every model A hold there has been released. Only then close it.
- [ ] **Customers notice only a different payment screen.** Carts, orders and order history are unaffected, because
      nothing in the order model depends on the provider.

**Tests for P5:**

- the state-machine matrix, including the new states;
- `create_checkout` and `confirm_payment` races: `Promise.all` on the last unit, and a payment after its hold
  expired;
- idempotent checkout and confirm;
- webhook signatures per adapter, against the provider's fixtures: valid, invalid, replayed and out of order;
- refund amount limits, retries, and the gateway lookup before a retry;
- ledger conservation (property test), with both payout strategies giving identical balances;
- reconciliation matching with injected mismatches;
- the policy engine's properties;
- the legacy client gated with `CLIENT_OUTDATED`.

**Docs:**

- new `docs/PAYMENTS.md`: the gateway, flows, webhooks, ledger postings, refunds, payouts, reconciliation, and
  runbook links;
- ARCHITECTURE (lifecycle v2, money flow), API, SCHEMA, PERMISSIONS, JOBS;
- DEPLOYMENT (provider env and webhook setup);
- CLAUDE.md §9 (hosts) and §10 (payment rules).

## P6 — Order experience

**Goal:** an honest wait time, a pickup that cannot hand food to the wrong person, notifications at the moments that
matter, and a staff board built for a rush. **Items:** R11.1, R13, R15, R25, R28.1. **Depends on:** P5 (the v2
lifecycle). **Size:** L. **Flags:** `pickup_qr`, `notifications_push`.

> **Done** (25 December 2026): built in five PRs straight into `dev` (#231–#235, follow-up #236), not on a `feat/P6`
> branch, against the simulated payment, and released. Its closing `/break` was the whole-app pre-release run of
> 23 December (#348, #368).
>
> **Still open (the user's):** a VAPID key pair and `PICKUP_CODE_SECRET` in `khanha/staging/app` and
> `khanha/production/app` if not already there ([DEPLOYMENT.md](../docs/DEPLOYMENT.md)); `notifications_push` on per
> store (`pickup_qr` was switched off again by #252 and stays off until a store wants codes); push tried on a real
> Android phone and on an iPhone with the app on the home screen; a screen at a pilot counter on `/display/<store>` if
> wanted; `min_client_version` raised to at least 0.6.0 (owed for the retired status route, [API.md](../docs/API.md)).
> And the **M6 check** on staging from a low-end Android phone and a tablet: the wait on the store card grows as
> orders queue; a paid order gets a token and, when ready, a code (with `pickup_qr` on); the tablet scans it (a second
> device types it) and the order is collected; a wrong code is refused; the phone gets a push when the order is ready
> and ten minutes before the window closes; the counter screen shows the token and drops it at collection; the tablet
> rings when an order needs accepting; Call reveals the number once and the audit shows who asked.
>
> **How it was built:** the P6 plan (done and deleted 25 December 2026; in git history), PR by PR straight into `dev`. It needs
> P5's lifecycle and none of P5's gates. Decided on 17 November 2026 (the user): notifications are in-app and Web
> Push only (no SMS, no email); the counter screen is built. The rush factor and the history correction wait for
> P7.1's tables. Where P6 built less than this section says (the table below is the record; it wins over the
> subsections):

| Roadmap says                                                                              | P6 does                                                                                                                                                                  | Picked up by                                                 |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| P6.1 a rush factor from demand against the normal for this hour of the week               | not built: the "normal" is `analytics_store_hourly`, which does not exist yet                                                                                            | P7.1                                                         |
| P6.1 a history correction from `eta_stats`                                                | not built, for the same reason; `promised_ready_at` and `ready_at` are recorded, so the data is there when it is                                                         | P7.1                                                         |
| P6.1 manual rush windows                                                                  | not built; staff already have Pause, and a manager can raise the base                                                                                                    | with the rush factor                                         |
| P6.1 `estimated_ready_at` recomputed live by a debounced `eta.refresh_store` job          | not built: the promise is shown and does not move. A job that rewrites every active order on each change costs writes and polls for a number nobody was promised         | when P7.4's accuracy figures show the promise drifting       |
| P6.1 `eta_breakdown jsonb` on the order                                                   | not stored                                                                                                                                                               | P7.1, if tuning needs the terms                              |
| P6.1 the range from the p90–p50 spread                                                    | the range is the estimate and the estimate plus the buffer                                                                                                               | P7.1                                                         |
| P6.2 `business_day_start` as a setting                                                    | a platform constant, 04:00 store-local (roadmap decision 15's default)                                                                                                   | a store that trades through 4 am                             |
| P6.2 a QR decoder loaded lazily where `BarcodeDetector` is missing                        | no decoder library: where the browser cannot scan, staff type the 6 digits                                                                                               | a pilot store whose device cannot scan                       |
| P6.2 "raises screen brightness where it can"                                              | the web cannot set brightness; the pickup card is black on white and holds a screen wake lock while open                                                                 | –                                                            |
| P6.3 SMS, email, WhatsApp                                                                 | in-app and Web Push only (the user); no SMS provider, no SES, no DLT                                                                                                     | after the pilot, through the same port                       |
| P6.3 `notification_preferences` per channel and event group                               | one switch per device: push on or off (a subscription exists or it does not)                                                                                             | the second channel                                           |
| P6.3 `notification_deliveries` with status and retries per channel                        | not built: the queue retries and dead-letters, and each send is one log line (P8.7 counts them); progress is per subscription because each push is its own queue message | the second channel                                           |
| P6.3 a push 30 minutes after collection asking for a rating; the surplus prompt for staff | neither: ratings are P7.5, and surplus is deferred                                                                                                                       | P7.5; after the pilot                                        |
| P6.4 `GET …/orders?since=<cursor>` and `pollAfterMs`                                      | not built: the board already costs a 304 when nothing changed, renders only changed cards, and its interval is a site setting                                            | when `perf-auditor` measures a busy board's poll over budget |
| P6.4 "mark a line unavailable" in the detail sheet                                        | not built: partial line refunds are deferred (P5 D9)                                                                                                                     | after the pilot                                              |
| P6.4 search                                                                               | a filter over the orders the board already holds; no search route                                                                                                        | –                                                            |
| P6.4 masked calling through a telephony provider                                          | a `tel:` link after an audited reveal                                                                                                                                    | the roadmap's "possible later improvement"                   |
| P6.2 the token `A-017`, counted per store and day (`token_prefix`)                        | a random three-digit number, unique per store and business day (#252)                                                                                                    | –                                                            |
| P6.5 the live ETA and its range on the order page                                         | the promise as one time after payment; the range is shown before payment (store card, menu, checkout), where the server computes both ends                               | P7.1, with the history's spread                              |
| P6.5 deal savings on the receipt; the rating prompt                                       | neither: no deals, no ratings yet                                                                                                                                        | with deals; P7.5                                             |
| P5.3 `POST /api/checkout/quote` (deferred from P5)                                        | built here, in PR 02                                                                                                                                                     | –                                                            |

### P6.1 ETA engine

R25: the estimate combines a store baseline, per-item offsets, store analytics, a rush-hour adjustment and a buffer.

```mermaid
flowchart LR
  B["Base prep<br/>store setting"] --> Sum
  I["Item offsets<br/>largest offset + extra units"] --> Sum
  Q["Queue<br/>orders ahead / parallel capacity"] --> Sum
  Sum["B + I + Q"] --> Rush["× rush factor<br/>demand vs normal for this hour"]
  Rush --> Hist["+ history correction<br/>median error, same hour of week"]
  Hist --> Buf["+ buffer"]
  Buf --> Clamp["clamp to min and max"]
  Clamp --> Out["promised_ready_at and a range"]
```

`server/src/domain/eta.ts` is pure and explainable. Its output is
`estimate(inputs) → { minutes, rangeMinutes: [low, high], breakdown }`.

| Term        | Formula                                                                                                                                                                                                            | Source                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| Base `B`    | `base_prep_minutes`                                                                                                                                                                                                | store setting, seeded from today's `prep_time_max_minutes`                 |
| Items `I`   | `max(prep_offset_minutes of the lines) + extra_item_minutes × max(0, units − 1)`                                                                                                                                   | `catalog_items.prep_offset_minutes`, store setting                         |
| Queue `Q`   | `ceil(active_orders_ahead / parallel_capacity) × per_order_queue_minutes`, where active means `PLACED` or `PREPARING`                                                                                              | live count (one indexed query), store settings                             |
| Rush `R`    | `clamp(1 + rush_sensitivity × (demand_index − 1), 1, max_rush_factor)`, where `demand_index = orders in the last 15 min / normal orders per 15 min for this hour of the week`; manual rush windows can set a floor | `analytics_store_hourly` ([P7.1](#p71-analytics-pipeline)), store settings |
| History `H` | the median of `actual_ready − predicted_ready` over the last 4 weeks for this store and hour of the week, used only with at least `eta_min_samples` samples, clamped to ±`eta_max_correction_minutes`              | `eta_stats`, rebuilt nightly                                               |
| Buffer `F`  | `eta_buffer_minutes`                                                                                                                                                                                               | store setting                                                              |
| Result      | `clamp(round((B + I + Q) × R + H + F), eta_min_minutes, eta_max_minutes)`; the range adds the p90–p50 spread (or `F`) on top                                                                                       | –                                                                          |

- **Where it is used.**
  - **Before checkout:** `GET /api/stores/:storeRef` includes `etaMinutes: { low, high }` for a typical one-item
    order. It is cached for 30 s under `store_eta:<id>` (not user-specific).
  - **For the actual cart:** `POST /api/checkout/quote` (P5.3) returns the ETA, together with the priced lines and
    the policy.
  - **At confirmation:** `confirm_payment` stores `promised_ready_at`, which anchors the SLA (P5.9), and
    `eta_breakdown jsonb` (for explainability and tuning).
  - **Live:** `estimated_ready_at` is recomputed for a store's active orders by a debounced
    `eta.refresh_store` job whenever an order ahead changes state. Customers see the live estimate; the SLA uses the
    promise.
- **Accuracy is a KPI.** The mean absolute error, and the share of orders ready inside the shown range, per store and
  per week, appear on the platform analytics ([P7.4](#p74-platform-admin-dashboard)), so the weights get tuned
  against data instead of guesses.
- **Tests (properties):**
  - the estimate never falls below `B + F` before clamping;
  - it rises monotonically with queue length and with demand;
  - corrections are clamped;
  - a store with no history gets exactly the rule-based value.

### P6.2 Pickup tokens and QR verification

R15. The token is what the counter calls out, and the code is what proves the order is yours.

```sql
create table public.store_token_counters (
  store_id uuid not null references public.stores (id) on delete cascade,
  business_date date not null,
  last_value integer not null default 0,
  primary key (store_id, business_date)
);
alter table public.orders
  add column business_date date,
  add column pickup_token text,                  -- "A-017"
  add column pickup_verified_at timestamptz,
  add column pickup_method text check (pickup_method in ('QR', 'CODE', 'MANUAL'));
create unique index orders_store_day_token_idx on public.orders (store_id, business_date, pickup_token)
  where pickup_token is not null;
```

- **Token.** It is assigned in `confirm_payment`, so only paid orders consume tokens and there are no gaps from
  abandoned checkouts. The counter update is
  `insert ... on conflict (store_id, business_date) do update set last_value = last_value + 1 returning last_value`,
  which the row lock makes safe under concurrency. The token is formatted as `token_prefix` plus a three-digit number.
  `business_date` is the local date in the store's time zone, rolled over at `business_day_start` (default 04:00, so
  a shift past midnight keeps its numbering). The global `order_number` stays as the support reference.
- **Pickup code.** It is 6 digits, derived rather than stored:
  `code = HMAC-SHA256(PICKUP_CODE_SECRET, order_id)` truncated to 6 decimal digits.
  - The owner's order DTO includes it (`pickup: { token, code, qrPayload }`). Staff DTOs never carry it; staff only
    verify it.
  - A database leak reveals no codes, and rotating the secret between business days invalidates only stale ones.
- **QR** encodes `fp1:<orderId>:<code>`. It is rendered on the customer's order page by a small encoder loaded
  lazily with the pickup card (its gzip cost is checked, target under 10 KB, and it is never in the initial bundle).
  The page raises screen brightness where it can, and shows the token and code in large type as the fallback.
- **Verification.**

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer
  actor S as Staff
  participant App as Staff board
  participant API as API
  participant DB as Postgres
  C->>S: shows the QR, or reads out the 6-digit code
  S->>App: scan or type
  App->>API: POST /api/stores/:storeId/orders/verify-pickup
  API->>API: rate limit, then match against READY orders of this store today
  alt match
    API-->>App: token, name, items
    S->>App: Hand over
    App->>API: POST /api/stores/:storeId/orders/:orderId/collect (method QR or CODE)
    API->>DB: rpc collect_order: COLLECTED, emit order.collected
    API-->>App: 200 order
  else no match
    API-->>App: 400 PICKUP_CODE_INVALID
  end
```

- **Matching a typed code.** A typed code is matched by computing the codes of the store's `READY` (and still
  recoverable `EXPIRED`) orders for today, a small bounded set, never by searching every order.
- **Brute-force protection.** Rate limit per staff user (P1.6), plus a lock per order after 5 wrong codes.
- **Manual override.** "Verified by name and phone" records `pickup_method = MANUAL`, which is audited.
- **Scanning** uses the browser's `BarcodeDetector` where it exists (Chrome on Android). The fallback is a decoder
  loaded lazily on the staff route only. Camera access is allowed by `Permissions-Policy: camera=(self)` (P0.6).
- **Optional counter display.** `/display/:storeSlug` is a public "Now serving" screen for a TV at the counter. It
  shows `READY` tokens only (no names), polls every 5 s with ETags, and hides tokens once they are collected.

### P6.3 Notifications

R13 and R28.1.

```mermaid
flowchart LR
  Ev["domain event,<br/>e.g. order.ready"] --> Q["q_notifications"]
  Q --> H["notify handler"]
  H --> Rules{"audience, template<br/>and preferences"}
  Rules --> Inbox["notifications row<br/>(in-app)"]
  Rules --> Push["Web Push<br/>(VAPID)"]
  Rules --> Sms["SMS<br/>(DLT template)"]
  Rules --> Mail["Email<br/>(receipts, refunds)"]
  Push --> D["notification_deliveries<br/>status and retries"]
  Sms --> D
  Mail --> D
```

- **Channels, in priority order:**
  - In-app (the order page, plus a small inbox).
  - **Web Push**, opt-in: customers and staff on Android Chrome. On iOS it needs the app installed to the home screen
    (16.4+), so add a `manifest.webmanifest`, which staff tablets want anyway.
  - **SMS**, for critical moments only: `order.ready`, `order.rejected` and `refund.processed`. It needs India's DLT
    registration of the sender and templates, a **long-lead item to start in P4**.
  - Email for receipts and refunds (Amazon SES).
  - WhatsApp is a later option through the same port.
- **Events and audiences:**

  | Event                        | Customer                                        | Staff                                                  |
  | ---------------------------- | ----------------------------------------------- | ------------------------------------------------------ |
  | `order.awaiting_acceptance`  | in-app ("waiting for the café")                 | push + in-page sound: "Accept order A-017 (4:00 left)" |
  | `order.placed` / `.accepted` | in-app, push                                    | in-page (new ticket)                                   |
  | `order.rejected`             | push, SMS: "refund on its way"                  | –                                                      |
  | `order.sla_breached`         | push: "running late, cancel for a full refund?" | in-page alert                                          |
  | `order.ready`                | push, SMS: "A-017 is ready at the counter"      | –                                                      |
  | pickup window closing (T−10) | push reminder                                   | –                                                      |
  | `order.expired`              | in-app: "not collected, the café was paid"      | surplus prompt (P3.6)                                  |
  | `refund.processed`           | push, email                                     | –                                                      |

- **Schema.**
  - `notification_preferences (user_id, channel, event_group, enabled)`.
  - `push_subscriptions (id, user_id, endpoint unique, p256dh, auth, user_agent, created_at, last_seen_at, revoked_at)`.
  - `notifications (id, user_id, store_id, event_id, type, title, body, data jsonb, created_at, read_at)`, unique on
    `(event_id, user_id)` for idempotency.
  - `notification_deliveries (id, notification_id, channel, status, provider_message_id, attempts, last_error, sent_at)`,
    unique on `(notification_id, channel)`.
- **Handler.**
  1. Map the event to its audience and template.
  2. Check preferences and quiet rules. For example, skip a "ready" push when the order is already collected, and
     skip anything stale by more than 10 minutes.
  3. Create the in-app row.
  4. Deliver on each channel through adapters (`web-push` with VAPID keys from env; an SMS provider behind
     `SmsSender`; SES).
  5. Retry with backoff. A 404 or 410 from a push service revokes that subscription.
- **Templates** are typed and live in code, one per event and channel, ready for i18n. An SMS template carries its
  registered DLT template id and must match the registered text exactly.
- **Client.**
  - A minimal hand-written service worker (`sw.js`) handles **push and notification clicks only**. It does not cache
    anything, which respects CLAUDE.md §2c.
  - The permission is asked at a moment of intent: after the first successful payment ("Get a ping when it's
    ready?").
  - Subscriptions go through `POST /api/me/push-subscriptions` and `DELETE /api/me/push-subscriptions/:id`.
  - Staff can switch on in-page sound and vibration (browsers need a gesture before playing audio).
- **Cost and consent.** SMS is limited by a per-user daily cap, and every channel is opt-in with toggles in Profile
  (consent under India's DPDP Act). Delivery success rate per channel is a dashboard metric.

### P6.4 Staff dashboard v2

R11.1: statuses, collection, a list of every order with a short summary, and an order detail with a call button.

- **Layout.** Tablet first, and still usable on phones. It reuses `StaffHeader`, `StaffFilters`, `StaffBoard` and
  `StaffOrderCard`, extended through variants per CLAUDE.md §5.
  - **Header:** store switcher, pause control (P2.5), sound toggle, clock and the offline badge.
  - **Lanes:** Needs acceptance (with a countdown), New, Preparing, Ready and Done. Search by token or name.
  - **Ticket:** token, name, item summary with modifiers, note, time since payment, an ETA or "late" badge, and the
    payment state.
  - **Detail sheet**, opened by tapping a ticket:
    - items and modifiers, and the note;
    - a timeline (paid, accepted, preparing, ready, collected, each with its actor);
    - the customer's name, and their phone number masked until the call button is pressed;
    - the **Call button** (a `tel:` link);
    - actions: accept, reject with a reason, start, ready, verify pickup, cancel with a reason, and mark a line
      unavailable (a partial refund, P5.5);
    - the refund status.
- **Privacy.** The list payload never carries phone numbers. `GET /api/stores/:storeId/orders/:orderId` returns
  `customerPhone` only when the caller has `orders.viewCustomerPhone`, and each reveal is audited. Masked calling
  through a telephony provider is a possible later improvement.
- **API.** Commands replace the generic status patch, because each has its own payload and permission:
  `POST /api/stores/:storeId/orders/:orderId/{accept,reject,start,ready,collect,cancel}`. Each is idempotent (P1.4)
  and calls exactly one SQL transition function. The legacy `PATCH .../status` maps onto them during compatibility.
- **Lean polling.**
  - `GET /api/stores/:storeId/orders?since=<cursor>` returns only orders changed since the cursor, plus
    `pollAfterMs`, so a busy board costs a few hundred bytes every 4 s.
  - A full refresh runs every 60 s, and whenever the board becomes visible again.
- **Offline.** Actions are disabled with a reason while offline, and retried with the same idempotency key. The board
  never guesses at state.

### P6.5 Customer order page v2

- **States and copy** come from `orderStatus.ts`, extended with the new lifecycle states:
  - awaiting acceptance: a countdown, and "you'll get a full refund if they can't make it";
  - late: a banner with "Cancel for a full refund";
  - ready: the pickup card with the token, the QR and the code;
  - expired: "not collected — the café has been paid; talk to them if you're on your way";
  - rejected or cancelled: the refund amount and its status.
- **Also:** the live ETA and its range, and Cancel with a preview (P5.8). The receipt shows modifiers and deal savings
  from the snapshots. After collection comes the rating prompt ([P7.5](#p75-feedback-and-ratings)).
- **Polling** follows the server's `pollAfterMs`, and stops at terminal states, as today.
- **Budgets.** The QR encoder and rating sheet are lazy, so the order page's LCP stays within the §2b budgets on the
  throttled 360px profile.

**Tests for P6:**

- the ETA properties;
- token uniqueness under 50 concurrent confirmations for the same store and day;
- the pickup-code match, lockout and manual override;
- notification idempotency when an event is delivered twice;
- the "ready" push skipped once the order is collected;
- a staff delta poll never misses a change (it carries an `updated_at` cursor, and a full refresh runs every 60 s);
- phone reveals audited.

**Docs:** ARCHITECTURE (pickup and notification flows), API, SCHEMA, COMPONENTS (pickup card, lanes, detail sheet),
JOBS (notification and ETA jobs), PERMISSIONS (phone reveal), DEPLOYMENT (VAPID keys, SMS provider env).

## P7 — Insights and engagement

**Goal:** restaurants and the platform see what is happening, and customers find what they want faster.
**Items:** R7, R10, R11.2 (analytics), R14, R22, R28.2, R28.7, R30, and R37–R43 in [P7-B](#p7-b-requested-changes-added-14-december-2026).
**Depends on:** P5 for money figures. P7.5 and P7.6 can start right after P2, and P7-B now. **Size:** L. **Flags:**
`reviews`, `usuals`, `recommendations`, and P7-B's own.

> **Where it stands** (25 December 2026): built are restaurant onboarding and admin MFA (#184) and the insights
> plan's PR 18 as an admin console (#364, #369: the shell, flags, settings, audit, notices and the restaurants list).
> Its PRs 19–24 (stores, users, overview, payments and reconciliation, jobs, usage) are not built. Open PRs: "Your
> usuals" (#371), reviews (#376, draft) and the CSV menu import (#372, draft). Analytics, the recommender, costs
> and the restaurant dashboard are not started. P7-B is tracked below.
>
> **How it is built:** [P7_INSIGHTS_AND_ENGAGEMENT.md](P7_INSIGHTS_AND_ENGAGEMENT.md), PR by PR straight into
> `dev`. Decided on 14 December 2026 (the user): P7 starts once P5's PRs 07–21 are in `dev`, so its money figures
> are real; the customer features come first (usuals, ratings), then analytics, the recommender, costs, the
> restaurant dashboard and the admin console; review comments are public, as written below; the recommender is the
> full v1, with content-based matching while a store has little history. This section predates
> [ADR-001](../docs/adr/001-brands-own-stores.md) as amended: there is no `catalog_items` table, so costs, ratings
> and recommendations key on `menu_items`. The full list is the plan's
> [Where P7 differs from the roadmap](P7_INSIGHTS_AND_ENGAGEMENT.md#where-p7-differs-from-the-roadmap). Where the
> plan and this section disagree, the plan is newer.

### P7.1 Analytics pipeline

> The rollups and their rebuild are built ([ANALYTICS.md](../docs/ANALYTICS.md)), and where they differ from this
> section the doc wins: money is paise in `bigint`, items are keyed by `menu_item_id`, `analytics_platform_daily` is
> not built (the overview sums store-days at read time), `eta_stats` arrives with its reader, and the backfill is
> `pnpm run analytics:backfill`, which marks days for the sweep. `cogs_paise` arrives with P7.2's costs.

R28.2. Rollup tables are rebuilt per store per day, so they are idempotent and self-healing, and no late or replayed
event can double-count.

```sql
create table public.analytics_store_daily (
  store_id uuid not null references public.stores (id),
  business_date date not null,                 -- store-local, same rule as tokens (P6.2)
  orders_paid integer not null default 0,
  orders_collected integer not null default 0,
  orders_expired integer not null default 0,
  orders_cancelled integer not null default 0,
  orders_rejected integer not null default 0,
  gross_sales integer not null default 0,      -- whole rupees
  refunds integer not null default 0,
  net_sales integer not null default 0,
  commission_paise bigint not null default 0,
  cogs_paise bigint not null default 0,        -- P7.2
  avg_accept_seconds integer,
  avg_prep_minutes numeric(6, 2),
  p90_prep_minutes numeric(6, 2),
  sla_breaches integer not null default 0,
  unique_customers integer not null default 0,
  new_customers integer not null default 0,
  rebuilt_at timestamptz not null default now(),
  primary key (store_id, business_date)
);
-- analytics_item_daily   (store_id, menu_item_id, catalog_item_id, business_date, qty_sold, gross_sales, qty_refunded, cogs_paise)
-- analytics_store_hourly (store_id, business_date, hour, orders, avg_prep_minutes)   -- rush patterns and the ETA inputs
-- eta_stats              (store_id, hour_of_week, p50_error_minutes, p90_error_minutes, samples, rebuilt_at)
-- analytics_platform_daily (business_date, gmv, orders, active_customers, new_customers, active_stores,
--                           refund_rate, sla_breach_rate, eta_mae_minutes)
```

- **Rebuild.** `rebuild_store_day(p_store_id, p_date)` recomputes one store-day from the source tables (orders,
  order items, refunds, ledger, `stock_movements`) and upserts it. A store-day is a few hundred rows, so a rebuild
  takes milliseconds.
- **Triggers.**
  - Terminal `order.*`, `refund.*` and review events mark `(store, business_date)` dirty in `analytics_dirty`.
  - A worker job rebuilds dirty days every minute.
  - A nightly pg_cron run rebuilds yesterday for every store (late events, time-zone edges) and refreshes `eta_stats`.
  - `npm run analytics:backfill -- --from <date>` rebuilds history.
- **Reading.** Monthly figures are summed from the daily rows at query time, so no monthly tables are needed.
  "Least popular" left-joins every listing active in the range, so an item that sold nothing appears with zero.
- **Read APIs** (never cached across users; each costs one indexed range scan):
  - `GET /api/stores/:storeId/analytics/summary?from&to&granularity=day|month` (`analytics.store`);
  - `.../analytics/items?from&to&sort=top|bottom`;
  - `.../analytics/hours?from&to`;
  - `GET /api/brands/:brandId/analytics/summary` (`analytics.brand`, which rolls up the branches);
  - `GET /api/admin/analytics/overview` and `.../stores?sort=` (platform).
- **CSV export.** Streamed `GET .../analytics/export.csv` for the same ranges.

### P7.2 COGS and expenses

R30: expenditure analytics from restaurant-entered costs.

```sql
create table public.catalog_item_costs (
  id uuid primary key default gen_random_uuid(),
  catalog_item_id uuid not null references public.catalog_items (id) on delete cascade,
  store_id uuid references public.stores (id) on delete cascade,     -- null = the brand default
  unit_cost_paise bigint not null check (unit_cost_paise >= 0),      -- costs are often fractional
  effective_from date not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique nulls not distinct (catalog_item_id, store_id, effective_from)
);
-- modifier_option_costs: the same shape, for add-ons ("Extra cheese" costs ₹8)

create type public.expense_category as enum
  ('RENT', 'SALARIES', 'UTILITIES', 'INGREDIENTS', 'PACKAGING', 'MAINTENANCE', 'MARKETING', 'OTHER');
create table public.store_expenses (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  category public.expense_category not null,
  amount_paise bigint not null check (amount_paise >= 0),
  incurred_on date not null,
  recurrence text not null default 'ONE_TIME' check (recurrence in ('ONE_TIME', 'MONTHLY')),
  note text check (char_length(note) <= 200),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
```

- **Effective dating, not order snapshots.** A cost applies from `effective_from`, with a store override taking
  precedence over the brand default. Costs are often entered after the fact, and rebuilding the affected days
  (P7.1) makes a late entry correct history.
- **Figures.**
  - **COGS** for a day = Σ quantity × the unit cost in effect that day (item plus modifiers).
  - **Gross margin** = net sales − COGS.
  - **Operating result** = gross margin − commission − expenses (monthly expenses are spread evenly across the
    month's days).
  - The UI shows "based on the costs you entered" whenever items lack costs.
- **Privacy.** Costs and expenses are `MANAGER`/`OWNER` only. They never appear in a public DTO; they have their own
  endpoints and never share a menu serializer. Every edit is audited.
- **Out of scope:** recipe-level costing and ingredient inventory.

### P7.3 Restaurant analytics dashboard

R11.2 analytics: daily and monthly orders, the most and least popular items, daily and monthly sales, and
expenditure.

- **Views** under `/manage/:storeSlug/analytics` (lazy, `analytics.store`):
  - **Today:** live counts by state, sales so far, average acceptance and prep time, and late orders.
  - **Days and Months:** orders, gross, refunds, net, and a trend.
  - **Items:** top and bottom by quantity, revenue and margin.
  - **Hours:** a heatmap of rush patterns, which feeds staffing and the ETA's manual rush windows.
  - **Customers:** new vs repeat, and the rating trend.
  - **Expenditure:** COGS, expenses, gross margin and operating result.
  - **Payouts:** from the ledger (P5.6): held, released and settled, with downloadable statements.
  - Brand owners get the same views across branches, with a branch column.
- **Charts** are hand-rolled SVG components in `components/charts/` (`Sparkline`, `BarChart`, `Heatmap`): no charting
  library, a few KB, and accessible (`<title>`, a data table fallback). A library is added only if a chart needs
  something these cannot do, after a gzip check (CLAUDE.md §2b).
- **Mobile-first.** Stacked cards, and horizontally scrollable tables with a sticky first column. Money uses
  `formatPrice`, and paise are converted in one place.

### P7.4 Platform admin dashboard

R14: onboard restaurants, view app analytics and usage load, and change site settings such as wait times. It grows
today's `/admin` settings page into a console, lazy per section.

The first slice, "an admin creates a restaurant and invites its owner" plus admin MFA, is built (#184, 23 November
2026), and so is the console's first slice: a hub, a page per section, grouped settings and an audit log (#364, #369).
The other sections are not built. The rest is planned in [P7_INSIGHTS_AND_ENGAGEMENT.md](P7_INSIGHTS_AND_ENGAGEMENT.md), which says where it
builds something different from the table below.

| Section        | Does                                                                                                                                                                                                                                                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview       | GMV, orders, active customers, checkout conversion (checkouts started → paid), refund rate, SLA breach rate, ETA accuracy, and a per-store table                                                                                                                                                                              |
| Onboarding     | A wizard: brand → stores (address, hours, settings) → invite the owner → payout account (model A: vendor onboarding and KYC with the aggregator; model B: bank details verified by penny drop) → menu import (CSV) → go-live checklist (hours set, at least N items, payout active, policy set, test order passed) → activate |
| Stores         | Activate, suspend or archive (audited), and a read-only "view as" of any store's board and menu for support                                                                                                                                                                                                                   |
| Users          | Search by email or phone (audited), block or unblock (`profiles.blocked_at`; `requireAuth` refuses with 403 `ACCOUNT_BLOCKED`), memberships                                                                                                                                                                                   |
| Settings       | Every site setting from A2, with its bounds: hold TTL, polling, default acceptance timeout and pickup window, default commission, refund speed, `min_client_version`, recommendation weights                                                                                                                                  |
| Flags          | Feature flags and their rules (P1.7)                                                                                                                                                                                                                                                                                          |
| Payments       | Refund search and retry, manual refunds (reason required, audited; a second admin approves above a threshold), disputes                                                                                                                                                                                                       |
| Reconciliation | Runs, exceptions, and actions: resolve, retry, adjust (P5.10)                                                                                                                                                                                                                                                                 |
| Jobs           | Queue depth, oldest-message age, dead letters with retry or discard (P1.2)                                                                                                                                                                                                                                                    |
| Usage and load | Requests per second, p95 latency, error rate, active users (last 5 minutes), queue depth and database connections, from `GET /api/admin/metrics/summary`, which reads the metrics backend (P8.7)                                                                                                                              |
| Audit          | The audit viewer (P1.3)                                                                                                                                                                                                                                                                                                       |

- **Hardening.** Admin accounts use Supabase MFA (TOTP), and `requireAdmin` requires the token's `aal` claim to be
  `aal2`, so a leaked password alone opens nothing. Destructive actions ask for a typed confirmation.

### P7.5 Feedback and ratings

R7: ratings for each dish and each restaurant.

```sql
create table public.store_reviews (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders (id),
  store_id uuid not null references public.stores (id),
  user_id uuid not null references public.profiles (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  comment text check (char_length(comment) <= 500),
  tags text[] not null default '{}',          -- from a fixed list: 'late', 'cold', 'great_taste', ...
  status text not null default 'PUBLISHED' check (status in ('PUBLISHED', 'FLAGGED', 'HIDDEN')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.item_ratings (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null unique references public.order_items (id),
  menu_item_id uuid not null references public.menu_items (id),
  catalog_item_id uuid references public.catalog_items (id),
  store_id uuid not null references public.stores (id),
  user_id uuid not null references public.profiles (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  created_at timestamptz not null default now()
);
create table public.rating_aggregates (
  entity_type text not null check (entity_type in ('store', 'catalog_item')),
  entity_id uuid not null,
  rating_count integer not null,
  rating_sum integer not null,
  display_rating numeric(3, 2) not null,       -- Bayesian average
  updated_at timestamptz not null default now(),
  primary key (entity_type, entity_id)
);
```

- **As built (P7 PR 02, `20261225110000_reviews.sql`).** `item_ratings` has `menu_item_id` and no `catalog_item_id`
  (a brand view groups copies through `template_item_id`), and a `review_id`; `rating_aggregates.entity_type` is
  `store` or `menu_item` and holds `rating_count` and `rating_sum` only, recounted in the review's own transaction, the
  shown value computed at read time; the word list is the table `review_blocked_words`.
- **Eligibility.** A review needs a `COLLECTED` order by the same user, within `review_window_days` (7). There is one
  review per order, editable for 24 h. Only verified purchases count, which is the main defence against fake reviews.
- **Flow.** After collection, the order page shows the rating card, and a push goes out 30 minutes later if the user
  opted in. The sheet has store stars, per-dish thumbs (mapped to 5 and 1, which keeps it one tap per dish), tag chips
  and an optional comment.
- **Display.**
  - The shown value is `display_rating = (C × m + Σ ratings) / (C + n)`, with the prior `m` and weight `C` as
    settings. It appears only once `n ≥ rating_min_count`, so one early 1-star review cannot sink a new café.
  - The store card shows "4.3 ★ (120)". The item card shows "92% liked" beside the text, never on the photo
    (CLAUDE.md §7).
- **Moderation.**
  - A word-list filter flags comments (`FLAGGED` is hidden until an admin reviews it).
  - Restaurants can report a review, and replies can come later.
  - Reviews are rate-limited (P1.6).
- **API.**
  - `POST /api/orders/:id/review` (idempotent).
  - `GET /api/stores/:storeRef/reviews?cursor`: public, published only; the author is shown as first name and
    initial.
  - `GET /api/stores/:storeId/reviews/manage` (`reviews.manage`).
  - Aggregates are updated by a debounced analytics job.

### P7.6 Your usuals

R10: a separate category at the top of the menu that repeats the items this user orders most, like Swiggy.

- **Query.** `user_top_items(p_user_id, p_store_id, p_limit)` scores each item the user got from `COLLECTED` orders
  at this store in the last 90 days as `Σ exp(−age_days / half_life_days)`. That is recency-weighted frequency:
  "often, and lately". It keeps items ordered on at least `usuals_min_orders` (2) separate orders, joins the current
  listing, drops unavailable items, and returns at most 6. It is served by a new index,
  `orders (user_id, store_id, created_at desc)`.
- **API.** `GET /api/me/stores/:storeId/usuals` requires sign-in. It is user-specific, so it is **never** put through
  `cached()` and never persisted on the client (CLAUDE.md §2c). It loads after the public menu and never blocks it.
- **UI.** A "Your usuals" rail above Popular, holding the same `MenuItem` objects as their real categories, so
  adding to the cart and stock limits behave identically, with an "Ordered 5 times" hint. It is hidden when empty or
  signed out, and its skeleton matches the rail 1:1 so nothing shifts.

### P7.7 Recommender v1

R22 (similarity, popularity, other users' orders) and R28.7 (recommendation updates).

- **Signals.**
  - **Popularity:** per store and daypart, from `analytics_item_daily` and `analytics_store_hourly`.
  - **Co-occurrence** ("people who ordered X also ordered Y"): counted over order pairs across all users, anonymous
    and aggregate only.
  - **Personal affinity:** from usuals and category preferences.
  - **Content similarity:** same category, tags and diet.
  - **Novelty:** a boost for new items.
  - Only items currently available are recommended.
- **Tables.**
  - `item_associations (store_id, item_id, related_item_id, co_orders, support, confidence, lift, updated_at)`, with
    the primary key `(store_id, item_id, related_item_id)`. It keeps only pairs above minimum support and lift.
  - `item_popularity (store_id, item_id, daypart, score, updated_at)`.
- **Jobs.** `order.collected` increments pair counts (incremental). A nightly rebuild recomputes the last 90 days with
  decay (R28.7).
- **Serving.**
  - **Not personal, so cacheable:** `GET /api/stores/:storeRef/recommendations?context=item:<id>` for "Goes well
    with" in the item sheet, and `?context=cart:<ids>` for the cart's "Add something?" (at most 3). Cache key
    `recs:<storeId>:<context>`, TTL 10 min.
  - **Personal, never cached:** `GET /api/me/stores/:storeId/recommendations` for the menu's "Recommended for you"
    rail. Its score, minus anything already in the cart, is:

    `w_affinity × affinity + w_popularity × popularity(daypart) + w_cooccurrence × cooccurrence + w_novelty × novelty`

    where `cooccurrence` is measured against the user's usuals, and the weights are site settings. Each result carries a reason code ("Popular at lunch", "Often ordered with Cold Coffee").
- **Measuring.**
  - Offline: hit rate at 5 on the last week's orders against a popularity-only baseline.
  - Online: rollout by flag percentage, with impressions, taps and add-to-cart from batched, anonymous events
    (`POST /api/events/recs`).
  - v2 ([P10.2](#p102-recommender-v2)) arrives only when v1 beats the baseline and data volume justifies it.
- **Privacy.** No customer ever sees another customer's history. Co-occurrence is aggregate, with a minimum support
  threshold so a pair from one person never surfaces.

**Tests for P7:**

- a day rebuilt twice gives identical rows;
- a late refund moves yesterday's net figure;
- effective-dated costs pick the right cost on boundary dates;
- review eligibility (only your own collected orders, one per order, window);
- the Bayesian display value;
- usuals never include another user's items;
- the minimum-support privacy threshold.

**Docs:** SCHEMA, API, COMPONENTS (charts, rating sheet, rails), JOBS (analytics and recommendation jobs), PERMISSIONS
(costs, analytics, admin MFA), a new `docs/ANALYTICS.md` for metric definitions (with its CLAUDE.md §6 row).

### P7-B Requested changes (added 14 December 2026)

Nine changes the user asked for on 14 December 2026, checked against the code that day; P7-B.3–P7-B.5 were widened
and P7-B.6–P7-B.8 added the same day with the user's clarifications. Eight are not built and are planned here as
**R37**–**R44**. The ninth, payment integration, is **R2** and stays in
[P5](#p5--payments-escrow-and-refunds) (its PRs 01–21 are merged; go-live is left), so it is not repeated here.

> **Done** (26 December 2026). Every PR is merged: P7-B.1, .2, .4, .6, .7 and .8, WhatsApp (.3: #322, #325, #340, the
> cart handoff #367), the café's side of pre-orders (#311), the customer's side (#353, #354) and cancelling one (#365).
> PR 03b was dropped: `profiles.phone` stays nullable ([P7-B.2](#p7-b2-required-phone-number)). The five flags are on
> after the migrations: `announcements`, `order_windows`, `notifications_whatsapp`, `whatsapp_chat` and
> `whatsapp_ordering`; the two WhatsApp messaging flags still send nothing until a café's number is `LIVE`. Closed on
> 26 December 2026 with the gate on a fresh `dev`, the chromium and WebKit e2e, a `claude-security` scan of the
> phase's server changes (no findings) and `/break`, whose breaks were fixed in #385 (a cutoff-only change of a run is no
> move; abandoned checkouts no longer pin a run; the Manage count) and #386 (the cart handoff into a pre-order cart,
> Register focus, the menu cover, grouped prep-list notes, the cancel line's day, big text in the item sheet), the rest
> listed in [TODO.md](TODO.md). The work that waited for P5 is outlined in
> [P5's plan](P5_PAYMENTS.md#from-p7-b-what-waited-for-p5-an-outline), what P7 inherits in
> [P7's plan](P7_INSIGHTS_AND_ENGAGEMENT.md#what-p7-b-hands-to-p7), and the user's open steps in
> [TODO.md](TODO.md). The plan file is deleted. The "Today" column below is as of 14 December 2026.

**Depends on:** shipped work only (P2.4 hours, P3 menu management, P6.1 ETA, P6.3 notifications), so P7-B can run
before P7.1–P7.7 and does not wait for P5. P7-B.3 also needs P7-B.2 and a WhatsApp provider (decision 7). **Size:** L.
**Flags:** `announcements`, `order_windows`, `notifications_whatsapp`, `whatsapp_chat`, `whatsapp_ordering`. **Order:** P7-B.1, P7-B.2, P7-B.6 and P7-B.8 first (small), P7-B.7's policy page and settings with them (its refunds wait for P5),
then P7-B.5 and P7-B.4 (the banner's pre-order slide needs P7-B.5), then P7-B.3 in its three slices. Start P7-B.3's Meta business verification and template approval now: like the DLT
registration in P4, they take the longest. Client copy is written in English and Hindi (P14).

| Step   | Request                                                                 | Today                                                                                                                                |
| ------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| P7-B.1 | Make the menu category optional                                         | `menu_items.category` is `not null`, and `createMenuItemSchema` requires it                                                          |
| P7-B.2 | Make the phone number required                                          | optional at sign-up, checkout and in the profile (`phoneField`); `profiles.phone` may be null                                        |
| P7-B.3 | WhatsApp: a menu bot, ordering, updates and support                     | not built; P6.3 names it "a later option through the same port"                                                                      |
| P7-B.4 | A banner on the store page: specials, live updates, announcements       | not built; P9.5 plans only a site-wide `status_banner` for incidents                                                                 |
| P7-B.5 | Pre-orders: order until a cutoff, cook one batch, collect at a set time | not built; a store only stops taking orders `last_order_minutes_before_close` before closing, and each order gets its own ETA (P6.1) |
| P7-B.6 | Make "Create an account" easy to find                                   | a small footer link under the login form                                                                                             |
| P7-B.7 | Decide the cancellation, refund, no-show and complaint policies         | P5.7–P5.9 plan them per store; P5.8 allows a 50% fee, which India's E-Commerce Rules restrict; no complaints or grievance officer    |
| P7-B.8 | Orders placed close together: same item, then same category, then FIFO  | the board is strictly FIFO (`listStoreOrders`, oldest first)                                                                         |

#### P7-B.1 Optional menu category

R37: an item can be saved with no category, for a café whose menu is one short list.

- **Today.** `menu_items.category text not null` (the init migration) is required by `createMenuItemSchema`
  (`server/src/schemas/menuItem.schema.ts`), copied into the order snapshot `order_items.category` (also `not null`),
  and grouped by `groupByCategory` in `server/src/services/menu.service.ts`.
- **Decision (the user, 15 December 2026).** An item saved without a category goes in a real category, "Others",
  rather than having none. "Others" is an ordinary category: its own chip, placed by its first item like any other,
  renamable, and reachable by "Sold out: all of a category". This replaced the first build (PR 01, #290), which stored
  null and listed such items last under "More items".
- **Migration.** Every null becomes `'Others'`; `menu_items.category` and `order_items.category` are `not null`, and
  `menu_items.category` defaults to `'Others'`. The blank checks stay, so a blank string is never a category.
- **API.** `category` is optional on create; absent or `null` files the item under `OTHERS_CATEGORY` (`"Others"`,
  `menuItem.schema.ts`), and `null` on an edit moves it there. A blank string is 400. The DTO is unchanged.
- **UI.** The item editor in `/manage` marks Category optional ("leave it blank for Others") and sends `null` when it is
  empty. The menu needs nothing new: "Others" is a category like the rest.
- **Tests.** Create with no category and with `null`, edit to `null`, a blank string refused; the column's default
  equals `OTHERS_CATEGORY`; the editor sends `null`; one e2e case at 360px.
- **Done when** an item saved with no category appears under "Others" on the menu and can be ordered.

#### P7-B.2 Required phone number

R38: every customer has a phone number the café can call about an order, and that WhatsApp (P7-B.3) can reach.

- **Today.** `phoneField` in `server/src/schemas/common.ts` is optional. `registerSchema`, checkout's `customerPhone`
  and the profile all use it, `profiles.phone` is nullable with a format check, and Register, Checkout and Profile
  show the field as optional.
- **Rule.** A phone number is required to sign up and to place an order. The profile can change it but never clear it.
  Older accounts have none, so they are asked once, at checkout, by a sheet that saves the number to the profile.
  Browsing and sign-in are never blocked.
- **Schema.** `profiles.phone` keeps allowing null, and the API enforces the rule. The planned `not null` (PR 03b)
  was dropped on 26 December 2026 (the user): Google sign-in (P15) creates an account with no number, which its first
  order saves (`saveFirstPhone`); account deletion clears the number; and an admin never gives one. A constraint
  would break all three.
- **API.**
  - `registerSchema.phone` becomes required (400 `VALIDATION_ERROR` without it).
  - Checkout takes the profile's number and refuses with 400 `PHONE_REQUIRED` when there is none.
  - The deployed client never asks for a number at checkout and cannot survive this, so the release bumps
    `min_client_version` (`docs/API.md` "Client version gate").
- **Verification.** The number is checked for shape only. A one-time code comes with the SMS or WhatsApp provider
  (decision 22).
- **Privacy.** Phone numbers are never logged (CLAUDE.md §19). Staff see a number only on their own store's orders, as
  today.
- **Done when** sign-up without a phone number fails, an older account is asked once at checkout and then orders
  normally, and an older client gets the refresh banner.

#### P7-B.3 WhatsApp: a menu bot, ordering, updates and support

R39: a customer messages a café on WhatsApp and gets choices: order on the website, order in the chat, message the
café, or call it. An order built inside the chat is finished on the website with the cart carried over. They can get order updates on WhatsApp,
and cancel or ask for a refund from the chat. Everything runs through the WhatsApp Cloud API and our own API, with the
website's rules.

- **Today.** Notifications are in-app and Web Push (P6.3: `server/src/services/notification.service.ts`, with the port
  in `server/src/integrations/push/`). There is no SMS or WhatsApp channel. A store has `contact_phone`.
- **Number.** One platform WhatsApp Business number serves every store (decision 25). Each store gets a link and a QR
  code (`wa.me/<number>?text=<store code>`) for its counter, menu card and social pages. The code in the first message
  picks the store; later chats stay with the store last used, and a "Change café" option switches.
- **Adapter.** A `whatsapp` channel beside push: a port, a fake for tests and local runs, and one provider adapter
  (Meta's Cloud API, or a BSP; decision 7). The provider's credentials are server-only deployment secrets
  (`docs/DEPLOYMENT.md`, `.env.example`), and nothing reaches the client. Incoming messages arrive at
  `POST /api/webhooks/whatsapp`: the signature is checked (`X-Hub-Signature-256`), each message id is handled once, and
  the webhook answers 200 at once and leaves the work to a job, so Meta's retries never act twice.
- **Linking the chat to an account.** WhatsApp proves the sender owns the number, but `profiles.phone` is only checked
  for shape (P7-B.2), so a matching number alone never opens an account's orders. The customer links once: "Connect
  WhatsApp" in the profile or on the order page opens `wa.me/<number>?text=LINK <code>` (a one-time code, valid 10
  minutes). The bot matches the code, stores `profiles.whatsapp_id`, marks the phone verified (decision 22) and records
  the opt-in. An unlinked chat can see the menu, order through the handoff and message the café, but sees no orders and
  cancels nothing.
- **Main menu.** The first message, and "menu" or "hi" at any time, gets the store's name and its open state (the same
  `openState` the website uses). Ordering on the website comes first, because it is the full experience: every item,
  option, pre-order and the banner. WhatsApp cannot put a link button and reply buttons in one message, so the greeting
  is two:
  1. **Order on the website**: a link button to that store's page, where the customer browses, orders and pays exactly
     as anyone arriving from a QR code does. No account is needed until checkout, and the guest path below applies.
  2. Three reply buttons:
     - **Order in WhatsApp**: the catalogue cart below, for a customer who would rather stay in the chat.
     - **Message the café**: hands the chat to the store's staff (below).
     - **Call**: a contact card with the store's `contact_phone`, which the phone dials on a tap (WhatsApp's buttons
       cannot carry a `tel:` link).

  A list adds **My orders** (linked chats only) and **Help**. Any later bot reply about ordering, such as a closed
  store's next opening, repeats the website link, so the customer can switch to the website at any point. A cart
  already started in the chat still carries over through the handoff.

- **Ordering in the chat, finished on the website.** Each store's menu is synced to a Meta catalogue (decision 26): a
  job pushes available items, prices and photos whenever the menu or stock changes. The customer builds a cart with
  WhatsApp's own product list and sends it. The webhook turns that cart into a **cart handoff**: a row with the store,
  the items and quantities, an unguessable token and a 30-minute expiry, and nothing about the customer. The bot replies
  with a "Review and pay" button to the store's cart page with `?handoff=<token>`, which needs no sign-in. The website
  reads the handoff once (`GET /api/cart-handoffs/:token`, after which it is spent), merges it into that store's cart
  and keeps the handoff id with it, and checkout runs as on the web: prices come from the database, stock and pre-order
  windows are decided by `place_order`, and payment happens on the website. An item that is sold out or changed is
  flagged in the cart, never dropped silently. The website's cart stays on the device as today; the handoff is the
  only cart kept on the server.
- **Customers with no account.** Nobody needs an account to chat, see the menu or build a cart in WhatsApp.
  - From the cart, Checkout sends a guest to sign in (`RequireAuth`, with `?next=` back to checkout), where "Create an
    account" is as prominent as "Sign in" (P7-B.6). The cart is on the device, so the sign-up round trip keeps it.
  - Placing the order sends the handoff id. If the phone number on the new account is the number of the chat the
    handoff was sent to, that chat is linked and the number verified there and then: the token reached only that chat,
    and the customer has claimed that number. The chat's number is kept on the server and never sent to the browser.
  - Otherwise, such as when someone forwarded the link, nothing is linked. The order page offers "Get updates on
    WhatsApp", which links the customer's own chat with a code.
- **Order updates.** Pre-approved utility templates only: `order.placed` ("Order A-017 received, pickup 19:30"),
  `order.ready`, `order.rejected`, `order.cancelled`, a reminder before a pre-order's pickup (P7-B.5), and
  `refund.processed` once P5 ships. No marketing messages. Each update carries buttons for the next useful step: "View
  order", "Call the café", and "Cancel" while the order can still be cancelled.
- **Support from the chat.** In a linked chat, "My orders" lists recent orders, and each offers what the website allows
  at that moment, nothing more:
  - **Cancel**: the same service and rules as the website's customer cancel (P5's `cancellation_by_customer` and the
    store's cancellation policy, P5.8). Any fee is shown first, and a second button confirms.
  - **Ask for a refund**: opens a refund request for the store to decide (P5.7); the outcome arrives as a template.
  - **Where is my order**: the status, and the pickup time or token.
  - **Report a problem**: hands the chat to the staff with the order attached.

  Each action runs as the linked profile, through the same service as the website, with `app.actor` set and a
  `domain_events` row marked `channel: whatsapp`. Someone else's order is "not found", as in the API. A refused action
  gets the message the website would show. Cancel and refund are offered only once P5 ships them on the website.

- **Message the café.** The bot stops answering that chat, and it appears in a **WhatsApp inbox** on `/staff`, a tab
  beside the board for that store's STAFF and above (decision 27). Staff reply from there within WhatsApp's 24-hour
  service window; once it has closed, only a template can reach the customer. "Back to the menu", or 24 hours without
  a staff reply, hands the chat back to the bot. Messages are kept 90 days (`whatsapp_messages`, scoped to the store)
  and never logged.
- **Consent.** Updates go only to customers who opted in, at linking or at checkout (`profiles.whatsapp_opt_in_at`;
  null means off), as WhatsApp's policy requires. A "STOP" reply turns updates off. The bot still answers when the
  customer writes first.
- **Delivery.** Updates go through the outbox and a worker job (P1.2), one message per (order, event): a repeated
  transition sends nothing, and a provider failure retries with backoff, then goes to the dead letters.
- **Cost.** Replies inside a conversation the customer started are free; templates are charged per message by Meta. The
  price and a monthly cap are recorded with decision 7 before any flag is turned on.
- **Security.** Unsigned webhook calls are refused; a handoff token is single-use, short-lived and holds no personal
  data; inbound messages are rate-limited per number; a chat action on an order checks that the linked profile owns it.
- **Build order.** Three slices, each behind its own flag: (a) updates and linking (`notifications_whatsapp`); (b) the
  bot, the staff inbox and support (`whatsapp_chat`); (c) the catalogue sync and the cart handoff (`whatsapp_ordering`).
- **Done when**:
  - a customer who scans a store's QR code gets the greeting, and "Order on the website" opens that store's page,
    where a guest orders and signs up at checkout without touching the chat again;
  - a cart built in WhatsApp opens on the website, ready to pay, with the same items;
  - someone with no account builds a cart in WhatsApp, creates an account on the website, pays, and gets the order's
    updates in that chat; a forwarded link links nobody's chat;
  - an opted-in customer gets "Order A-017 is ready" within a minute of READY, and a repeated READY sends nothing;
  - a linked customer cancels from the chat under the same rules as the website, and an unlinked chat cannot;
  - "Message the café" reaches the staff inbox and their reply reaches the customer;
  - the suite runs on the fake.

#### P7-B.4 Store banner: specials, live updates and announcements

R40: a big banner at the top of each store's page shows what is worth knowing right now: trending items, today's
special or a holiday special, a new item, "open late today" or "closes soon", pre-orders that are open, and the café's
own announcements and promotions. The store list shows the platform's notices in the same banner.

- **Today.** Nothing. A store has `tagline`, `description` and a pause message (`pause_reason`). P9.5's site-wide
  `status_banner` setting is for incidents and stays as it is.
- **Two kinds of slide.**
  - **Posted** by the café: today's special, a holiday special, an announcement or a promotion. Stored in
    `announcements` (below), each with a kind that sets its label, and optionally an item it opens.
  - **Automatic**, worked out from data the store already keeps, so it is never typed in and never stale:

    | Slide           | Comes from                                                                | Shows                                       |
    | --------------- | ------------------------------------------------------------------------- | ------------------------------------------- |
    | Trending now    | `order_items` of the last 2 hours: the top 3 items with at least 5 orders | "Trending: Cold coffee, Veg puff"           |
    | Open late today | today's `store_schedule_exceptions` row of kind SPECIAL_HOURS (P2.4)      | "Open till 23:00 today"                     |
    | Closes soon     | `openState`, within `closing_soon_minutes` of the last order time         | "Last orders in 20 min"                     |
    | Pre-orders open | an open order window (P7-B.5)                                             | "Ramen night: order by 17:00, pickup 19:30" |
    | New on the menu | items created in the last `new_item_days` days                            | "New: Mango lassi"                          |

    The café can switch each automatic slide off. The thresholds are site settings (`docs/CONFIGURATION.md`).

- **Order of slides.** The urgent ones first (closes soon, pre-orders open, open late today), then posted slides in the
  café's order, then trending and new. At most `max_banner_slides` (5).

```sql
create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  store_id uuid references public.stores (id) on delete cascade,           -- null = platform-wide (admins only)
  kind text not null check (kind in ('SPECIAL', 'HOLIDAY', 'ANNOUNCEMENT', 'PROMOTION')),
  title text not null check (char_length(title) between 1 and 60),
  body text check (char_length(body) <= 200),
  image_url text,                                                          -- from the media pipeline (P3.3), like menu photos
  menu_item_id uuid references public.menu_items (id) on delete set null,  -- "Order now" opens this item
  position smallint not null default 0,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (ends_at is null or ends_at > starts_at)
);
-- stores.banner_auto_off text[] not null default '{}': the automatic slides this café has switched off
```

- **Links stay inside the app.** A slide may open one of the store's own items or its pre-order, never an external URL:
  no new runtime host, and no outside link on a page customers trust.
- **Who.** A store's OWNER and MANAGER post for their store (a new `announcements.manage` capability in
  `server/src/domain/permissions.ts`), and ADMIN posts platform-wide ones. Writes are audited. At most
  `max_active_announcements` (3) posted slides are live per store; one more is refused with 409
  `ANNOUNCEMENT_LIMIT_REACHED`.
- **API.** `GET/POST/PATCH/DELETE /api/stores/:storeId/announcements[/:id]` (`announcements.manage`) and
  `/api/admin/announcements[/:id]`. The public menu response gains an additive `banner` field, the slides already built
  and in display order, and the store list gains the platform's; the client applies no rules of its own and makes no
  extra request. The read cache is invalidated on every announcement, hours or window write, and its TTL ends at the
  next change it can predict (a start or end time, the closing-soon threshold, a cutoff), capped at 60 seconds because
  trending moves. Trending holds item totals only, nothing about any customer.
- **UI.** A full-width banner at the top of the store page, above the categories. Its height is reserved so nothing
  shifts. Photo slides use the item's or the announcement's photo through `FoodPhoto` (lazy, sized like menu photos);
  text slides use a theme colour and a `lucide-react` icon. Each slide has a label (Trending, Today's special, Holiday
  special, New, Open late, Closing soon, Pre-order, Promoted), a title, one line, and an action: open the item, start
  the pre-order, or none. Customers swipe between slides, with dots; it never moves on its own, which would need a
  pause control and costs CPU on the target phones. A dismissed posted slide stays hidden on that device (by id).
- **Editor.** At `/manage/:storeSlug/banner`: posted slides with their kind, title, text, photo, item and start and end
  (native date and time inputs), drag to reorder, the automatic slides' switches, and a live preview at phone width.
  Platform slides are in the admin console (P7.4).
- **Done when** a manager schedules today's special that appears at its start time, opens its item and disappears at
  its end time (from the cache too); "Open till 23:00 today" appears when the hours say so; trending shows only past
  its threshold; and a STAFF member cannot post.
- **Not in scope:** paid placement and third-party ad networks (decision 23).

#### P7-B.5 Pre-orders: order windows with a set pickup time

R41: a café sells chosen items by pre-order only. It collects orders until a cutoff, cooks only those orders as one
batch, and everyone collects at a set time. For example, ramen is ordered until 17:00 on Friday, the kitchen cooks just
those bowls, and they are ready at 19:30. Any items, any days and times, once or every week, set up by the manager
alone.

- **Today.** A store takes orders while it is open, until `last_order_minutes_before_close` before closing
  (`server/src/domain/schedule.ts`, `openState`), and each order gets its own ETA (P6.1).
- **Model.** A pre-order (an _order window_) names its items, when orders open, the cutoff and the pickup time. Its
  items can be bought only while one of its windows is open; the rest of the menu works as today. A café whose whole
  menu is pre-order puts every item in it. A window happens once or repeats weekly, and each occurrence is a dated
  **run**, so one Friday can be changed or skipped without touching the others.

```sql
create table public.order_windows (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),    -- "Friday ramen night"
  repeat_weekdays smallint[] not null default '{}',                 -- ISO pickup days, like store_hours; empty = once
  opens_days_before smallint not null default 0 check (opens_days_before between 0 and 13),
  opens_at time not null,                                           -- store-local, like the hours
  cutoff_days_before smallint not null default 0 check (cutoff_days_before between 0 and 13),
  cutoff_at time not null,
  pickup_from time not null,
  pickup_until time not null,
  max_orders integer check (max_orders > 0),                        -- an optional cap per run
  allow_modifiers boolean not null default false,                   -- may customers pick item options?
  allow_notes boolean not null default false,                       -- may customers add notes?
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (pickup_from < pickup_until)
);
create table public.order_window_items (
  window_id uuid not null references public.order_windows (id) on delete cascade,
  menu_item_id uuid not null references public.menu_items (id) on delete cascade,
  max_qty integer check (max_qty > 0),                              -- "40 bowls per run"
  fixed_modifier_option_ids uuid[] not null default '{}',           -- the choice used when options are off
  primary key (window_id, menu_item_id)
);
create table public.order_window_runs (
  id uuid primary key default gen_random_uuid(),
  window_id uuid not null references public.order_windows (id) on delete cascade,
  pickup_on date not null,
  opens_at timestamptz not null,                                    -- worked out in the store's timezone
  cutoff_at timestamptz not null,
  pickup_from timestamptz not null,
  pickup_until timestamptz not null,
  skipped boolean not null default false,                           -- "no ramen this Friday"
  closed_at timestamptz,                                            -- set by the cutoff job
  unique (window_id, pickup_on),
  check (opens_at < cutoff_at and cutoff_at <= pickup_from and pickup_from < pickup_until)
);
-- orders.window_run_id uuid references public.order_window_runs (id)
-- orders.pickup_from, orders.pickup_until timestamptz: the promise, copied when the order is placed
```

- **Runs.** Saving a window creates its runs for the next `order_window_horizon_weeks` (4), and a daily job keeps the
  horizon filled. Editing a window rewrites its future runs that have no orders yet. A run that has orders keeps its
  times unless the manager changes that run, and then its customers are told (P6.3, and P7-B.3 once on).
- **Placing.** `place_order` checks inside its transaction, on the database clock, so an order placed at 16:59:59 is
  decided there and never in app code:
  - every pre-order item in the cart must be in a run that is open now (`opens_at <= now() < cutoff_at`, not skipped),
    or the order is refused with 400 `ORDER_WINDOW_CLOSED`;
  - the run's `max_orders` and each item's `max_qty` are counted under a lock on the run row, and a full run is 409
    `ORDER_WINDOW_FULL`;
  - one order is either ASAP or for one run: a cart that mixes them is 400 `ORDER_WINDOW_MIXED` (decision 24), and the
    cart stops it earlier ("Ramen is a pre-order for Friday 19:30: place it as its own order");
  - item options are refused with 400 `MODIFIERS_NOT_ALLOWED` when the window does not allow them, and the item's
    `fixed_modifier_option_ids` are applied instead; a note (on the order or a line) is refused with 400
    `NOTE_NOT_ALLOWED` when notes are off. A note is refused, never dropped silently: it may be an allergy;
  - the run and its pickup times are copied onto the order. Stock and holds work as today.
- **Several pre-orders at once.** A café may have any number of pre-orders open at the same time, such as Friday
  ramen and Saturday momos. Each is ordered, paid for and cancelled separately (the user, 14 December 2026). The cart
  holds ASAP items or one run's items. Adding an item that does not fit says so and offers to place the current cart
  first or to clear it; nothing is moved between carts silently. The orders page groups a customer's pre-orders by
  pickup time.
- **Options and notes, only when the café allows them.** Batches are cooked to one recipe, so a new pre-order allows
  neither.
  - With options off, an item whose option group is required (such as a size) needs its choice fixed in the form, or it
    cannot be added to the pre-order.
  - The menu hides the option picker and the note field accordingly, and the prep list shows the fixed choice once.
  - Ordinary orders get the same store-wide switch: `stores.allow_order_notes` (default on, today's behaviour).
  - Notes become per line (`order_items.note`, "no onion") as well as per order, both bounded by `LIMITS.noteMax`.
  - The deployed client always shows the order note, so a store can turn notes off only once the client gate from
    P7-B.2 has moved everyone to a client that reads the switch.
- **Cancelling and refunds** (the user's rule, 14 December 2026). This replaces the store's cancellation policy (P5.8)
  for pre-orders only:
  - **Before the cutoff** the customer may cancel at any time, from the order page or WhatsApp, for a 100% refund.
    Nothing has been cooked.
  - **After the cutoff** the customer can neither cancel nor be refunded, and that includes not collecting the order:
    it expires at `pickup_until` plus the pickup window (P5.9), and the café is paid. Checkout states this before
    payment ("Free to cancel until Fri 17:00. After that, no cancellation or refund.") and the order snapshots it.
  - **When the café does not deliver, the refund is 100% and automatic, whatever the time.** That covers a run the café
    cancels or skips after taking orders, an item it cannot make (the whole order until P5 D9's partial refunds ship), and an order not READY by `pickup_until`
    (the P5.9 SLA breach, measured from the pickup time). It also covers a wrong or missing item reported at the counter
    or within the complaint window ([P7-B.7](#p7-b7-order-policies-cancellation-refunds-no-shows-and-complaints)).
  - **When the café moves a run's pickup time** after taking orders, each customer is told and may cancel for a 100%
    refund until the new pickup time, even after the cutoff: the café changed the deal.
  - Until P5 ships payments, "refund" means the simulated payment's reversal, and the rule is enforced the same way.
- **Customers.** A pre-order item carries a chip ("Pre-order · Fri 19:30") and a line: "Order by Fri 17:00 · pickup
  19:30–20:30", or, while closed, "Orders open Tue 09:00". Checkout and the order page show the pickup time instead of
  the ETA. The customer gets a confirmation and a reminder `pickup_reminder_minutes` before `pickup_from` (push, and
  WhatsApp once on). The banner (P7-B.4) shows open pre-orders.
- **Staff board.** Before the cutoff, a run's orders sit in a collapsed "Pre-orders" lane ("Ramen night · Fri 19:30 ·
  23 orders so far") and stay out of the live queue. At the cutoff a scheduled job (P1.2) closes the run and emits
  `order_window.closed`, and the board shows the run's prep list: totals per item and option ("Ramen × 34, extra egg ×
  12"), printable. "Start batch" moves the run's orders to PREPARING and "Batch ready" moves them to READY, one
  transition per order through the existing function, each with its own `domain_events` row and a repeated one leaving
  none. Every customer is told. A single order can still be moved on its own. Pre-orders skip acceptance (decision 24).
- **Manage.** At `/manage/:storeSlug/pre-orders`, for OWNER and MANAGER (a new `preorders.manage` capability). One form
  that fits a phone, in plain words:
  1. **Name**: "Friday ramen night".
  2. **Items**: picked from the menu with a search, each with an optional limit per run ("40 bowls").
  3. **Pickup**: once on a date, or every week on chosen days (Mon–Sun chips); from and until.
  4. **Orders open**: "[3] days before at [09:00]", or "now" for a one-off. **Orders close**: "[same day] at [17:00]".
  5. **Limit** (optional): the most orders per run.
  6. **Customers may**: "choose item options" and "add notes" (both off at first); with options off, the fixed choice
     for each item that needs one.

  As it is edited, one sentence says what customers will see: "Customers can order Ramen from Tuesday 09:00 until
  Friday 17:00 and collect it on Friday between 19:30 and 20:30. Up to 40 bowls." Below it are the next four runs, each
  with "Change this one" and "Skip" (for a holiday). The inputs are native date and time fields (CLAUDE.md §2b); the
  form, the zod schema and the database check the same bounds. A list shows every pre-order with its next run and its
  order count so far.

- **API.** `GET/POST/PATCH/DELETE /api/stores/:storeId/order-windows[/:id]` and `PATCH .../order-windows/:id/runs/:runId`
  (change or skip one run), with `preorders.manage`; `GET .../order-window-runs/:runId/prep-list` and
  `POST .../order-window-runs/:runId/transition` (the batch moves), with `orders.transition`. The public menu gains an
  additive `preorder` field on each pre-order item: its next or open run, with the order-by and pickup times.
- **Pickup windows.** When P5.9 lands, its SLA and pickup window run from the order's `pickup_from` and `pickup_until`
  instead of from the ETA. Until it lands, the cutoff job and the late check use the same columns.
- **Done when** the ramen example works end to end:
  - a manager sets it up on a 360px phone without help;
  - an order placed a second before the cutoff succeeds and one placed a second after fails (a concurrent test at the
    boundary), and a run's limits hold under concurrent orders;
  - a mixed cart is refused, and every other item orders as ASAP exactly as before;
  - two pre-orders open at once are ordered and paid separately;
  - with options and notes off, an order carrying either is refused, and with them on both reach the ticket;
  - a cancellation a second before the cutoff refunds 100% and one a second after is refused; a skipped run with
    orders refunds every one of them; an order not ready by `pickup_until` refunds 100%;
  - the board shows the lane, then the prep list at the cutoff, and "Batch ready" tells every customer;
  - a skipped Friday takes no orders.

#### P7-B.6 Sign-up that is easy to find

R42: someone who arrives without an account, from WhatsApp, a QR code or checkout, finds "Create an account" at once,
and a failed sign-in leads there instead of to a dead end.

- **Today.** `Login.tsx` shows sign-up only as the `AuthCard` footer link "New here? Create an account", under the form,
  where it is easy to miss. Both pages already keep `?next=`, so a guest from checkout returns there.
- **Login page.** A full-width secondary button, "Create an account", sits right under "Sign in" at the same size
  (44px or more), and the footer link goes. Opened from checkout, the page's heading says why: "Sign in or create an
  account to place your order".
- **A failed sign-in.** "Wrong email or password." is followed by a button, "New here? Create an account", that opens
  sign-up with the email filled in and `?next=` kept. The server is never asked whether the email exists (the user,
  14 December 2026), so the login page reveals nothing more about who has an account. Sign-up's existing `EMAIL_TAKEN`
  answer stays rate-limited as it is.
- **Sign-up page.** Its form keeps the email and phone the customer has already typed (the session draft), and its
  footer offers "Already have an account? Sign in" the same way.
- **Done when** an e2e case signs in with an unknown email, taps the button, finds the email filled in, signs up, and
  lands back on checkout with the cart intact, at 360px and 1280px.

#### P7-B.7 Order policies: cancellation, refunds, no-shows and complaints

R43: one written set of rules for cancelling, refunds, late food, food that cannot be made, no-shows and complaints,
shown to customers before they pay, lawful in India, and the same on the website and in WhatsApp. These are platform
rules: a store's own policy (P5.8) chooses only within them. P5.7–P5.9 and P7-B.5 carry them out; this step adds
the complaints, the grievance officer, the abuse limits and the policy page.

> **Decided on 14 December 2026** (the user asked for the research and the decisions). Researched against Indian law
> and the published terms of Flipkart, Swiggy, Zomato, McDelivery, Starbucks, Uber Eats, DoorDash, IKEA and Toast. A
> lawyer confirms the [questions below](#questions-for-a-lawyer) before live payments (P5.11, decision 28).

**What the law requires** (the sources are listed under [Sources](#sources-for-the-order-policies)):

- **Cancellation fees must be symmetric.** The Consumer Protection (E-Commerce) Rules, 2020, rule 4(8): no
  cancellation charge after the customer has confirmed the purchase, unless the platform bears a similar charge when it
  cancels on its own. Consumer commissions have ordered Zomato to pay customers it charged for cancelling.
- **A refund for deficient or late supply cannot be refused** (rules 6(3) and 7(4); the Consumer Protection Act 2019,
  s.2(47): refusing one within the period stated, or 30 days, is an unfair trade practice).
- **No hidden terms.** The CCPA's Dark Patterns Guidelines, 2023, ban drip pricing, false urgency and forced action:
  every rule that can cost the customer money is shown before payment. Consent is an explicit act, never a pre-ticked
  box (rule 4(9)).
- **A grievance officer.** Name, designation and contact published; every complaint acknowledged within 48 hours and
  resolved within one month (rules 4(4) and 4(5)). The seller's legal name, address and customer-care contact are shown
  (rule 4(2)).
- **Refunds go back to where the money came from.** Consumer commissions have fined platforms (JioMart, ₹75,000) for
  refunding to a wallet without consent.
- **Debited but no order.** RBI's turnaround circular (RBI/2019-20/67) covers failed transactions: a UPI merchant
  payment that is debited but not confirmed is reversed by T+5, or the bank pays ₹100 a day. Our reconciliation (P5.10)
  refunds such a payment far sooner.

**The rules**

| What happened                                                        | Rule                                                                                                                                                                                                                      | Money back                                         |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| The customer cancels before the store accepts                        | always allowed                                                                                                                                                                                                            | 100%                                               |
| The customer cancels later, an ordinary order                        | allowed until the point the store's policy sets (below), then not offered; **no cancellation fee is ever charged**                                                                                                        | 100% while allowed                                 |
| The customer cancels a pre-order                                     | allowed until the cutoff, then not offered (P7-B.5)                                                                                                                                                                       | 100% before the cutoff                             |
| The store rejects or cancels, acceptance times out, a run is skipped | automatic, started at once, the customer told why                                                                                                                                                                         | 100%                                               |
| An item cannot be made after payment ("no food")                     | the store tells the customer, then cancels the whole order; it never substitutes or drops an item silently. Once partial line refunds ship (P5 D9, after the pilot), the customer may instead keep the rest of the order  | 100% (that line's price once D9 ships)             |
| Late: not READY by the promise plus `sla_buffer_minutes` (10)        | the customer may cancel at any stage (P5.9); a pre-order's promise is `pickup_until`                                                                                                                                      | 100%                                               |
| Wrong or missing item, or a quality problem                          | put right at the counter (remade or handed over) first; otherwise reported in the app within `complaint_window_hours` (24) of collection, with a photo where one helps, and decided by the store within 48 hours          | a remake, or 100% if the store cannot put it right |
| Not collected (no-show)                                              | held `pickup_window_minutes` (30) after READY, a pre-order until `pickup_until` plus that window; a reminder 10 minutes before the end; then `EXPIRED`, the café is paid, and late collection stays possible (decision 6) | none                                               |
| Payment debited, no order created                                    | reconciliation refunds it automatically (P5.10)                                                                                                                                                                           | 100%                                               |

- **When self-cancel ends** is the only thing a store's policy chooses (P5.8): **Flexible**, until the order is
  PREPARING; **Standard** (the default), until the store accepts or 1 minute after paying (an admin sets it), whichever is later, and never once preparing starts;
  **Strict**, until the store accepts. Every allowed customer cancellation refunds 100%:
  `max_cancellation_fee_percent`
  becomes 0 (a one-row migration in P7-B.7's first PR), so the fee path built in P5 PR 04 takes nothing. Raising it later needs the
  symmetric charge on store cancellations first (a lawyer's question).
- **Refunds.**
  - Always to the original payment method through the provider's refund API (P5.7), started within an hour of what
    triggered it.
  - The customer is told "usually within a day for UPI, up to 7 working days for cards" and given the refund reference.
  - There is no wallet or store credit.
  - Gateway fees are never taken out of a refund: the store bears them when it is at fault, the platform otherwise.
- **Abuse limits** (site settings, written in the terms, the customer told, appeals to the grievance officer):
  - `no_show_limit` (3) no-shows within 30 days suspend pre-ordering for 30 days; ordinary prepaid orders continue.
  - More than `complaint_review_limit` (2) upheld complaints within 30 days send the next ones to admin review instead
    of the store.
  - Every pickup order is prepaid (P5 D12), so there is no cash-on-pickup no-show risk.
- **Disclosure.**
  - Next to the Pay button: one line for the order's cancel rule and one for collection, such as "Free to cancel until
    the café accepts · Collect within 30 minutes of ready", with "View policy".
  - Pre-orders show the cutoff and pickup window instead.
  - A public `/policies` page holds the full rules: cancellation, refunds, no-shows, complaints, the grievance officer,
    and the seller's legal name, address and contact.
  - The order keeps the policy version it was paid under (P5.8's snapshot) and the time the customer accepted it.

**Complaints and the grievance officer**

The table and its functions are in [SCHEMA.md](../docs/SCHEMA.md#complaints).

- **Customers** report from the order page ("Report a problem"), or from WhatsApp (P7-B.3). An order complaint is
  accepted until `complaint_window_hours` after collection; anything else, and anything later, goes to the grievance
  officer.
- **Acknowledgement** is automatic and immediate (in the app, and on WhatsApp when linked), so the 48-hour duty is
  always met.
- **The store decides** an order complaint on `/staff` within 48 hours: put right, refunded, or declined with a reason.
  Past 48 hours it escalates to the admin console, which also takes appeals.
- **Every complaint closes within 30 days.** An alarm fires at 25 days. Each change is audited (`complaint.*` events).
- **The grievance officer** is named in site settings (`grievance_officer_name`, `_designation`, `_email`, `_phone`)
  and shown on `/policies` and in the footer.
- **Done when**:
  - a complaint is acknowledged at once, decided by the store or escalated at 48 hours, and closed within 30 days on
    the fake clock;
  - checkout shows the rules before payment, and the order keeps the version;
  - a fourth no-show in 30 days blocks pre-ordering with a clear message;
  - `max_cancellation_fee_percent` is 0 and a property test finds no customer cancellation that refunds less than 100%.

##### Questions for a lawyer

1. Is ending self-cancel at acceptance or at a pre-order's cutoff, and keeping the price on a no-show, lawful without
   a symmetric charge under rule 4(8)?
2. Is the platform a marketplace or an inventory e-commerce entity under the Rules? That decides which of rules 5–7
   apply, and whether a nodal officer is needed as well.
3. Does a 24-hour complaint window sit with the Act's 30-day default and the limitation periods?
4. Are there amendments or CCPA directions since 2023 that the research could not verify (a reported May 2025
   direction to Swiggy and Zomato on cancellation and refunds, and a June 2025 advisory to self-audit for dark
   patterns)?
5. Do the abuse limits need a notice-and-appeal process, and what do they mean under the DPDP Act?
6. Do FSSAI or campus rules govern throwing away or donating uncollected food?

##### Sources for the order policies

- Consumer Protection (E-Commerce) Rules, 2020, G.S.R. 462(E): <https://www.legitquest.com/act/consumer-protection-e-commerce-rules-2020/91C8>
- Cancellation charges under rule 4(8): <https://www.mondaq.com/india/dodd-frank-consumer-protection-act/1228982/e-commerce-101-cancellation-charges>
- CCPA Dark Patterns Guidelines, 2023: <https://www.legal500.com/intelligence/india/consumer-protection/ccpa-issues-guidelines-for-prevention-and-regulation-of-dark-patterns-2023-effective-30-november-2023>
- RBI turnaround times for failed transactions: <https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=11693&Mode=0>
- Zomato ordered to pay over cancellation charges: <https://www.barandbench.com/news/litigation/consumer-forum-orders-zomato-to-pay-customer-8250-for-cancelling-food-orders-worth-250>
- Wallet refunds without consent penalised: <https://trak.in/stories/rs-75000-penalty-on-jiomart-for-refunding-re-1-in-wallet-without-consent/>
- Flipkart food terms (cancellation, merchant cancellation, refunds, grievance officer): <https://www.flipkart.com/pages/food-terms>
- McDelivery terms: <https://mcdelivery.co.in/terms-and-conditions>
- Uber Eats order errors: <https://merchants.ubereats.com/us/en/order-errors/>
- DoorDash, orders never picked up: <https://help.doordash.com/merchants/s/article/What-if-a-Dasher-or-customer-never-picked-up-the-order?language=en_US>
- Razorpay refunds: <https://razorpay.com/docs/payments/refunds.md>

#### P7-B.8 Prep order: group orders that arrive close together

R44: orders that arrive close together are lined up so the kitchen can cook alike dishes in one batch.

- **Why.** A dish often costs most in its setup: heating the pan, the wok, the fryer. If a cook has just started one
  fried rice and a second fried-rice order arrives a minute later, they want to see both together and cook them in
  one go: one setup instead of two, and close to the time of one order instead of double. The same holds, a little
  less, for different dishes of one category (two kinds of noodles share the wok and most of the prep). The dishes
  here are examples only: nothing in the rule names an item or a category.
- **Today.** The board lists active orders oldest first (`listStoreOrders` in
  `server/src/services/order.service.ts`, `.order('created_at')`), so two orders of the same dish can sit apart with
  other tickets between them.
- **Setting.** A store setting `prep_group_minutes` (default 5, bounds 0–30; 0 turns grouping off, plain FIFO),
  edited on `/manage/:storeSlug/settings` (`settings.edit`) and audited like the other store settings. Each café
  picks the gap that fits how long its dishes take.
- **Rule.** It is a pure function in `server/src/domain/prepOrder.ts`. It applies only to `PLACED` orders, so anything
  already `PREPARING` or `READY` keeps its place. "Same item" means the same `menu_item_id` and "same category" the
  same menu category, both read from the order's own lines.
  1. **Groups.** Walk the queue oldest first. A group starts at its oldest order and takes every order placed within
     `prep_group_minutes` of that first order; the next order starts a new group. Measuring from the group's first
     order, not from the previous order, bounds the wait: no order is passed over by one placed more than
     `prep_group_minutes` after it, so a long rush cannot starve the oldest ticket.
  2. **Inside a group, same item together.** Orders that share an item sit next to each other (both fried rice).
  3. **Then same category together.** Orders whose items differ but share a category come next to each other (two
     different noodles).
  4. **Then FIFO.** Everything else, and every tie, goes oldest first. Concretely, starting from the oldest order,
     each next order is the oldest remaining one that shares an item with the order before it; if none does, the
     oldest that shares a category; if none, the oldest.
  5. **Groups stay in FIFO order** with each other.
- **What does not change.** Tokens, the customer's ETA and the SLA still count from placement time; the shift is at
  most `prep_group_minutes`, inside the ETA's buffer (decision 29). Items with no category (P7-B.1) match on items
  only. P7-B.5's pre-order batches have their own prep list and are not regrouped.
- **UI.** The board shows the order the server sends and marks each batch it can cook at once: a run of tickets
  sharing a dish carries a "cook together" label with the dish and the total quantity (for example "Fried rice × 2"),
  and a same-category run is marked more lightly. Staff still move each order on its own.
- **Tests.** Property-based (`fast-check`, like `schedule.safe.test.ts`): the output is a permutation of the input;
  with the setting at 0, or with every gap ≥ the setting, it is exactly FIFO; no order moves behind one placed more
  than `prep_group_minutes` after it. Example cases use generated items and categories, not real dish names: same
  item beats same category beats FIFO, and ties go to the older order.
- **Done when** three orders placed within the gap (item A, item B, item A) show as A, A, B with "A × 2" marked; two
  different items of one category placed within the gap sit together; the same orders placed further apart than the
  gap stay FIFO; and a store with the setting at 0 sees no change.

**Tests for P7-B:** each step's own, plus the lifecycle walk (CLAUDE.md §14) for P7-B.2 and P7-B.5, checking each
change's `domain_events` row.

**Docs:** SCHEMA, API (new fields, endpoints and error codes; the `min_client_version` bump), COMPONENTS (the
store banner, the phone sheet, the pre-order chip and form, the staff WhatsApp inbox), PERMISSIONS (`announcements.manage`, `preorders.manage`, deciding complaints), a new `/policies` page and its copy, JOBS (the cutoff job and
WhatsApp delivery), CONFIGURATION (the new settings), DEPLOYMENT and `.env.example` (the WhatsApp provider's secrets).

## P8 — Infrastructure and delivery

**Goal:** a production environment on AWS that anyone can rebuild from the repository, with every release deployed
to it by a pipeline: `main`'s release tags deploy production, after the user's approval (P8.5). Staging stays the
Supabase staging project with the app run locally against it; an AWS staging follows one to two months after the
first release. This is a parallel track, finished before the pilot. P5's webhook testing does not wait for it: the
P5 plan chooses a tunnel to a local stack or brings the AWS staging forward (D12 in the P8 plan). Amended on 17
November 2026 (ADR-007 as amended; D8 and D12 in the P8 plan): the AWS staging is brought forward. It is built as
soon as P8's PRs 02, 04, 05 and 07 are applied and deploys `dev` on every merge, and sandbox webhooks are tested
there with no tunnel. **Items:** R16,
R17, R18, R21, R3 (secrets), R6 (observability), R14 (usage load). **Depends on:** P0.6. **Size:** L.

> **Where it stands** (25 December 2026): every PR is merged, production and the AWS staging are deployed from the
> pipeline, and the one closing check left is the first month's bill.
>
> **How it was built:** the P8 plan (done and deleted 25 December 2026; in git history), PR by PR straight into `dev`. Decided on
> 11 November 2026 (ADR-007 and ADR-011 as amended): production only to start, on one small host with no load
> balancer, inside a budget of about $35 a month; a staging on AWS follows one to two months after the first
> release (amended on 17 November 2026: brought forward, see the goal above). The credits expire on 18 February 2027
> (the user, 15 November 2026). Each subsection below opens with
> what was decided where it differs. The budget and the scale-up path are in [infra/README.md](../infra/README.md#what-it-costs).
> Where P8 built less than this section says (the table below wins over the subsections):

| Roadmap says                                                                                | P8 does                                                                                                                                                                                            | Picked up by                                                       |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| P8 "reproducible staging and production"; `dev` deploys staging on every merge              | **first decided (11 November 2026):** production only, staging left for after the release. **Brought forward on 17 November 2026:** staging on AWS is built once PRs 02, 04, 05 and 07 are applied | built: the AWS staging (#222, #227)                                |
| P8 staging ready before P5.4, because webhooks need a public HTTPS address                  | not available from P8. P5's plan chooses: a tunnel to a local stack for the provider's sandbox, or the AWS staging brought forward                                                                 | the P5 plan                                                        |
| P8.1 separate AWS accounts for staging and production under an Organization                 | **decided:** one account, where the credits are                                                                                                                                                    | funding; a second account when staging and real payments share AWS |
| P8.1 CI runs `tflint` and `checkov`                                                         | `terraform fmt`, `validate`, and the `trivy config` scan `ci.yml` already runs, extended to `infra/`                                                                                               | a class of mistake those two would have caught                     |
| P8.1 remote state "with locking" (implies a lock table)                                     | S3's own lock file                                                                                                                                                                                 | –                                                                  |
| P8.1 private subnets reserved for later                                                     | not created (nothing uses them)                                                                                                                                                                    | the load balancer, when it returns                                 |
| P8.2 staging images `dev-<sha7>` built on every merge to `dev`                              | **decided:** not built; `ci.yml` builds and smoke-tests arm64 images on pull requests, pushing nothing                                                                                             | the AWS staging                                                    |
| P8.2 keep the last 30 images; every push scanned by Inspector                               | **decided:** keep the newest 10; ECR's basic scan on push, plus `security.yml`'s weekly `trivy image`                                                                                              | P9.3 (security review)                                             |
| P8.3 a release-assets bucket serving `/assets/*`, old chunks kept 30 days                   | `/assets/*` comes from the web container through CloudFront (immutable, cached a year at the edge); a tab left open across a deploy reloads once (`PageBoundary`, the reload P1 PR 21 added)       | client error reports showing chunk failures after deploys          |
| P8.3 the WAF web ACL                                                                        | not attached (about $5 a month and up)                                                                                                                                                             | P9.3, with its price put to the user                               |
| P8.4 an Auto Scaling group of 1 to 2 hosts behind a load balancer; rolling deploys          | **decided:** one EC2 host, CloudFront straight to it, a deploy with a few seconds of errors (ADR-007 as amended)                                                                                   | funding, or P9.1 showing one host is not enough                    |
| P8.4 `t4g.small` (2 GB)                                                                     | **decided:** `t4g.micro` (1 GB), standard credits, memory limits per container, a swap file                                                                                                        | the memory alarm (PR 08); `t4g.small` still fits                   |
| P8.4 services `web`, `api`, `worker` **and `reconciler`**, with a `leases` table            | three services; no reconciler and no lease                                                                                                                                                         | P5.10                                                              |
| P8.4 backups: Supabase daily backups and PITR                                               | not in P8: the free tier has neither (ADR-011)                                                                                                                                                     | P9.5 (a scheduled dump), roadmap decision 14                       |
| P8.5 smoke: a Playwright golden path and a k6 run after each staging deploy                 | HTTP checks after each production deploy (PR 07); production gets no test orders                                                                                                                   | the AWS staging (browser smoke), P9.1 (k6)                         |
| P8.5 hotfix flow                                                                            | unchanged from P0.3; it deploys through the same production workflow                                                                                                                               | –                                                                  |
| P8.6 secrets for payments, pickup codes, push, SMS and email; their guards                  | one secret holding one key today (`SUPABASE_SECRET_KEY`); each later secret is one more key in it, added by its phase                                                                              | P5, P6                                                             |
| P8.6 rotation runbooks                                                                      | the "how to change a secret" paragraph in `infra/README.md`                                                                                                                                        | P9.5                                                               |
| P8.7 metrics as Embedded Metric Format lines; business and pipeline metrics                 | metric filters on existing log lines for HTTP and queues, kept to about ten metrics; business metrics arrive with the features that produce them                                                   | P5, P6                                                             |
| P8.7 tracing through OpenTelemetry                                                          | not built (the roadmap marks it optional)                                                                                                                                                          | P10.4                                                              |
| P8.7 real-user performance (`web-vitals`, `POST /api/client-metrics`, `rum_sample_percent`) | not built: there are no real users to measure before the pilot                                                                                                                                     | P9, with the launch checklist                                      |
| P8.7 alarms on payments, webhooks, reconciliation and failed cron runs                      | the alarms whose signals exist: errors, latency, dead letters, queue age, the host down, memory, CPU credits, the certificate                                                                      | P5 (money), P9.5 (cron)                                            |
| P8.7 the SLOs                                                                               | written into `docs/DEPLOYMENT.md` as targets; measured from the pilot                                                                                                                              | P9                                                                 |

### P8.1 AWS foundation with Terraform

> **Decided:** one account; `envs/production` only; no load balancer and no private subnets; CI runs
> `terraform fmt`, `validate` and the existing `trivy config` scan instead of `tflint` and `checkov`; S3's own lock
> file instead of a lock table.

- **Accounts.** Separate AWS accounts for staging and production under AWS Organizations (the blast radius stops at
  the account), with budgets and billing alarms on both.
- **Region.** The AWS region of the Supabase projects. Confirm each project's region and put the EC2 hosts there.
- **Terraform** (`infra/terraform/`):
  - `modules/{network, ecr, media, compute, alb, cdn, iam, secrets, observability}` and
    `envs/{staging, production}`;
  - remote state in S3 with locking;
  - CI runs `terraform fmt -check`, `validate`, `tflint` and `checkov`, and posts a `plan` on the PR;
  - `apply` runs from the pipeline with approval **(user)** for production.
- **IAM.**
  - A GitHub OIDC provider and a deploy role limited to: push to ECR, `ssm:SendCommand` on instances tagged
    `app=khanha`, and read the release artefacts bucket. There are no long-lived access keys anywhere.
  - An instance role for ECR pull, SSM, CloudWatch logs and metrics, its own environment's secrets, and read/write on
    the media bucket for the worker.
- **Network.**
  - A VPC across 2 AZs.
  - Public subnets for the ALB and the EC2 hosts. The hosts have public IPs for outbound traffic only, because a NAT
    gateway costs more than the whole pilot compute; security groups accept inbound traffic from the ALB only.
  - Private subnets reserved for later (ElastiCache, EKS nodes).
  - An S3 gateway endpoint (free).

### P8.2 Container registry and image pipeline

> **Decided:** the newest 10 images kept, ECR's basic scan plus `security.yml`'s weekly `trivy image`; no `dev-<sha7>`
> staging images; `ci.yml` builds and smoke-tests the arm64 images on pull requests, pushing nothing.

- ECR repositories `khanha/web` and `khanha/server`, with **immutable tags** (git SHA, plus the semver from
  P0.3 at release). A lifecycle policy keeps the last 30 images, and every push is scanned (Inspector).
- `docker/build-push-action` with layer caching, SBOM and provenance attestations. Images are built for the instance
  architecture (arm64, if the cheaper Graviton instances are chosen).
- Staging images are built from `dev` (`dev-<sha7>`) and production images from `main` after the release PR merged
  (the semver plus the SHA). The two trees differ by the release commit, so digests are not promoted between
  environments; `/api/health` reports the commit in both. The web image takes its environment at start (P0.6), so
  one build per branch serves its environment. The registry scan is the image scan; P0 ships no Trivy step.

### P8.3 Media bucket and CDN

> **Decided:** CloudFront reaches the one host directly (no ALB), never over plain HTTP; no release-assets bucket
> (`/assets/*` comes from the web container through CloudFront, and `PageBoundary` reloads a stale tab); no WAF yet
> (P9.3).

- **S3 bucket** `khanha-media-<env>-<account_id>`:
  - public access blocked, SSE-S3 encryption, versioning on;
  - CORS for presigned POST from the app origin;
  - lifecycle rules: `tmp/` uploads expire after 1 day, and old noncurrent versions after 30 days.
- **CloudFront**, one distribution per environment, with an ACM certificate (`us-east-1`), Route 53 records and HTTP/3:
  - **Default behaviour** → the ALB, for the SPA from the web container.
  - **`/api/*`** → the ALB with caching disabled. `Authorization` and every query string are forwarded, which matches
    the API's own `no-cache` + ETag behaviour (CLAUDE.md §2c).
  - **`/assets/*`** → the release-assets bucket via OAC, cached for a year. Every release uploads its hashed
    `client/dist/assets/` there, and old releases' chunks are kept for 30 days. A tab left open across a deploy can
    then still load its lazy chunks, instead of relying on `PageBoundary`'s reload.
  - **`/media/*`** → the media bucket via OAC, cached for a year (content-addressed keys, P3.3).
  - The WAF web ACL is attached ([P9.3](#p93-edge-protection-and-security-review)).

### P8.4 Compute on EC2

> **Decided:** one `t4g.micro` host (1 GB, standard CPU credits, a memory limit per container, a swap file), no Auto
> Scaling group and no ALB, so a deploy is a few seconds of errors; `web`, `api` and `worker` only (the reconciler
> comes with P5.10, with no lease table); no backups in P8 (P9.5).

R18.

- **Auto Scaling group.** Minimum 1 and maximum 2 hosts for the pilot. The launch template uses Amazon Linux 2023. Its
  user data installs Docker, the compose plugin and the CloudWatch agent, and fetches `compose.prod.yml`.
- **Services** on each host: `web`, `api`, `worker` and `reconciler`. The reconciler may run on every host; it consumes
  its own queue, so one of them does each piece of work, and no lease table is built (ADR-005 as amended on 17
  November 2026; first written as a `leases` row with `acquire_lease` and `renew_lease`).
- **Environment.** A start script renders each service's environment from Secrets Manager and SSM
  (`/khanha/<env>/*`) into a tmpfs file. Secrets never go into images or onto disk.
- **ALB.** A target group points at the `web` container on each host. Its health check is `GET /api/ready` through
  nginx. The deregistration delay is 30 s, and the idle timeout is 60 s, below the API's 65 s keep-alive (P0.7).
- **Deploys.** The SSM Run Command document `khanha-deploy (tags)` runs on one host at a time:
  1. Deregister the host from the ALB.
  2. `docker compose pull && up -d`.
  3. Wait for `/api/ready`.
  4. Register it again, then move to the next host.

  Rolling back means running the same command with the previous tags. Because every schema change is
  expand/contract, a rollback never needs a database rollback.

- **Starting size.** `t4g.small` (2 vCPU, 2 GB). [P9.1](#p91-load-testing-from-100-to-1000-concurrent) sets the real
  size and count. ECS on EC2 is an acceptable variant if the team prefers managed deploys (ADR-007).
- **Backups.** Check the Supabase plan's daily backups, and add PITR for production. S3 versioning covers media.

### P8.5 Continuous deployment

> **Decided:** no `deploy-staging.yml` until the AWS staging; production's smoke is HTTP checks, with no browser run,
> no k6 and no test orders; production migrations run in the deploy, behind its approval (decision 11, changed by the
> user on 21 November 2026). The diagram shows what P8 builds.

R21. `dev` is staging and `main` is production; a release is a PR from `dev` into `main`
([P0.3](#p03-semantic-versioning-with-change-intents)).

```mermaid
flowchart LR
  PR["Pull request into dev"] --> CI["ci.yml: lint, types, format, tests,<br/>build, bundle budget, migrations check, images"]
  CI --> Dev["merge to dev<br/>(staging: Supabase project, app run locally)"]
  Dev --> Rel["release PR: release/{date} into main<br/>(bump, changelogs, intents consumed)"]
  Rel --> Gate{"user merges<br/>= production approval"}
  Gate --> Tags["tag-and-backmerge: client-vX, server-vY,<br/>back-merge PR into dev"]
  Tags --> Prod["deploy-production.yml: build arm64 from main,<br/>approval, push to ECR, smoke the pushed images"]
  Prod --> ProdMig["production migrations<br/>(the pipeline, after the approval)"]
  ProdMig --> Deploy["SSM deploy to the one host"]
  Deploy --> Verify["HTTP smoke, then the release parameter is written;<br/>alarms quiet"]
```

- **`deploy-staging.yml`**, on push to `dev` once `ci.yml` has passed (`workflow_run`), with `concurrency` and no
  cancel-in-progress:
  1. Build and push the images tagged `dev-<sha7>` and a moving `dev`.
  2. Upload the web assets to the release-assets bucket.
  3. `supabase db push --include-all` to **staging** (a hotfix migration back-merged from `main` may sort before an
     unapplied staging migration; `--include-all` applies it anyway).
  4. SSM deploy to staging.
  5. Smoke: a Playwright golden path using the payment test mode, a k6 smoke run, and `/api/ready` on every host.
- **`deploy-production.yml`**, on the `client-v*` / `server-v*` tags that `release.yml` creates on `main` (P0.3):
  1. Build and push the images from `main`, tagged with the semver and the SHA. Production builds from `main`,
     because the release commit makes its tree differ from `dev`'s; `/api/health` reports version and commit either
     way.
  2. Upload the web assets.
  3. **Production migrations**, in the job, behind the same approval (a GitHub Environment with the user as required
     reviewer), before the deploy: the user's decision of 21 November 2026, recorded in ADR-007. A rollback finds the
     database ahead of the release and skips; nothing reverts a migration (fix forward). An agent still never runs
     `db:push:production` or the production seed (CLAUDE.md §2). First decided as a user-only step while the job
     waited.
  4. Rolling SSM deploy to production, health-gated.
  5. Smoke, and the alarms stay quiet.
- **Hotfixes.** `hotfix/*` off `main`, with its own intent and `npm run release` run on the branch; PR into `main`;
  the same tags, deploy and back-merge follow.
- **Order of changes.** Every PR that touches the schema states its expand/contract stage. Contract migrations ship
  only in a release after the code stopped using the old shape (a PR template checkbox).
- **Decoupling.** Feature flags separate deploying from releasing. A deploy ships dark, and a flag turns it on per
  store.

### P8.6 Secrets and configuration

> **Decided:** one secret holding `SUPABASE_SECRET_KEY` today, each later secret one more key in it, added by its
> phase (P5, P6); production refuses to start without an `https` `CLIENT_ORIGIN`, `GIT_COMMIT` and
> `TRUST_PROXY_HOPS` of at least 1; rotation is a paragraph in `infra/README.md` until P9.5.

R3, for deployments.

- **Where secrets live.** Secrets Manager per environment:
  - `SUPABASE_SECRET_KEY`;
  - the payment aggregator's secret and webhook secret (P4 decides which);
  - `PICKUP_CODE_SECRET`;
  - `VAPID_PRIVATE_KEY`;
  - SMS and email provider keys.

  Non-secret configuration goes in SSM Parameter Store.

- **One reader.** `utils/env.ts` stays the only reader on the server. Each new variable gets zod validation, a
  `.env.example` entry and a DEPLOYMENT.md row in the same change (CLAUDE.md §6). The client gets its runtime
  environment through `/runtime-env.js` (P0.6).
- **Guards**, as `SUPABASE_SECRET_KEY` already has:
  - production refuses test-mode payment keys, and every other environment refuses live keys;
  - `PAYMENT_PROVIDER=fake` is refused on production;
  - the webhook secret must be set whenever real payments are on.
- **Rotation runbooks** ([P9.5](#p95-launch-checklist-and-runbooks)). The webhook secret rotates with an overlap
  window (both secrets accepted for 24 h). The Supabase key and the VAPID keys rotate with a redeploy.

### P8.7 Observability

> **Decided:** about ten metrics from CloudWatch metric filters on the log lines the app already writes, not
> Embedded Metric Format; alarms only for signals that exist (errors, latency, dead letters, queue age, the host
> down, memory, CPU credits, the certificate); no tracing (P10.4) and no real-user metrics (P9); the SLOs are
> written down as targets.

R6 in production, and R14's "usage load".

- **Logs.** pino JSON goes to stdout, then through Docker's `awslogs` driver into CloudWatch Logs, one group per
  service and environment. Retention is 30 days in production and 7 in staging. Saved Logs Insights queries cover:
  errors by code, the slowest routes, a request-id lookup across api and worker, and dead letters.
- **Metrics.** CloudWatch Embedded Metric Format lines: no agent and no new library, just structured log lines that
  CloudWatch turns into metrics.
  - **HTTP:** `http_requests{route, status}` and `http_duration_ms`.
  - **Business:** `orders_paid{store}`, `payment_success_rate`, `accept_latency_s`, `prep_minutes`,
    `sla_breaches{store}`, `refunds{reason}` and `refunds_failed`.
  - **Pipeline:** `webhook_lag_s`, `queue_depth{queue}`, `queue_oldest_age_s{queue}`, `job_failures{handler}`,
    `recon_exceptions` and `rate_limited{bucket}`.
- **Tracing** (optional for the pilot): OpenTelemetry for Node (http, express, fetch) through the ADOT collector to
  X-Ray. The `traceparent` travels inside event payloads, so a trace spans api → queue → worker.
- **Real-user performance.** The small `web-vitals` library (about 2 KB) samples LCP, INP and CLS from 10% of real
  sessions (a setting) into `POST /api/client-metrics`. That measures the actual target, low-end Android phones on
  real networks, next to the lab budgets.
- **Dashboards:** API, business, pipeline, infrastructure, and the admin console's usage-and-load section (P7.4).
- **Alarms** go through SNS to email or chat:

  | Condition                                        | Window |
  | ------------------------------------------------ | ------ |
  | 5xx rate above 2%                                | 5 min  |
  | p95 latency above 1 s                            | 10 min |
  | payment success below 90% (at least 20 attempts) | 15 min |
  | webhook lag above 5 min                          | –      |
  | any dead letter                                  | –      |
  | any reconciliation exception                     | –      |
  | oldest queue message older than 5 min            | –      |
  | a failed cron run                                | –      |
  | an unhealthy host                                | –      |
  | a certificate expiring within 21 days            | –      |

- **SLOs for the pilot:**
  - availability 99.5% a month;
  - checkout success 99%, excluding payments the customer abandoned;
  - p95 of 300 ms for reads and 1.5 s for checkout API calls;
  - p75 LCP at or under 2.5 s from real-user data.

## P14 — Internationalisation: Hindi first

> **Added on 18 November 2026; it runs between P8 and P9**, which is where this section sits. It has the next free
> number because phase numbers are stable ids: branches, plan files, PRs and ADRs cite them. Its plan file is
> written when the phase starts.

> **Where it stands** (25 December 2026): the staff board and `/manage` are in Hindi (#260, #271,
> [ADR-012](../docs/adr/012-staff-section-in-hindi.md)). The customer app is not started.

**Goal:** someone who picks Hindi uses the app in Hindi: every label, button, message, error and date that the
client writes. English stays the default and the fallback, and a third language afterwards is a new message file,
not a new design. **Scope: the client only** (the user, 18 November 2026): no migration, no endpoint and no change
to any API response. What a restaurant or the server writes stays as written (see "Not planned"). **Items:** R36.
**Depends on:** P8, by order rather than by code: the screens of P2–P7 have stopped moving by then, so their copy
is extracted and translated once. P9 follows it, so the security review and the launch checklist cover the app the
pilot ships. **Size:** M. **Flag:** none (a flag is a server row): the language switcher ships last, in P14.4.

**Where it starts:** `<html lang="en">`, `lib/format.ts` pinned to `en-IN`, copy written inline in about 85
components, and about 40 places that show the server's English `message`.

### Design (HLD)

- **Our own copy, in message files.** Labels, buttons, empty and error states live in one file per language in the
  repository, reviewed like code. Nothing is fetched from a translation service at run time.
- **The client translates; the API does not change.** Errors already carry a stable `code` and `details` (P1.1).
  The client maps the code to a message in the chosen language, and shows the server's English `message` for a code
  it has no copy for, so a new server code never shows a blank. No request carries the language, so every public
  read stays one cached copy for everyone (CLAUDE.md §2c).
- **English ships in the bundle; Hindi is a lazy chunk.** `en` is the fallback and the source of the key types.
  `hi` is a hashed, immutable chunk that only a device set to Hindi fetches, so an English user pays nothing and the
  initial-JS budget (`client/perf-budget.json`) does not move.
- **No i18n library to start.** A typed `t(key, params)` with `{name}` placeholders and plurals through
  `Intl.PluralRules` is about fifty lines and no dependency. A library is priced in gzip bytes and adopted (design
  principle 13) when copy needs ICU `select` (gender or case agreement), or a translation vendor needs a file format.
- **The language belongs to the device.** The saved choice wins, then the first match in `navigator.languages`,
  then English. It is a preference, not user data: it lives in `localStorage` under a registered storage key,
  survives sign-out and is never sent to the server. The three hosts (the apex, `staff.` and `admin.`; P8 plan D3)
  are three origins, so each keeps its own choice.
- **Latin digits, Indian formats.** Prices, quantities, tokens (`A-017`), pickup codes and phone numbers keep Latin
  digits in every language (`numberingSystem: 'latn'`): the counter reads them aloud and staff match them by eye.
  Dates and times go through `Intl` in the chosen locale (`hi-IN`).
- **Devanagari typography.** Plus Jakarta Sans has no Devanagari glyphs, so Hindi renders in the device's own font
  (Noto Sans Devanagari on Android), which costs no bytes. Under `:lang(hi)`: no letter-spacing (tracking breaks the
  joined headline of a word), a line height of at least 1.5 (the marks above and below the line clip in tight
  leading), and a heavier weight wherever English relied on `uppercase`, which Devanagari does not have.
- **Left to right only.** A right-to-left language (Urdu) needs a layout pass that is not planned here.

### P14.1 Language plumbing

- `client/src/i18n/`: `messages/en.ts` (the source, keys named `<feature>.<screen>.<element>`), `messages/hi.ts`
  (lazy), `t()`, the `useLocale` store (zustand, like the other stores) and a `LanguageSwitcher`: a `Sheet` listing
  each language in its own script ("English", "हिन्दी").
- The list of offered languages holds only `en` until P14.4, so nothing a user sees changes yet: the switcher is
  not mounted and the device's language is not read.
- Messages are plain text: `t()` returns a string, and nothing renders a message as HTML.
- Switching sets `<html lang>` and re-renders with no reload; the cart, the checkout draft and its idempotency key
  are untouched.
- A device set to Hindi loads its chunk before the first paint, behind the app's existing skeleton. If the chunk
  fails, the app renders in English with a one-line notice and a retry (CLAUDE.md §2b).
- `lib/format.ts` reads the locale: `formatPrice`, `formatTime`, `formatDayTime`, `formatAgo` and
  `formatPrepRange`. Their callers do not change.
- **Guards**, both failing CI:
  - a parity test: every key in `en` exists in every other language, with the same placeholders and every plural
    form that language's `Intl.PluralRules` asks for;
  - an ESLint `no-restricted-syntax` rule (no new plugin) that refuses literal text in JSX and in `aria-label`,
    `placeholder`, `title` and `alt` under `client/src`. It lands with the list of files not yet converted; P14.2
    and P14.5 empty that list, and a second guard refuses any addition to it.

**Done when** a test switches one converted screen (the store list) between English and Hindi with no reload, and
the initial bundle has grown by `t()` alone.

### P14.2 The customer app's copy, extracted

- Screen by screen along the golden path: the store list, the menu, the item sheet and its modifiers, the cart,
  checkout, the order page, order history, sign-in and registration, the account page. Each PR is one route and
  stays inside the size limit.
- Also the `orderStatus.ts` labels (they become keys; the state-to-label map stays where it is), the messages in
  `features/auth/validation.ts`, the `ErrorState` and `EmptyState` defaults, toasts, `aria-label`s and the document
  title.
- English only: copy moves from JSX into `en.ts`, and nothing a user sees changes. The unit tests and the e2e smoke
  keep asserting the English text, untouched, which is the proof.
- A sentence is one message with placeholders ("{count} items · {total}"), never glued from fragments: Hindi orders
  its words differently. Counts use plural forms.

**Done when** the lint list holds no customer file, and the e2e smoke passes without an edit.

### P14.3 Errors by code

- `errors.<CODE>` in the message files for the codes in `docs/API.md`, and one function, `messageFor(error)`, next
  to `request()`: a code with copy gives the translated message, filled from `details` (a field, a limit, a time);
  any other code gives the server's `message`. The places that show `error.message` today go through it.
- `VALIDATION_ERROR` shows the form's own translated rule for a field the client validates (`details.field`), and
  a generic "Check {field}" for the rest.
- The server is untouched: `message` stays English and stays in the envelope. A code added to the server later
  shows in English until the client gains its copy; the parity test then demands it in every language at once.

**Done when** every error state on the customer golden path has copy by code, with the right numbers in it, and an
unknown code still shows the server's message.

### P14.4 Hindi copy, typography and the switcher

- `messages/hi.ts` in full for the customer app, in the everyday Hindi that food apps use: the polite "आप", common
  loanwords transliterated ("ऑर्डर", "कार्ट", "मेन्यू"), no textbook Hindi. The glossary (order, pickup, token,
  ready, refund) and the tone are written into `docs/I18N.md` first, so later copy matches.
- **Review (user):** a fluent Hindi reader, named by the user, reads every screen on a phone before this step
  merges. A machine draft is a starting point and never the shipped text.
- The `:lang(hi)` rules from the design, then the visual gate (CLAUDE.md §7) in Hindi: 360px and 390px throttled,
  1280px, and text at 200%. No clipped marks, no overflow, tap targets still 44px. Where Hindi runs longer than the
  space, the copy is shortened first, and the layout changes only when no wording fits.
- **The switch.** `hi` joins the offered languages: the `LanguageSwitcher` appears on the account page and the
  sign-in page, and a device whose language is Hindi starts in Hindi.
- `ui-verifier` gains a numbered live check (the golden path in Hindi), and the e2e smoke gains one case: switch to
  Hindi, place an order, read its status in Hindi.
- `perf-auditor` records the Hindi chunk's gzip size and the Hindi LCP in `docs/PERF_BASELINE.md`.

**Done when** the reviewer has signed off, the gate is green in both languages, and the customer app on staging
switches to Hindi and back on a throttled 360px phone.

### P14.5 The staff board and `/manage`

- The staff board (`/staff`) first: kitchen and counter staff are the likeliest to prefer Hindi. Then `/manage`.
  Both are lazy routes, so their copy goes into per-route message chunks and the customer's chunk stays small.
- The same extraction, parity and review as P14.2–P14.4; the switcher joins the staff shell once its copy is
  complete. A status has one key, so the customer's page and the board always use the same word for it.
- `/admin` stays in English: it is the operating team's console.

**Done when** the lint list holds only `/admin` files, and a staff member takes an order through its whole
lifecycle on a board in Hindi.

**Tests for P14**

- parity: keys, placeholders and plural forms across languages;
- `t()`: a missing key falls back to English and is logged once; plurals for 0, 1 and 2 in both languages;
- the formatters in `hi-IN`: price, time, day and "ago" keep Latin digits;
- the language choice: saved, then device, then English; it survives sign-out; no request carries it;
- `messageFor`: a code with copy, the `details` filled in, and an unknown code falling back to the server's text;
- end to end: the Hindi smoke, and a failed Hindi chunk that renders English with a retry.

**Docs:** a new `docs/I18N.md` (how to add a string and a language, the glossary and tone, the Devanagari rules)
with its CLAUDE.md §6 row; FRONTEND_STRUCTURE (the `i18n/` folder, the store, the chunks, the storage key),
COMPONENTS (`t`, `LanguageSwitcher`, `messageFor`, the formatters), TESTING (the parity test, the Hindi smoke),
PERF_BASELINE.

**Not planned**, because each needs the server: restaurant content in Hindi (store, category, item and modifier
names stay as the restaurant typed them, in every language), notifications and emails in Hindi (P6.3's templates
stay English), and the language saved on the profile. Also not planned: right-to-left languages, per-language URLs,
a translated `/admin`, and translating what a person typed (order notes, names, reviews).

## P9 — Pilot readiness and launch

**Goal:** prove that the system holds 1000 concurrent users and recovers from failures, then launch a pilot with
one or two stores. **Items:** R9 (load in CI), R19, R32, R33 (edge). **Depends on:** P5, P6, P7, P8 and P14.
**Size:** L.

> **Where it stands** (25 December 2026): the phase has not started. Already in: account deletion (#318), the Terms
> and Privacy pages (#315), and the policies page with the grievance officer (#304). Pre-release security and
> `/break` fixes went in with #347 and #348.

### P9.1 Load testing from 100 to 1000 concurrent

R19, plus R9's load checks.

- **Tool.** k6. Scripts live in `loadtest/`:
  - `scenarios/browse.js` (store list and menus: cache hits);
  - `track.js` (polling one active order at the server's `pollAfterMs`);
  - `checkout.js` (quote → checkout → confirm);
  - `staff.js` (a board polling with delta cursors, plus transitions);
  - `race.js` (many users buying the last units of one item, and one deal);
  - `mixed.js` (the realistic blend).
- **Environment**, never production:
  - a load-test stack sized like production;
  - a **dedicated Supabase project on the same compute tier as production**, seeded with 20 stores, their menus and
    5,000 test users made through the admin API;
  - `PAYMENT_PROVIDER=fake`, because a real test mode rate-limits and is not ours to load;
  - notification providers faked;
  - rate limits keyed per test user.
- **Workload for 1000 concurrent users:**
  - 70% browsing, with 3–10 s think times;
  - 20% tracking an active order;
  - 5% checking out;
  - 5% staff boards (one per store).

  The run ramps 100 (10 min) → 250 → 500 → 1000, holds for 20 min, spikes to 1500 for 2 min, then ramps down. There
  is also a 2 h soak at 500 users to catch leaks.

- **Thresholds**, which fail the run:
  - `http_req_failed < 1%` and checks at 99% or better;
  - p95 under 500 ms for reads and under 1.5 s for checkout;
  - queue lag under 30 s.
- **Post-run invariants**, checked with SQL:
  - no negative stock;
  - no oversold deal;
  - every hold released or committed;
  - every ledger transaction balanced;
  - one token per paid order.
- **What to watch:**
  - Supabase CPU, connections and the PostgREST pool;
  - Node event-loop lag and memory;
  - nginx upstream time;
  - lock waits on `place_order`/`create_checkout` for hot items.

  Polling is the expected hot spot. Express computes an ETag from the body, so a 304 still runs the query.

- **Decisions this step triggers.** Each is written down with its numbers, and none is made in advance.

  | If the test shows…                    | Then                                                                                                                                         |
  | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
  | more than 2 API instances needed      | the Redis store for rate limits and a shared cache (ADR-009)                                                                                 |
  | order polling dominating database CPU | a lightweight status endpoint, or SSE ([P10.3](#p103-realtime-updates-if-polling-costs-too-much)); this may need a CLAUDE.md §2c rule change |
  | Supabase is the bottleneck            | a compute upgrade, a read replica for analytics, or moving the worker to a direct pooled connection                                          |
  | lock waits on hot items               | shorter transactions, or pre-reserving deal stock                                                                                            |

- **In CI** (R9): a k6 smoke run (20 virtual users for 2 min, thresholds on) on PRs that touch checkout, orders or
  polling code, against the CI compose stack. A full run happens weekly, and from `workflow_dispatch`, against the
  load-test stack. Results are kept as artefacts and compared with `docs/LOAD_BASELINE.md`, a new doc owned like
  `PERF_BASELINE.md`.

**Done when** 1000 concurrent users meet every threshold with every invariant intact, the capacity per host is
written down, and the pilot sizing in P8.4 is updated from it.

### P9.2 Failure and recovery testing

R32. Game days in staging, each with an expected outcome, run before launch and then every quarter.

| #   | Fault                                                | Expected behaviour                                                                                                                                        |
| --- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | An API host is killed mid-checkout                   | The client retries with the same `Idempotency-Key`, and exactly one order exists; the ALB drains the host                                                 |
| 2   | Supabase is unreachable for 2 minutes                | The API answers 503 quickly (with timeouts) while liveness stays green; clients show `ErrorState unreachable` and retry; it recovers without intervention |
| 3   | Payment API timeouts                                 | Checkout answers 502 `PAYMENT_UNAVAILABLE` quickly and releases holds; refunds retry with backoff                                                         |
| 4   | Webhooks delayed an hour, duplicated or out of order | The client's confirm path or the reconciler's sweep confirms orders; duplicates change nothing                                                            |
| 5   | The worker is down for 30 minutes                    | The queue backs up and drains afterwards; nothing is lost; notifications older than 10 minutes are dropped rather than sent late                          |
| 6   | A pg_cron job fails                                  | The alarm fires; the runbook's manual run catches up (the functions are idempotent)                                                                       |
| 7   | S3 or CloudFront `/media` is down                    | Photos show placeholders; ordering works                                                                                                                  |
| 8   | A bad deploy                                         | Rollback to the previous tags takes under 10 minutes, with no database rollback needed                                                                    |
| 9   | Data loss                                            | A restore drill from backup or PITR into a new Supabase project, verified; targets RPO ≤ 5 min with PITR, RTO ≤ 2 h for the pilot                         |
| 10  | Secret rotation                                      | Webhook secret rotated during traffic with the overlap window; no webhook lost                                                                            |
| 11  | The phone goes offline right after paying            | The order page shows "Confirming your payment…", then the true state on reconnect; the customer is never asked to pay twice                               |
| 12  | A reconciler exception (injected mismatch)           | It lands in the console with an alarm; nothing is fixed automatically without a rule for it                                                               |

- **Tooling.** Toxiproxy in compose (latency, timeouts and resets between the API and Supabase or the aggregator
  sandbox), `docker kill`, AWS FIS in staging (instance termination), and Playwright scripts for the client-side
  cases.
- **Output.** Each drill's result and fixes go into `docs/RUNBOOKS.md`.

### P9.3 Edge protection and security review

R33 at the edge, plus the launch security review.

- **AWS WAF on CloudFront.**
  - Managed rule groups: the core rule set, known bad inputs and IP reputation. Bot Control is optional, because of
    its cost.
  - Rate-based rules only on the sensitive paths (`/api/auth/register`, `/api/checkout`), and set high, because
    campus NAT puts many students behind one address (P1.6). Per-user limits in the app do the precise work.
  - `/api/webhooks/*` is excluded from the bot and rate rules; the signature check protects it.
- **Headers.** A strict CSP listing exactly the hosts in the updated CLAUDE.md §9: self, the Supabase project, the
  chosen aggregator's checkout hosts and Google Fonts. Also HSTS (preload once stable), `X-Content-Type-Options`,
  `Referrer-Policy` and `Permissions-Policy`.
- **CAPTCHA** on registration (Cloudflare Turnstile or hCaptcha), verified server-side in `POST /api/auth/register`. It
  adds a runtime host, so it is in [Decisions needed](#decisions-needed).
- **Review.**
  - A STRIDE threat model for payments, tenancy and pickup.
  - The OWASP ASVS level 1 checklist.
  - The `agent-skills:security-auditor` agent over auth, orders, money and user data (CLAUDE.md §16).
  - `npm audit`, and an OWASP ZAP baseline scan against staging.
  - An external penetration test before live payments, if the budget allows.

### P9.4 Compliance checklist

This is a checklist to take to professionals, not legal advice.

- **Payments.**
  - The aggregator's hosted checkout keeps card data out of our systems (PCI DSS SAQ-A scope).
  - The website pages aggregators require for KYC: Terms, Privacy, Refund and Cancellation, Contact.
  - The money-holding structure from [P5.6](#p56-ledger-and-escrow), confirmed with the aggregator.
- **Tax.** Get advice from a chartered accountant on:
  - GST on restaurant services supplied through an e-commerce operator (section 9(5));
  - TCS;
  - invoices to customers and to vendors for commission.
- **Data protection** (India's DPDP Act):
  - a privacy notice;
  - consent for SMS, WhatsApp and push;
  - a retention schedule (orders kept for accounting with PII removed after the retention period);
  - account deletion: `DELETE /api/me` anonymises the profile and keeps order rows without PII;
  - data-principal requests handled through the Contact page.
- **Food.** Each restaurant's FSSAI licence number on its store page (`stores.fssai_license_no`, P2.1). Confirm the
  current FSSAI e-commerce requirements.

### P9.5 Launch checklist and runbooks

- [ ] Every phase's "Done when" holds, and the gates are green.
- [ ] A fluent reader has walked the golden path in Hindi on a phone (P14.4).
- [ ] Backups have been restored once (P9.2 drill 9). Alarms have fired once in staging and been seen by a person.
- [ ] `docs/RUNBOOKS.md` covers:
  - every alarm;
  - rollback;
  - restore;
  - secret rotation;
  - manual refunds;
  - reconciliation exceptions;
  - "a store's tablet is offline";
  - payment-provider outages;
  - how to pause every store at once (an admin action).
- [ ] The `audit_log` retention purge (13 months, [JOBS.md](../docs/JOBS.md)) ships with an index on `audit_log (occurred_at)`; the table has none today.
- [ ] Support: an on-call rota for the pilot hours, a contact channel, and a status message banner (a site setting).
- [ ] Pilot scope: 1–2 stores behind `real_payments`, invite-only by campus group, for 2–4 weeks.
- [ ] The repository variable `PRODUCTION_DARK` is set to `false` for good, which ends rehearsal deploys
      ([DEPLOYMENT.md](../docs/DEPLOYMENT.md)).
- [ ] Success metrics:
  - payment success 97% or better;
  - SLA breaches under 10% of orders;
  - refunds under 3%;
  - crash-free sessions 99.5% or better;
  - p75 real-user LCP at or under 2.5 s;
  - ETA accuracy (share of orders ready inside the shown range) of 70% or better;
  - reconciliation exceptions at zero.
- [ ] Versions go to `1.0.0` for both packages (P0.3).
- [ ] Production cut-over steps are run by the user **(user)**: approving the release's deploy (which pushes the
      production migrations), the production seed of stores through onboarding, live keys and DNS.

## P10 — Scale after the pilot

### P10.1 Kubernetes migration

R20: migrate to Kubernetes after the pilot, depending on load.

- **Go/no-go gate.** Decide with pilot and load-test numbers, not in advance. Migrate when **any two** are true:
  - more than 4 hosts are needed at peak, or the API and worker need to scale independently several times a day;
  - deploy frequency or the number of services makes compose-over-SSM a bottleneck;
  - a second region or availability-driven redundancy is required;
  - the team has the operational capacity (upgrades, node patching, cluster add-ons).

  If the gate fails, stay on EC2, or take the smaller step to ECS/Fargate.

- **Target.**

```mermaid
flowchart LR
  CF["CloudFront + WAF"] --> ING["ALB Ingress<br/>(AWS Load Balancer Controller)"]
  subgraph EKS["EKS cluster"]
    ING --> WEB["web Deployment"]
    ING --> API["api Deployment<br/>HPA on CPU and RPS"]
    WK["worker Deployment<br/>KEDA on queue depth"]
    RC["reconciler Deployment<br/>1 replica"]
    ES["External Secrets Operator"]
  end
  API --> SB[("Supabase")]
  WK --> SB
  RC --> SB
  ES --> SM["Secrets Manager"]
  Argo["Argo CD"] --> EKS
```

- **Packaging.** A Helm chart `infra/helm/khanha` with values per environment:
  - Deployments for `web`, `api`, `worker` and `reconciler`;
  - readiness on `/api/ready` and liveness on `/api/health` (P0.7);
  - PodDisruptionBudgets, and requests and limits sized from P9.1.
- **Scaling.**
  - The API scales by HPA on CPU and requests per second.
  - The worker scales by **KEDA** on pgmq queue depth, through the Postgres scaler (this needs a read-only direct
    database connection for the metric query).
  - The reconciler stays at one replica (its queue already keeps work to one consumer).
- **Access.** Pod Identity for S3, and External Secrets Operator syncing from Secrets Manager.
- **GitOps.** Argo CD watches `infra/k8s/envs/*`. The CD pipeline opens image-tag bump PRs instead of running SSM
  commands.
- **Steps.**
  1. Run the chart on a local cluster (minikube or kind) against local Supabase.
  2. Stand up a staging EKS next to the EC2 hosts.
  3. Switch the staging CloudFront origin.
  4. Weighted cut-over in production (CloudFront or Route 53), with the EC2 group kept warm.
  5. Decommission the EC2 group after two clean weeks.

### P10.2 Recommender v2

When v1 ([P7.7](#p77-recommender-v1)) beats the popularity baseline and there are enough orders (as a rule of thumb,
thousands of orders a week per campus), add an offline model:

- item2vec or implicit-feedback matrix factorisation;
- a scheduled Python batch job in its own container;
- it writes `item_embeddings` and nearest-neighbour lists, served through the same endpoints.

It is judged with the same offline and online measures and ships behind the same flag.

### P10.3 Realtime updates, if polling costs too much

Only if P9.1 shows that polling drives database load or cost. The options:

- SSE from the API for active orders and staff boards, with sticky sessions or a Redis pub/sub fan-out;
- Supabase Realtime broadcast channels with authorization.

Either way, keep ETag polling as the fallback for flaky networks, and update CLAUDE.md §2b/§2c in the same change.

### P10.4 Observability v2: Sentry, Prometheus and Grafana (low priority)

**Priority: low.** Nothing in the pilot depends on it: P1.6's self-reported client errors and P8.7's CloudWatch logs,
metrics and alarms cover the launch. Pick it up when one of these triggers fires:

- client error log lines are too many to read by hand, or a release needs regressions tracked by error group;
- CloudWatch metrics, Logs Insights queries or dashboards stop being enough, or cost more than this stack;
- the move to Kubernetes (P10.1), where Prometheus and Grafana are the native stack.

The parts:

- **Sentry, for errors** (client and server; the later half of [decision 8](#decisions-needed)):
  - Client: the browser SDK loads **after** the first paint (a dynamic import when idle), never in the initial chunk,
    so the CLAUDE.md §2b budget holds; `check:bundle` enforces it. Errors from before it loads are queued by P1.6's
    `errorReporter` and handed over. Sampling reuses `client_error_sample_percent`.
  - Server: `@sentry/node` in the api and worker processes, called from the one place each already logs a failure
    (`errorHandler`, the runner's dead-letter path), so nothing is reported twice.
  - Privacy: no default PII; `beforeSend` applies the same scrub as `REDACT_PATHS` and the client's scrub (tokens,
    `sb_` keys, phone numbers).
  - Source maps are built hidden and uploaded by the image pipeline (P8.2), never served.
  - Hosted Sentry, not self-hosted: self-hosting is a multi-service install far heavier than the pilot's hosts. Its
    ingest host is a new runtime host (CSP `connect-src`, CLAUDE.md §9).
  - `POST /api/client-errors` stays as the fallback when Sentry is blocked or unreachable.
- **Prometheus, for metrics:**
  - `prom-client` in the api and worker exposes `/metrics` on an internal port, never through nginx or the public
    origin. The metric names are P8.7's (`http_requests`, `http_duration_ms`, `queue_depth`, `job_failures`,
    `rate_limited` and the business counters), so dashboards and alarms carry over.
  - Prometheus scrapes them, plus Supabase's Prometheus-compatible project metrics endpoint for Postgres (verify it
    on the plan tier).
  - It runs as a compose service on the EC2 host (ADR-007) or as a hosted Prometheus (Grafana Cloud); the host's
    memory decides.
- **Grafana, for dashboards and alerts:**
  - Dashboards as code, provisioned from the repository (`infra/grafana/`): P8.7's API, business, pipeline and
    infrastructure dashboards, rebuilt on Prometheus. CloudWatch Logs stays the log store, read through Grafana's
    CloudWatch data source.
  - Alerts move from CloudWatch alarms to Grafana alerting with the same conditions and windows (the P8.7 table), so
    nothing alarms twice.
  - Never public: behind Grafana's own login or an SSM tunnel, with its admin password in the secrets store (P8.6).
- **Docs:** `docs/LOGGING.md` (error tracking), `docs/DEPLOYMENT.md` (services, env, secrets), CLAUDE.md §9 (the
  Sentry host), and an ADR each for Sentry and for moving metrics from CloudWatch to Prometheus and Grafana.

**Done when** a render error thrown on the throttled 360 px phone profile appears in Sentry, grouped, with a
source-mapped stack and the client version, while the initial JS stays within budget; Grafana shows P8.7's
dashboards from Prometheus; and one alert fires end to end.

## P11 — In-restaurant QR ordering and dine-in

**Goal:** a customer inside a restaurant scans a QR and orders from the site. Every store gets walk-in QR ordering:
today's prepaid pickup flow, tracked as today. A store that enables dine-in also gets table QRs: the table keeps one
shared tab, everyone at it orders as often as they like and tracks each order, and the bill is paid at the end, in the
app or at the counter (the model of apps such as Elite Dining). **Items:** R34. **Depends on:** P5 (payments and
lifecycle v2), P6 (tokens, notifications, staff board v2) and P2 (stores). **Size:** XL. **Flag:** `dine_in` (per
store).

### Design (HLD): pickup is prepaid, dine-in is post-paid

Everything up to P10 assumes one shape: the customer pays first, the money is held, and the store is paid on pickup
(P5). Dine-in breaks that assumption, which makes it an architectural change rather than a feature
([ADR-013](#architecture-decisions)):

|            | Pickup (today, and walk-in QR)                   | Dine-in                                                                   |
| ---------- | ------------------------------------------------ | ------------------------------------------------------------------------- |
| Entry      | store list, store link, or the store's poster QR | the table's QR                                                            |
| Payment    | before the kitchen sees the order (P5.3)         | after the meal, for the whole tab or one person's share                   |
| Unit paid  | one order                                        | one bill: a set of order lines from the tab                               |
| Escrow     | held until pickup (P5.6)                         | none: the diner is in the room and has eaten                              |
| Ends at    | `COLLECTED` (or `EXPIRED`)                       | `SERVED`; the tab ends `SETTLED`                                          |
| Paid where | in the app                                       | in the app, or at the counter (cash, card or UPI on the store's own till) |

- **Service modes.** An order carries `service_mode` (`PICKUP` or `DINE_IN`). Dine-in is on at a store when the
  `dine_in` flag allows it **and** the store has at least one active table, so it needs no extra store setting.
- **Payments belong to an order or a bill.** P5.4's `payments` is expanded (P5 ships first, and migrations are
  append-only): `order_id` drops `not null`, `bill_id` is added, and `check (num_nonnulls(order_id, bill_id) = 1)`
  keeps exactly one. The gateway port, webhooks inbox, reconciler and refunds work unchanged on either.
- **Counter settlement never touches platform money.** Staff record that a bill was paid at the counter, and how; the
  money is the restaurant's own sale. Whether the platform takes commission on it is
  [decision 17](#decisions-needed). **No POS software integration is planned:** the counter settle is the whole
  interface with the restaurant's till.
- **Sign-in is required**, as for pickup: a post-paid tab needs a known host.
- **Every dine-in order names its person.** The member's display name on the tab is copied into the existing
  `orders.customer_name`, so the table, the kitchen and the bill can all tell whose order is whose.

```mermaid
sequenceDiagram
  autonumber
  actor H as Host
  actor G as Guest
  participant API as API
  actor S as Staff
  H->>API: scan the table QR, POST /api/tables/:qrSecret/tabs
  API-->>H: tab OPEN, join code 4821
  G->>API: scan the same QR, POST /api/tabs/:tabId/join with 4821 from the host's phone
  H->>API: POST /api/tabs/:tabId/orders (round 1, "Asha")
  API-->>S: first order of the tab: accept?
  S->>API: accept, then prepare, ready, serve
  G->>API: POST /api/tabs/:tabId/orders (round 2, "Ravi")
  H->>API: POST /api/tabs/:tabId/bill-request
  alt pay in the app
    G->>API: POST /api/tabs/:tabId/bills (scope MINE), then pay as in P5.3
    H->>API: POST /api/tabs/:tabId/bills (scope ALL_REMAINING), then pay
  else pay at the counter
    S->>API: POST /api/stores/:storeId/tabs/:tabId/settle (method CASH)
  end
  API-->>H: tab SETTLED
```

### P11.1 Walk-in QR ordering

- **The poster QR** encodes `https://<origin>/s/<storeSlug>?src=qr` and opens the store page (P2.6). From there it is
  the normal pickup flow: checkout (P5.3), token and pickup code (P6.2), live status (P6.5). Nothing changes in the
  order path.
- **`/manage` prints it.** A "QR poster" page renders the code with P6.2's lazily loaded encoder (no new dependency)
  and prints through a print stylesheet, sized for A5 posters and table tents.
- **Attribution.** `src=qr` travels to checkout as the order's `channel` (`APP` or `QR`), so P7.1 can count the orders
  that start inside the restaurant.
- **Done when** a 360px phone scans the poster, lands on that store's menu with no store picker, and pays, tracks and
  collects an order exactly as from the home page.

### P11.2 Tables, tabs and members

```sql
create type public.service_mode as enum ('PICKUP', 'DINE_IN');
create type public.tab_status as enum ('OPEN', 'BILL_REQUESTED', 'SETTLED', 'VOID');

create table public.dining_tables (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  label text not null check (char_length(label) between 1 and 20),   -- "T4", "Patio 2"
  qr_secret text not null unique,              -- random, printed in the QR; rotating it voids old prints
  active boolean not null default true,
  unique (store_id, label)
);

create table public.dining_tabs (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  table_id uuid not null references public.dining_tables (id),
  host_user_id uuid not null references public.profiles (id),
  join_code text not null check (join_code ~ '^[0-9]{4}$'),
  status public.tab_status not null default 'OPEN',
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  void_reason text check (char_length(void_reason) <= 200)
);
create unique index dining_tabs_one_open_per_table_idx on public.dining_tabs (table_id)
  where status in ('OPEN', 'BILL_REQUESTED');

create table public.dining_tab_members (
  tab_id uuid not null references public.dining_tabs (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  display_name text not null check (char_length(display_name) between 1 and 60),
  joined_at timestamptz not null default now(),
  primary key (tab_id, user_id)
);

alter table public.orders
  add column service_mode public.service_mode not null default 'PICKUP',
  add column tab_id uuid references public.dining_tabs (id),
  add column channel text not null default 'APP' check (channel in ('APP', 'QR')),
  add constraint orders_tab_matches_mode check ((service_mode = 'DINE_IN') = (tab_id is not null));
create index orders_tab_id_idx on public.orders (tab_id) where tab_id is not null;
```

- **Opening.** `GET /api/tables/:qrSecret` is public and answers the store, the table label and whether a tab is open
  (never who is on it). `POST /api/tables/:qrSecret/tabs` runs `open_tab`, which makes the caller host and first
  member and draws a random join code.
  - Two people opening at once are settled by the partial unique index: the second gets 409 `TAB_ALREADY_OPEN` and the
    join screen.
  - An inactive table, or the flag off, answers 409 `DINE_IN_UNAVAILABLE`; a closed or paused store answers
    `STORE_CLOSED` / `STORE_PAUSED` (P2.4, P2.5).
- **Joining is host-approved.** The host's tab page shows the join code, and a guest types it into
  `POST /api/tabs/:tabId/join { code, displayName }`.
  - A wrong code is 400 `TAB_JOIN_CODE_INVALID`, rate-limited per user (P1.6), and the code rotates after 5 wrong
    tries.
  - The host can remove a member who has not ordered yet (`DELETE /api/tabs/:tabId/members/:userId`).
  - The display name defaults to the profile name and can be edited on joining.
- **Access.** Every tab endpoint is members-only, and a non-member gets 404, as for another user's order (CLAUDE.md
  §10).
- **Rotation.** `POST /api/stores/:storeId/tables/:tableId/rotate-qr` (`tables.edit`) issues a new secret, and old
  printouts stop working at once.
- **Idle tabs.** A pg_cron sweep flags tabs with no activity for `tab_idle_minutes` to staff. It never closes them: an
  unpaid tab is a staff decision.
- **ADR-013** records the post-pay model, written at the start of this step.

### P11.3 Dine-in orders and the tab page

```mermaid
stateDiagram-v2
  [*] --> AWAITING_ACCEPTANCE: first order of the tab
  [*] --> PLACED: later orders
  AWAITING_ACCEPTANCE --> PLACED: staff accepts
  AWAITING_ACCEPTANCE --> REJECTED: staff rejects or time runs out
  PLACED --> PREPARING: staff starts
  PLACED --> CANCELLED: the member who ordered, or staff
  PREPARING --> READY: staff marks it ready
  PREPARING --> CANCELLED: staff
  READY --> SERVED: staff serves it at the table
  SERVED --> [*]
  REJECTED --> [*]
  CANCELLED --> [*]
```

- **Placing.** `POST /api/tabs/:tabId/orders` (`Idempotency-Key`, the P5.3 item shape) calls `place_dine_in_order`:
  - the same pricing, modifiers, quantity rules and open and pause checks as checkout;
  - stock taken with today's conditional decrement, with no hold, because nothing waits on a payment;
  - the member's `display_name` copied into `customer_name`, and `service_mode = 'DINE_IN'`, skipping
    `PENDING_PAYMENT`.
- **The first order needs acceptance.** The tab's first order goes to `AWAITING_ACCEPTANCE` (P5.5's flow and timeout,
  reused), so staff confirm someone is really at that table before any food is made. This blocks both a walk-out from
  a fake table and orders from a photographed QR. Later orders go straight to `PLACED`
  ([decision 18](#decisions-needed)).
- **Unpaid cap.** An order that would take the tab's unpaid total past `tab_max_unpaid_rupees` gets 409
  `TAB_LIMIT_REACHED` ("Pay part of the bill to keep ordering").
- **No refunds.** A dine-in order is unpaid until billed, so `CANCELLED` and `REJECTED` drop its lines from the bill
  and return stock under P5.2's rules. `SERVED` is a new `order_status` value in its own migration, like P5.2's, and
  its transition emits `order.served`.
- **The tab page** (`/tab/:tabId`, a lazy route):
  - every order grouped by person, each with its live status from `orderStatus.ts` (new copy: "Served");
  - the running total and what is still unpaid;
  - **Order more** (the store menu in tab context, where checkout becomes "Send to kitchen"), **Request bill**, and,
    for the host, the join code and the member list;
  - polling through `useResource` with `order_poll_ms`, paused while hidden. It is user-specific, so it is never
    `cached()` and never persisted (CLAUDE.md §2c).
- **Cart.** The P2.6 cart gains an optional `tabId`. A pickup cart and a tab cart never mix: switching opens the
  existing "Start a new cart?" sheet.

### P11.4 Bills: split and pay

```sql
create type public.bill_status as enum ('CREATED', 'PAID', 'VOID');

create table public.bills (
  id uuid primary key default gen_random_uuid(),
  tab_id uuid not null references public.dining_tabs (id),
  payer_user_id uuid references public.profiles (id),        -- null when staff settle for the table
  amount_paise bigint not null check (amount_paise > 0),
  status public.bill_status not null default 'CREATED',
  settled_via text check (settled_via in ('APP', 'COUNTER')),
  counter_method text check (counter_method in ('CASH', 'CARD', 'UPI')),
  settled_by uuid references public.profiles (id),           -- the staff member, for COUNTER
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  check ((settled_via = 'COUNTER') = (counter_method is not null))
);
create table public.bill_lines (
  order_item_id uuid primary key references public.order_items (id),   -- a line is on one live bill at most
  bill_id uuid not null references public.bills (id) on delete cascade
);
alter table public.payments add column bill_id uuid references public.bills (id);   -- plus the check in the design
```

- **Scopes.** `POST /api/tabs/:tabId/bills { scope, orderItemIds? }` creates a bill over unpaid lines in one RPC,
  `create_bill`:
  - `MINE`, the default: the lines of the orders I placed. Named orders make this the natural split by person;
  - `ALL_REMAINING`: everything still unpaid, for one person paying for the table;
  - `LINES`: the lines I pick, for "I'll get the dessert".

  The amount comes from the order-line snapshots (P1.5), in paise (ADR-004). A line already on another live bill
  answers 409 `LINES_ALREADY_BILLED`. An equal split by head is a later step, because it needs amount shares instead
  of lines.

- **Paying in the app** reuses P5.3 against the bill. The gateway order carries the bill id, and
  `POST /api/bills/:billId/payment/confirm` and the webhook both call one `confirm_bill_payment`. A failed or expired
  payment voids the bill and deletes its `bill_lines`, freeing the lines for another try. The store's share is paid
  out at once (there is no pickup to wait for), through the P5.6 payout strategy.
- **Settling.** The transaction that pays a tab's last unpaid line also moves the tab to `SETTLED` and emits
  `tab.settled`. A tab never settles with an unpaid line, and Σ paid bills always equals Σ non-cancelled lines.
- **Taxes and charges.** The bill shows GST from the pricing module. A service charge is never added by default
  (CCPA guidelines, July 2022), and tips are a later decision.

### P11.5 Staff tables view

- **Tables lane** on the P6.4 board: one card per open tab, with the table label, members, time open, unpaid total, a
  "bill requested" badge and the idle flag. Dine-in tickets in the kitchen lanes show the table and the person:
  "T4 · Asha".
- **Actions**, each one SQL function, idempotent and audited:
  - accept or reject a tab's first order (P5.5), and **Serve** (`READY → SERVED`);
  - **Settle at counter**: the method (cash, card or UPI) and the lines, the whole tab by default
    (`settle_bill_at_counter`);
  - **Void tab**, with a required reason: it closes an abandoned or walked-out tab, keeps every row, and flags the
    host account for platform review (P7.4).
- **`/manage` tables:** add, rename, deactivate and rotate a table's QR, and print table cards with P11.1's page.
- **Permissions.** The P2.2 capability map gains `tabs.view` and `tabs.settle` (STAFF and up) and `tables.edit`
  (MANAGER and up). Platform admins view only.
- **Endpoints:** `GET /api/stores/:storeId/tabs?status=`, `POST /api/stores/:storeId/tabs/:tabId/{settle,void}`,
  `POST /api/stores/:storeId/orders/:orderId/serve`, and `GET/POST/PATCH /api/stores/:storeId/tables[/:tableId]` with
  `.../rotate-qr`.
- **Done when** two phones share a tab at a pilot store and each orders twice; staff accept the first order and serve
  all four; one person pays their own share in the app (test mode) and staff settle the rest at the counter; and the
  tab ends `SETTLED`, with the bills adding up to the orders.

**Tests for P11**

- one open tab per table when two people open it at once;
- the join code: a wrong code is refused, five wrong codes rotate it, and a non-member gets 404 on every tab endpoint;
- a line is never on two live bills (concurrent `MINE` and `ALL_REMAINING`), and a failed payment frees its lines;
- money conserved: at `SETTLED`, Σ paid bills = Σ non-cancelled lines, and a tab never settles with an unpaid line;
- the unpaid cap, and first-order acceptance with its timeout;
- the dine-in lifecycle, every from/to pair, with pickup orders unchanged;
- counter settlements and voids audited with their actor.

**Docs:** ARCHITECTURE (service modes, the dine-in flow and its money), API, SCHEMA, PERMISSIONS, COMPONENTS (tab page,
tables lane), FRONTEND_STRUCTURE, PAYMENTS (bills), JOBS (the idle-tab sweep), and `docs/adr/013-dine-in-post-pay.md`.

**Not planned:** POS software integration (the counter settle is the whole interface), an equal split by head, tips,
and ordering without an account.

## P12 — Restaurant discovery and My restaurants

**Goal:** once many restaurants are live, the home page helps a customer find one: search, a ranked "near you" list,
and their own "My restaurants" list that they add to and remove from. **Items:** R35. **Depends on:** P2.6 (the store
list on `/`), P7.5 (ratings) and P7.1 (popularity); search and favourites can start right after P2. **Size:** M.
**Flag:** `discovery`.

> **How it is built:** [P12_DISCOVERY.md](P12_DISCOVERY.md), its six planned PRs built as three straight into `dev`
> (from 1 January 2027, at the user's request; its "Where P12 differs from the roadmap" table overrides this section's
> text where they disagree). The plan adds the fields search and ranking need to the one
> public store list in a single PR, keeps tags to a fixed list, holds the three weights as percentages, and draws My
> restaurants as a section of the same cards. The full list is the plan's
> [Where P12 differs from the roadmap](P12_DISCOVERY.md#where-p12-differs-from-the-roadmap). Where the plan and this
> section disagree, the plan is newer.

### Design (HLD)

- **Rank on the device, from public data.** The store list stays one public, cached, persisted read (P2.6). Search,
  distance and ranking run in the browser over it, so the customer's location never reaches the server and the list
  stays cacheable for everyone (CLAUDE.md §2c).
- **Server-side search has one trigger: size.** When the `/` payload passes its budget (about 8 KB of JSON, P2.6), add
  `GET /api/stores?q=&near=` with a `pg_trgm` index, a geo index and pagination. Until then it is not built.
- **Home layout v2**, top to bottom: the search field, **My restaurants** (signed in and non-empty), **Near you** (or
  by area when location is off), then every restaurant. Each section has a skeleton matching its layout, an empty
  state and an error state, and P2.6's LCP rule (the first card photo loads eagerly) still holds.

### P12.1 Search

- It filters the cached list as the customer types (debounced), matching name, brand, area and cuisine tags, ignoring
  case and accents, with the matched text highlighted. There is no request, so it also works on the persisted copy
  offline.
- `stores.tags text[]` (cuisine: "South Indian", "Cafe", "Desserts") is edited on the `/manage` store profile and
  added to `StoreSummaryDto` (additive).
- The empty state reads "No restaurants match 'dosa'", with a clear button. Searching dishes across restaurants is a
  later step, once the catalog (P3.1) is big enough to need an index.

### P12.2 Near you

- **Location only on intent.** A "Use my location" button calls `navigator.geolocation.getCurrentPosition` with a
  timeout and a `maximumAge`; it is never asked on page load. The coordinates stay in memory for the session, and are
  never sent to the API or stored.
- `StoreSummaryDto` gains `location: { lat, lng }`, rounded to 4 decimals (about 11 m), from P2.1's columns.
- **Ranking** is a pure function, `rankStores(stores, { position, favourites, now, weights })`, in
  `features/stores/storeRules.ts`:
  - distance (haversine) scored inside `discovery_radius_km`, the Bayesian rating (P7.5) and popularity (a public
    weekly-orders bucket from P7.1), weighted by `store_rank_weights` from `/api/config`;
  - stores in My restaurants get a boost; closed and paused stores sink to the end with their opening time, and are
    never hidden;
  - each card gets a reason line: "0.4 km · Open till 9 PM", "Popular near you".
- **Without location** (denied, unavailable or timed out), the list keeps P2.6's grouping by area, with one line
  offering the button again. GPS indoors can be off by hundreds of metres, so distance is shown rounded and never
  refuses anything.

### P12.3 My restaurants

```sql
create table public.favourite_stores (
  user_id uuid not null references public.profiles (id) on delete cascade,
  store_id uuid not null references public.stores (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, store_id)
);
-- RLS on with no policies, like every table; the API scopes by user.
```

- **API** (signed in):
  - `GET /api/me/favourite-stores` → `{ storeIds }`. Ids only: the cards come from the cached public list, so nothing
    is sent twice.
  - `PUT /api/me/favourite-stores/:storeId` adds and `DELETE` removes; both are idempotent.
  - A store that is not `ACTIVE` answers 404, and past `max_favourite_stores` the answer is 409
    `FAVOURITES_LIMIT_REACHED`.
  - It is user-specific, so never `cached()` and never persisted on the client (CLAUDE.md §2c).
- **UI.** A heart on every store card and on the store page toggles at once (instant feedback, CLAUDE.md §2b) and
  rolls back with a toast if the call fails; `mutate()` keeps the rail in step. The "My restaurants" rail opens the
  home page. A suspended or archived store drops out of the rail without being deleted, and returns if it reopens.
- **Suggestions.** After a customer's second order at a store, or a visit through its QR (P11), the order page offers
  "Add Campus Cafe to My restaurants?" once.
- **Done when** on a throttled 360px phone the home page shows the favourites first, search narrows 20 stores as the
  customer types without a request, "Use my location" re-ranks by distance with no coordinates in any request, and a
  denied permission falls back to areas.

**Tests for P12**

- ranking properties: closer ranks higher when all else is equal, a closed store always sinks, and a favourite
  outranks a non-favourite at the same distance;
- the favourites matrix: 401 signed out, idempotent `PUT` and `DELETE`, the cap, 404 for an inactive store, and no
  way to read another user's list;
- an end-to-end check that no request URL or body carries the coordinates;
- search with accents, mixed case, and the empty state.

**Docs:** API, SCHEMA, COMPONENTS (search field, rails, heart toggle), FRONTEND_STRUCTURE (home v2), CONFIGURATION
(the three settings), PERMISSIONS (favourites are own-only).

## P13 — State machine audit

> **How it is built:** [P13_STATE_MACHINES.md](P13_STATE_MACHINES.md) is pass 1's plan (31 December 2026): the
> inventory of every lifecycle in `dev`, what is wrong today, the one pattern every conversion follows, twenty PRs
> straight into `dev`, and the questions for the review. The user has not reviewed it. Pass 2 is outlined at the
> end of the same file and is planned when it starts.

**Goal:** every lifecycle in the codebase is one explicit state machine, or it is gone. **Depends on:** P8 for the
first pass, the last phase for the second. **Size:** L for pass 1 (the plan's build order); pass 2 should be small.

**It runs twice:**

_Pass 1: the search (step 1) was done on 31 December 2026; the review with the user (step 2) is next, and nothing is
converted yet._

- **Pass 1, when the last P8 PR merges:** everything in `dev` at that point.
- **Pass 2, after the last phase to ship** (P12 in this file's order; a phase added later moves this pass behind
  it): everything added since pass 1.

Each pass:

1. **Find** every implicit state machine in the client, the server and the database: state spread over booleans,
   nullable timestamps and scattered `if`s, or one lifecycle written in more than one place.
2. **Review** each one with the user: is it needed, and is it a copy of another?
3. **Remove** the unnecessary ones and merge the duplicates.
4. **Convert** the essential ones to explicit state machines, in the pattern of
   [design principle 5](#design-principles): one transition table, tested for every from/to pair. Behaviour does
   not change, and the tests pass before and after.

**Done when** every machine found has been removed, merged, converted and tested, or left as it is with the reason
written down.

## P15 — Account verification, recovery and Google sign-in

> **Added on 18 December 2026.** It runs before P9 (the pilot needs real people to recover their accounts); its
> phone PRs wait for P7-B's WhatsApp port. **Built** (25 December 2026): #310, #320 and #335, released; the flags
> `verify_email_to_order` and `verify_phone_to_order` ship off. **Rollout, the user's** (state on 25 December
> 2026): SES is done ([DEPLOYMENT.md "Email"](../docs/DEPLOYMENT.md#email)); Google sign-in works
> ([DEPLOYMENT.md "Google sign-in"](../docs/DEPLOYMENT.md#google-sign-in)); **WhatsApp is not set up**: the platform's
> Meta app and secrets, its own number, the `phone_code` template, Supabase's Phone provider and Send SMS hook, then
> `verify_phone_to_order` on once a code arrives on a real phone ([DEPLOYMENT.md "WhatsApp"](../docs/DEPLOYMENT.md#whatsapp),
> steps 1, 4 and 6). `verify_email_to_order` can go on now that email sends. The plan is done and deleted
> (25 December 2026; in git history).

**Goal:** a person proves their email and phone, recovers a forgotten password, changes their email or phone from the
profile with a fresh proof, and may sign in with Google. Email goes out through Amazon SES as Supabase Auth's
mailer; the phone code goes out on WhatsApp. An unverified email or phone may browse and sign in, not order (two
flags). **Size:** L.

Not built, each a small PR when asked: changing the password while signed in (forgot password covers it), a sign-in
screen for a phone or email code, other OAuth providers (Apple).

**Done when**, on staging: a password-reset mail arrives through SES; a Google sign-in works with a test account; a
phone number is changed and verified through Meta; both verify flags are on, and an unverified account is stopped at
checkout, verifies and orders without losing the cart, on a throttled 360px phone.

## P16 — WhatsApp: shared number and chat page

> **Added on 1 January 2027** (the user). Builds on P7-B.3 and amends ADR-013. Plan:
> [P16_WHATSAPP_SHARED_NUMBER_AND_CHAT.md](P16_WHATSAPP_SHARED_NUMBER_AND_CHAT.md).

**Why.** A WhatsApp number per café means a SIM per café, which does not scale past a few cafés, and the café's
inbox is a text-only tab that shows only chats handed to it.

**What.** (A) A café either keeps an exclusive number of its own or shares the KhaNha number, where the customer
picks the café in the chat or arrives on it through the café's link or QR code. (B) A chat page for the café that
works like WhatsApp: every customer's chat with its full history, switching between customers, a clear notice when a
chat cannot be answered, emojis, and photos both ways.

**Done when** a shared café's customers chat, order and get updates through the KhaNha number, and any café's staff
answer from the chat page with text and photos.

## Testing strategy

What is tested where. The existing edge-case matrix (`docs/TESTING.md`) applies to every new endpoint.

| Layer            | Tool                                                                    | Covers                                                                                                                                                                                                                         | Runs                             |
| ---------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| Pure domain      | Vitest + `fast-check` (property-based)                                  | the order state machine (every from/to pair), pricing with modifiers, the cancellation policy engine, ledger postings (money conserved), ETA properties, schedules (overnight, exceptions, cutoffs), permissions (full matrix) | every PR                         |
| SQL functions    | pgTAP via `supabase test db`                                            | `create_checkout` and `confirm_payment` races, hold expiry with `p_now`, token uniqueness, `post_journal` refusing unbalanced lines, audit append-only, RLS and grants on every new table                                      | every PR (the CI Supabase stack) |
| API integration  | Supertest against local Supabase (existing harness)                     | the edge-case matrix, plus a **tenant isolation matrix**, idempotency replays, webhook signatures and replays (a fake secret), rate-limit headers, the client-version gate, legacy endpoints during compatibility              | every PR                         |
| Gateway contract | recorded fixtures of the aggregator's API responses and webhooks        | the adapter maps every documented status and error; the signature helpers match the provider's published examples                                                                                                              | every PR; a sandbox run nightly  |
| Worker           | Vitest with a real queue on local Supabase                              | retry and backoff, dead-lettering, idempotent handlers (each message delivered twice), graceful shutdown                                                                                                                       | every PR                         |
| End to end       | Playwright (the fake gateway in CI, the real sandbox on staging)        | customer: browse → customise → pay → track → pick up with QR → rate. Staff: accept → prepare → ready → verify. Manager: edit item and photo, deal, hours. Admin: onboard a store                                               | PRs touching UI; nightly         |
| Performance      | Lighthouse CI; the `perf-auditor` agent                                 | §2b budgets on the throttled 360px profile; bundle budget                                                                                                                                                                      | client PRs; `/post-change`       |
| Load             | k6                                                                      | P9.1 scenarios and invariants                                                                                                                                                                                                  | smoke on PRs; full weekly        |
| Resilience       | Toxiproxy, AWS FIS, Playwright                                          | the P9.2 drills                                                                                                                                                                                                                | before launch, then quarterly    |
| Security         | ZAP baseline, `npm audit`, gitleaks, CodeQL, the security-auditor agent | P9.3                                                                                                                                                                                                                           | weekly and before a release      |
| Accessibility    | axe inside Playwright                                                   | every new screen (sheets use `useFocusTrap`; 44px targets)                                                                                                                                                                     | PRs touching UI                  |
| Copy             | Vitest parity test; ESLint                                              | every message key in every language with the same placeholders and plural forms; no literal text in JSX (P14)                                                                                                                  | every PR                         |

Rules:

- **Time is a parameter.** Domain functions take `now`, and SQL functions take `p_now`. No test sleeps or back-dates
  rows.
- **External services are ports with fakes.** CI never calls a real gateway, SMS provider or S3; MinIO stands in for
  S3.
- **Every money test asserts conservation**: Σ debits = Σ credits, refunds never exceed captures, and the vendor
  share plus the commission equals the total.
- **Tests are never weakened to get green** (CLAUDE.md §13).

## Docs and rule changes

**Docs updated per phase** (CLAUDE.md §6 owners), plus the new docs this roadmap creates:

| Phase | Existing docs updated                                                                                                                                                                                                                     | New docs                                                                                    |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| P0    | DEPLOYMENT (containers, env; replaces "Future: Docker + nginx"), TESTING (CI; replaces "Staging later"), LOGGING (error classes), API (health, ready, config, 426, 503), SCHEMA (`site_settings`), README (Node 24, branches, containers) | `docs/CONFIGURATION.md`, `docs/adr/`, `.changes/README.md`, CHANGELOGs                      |
| P1    | ARCHITECTURE (outbox), SCHEMA, API (errors, idempotency, rate limits, client errors), LOGGING (job logs, client error reports)                                                                                                            | `docs/JOBS.md`                                                                              |
| P2    | ARCHITECTURE, API, SCHEMA, PERMISSIONS, FRONTEND_STRUCTURE, BACKEND_STRUCTURE, COMPONENTS, README                                                                                                                                         | –                                                                                           |
| P3    | SCHEMA, API, COMPONENTS, FRONTEND_STRUCTURE, DEPLOYMENT (media)                                                                                                                                                                           | –                                                                                           |
| P4    | keep [PAYMENT_OPTIONS.md](PAYMENT_OPTIONS.md) current (a root planning doc like this one: the research record, rankings, model A/B trade-offs, ladder, switching options)                                                                 | `docs/adr/003-payment-aggregator.md` (the decision, citing PAYMENT_OPTIONS.md)              |
| P5    | ARCHITECTURE (lifecycle v2, money flow), API, SCHEMA, PERMISSIONS, JOBS                                                                                                                                                                   | `docs/PAYMENTS.md` (gateway, webhooks, ledger postings, refunds, payouts, reconciliation)   |
| P6    | ARCHITECTURE, API, SCHEMA, COMPONENTS, JOBS, DEPLOYMENT                                                                                                                                                                                   | –                                                                                           |
| P7    | SCHEMA, API, COMPONENTS, PERMISSIONS, JOBS; for P7-B also CONFIGURATION, DEPLOYMENT and `.env.example`                                                                                                                                    | `docs/ANALYTICS.md` (metric definitions)                                                    |
| P8    | DEPLOYMENT (AWS, CD, secrets)                                                                                                                                                                                                             | `infra/README.md`                                                                           |
| P9    | TESTING, PERF_BASELINE                                                                                                                                                                                                                    | `docs/RUNBOOKS.md`, `docs/LOAD_BASELINE.md`                                                 |
| P11   | ARCHITECTURE (service modes, the dine-in flow, post-pay money), API, SCHEMA, PERMISSIONS, COMPONENTS, FRONTEND_STRUCTURE, PAYMENTS (bills), JOBS (idle tabs)                                                                              | `docs/adr/013-dine-in-post-pay.md`                                                          |
| P12   | API, SCHEMA, COMPONENTS, FRONTEND_STRUCTURE, CONFIGURATION, PERMISSIONS                                                                                                                                                                   | –                                                                                           |
| P14   | FRONTEND_STRUCTURE (the `i18n/` folder, the chunks, the storage key), COMPONENTS (`t`, the switcher, `messageFor`), TESTING (the parity test, the Hindi smoke), PERF_BASELINE                                                             | `docs/I18N.md` (adding a string or a language, the glossary and tone, the Devanagari rules) |

**CLAUDE.md rules to change**, in the change that needs them, since "the code is the truth: fix the doc in the same
change":

| Section | Change                                                                                                                                                                                                                                              | When       |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| §2      | Roles: CUSTOMER / ADMIN on the profile, OWNER / MANAGER / STAFF as memberships; the new order lifecycle                                                                                                                                             | P2, P5     |
| §2c     | New cached public reads (`stores:list`, `store:<id>`, `menu:<storeId>`, `config`, recommendation contexts) and their invalidations; user-specific endpoints never cached (usuals, personal recommendations)                                         | P2, P7     |
| §4      | Folders `domain/`, `jobs/`, `integrations/`; the `worker` and `reconciler` entry points; `/manage` and the admin console on the client                                                                                                              | P1, P3     |
| §6      | Rows for CONFIGURATION, JOBS, PAYMENTS, ANALYTICS, RUNBOOKS, LOAD_BASELINE and ADRs                                                                                                                                                                 | as created |
| §8      | `Idempotency-Key` on money and creation writes; config and rules read from the API, never mirrored (the one copy is `config/fallbacks.json`, parity-tested); intervals from `/api/config`; server-driven `pollAfterMs` only if P9.1 measures a need | P0, P1     |
| §9      | Runtime hosts: add the chosen aggregator's checkout hosts and the S3 upload endpoint (and a CAPTCHA or error-tracking host, if chosen); S3 replaces the Supabase Storage plan for media                                                             | P3, P5     |
| §10     | Every transition is a SQL function that emits its events; payment and refund rules; ledger postings only through `post_journal`                                                                                                                     | P1, P5     |
| §11     | The no-hardcoding policy (P0.4) and its lint guard                                                                                                                                                                                                  | P0         |
| §13     | CI runs the gate on every PR into `dev` and `main` (P0); pgTAP and worker tests in the gate (P1)                                                                                                                                                    | P0, P1     |
| §17     | Major-change paths add `server/src/{domain,jobs,integrations}/`, `server/src/worker.ts` and `server/src/reconciler.ts`; keep `.claude/hooks/major-change-gate.js` in sync                                                                           | P1         |
| §18     | `worker` and `reconciler` as long-running processes; compose                                                                                                                                                                                        | P0, P1     |
| §19     | `clientVersion` on access lines, 426 at `debug`, the 503 row (P0); job log fields and client error reports (P1)                                                                                                                                     | P0, P1     |
| §2      | Migrations are immutable once merged into `dev` (CI-enforced); a change the deployed client cannot survive ships with a `min_client_version` bump                                                                                                   | P0         |
| §3      | Node 24 pin; root scripts; env-driven ports; compose on 8080                                                                                                                                                                                        | P0         |
| §12     | CI's release commit inside the release PR is the one automated commit; only the user merges into `main`                                                                                                                                             | P0         |
| New     | "Versioning and branches" (P0.3): feature → `dev` → release PR → `main`, hotfixes, level rules, `npm run change`                                                                                                                                    | P0         |
| §2      | The app is no longer pickup-only: dine-in tabs, bills paid at the end in the app or at the counter, the `SERVED` state                                                                                                                              | P11        |
| §2c     | Tabs, bills and "My restaurants" are user-specific and never cached; the device location never leaves the device                                                                                                                                    | P11, P12   |
| §5, §11 | No user-facing text literal in `client/src`: copy lives in the message files and ships in every language (lint and parity tests); error copy is keyed by code on the client                                                                         | P14        |
| §7      | The visual gate runs in English and in Hindi                                                                                                                                                                                                        | P14        |
| §2c     | The chosen language is a device preference that survives sign-out and is never sent to the server; the Hindi messages are a lazy, immutable chunk                                                                                                   | P14        |

README's "What V0 deliberately leaves out" section shrinks as each phase ships.

## Risks

| Risk                                                                                                             | Likelihood | Impact | Mitigation                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------- | ---------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Aggregator onboarding, marketplace or split activation, and KYC take weeks                                       | high       | high   | Start P4 now, in parallel with P0; build against the fake gateway; keep a fallback provider evaluated                                                                                                                                                                                                                                          |
| No aggregator commits to 0% UPI; promotions end and fees return to about 2%                                      | high       | high   | Pilot on the promotion, with alarms at 80% of its cap and 60 days before it ends. The switch is planned ([P5.12](#p512-switching-providers-after-the-promotion)). Ask for a written post-promotion rate before signing, and fall back down the [P4.5](#p45-recommendation-and-fallback-ladder) ladder, including direct bank UPI under model B |
| The split product is gated (₹40 lakh turnover) or lacks a safe hold                                              | high       | high   | P4 scores both. Pilot on model B (merchant of record, scheduled payouts) and move to model A when eligible; one payout port serves both ([P5.6](#p56-ledger-and-escrow))                                                                                                                                                                       |
| Regulatory or tax treatment of holding funds and commissions is misread                                          | medium     | high   | Model A money stays in the aggregator's escrow and never ours; model B needs the platform to really be the seller; CA and counsel review before live payments (P4.6, P9.4)                                                                                                                                                                     |
| A lapsed provider hold settles to the wrong party (Paytm: to the platform; Cashfree: auto-release to the vendor) | medium     | medium | Release on pickup within minutes; the reconciler watchdog alerts days before any cap (P5.10)                                                                                                                                                                                                                                                   |
| SMS DLT registration delays                                                                                      | high       | medium | Start now (P4); Web Push and in-app first                                                                                                                                                                                                                                                                                                      |
| Supabase plan limits (connections, compute, pgmq/pg_cron availability, PITR)                                     | medium     | high   | Verify in P1.2; load-test on the production tier (P9.1); upgrade path known                                                                                                                                                                                                                                                                    |
| Cross-tenant data leak through a missed store filter                                                             | medium     | high   | The scoping helper plus a lint rule, and the tenant isolation matrix on every store endpoint                                                                                                                                                                                                                                                   |
| Money bugs: a double refund, a payout for a refunded order                                                       | medium     | high   | State-machine guards in SQL, idempotency keys, gateway lookups before retries, ledger invariants, a daily reconciliation                                                                                                                                                                                                                       |
| Missed or late webhooks                                                                                          | medium     | medium | The client confirm path, reconciler sweeps and alarms on lag                                                                                                                                                                                                                                                                                   |
| Campus NAT makes IP rate limits block everyone                                                                   | high       | medium | Per-user limits first; high, path-scoped WAF rules (P1.6, P9.3)                                                                                                                                                                                                                                                                                |
| Polling cost at 1000 concurrent users                                                                            | medium     | medium | ETags, server-driven intervals, delta polling for staff; P10.3 only if measured                                                                                                                                                                                                                                                                |
| Bundle and LCP regressions from dashboards, QR and payment scripts                                               | medium     | medium | Everything non-customer is lazy; bundle budget in CI; Lighthouse CI; perf-auditor on every major change                                                                                                                                                                                                                                        |
| The payment checkout performs poorly on low-end phones                                                           | medium     | medium | Prefer UPI intent and redirect flows over heavy iframes; measure in the P4 spike on a throttled 360px profile                                                                                                                                                                                                                                  |
| Dine-in walk-outs: a tab is eaten and never paid                                                                 | medium     | medium | Sign-in required; staff accept the first order of a tab; an unpaid cap per tab; counter settle; void with a reason, audited, which flags the host account ([P11](#p11--in-restaurant-qr-ordering-and-dine-in))                                                                                                                                 |
| A photographed table QR is used from outside the restaurant                                                      | medium     | low    | Staff accept the first order of every tab; joining needs the host's code; managers rotate a table's QR                                                                                                                                                                                                                                         |
| Location permission denied, or inaccurate indoors                                                                | high       | low    | Asked only on a tap; the list falls back to area grouping (P2.6)                                                                                                                                                                                                                                                                               |
| Hindi copy that reads as machine-translated, or in the wrong register                                            | medium     | medium | The glossary and tone are written first; a fluent reader reviews every screen on a phone before the switcher ships (P14.4)                                                                                                                                                                                                                     |
| Hindi text overflows a 360px layout, or its marks are clipped                                                    | high       | low    | The visual gate runs in both languages; `:lang(hi)` line height; the copy is shortened before a layout changes (P14.4)                                                                                                                                                                                                                         |
| New client copy lands in English only after P14                                                                  | high       | medium | The lint rule and the parity test fail CI for a literal string or a key missing a language (P14.1)                                                                                                                                                                                                                                             |
| Scope: 33 items for a small team                                                                                 | high       | high   | Milestones ship value alone; flags allow a partial rollout; the pilot needs only P0–P6 and the parts of P8–P9 on the launch checklist                                                                                                                                                                                                          |

## Decisions needed

The ones marked ★ block a phase.

| #   | Decision                                                                                                                    | Needed by            | Default proposed here                                                                                                                                                                                                                                                                |
| --- | --------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 ★ | Payment aggregator, plan and written UPI rate (P4)                                                                          | before P5            | the pilot runs 6–12 months on a temporary 0% (Cashfree's, with the cap and end date extended if possible), then a negotiated rate or the next rung of the P4.5 ladder, switched as in P5.12                                                                                          |
| 2 ★ | Commission model: rate per store or per brand, and who bears gateway fees                                                   | P5.6                 | a per-store `commission_bps`, with the platform bearing gateway fees                                                                                                                                                                                                                 |
| 3 ★ | Money model: A, a marketplace with the PA's deferred split; or B, merchant of record with scheduled payouts (P4.4)          | P4.7, with a CA      | B for the pilot if split products are gated; A once eligible                                                                                                                                                                                                                         |
| 4   | Refund speed: normal, or instant at extra cost                                                                              | P5.7                 | normal; instant for restaurant-fault refunds, if the cost is acceptable                                                                                                                                                                                                              |
| 5   | Cancellation fees, and how one would be split                                                                               | P5.8                 | **decided 14 December 2026 (P7-B.7):** no fees; `max_cancellation_fee_percent` is 0. A fee returns only with a symmetric charge on store cancellations and a lawyer's yes                                                                                                            |
| 6   | Can a customer still collect after the pickup window closes (EXPIRED → COLLECTED)?                                          | P5.9                 | yes, until the surplus is used or discarded                                                                                                                                                                                                                                          |
| 7   | SMS / WhatsApp provider                                                                                                     | P6.3, P7-B.3         | an Indian SMS provider with DLT support; for WhatsApp, Meta's Cloud API directly (the user's choice), with a monthly cap on template messages                                                                                                                                        |
| 8   | Error tracking: self-reported (P1.6) or Sentry (a new runtime host, about 25 KB)                                            | P1.6                 | decided 2026-10-24: self-reported in P1; Sentry later, low priority ([P10.4](#p104-observability-v2-sentry-prometheus-and-grafana-low-priority))                                                                                                                                     |
| 9   | CAPTCHA on registration (a new runtime host)                                                                                | P9.3                 | Turnstile on register only                                                                                                                                                                                                                                                           |
| 10  | Browser-to-S3 presigned uploads (a new CSP host) or proxied uploads                                                         | P3.3                 | presigned                                                                                                                                                                                                                                                                            |
| 11  | Production migrations inside the pipeline (behind approval) or kept manual                                                  | P8.5                 | inside the pipeline, behind the approval **(answered: the user, 21 November 2026; manual until then)**                                                                                                                                                                               |
| 12  | ECS instead of compose on EC2                                                                                               | P8.4                 | compose on EC2 (ADR-007) **(answered: ADR-007 as amended, 11 November 2026)**                                                                                                                                                                                                        |
| 13  | AWS account structure, region and domain name                                                                               | P8.1                 | **answered:** one account, ap-south-1; the domain is **`khanha.in`**, bought; customers on the apex, `staff.` and `admin.` for the rest (P8 plan D1–D3)                                                                                                                              |
| 14  | Supabase plan tier (PITR, compute, read replicas)                                                                           | P8.4, P9.1           | a tier with PITR for production                                                                                                                                                                                                                                                      |
| 15  | Token format and business-day start                                                                                         | P6.2                 | `A-017`, rolling over at 04:00                                                                                                                                                                                                                                                       |
| 16  | Whether staff may edit stock by default                                                                                     | P3.5                 | yes (`staff_can_edit_stock` defaults on)                                                                                                                                                                                                                                             |
| 17  | Platform commission on dine-in bills settled at the counter (that money never passes through the platform)                  | P11.4                | none in the pilot: commission only on bills paid in the app; a monthly invoice to the brand if that changes                                                                                                                                                                          |
| 18  | Does the first order of every dine-in tab need staff acceptance?                                                            | P11.3                | yes, per store (the walk-out and photographed-QR guard)                                                                                                                                                                                                                              |
| 19  | Which screens are in Hindi for the pilot                                                                                    | P14.2, P14.5         | the customer app and the staff board, then `/manage`; `/admin` stays in English                                                                                                                                                                                                      |
| 20  | Who reviews the Hindi copy before the switcher ships (P14.4 waits for it)                                                   | P14.4                | a fluent Hindi reader the user names; nothing ships on a machine draft alone                                                                                                                                                                                                         |
| 21  | Devanagari font: the device's own, or a web font                                                                            | P14.4                | the device's own (no bytes); a web font only if the visual gate fails on the target phones                                                                                                                                                                                           |
| 22  | Required phone: for staff and admin accounts too? Checked for shape only, or verified by a one-time code?                   | P7-B.2               | **decided by the user, 15 December 2026:** required for everyone who signs up and at every order; checked for shape, verified when a WhatsApp chat is linked or by P15's WhatsApp code. The column stays nullable (changed 26 December 2026, [P7-B.2](#p7-b2-required-phone-number)) |
| 23  | "Advertisement": the stores' own promotions only, or paid placement the platform sells                                      | P7-B.4               | stores' own promotions and platform notices only; no paid placement or ad network in the pilot (an ad network is a new runtime host)                                                                                                                                                 |
| 24  | Pre-orders: mixing with ASAP items, acceptance, cancelling                                                                  | P7-B.5               | **decided by the user, 14 December 2026:** each pre-order is ordered and paid separately; free cancel until the cutoff, then no cancel or refund unless the café fails to deliver. A default: pre-orders skip acceptance but respect stock and limits                                |
| 25  | WhatsApp number: one platform number for every store, or a number per store                                                 | P7-B.3               | **decided by the user, 15 December 2026:** a number per store, each with its own display name, all held in the platform's Meta business account (one token, one webhook, shared templates)                                                                                           |
| 26  | Ordering inside WhatsApp: Meta's catalogue and cart, or the bot's own list messages                                         | P7-B.3               | **decided by the user, 15 December 2026:** the bot's own list messages, with no Meta catalogue; ordering on the website is pushed first at every step                                                                                                                                |
| 27  | "Message the café": an inbox on `/staff`, or a link to the café's own WhatsApp number                                       | P7-B.3               | **decided by the user, 15 December 2026:** both: the inbox on `/staff`, and a link to the café's own WhatsApp number where it has one; a café uses either or both                                                                                                                    |
| 28  | A lawyer confirms the order policies (P7-B.7's questions): rule 4(8), marketplace or inventory entity, the complaint window | P7-B.7, before P5.11 | ask before live payments; until then the rules stand as written, with no fees                                                                                                                                                                                                        |
| 29  | Prep order: should the customer's ETA follow the regrouped queue, or keep counting from placement?                          | P7-B.8               | keep counting from placement; the shift is at most `prep_group_minutes`, inside the ETA's buffer                                                                                                                                                                                     |

## Appendices

### A1 Hardcoded values inventory

Found by sweeping `client/src`, `server/src` and `server/scripts` for named constants and literals (September 2026).
Each value gets the destination that the P0.4 policy gives it.

| Value today                                                             | Where                                                       | Destination                                                                                                                  | Step |
| ----------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---- |
| `MAX_QUANTITY_PER_ITEM = 10`                                            | `server/src/schemas/order.schema.ts`                        | store setting `max_quantity_per_item`, served in `MenuResponse.rules` (done, P2 PR 05)                                       | P2.3 |
| `MAX_LINE_QUANTITY = 10` (mirror)                                       | `client/src/features/cart/cartRules.ts`                     | read from `MenuResponse.rules`, with a fallback file (done, P2 PR 05c)                                                       | P2.3 |
| `MAX_ITEM_LINES = 30`                                                   | `server/src/schemas/order.schema.ts`                        | site setting `max_lines_per_order`; zod keeps a sanity bound                                                                 | P0.4 |
| `LOW_STOCK_MAX = 5`                                                     | `client/src/features/cart/cartRules.ts`                     | store setting `low_stock_threshold`, via `rules` (done, P2 PR 05c)                                                           | P2.3 |
| `POLL_MS = 4000`                                                        | `client/src/features/orders/useOrder.ts`                    | site setting `order_poll_ms`, read through `/api/config.polling` (`pollAfterMs` deferred to P9.1)                            | P0.4 |
| `pollMs = 8000` default                                                 | `client/src/features/orders/useOrders.ts`                   | `orders_poll_ms`, read through `/api/config.polling`                                                                         | P0.4 |
| `STAFF_POLL_MS = 4000`                                                  | `client/src/pages/StaffDashboard.tsx`                       | `staff_board_poll_ms`, read through `/api/config.polling`                                                                    | P0.4 |
| `PUBLIC_READ_TTL_MS = 10_000`                                           | `server/src/utils/cache.ts`                                 | env `PUBLIC_READ_TTL_MS`                                                                                                     | P0.4 |
| `REQUEST_TIMEOUT_MS = 15_000`                                           | `client/src/services/api.ts`                                | runtime env `REQUEST_TIMEOUT_MS` (network tuning per deployment)                                                             | P0.6 |
| `SESSION_IDLE_TTL_MS` (7 days)                                          | `client/src/features/auth/sessionActivity.ts`               | env `SESSION_IDLE_DAYS` via `/api/config`; must match Supabase's `inactivity_timeout` (deployment config, documented)        | P0.4 |
| Name 60, note 200, password 6–72, phone 10–15                           | `client/src/features/auth/validation.ts` (mirrors zod)      | platform constants: `schemas/limits.ts` on the server and `config/fallbacks.json` on the client, kept equal by a parity test | P0.4 |
| `prep_time_min/max_minutes` 10/15                                       | `stores` columns and the seed                               | replaced by the ETA engine's store settings                                                                                  | P6.1 |
| `order_number` identity starting at 1001                                | migration                                                   | stays (a support reference); pickup tokens per store and day                                                                 | P6.2 |
| `STORE`, `MENU`, demo accounts                                          | `server/scripts/seed.ts`                                    | `server/scripts/seed-data.ts` (a typed fixture module)                                                                       | P0.4 |
| Ports 8000 and 5173                                                     | `client/vite.config.ts`, `start.sh`, `package.json` scripts | env (`PORT`, `VITE_API_PROXY_TARGET`), with defaults in `.env.example`                                                       | P0.4 |
| `http://127.0.0.1:54321` probe                                          | `start.sh`                                                  | read from `SUPABASE_URL` in `server/.env`                                                                                    | P0.4 |
| `APP_TITLE = 'KhaNha'`                                                  | `client/src/pages/Order.tsx`                                | one `client/src/config/app.ts` (presentation, named once)                                                                    | P0.4 |
| "Payment is simulated", "No taxes or fees"                              | `client/src/pages/Checkout.tsx`                             | copy updated with real payments; the fee line comes from the quote                                                           | P5.3 |
| `STAGING_REF` / `PRODUCTION_REF`                                        | `server/scripts/db-push.sh`                                 | stays: project refs are not secret, and are named in one place                                                               | –    |
| `PAID_HOLD_MS`, `LEAVE_MS`, `FLIGHT_MS`, `ADDED_HOLD_MS`, layout pixels | several UI files                                            | stay: presentation constants, named, next to their use (policy exception)                                                    | –    |
| `CACHE_PREFIX = 'khanha_cache:v1:'`                                     | `client/src/lib/useResource.ts`                             | stays: a versioned storage key by design; bumped in P2.6                                                                     | –    |

### A2 Settings registry

Site settings (`site_settings`, platform admin) and store settings (`store_settings`, owner or manager). The defaults
are proposals, and the bounds become check constraints. The full registry, with its readers, lives in
`docs/CONFIGURATION.md` from P0.4.

**Site settings**

| Key                                                                                     | Default               | Bounds                | Step        |
| --------------------------------------------------------------------------------------- | --------------------- | --------------------- | ----------- |
| `customer_order_history_limit` (exists)                                                 | 20                    | 1–200                 | –           |
| `max_lines_per_order`                                                                   | 30                    | 1–100                 | P0.4        |
| `order_poll_ms` / `orders_poll_ms` / `staff_board_poll_ms`                              | 4000 / 8000 / 4000    | 2000–60000            | P0.4        |
| `session_idle_days` → env `SESSION_IDLE_DAYS` (deployment config, not a site setting)   | 7                     | 1–90                  | P0.4        |
| `min_client_version`                                                                    | `0.0.0`               | semver                | P0.7        |
| `client_error_sample_percent`                                                           | 100                   | 0–100                 | P1.6        |
| `max_active_checkouts_per_user`                                                         | 2                     | 1–5                   | P1.6        |
| `hold_ttl_seconds`                                                                      | 600                   | 120–1800              | P5.2        |
| `active_payment_provider` (with a per-store override)                                   | from env              | a configured provider | P5.1, P5.12 |
| `default_commission_bps`                                                                | decision              | 0–3000                | P5.6        |
| `refund_speed`                                                                          | normal                | normal / instant      | P5.7        |
| `max_cancellation_fee_percent`                                                          | 50                    | 0–100                 | P5.8        |
| `review_window_days` / `rating_min_count` / `rating_prior_mean` / `rating_prior_weight` | 7 / 5 / 4.0 / 10      | –                     | P7.5        |
| `usuals_min_orders` / `usuals_half_life_days`                                           | 2 / 30                | 1–10 / 7–180          | P7.6        |
| `recs_weights` (affinity, popularity, co-occurrence, novelty)                           | 0.4 / 0.3 / 0.2 / 0.1 | sum 1                 | P7.7        |
| `rum_sample_percent`                                                                    | 10                    | 0–100                 | P8.7        |
| `status_banner`                                                                         | empty                 | ≤ 140 chars           | P9.5        |
| `max_active_announcements`                                                              | 3                     | 1–10                  | P7-B.4      |
| `max_favourite_stores`                                                                  | 50                    | 1–200                 | P12.3       |
| `discovery_radius_km`                                                                   | 5                     | 1–50                  | P12.2       |
| `store_rank_weights` (distance, rating, popularity)                                     | 0.5 / 0.3 / 0.2       | sum 1                 | P12.2       |

**Store settings**

| Key                                                                                          | Default             | Bounds                    | Step   |
| -------------------------------------------------------------------------------------------- | ------------------- | ------------------------- | ------ |
| `max_quantity_per_item`                                                                      | 10                  | 1–50                      | P2.3   |
| `low_stock_threshold`                                                                        | 5                   | 0–50                      | P2.3   |
| `staff_order_list_limit` (exists as a site setting; moves per store)                         | 100                 | 1–500                     | P2.3   |
| `last_order_minutes_before_close`                                                            | 15                  | 0–120                     | P2.3   |
| `staff_can_edit_stock`                                                                       | true                | –                         | P3.5   |
| `ordering_mode`                                                                              | `ASAP`              | `ASAP`, `WINDOWS`         | P7-B.5 |
| `prep_group_minutes`                                                                         | 5                   | 0–30 (0 = plain FIFO)     | P7-B.8 |
| `surplus_shelf_minutes` / `create_surplus_on_no_show` / `max_active_deals`                   | 120 / true / 5      | 15–480 / – / 0–20         | P3.6   |
| `acceptance_mode` / `acceptance_timeout_seconds`                                             | LIMITED_ITEMS / 300 | – / 60–900                | P5.5   |
| `restore_stock_on_prep_cancel`                                                               | false               | –                         | P5.2   |
| `commission_bps`                                                                             | site default        | 0–3000                    | P5.6   |
| `sla_buffer_minutes` / `auto_cancel_after_breach_minutes`                                    | 10 / null           | 0–60 / null or 5–120      | P5.9   |
| `pickup_window_minutes`                                                                      | 30                  | 10–240                    | P5.9   |
| `base_prep_minutes` / `extra_item_minutes` / `per_order_queue_minutes` / `parallel_capacity` | 12 / 1 / 3 / 2      | 1–90 / 0–10 / 0–30 / 1–20 | P6.1   |
| `eta_buffer_minutes` / `eta_min_minutes` / `eta_max_minutes`                                 | 3 / 5 / 90          | 0–30 / 1–60 / 10–240      | P6.1   |
| `rush_sensitivity` / `max_rush_factor` / `eta_min_samples` / `eta_max_correction_minutes`    | 0.5 / 1.5 / 30 / 10 | 0–2 / 1–3 / 5–500 / 0–30  | P6.1   |
| `token_prefix` / `business_day_start`                                                        | `A` / 04:00         | 1–2 letters / 00:00–08:00 | P6.2   |
| `pickup_counter_label`                                                                       | "Pickup counter"    | ≤ 40 chars                | P6.2   |
| `tab_max_unpaid_rupees` / `tab_idle_minutes`                                                 | 3000 / 120          | 500–20000 / 30–360        | P11    |

**Environment** (additions; every one goes into `utils/env.ts` and `.env.example`):

- `PUBLIC_READ_TTL_MS`, `TRUST_PROXY_HOPS`, `RATE_LIMIT_STORE`, `REDIS_URL`;
- `PAYMENT_PROVIDER`, plus the aggregator's key id, secret and webhook secret (P4 decides the names);
- `PICKUP_CODE_SECRET`;
- `MEDIA_BUCKET`, `MEDIA_PUBLIC_BASE_PATH`, `AWS_REGION`;
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`;
- `SMS_PROVIDER`, `SMS_API_KEY`, `EMAIL_FROM`;
- `WORKER_CONCURRENCY_*`, `WORKER_HEALTH_PORT`;
- `KEEP_ALIVE_TIMEOUT_MS`, `GIT_COMMIT`;
- `OTEL_EXPORTER_OTLP_ENDPOINT` (optional).

### A3 New error codes

Each one is added to `ErrorCode`, with a factory and a row in API.md's table, in the step that first raises it. Every
message is safe to show.

| Status | Code                                     | When                                                                    | Step   |
| ------ | ---------------------------------------- | ----------------------------------------------------------------------- | ------ |
| 426    | `CLIENT_OUTDATED`                        | the client is older than `min_client_version`                           | P0.7   |
| 503    | `UPSTREAM_UNAVAILABLE`                   | a non-payment dependency failed (storage, provider)                     | P0.5   |
| 429    | `RATE_LIMITED`                           | a bucket is exhausted (the client already knows this code from sign-in) | P1.6   |
| 409    | `IDEMPOTENCY_KEY_REUSED`                 | the same key was sent with a different body (shipped in P0, as 409)     | P1.4   |
| 409    | `REQUEST_IN_PROGRESS`                    | the same key is still being processed                                   | P1.4   |
| 409    | `STORE_PAUSED`                           | the store paused new orders                                             | P2.5   |
| 403    | `ACCOUNT_BLOCKED`                        | a platform admin blocked the account                                    | P7.4   |
| 400    | `MODIFIER_REQUIRED` / `MODIFIER_INVALID` | a required choice is missing, or an option does not belong to the item  | P3.2   |
| 400    | `DEAL_UNAVAILABLE`                       | the deal ended or sold out                                              | P3.6   |
| 400    | `UPLOAD_INVALID`                         | wrong type, too large, or an unreadable image                           | P3.3   |
| 409    | `CHECKOUT_LIMIT_REACHED`                 | too many unpaid checkouts open                                          | P5.2   |
| 409    | `CHECKOUT_EXPIRED`                       | the stock hold expired before payment                                   | P5.3   |
| 409    | `POLICY_CHANGED`                         | the cancellation policy changed since the quote                         | P5.3   |
| 502    | `PAYMENT_UNAVAILABLE`                    | the aggregator cannot be reached                                        | P5.3   |
| 400    | `PAYMENT_VERIFICATION_FAILED`            | a bad payment signature or checksum                                     | P5.4   |
| 409    | `PAYMENT_NOT_COMPLETED`                  | the confirm call arrived before the payment completed                   | P5.4   |
| 409    | `ORDER_NOT_CANCELLABLE`                  | the policy or the state does not allow cancelling                       | P5.8   |
| 409    | `ORDER_NOT_ACCEPTABLE`                   | acceptance timed out, or the order already moved on                     | P5.5   |
| 400    | `PICKUP_CODE_INVALID`                    | wrong code or QR                                                        | P6.2   |
| 409    | `PICKUP_NOT_READY`                       | a pickup was verified for an order that is not `READY`                  | P6.2   |
| 409    | `REVIEW_NOT_ALLOWED` / `REVIEW_EXISTS`   | not eligible, or already reviewed                                       | P7.5   |
| 409    | `MEMBERSHIP_EXISTS`                      | invited twice                                                           | P2.2   |
| 409    | `DINE_IN_UNAVAILABLE`                    | the store has no dine-in, or the table is inactive                      | P11    |
| 409    | `TAB_ALREADY_OPEN`                       | the table already has an open tab; join it instead                      | P11    |
| 400    | `TAB_JOIN_CODE_INVALID`                  | wrong join code (rate-limited; locks after 5 tries)                     | P11    |
| 409    | `TAB_CLOSED`                             | the tab is settled or void                                              | P11    |
| 409    | `TAB_LIMIT_REACHED`                      | the order would take the tab past its unpaid cap                        | P11    |
| 409    | `LINES_ALREADY_BILLED`                   | a selected line is already on another bill                              | P11    |
| 409    | `FAVOURITES_LIMIT_REACHED`               | "My restaurants" is full                                                | P12    |
| 400    | `PHONE_REQUIRED`                         | checkout by an account with no phone number                             | P7-B.2 |
| 409    | `ANNOUNCEMENT_LIMIT_REACHED`             | the store already has `max_active_announcements` live                   | P7-B.4 |
| 400    | `ORDER_WINDOW_CLOSED`                    | an order after the window's cutoff, or with no window open              | P7-B.5 |
| 409    | `ORDER_WINDOW_FULL`                      | the window has reached its `max_orders`                                 | P7-B.5 |

### A4 Endpoint inventory

Everything new or changed, with the step that adds it. Legacy endpoints stay until the plan's PR 16 (P2.7).

| Area            | Endpoints                                                                                                                                                                                                                                                                                                                            | Step             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| Platform        | `GET /api/config`, `GET /api/ready`, `GET /api/health` (+version) (P0); `GET /api/me/config` (P1.7); `POST /api/client-errors` (P1.6); `POST /api/client-metrics` (P8.7)                                                                                                                                                             | P0               |
| Stores          | `GET /api/stores`, `GET /api/stores/:storeRef`, `GET /api/stores/:storeRef/menu`, `GET/PUT /api/stores/:storeId/hours`, `POST/DELETE /api/stores/:storeId/schedule-exceptions`, `POST /api/stores/:storeId/pause`, `POST /api/stores/:storeId/resume`, `PATCH /api/stores/:storeId`, `PATCH /api/stores/:storeId/settings`           | P2               |
| Team            | `GET /api/stores/:storeId/members`, `POST /api/stores/:storeId/invites`, `DELETE /api/stores/:storeId/members/:membershipId`, `POST /api/me/invites/accept` (token in the body)                                                                                                                                                      | P2.2             |
| Catalog         | `GET /api/brands/:brandId/catalog`, `POST/PATCH/DELETE /api/brands/:brandId/catalog-items[/:itemId]`, `PUT /api/brands/:brandId/categories/order`, modifier groups CRUD, `GET/PATCH /api/stores/:storeId/listings[/:menuItemId]`, `POST /api/stores/:storeId/listings/bulk`, `PATCH /api/stores/:storeId/listings/:menuItemId/stock` | P3               |
| Media           | `POST /api/brands/:brandId/media/uploads`, `POST /api/brands/:brandId/media/uploads/:uploadId/complete`                                                                                                                                                                                                                              | P3.3             |
| Deals           | `GET/POST/DELETE /api/stores/:storeId/deals`, `POST /api/stores/:storeId/orders/:orderId/use-surplus`                                                                                                                                                                                                                                | P3.6             |
| Checkout        | `POST /api/checkout/quote`, `POST /api/checkout`, `POST /api/orders/:id/payment/confirm`, `POST /api/orders/:id/payment/retry`, `POST /api/orders/:id/abandon`                                                                                                                                                                       | P5.3             |
| Webhooks        | `POST /api/webhooks/<provider>`                                                                                                                                                                                                                                                                                                      | P5.4             |
| Customer orders | `GET /api/orders/:id/cancel-preview`, `POST /api/orders/:id/cancel`, `POST /api/orders/:id/review`                                                                                                                                                                                                                                   | P5.8, P7.5       |
| Staff           | `GET /api/stores/:storeId/orders?since=`, `GET /api/stores/:storeId/orders/:orderId`, `POST /api/stores/:storeId/orders/:orderId/{accept,reject,start,ready,collect,cancel,lines/:lineId/unavailable}`, `POST /api/stores/:storeId/orders/verify-pickup`                                                                             | P5.5, P6.2, P6.4 |
| Policies        | `GET/PUT /api/stores/:storeId/cancellation-policy`                                                                                                                                                                                                                                                                                   | P5.8             |
| Notifications   | `GET /api/me/notifications`, `POST /api/me/notifications/:id/read`, `POST/DELETE /api/me/push-subscriptions[/:id]`, `GET/PUT /api/me/notification-preferences`                                                                                                                                                                       | P6.3             |
| Engagement      | `GET /api/stores/:storeRef/reviews`, `GET /api/stores/:storeId/reviews/manage`, `GET /api/me/stores/:storeId/usuals`, `GET /api/stores/:storeRef/recommendations`, `GET /api/me/stores/:storeId/recommendations`, `POST /api/events/recs`                                                                                            | P7.5–P7.7        |
| Analytics       | `GET /api/stores/:storeId/analytics/{summary,items,hours,export.csv}`, `GET /api/brands/:brandId/analytics/summary`, cost and expense CRUD under `/api/brands/:brandId/costs` and `/api/stores/:storeId/expenses`                                                                                                                    | P7.1–P7.3        |
| Payouts         | `GET /api/stores/:storeId/payouts`, `GET /api/brands/:brandId/payout-account`                                                                                                                                                                                                                                                        | P5.6             |
| Admin           | `/api/admin/{brands,stores,users,flags,settings,refunds,reconciliation,jobs,metrics/summary,audit,analytics}`                                                                                                                                                                                                                        | P7.4             |
| Audit           | `GET /api/stores/:storeId/audit`                                                                                                                                                                                                                                                                                                     | P1.3             |
| Dine-in         | `GET /api/tables/:qrSecret`, `POST /api/tables/:qrSecret/tabs`, `GET /api/tabs/:tabId`, `POST /api/tabs/:tabId/{join,orders,bill-request,bills}`, `DELETE /api/tabs/:tabId/members/:userId`, `POST /api/bills/:billId/payment/confirm`, `GET /api/stores/:storeId/tabs`, `POST .../tabs/:tabId/{settle,void}`, tables CRUD           | P11              |
| Discovery       | `GET /api/me/favourite-stores`, `PUT/DELETE /api/me/favourite-stores/:storeId`; later `GET /api/stores?q=`                                                                                                                                                                                                                           | P12              |
| Announcements   | `GET/POST/PATCH/DELETE /api/stores/:storeId/announcements[/:id]`, `/api/admin/announcements[/:id]`; active ones added to the public menu and store-list responses                                                                                                                                                                    | P7-B.4           |
| Order windows   | `GET/PUT /api/stores/:storeId/order-windows`; the open window added to the public store and menu responses                                                                                                                                                                                                                           | P7-B.5           |
| WhatsApp        | `POST /api/webhooks/whatsapp` (opt-out replies, delivery status); the opt-in on the existing profile update                                                                                                                                                                                                                          | P7-B.3           |

### A5 Domain events

Emitted with `emit_event` in the same transaction as the change (P1.2). The consumers are queue subscriptions.

| Event                                                     | Emitted by                                    | Consumers                                                     |
| --------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------- |
| `order.created`                                           | `create_checkout`                             | analytics (checkout started)                                  |
| `order.abandoned`                                         | `expire_holds`, `abandon_checkout`            | analytics                                                     |
| `order.paid`                                              | `confirm_payment`                             | payments (vendor transfer or hold), analytics                 |
| `order.awaiting_acceptance`                               | `confirm_payment`                             | notifications (staff)                                         |
| `order.accepted` / `order.placed`                         | `accept_order` / `confirm_payment`            | notifications, ETA refresh                                    |
| `order.rejected`                                          | `reject_order`, `expire_acceptance`           | refunds, notifications, analytics                             |
| `order.preparing` / `order.ready`                         | the transition functions                      | notifications (ready), ETA refresh                            |
| `order.sla_breached`                                      | `detect_sla_breaches`                         | notifications (customer and staff), analytics                 |
| `order.collected`                                         | `collect_order`                               | payout release, analytics, recommendations, the rating prompt |
| `order.expired`                                           | `expire_pickup_windows`                       | payout release, surplus lots, notifications, analytics        |
| `order.cancelled`                                         | `cancel_order`                                | refunds, notifications, analytics                             |
| `payment.webhook_received`                                | the webhook route                             | payments (per-type handler)                                   |
| `payment.captured` / `payment.failed`                     | payment handlers                              | analytics                                                     |
| `refund.requested` / `refund.processed` / `refund.failed` | `request_refund`, refund handlers             | payments (execute, retry), notifications, analytics, ledger   |
| `payout.released` / `payout.reversed`                     | payout handlers                               | analytics, the ledger                                         |
| `menu.changed`                                            | catalog, listing and stock functions          | cache invalidation fan-out, recommendations                   |
| `stock.low`                                               | stock functions (at or below the threshold)   | notifications (staff)                                         |
| `store.paused` / `store.resumed`                          | `pause_store`, `resume_store` (a sweep later) | notifications (staff), analytics                              |
| `media.uploaded` / `media.processed`                      | media endpoints, handler                      | media handler, cache invalidation                             |
| `review.submitted`                                        | `submit_review`                               | rating aggregates, moderation                                 |
| `recon.exception`                                         | the reconciler                                | notifications (admin), alarms                                 |
| `tab.opened` / `tab.member_joined`                        | `open_tab` / `join_tab`                       | analytics                                                     |
| `tab.bill_requested`                                      | the bill-request endpoint                     | notifications (staff)                                         |
| `order.served`                                            | `serve_order`                                 | analytics, the rating prompt                                  |
| `bill.paid` / `tab.settled`                               | the bill payment functions                    | payouts (bills paid in the app), notifications, analytics     |
| `tab.voided`                                              | `void_tab`                                    | notifications (host), analytics                               |
| `order_window.closed`                                     | the window cutoff job (P7-B.5)                | notifications (staff: the prep list), analytics               |

### A6 Glossary

| Term                   | Meaning                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Brand                  | the restaurant business; owns the catalog and, by default, receives the payouts                                        |
| Store / branch         | one physical pickup point of a brand, with its own hours, stock, staff and settings                                    |
| Listing                | a catalog item as sold at one store (`menu_items`): price override, stock, availability                                |
| Hold (stock)           | stock reserved by an unpaid checkout until payment or `hold_ttl_seconds`                                               |
| Acceptance             | the restaurant's confirmation, required for limited-quantity items (R5), before preparation starts                     |
| SLA breach             | an order not ready by `promised_ready_at + sla_buffer_minutes`; the customer may cancel for a full refund              |
| Pickup window          | the time after READY during which the customer must collect; afterwards the order EXPIRES and the vendor is still paid |
| Surplus lot            | uncollected food that staff can reuse for the next order or sell as a deal                                             |
| Token                  | the short per-store, per-day number called out at the counter (`A-017`)                                                |
| Pickup code            | the secret 6-digit code (and QR) that proves the order is yours                                                        |
| PA                     | payment aggregator (RBI-authorised), such as Razorpay, PhonePe PG, Paytm PG or Cashfree                                |
| MDR                    | merchant discount rate: the fee on a payment, zero by regulation for most UPI and RuPay debit payments                 |
| Escrow / nodal account | the aggregator's regulated account where customer money sits before settlement to merchants                            |
| Outbox                 | writing an event in the same database transaction as the state change, so side effects are never lost or phantom       |
| Expand / contract      | add the new shape, move readers and writers, then remove the old shape in a later release                              |
| Change intent          | a `.changes/*.md` file stating a package's semver bump, applied by the release script (R8)                             |
| Service mode           | how a store serves an order: `PICKUP` (prepaid, collected) or `DINE_IN` (served at a table, paid at the end)           |
| Walk-in QR             | the store's poster QR: opens its menu for a normal pickup order from inside the restaurant                             |
| Tab (dine-in)          | one table's running session: a host, the members who joined with the host's code, and their orders                     |
| Bill (dine-in)         | one payer's share of a tab, over order lines, paid in the app or settled at the counter                                |
| My restaurants         | the stores a customer saved to the top of their home page (`favourite_stores`)                                         |
| Message file           | our own copy in one language (`client/src/i18n/messages/<lang>.ts`); not the menu catalog                              |
| Locale                 | the language a device chose (`en`, `hi`), saved on that device only                                                    |
