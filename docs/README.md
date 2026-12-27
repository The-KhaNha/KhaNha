# Docs: who owns what

`docs/` holds how things are today; `CLAUDE.md` holds the rules; `plans/` holds where we are going. What each doc
covers is listed in the [README](../README.md#docs). This page is the ownership map that `CLAUDE.md` §6 enforces:
update the owning doc **in the same change**; a change that skips its doc is incomplete.

A plan's pull-request section is the specification until the pull request merges. When it merges, its box is ticked
and the section is collapsed to a sentence or two plus links to the docs that now own the result; anything learnt
while building goes into the owning doc in the same change, never into an "As built" note in the plan. The plans for
P3 and P8 are collapsed when those phases close.

A plan file is deleted once its phase is fully done: every box ticked and checked against `dev`, nothing built in
part. In the same change the roadmap's section for the phase gets its **Done** mark and a "Left for later" list of
what the plan handed to a later phase, the row in the roadmap's "Where each phase stands" table is updated, and every
link to the file in a doc is pointed at the roadmap or the owning doc. Migrations are immutable, so a migration
comment may still name a deleted or renamed plan file, and a code comment may until its file is next changed; git
history has the plan.

| You changed                                                                                         | Update                                                                                                                            |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| an endpoint, request/response shape, error code or server rule                                      | `docs/API.md` (+ `ErrorCode` in `server/src/utils/errors.ts`, DTOs on both sides)                                                 |
| a migration, table, column, enum, index or SQL function                                             | `docs/SCHEMA.md`                                                                                                                  |
| a queue, event subscription, pg_cron schedule, job handler or retention rule                        | `docs/JOBS.md`                                                                                                                    |
| an analytics figure, its rollup table or its rebuild                                                | `docs/ANALYTICS.md`                                                                                                               |
| a role, route guard, RLS, grant, ownership rule or staff-only action                                | `docs/PERMISSIONS.md`                                                                                                             |
| a payment provider adapter, the gateway port, the fake provider, or how a checkout picks a provider | `docs/PAYMENTS.md`                                                                                                                |
| a design token (colour, type, radius, shadow, motion) or a design rule                              | `docs/DESIGN.md`                                                                                                                  |
| a shared atom or variant, a `lib/` hook/util, feature rules                                         | `docs/COMPONENTS.md`                                                                                                              |
| a page, route, feature folder, store or client service                                              | `docs/FRONTEND_STRUCTURE.md`                                                                                                      |
| a route, controller, service, middleware, schema or util module                                     | `docs/BACKEND_STRUCTURE.md`                                                                                                       |
| an env var, environment, db push step, build step, production setup                                 | `docs/DEPLOYMENT.md` + the `.env.example`                                                                                         |
| personal data collected, kept, shared or stored (column, retention, provider, host)                 | `client/src/content/legal/privacy.ts`, with a new `effectiveFrom`                                                                 |
| log levels, redaction, logging conventions                                                          | `docs/LOGGING.md`                                                                                                                 |
| cache headers, the server read cache, client persisted caches, photo variants                       | `docs/API.md` "Caching" + `docs/FRONTEND_STRUCTURE.md` "Caching"                                                                  |
| test targets, helpers, the edge-case matrix                                                         | `docs/TESTING.md`                                                                                                                 |
| a workflow in `.github/`, a `scripts/ci/` check, the bundle budget                                  | `docs/TESTING.md` "Continuous integration"                                                                                        |
| Terraform under `infra/`, `infra.yml`, an AWS role or the budget                                    | `infra/README.md` (+ `docs/DEPLOYMENT.md` "Hosted environments" when what is hosted changes)                                      |
| perf baselines                                                                                      | `docs/PERF_BASELINE.md` (owned by `perf-auditor`)                                                                                 |
| a cross-cutting flow (auth, checkout, order lifecycle), a top-level dir, a system diagram           | `docs/ARCHITECTURE.md`                                                                                                            |
| a site setting, a deployment setting or a platform limit                                            | `docs/CONFIGURATION.md` (the registry)                                                                                            |
| a decision worth recording                                                                          | `docs/adr/NNN-title.md` from `docs/adr/0000-template.md`, indexed in `docs/adr/README.md` (`agent-skills:documentation-and-adrs`) |
| the change-intent format or level rules                                                             | `.changes/README.md` (+ §21)                                                                                                      |
| a release (written by `pnpm run release`, never by hand)                                            | `client/CHANGELOG.md`, `server/CHANGELOG.md`                                                                                      |
| quick start, scripts, demo                                                                          | `README.md`                                                                                                                       |

One owner per topic; other docs link to it instead of copying. `docs-writer` applies this map after a major
change (`/post-change`).

Runtime compatibility, skill discovery, role adapters, plugin prompt setup and hook translation are owned by
[CODEX.md](CODEX.md). The source workflow rules remain in `.claude/rules/workflow.md`.
