// Every email template server/supabase/config.toml names must exist and carry what its flow needs (P15 PR 01): a reset
// or change email without its link, or a code email without its code, is a flow nobody can finish, and Supabase
// sends it anyway. The hosted projects get the same files pasted in (docs/DEPLOYMENT.md "Email").
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const server = fileURLToPath(new URL('../../server', import.meta.url));
const config = readFileSync(join(server, 'supabase/config.toml'), 'utf8');

// What each email cannot do without. A template config.toml names but this list does not is only checked to exist.
const REQUIRED = {
  'template.recovery': '{{ .Token }}',
  'template.magic_link': '{{ .Token }}',
  'template.email_change': '{{ .ConfirmationURL }}',
};

/** `[auth.email.<kind>.<name>]` sections that are not commented out, with their content_path. */
function templates(toml) {
  const found = {};
  const section =
    /^\[auth\.email\.((?:template|notification)\.\w+)\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/gm;
  for (const [, name, body] of toml.matchAll(section)) {
    const path = body.match(/^content_path\s*=\s*"([^"]+)"/m);
    if (path) found[name] = path[1];
  }
  return found;
}

test('each template config.toml names exists, and carries its link or code', () => {
  const found = templates(config);
  for (const name of Object.keys(REQUIRED))
    assert.ok(found[name], `config.toml has no [auth.email.${name}]`);
  for (const [name, path] of Object.entries(found)) {
    // content_path is relative to server/, where the Supabase CLI runs.
    const file = join(server, path);
    assert.ok(existsSync(file), `[auth.email.${name}] names ${path}, which does not exist`);
    const needs = REQUIRED[name];
    if (needs) assert.ok(readFileSync(file, 'utf8').includes(needs), `${path} lacks ${needs}`);
  }
});

// A notice that says "reset your password here" must open a page that can: a link to a route the app does not have
// lands on Not found, at the moment someone fears their account is taken.
test('every page an email links to is a route of the app', () => {
  const app = readFileSync(join(server, '../client/src/App.tsx'), 'utf8');
  const routes = new Set([...app.matchAll(/<Route\s+path="([^"]+)"/g)].map(([, path]) => path));
  for (const path of Object.values(templates(config))) {
    const html = readFileSync(join(server, path), 'utf8');
    for (const [, page] of html.matchAll(/\{\{ \.SiteURL \}\}(\/[\w/-]*)/g)) {
      assert.ok(routes.has(page), `${path} links to ${page}, which App.tsx has no route for`);
    }
  }
});

test('a commented-out section is not read as configured', () => {
  const found = templates('# [auth.email.template.recovery]\n# content_path = "./x.html"\n');
  assert.deepEqual(found, {});
});
