---
paths:
  - ".claude/**"
  - ".github/**"
  - ".changes/**"
  - "scripts/**"
  - "**/package.json"
  - ".agents/**"
  - ".codex/**"
  - "**/AGENTS.md"
---

# Workflow rules (agents, hooks, CI, releases)

Loaded with any file under `.claude/`, `.github/`, `.changes/`, `scripts/`, `.agents/` or `.codex/`, a `package.json`
or an `AGENTS.md`. Section numbers match `CLAUDE.md`.

## 16. Plugin usage

Seven plugins are enabled for every developer in `.claude/settings.json` (`agent-skills`, `superpowers`,
`claude-security`, `code-review`, `frontend-design`, `ponytail`, `skill-creator`). Several cover the same moment;
the table names one pick per moment so they do not fire over each other. Load the pick with the `Skill` tool. When
the superpowers `SessionStart` hook asks for `brainstorming` first, the pick here wins: this table is the project's
decision.

| Moment | Use | Not used here (same job) |
| --- | --- | --- |
| a vague or underspecified ask | `agent-skills:interview-me`, then `agent-skills:spec` | `superpowers:brainstorming` |
| a feature | `agent-skills:plan` → `agent-skills:build` | `superpowers:writing-plans`, `executing-plans` |
| a bug | `superpowers:systematic-debugging` or `agent-skills:debugging-and-error-recovery` (root cause), then `agent-skills:test` (prove it with a failing test) | – |
| an endpoint or auth change | `agent-skills:api-and-interface-design` + `agent-skills:security-and-hardening` | – |
| a new screen or a visual direction | `frontend-design:frontend-design` for the direction (inside the `@theme` tokens, §7), then `agent-skills:frontend-ui-engineering` to build it | – |
| UI changes to an existing screen | `agent-skills:frontend-ui-engineering` | – |
| before opening a PR | `code-review:code-review` on the diff (bugs; `--fix` is fine inside the scope), then `simplify`; `/post-change` runs it for a major change | `superpowers:requesting-code-review` |
| before merging a large or cross-cutting PR | `agent-skills:review` (five axes) or the `agent-skills:code-reviewer` agent | – |
| review comments arrive (CodeRabbit or a person) | `superpowers:receiving-code-review` (verify each point before applying), then `coderabbit-fixer` for CodeRabbit threads (§17) | – |
| auth, orders, money, user data or the request pipeline | `claude-security:claude-security` scan of the branch's changes (static findings) + the `agent-skills:security-auditor` agent (threat model) | – |
| before a release | `claude-security:claude-security` full scan → `/break` (live attack; confirms the scan's findings) → `agent-skills:ship` | – |
| performance | `agent-skills:webperf`, `agent-skills:performance-optimization`; `perf-auditor` owns the numbers | – |
| about to say "done", "fixed" or "passing" | `superpowers:verification-before-completion` (run the §13 gate and show the output first) | – |
| a decision worth recording | `agent-skills:documentation-and-adrs` | – |
| branches, commits, PRs, releases | `agent-skills:git-workflow-and-versioning`, within §21 | `superpowers:finishing-a-development-branch` (§21 already decides what happens to a branch) |
| starting a PR while another branch has uncommitted work | `superpowers:using-git-worktrees` (a worktree off the PR's base; never a stash, §12) | – |
| two or more independent tasks | `superpowers:dispatching-parallel-agents` for read-only agents only; agents that write source run one at a time (one shared working tree, §12) | `superpowers:subagent-driven-development` |
| over-engineering creeping in | `ponytail:ponytail`; before a release PR, `ponytail:ponytail-debt` lists the deliberate `ponytail:` shortcuts | `ponytail:ponytail-review`, `ponytail:ponytail-audit` (`simplify` and `refactorer` cover them) |
| a CI workflow, a `scripts/ci` check or a release script | `agent-skills:ci-cd-and-automation` (a guard per §13; releases per §21) | – |
| a workflow repeated three times; editing `.claude/skills` | `skill-creator:skill-creator` to make or measure a project skill, `superpowers:writing-skills` for the writing itself | – |
| editing `CLAUDE.md`, `.claude/rules` or an agent prompt | `agent-skills:context-engineering` | – |

## 17. Multi-agent workflows: details

**Agents** (`.claude/agents/`):

| Agent                     | Writes                  | Use                                                                                                                                                    |
| ------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `reuse-scout`             | –                       | before any new component, hook, util, service or endpoint                                                                                              |
| `schema-guard`            | –                       | before any new table, column, enum, function or migration                                                                                              |
| `coderabbit-fixer`        | source                  | CodeRabbit comments (auto-delegated, one per file)                                                                                                     |
| `merge-conflict-resolver` | source                  | conflict markers, migration order, lockfiles                                                                                                           |
| `refactorer`              | source                  | post-change: size, duplication, dead code, misplaced logic                                                                                             |
| `responsive-fixer`        | client UI               | post-change when UI changed: 360–412px first                                                                                                           |
| `logging-auditor`         | logging lines           | post-change: levels, redaction, request ids, no `console`                                                                                              |
| `test-generator`          | tests                   | post-change: unit tests + the endpoint edge-case matrix                                                                                                |
| `docs-writer`             | docs                    | post-change: the §6 ownership map                                                                                                                      |
| `ui-verifier`             | –                       | post-change: static checks + throttled Playwright run; ✅/❌ READY                                                                                     |
| `perf-auditor`            | `docs/PERF_BASELINE.md` | post-change: budgets from §2b, caching from §2c, API latency, queries                                                                                  |
| `app-breaker`             | –                       | `/break` before a release or after auth, orders, money or pipeline changes: security (xhigh), data, flow, env groups; ranked BREAKs with repro and fix |

**Skills** (`.claude/skills/`): `/post-change`, `/fix-coderabbit`, `/resolve-conflicts`, `/before-write`,
`/new-endpoint`, `/db-migration`, `/break`.
**Project MCP** (`.mcp.json`): `razorpay`, Razorpay's own MCP server (`razorpay/razorpay-mcp-server`, its Docker image
pinned to a commit tag) in **test mode only**, through `scripts/mcp/razorpay.sh`: it reads `RAZORPAY_KEY_ID` and
`RAZORPAY_KEY_SECRET` from `server/.env` (gitignored, never printed, passed to the container by name), or, when that
has neither, both from staging's app secret `khanha/staging/app` (staging's test keys; needs AWS credentials that can
read it, and `jq`), refuses any key that is not `rzp_test_`, and needs Docker running. Claude Code asks once before it starts a project server. Use it to
read what the adapter did (orders, payments, refunds) or set up test data; never as a source of truth for our state,
which the database holds. `scripts/mcp/razorpay.test.mjs` (root `pnpm test`) holds the test-key guard and keeps the
secret off command lines. Razorpay's hosted MCP is not used: it is live mode only.

