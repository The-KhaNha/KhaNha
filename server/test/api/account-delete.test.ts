import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createTestUser,
  deleteAccountByEmail,
  deleteOrders,
  deleteTestUser,
  expectError,
  testAuthMatrix,
  throwawayClient,
  type TestUser,
} from '../setup/helpers';
import { auth, moveStatus, placeOrder, storeId, useOrdersFixture } from '../setup/orders';

// DELETE /api/me (ROADMAP P9.4): delete_own_account anonymises the account and its orders, then the auth user is
// soft-deleted. The orders stay, for the money and the café's history.
useOrdersFixture();

const made: TestUser[] = [];
const brands: string[] = [];
const reRegistered: string[] = [];

async function fresh(role?: 'ADMIN' | 'STAFF'): Promise<TestUser> {
  const user = await createTestUser(role);
  made.push(user);
  return user;
}

const deleteMe = (user: TestUser) => api().delete('/api/me').set(auth(user.token));

async function profileOf(user: TestUser) {
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('name, email, phone, deleted_at')
    .eq('id', user.id)
    .single()
    .throwOnError();
  return data;
}

async function collectedOrder(user: TestUser, note?: string): Promise<string> {
  const placed = await placeOrder(user, note ? { note } : {});
  expect(placed.status).toBe(201);
  const id = (placed.body as { order: { id: string } }).order.id;
  for (const status of ['PREPARING', 'READY', 'COLLECTED'] as const)
    expect((await moveStatus(id, status)).status).toBe(200);
  return id;
}

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  await deleteOrders(
    'user_id',
    made.map((u) => u.id),
  );
  await supabaseAdmin
    .from('complaints')
    .delete()
    .in(
      'user_id',
      made.map((u) => u.id),
    );
  if (brands.length) await supabaseAdmin.from('brands').delete().in('id', brands).throwOnError();
  for (const user of made) await deleteTestUser(user);
  for (const email of reRegistered) await deleteAccountByEmail(email);
}, 30_000);

testAuthMatrix('DELETE /api/me', (http) => http.delete('/api/me'));

