#!/usr/bin/env node
// Fails when the initial JS (the entry chunk plus everything it imports statically) is over the gzip budget in
// client/perf-budget.json, when a page that budget lists in `lazyPages` is no longer its own lazy chunk, or when the
// built index.html does not load public/boot.js, deferred, ahead of the app's module script. Lazy chunks are listed for
// information only: they load after first paint.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

export function initialChunks(manifest) {
  const entry = Object.keys(manifest).find((key) => manifest[key].isEntry);
  if (!entry) throw new Error('No entry chunk in the Vite manifest');
  const seen = new Set();
  const visit = (key) => {
    if (seen.has(key)) return;
    seen.add(key);
    for (const dep of manifest[key].imports ?? []) visit(dep);
  };
  visit(entry);
  return [...seen];
}

export function lazyChunks(manifest, initial) {
  const initialSet = new Set(initial);
  return Object.keys(manifest).filter(
    (key) => !initialSet.has(key) && manifest[key].file.endsWith('.js'),
  );
}

/**
 * The pages from `pages` (manifest keys, e.g. `src/pages/Order.tsx`) that are not lazy: missing from the manifest
 * (folded into the chunk that imports them statically) or inside the initial graph.
 */
export function eagerPages(manifest, initial, pages) {
  const initialSet = new Set(initial);
  return pages.filter((page) => !manifest[page] || initialSet.has(page));
}

/**
 * Why the built index.html would not let public/boot.js catch a failed download of the app, or null. Deferred and
 * module scripts run in document order, and the build moves the module script to the end of <head>: boot.js must be
 * deferred (it must not hold up the page) and come first.
 */
export function bootGuardProblem(html) {
  const boot = /<script\b[^>]*\bsrc="\/boot\.js"[^>]*>/.exec(html);
  if (!boot) return 'no <script src="/boot.js"> in index.html';
  if (!/\bdefer\b/.test(boot[0]))
    return '/boot.js must be deferred: a blocking script holds up the page';
  const module = /<script\b[^>]*\btype="module"[^>]*>/.exec(html);
  if (module && module.index < boot.index)
    return "/boot.js must come before the app's module script";
  return null;
}

export function gzipKb(buffer) {
  return gzipSync(buffer, { level: 9 }).length / 1024;
}

function main() {
  const clientDir = resolve(process.argv[2] ?? 'client');
  const distDir = join(clientDir, 'dist');
  const manifest = JSON.parse(readFileSync(join(distDir, '.vite', 'manifest.json'), 'utf8'));
  const { initialJsGzipKb, lazyPages = [] } = JSON.parse(
    readFileSync(join(clientDir, 'perf-budget.json'), 'utf8'),
  );

  const size = (key) => gzipKb(readFileSync(join(distDir, manifest[key].file)));
  const initial = initialChunks(manifest).map((key) => ({
    file: manifest[key].file,
    kb: size(key),
  }));
  const lazy = lazyChunks(manifest, initialChunks(manifest)).map((key) => ({
    file: manifest[key].file,
    kb: size(key),
  }));
  const total = initial.reduce((sum, chunk) => sum + chunk.kb, 0);

  console.log('Initial JS (gzip -9):');
  console.table(initial.map(({ file, kb }) => ({ file, 'KB gzip': kb.toFixed(1) })));
  console.log('Lazy chunks (information only):');
  console.table(lazy.map(({ file, kb }) => ({ file, 'KB gzip': kb.toFixed(1) })));
  console.log(`Initial total ${total.toFixed(1)} KB, budget ${initialJsGzipKb} KB`);

  const bootProblem = bootGuardProblem(readFileSync(join(distDir, 'index.html'), 'utf8'));
  if (bootProblem) console.error(`index.html: ${bootProblem}`);
  const eager = eagerPages(manifest, initialChunks(manifest), lazyPages);
  if (eager.length > 0) {
    console.error(
      `Meant to be lazy (perf-budget.json lazyPages) but in the initial JS: ${eager.join(', ')}`,
    );
  }
  if (total > initialJsGzipKb) {
    console.error(`Over budget by ${(total - initialJsGzipKb).toFixed(1)} KB`);
  }
  if (bootProblem || eager.length > 0 || total > initialJsGzipKb) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
