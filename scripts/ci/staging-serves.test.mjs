import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const script = fileURLToPath(new URL('staging-serves.sh', import.meta.url));

// The release journeys must not pass on the previous build.
test('staging-serves: only a build that holds the release counts', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'serves-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (file) => {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), file);
    git('add', file);
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', file);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  const old = commit('server/a');
  const release = commit('server/b');
  const docsOnly = commit('docs/c');
  const changed = commit('client/d');

  const serves = (served, wanted) => {
    mkdirSync(join(dir, 'api'), { recursive: true });
    writeFileSync(join(dir, 'api/health'), JSON.stringify({ commit: served }));
    return spawnSync(script, [pathToFileURL(dir).href, wanted], { cwd: dir }).status === 0;
  };
  assert.equal(serves(old, release), false, 'the previous build');
  assert.equal(serves(release, release), true, 'the release');
  assert.equal(serves(docsOnly, release), true, 'a later build that changed nothing deployed');
  assert.equal(serves(changed, release), false, 'a later build that changed the app');
  assert.equal(serves(release, docsOnly), true, 'nothing deployable since');
  assert.equal(serves('unknown', release), false, 'no commit');
});
