// A server test that reads a client file runs only when ci.yml's `server` filter matches the change. A client-only PR
// once broke blank-parity.safe.test.ts (it reads features/auth/validation.ts) and merged green, because server-tests
// was skipped; the next server PR failed on it. Every client file a server test reads must be in that filter.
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

/** Client paths the server's tests read, from their `'../../../client/src/…'` literals. */
function clientFilesReadByServerTests() {
  const files = new Set();
  const dir = join(root, 'server/test');
  for (const entry of readdirSync(dir, { recursive: true })) {
    if (!/\.ts$/.test(entry)) continue;
    const text = readFileSync(join(dir, entry), 'utf8');
    for (const [, path] of text.matchAll(/'(?:\.\.\/)+(client\/src\/[\w./-]+)'/g)) files.add(path);
  }
  return [...files];
}

test('every client file a server test reads is in ci.yml’s server filter', () => {
  const filter = serverFilter();
  const read = clientFilesReadByServerTests();
  assert.ok(
    read.length > 0,
    'found no client file read by a server test: the pattern above went stale',
  );
  for (const path of read) {
    assert.ok(filter.includes(path), `server/test reads ${path}; add it to ci.yml's server filter`);
  }
});
