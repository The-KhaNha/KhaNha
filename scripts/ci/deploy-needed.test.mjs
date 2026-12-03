// scripts/ci/deploy-needed.sh in a throwaway git repository: a change that reaches staging deploys, one that cannot
// (docs, tests, CI elsewhere) skips, and an unknown deployed commit always deploys.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('deploy-needed.sh', import.meta.url));
const repo = mkdtempSync(join(tmpdir(), 'deploy-needed-'));
const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
};
const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8' }).trim();
const commitWith = (file) => {
  mkdirSync(join(repo, dirname(file)), { recursive: true });
  writeFileSync(join(repo, file), `${Math.random()}\n`);
  git('add', '-A');
  git('commit', '-q', '-m', file);
  return git('rev-parse', 'HEAD');
};
const needed = (deployed, commit) => {
  const result = spawnSync('bash', [script, deployed, commit], { cwd: repo, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};

git('init', '-q');
const base = commitWith('client/src/main.tsx');

test('a change in an image, a migration, the host or the deploy itself deploys', () => {
  for (const file of [
    'client/src/App.tsx',
    'client/nginx/default.conf.template',
    'server/src/app.ts',
    'server/supabase/migrations/20261204000000_x.sql',
    'infra/host/compose.prod.yml',
    'scripts/ci/deploy-host.sh',
    '.github/workflows/deploy-staging.yml',
  ]) {
    git('reset', '-q', '--hard', base);
    assert.equal(needed(base, commitWith(file)), 'needed=true', file);
  }
});

test('docs, tests, plans and other CI skip', () => {
  for (const file of [
    'docs/API.md',
    'client/README.md',
    'client/src/App.test.tsx',
    'server/test/api/orders.test.ts',
    'client/e2e/journeys.spec.ts',
    'plans/P9.md',
    '.github/workflows/ci.yml',
    'scripts/version/lib.mjs',
  ]) {
    git('reset', '-q', '--hard', base);
    assert.equal(needed(base, commitWith(file)), 'needed=false', file);
  }
});

test('an unknown deployed commit deploys', () => {
  git('reset', '-q', '--hard', base);
  const head = commitWith('docs/API.md');
  assert.equal(needed('', head), 'needed=true');
  assert.equal(needed('0'.repeat(40), head), 'needed=true');
  assert.equal(needed('not-a-commit', head), 'needed=true');
});
