import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

// The repository is public and its AWS roles trust GitHub Environments (P8, infra/terraform/bootstrap). This guard
// keeps a future workflow from handing a role to code nobody approved: a job that can mint a cloud token
// (`id-token: write`) must name an Environment, never run on `pull_request_target`, never check out a pull request's
// head, and only a read-only Environment may run on a pull request at all.
const READ_ONLY_ENVIRONMENTS = new Set(['infra-plan']);

// Workflows are Prettier-formatted YAML, so a line reader is enough (as in ci-ok.test.mjs): top-level keys at column
// 0, jobs at 2 spaces, job keys at 4.
function blockAfter(lines, index, indent) {
  const body = [];
  for (const line of lines.slice(index + 1)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (line.search(/\S/) < indent) break;
    body.push(line);
  }
  return body;
}

function triggersOf(lines) {
  const i = lines.findIndex((l) => /^(on|'on'|"on"):/.test(l));
  if (i === -1) return [];
  const inline = lines[i].replace(/^[^:]+:\s*/, '').trim();
  if (inline)
    return inline
      .replace(/[[\]]/g, '')
      .split(',')
      .map((t) => t.trim());
  return blockAfter(lines, i, 2)
    .filter((l) => /^ {2}[\w-]+:/.test(l))
    .map((l) => l.trim().replace(/:.*/, ''));
}

const grantsIdToken = (text) => /id-token:\s*write|permissions:\s*write-all/.test(text);

export function checkWorkflow(text) {
  const lines = text.split('\n');
  const triggers = triggersOf(lines);
  const top = lines.findIndex((l) => /^permissions:/.test(l));
  const workflowIdToken =
    top !== -1 && grantsIdToken([lines[top], ...blockAfter(lines, top, 2)].join('\n'));

  const jobsAt = lines.findIndex((l) => /^jobs:/.test(l));
  const problems = [];
  // This repository's Actions never start a pull_request_target run (every pr-assign run was a startup_failure,
  // 24 December 2026); pull_request gives a branch of the repository a writing token anyway.
  // Any uncommented mention, so no YAML spelling slips by (an inline comment, quotes, a list, a quoted key).
  if (/^[^#\n]*\bpull_request_target\b/m.test(text))
    problems.push('starts on pull_request_target, which never starts here: use pull_request');
  if (jobsAt === -1) return problems;

  let name = null;
  let body = [];
  const jobs = [];
  for (const line of lines.slice(jobsAt + 1)) {
    if (/^\S/.test(line)) break;
    const start = line.match(/^ {2}([\w-]+):\s*$/);
    if (start) {
      if (name) jobs.push([name, body]);
      name = start[1];
      body = [];
    } else if (name) body.push(line);
  }
  if (name) jobs.push([name, body]);

  for (const [job, jobLines] of jobs) {
    const jobText = jobLines.join('\n');
    const ownPermissions = jobLines.some((l) => /^ {4}permissions:/.test(l));
    const idToken = ownPermissions ? grantsIdToken(jobText) : workflowIdToken;
    if (!idToken) continue;

    const envLine = jobLines.findIndex((l) => /^ {4}environment:/.test(l));
    let environment = null;
    if (envLine !== -1) {
      const inline = jobLines[envLine].replace(/^ {4}environment:\s*/, '').trim();
      const named = blockAfter(jobLines, envLine, 6).find((l) => /^ {6}name:/.test(l));
      environment = inline || named?.replace(/^ {6}name:\s*/, '').trim() || null;
    }
    const ifLine = jobLines.findIndex((l) => /^ {4}if:/.test(l));
    const condition =
      ifLine === -1
        ? ''
        : [jobLines[ifLine], ...blockAfter(jobLines, ifLine, 6)].join(' ').replace(/\s+/g, ' ');

    if (!environment) problems.push(`${job}: asks for id-token: write without an environment`);
    if (triggers.includes('pull_request_target'))
      problems.push(`${job}: can mint a cloud token in a pull_request_target workflow`);
    if (/github\.event\.pull_request\.head\.(sha|ref)|github\.head_ref/.test(jobText))
      problems.push(`${job}: checks out a pull request's head with a cloud token`);
    // Fail closed: only a plain non-PR event comparison with no `||` and no mention of
    // pull_request counts as excluding pull requests.
    const onlyNonPrEvents =
      /github\.event_name\s*==\s*'(?!pull_request)/.test(condition) &&
      !condition.includes('||') &&
      !condition.includes('pull_request');
    if (
      environment &&
      !READ_ONLY_ENVIRONMENTS.has(environment) &&
      triggers.includes('pull_request') &&
      !onlyNonPrEvents
    )
      problems.push(`${job}: environment ${environment} can run on a pull request`);
  }
  return problems;
}

const dir = new URL('../../.github/workflows/', import.meta.url);

test('every workflow keeps cloud tokens behind an approved Environment', () => {
  for (const file of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))) {
    assert.deepEqual(checkWorkflow(readFileSync(new URL(file, dir), 'utf8')), [], file);
  }
});

