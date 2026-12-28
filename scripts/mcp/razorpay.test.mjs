// scripts/mcp/razorpay.sh with a fake docker and a fake aws (never the real one: it would read staging's secret): it
// refuses anything but a test key, from server/.env or staging's app secret, and the secret reaches the container by
// name only, never as an argument (other processes can read arguments).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./razorpay.sh', import.meta.url));
const SECRET = 'not-a-real-secret';

// `stagingSecret`: the JSON the fake aws prints for khanha/staging/app; undefined, the read fails (no credentials).
function run(envFile, stagingSecret) {
  const dir = mkdtempSync(join(tmpdir(), 'razorpay-mcp-'));
  writeFileSync(join(dir, '.env'), envFile);
  writeFileSync(
    join(dir, 'docker'),
    `#!/bin/sh\necho "$@" > "$STATE/args"\necho "$RAZORPAY_KEY_SECRET" > "$STATE/secret"\necho "$RAZORPAY_KEY_ID" > "$STATE/id"\n`,
  );
  if (stagingSecret !== undefined) writeFileSync(join(dir, 'staging.json'), stagingSecret);
  writeFileSync(
    join(dir, 'aws'),
    `#!/bin/sh\necho "$@" > "$STATE/aws"\n[ -f "$STATE/staging.json" ] || exit 255\ncat "$STATE/staging.json"\n`,
  );
  chmodSync(join(dir, 'docker'), 0o755);
  chmodSync(join(dir, 'aws'), 0o755);
  const result = spawnSync('bash', [script], {
    encoding: 'utf8',
    env: { PATH: `${dir}:${process.env.PATH}`, STATE: dir, RAZORPAY_ENV_FILE: join(dir, '.env') },
  });
  const read = (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '');
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    args: read('args'),
    secret: read('secret'),
    id: read('id').trim(),
    aws: read('aws'),
  };
}

test('starts the pinned image with a test key, the secret passed by name only', () => {
  const { status, args, secret, output } = run(
    `RAZORPAY_KEY_ID=rzp_test_x\nRAZORPAY_KEY_SECRET=${SECRET}\n`,
  );
  assert.equal(status, 0, output);
  assert.match(
    args,
    /^run --rm -i -e RAZORPAY_KEY_ID -e RAZORPAY_KEY_SECRET razorpay\/mcp:[0-9a-f]{40}$/m,
  );
  assert.equal(args.includes(SECRET), false);
  assert.equal(secret.trim(), SECRET);
});

test('refuses a live key, and missing keys, before docker runs', () => {
  for (const env of [
    `RAZORPAY_KEY_ID=rzp_live_x\nRAZORPAY_KEY_SECRET=${SECRET}\n`,
    'RAZORPAY_KEY_ID=rzp_test_x\n',
  ]) {
    const { status, args, output } = run(env);
    assert.notEqual(status, 0);
    assert.equal(args, '');
    assert.equal(output.includes(SECRET), false);
  }
});

test("with no keys in server/.env, takes both from staging's app secret, never production's", () => {
  const staging = JSON.stringify({
    RAZORPAY_KEY_ID: 'rzp_test_staging',
    RAZORPAY_KEY_SECRET: SECRET,
  });
  for (const env of ['', 'RAZORPAY_KEY_ID=rzp_test_local\n']) {
    const { status, args, secret, id, aws, output } = run(env, staging);
    assert.equal(status, 0, output);
    assert.match(aws, /--secret-id khanha\/staging\/app /);
    // Never the .env's id with the secret's key.
    assert.equal(id, 'rzp_test_staging');
    assert.equal(secret.trim(), SECRET);
    assert.equal(args.includes(SECRET), false);
  }
});

test('refuses a live key in the staging secret, and a failed read, before docker runs', () => {
  for (const staging of [
    JSON.stringify({ RAZORPAY_KEY_ID: 'rzp_live_x', RAZORPAY_KEY_SECRET: SECRET }),
    'not json',
    undefined,
  ]) {
    const { status, args, output } = run('', staging);
    assert.notEqual(status, 0);
    assert.equal(args, '');
    assert.equal(output.includes(SECRET), false);
  }
});
