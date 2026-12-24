// scripts/mcp/razorpay.sh with a fake docker: it refuses anything but a test key, and the secret reaches the container
// by name only, never as an argument (other processes can read arguments).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./razorpay.sh', import.meta.url));
const SECRET = 'not-a-real-secret';

function run(envFile) {
  const dir = mkdtempSync(join(tmpdir(), 'razorpay-mcp-'));
  writeFileSync(join(dir, '.env'), envFile);
  writeFileSync(
    join(dir, 'docker'),
    `#!/bin/sh\necho "$@" > "$STATE/args"\necho "$RAZORPAY_KEY_SECRET" > "$STATE/secret"\n`,
  );
  chmodSync(join(dir, 'docker'), 0o755);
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
