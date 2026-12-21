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
