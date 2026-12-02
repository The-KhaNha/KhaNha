// The web image's CSP (client/nginx/security.conf.template) must allow what the client's own code loads. It is
// Report-Only today, so a missing source shows as a console report nobody reads; once enforcing, the same gap breaks
// the feature. The photo upload's preview is a blob: image (usePhotoUpload.ts), which img-src once left out.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('../..', import.meta.url));

function directive(name) {
  const template = readFileSync(join(root, 'client/nginx/security.conf.template'), 'utf8');
  const policy = template.match(/Content-Security-Policy(?:-Report-Only)? "([^"]+)"/);
  assert.ok(policy, 'no CSP header in security.conf.template');
  const found = policy[1]
    .split(';')
    .map((d) => d.trim().split(/\s+/))
    .find(([n]) => n === name);
  assert.ok(found, `the CSP has no ${name}`);
  return found.slice(1);
}

function clientSources() {
  return readdirSync(join(root, 'client/src'), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name))
    .map((e) => {
      const path = join(e.parentPath, e.name);
      return { path, text: readFileSync(path, 'utf8') };
    });
}

test('img-src allows blob: when the client makes object URLs', () => {
  const users = clientSources().filter((f) => f.text.includes('URL.createObjectURL('));
  if (users.length === 0) return;
  assert.ok(
    directive('img-src').includes('blob:'),
    `img-src lacks blob:, used by ${users.map((f) => f.path.slice(root.length)).join(', ')}`,
  );
});

test('script-src stays self only: no eval, no inline scripts', () => {
  assert.deepEqual(directive('script-src'), ["'self'"]);
  const evals = clientSources().filter((f) => /\beval\(|new Function\(/.test(f.text));
  assert.deepEqual(
    evals.map((f) => f.path),
    [],
  );
});
