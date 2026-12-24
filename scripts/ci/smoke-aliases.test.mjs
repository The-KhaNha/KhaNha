// scripts/ci/smoke-aliases.sh with a fake docker on the PATH: a release older than the rename gets its own image names.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./smoke-aliases.sh', import.meta.url));

function run(smokeScript) {
  const dir = mkdtempSync(join(tmpdir(), 'smoke-aliases-'));
  writeFileSync(join(dir, 'docker'), `#!/bin/sh\necho "$*" >> "${dir}/tags"\n`);
  chmodSync(join(dir, 'docker'), 0o755);
  writeFileSync(join(dir, 'image-smoke.sh'), smokeScript);
  const r = spawnSync('bash', [script, join(dir, 'image-smoke.sh')], {
    encoding: 'utf8',
    env: { PATH: `${dir}:${process.env.PATH}` },
  });
  const tags = existsSync(join(dir, 'tags'))
    ? readFileSync(join(dir, 'tags'), 'utf8').trim().split('\n')
    : [];
  return { status: r.status, tags };
}

test("tags the images under an older release's names", () => {
  // The names of the day before the rename (scripts/ci/old-name.test.mjs lets this file name them).
  const old = 'fp-api:ci';
  const oldWeb = 'fp-web:ci';
  const { status, tags } = run(
    `docker run -d --name api ${old}\ndocker run -d --name web ${oldWeb}\n`,
  );
  assert.equal(status, 0);
  assert.deepEqual(tags, [`tag khanha-api:ci ${old}`, `tag khanha-web:ci ${oldWeb}`]);
});

test('a release that already runs the new names needs nothing', () => {
  const { status, tags } = run('docker run -d khanha-api:ci\ndocker run -d khanha-web:ci\n');
  assert.equal(status, 0);
  assert.deepEqual(tags, []);
});

test('a script that names no image tags nothing and does not fail', () => {
  const { status, tags } = run('echo nothing here\n');
  assert.equal(status, 0);
  assert.deepEqual(tags, []);
});
