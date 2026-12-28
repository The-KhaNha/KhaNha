// scripts/mcp/razorpay.sh, copied into a scratch repo layout with a fake docker: it refuses anything but a test key,
// takes both keys from server/.env or else server/.env.staging (never one from each), and the secret reaches the
// container by name only, never as an argument (other processes can read arguments).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./razorpay.sh', import.meta.url));
const SECRET = 'not-a-real-secret';

// `staging`: server/.env.staging's contents; undefined, the file does not exist.
function run(env, staging) {
  const dir = mkdtempSync(join(tmpdir(), 'razorpay-mcp-'));
  mkdirSync(join(dir, 'scripts/mcp'), { recursive: true });
  mkdirSync(join(dir, 'server'));
  copyFileSync(script, join(dir, 'scripts/mcp/razorpay.sh'));
  writeFileSync(join(dir, 'server/.env'), env);
  if (staging !== undefined) writeFileSync(join(dir, 'server/.env.staging'), staging);
  writeFileSync(
    join(dir, 'docker'),
    `#!/bin/sh\necho "$@" > "$STATE/args"\necho "$RAZORPAY_KEY_SECRET" > "$STATE/secret"\necho "$RAZORPAY_KEY_ID" > "$STATE/id"\n`,
  );
  chmodSync(join(dir, 'docker'), 0o755);
  const result = spawnSync('bash', [join(dir, 'scripts/mcp/razorpay.sh')], {
    encoding: 'utf8',
    env: { PATH: `${dir}:${process.env.PATH}`, STATE: dir },
  });
  const read = (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '');
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    args: read('args'),
    secret: read('secret').trim(),
    id: read('id').trim(),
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
  assert.equal(secret, SECRET);
});

test('with no keys in server/.env, takes both from server/.env.staging, never a mix', () => {
  const staging = `RAZORPAY_KEY_ID=rzp_test_staging\nRAZORPAY_KEY_SECRET=${SECRET}\n`;
  for (const env of ['', 'RAZORPAY_KEY_ID=rzp_test_local\n']) {
    const { status, args, secret, id, output } = run(env, staging);
    assert.equal(status, 0, output);
    assert.equal(id, 'rzp_test_staging');
    assert.equal(secret, SECRET);
    assert.equal(args.includes(SECRET), false);
  }
});

test('refuses a live key in either file, and missing keys, before docker runs', () => {
  for (const [env, staging] of [
    [`RAZORPAY_KEY_ID=rzp_live_x\nRAZORPAY_KEY_SECRET=${SECRET}\n`, undefined],
    ['', `RAZORPAY_KEY_ID=rzp_live_x\nRAZORPAY_KEY_SECRET=${SECRET}\n`],
    ['RAZORPAY_KEY_ID=rzp_test_x\n', undefined],
    ['', 'RAZORPAY_KEY_SECRET=only-half\n'],
  ]) {
    const { status, args, output } = run(env, staging);
    assert.notEqual(status, 0);
    assert.equal(args, '');
    assert.equal(output.includes(SECRET), false);
  }
});
