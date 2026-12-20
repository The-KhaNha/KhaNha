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

// The simulated order route (P5 PR 13): POST /api/orders placed an order as paid with no payment, through
// simulatePayment and the place_order function. Every order now goes checkout → pay → confirm, so nothing may name them.
// (A payment gateway's own `createOrder`, the provider's order for a checkout, is not this route and stays.)
const SIMULATED =
  /\bplace_order\b|\bsimulatePayment\b|\bCreateOrderInput\b|'\/orders', \{ method: 'POST'/;

it('no source names the simulated order route, its payment or its SQL function', () => {
  const offenders = [...SOURCES, 'server/scripts'].flatMap(sourceFiles).flatMap((file) =>
    readFileSync(join(REPO, file), 'utf8')
      .split('\n')
      .flatMap((line, i) => (SIMULATED.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : [])),
  );
  expect(offenders).toEqual([]);
});

it('the scan sees both packages (a wrong root would pass with nothing scanned)', () => {
  const files = SOURCES.flatMap(sourceFiles);
  expect(files).toContain('server/src/routes/store.routes.ts');
  expect(files).toContain('client/src/services/orders.ts');
});
