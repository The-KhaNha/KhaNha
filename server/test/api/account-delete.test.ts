import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { accountsHandler } from '../../src/jobs/accounts';
import { PAYMENT_LOOKBACK_HOURS } from '../../src/jobs/reconcile';
import type { QueueMessage } from '../../src/jobs/runner';
import type { TablesInsert } from '../../src/types/database';
import { logger } from '../../src/utils/logger';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { activePolicyVersion } from '../setup/payments';
import {
  createTestUser,
  deleteAccountByEmail,
  deleteOrders,
  deleteTestUser,
  expectError,
  localSql,
  testAuthMatrix,
  throwawayClient,
  type TestUser,
} from '../setup/helpers';
import {
  auth,
  moveStatus,
  orderBody,
  placeOrder,
  storeId,
  useOrdersFixture,
} from '../setup/orders';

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

  it("clears a rating's comment and tags and keeps its stars, so scores do not move", async () => {
    const user = await fresh();
    const orderId = await collectedOrder(user);
    const { data: review } = await supabaseAdmin
      .from('store_reviews')
      .insert({
        order_id: orderId,
        store_id: storeId,
        user_id: user.id,
        rating: 4,
        comment: 'Ask for Ravi, he knows my order',
        tags: ['quick'],
      })
      .select('id')
      .single()
      .throwOnError();
    try {
      expect((await deleteMe(user)).status).toBe(204);
      const { data: after } = await supabaseAdmin
        .from('store_reviews')
        .select('rating, comment, tags, status')
        .eq('id', review.id)
        .single()
        .throwOnError();
      expect(after).toEqual({ rating: 4, comment: null, tags: [], status: 'PUBLISHED' });
    } finally {
      // The review references the order, which afterAll deletes.
      await supabaseAdmin.from('store_reviews').delete().eq('id', review.id).throwOnError();
    }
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

  // /break, 23 December 2026: an abandoned checkout keeps its payment CREATED (nothing expires it), so anyone who once
  // opened Pay and left was refused for good. Past the reconciler's lookback it can no longer settle.
  it('an abandoned checkout holds deletion up only while its payment could still settle', async () => {
    const user = await fresh();
    const started = await api()
      .post('/api/checkout')
      .set(auth(user.token))
      .send({
        ...orderBody(),
        idempotencyKey: randomUUID(),
        policyVersion: await activePolicyVersion(storeId),
      });
    expect(started.status).toBe(201);
    const id = (started.body as { order: { id: string } }).order.id;
    expect((await api().post(`/api/orders/${id}/abandon`).set(auth(user.token))).status).toBe(200);
    const age = (hours: number) =>
      supabaseAdmin
        .from('orders')
        .update({ hold_expires_at: new Date(Date.now() - hours * 3_600_000).toISOString() })
        .eq('id', id)
        .throwOnError();
    await age(1);
    expectError(await deleteMe(user), 409, 'ACCOUNT_IN_USE');
    await age(PAYMENT_LOOKBACK_HOURS + 1);
    expect((await deleteMe(user)).status).toBe(204);
  });

  it("the deletion's lookback is the reconciler's", () => {
    const sql = readFileSync(
      join(__dirname, '../../supabase/migrations/20261223110000_break_fixes.sql'),
      'utf8',
    );
    expect(sql).toContain(`interval '${PAYMENT_LOOKBACK_HOURS} hours'`);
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

  it('when Supabase Auth fails, the deletion stands and q_accounts finishes the auth user', async () => {
    const user = await fresh();
    vi.spyOn(supabaseAdmin.auth.admin, 'deleteUser').mockResolvedValueOnce({
      data: { user: null },
      error: Object.assign(new Error('auth down'), { status: 500 }),
    } as unknown as Awaited<ReturnType<typeof supabaseAdmin.auth.admin.deleteUser>>);

    expect((await deleteMe(user)).status).toBe(204);
    expect((await profileOf(user)).deleted_at).not.toBeNull();
    expectError(await api().get('/api/auth/me').set(auth(user.token)), 401, 'UNAUTHORIZED');
    const before = await supabaseAdmin.auth.admin.getUserById(user.id);
    expect(before.data.user?.email).toBe(user.email);

    // The event reached the worker's queue in the deletion's transaction.
    const queued = localSql<{ n: number }>(
      `select count(*)::int as n from pgmq.q_q_accounts where message ->> 'aggregateId' = '${user.id}'`,
    );
    expect(queued[0]?.n).toBe(1);

    vi.restoreAllMocks();
    const message = (type: string) =>
      ({
        msgId: 1,
        attempt: 1,
        enqueuedAt: new Date().toISOString(),
        event: { type, aggregateId: user.id },
      }) as unknown as QueueMessage<unknown>;
    const ctx = { log: logger, signal: new AbortController().signal };
    await accountsHandler.handle(message('account.deleted'), ctx);
    const after = await supabaseAdmin.auth.admin.getUserById(user.id);
    expect(after.data.user?.email).not.toBe(user.email);
    // A second delivery (at least once) changes nothing and does not fail.
    await expect(accountsHandler.handle(message('account.deleted'), ctx)).resolves.toBeUndefined();
  });

  it('refuses an order inserted for a deleted account (a checkout already past requireAuth)', async () => {
    const [gone, live] = await Promise.all([fresh(), fresh()]);
    expect((await deleteMe(gone)).status).toBe(204);
    // BEFORE INSERT runs ahead of the not-null checks: the deleted account is refused first, a live one gets as far as
    // the missing columns.
    const insert = (user: TestUser) =>
      supabaseAdmin
        .from('orders')
        .insert({ user_id: user.id } as unknown as TablesInsert<'orders'>);
    expect((await insert(gone)).error?.message).toBe('UNAUTHORIZED');
    expect((await insert(live)).error?.message).toMatch(/null value/);
  });

  it('refuses a review written for a deleted account (a submit already past requireAuth)', async () => {
    const [gone, live] = await Promise.all([fresh(), fresh()]);
    expect((await deleteMe(gone)).status).toBe(204);
    // The profile is checked before the order: the deleted account is refused first, a live one reaches the order.
    const submit = (user: TestUser) =>
      supabaseAdmin.rpc('submit_review', {
        p_order_id: randomUUID(),
        p_user_id: user.id,
        p_rating: 5,
      });
    expect((await submit(gone)).error?.message).toBe('UNAUTHORIZED');
    expect((await submit(live)).error?.message).toBe('NOT_FOUND');
  });

  it('is scoped to the caller: another account is untouched', async () => {
    const [user, other] = await Promise.all([fresh(), fresh()]);
    expect((await deleteMe(user)).status).toBe(204);
    expect(await profileOf(other)).toMatchObject({ email: other.email, deleted_at: null });
    expect(storeId).toBeTruthy();
  });
});
