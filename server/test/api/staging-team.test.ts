// Local only: the staging team tool (GET/PUT /api/admin/staging/team). An admin puts any account, another admin
// included, on any store's team with no invite; the routes do not exist in production.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { env } from '../../src/utils/env';
import { removeMember } from '../../src/services/team.service';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createStoreMember,
  createTestUser,
  deleteTestStores,
  expectError,
  testAuthMatrix,
  type TestUser,
} from '../setup/helpers';

const tag = randomUUID().slice(0, 8);
let admin: TestUser;
let otherAdmin: TestUser;
let storeId: string;
let brandId: string;
const users: TestUser[] = [];
const appEnv = env.APP_ENV;

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
const list = (user: TestUser = admin) => api().get('/api/admin/staging/team').set(auth(user));
const assign = (body: object, user: TestUser = admin) =>
  api().put('/api/admin/staging/team').set(auth(user)).send(body);

beforeAll(async () => {
  admin = await createTestUser('ADMIN');
  otherAdmin = await createTestUser('ADMIN');
  users.push(admin, otherAdmin);
  const brand = await api()
    .post('/api/admin/brands')
    .set(auth(admin))
    .send({ name: `Staging Team ${tag}`, slug: `staging-team-${tag}` });
  expect(brand.status, JSON.stringify(brand.body)).toBe(201);
  brandId = brand.body.brand.id;
  const { data: store } = await supabaseAdmin
    .from('stores')
    .insert({
      brand_id: brandId,
      name: `Branch ${tag}`,
      slug: `staging-team-branch-${tag}`,
      status: 'ACTIVE',
      description: 'Staging team test branch',
      tagline: 'Test',
    })
    .select('id')
    .single()
    .throwOnError();
  storeId = store.id;
}, 60_000);

afterEach(() => {
  vi.restoreAllMocks();
  env.APP_ENV = appEnv;
});

afterAll(async () => {
  await supabaseAdmin.from('domain_events').delete().eq('aggregate_id', brandId).throwOnError();
  const { data: stores } = await supabaseAdmin
    .from('stores')
    .select('id')
    .eq('brand_id', brandId)
    .throwOnError();
  await deleteTestStores(
    stores.map((s) => s.id),
    [brandId],
    users,
  );
});

testAuthMatrix('GET /api/admin/staging/team', (http) => http.get('/api/admin/staging/team'));
testAuthMatrix('PUT /api/admin/staging/team', (http) =>
  http.put('/api/admin/staging/team').send({ userId: randomUUID(), storeId: randomUUID() }),
);

describe('who may use it', () => {
  it('only a platform admin: a store manager is 403', async () => {
    const manager = await createStoreMember(storeId, 'MANAGER');
    users.push(manager);
    expectError(await list(manager), 403, 'FORBIDDEN');
    expectError(
      await assign({ userId: manager.id, storeId, role: 'OWNER' }, manager),
      403,
      'FORBIDDEN',
    );
  });

  it('in production neither route exists, even for an admin', async () => {
    env.APP_ENV = 'production';
    expectError(await list(), 404, 'NOT_FOUND');
    expectError(await assign({ userId: otherAdmin.id, storeId, role: 'STAFF' }), 404, 'NOT_FOUND');
    const { data } = await supabaseAdmin
      .from('store_memberships')
      .select('id')
      .eq('user_id', otherAdmin.id)
      .throwOnError();
    expect(data).toEqual([]);
  });
});

describe('GET /api/admin/staging/team', () => {
  it('lists accounts admins first, and stores without brand templates, uncached', async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const roles: string[] = res.body.people.map((p: { role: string }) => p.role);
    expect(roles.indexOf('CUSTOMER')).toBeGreaterThan(roles.lastIndexOf('ADMIN'));
    expect(res.body.people).toContainEqual({
      id: otherAdmin.id,
      name: expect.any(String),
      email: otherAdmin.email,
      role: 'ADMIN',
    });
    const mine = res.body.stores.filter(
      (s: { brandName: string }) => s.brandName === `Staging Team ${tag}`,
    );
    expect(mine).toEqual([
      { id: storeId, name: `Branch ${tag}`, brandName: `Staging Team ${tag}` },
    ]);
  });
});

