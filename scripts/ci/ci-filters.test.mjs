// A server test that reads a client file runs only when ci.yml's `server` filter matches the change. A client-only PR
// once broke blank-parity.safe.test.ts (it reads features/auth/validation.ts) and merged green, because server-tests
// was skipped; the next server PR failed on it. Every client path a server test reads (a file, or a folder it scans)
// must be in that filter, or under one of its globs.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** The `server:` filter's entries, as written in ci.yml. */
function serverFilter() {
  const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
  const block = ci.match(/^ {12}server:\n((?: {14}(?:- '[^']+'|#.*)\n)+)/m);
  assert.ok(block, 'ci.yml has no `server:` paths filter');
  return [...block[1].matchAll(/- '([^']+)'/g)].map(([, path]) => path);
}

/**
 * Client paths the server's tests read: every quoted literal naming one, however it is reached — `'../../../client/src/…'`,
 * `'../client/perf-budget.json'`, `read('client/src/…')` from the repository root, or `'client/src'` for a folder
 * scanned whole.
 */
function clientFilesReadByServerTests() {
  const files = new Set();
  const dir = join(root, 'server/test');
  for (const entry of readdirSync(dir, { recursive: true })) {
    if (!/\.ts$/.test(entry)) continue;
    const text = readFileSync(join(dir, entry), 'utf8');
    for (const [, path] of text.matchAll(/['"`](?:\.\.\/)*(client\/[\w./-]*[\w-])['"`]/g))
      files.add(path);
  }
  return [...files];
}

/** Whether filter entry `entry` matches path `path`, or every file in the folder `path`. */
const covers = (entry, path) =>
  entry === path || (entry.endsWith('/**') && `${path}/`.startsWith(entry.slice(0, -2)));

test('covers: a path itself, or a glob over it or its folder', () => {
  assert.ok(covers('client/src/types/api.ts', 'client/src/types/api.ts'));
  assert.ok(covers('client/src/**', 'client/src/types/api.ts'));
  assert.ok(covers('client/src/**', 'client/src'));
  assert.ok(!covers('client/src/types/api.ts', 'client/src'));
  assert.ok(!covers('client/src/lib/**', 'client/src/types/api.ts'));
});

test('every client path a server test reads is in ci.yml’s server filter', () => {
  const filter = serverFilter();
  const read = clientFilesReadByServerTests();
  assert.ok(
    read.length > 0,
    'found no client file read by a server test: the pattern above went stale',
  );
  for (const path of read) {
    assert.ok(
      filter.some((entry) => covers(entry, path)),
      `server/test reads ${path}; add it to ci.yml's server filter`,
    );
  }
});
