// The class guard for a retired route (P6 PR 5): PATCH /api/stores/:storeId/orders/:orderId/status became the board's
// commands (start, ready, cancel, collect). No source on either side may name it again: a client calling it gets 404 in
// production, and a server registering it brings back a move without its command's rules.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';

const REPO = join(__dirname, '../../..');
const SOURCES = ['server/src', 'client/src'];
// A path ending in /status, as a route string or a template: `…/status'`, `…/status"`, `` …/status` ``.
const RETIRED = /\/status['"`]/;

function sourceFiles(dir: string): string[] {
  return readdirSync(join(REPO, dir), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .filter((entry) => !/\.test\.tsx?$/.test(entry.name))
    .map((entry) => relative(REPO, join(entry.parentPath, entry.name)));
}

it('no source names the retired status route', () => {
  const offenders = SOURCES.flatMap(sourceFiles).flatMap((file) =>
    readFileSync(join(REPO, file), 'utf8')
      .split('\n')
      .flatMap((line, i) => (RETIRED.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : [])),
  );
  expect(offenders).toEqual([]);
});

it('the scan sees both packages (a wrong root would pass with nothing scanned)', () => {
  const files = SOURCES.flatMap(sourceFiles);
  expect(files).toContain('server/src/routes/store.routes.ts');
  expect(files).toContain('client/src/services/orders.ts');
});
