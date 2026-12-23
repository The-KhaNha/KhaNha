// client/nginx/runtime-env.sh, the web image's start step that writes the environment into index.html's runtime-env
// block (P8 PR 05b for the hosts; inline since the 22 December 2026 Slow 4G audit). Run with its output folder moved
// into a temp dir and the built index.html replaced by the real client/index.html, so nothing outside it is written.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const source = readFileSync(
  fileURLToPath(new URL('../../client/nginx/runtime-env.sh', import.meta.url)),
  'utf8',
);
const indexHtml = fileURLToPath(new URL('../../client/index.html', import.meta.url));
const required = {
  API_UPSTREAM: 'http://api:8000',
  MEDIA_UPSTREAM: 'http://media:9000',
  SUPABASE_URL: 'https://ref.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x',
};

function run(extra, html = indexHtml) {
  const dir = mkdtempSync(join(tmpdir(), 'runtime-env-'));
  writeFileSync(join(dir, 'run.sh'), source.replaceAll('/tmp/runtime-env', dir));
  const r = spawnSync('sh', [join(dir, 'run.sh')], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, RUNTIME_ENV_HTML: html, ...required, ...extra },
  });
  const out = join(dir, 'index.html');
  const page = existsSync(out) && r.status === 0 ? readFileSync(out, 'utf8') : '';
  // What the app reads: the runtime-env block's JSON (lib/runtimeEnv.ts readRuntimeEnv).
  const block =
    /<script type="application\/json" id="runtime-env">([^<]*)<\/script>/.exec(page)?.[1] ?? '';
  return { status: r.status, err: r.stderr, written: block, page, gz: existsSync(`${out}.gz`) };
}

test("fills index.html's runtime-env block with JSON the app parses, and leaves the rest of the page as it was", () => {
  const r = run({ LOG_LEVEL: 'warn' });
  assert.equal(r.status, 0, r.err);
  assert.deepEqual(JSON.parse(r.written), {
    SUPABASE_URL: 'https://ref.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x',
    LOG_LEVEL: 'warn',
    REQUEST_TIMEOUT_MS: '',
    CUSTOMER_HOST: '',
    STAFF_HOST: '',
    ADMIN_HOST: '',
  });
  const original = readFileSync(indexHtml, 'utf8');
  assert.equal(r.page.replace(r.written, '{}'), original);
  assert.ok(r.gz, 'no index.html.gz for gzip_static');
});

test('a value with an & stays text: never read as part of a pattern', () => {
  const r = run({ SUPABASE_URL: 'https://ref.supabase.co/?a=1&b=2' });
  assert.equal(r.status, 0, r.err);
  assert.equal(JSON.parse(r.written).SUPABASE_URL, 'https://ref.supabase.co/?a=1&b=2');
});

test('an index.html without the block fails the start rather than serving a page with no settings', () => {
  const dir = mkdtempSync(join(tmpdir(), 'runtime-env-html-'));
  const html = join(dir, 'index.html');
  writeFileSync(html, '<!doctype html><html><head></head><body></body></html>\n');
  const r = run({}, html);
  assert.equal(r.status, 1);
  assert.match(r.err, /no runtime-env block/);
});

test('a value that could end the block (<) or break the JSON (a quote) is refused', () => {
  for (const value of ['https://x.supabase.co</script>', 'https://x"y.supabase.co']) {
    const r = run({ SUPABASE_URL: value });
    assert.equal(r.status, 1, value);
    assert.equal(r.written, '');
  }
});

test('writes the three hosts for the client', () => {
  const r = run({
    CUSTOMER_HOST: 'khanha.in',
    STAFF_HOST: 'staff.khanha.in',
    ADMIN_HOST: 'localhost:8080',
  });
  assert.equal(r.status, 0, r.err);
  assert.match(
    r.written,
    /"CUSTOMER_HOST":"khanha\.in","STAFF_HOST":"staff\.khanha\.in","ADMIN_HOST":"localhost:8080"/,
  );
});

test('unset hosts are written empty (one origin, sections by path)', () => {
  const r = run({});
  assert.equal(r.status, 0, r.err);
  assert.match(r.written, /"STAFF_HOST":""/);
});

test('a host that is a URL or has capitals is refused, so it never misses location.host', () => {
  for (const value of [
    'https://staff.khanha.in',
    'Staff.khanha.in',
    'staff.khanha.in/x',
    'staff.khanha.in\nevil',
    'staff.khanha.in\n',
  ]) {
    const r = run({ STAFF_HOST: value });
    assert.equal(r.status, 1, value);
    assert.match(r.err, /STAFF_HOST must be a host/);
    assert.equal(r.written, '');
  }
});

test('a value with a control character is refused: the JSON would not parse and every setting would be lost', () => {
  for (const value of ['15000\t', '15000\n', '15000\r', '15\u0001000']) {
    const r = run({ REQUEST_TIMEOUT_MS: value });
    assert.equal(r.status, 1, JSON.stringify(value));
    assert.match(r.err, /REQUEST_TIMEOUT_MS must not contain control characters/);
    assert.equal(r.written, '');
  }
});
