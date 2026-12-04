// scripts/ci/tree-tested.sh lets a dev push skip CI only when a PR run already passed on its exact tree. A wrong
// "true" ships an untested merge to staging, so every doubt must answer false, and ci.yml must mark a tree only
// after ci-ok's own check passed, on a pull request.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('tree-tested.sh', import.meta.url));
const repo = mkdtempSync(join(tmpdir(), 'tree-tested-'));
const bin = mkdtempSync(join(tmpdir(), 'tree-tested-bin-'));
const git = (...args) =>
  execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@example.com',
    },
  }).trim();
git('init', '-q');
writeFileSync(join(repo, 'a.txt'), 'a\n');
git('add', '-A');
git('commit', '-q', '-m', 'a');
const tree = git('rev-parse', 'HEAD^{tree}');

// A fake gh: answers with the artifact list it is given, records the URL it was asked for, or fails.
function run({ artifacts, fail = false }) {
  const log = join(bin, 'url');
  writeFileSync(
    join(bin, 'gh'),
    `#!/usr/bin/env bash\necho "$2" > ${JSON.stringify(log)}\n${fail ? 'exit 1' : ''}\n` +
      `echo ${JSON.stringify(JSON.stringify({ artifacts }))} | jq ${'"$4"'}\n`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
  const result = spawnSync('bash', [script], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r' },
  });
  assert.equal(result.status, 0, result.stderr);
  return { out: result.stdout.trim(), url: fail ? '' : readFileSync(log, 'utf8').trim() };
}

test('a live marker for this exact tree skips', () => {
  const { out, url } = run({ artifacts: [{ expired: false }] });
  assert.equal(out, 'tested=true');
  assert.match(url, new RegExp(`name=ci-ok-tree-${tree}$`));
});

for (const [name, opts] of [
  ['no marker', { artifacts: [] }],
  ['only an expired marker', { artifacts: [{ expired: true }] }],
  ['a failing API call', { artifacts: [{ expired: false }], fail: true }],
]) {
  test(`${name} runs everything`, () => assert.equal(run(opts).out, 'tested=false'));
}

const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');

test('ci.yml marks a tree only on a pull request, after the ci-ok check passed', () => {
  const check = ci.indexOf('name: All jobs passed or were skipped');
  const upload = ci.indexOf('name: ci-ok-tree-');
  assert.ok(check > 0 && upload > check, 'the marker is uploaded before ci-ok checks the results');
  const step = ci.slice(ci.lastIndexOf('- if:', upload), upload);
  assert.match(step, /if: github\.event_name == 'pull_request'/);
});

test('every ci.yml job runs after `changes` and honours its skip, or runs on pull requests only', () => {
  const jobs = ci
    .slice(ci.indexOf('\njobs:\n'))
    .split(/\n {2}(?=[\w-]+:\n)/)
    .slice(1);
  for (const job of jobs) {
    const name = job.slice(0, job.indexOf(':'));
    if (['changes', 'ci-ok'].includes(name)) continue;
    const cond = job.match(/^ {4}if: (.*)$/m)?.[1] ?? '';
    const gated =
      /needs\.changes\.outputs\.tested != 'true'/.test(cond) ||
      /needs\.changes\.outputs\.\w+ == 'true'/.test(cond) ||
      /github\.event_name == 'pull_request'/.test(cond);
    assert.ok(gated, `job ${name} would still run on a push whose tree was already tested`);
  }
});
