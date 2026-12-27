import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const template = readFileSync(
  new URL('../../client/nginx/default.conf.template', import.meta.url),
  'utf8',
);

// Meta's webhook may batch up to 3 MB; the API accepts the path with or without a trailing slash, so nginx must too,
// or a large delivery to the slash form is refused at the default body limit before the API sees it.
test("the WhatsApp webhook's 3 MB location covers the path with and without a trailing slash", () => {
  const match = template.match(/location ~ (\S+) \{[^}]*client_max_body_size 3m;/);
  assert.ok(match, 'a regex location with client_max_body_size 3m');
  const pattern = new RegExp(match[1]);
  assert.ok(pattern.test('/api/webhooks/whatsapp'));
  assert.ok(pattern.test('/api/webhooks/whatsapp/'));
  assert.ok(!pattern.test('/api/webhooks/whatsapp-other'));
  assert.ok(!pattern.test('/api/webhooks/razorpay'));
});

// Security scan 27 December 2026, F10: `always` would put the year-long immutable header on a 404 as well, and
// CloudFront, which follows the origin's Cache-Control, would serve that 404 for a missing chunk to everyone.
test('the year-long immutable Cache-Control on /assets/ is sent only on success', () => {
  const block = template.match(/location \/assets\/ \{([^}]*)\}/);
  assert.ok(block, 'a /assets/ location');
  const header = block[1].match(/add_header Cache-Control "[^"]*immutable[^"]*"([^;]*);/);
  assert.ok(header, 'the immutable Cache-Control header');
  assert.doesNotMatch(header[1], /always/);
});
