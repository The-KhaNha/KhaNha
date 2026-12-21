import { once } from 'node:events';
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestUser, deleteTestUser, type TestUser, expectError } from '../setup/helpers';

// The suites run with the limits off (vitest.config.mts). This file loads its own copy of the app with a small
// per-address limit, to check where the limiter sits in the pipeline, not how it counts (rate-limit.safe.test.ts).
const IP_MAX = 3;
// Meta's webhook has its own ceiling, above IP_MAX.
const WEBHOOK_MAX = IP_MAX + 3;
let server: Server;

let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  [alice, bob] = await Promise.all([createTestUser('CUSTOMER'), createTestUser('CUSTOMER')]);
  vi.resetModules();
  process.env.RATE_LIMIT_IP_MAX = String(IP_MAX);
  process.env.RATE_LIMIT_WHATSAPP_WEBHOOK_MAX = String(WEBHOOK_MAX);
  // One trusted hop, so each case below can stand at its own address (X-Forwarded-For) and start with a fresh count.
  process.env.TRUST_PROXY_HOPS = '1';
  const { createApp } = await import('../../src/app.js');
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
});

afterAll(async () => {
  process.env.RATE_LIMIT_IP_MAX = '0';
  process.env.RATE_LIMIT_WHATSAPP_WEBHOOK_MAX = '0';
  delete process.env.TRUST_PROXY_HOPS;
  await Promise.all([alice, bob].map((u) => deleteTestUser(u)));
  vi.resetModules();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('the per-address limit covers every /api request', () => {
  // cors() answers a preflight itself, so a limiter mounted after it never saw one: a scripted flood of OPTIONS
  // requests went uncounted.
  it('counts CORS preflights', async () => {
    const preflight = () =>
      request(server)
        .options('/api/checkout')
        .set('X-Forwarded-For', '198.51.100.1')
        .set('Origin', 'http://localhost:5173')
        .set('Access-Control-Request-Method', 'POST');
    for (let i = 0; i < IP_MAX; i += 1) expect((await preflight()).status).toBe(204);
    const over = await preflight();
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe('RATE_LIMITED');
  });
});

// Campus Wi-Fi puts a whole cafe queue behind one public address: a signed-in customer is counted on their own, so
// their classmates' polling never locks them out, while anonymous and forged-token traffic still shares the address.
describe('the flood limit counts a signed-in caller on their own', () => {
  const from = (address: string, token?: string) => {
    const req = request(server).get('/api/health').set('X-Forwarded-For', address);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  it('two accounts behind one address each get the full budget', async () => {
    for (let i = 0; i < IP_MAX; i += 1)
      expect((await from('198.51.100.2', alice.token)).status).toBe(200);
    expectError(await from('198.51.100.2', alice.token), 429, 'RATE_LIMITED');
    expect((await from('198.51.100.2', bob.token)).status).toBe(200);
  });

  it('anonymous requests and forged tokens share the address budget', async () => {
    for (let i = 0; i < IP_MAX - 1; i += 1) expect((await from('198.51.100.3')).status).toBe(200);
    expect((await from('198.51.100.3', 'not-a-real-token')).status).toBe(200);
    expectError(await from('198.51.100.3', 'another-forged-token'), 429, 'RATE_LIMITED');
  });
});

// Meta delivers from a small pool of addresses, and backs off for hours after a 429: the webhook is bounded by its
// signature and the per-sender limit instead, and spends nothing of the address's budget.
describe("Meta's WhatsApp webhook refuses an unsigned call before reading it", () => {
  it('answers 401 while the body is still arriving', async () => {
    const { port } = server.address() as AddressInfo;
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request({
        port,
        host: '127.0.0.1',
        method: 'POST',
        path: '/api/webhooks/whatsapp',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': 1_000_000,
          'X-Forwarded-For': '198.51.100.6',
        },
      });
      req.on('response', (res) => {
        resolve(res.statusCode ?? 0);
        req.destroy();
      });
      req.on('error', () => undefined);
      // Only a sliver of the declared body: a server that reads before refusing would wait for the rest.
      req.write('{');
      setTimeout(() => reject(new Error('no answer while the body was unread')), 2000);
    });
    expect(status).toBe(401);
  });
});

describe("Meta's WhatsApp webhook has its own per-address ceiling", () => {
  it('a burst past that ceiling is refused, so one address cannot flood it', async () => {
    const post = () =>
      request(server)
        .post('/api/webhooks/whatsapp')
        .set('X-Forwarded-For', '198.51.100.5')
        .set('X-Hub-Signature-256', 'sha256=00')
        .set('Content-Type', 'application/json')
        .send('{}');
    for (let i = 0; i < WEBHOOK_MAX; i += 1) expect((await post()).status).not.toBe(429);
    expectError(await post(), 429, 'RATE_LIMITED');
  });
});

describe("Meta's WhatsApp webhook with a trailing slash gets the webhook's ceiling too", () => {
  it('a burst past the flood limit to /whatsapp/ is never 429', async () => {
    for (let i = 0; i < IP_MAX + 2; i += 1) {
      const res = await request(server)
        .post('/api/webhooks/whatsapp/')
        .set('X-Forwarded-For', '198.51.100.7')
        .set('Content-Type', 'application/json')
        .send('{}');
      expect(res.status).not.toBe(429);
    }
  });
});

describe("Meta's WhatsApp webhook is not counted by the flood limit", () => {
  it('a burst past the limit to the webhook is never 429, and the address keeps its budget for the rest', async () => {
    const address = '198.51.100.4';
    for (let i = 0; i < IP_MAX + 2; i += 1) {
      const res = await request(server)
        .post('/api/webhooks/whatsapp')
        .set('X-Forwarded-For', address)
        .set('Content-Type', 'application/json')
        .send('{}');
      expect(res.status).not.toBe(429);
    }
    for (let i = 0; i < IP_MAX; i += 1)
      expect(
        (await request(server).get('/api/health').set('X-Forwarded-For', address)).status,
      ).toBe(200);
    expectError(
      await request(server).get('/api/health').set('X-Forwarded-For', address),
      429,
      'RATE_LIMITED',
    );
  });
});