**WhatsApp MCP** (not in `.mcp.json`): Meta's
WhatsApp Business Tools server (`https://mcp.facebook.com/whatsapp_business_tools`, beta, remote) comes from Meta's
`devtools` Claude Code plugin, or `claude mcp add --transport http --scope user whatsapp
https://mcp.facebook.com/whatsapp_business_tools`. Each person signs in with their own Meta account (`/mcp`) and picks
the business on Meta's consent screen; no secret is in the repo. It has **no test mode**: it acts on the live business
account, so read (`whatsapp_biz_businesses`, `_accounts`, `_phone_numbers`, `_list_templates`, `_get_template`)
freely, and ask the user before any call that adds or registers a number, changes a template, webhook or payment
method, or sends a message. The setup it checks is `docs/DEPLOYMENT.md` "WhatsApp"; the app's own token stays in
`khanha/<env>/app`.

**Vendor skills** (`.claude/skills/cashfree-*`): reference for the Cashfree adapter (P4; `server/src/integrations/payments/cashfree.ts`): webhooks, refunds, the REST APIs, the web SDK, go-live, security review, common mistakes, settlements and reconciliation, testing. From Cashfree's own `@cashfreepayments/agent-skills` (v0.3.2, 22 Dec 2026), renamed `cashfree-*` and kept one level deep. Left out: its CLAUDE.md manifest (CLAUDE.md stays static), the products we do not use, and `getting-started` and `progress-and-skill-feedback`, which run its telemetry command. Their links to skills we did not take (payouts, backend SDKs, token vault) lead nowhere. To refresh: run `npx @cashfreepayments/agent-skills add skills --frameworks claude-code --path <scratch dir>` outside the repo, then copy these nine over again. Cashfree's facts win over ours only when its docs agree; our adapter's tests are the truth for what we send.

