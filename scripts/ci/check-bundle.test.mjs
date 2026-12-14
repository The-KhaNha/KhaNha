import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eagerPages, gzipKb, initialChunks, lazyChunks } from './check-bundle.mjs';

const manifest = {
  'index.html': { file: 'assets/index.js', isEntry: true, imports: ['_vendor.js'] },
  '_vendor.js': { file: 'assets/vendor.js', imports: ['_shared.js'] },
  '_shared.js': { file: 'assets/shared.js' },
  'src/pages/Checkout.tsx': {
    file: 'assets/Checkout.js',
    isDynamicEntry: true,
    imports: ['_shared.js'],
  },
  'style.css': { file: 'assets/index.css' },
};

test('initial chunks follow static imports from the entry, once each', () => {
  assert.deepEqual(initialChunks(manifest).sort(), ['_shared.js', '_vendor.js', 'index.html']);
});

test('lazy chunks are the JS chunks outside the initial graph', () => {
  assert.deepEqual(lazyChunks(manifest, initialChunks(manifest)), ['src/pages/Checkout.tsx']);
});

test('a manifest without an entry is an error', () => {
  assert.throws(() => initialChunks({ a: { file: 'a.js' } }), /No entry chunk/);
});

test('gzipKb compresses', () => {
  assert.ok(gzipKb(Buffer.from('a'.repeat(10_000))) < 1);
});

// Order and Profile were eager and carried the push and manage code into every first load (the 2026-12-09 bundle
// investigation): a page meant to be lazy that becomes eager again only grows the initial JS, which the budget alone
// noticed after 32 KB had crept in.
test('eagerPages: none when every listed page is its own lazy chunk', () => {
  assert.deepEqual(eagerPages(manifest, initialChunks(manifest), ['src/pages/Checkout.tsx']), []);
});

test('eagerPages: a listed page folded into the entry has no chunk of its own', () => {
  assert.deepEqual(eagerPages(manifest, initialChunks(manifest), ['src/pages/Order.tsx']), [
    'src/pages/Order.tsx',
  ]);
});

test('eagerPages: a listed page imported statically into the initial graph', () => {
  const eager = {
    ...manifest,
    'index.html': { ...manifest['index.html'], imports: ['_vendor.js', 'src/pages/Checkout.tsx'] },
  };
  assert.deepEqual(eagerPages(eager, initialChunks(eager), ['src/pages/Checkout.tsx']), [
    'src/pages/Checkout.tsx',
  ]);
});
