// infra/host/fence-jobs.sh with a fake curl: what it asks PostgREST, and that the secret key never reaches a command
// line (other processes on the host can read arguments) or the output.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../infra/host/fence-jobs.sh', import.meta.url));
const KEY = 'sb_secret_not-a-real-key';

function run({
  params = 'SUPABASE_URL=https://ref.supabase.co\n',
  secret = `SUPABASE_SECRET_KEY=${KEY}\n`,
  curlFails = '',
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'fence-jobs-'));
  writeFileSync(join(dir, 'params.env'), params);
  writeFileSync(join(dir, 'secret.env'), secret);
  // Records its arguments and the header file it was given, as the real curl would read it.
  writeFileSync(
    join(dir, 'curl'),
    `#!/bin/sh
echo "$@" > "$STATE/args"
for a in "$@"; do case "$a" in @*) cat "\${a#@}" > "$STATE/headers" ;; esac; done
[ -z "$CURL_FAILS" ]`,
  );
  chmodSync(join(dir, 'curl'), 0o755);
  const result = spawnSync('bash', [script], {
    encoding: 'utf8',
    env: { PATH: `${dir}:${process.env.PATH}`, STATE: dir, ENV_DIR: dir, CURL_FAILS: curlFails },
  });
  const read = (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '');
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    args: read('args'),
    headers: read('headers'),
  };
}

test('deletes every heartbeat through PostgREST, the key in a header file only', () => {
  const { status, output, args, headers } = run();
  assert.equal(status, 0);
  assert.match(args, /-X DELETE/);
  assert.match(args, /https:\/\/ref\.supabase\.co\/rest\/v1\/process_heartbeats\?process=neq\./);
  assert.equal(args.includes(KEY), false);
  assert.equal(output.includes(KEY), false);
  assert.match(headers, new RegExp(`apikey: ${KEY}`));
});

test('fails, naming what is missing, without the URL or the key', () => {
  const { status, output, args } = run({ secret: '' });
  assert.notEqual(status, 0);
  assert.match(output, /SUPABASE_URL or SUPABASE_SECRET_KEY/);
  assert.equal(args, '');
});

test('a refused request fails the fence (apply-release.sh warns and goes on)', () => {
  assert.notEqual(run({ curlFails: '1' }).status, 0);
});
