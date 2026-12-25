// Under `set -u`, bash before 4.4 (macOS ships 3.2) calls "${a[@]}" of an empty array an unbound variable, while
// CI's bash 5 accepts it, so a script that works in CI fails on a Mac (deploy-host.sh's undo did). An array that
// starts empty must be expanded as ${a[@]+"${a[@]}"}. shellcheck has no rule for it.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** The bare "${a[@]}" expansions of arrays the script starts as a=(). */
function unguardedEmptyArrays(text) {
  const names = new Set(
    [...text.matchAll(/^\s*(?:local\s+)?([A-Za-z_]\w*)=\(\s*\)/gm)].map((m) => m[1]),
  );
  const found = [];
  for (const name of names) {
    const bare = `"\${${name}[@]}"`;
    for (let i = text.indexOf(bare); i >= 0; i = text.indexOf(bare, i + 1)) {
      if (!text.slice(0, i).endsWith(`\${${name}[@]+`)) found.push(name);
    }
  }
  return found;
}

function shellScripts(dir) {
  return readdirSync(join(root, dir), { recursive: true })
    .filter((f) => f.endsWith('.sh'))
    .map((f) => join(dir, f));
}

test('the detector flags a bare expansion of an array that starts empty, and nothing else', () => {
  assert.deepEqual(unguardedEmptyArrays('a=()\ncmd "${a[@]}"\n'), ['a']);
  assert.deepEqual(unguardedEmptyArrays('  local a=( )\ncmd "${a[@]}"\n'), ['a']);
  assert.deepEqual(unguardedEmptyArrays('a=()\ncmd ${a[@]+"${a[@]}"}\n'), []);
  assert.deepEqual(unguardedEmptyArrays('a=(x y)\ncmd "${a[@]}"\n'), []);
});

test('no script expands an array that may be empty without the guard', () => {
  const scripts = [...shellScripts('scripts'), ...shellScripts('infra/host')];
  assert.ok(
    scripts.includes(join('scripts', 'ci', 'deploy-host.sh')),
    'the scan reaches scripts/ci',
  );
  const bad = scripts.flatMap((f) =>
    unguardedEmptyArrays(readFileSync(join(root, f), 'utf8')).map(
      (name) => `${f}: "\${${name}[@]}"`,
    ),
  );
  assert.deepEqual(bad, []);
});
