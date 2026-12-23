// compose.yaml (local) and infra/host/compose.prod.yml (the AWS host) must agree on each service's command and health
// check and on where web reaches the API (P8 PR 04), or production runs something no local stack or CI ever ran.
// Both files are resolved by `docker compose config`, so anchors and merges count exactly as compose reads them.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('../..', import.meta.url));
// Outside CI a machine without the Docker Compose CLI skips this file; in CI (GitHub sets CI=true) a missing CLI fails.
const hasCompose = spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' }).status === 0;
const skip = !hasCompose && !process.env.CI ? 'docker compose not installed; CI runs this' : false;

function services(file) {
  assert.ok(hasCompose, 'the Docker Compose CLI is required in CI');
  const envDir = mkdtempSync(join(tmpdir(), 'compose-parity-'));
  for (const f of ['params.env', 'secret.env', 'api.env']) writeFileSync(join(envDir, f), '');
  const json = execFileSync(
    'docker',
    ['compose', '-f', join(root, file), 'config', '--format', 'json'],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        API_ENV_FILE: join(envDir, 'api.env'),
        ENV_DIR: envDir,
        IMAGE_PREFIX: 'registry.example/khanha',
        WEB_TAG: 'web',
        SERVER_TAG: 'server',
        LOG_GROUP_PREFIX: '/khanha/production',
      },
    },
  );
  return JSON.parse(json).services;
}

const load = () => ({
  local: services('compose.yaml'),
  prod: services('infra/host/compose.prod.yml'),
});

/** The host's services: each needs its command and health check to match, and a log group Terraform creates. */
const HOST_SERVICES = ['api', 'web', 'worker', 'reconciler'];

// A process left out of compose.prod.yml never runs in staging or production (the reconciler was, at first).
test('the host runs every server process compose.yaml runs', { skip }, () => {
  const { local, prod } = load();
  const processes = Object.entries(local)
    .filter(([, service]) => service.command?.some((arg) => /^dist\/src\/.+\.js$/.test(arg)))
    .map(([name]) => name);
  assert.ok(processes.length > 0);
  for (const name of processes) {
    assert.ok(prod[name], `compose.prod.yml has no ${name} service`);
    assert.ok(HOST_SERVICES.includes(name), `${name} is missing from HOST_SERVICES`);
  }
});

for (const name of HOST_SERVICES) {
  test(`${name}: same command and health check`, { skip }, () => {
    const { local, prod } = load();
    assert.ok(prod[name], `compose.prod.yml has no ${name} service`);
    assert.deepEqual(prod[name].command, local[name].command);
    assert.deepEqual(prod[name].healthcheck?.test, local[name].healthcheck?.test);
  });
}

test('web reaches the API at the same address', { skip }, () => {
  const { local, prod } = load();
  assert.equal(prod.web.environment.API_UPSTREAM, local.web.environment.API_UPSTREAM);
});

// Terraform creates exactly these groups (infra/terraform/modules/observability, local.services) and the host role
// may create none: a service logging anywhere else would fail to start on the host.
test('each production service ships its log to its own group, without blocking', { skip }, () => {
  const { prod } = load();
  for (const name of HOST_SERVICES) {
    assert.equal(prod[name].logging?.driver, 'awslogs', name);
    assert.equal(prod[name].logging.options['awslogs-group'], `/khanha/production/${name}`, name);
    assert.equal(prod[name].logging.options.mode, 'non-blocking', name);
  }
});

// Docker's awslogs driver refuses to start a container whose group does not exist, and the host role creates none:
// both roots must create a group for every host service.
test('Terraform creates a log group for every host service, in both environments', () => {
  const lists = {
    production: /services\s*=\s*toset\(\[([^\]]*)\]\)/.exec(
      readFileSync(join(root, 'infra/terraform/modules/observability/main.tf'), 'utf8'),
    ),
    staging:
      /resource "aws_cloudwatch_log_group" "service" \{\s*for_each\s*=\s*toset\(\[([^\]]*)\]\)/.exec(
        readFileSync(join(root, 'infra/terraform/envs/staging/main.tf'), 'utf8'),
      ),
  };
  for (const [env, match] of Object.entries(lists)) {
    assert.ok(match, `${env}: no log group list found`);
    const groups = [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
    assert.deepEqual(groups, [...HOST_SERVICES].sort(), env);
  }
});

// Every process that runs the job runner (startJobProcess) logs its dead letters to its own group: each group needs a
// metric filter into DeadLetters, or a dead letter there never reaches the alarm (the reconciler's did not; #333 review).
test('the DeadLetters alarm hears every process that runs jobs', () => {
  const runners = readdirSync(join(root, 'server/src'))
    .filter((f) => /\.ts$/.test(f))
    .filter((f) => /\bstartJobProcess\(/.test(readFileSync(join(root, 'server/src', f), 'utf8')))
    .map((f) => f.replace(/\.ts$/, ''))
    .sort();
  assert.deepEqual(runners, ['reconciler', 'worker']);
  const tf = readFileSync(join(root, 'infra/terraform/modules/observability/main.tf'), 'utf8');
  // One chunk per metric filter, up to the next resource: HCL nests blocks and puts braces inside strings.
  const heard = tf
    .split(/^resource /m)
    .filter((block) => block.startsWith('"aws_cloudwatch_log_metric_filter"'))
    .filter(
      (block) => block.includes('dead_letter_message') && /name\s*=\s*"DeadLetters"/.test(block),
    )
    .map((block) => /aws_cloudwatch_log_group\.service\["([^"]+)"\]/.exec(block)?.[1])
    .sort();
  assert.deepEqual(heard, runners);
});
