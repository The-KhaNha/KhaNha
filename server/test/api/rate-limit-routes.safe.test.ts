import { once } from 'node:events';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createTestUser,
  deleteTestUser,
  oldestStoreId,
  type TestUser,
  expectError,
} from '../setup/helpers';

// Loads its own copy of the app with small write and register limits, to check which routes carry which limiter
// (rate-limit.safe.test.ts checks how counting works). Every request below is refused by validation or lookup, so
// no account, order or status change is ever made.
const WRITE_MAX = 2;
const REGISTER_MAX = 2;
const INVITE_ACCEPT_MAX = 2;
const PICKUP_VERIFY_MAX = 2;
const COMPLAINT_MAX = 2;
const REVIEW_MAX = 1;
const EMAIL_CODE_MAX = 1;
let server: Server;
let staff: TestUser;
let staffTwo: TestUser;
let customer: TestUser;

beforeAll(async () => {
  [staff, staffTwo, customer] = await Promise.all([
    createTestUser('STAFF'),
    createTestUser('STAFF'),
    createTestUser('CUSTOMER'),
  ]);
  vi.resetModules();
  process.env.RATE_LIMIT_WRITE_MAX = String(WRITE_MAX);
  process.env.RATE_LIMIT_REGISTER_MAX = String(REGISTER_MAX);
  process.env.RATE_LIMIT_INVITE_ACCEPT_MAX = String(INVITE_ACCEPT_MAX);
  process.env.RATE_LIMIT_PICKUP_VERIFY_MAX = String(PICKUP_VERIFY_MAX);
  process.env.RATE_LIMIT_COMPLAINT_MAX = String(COMPLAINT_MAX);
  process.env.RATE_LIMIT_REVIEW_MAX = String(REVIEW_MAX);
  process.env.RATE_LIMIT_EMAIL_CODE_MAX = String(EMAIL_CODE_MAX);
  const { createApp } = await import('../../src/app.js');
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
});

afterAll(async () => {
  process.env.RATE_LIMIT_WRITE_MAX = '0';
  process.env.RATE_LIMIT_REGISTER_MAX = '0';
  delete process.env.RATE_LIMIT_INVITE_ACCEPT_MAX;
  process.env.RATE_LIMIT_PICKUP_VERIFY_MAX = '0';
  process.env.RATE_LIMIT_COMPLAINT_MAX = '0';
  process.env.RATE_LIMIT_REVIEW_MAX = '0';
  process.env.RATE_LIMIT_EMAIL_CODE_MAX = '0';
  vi.resetModules();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await Promise.all([staff, staffTwo, customer].map((u) => deleteTestUser(u)));
});

const bearer = (u: TestUser) => `Bearer ${u.token}`;

function expectRateLimited(res: request.Response) {
  expect(res.status).toBe(429);
  const retryAfter = Number(res.headers['retry-after']);
  expect(res.body).toEqual({
    error: {
      code: 'RATE_LIMITED',
      message: expect.any(String),
      details: { kind: 'rateLimit', retryAfterSeconds: retryAfter },
    },
  });
  expect(retryAfter).toBeGreaterThanOrEqual(1);
  expect(res.headers['x-content-type-options']).toBe('nosniff');
}

describe('POST /api/auth/register limiter', () => {
  it('counts refused attempts too, and answers 429 past the limit', async () => {
    for (let i = 0; i < REGISTER_MAX; i += 1) {
      const res = await request(server).post('/api/auth/register').send({});
      expectError(res, 400, 'VALIDATION_ERROR');
    }
    expectRateLimited(await request(server).post('/api/auth/register').send({}));
  });

  it('does not touch other routes (health still answers)', async () => {
    expect((await request(server).get('/api/health')).status).toBe(200);
  });
});