describe('PUT /api/admin/staging/team', () => {
  const membership = async (userId: string) =>
    (
      await supabaseAdmin
        .from('store_memberships')
        .select('role')
        .eq('user_id', userId)
        .eq('store_id', storeId)
        .maybeSingle()
        .throwOnError()
    ).data;

  it('makes an admin STAFF, then MANAGER of the same store (one row), and they can open the board', async () => {
    expect((await assign({ userId: otherAdmin.id, storeId, role: 'STAFF' })).status).toBe(204);
    expect(await membership(otherAdmin.id)).toEqual({ role: 'STAFF' });
    expect((await assign({ userId: otherAdmin.id, storeId, role: 'MANAGER' })).status).toBe(204);
    expect(await membership(otherAdmin.id)).toEqual({ role: 'MANAGER' });

    const me = await api().get('/api/auth/me').set(auth(otherAdmin));
    expect(me.body.user.role).toBe('ADMIN');
    expect(me.body.user.memberships).toContainEqual(
      expect.objectContaining({ storeId, role: 'MANAGER' }),
    );
    // The change is audited with the assigning admin as the actor.
    const { data: audit } = await supabaseAdmin
      .from('audit_log')
      .select('actor_id')
      .eq('entity_type', 'membership')
      .eq('actor_id', admin.id)
      .throwOnError();
    expect(audit.length).toBeGreaterThanOrEqual(2);
  });

  it('leaves the owner as it was when the open invite cannot be closed', async () => {
    const from = supabaseAdmin.from.bind(supabaseAdmin);
    vi.spyOn(supabaseAdmin, 'from').mockImplementation(((table: 'brands') => {
      if (String(table) === 'brand_invites') throw new Error('database down');
      return from(table);
    }) as typeof supabaseAdmin.from);
    expect((await assign({ userId: otherAdmin.id, storeId, role: 'OWNER' })).status).toBe(500);
    vi.restoreAllMocks();
    const { data: brand } = await supabaseAdmin
      .from('brands')
      .select('owner_id')
      .eq('id', brandId)
      .single()
      .throwOnError();
    expect(brand.owner_id).toBeNull();
  });

  it('a manager’s removal of STAFF does not delete a member promoted meanwhile', async () => {
    const member = await createStoreMember(storeId, 'STAFF');
    users.push(member);
    const { data: row } = await supabaseAdmin
      .from('store_memberships')
      .select('id')
      .eq('user_id', member.id)
      .eq('store_id', storeId)
      .single()
      .throwOnError();
    expect((await assign({ userId: member.id, storeId, role: 'MANAGER' })).status).toBe(204);
    // What the removal read just before the promotion.
    const stale = { data: { role: 'STAFF', user_id: member.id } };
    const query = { select: () => query, eq: () => query, maybeSingle: () => query, throwOnError };
    async function throwOnError() {
      return stale;
    }
    vi.spyOn(supabaseAdmin, 'from').mockReturnValueOnce(query as never);
    const ctx = { actor: { id: admin.id, role: 'MANAGER' }, requestId: randomUUID() };
    await expect(
      removeMember(storeId, row.id, admin.id, false, ctx as never),
    ).rejects.toMatchObject({ status: 404 });
    expect(await membership(member.id)).toEqual({ role: 'MANAGER' });
  });

  it('makes an admin the OWNER of the store’s brand, which an owner invite refuses, and closes its open invite', async () => {
    const invited = await api()
      .post(`/api/admin/brands/${brandId}/invites`)
      .set(auth(admin))
      .send({ email: `owner-${tag}@example.test` });
    expect(invited.status, JSON.stringify(invited.body)).toBe(201);
    expect((await assign({ userId: otherAdmin.id, storeId, role: 'OWNER' })).status).toBe(204);
    const { data: open } = await supabaseAdmin
      .from('brand_invites')
      .select('id')
      .eq('brand_id', brandId)
      .is('revoked_at', null)
      .throwOnError();
    expect(open).toEqual([]);
    const { data: brand } = await supabaseAdmin
      .from('brands')
      .select('owner_id')
      .eq('id', brandId)
      .single()
      .throwOnError();
    expect(brand.owner_id).toBe(otherAdmin.id);
    const me = await api().get('/api/auth/me').set(auth(otherAdmin));
    expect(me.body.user.ownedBrands).toContainEqual(expect.objectContaining({ id: brandId }));
  });

  it('an unknown account or store is 404 and changes nothing', async () => {
    expectError(await assign({ userId: randomUUID(), storeId, role: 'STAFF' }), 404, 'NOT_FOUND');
    expectError(
      await assign({ userId: otherAdmin.id, storeId: randomUUID(), role: 'STAFF' }),
      404,
      'NOT_FOUND',
    );
  });

  it.each([
    [{ userId: 'nope', storeId: randomUUID(), role: 'STAFF' }],
    [{ userId: randomUUID(), storeId: randomUUID(), role: 'ADMIN' }],
    [{ userId: randomUUID(), role: 'STAFF' }],
  ])('a bad body %j is 400', async (body) => {
    expectError(await assign(body), 400, 'VALIDATION_ERROR');
  });
});
