// Local only: admin MFA (P7.4a PR 04). Loads its own copy of the app with ADMIN_MFA_REQUIRED on (the other suites run
// with it off): an ADMIN signed in with a password only is a customer everywhere and admin routes answer
// MFA_REQUIRED; after a TOTP code (an aal2 token) the same account is an admin again.
import request from 'supertest';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createTestUser,
  deleteTestUser,
  oldestStoreId,
  signInAgain,
  signInWithSecondFactor,
  type TestUser,
} from '../setup/helpers';

let server: Server;
let admin: TestUser;
let customer: TestUser;
let aal2 = '';
/** The admin signed in with a password only, after enrolling: Supabase ends older sessions when a factor is added. */
let aal1 = '';
const before = process.env.ADMIN_MFA_REQUIRED;

beforeAll(async () => {
  vi.resetModules();
  process.env.ADMIN_MFA_REQUIRED = 'true';
  const { createApp } = await import('../../src/app.js');
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  [admin, customer] = await Promise.all([createTestUser('ADMIN'), createTestUser()]);
  aal2 = (await signInWithSecondFactor(admin)).token;
  aal1 = (await signInAgain(admin)).token;
}, 60_000);

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  process.env.ADMIN_MFA_REQUIRED = before;
  vi.resetModules();
  await Promise.all([deleteTestUser(admin), deleteTestUser(customer)]);
});

const as = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('an admin without the second factor', () => {
  it.each([
    [
      'GET /api/admin/settings',
      (t: string) => request(server).get('/api/admin/settings').set(as(t)),
    ],
    ['GET /api/admin/brands', (t: string) => request(server).get('/api/admin/brands').set(as(t))],
    [
      'POST /api/admin/brands',
      (t: string) => request(server).post('/api/admin/brands').set(as(t)).send({ name: 'Nope' }),
    ],
    ['GET /api/admin/flags', (t: string) => request(server).get('/api/admin/flags').set(as(t))],
    ['GET /api/admin/audit', (t: string) => request(server).get('/api/admin/audit').set(as(t))],
    [
      'GET /api/admin/stores/whatsapp',
      (t: string) => request(server).get('/api/admin/stores/whatsapp').set(as(t)),
    ],
    ['GET /api/admin/reviews', (t: string) => request(server).get('/api/admin/reviews').set(as(t))],
    [
      'PATCH /api/admin/reviews/:id',
      (t: string) =>
        request(server)
          .patch('/api/admin/reviews/00000000-0000-4000-8000-000000000000')
          .set(as(t))
          .send({ status: 'HIDDEN', reason: 'x' }),
    ],
    [
      'PATCH /api/admin/stores/:storeId/whatsapp',
      (t: string) =>
        request(server)
          .patch('/api/admin/stores/00000000-0000-4000-8000-000000000000/whatsapp')
          .set(as(t))
          .send({ phoneNumberId: null, number: null, status: 'OFF' }),
    ],
    ['GET /api/admin/stores', (t: string) => request(server).get('/api/admin/stores').set(as(t))],
    [
      'POST /api/admin/stores/:storeId/suspend',
      (t: string) =>
        request(server)
          .post('/api/admin/stores/00000000-0000-4000-8000-000000000000/suspend')
          .set(as(t))
          .send({ reason: 'Support check' }),
    ],
    [
      'POST /api/admin/stores/:storeId/restore',
      (t: string) =>
        request(server)
          .post('/api/admin/stores/00000000-0000-4000-8000-000000000000/restore')
          .set(as(t))
          .send({ reason: 'Support check' }),
    ],
    [
      'POST /api/admin/stores/:storeId/archive',
      (t: string) =>
        request(server)
          .post('/api/admin/stores/00000000-0000-4000-8000-000000000000/archive')
          .set(as(t))
          .send({ reason: 'Support check' }),
    ],
    [
      'POST /api/admin/brands/:brandId/archive',
      (t: string) =>
        request(server)
          .post('/api/admin/brands/00000000-0000-4000-8000-000000000000/archive')
          .set(as(t))
          .send({ confirmName: 'Nope', reason: 'Support check' }),
    ],
    [
      'GET /api/admin/stores/:storeId/view',
      (t: string) =>
        request(server)
          .get('/api/admin/stores/00000000-0000-4000-8000-000000000000/view')
          .set(as(t)),
    ],
  ])('%s is 403 MFA_REQUIRED', async (_label, send) => {
    const res = await send(aal1);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('MFA_REQUIRED');
  });

  it("holds no admin standing at a store either: reading a store's audit as support is refused like a customer's", async () => {
    const storeId = await oldestStoreId();
    const res = await request(server).get(`/api/stores/${storeId}/audit`).set(as(aal1));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    const asAdmin = await request(server).get(`/api/stores/${storeId}/audit`).set(as(aal2));
    expect(asAdmin.status).toBe(200);
  });

  it('still learns it is an admin from /auth/me, so the app can ask for the code', async () => {
    const res = await request(server).get('/api/auth/me').set(as(aal1));
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('ADMIN');
  });
});

describe('the same admin after a TOTP code (aal2)', () => {
  it('reaches the admin routes', async () => {
    expect((await request(server).get('/api/admin/settings').set(as(aal2))).status).toBe(200);
    expect((await request(server).get('/api/admin/brands').set(as(aal2))).status).toBe(200);
  });
});

describe('everyone else', () => {
  it('a customer is still 403 FORBIDDEN on admin routes, not asked for a code', async () => {
    const res = await request(server).get('/api/admin/settings').set(as(customer.token));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});