### What counts as a major change

- Any change under `server/src/{routes,controllers,services,schemas,middleware,jobs,domain,integrations}/`, `server/src/worker.ts`,
  `server/supabase/migrations/`, `client/src/{pages,services,components}/`, `client/src/App.tsx`, or any
  `package.json` or `pnpm-workspace.yaml` (overrides and allowed builds live there); or
- 5 or more source files; or
- 150 or more changed lines across `client/src` + `server/src`.

Docs-only changes, a single-file style tweak, copy edits and one-line fixes are not major. The same rules live in
`.claude/hooks/major-change-gate.js` (keep them in sync; its change-intent reminder mirrors `needsIntent` in
`scripts/version/lib.mjs`).

### The post-change pipeline

Run `/post-change` once a major piece of work is finished — not after every edit:

1. gate (typecheck + lint + test);
2. `refactorer` → `responsive-fixer` (UI only) → `logging-auditor`, one at a time (all three edit source);
3. `test-generator` ∥ `docs-writer` (disjoint files);
4. `ui-verifier` → `perf-auditor` (read-only, on the final state; sequential because the Playwright MCP is one shared
   browser — never run two browser-driving agents at once);
5. `code-review:code-review` on the diff, plus a `claude-security:claude-security` scan of the changes when the
   scope touches auth, orders, money, middleware or the request pipeline;
6. act on every verdict (below), re-run the gate if anything changed;
7. `graphify update .`, `node .claude/hooks/major-change-gate.js --mark`, stop what you started, delete screenshots.

The `Stop` hook classifies what changed since the last mark and, for a major change, records
`.claude/.state/pending.json` and tells the user once. A `UserPromptSubmit` hook then reminds you on each prompt until
`/post-change` marks it verified. Both are advisory and never block.

### CodeRabbit auto-delegation

