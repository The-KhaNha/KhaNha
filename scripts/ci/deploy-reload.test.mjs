// scripts/ci/deploy-reload.sh with a fake `aws` first on the PATH and fake deploy and smoke scripts, so nothing reaches
// AWS; and the wiring around it. A parameter infra.yml applies reaches the containers only when the host renders its
// environment again (24 December 2026: #359's probes and staging's Razorpay settings waited for a release). The
// reload must run inside the deploy lock, never replace a pending deploy, and follow every apply.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('deploy-reload.sh', import.meta.url));
const workflows = fileURLToPath(new URL('../../.github/workflows/', import.meta.url));
const read = (name) => readFileSync(join(workflows, name), 'utf8');

const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

function run(parameter) {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-reload-'));
  const fakes = {
    aws:
      parameter === null
        ? `#!/bin/bash\necho "An error occurred (ParameterNotFound) when calling GetParameter" >&2; exit 254`
        : `#!/bin/bash\necho "${parameter}"`,
    host: `#!/bin/bash\necho "host args=[$*]" >> "$STATE/calls"`,
    smoke: `#!/bin/bash\necho "smoke $*" >> "$STATE/calls"`,
  };
  for (const [name, body] of Object.entries(fakes)) {
    writeFileSync(join(dir, name), body);
    chmodSync(join(dir, name), 0o755);
  }
  writeFileSync(join(dir, 'calls'), '');
  const r = spawnSync('bash', [script, 'https://staging.example', 'https://ref.supabase.co'], {
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      STATE: dir,
      RELEASE_PARAMETER: '/khanha/staging/release',
      DEPLOY_HOST_COMMAND: join(dir, 'host'),
      DEPLOY_SMOKE_COMMAND: join(dir, 'smoke'),
    },
  });
  return {
    status: r.status,
    out: r.stdout + r.stderr,
    calls: readFileSync(join(dir, 'calls'), 'utf8').trim(),
  };
}

test('reloads the recorded release with no tags, then smokes its commit', () => {
  const tag = `dev-${head.slice(0, 7)}`;
  const r = run(`${tag} ${tag}`);
  assert.equal(r.status, 0, r.out);
  assert.equal(
    r.calls,
    `host args=[]\nsmoke https://staging.example ${head} https://ref.supabase.co`,
  );
});

test("reads production's tags (<version>-<sha7>) the same way", () => {
  const r = run(`0.9.1-${head.slice(0, 7)} 0.10.1-${head.slice(0, 7)}`);
  assert.equal(r.status, 0, r.out);
  assert.match(r.calls, new RegExp(`smoke \\S+ ${head} `));
});

test('a host with no recorded release has nothing to reload', () => {
  const r = run(null);
  assert.equal(r.status, 0, r.out);
  assert.equal(r.calls, '');
});

// Workflows are Prettier-formatted YAML: jobs at 2 spaces, their keys at 4 (as in workflows.test.mjs).
function job(text, name) {
  const start = text.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, `no job ${name}`);
  const rest = text.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[\w-]+:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

for (const [workflow, group] of [
  ['deploy-staging.yml', 'deploy-staging'],
  ['deploy-production.yml', 'deploy-production'],
]) {
  test(`${workflow}: the reload shares the deploy lock, and no pending run replaces another`, () => {
    const text = read(workflow);
    for (const name of ['deploy', 'reload']) {
      const body = job(text, name);
      assert.match(
        body,
        new RegExp(`concurrency:\\n {6}group: ${group}\\n {6}queue: max\\n`),
        name,
      );
    }
    assert.match(job(text, 'reload'), /if: \$\{\{ inputs\.reload \}\}/);
    assert.match(job(text, 'reload'), /scripts\/ci\/deploy-reload\.sh/);
  });
}

test('infra.yml starts the reload after every apply, staging and production', () => {
  const text = read('infra.yml');
  for (const [name, workflow] of [
    ['apply-staging', 'deploy-staging.yml'],
    ['apply', 'deploy-production.yml'],
  ]) {
    const body = job(text, name);
    const apply = body.indexOf('terraform apply');
    const reload = body.indexOf(`gh workflow run ${workflow}`);
    assert.ok(apply !== -1 && reload > apply, `${name}: the reload follows the apply`);
    assert.match(body.slice(reload), /-f reload=true/);
    assert.doesNotMatch(
      body.slice(apply, reload),
      /\bif:/,
      `${name}: the reload runs after every apply`,
    );
    assert.match(body, /actions: write/);
  }
});

// Security scan 27 December 2026, F1: the staging apply waits for the user's approval now. An unapproved one must not
// queue a release's production apply behind it, and staging must not deploy past an infra run still waiting.
test("infra.yml queues dev's pushes apart from the production apply and the pull requests' plans", () => {
  const group = read('infra.yml').match(/concurrency:\n\s+group: (.+)\n/);
  assert.ok(group, 'a workflow-level concurrency group');
  assert.match(group[1], /refs\/heads\/dev/);
  assert.match(group[1], /'infra-staging'/);
  assert.match(group[1], /'infra-production'/);
});

test('deploy-staging waits for every unfinished dev infra run, and checks again for the commit it picks', () => {
  const text = read('deploy-staging.yml');
  for (const name of ['ci', 'deploy']) {
    const body = job(text, name);
    assert.match(body, /actions: read/, `${name}: may list runs`);
    assert.match(body, /gh run list [^\n]*--workflow infra\.yml --branch dev --event push/, name);
  }
});

test("a release's plan waits out a staging apply's lock, so the production apply is not skipped", () => {
  const timeout = read('infra.yml').match(/terraform plan [^\n]*-lock-timeout=(\d+)m/);
  assert.ok(timeout, 'the plan sets -lock-timeout');
  assert.ok(Number(timeout[1]) >= 20, `plan lock timeout ${timeout[1]}m`);
});
