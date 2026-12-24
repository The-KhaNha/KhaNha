import { once } from 'node:events';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

// The webhook route's own per-address limiter (P5.4), in a copy of the app with a small limit and one trusted hop, so
// each sender stands at its own address. Every delivery here has a bad signature, so nothing is ever kept.
const WEBHOOK_MAX = 2;
let server: Server;

beforeAll(async () => {
  vi.resetModules();
  process.env.RATE_LIMIT_WEBHOOK_MAX = String(WEBHOOK_MAX);
  process.env.TRUST_PROXY_HOPS = '1';
  const { createApp } = await import('../../src/app.js');
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
});

afterAll(async () => {
  process.env.RATE_LIMIT_WEBHOOK_MAX = '0';
  delete process.env.TRUST_PROXY_HOPS;
  vi.resetModules();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const deliver = (address: string) =>
  request(server)
    .post('/api/webhooks/fake')
    .set('X-Forwarded-For', address)
    .set('Content-Type', 'application/json')
    .send('{"kind":"payment"}');

it('a flood from one address is answered 429 while another address is still heard', async () => {
  for (let i = 0; i < WEBHOOK_MAX; i += 1) expect((await deliver('203.0.113.7')).status).toBe(400);
  const over = await deliver('203.0.113.7');
  expect(over.status).toBe(429);
  expect(over.body.error.code).toBe('RATE_LIMITED');
  // Another sender (the provider) is counted on its own: refused only for its signature.
  expect((await deliver('198.51.100.20')).status).toBe(400);
});
