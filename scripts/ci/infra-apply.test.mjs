// scripts/ci/infra-apply.sh with a fake `terraform` first on the PATH and a fake reload, so nothing reaches AWS. The
// fake's `show -json` prints PLAN. What matters: a change the host reads reloads it, after the apply and only then.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('infra-apply.sh', import.meta.url));

const fakeTerraform = `#!/bin/bash
echo "terraform $1" >> "$STATE/calls"
case "$1" in
  plan) ;;
  show) cat "$STATE/plan.json" ;;
  apply) [ -z "$APPLY_FAILS" ] || exit 1 ;;
  *) echo "unexpected terraform $*" >&2; exit 2 ;;
esac`;

const fakeReload = `#!/bin/bash
echo reload >> "$STATE/calls"`;

const change = (address, actions = ['update']) => ({ address, change: { actions } });

function run(changes, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'infra-apply-'));
  writeFileSync(join(dir, 'terraform'), fakeTerraform);
  writeFileSync(join(dir, 'reload'), fakeReload);
  chmodSync(join(dir, 'terraform'), 0o755);
  chmodSync(join(dir, 'reload'), 0o755);
  writeFileSync(join(dir, 'plan.json'), JSON.stringify({ resource_changes: changes }));
  const r = spawnSync('bash', [script], {
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      STATE: dir,
      INFRA_RELOAD_COMMAND: join(dir, 'reload'),
      ...env,
    },
  });
  return {
    status: r.status,
    out: r.stdout + r.stderr,
    calls: readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n'),
  };
}

test('a new or changed parameter reloads the host, after the apply', () => {
  const r = run([change('module.secrets.aws_ssm_parameter.this["PAYMENT_PROVIDER"]', ['create'])]);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.calls, ['terraform plan', 'terraform show', 'terraform apply', 'reload']);
});

test('a changed deploy document (a file in infra/host) reloads the host', () => {
  const r = run([change('module.compute.aws_ssm_document.deploy')]);
  assert.equal(r.status, 0, r.out);
  assert.equal(r.calls.at(-1), 'reload');
});

test('a change the host does not read leaves it alone', () => {
  const r = run([
    change('aws_route53_record.apex_txt', ['create']),
    change('module.secrets.aws_ssm_parameter.this["APP_ENV"]', ['no-op']),
    change('module.secrets.aws_secretsmanager_secret.this'),
  ]);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.calls, ['terraform plan', 'terraform show', 'terraform apply']);
});

test('a failed apply never reloads', () => {
  const r = run([change('module.compute.aws_ssm_document.deploy')], { APPLY_FAILS: '1' });
  assert.notEqual(r.status, 0);
  assert.ok(!r.calls.includes('reload'), r.calls.join());
});