describe('write limiter is per signed-in account', () => {
  it('POST /api/checkout: the account past its limit gets 429, another account does not', async () => {
    for (let i = 0; i < WRITE_MAX; i += 1) {
      const res = await request(server)
        .post('/api/checkout')
        .set('Authorization', bearer(customer))
        .send({});
      expectError(res, 400, 'VALIDATION_ERROR');
    }
    expectRateLimited(
      await request(server).post('/api/checkout').set('Authorization', bearer(customer)).send({}),
    );
    const other = await request(server)
      .post('/api/checkout')
      .set('Authorization', bearer(staffTwo))
      .send({});
    expectError(other, 400, 'VALIDATION_ERROR');
  });

  it('POST /api/checkout and POST /api/orders/:id/abandon count against the same per-account limit', async () => {
    // The customer's bucket was spent on POST /orders above: both answer 429 before any validation or lookup.
    expectRateLimited(
      await request(server).post('/api/checkout').set('Authorization', bearer(customer)).send({}),
    );
    expectRateLimited(
      await request(server)
        .post(`/api/orders/${randomUUID()}/abandon`)
        .set('Authorization', bearer(customer)),
    );
  });

  it('POST /api/stores/:storeId/orders/:id/start: staff past the limit get 429; a non-member is refused 403 before counting', async () => {
    const storeId = await oldestStoreId();
    const start = (u: TestUser) =>
      request(server)
        .post(`/api/stores/${storeId}/orders/${randomUUID()}/start`)
        .set('Authorization', bearer(u));
    for (let i = 0; i < WRITE_MAX; i += 1) expectError(await start(staff), 404, 'NOT_FOUND');
    expectRateLimited(await start(staff));
    // customer's own bucket was spent on POST /orders above, so a 403 here proves requireStore runs first
    expectError(await start(customer), 403, 'FORBIDDEN');
  });

  it('POST /api/stores/:storeId/chats/:chatId/release: staff past the write limit get 429', async () => {
    const storeId = await oldestStoreId();
    const member = await createTestUser('STAFF');
    try {
      const release = () =>
        request(server)
          .post(`/api/stores/${storeId}/chats/${randomUUID()}/release`)
          .set('Authorization', bearer(member));
      for (let i = 0; i < WRITE_MAX; i += 1) expectError(await release(), 404, 'NOT_FOUND');
      expectRateLimited(await release());
    } finally {
      await deleteTestUser(member);
    }
  });

  it('reads are not counted by the write limiter', async () => {
    for (let i = 0; i < WRITE_MAX + 2; i += 1) {
      const res = await request(server).get('/api/orders').set('Authorization', bearer(customer));
      expect(res.status).toBe(200);
    }
  });
});

describe('restaurant onboarding writes (P7.4a)', () => {
  it('create, invite and revoke share the write limit; every attempt here is refused, so nothing is made', async () => {
    const admin = await createTestUser('ADMIN');
    const id = randomUUID();
    const writes = [
      () => request(server).post('/api/admin/brands').set('Authorization', bearer(admin)).send({}),
      () =>
        request(server)
          .post(`/api/admin/brands/${id}/invites`)
          .set('Authorization', bearer(admin))
          .send({}),
      () =>
        request(server)
          .delete(`/api/admin/brands/${id}/invites/${id}`)
          .set('Authorization', bearer(admin)),
    ];
    try {
      for (const write of writes) {
        // A fresh window per route would hide a missing limiter, so the count runs across all three.
        const res = await write();
        expect([400, 404, 429]).toContain(res.status);
      }
      for (const write of writes) expectRateLimited(await write());
    } finally {
      await deleteTestUser(admin);
    }
  });
});

describe('complaint limiter', () => {
  it('a complaint to the store and one to the officer count against one limit', async () => {
    const write = (path: string) =>
      request(server).post(path).set('Authorization', bearer(customer)).send({});
    expectError(await write('/api/me/complaints'), 400, 'VALIDATION_ERROR');
    expectError(await write(`/api/orders/${randomUUID()}/complaints`), 400, 'VALIDATION_ERROR');
    expectRateLimited(await write('/api/me/complaints'));
    expectRateLimited(await write(`/api/orders/${randomUUID()}/complaints`));
  });
});