const job = (lines) => `on:\n  pull_request:\n  push:\njobs:\n  deploy:\n${lines}\n`;

test('the guard accepts a read-only plan on pull requests and a guarded apply', () => {
  const plan = job('    environment: infra-plan\n    permissions:\n      id-token: write');
  const apply = job(
    "    if: github.event_name == 'push'\n    environment: production-infra\n    permissions:\n      id-token: write",
  );
  assert.deepEqual(checkWorkflow(plan), []);
  assert.deepEqual(checkWorkflow(apply), []);
});

test('the guard refuses an apply condition that can still run on a pull request', () => {
  for (const cond of [
    "github.event_name == 'push' || github.event_name == 'pull_request'",
    "github.event_name != 'pull_request' || always()",
  ]) {
    const text = job(
      `    if: ${cond}\n    environment: production-infra\n    permissions:\n      id-token: write`,
    );
    assert.match(checkWorkflow(text).join(), /can run on a pull request/, cond);
  }
});

test('the guard refuses a token without an environment', () => {
  assert.match(
    checkWorkflow(job('    permissions:\n      id-token: write')).join(),
    /without an environment/,
  );
});

test('the guard refuses a token granted at the workflow level to a job with no environment', () => {
  const text =
    'on: push\npermissions:\n  id-token: write\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n';
  assert.match(checkWorkflow(text).join(), /without an environment/);
});

test('the guard refuses pull_request_target', () => {
  const text = job('    environment: infra-plan\n    permissions:\n      id-token: write').replace(
    '  pull_request:',
    '  pull_request_target:',
  );
  assert.match(checkWorkflow(text).join(), /pull_request_target/);
});

test('the guard refuses pull_request_target in any workflow, a token or not', () => {
  const body = 'jobs:\n  assign:\n    runs-on: ubuntu-latest\n';
  for (const on of [
    'on:\n  pull_request_target:\n',
    'on: pull_request_target # assign\n',
    "on: 'pull_request_target'\n",
    'on: [push, pull_request_target]\n',
    'on:\n  - push\n  - pull_request_target\n',
    'on:\n  "pull_request_target":\n',
  ])
    assert.match(checkWorkflow(on + body).join(), /never starts here/, on);
  assert.deepEqual(checkWorkflow('# not pull_request_target\non: push\n' + body), []);
});