When a user message contains CodeRabbit content (`@coderabbitai`, `coderabbit`, `Potential issue`,
`Refactor suggestion`, `Nitpick`, `Actionable comments posted`, `Outside diff range comments`,
`Summary by CodeRabbit`, a ` ```suggestion ` block, or a PR number with "fix/address the review comments"), delegate
without waiting for `/fix-coderabbit`: group comments by file, spawn one background `coderabbit-fixer` per file (all
in one message), forward later same-file comments with `SendMessage` only while that fixer is still running, announce
each dispatch in one line, and do not pre-categorize the comments yourself. A `UserPromptSubmit` hook injects a
reminder when the markers appear.

`.claude/settings.json` is shared by every developer (the hooks above and the plugins) and stays committed; it
holds no machine paths, and the graphify hooks skip when graphify is not installed. Personal overrides go in
`.claude/settings.local.json`, which is gitignored.

Agents added during a session are not registered until the next session; meanwhile spawn `general-purpose` with
"Read `.claude/agents/<name>.md` and act as that agent".

**Subagent model.** An agent file's `model:` wins. For a built-in agent (`general-purpose`, `Plan`, …) pass `model`
on the spawn:

- `sonnet` when the work is clear and needs little planning or thought: the task, the files and the done-check are
  already written down (a PR from its plan, a mechanical rename, a scripted check);
- `opus` when it has to design, choose between approaches, find an unknown cause, or decide something about auth,
  orders, money or a migration's shape.

Who implements a phase plan's PR (a `sonnet` implementer or the main agent), the brief and the review are
`CLAUDE.md` §17 "Orchestrator and implementers".

## 18. Long-running processes

- **Always background:** `./start.sh`, dev servers, `docker compose up` (or run it with `-d`; stop with
  `docker compose down`), `pnpm run db:start` / `db:reset`, `pnpm install`, builds, test runs
  that hit the database, and background agents. Quick commands (curl, git status/diff, a scoped grep) stay in the
  foreground.
- While anything runs, every turn shows:
  ```text
  ## In-flight
  | # | Kind | Started | Elapsed | Latest | Status |
  ```
  Status is 🟢 running · 🟡 waiting · ✅ done (shown once) · 🔴 errored. Omit the block when nothing runs, and it must
  be gone on the final turn.
- **Never pipe a long-running process** (dev servers, `start.sh`, `docker compose up`) through `head`, `grep -m` or
  anything else that exits early: when it exits, the pipe kills the server mid-session. Redirect to a log file in the
  scratchpad and filter that.
- **Probe before starting:** `curl -s -o /dev/null -w '%{http_code}'` on `http://localhost:8000/api/health`,
  `http://localhost:8001/health` (the worker), `http://localhost:5173`, `http://127.0.0.1:54321/rest/v1/` and, for compose, `http://localhost:8080/healthz`. Anything answering belongs to the user: use it, never
  restart it. `start.sh` kills whatever holds 8000/8001/5173, so never run it while the user's servers are up.
- **Clean up only what you started** (`TaskStop`), then check those ports answer `000`. Leave the user's servers
  alone. Never `kill` by port unless you have confirmed the process is yours and told the user.
- Delete every Playwright screenshot or trace you created before the final message (never anything under
  `client/public/` or tracked by git).
- **Stalled or errored agent:** run `bash .claude/scripts/extract-last-agent-state.sh <output_file> 6`, then finish its
  plan, re-spawn it with the extracted state, or show it to the user. Never let stalled work disappear silently. Never
  `Read` an agent's transcript file directly.

## 20. Knowledge graph (graphify)

This project has a knowledge graph at `graphify-out/` with god nodes, community structure, and cross-file
relationships.

- The graph is advisory. For a broad question (where is X, what depends on Y, what a change touches), start with
  `graphify query "<question>"` when `graphify-out/graph.json` exists, `graphify path "<A>" "<B>"` for relationships
  and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than
  `GRAPH_REPORT.md` or raw grep output. For a known file, symbol or line, grep or Read directly.
- `.claude/hooks/graphify-hint.js` (`PreToolUse` on `Bash|Grep` and `Read|Glob`) runs `graphify hook-guard`, which
  decides when a search or a source read could start from the graph, and replaces its "MANDATORY" wording with a
  one-line advisory tip. It never blocks a call; the agents' own "orient with graphify" steps are unchanged.
- If `graphify-out/wiki/index.md` exists, use it for broad navigation instead of raw source browsing.
- Read `graphify-out/GRAPH_REPORT.md` only for broad architecture review or when query/path/explain do not surface
  enough context.
- After modifying code, run `graphify update .` (AST-only, no API cost). The graph also refreshes automatically: the
  `Stop` hook runs `graphify update .` when source files are newer than the graph, and the git `post-commit` /
  `post-checkout` hooks (`graphify hook install`) refresh it on every commit and checkout.

## 21. Branches, PR size, versions and releases

**Branches.** Feature branches → PR into `dev` (`ci-ok` green before merging, enforced by the `ci-ok required`
ruleset on `main`, `dev` and each `feat/P<n>`, ADR-011; each green `dev` push that changes what staging runs (`scripts/ci/deploy-needed.sh`) deploys the AWS staging through `deploy-staging.yml` once `infra/terraform/envs/staging` is applied, `docs/DEPLOYMENT.md` "Staging deploys") → a release PR into `main`
(production, merged by the user) → a back-merge PR into `dev`. Hotfixes branch off `main` as `hotfix/*`, carry their
own intent, get their own release run and are back-merged the same way. Migrations are immutable once merged into
`dev`. Agents that compare against "the base" use the PR's base branch: `origin/dev` for features, `origin/main` for
hotfixes, `origin/feat/P<n>` for a phase's PRs.

**Merge method.** Every PR merges with a merge commit (`gh pr merge <n> --merge --delete-branch`), never a squash or
a rebase: the `Merge commits only` ruleset allows nothing else into `dev` and `feat/P<n>` (since 14 December 2026), and
the `Force push` ruleset nothing else into `main`. A squash rewrites the branch's commits, so a branch cut from an
unmerged PR conflicts with `dev` once that PR lands (#279 took 13 conflicted files after #274's squash), and a merged
branch never reads as merged (`git branch -d` refuses it). The merge commit carries the PR's title and body (repository
setting), so `git log --first-parent dev` reads one line per PR and `git bisect --first-parent` steps PR by PR; CI tests
only each PR's head, so a plain bisect may stop on a commit in between.

**Phase feature branches.** A phase may get its own feature branch `feat/P<n>`, cut from `dev` (P1 has one; one agent
builds its PRs in order). Its PRs come from `feat/p<n>-<NN>-<slug>` branches (git cannot hold
`feat/P1` and `feat/P1/…` side by side) and go into `feat/P<n>`, with the same size limit, CI (`ci.yml` and `security.yml`
match `feat/**` for PRs; `ci.yml` also runs on pushes to `feat/P<n>`) and CodeRabbit review (`.coderabbit.yaml`
matches `^feat/`). The `ci-ok required` ruleset covers every phase branch through the patterns `feat/P[0-9]` and
`feat/P[0-9][0-9]` (set 11 November 2026), which match `feat/P2` but never a work branch such as
`feat/p2-01-brands-stores` (a `feat/*` pattern would catch the work branches and refuse their pushes). Migrations
are immutable once merged into the phase branch. When the phase is done, `feat/P<n>` goes into `dev` as one PR, merged by the user.

**PR size (STRICTLY ENFORCED).** Keep every PR reviewable: at most **70 changed files or 5000 changed lines** against
its base (`node .claude/hooks/major-change-gate.js --status` prints both; `pnpm-lock.yaml`,
`server/src/types/database.ts` and docs, meaning every Markdown file, do not count; tests do), and one theme per PR. Plan a task that is bigger than that as steps, each its own PR. The
release PR (`release/*`, from `release.yml`) and a phase branch's PR into `dev` are exempt: each bundles work already
reviewed in its own PRs.

- When a branch reaches either limit, or its theme is done: finish and verify the change in hand (the §13 gate,
  `/post-change` for a major change), commit, push, open the PR into the base, and tell the user it is ready.
- Then follow "Who merges" below; when the row says the user merges, stop: start no other work and do not poll CI or
  the PR, the user says when it is merged or what to fix, and only then branch fresh off the updated base.
- `.claude/hooks/major-change-gate.js` reminds once per branch when it passes the limit (`--status` prints the size).

**Who merges.** One table decides it for every phase (the user, 21 November 2026; it replaces the per-phase
permissions given for P1, P2, P3, P5, P6 and P8). Change a row to change the rule. "Clear" means `ci-ok` is green and
CodeRabbit's threads are resolved or answered; when its review did not run, the wait in "CodeRabbit budget" comes
first.

| PR | Who merges | Notes |
| --- | --- | --- |
| A phase plan's work PR into its phase branch `feat/P<n>`, or into `dev` when the phase has no phase branch | the agent, once clear | with `--merge --delete-branch` (Merge method above), then the next PR without stopping |
| A money PR: it moves money or decides a refund (ledger, checkout, confirm, webhooks, refunds, cancellation, settlement, reconciliation, a provider adapter, payouts), or the plan's Merge column says "user" | the user | the agent opens it, reports and stops; when unsure whether it is a money PR, it is |
| A back-merge PR (`main` into `dev`) | the agent, once `ci-ok` is green | the agent opens it too while the release App is not set up |
| A phase branch into `dev` | the user | the agent opens it and stops |
| Any other PR into `dev` (not part of a phase plan) | the user | the agent opens it, reports and stops |
| Anything into `main` (a release PR, a hotfix) | the user | always; the agent may run `release.yml` and open the release PR, and never tags |
| A PR that changes this table | the user | |

**CodeRabbit budget.** The repository is public, so CodeRabbit reviews it on the free open-source plan: **1–10 PR
reviews an hour per PR author, rising with the repository's stars** (about 1 an hour while it has few), 25 chat
messages an hour, 100–300 files a review, all in rolling windows ([plans](https://docs.coderabbit.ai/management/plans),
[rate limits](https://docs.coderabbit.ai/management/rate-limits), checked 2026-11-03). Every PR one account opens
draws on the same allowance. A review is spent by opening a PR or marking a draft ready, by each `@coderabbitai review`
or `full review`, and by reopening a PR. `.coderabbit.yaml` turns off the review of later pushes and skips release and
back-merge PRs, so a push costs nothing.

- A `no-release` PR that changes only docs, plans or a one-line setting may carry `[skip review]` in its title, so the
  hour's single review is kept for a source PR (`.coderabbit.yaml` `ignore_title_keywords`). Never on a PR that touches
  source, a migration, a workflow, a hook or anything `.coderabbit.yaml` excludes from auto-approval.

**CodeRabbit approval.** `.coderabbit.yaml` also rates each PR's merge risk (`merge_risk_instructions`) and approves
it when its threads are resolved, its checks pass and the risk is `low` or below. A PR that touches a migration, a
workflow, the auth or rate-limit middleware, an agent safety hook (`.claude/hooks/`, `.claude/settings.json`,
`.codex/hooks.json`, `.codex/config.toml`, `scripts/codex/hooks.mjs`) or a CI security check
(`scripts/ci/check-dist-secrets*`, `scripts/ci/gitleaks-*`, `scripts/ci/check-migrations*`) is never auto-approved.
Approval needs the latest commit reviewed, so after fix pushes it waits for an `@coderabbitai review`. The approval
is a signal only: the ruleset requires `ci-ok`, not reviews, and the user still merges. The security-risk rating needs
CodeRabbit's Advanced plan, so no limit is set on it; `security_risk_instructions` are in place for when the plan
changes.

- Open a PR once, complete (the flow above). With several ready at once, open the first, open the rest as drafts
  (`gh pr create --draft`), and mark the next one ready (`gh pr ready <n>`) only when a review is free again: a posted
  review does not free one, time does. `@coderabbitai rate limit` on an open PR says when, without spending a review.
- After a `coderabbit-fixer` round, push once. Comment `@coderabbitai review` only when the round changed behaviour,
  not for nitpicks.
- A "rate limited" comment ("Review limit reached") means that review did not run: wait for the time it gives, then
  comment `@coderabbitai review` once. Never push again, or close and reopen, to trigger it. Stopping after opening a
  PR does not excuse this: read the PR's comments once a minute or two after opening it or marking it ready.
  `.claude/hooks/coderabbit-pr-reminder.js` (`PreToolUse` on `Bash`) prints these duties whenever a command runs
  `gh pr create` or `gh pr ready`, since this file does not load in a session that touched only `client/` or `server/`.
- Mention `@coderabbitai` only to ask it something: each mention spends a chat message.
- A phase branch's PR into `dev` bundles reviewed work: put `@coderabbitai ignore` in its description.

**Versions.** `client/package.json` and `server/package.json` keep independent semver lines (0.x until the pilot
launch). A change that touches `client/src`, `server/src`, `server/scripts`, `server/supabase/migrations`, a
`package.json` or a `pnpm-workspace.yaml` records its bump before it is finished:

```bash
pnpm run change --client minor --server patch "Store list and per-store menus behind the multi_store_ui flag."
```

| Package | major                                                                                                                                         | minor                                                                    | patch                                    |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------- |
| server  | a breaking contract change for the deployed client (a field removed or renamed, a changed meaning or error code); should not happen, given §2 | a new endpoint, field, error code, setting or migration adding behaviour | a fix, performance, refactor, logging    |
| client  | a removed route, or persisted storage (`khanha_cart`, `khanha_cache`) reset without a migration                                                       | a new user-visible feature or screen                                     | a fix, copy, style or performance change |

Docs-only, CI and tooling changes need no intent (label the PR `no-release`). The format is in `.changes/README.md`.
Three places enforce it: the `version-intent` CI job (`scripts/version/check.mjs`), the last step of `/post-change`,
and a one-time reminder from `.claude/hooks/major-change-gate.js`.

**Releases.** The bump happens only inside a release PR: `release.yml` → `prepare` (`workflow_dispatch`, `dry_run`
on by default) branches `release/<date>` off `dev`, runs `pnpm run release` (highest level per package; versions in
`package.json` only, as `pnpm-lock.yaml` does not record them; CHANGELOGs; intents deleted; `major` before 1.0.0 refused without
`--allow-major`), commits and opens the PR into `main`, then starts the staging journeys (`docs/TESTING.md` "Staging
journeys"), whose result is read before merging. The user merging it is the production approval. On the merge,
`tag-and-backmerge` tags `client-vX` / `server-vY` and opens the back-merge PR into `dev` (`no-release`). The
release PR merges into `main` with a merge commit, the only method the `Force push` ruleset allows there (ADR-011): a
squash left `main` without the release branch's history, so the back-merge kept the used intents on `dev` (#230, #238).
If one slips through anyway, the back-merge's `version-intent` check fails and `pnpm run release` refuses any intent
already in a CHANGELOG (`releasedIntents`, `scripts/version/lib.mjs`). Staging's
images are `dev-<sha7>`, built by `deploy-staging.yml` for the head of `dev`.
`package.json` keeps the last released version. The tags start `deploy-production.yml`, which deploys
only after the user approves it in the `production` Environment (`docs/DEPLOYMENT.md` "Production releases").