describe('review limiter', () => {
  it('POST /api/orders/:id/review counts per account, refused attempts too', async () => {
    const write = () =>
      request(server)
        .post(`/api/orders/${randomUUID()}/review`)
        .set('Authorization', bearer(customer))
        .send({});
    expectError(await write(), 400, 'VALIDATION_ERROR');
    expectRateLimited(await write());
  });
});

describe('email code limiter', () => {
  it('counts email codes per account below the write limit: Supabase Auth sees them all from this server', async () => {
    const user = await createTestUser('CUSTOMER');
    try {
      const check = () =>
        request(server).post('/api/me/email/verified').set('Authorization', bearer(user)).send({});
      expectError(await check(), 400, 'VALIDATION_ERROR');
      expectRateLimited(await check());
    } finally {
      await deleteTestUser(user);
    }
  });
});

describe('invite accept limiter', () => {
  it('store and owner invite accepts count against one limit, so guesses cannot be split across them', async () => {
    const user = await createTestUser('CUSTOMER');
    const acceptAt = (path: string) =>
      request(server)
        .post(path)
        .set('Authorization', bearer(user))
        .send({ token: 'x'.repeat(43) });
    try {
      expectError(await acceptAt('/api/me/invites/accept'), 404, 'NOT_FOUND');
      expectError(await acceptAt('/api/me/brand-invites/accept'), 404, 'NOT_FOUND');
      expectRateLimited(await acceptAt('/api/me/brand-invites/accept'));
      expectRateLimited(await acceptAt('/api/me/invites/accept'));
    } finally {
      await deleteTestUser(user);
    }
  });
});

describe('pickup verify limiter (P6.2)', () => {
  it('counts every code check by a staff account, refused ones too, and answers 429 past the limit', async () => {
    const storeId = await oldestStoreId();
    const check = () =>
      request(server)
        .post(`/api/stores/${storeId}/orders/verify-pickup`)
        .set('Authorization', bearer(staff))
        .send({});
    for (let i = 0; i < PICKUP_VERIFY_MAX; i += 1)
      expectError(await check(), 400, 'VALIDATION_ERROR');
    expectRateLimited(await check());
    // The collect route shares the count: a wrong code there is a guess too.
    expectRateLimited(
      await request(server)
        .post(`/api/stores/${storeId}/orders/${randomUUID()}/collect`)
        .set('Authorization', bearer(staff))
        .send({}),
    );
  });
});

// Security scan F5 (23 December 2026): the per-window limit alone let two free accounts spend Supabase's shared budget
// for code checks every few minutes. Its own app, with only the hourly bound on.
describe('email code hourly limiter', () => {
  it("refuses checks past the hour's bound, with a wait of more than the short window", async () => {
    vi.resetModules();
    process.env.RATE_LIMIT_EMAIL_CODE_MAX = '0';
    process.env.RATE_LIMIT_EMAIL_CODE_HOURLY_MAX = '1';
    const { createApp } = await import('../../src/app.js');
    const hourly = createApp().listen(0, '127.0.0.1');
    await once(hourly, 'listening');
    const user = await createTestUser('CUSTOMER');
    try {
      const check = () =>
        request(hourly).post('/api/me/email/verified').set('Authorization', bearer(user)).send({});
      expectError(await check(), 400, 'VALIDATION_ERROR');
      const refused = await check();
      expectRateLimited(refused);
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(60);
    } finally {
      process.env.RATE_LIMIT_EMAIL_CODE_MAX = String(EMAIL_CODE_MAX);
      process.env.RATE_LIMIT_EMAIL_CODE_HOURLY_MAX = '0';
      await new Promise<void>((resolve) => hourly.close(() => resolve()));
      await deleteTestUser(user);
    }
  });
});