test("the guard refuses checking out a pull request's head", () => {
  const text = job(
    '    environment: infra-plan\n    permissions:\n      id-token: write\n    steps:\n      - uses: actions/checkout@x\n        with:\n          ref: ${{ github.event.pull_request.head.sha }}',
  );
  assert.match(checkWorkflow(text).join(), /pull request's head/);
});

test('the guard refuses an approving environment reachable from a pull request', () => {
  const text = job('    environment: production\n    permissions:\n      id-token: write');
  assert.match(checkWorkflow(text).join(), /environment production can run on a pull request/);
});

// Production deploys (P8 PR 07): every job that can reach AWS waits for the user's approval, a dev commit deploys
// only while production is dark, and one deploy never cancels another half-way through.
test('deploy-production keeps its rules', () => {
  const text = readFileSync(new URL('deploy-production.yml', dir), 'utf8');
  const jobs = text
    .slice(text.indexOf('\njobs:\n'))
    .split(/\n(?= {2}[\w-]+:\n)/)
    .slice(1);
  const minting = jobs.filter((body) => grantsIdToken(body));
  assert.ok(minting.length > 0, 'a deploy job mints a token');
  for (const body of minting)
    assert.match(body, /^ {4}environment: production$/m, body.split('\n')[0]);
  assert.match(
    text,
    /merge-base --is-ancestor "\$commit" origin\/main/,
    'a release must be on main',
  );
  assert.match(
    text,
    /\[ "\$DARK" = true \] && git merge-base --is-ancestor "\$commit" origin\/dev/,
    'a rehearsal needs PRODUCTION_DARK',
  );
  assert.match(text, /DARK: \$\{\{ vars\.PRODUCTION_DARK \}\}/);
  // On the deploy job: at the workflow level a queued tag run could replace the one the duplicate check keeps.
  assert.doesNotMatch(text, /^concurrency:/m, 'no workflow-level concurrency');
  const deployJob = minting.find((body) => /^deploy:/.test(body.trimStart())) ?? '';
  const concurrency = deployJob.match(/^ {4}concurrency:\n((?: {6}.*\n)+)/m)?.[1] ?? '';
  assert.match(concurrency, /cancel-in-progress: false/);
  assert.match(concurrency, /group: deploy-production\n/, 'one group for every production deploy');
  // Inside that lock, a tag run older than the recorded release stops (builds finish in any order).
  assert.match(
    deployJob,
    /\[ "\$EVENT" = push \][\s\S]*merge-base --is-ancestor "\$COMMIT" "\$recorded"/,
  );

  // Migrations ship with the deploy (the user, 21 November 2026): behind the approval, before the code, with
  // credentials checked before anything is pushed and held by that one job alone.
  const migrating = jobs.filter((body) => /deploy-migrate\.sh "\$/.test(body));
  assert.equal(migrating.length, 1, 'one job migrates');
  const [deploy] = migrating;
  assert.match(
    deploy,
    /^ {4}environment: production$/m,
    'the migrating job waits for the approval',
  );
  const at = (re) => deploy.search(re);
  assert.ok(
    at(/name: Deploy to the host/) > at(/deploy-migrate\.sh "\$/),
    'migrations before code',
  );
  assert.ok(at(/deploy-migrate\.sh --check/) !== -1, 'the credentials are checked');
  assert.ok(at(/deploy-migrate\.sh --check/) < at(/push: true/), 'before any image is pushed');
  const secret = /secrets\.SUPABASE_(ACCESS_TOKEN|DB_PASSWORD)/;
  for (const body of jobs.filter((b) => b !== deploy))
    assert.doesNotMatch(body, secret, `${body.split('\n')[0]} holds no Supabase secret`);
  // deploy-staging.yml reads the same names from the staging Environment (its own test pins that).
  for (const file of readdirSync(dir).filter(
    (f) => /\.ya?ml$/.test(f) && !['deploy-production.yml', 'deploy-staging.yml'].includes(f),
  ))
    assert.doesNotMatch(readFileSync(new URL(file, dir), 'utf8'), secret, file);
});

// create-github-app-token v3 deprecates `app-id` for `client-id` (the RELEASE_APP_ID secret holds the Client ID); a
// deprecated input stops working on the action's next major, mid-release.
test('no workflow passes the deprecated app-id to create-github-app-token', () => {
  const hits = readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .filter((f) => /^\s*app-id:/m.test(readFileSync(new URL(f, dir), 'utf8')));
  assert.deepEqual(hits, [], 'use client-id:');
});

// Staging deploys every green dev push with no reviewer (P8, "Later: staging on AWS"), so its rules are pinned: the
// waiting job holds no credentials, one lock with no cancellation, the head of dev read inside it and deployed only
// when its ci-ok is green, and the staging host and document, never production's.
test('deploy-staging keeps its rules', () => {
  const text = readFileSync(new URL('deploy-staging.yml', dir), 'utf8');
  const jobs = text
    .slice(text.indexOf('\njobs:\n'))
    .split(/\n(?= {2}[\w-]+:\n)/)
    .slice(1);
  const ci = jobs.find((body) => /^ci:/.test(body.trimStart())) ?? '';
  const deploy = jobs.find((body) => /^deploy:/.test(body.trimStart())) ?? '';
  assert.ok(!grantsIdToken(ci), 'the waiting job mints no token');
  assert.match(deploy, /^ {4}needs: ci$/m);
  assert.match(
    deploy,
    /^ {4}if: needs\.ci\.outputs\.needed == 'true'$/m,
    'a no-op push asks for no approval',
  );
  assert.ok(
    ci.indexOf('deploy-needed.sh') > 0 &&
      ci.indexOf('deploy-needed.sh') < ci.indexOf('Wait for ci-ok'),
    'decided before the wait, by the tested script',
  );
  assert.match(deploy, /^ {4}environment: staging$/m);
  assert.doesNotMatch(text, /^concurrency:/m, 'no workflow-level concurrency');
  const concurrency = deploy.match(/^ {4}concurrency:\n((?: {6}.*\n)+)/m)?.[1] ?? '';
  assert.match(concurrency, /group: deploy-staging\n/);
  assert.match(concurrency, /cancel-in-progress: false/);
  assert.match(deploy, /^ {10}ref: dev$/m, 'deploys the head of dev');
  const at = (re) => deploy.search(re);
  assert.ok(at(/check_name=ci-ok/) > 0, "reads the head's ci-ok");
  assert.ok(at(/check_name=ci-ok/) < at(/configure-aws-credentials/), 'before any credentials');
  assert.ok(
    at(/deploy-migrate\.sh "\$PROJECT_REF"/) < at(/deploy-host\.sh "\$TAG"/),
    'migrations before code',
  );
  assert.match(deploy, /DEPLOY_ENV: staging\n/);
  assert.match(deploy, /DEPLOY_DOCUMENT: khanha-staging-deploy\n/);
  assert.match(deploy, /RELEASE_PARAMETER: \/khanha\/staging\/release\n/);
  assert.doesNotMatch(deploy, /khanha\/(web|server)|\/khanha\/production|PRODUCTION_REF/);
  assert.doesNotMatch(ci, /secrets\./, 'the waiting job reads no secret');
  const browser = jobs.find((body) => /^browser:/.test(body.trimStart())) ?? '';
  assert.ok(!grantsIdToken(browser), 'the browser smoke mints no cloud token');
  assert.doesNotMatch(browser, /secrets\.SUPABASE_/, 'the browser smoke holds no Supabase secret');
});

// The way-back rehearsal (P8): only a manual run fails on purpose, and a rehearsal never becomes staging's release.
test('deploy-staging rehearses the way back only on request, and never records it', () => {
  const text = readFileSync(new URL('deploy-staging.yml', dir), 'utf8');
  assert.match(text, /^ {8}options: \[none, api-fails, smoke-fails\]$/m);
  assert.match(text, /^ {8}default: none$/m);
  assert.match(
    text,
    /^ {6}REHEARSE: \$\{\{ inputs\.rehearse \|\| 'none' \}\}$/m,
    'a push is never a rehearsal',
  );
  const step = (name) => text.match(new RegExp(`- name: ${name}\\n((?: {8}.*\\n)+)`))?.[1] ?? '';
  assert.match(
    step('Record the release'),
    /if: .*env\.REHEARSE == 'none'/,
    'a rehearsal records nothing',
  );
  assert.match(
    step('Put the last release back'),
    /if: failure\(\)/,
    'the undo still follows the failure',
  );
  assert.match(
    step("The candidate's server tag"),
    /rehearse-\$GITHUB_RUN_ID-api-fails/,
    'a tag of its own',
  );
  assert.match(step('Deploy to the host'), /deploy-host\.sh "\$TAG" "\$SERVER_TAG"/);
  assert.match(
    step("The rehearsal's result"),
    /\[ "\$now" = "\$PREVIOUS" \]/,
    'the parameter is checked',
  );
});

test("ci's Chromium install skips apt (the runner image has its libraries)", () => {
  const text = readFileSync(new URL('ci.yml', dir), 'utf8');
  assert.match(text, /^ {6}- run: pnpm exec playwright install chromium$/m);
  assert.doesNotMatch(text, /playwright install --with-deps/);
});

// A branch cut before pr-assign listened to pull_request never runs it (#367, 24 December 2026): the scheduled sweep,
// which runs from the default branch, assigns those PRs, with the same rule (a person's PR, not a fork's).
test('pr-assign sweeps unassigned PRs on a schedule, skipping forks and bots', () => {
  const text = readFileSync(
    new URL('../../.github/workflows/pr-assign.yml', import.meta.url),
    'utf8',
  );
  assert.match(text, /^ {2}schedule:\n {4}- cron: '[^']+'/m);
  assert.match(text, /^ {2}sweep:/m);
  assert.match(text, /isCrossRepository == false/);
  assert.match(text, /author\.is_bot == false/);
  assert.match(text, /assignees == \[\]/);
  // A failed `gh pr list` must fail the step, not leave the loop empty and green (review of PR 368).
  assert.match(text, /set -euo pipefail/);
});

// The journeys place real orders: their URL guard must pass staging's hosts and nothing else.
test('staging-journeys refuses a URL that is not staging', () => {
  const text = readFileSync(new URL('staging-journeys.yml', dir), 'utf8');
  const pattern = text.match(/\[\[ "\$JOURNEY_BASE_URL" =~ (\S+) \]\]/)?.[1];
  assert.ok(pattern, 'the guard step');
  const allowed = new RegExp(pattern);
  for (const url of ['https://staging.khanha.in', 'https://staff.staging.khanha.in/'])
    assert.ok(allowed.test(url), url);
  for (const url of [
    'https://khanha.in',
    'https://staff.khanha.in',
    'https://staging.khanha.in.evil.example',
    'https://evilstaging.khanha.in',
    'https://khanha.in/?https://staging.khanha.in',
  ])
    assert.ok(!allowed.test(url), url);
});

// The journeys are a release gate, not a timer: release.yml starts them, and no job may run past 15 minutes.
test('staging-journeys runs per release, every job within 15 minutes', () => {
  const text = readFileSync(new URL('staging-journeys.yml', dir), 'utf8');
  assert.doesNotMatch(text, /^\s*schedule:/m);
  const jobs = text.split(/^jobs:\n/m)[1].split(/^(?= {2}[\w-]+:$)/m);
  const named = jobs.filter((job) => /^ {2}[\w-]+:\n/.test(job));
  assert.ok(named.length > 0);
  for (const job of named) {
    const minutes = Number(job.match(/^ {4}timeout-minutes: (\d+)$/m)?.[1]);
    assert.ok(minutes <= 15, job.split('\n')[0]);
  }
  const release = readFileSync(new URL('release.yml', dir), 'utf8');
  assert.match(release, /gh workflow run staging-journeys\.yml --ref dev -f sha="\$SHA" -f pr=/);
});

// A pass has to be about the release: its commit on staging, and reported on its own PR.
test('staging-journeys tests and reports the release that started it', () => {
  const release = readFileSync(new URL('release.yml', dir), 'utf8');
  const wait = release.indexOf('scripts/ci/staging-serves.sh');
  assert.ok(wait > 0 && wait < release.indexOf('gh workflow run staging-journeys.yml'));
  const text = readFileSync(new URL('staging-journeys.yml', dir), 'utf8');
  assert.match(text, /scripts\/ci\/staging-serves\.sh "\$JOURNEY_BASE_URL" "\$SHA"/);
  assert.match(text, /needs\.candidate\.result == 'success'/);
  assert.match(text, /PR: \$\{\{ inputs\.pr \}\}/);
  assert.doesNotMatch(text, /gh pr list/);
});

// Playwright's file arguments are regular expressions over the path: `order.spec` also ran preorder.spec.ts.
test('staging-journeys file filters each match one spec', () => {
  const text = readFileSync(new URL('staging-journeys.yml', dir), 'utf8');
  const specs = readdirSync(new URL('../../client/e2e-journeys/', import.meta.url))
    .filter((name) => name.endsWith('.spec.ts'))
    .map((name) => `/client/e2e-journeys/${name}`);
  const filters = [...text.matchAll(/^\s*(?:specs|SPECS): (--.*)$/gm)]
    .flatMap((m) => m[1].split(' '))
    .filter((arg) => !arg.startsWith('-'));
  assert.ok(filters.length > 0);
  for (const filter of filters)
    assert.equal(specs.filter((path) => new RegExp(filter).test(path)).length, 1, filter);
});