describe('DELETE /api/me', () => {
  it('anonymises the account and its orders, keeps the orders, and ends the sign-in', async () => {
    const user = await fresh();
    const orderId = await collectedOrder(user, 'no sugar please');
    const { data: before } = await supabaseAdmin
      .from('orders')
      .select('total_paise')
      .eq('id', orderId)
      .single()
      .throwOnError();
    await supabaseAdmin
      .from('push_subscriptions')
      .insert({
        user_id: user.id,
        endpoint: `https://push.example.test/${randomUUID()}`,
        p256dh: 'k',
        auth: 'a',
        user_agent: 'test',
      })
      .throwOnError();

    expect((await deleteMe(user)).status).toBe(204);

    const profile = await profileOf(user);
    expect(profile).toMatchObject({ name: 'Deleted customer', phone: null });
    expect(profile.deleted_at).not.toBeNull();
    expect(profile.email).not.toBe(user.email);

    const { data: order } = await supabaseAdmin
      .from('orders')
      .select('customer_name, customer_phone, note, status, total_paise')
      .eq('id', orderId)
      .single()
      .throwOnError();
    expect(order).toEqual({
      customer_name: 'Deleted customer',
      customer_phone: null,
      note: null,
      status: 'COLLECTED',
      total_paise: before.total_paise,
    });

    const { count: devices } = await supabaseAdmin
      .from('push_subscriptions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .throwOnError();
    expect(devices).toBe(0);

    // One event, with ids and counts only.
    const { data: events } = await supabaseAdmin
      .from('domain_events')
      .select('payload')
      .eq('type', 'account.deleted')
      .eq('aggregate_id', user.id)
      .throwOnError();
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(user.email);

    // The token still inside its hour is refused at once, and the password signs in no more.
    const me = await api().get('/api/auth/me').set(auth(user.token));
    expectError(me, 401, 'UNAUTHORIZED');
    const { error } = await throwawayClient().auth.signInWithPassword({
      email: user.email,
      password: user.password,
    });
    expect(error).not.toBeNull();

    // The email is free for a new account.
    const again = await api().post('/api/auth/register').send({
      name: 'Back Again',
      email: user.email,
      phone: '9123456780',
      password: user.password,
    });
    expect(again.status).toBe(201);
    reRegistered.push(user.email);
  });

  it('takes a staff member off their stores, with an audit row naming them', async () => {
    const user = await fresh('STAFF');
    expect((await deleteMe(user)).status).toBe(204);

    const { count } = await supabaseAdmin
      .from('store_memberships')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .throwOnError();
    expect(count).toBe(0);
    const { data: audit } = await supabaseAdmin
      .from('audit_log')
      .select('actor_id, action')
      .eq('action', 'membership.changed')
      .eq('actor_id', user.id)
      .throwOnError();
    expect(audit).toHaveLength(1);
  });

  it('refuses while an order is live, and changes nothing', async () => {
    const user = await fresh();
    expect((await placeOrder(user)).status).toBe(201);
    expectError(await deleteMe(user), 409, 'ACCOUNT_IN_USE');
    expect(await profileOf(user)).toMatchObject({
      name: 'Test User',
      email: user.email,
      deleted_at: null,
    });
  });

  it('refuses an admin', async () => {
    const user = await fresh('ADMIN');
    expectError(await deleteMe(user), 409, 'ACCOUNT_IN_USE');
  });

  it('refuses a brand owner', async () => {
    const user = await fresh();
    const { data: brand } = await supabaseAdmin
      .from('brands')
      .insert({ name: 'Deletion Test', slug: `del-${randomUUID().slice(0, 8)}`, owner_id: user.id })
      .select('id')
      .single()
      .throwOnError();
    brands.push(brand.id);
    expectError(await deleteMe(user), 409, 'ACCOUNT_IN_USE');
  });

  it('refuses while a complaint is open', async () => {
    const user = await fresh();
    await supabaseAdmin
      .from('complaints')
      .insert({
        user_id: user.id,
        kind: 'OTHER',
        body: 'A question for the officer.',
        status: 'ESCALATED',
        escalation_reason: 'GRIEVANCE_OFFICER',
        escalated_at: new Date().toISOString(),
      })
      .throwOnError();
    expectError(await deleteMe(user), 409, 'ACCOUNT_IN_USE');
  });

  it('when the auth delete fails, answers 503 and the same sign-in can finish it', async () => {
    const user = await fresh();
    const real = supabaseAdmin.auth.admin.deleteUser.bind(supabaseAdmin.auth.admin);
    const spy = vi.spyOn(supabaseAdmin.auth.admin, 'deleteUser').mockResolvedValueOnce({
      data: { user: null },
      error: Object.assign(new Error('auth down'), { status: 500 }),
    } as unknown as Awaited<ReturnType<typeof real>>);

    expect((await deleteMe(user)).status).toBe(503);
    expect((await profileOf(user)).deleted_at).not.toBeNull();
    // Anything else is refused already; only the retry gets through.
    expectError(await api().get('/api/auth/me').set(auth(user.token)), 401, 'UNAUTHORIZED');

    spy.mockImplementation(real);
    expect((await deleteMe(user)).status).toBe(204);
    const { data } = await supabaseAdmin.auth.admin.getUserById(user.id);
    expect(data.user?.email).not.toBe(user.email);
  });

  it('is scoped to the caller: another account is untouched', async () => {
    const [user, other] = await Promise.all([fresh(), fresh()]);
    expect((await deleteMe(user)).status).toBe(204);
    expect(await profileOf(other)).toMatchObject({ email: other.email, deleted_at: null });
    expect(storeId).toBeTruthy();
  });
});
