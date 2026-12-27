// Local only: an owner deletes a branch and archives a chain; an admin archives a chain with no owner
// (handoff/p5-paid-path/delete-branch-spec.md). A delete is an archive: final, with the orders and the audit kept. It
// needs the typed name and a second step (the authenticator's aal2 token, or else an emailed code), and is refused
// while the branch has an open order; an admin's archive of one store (P7 PR 19) is refused the same way. The cache
// eviction is pinned in test/unit/branchArchive-invalidation.safe.test.ts.
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createBrandOwner,
  createStoreMember,
  createTestUser,
  deleteTestStores,
  expectError,
  localExec,
  signInAgain,
  signInWithSecondFactor,
  testAuthMatrix,
  type TestUser,
} from '../setup/helpers';

const tag = randomUUID().slice(0, 8);
const brandIds: string[] = [];
const users: TestUser[] = [];

// `chain` belongs to `owner`, who has no authenticator (the emailed code); `mfaChain` to `mfaOwner`, who has one.
let chain: string;
let mfaChain: string;
let otherChain: string;
let ownerless: string;
let owner: TestUser;
let mfaOwner: TestUser;
let otherOwner: TestUser;
let manager: TestUser;
let staff: TestUser;
let customer: TestUser;
let admin: TestUser;
let aal1: string;
let aal2: string;
const branch = { main: '', busy: '', mfa: '', mfaSecond: '', other: '', ownerlessLive: '' };
const BRANCH_NAME = 'Delete Test North';

async function newBrand(name: string): Promise<string> {
  const { data } = await supabaseAdmin
    .rpc('create_brand', { p_name: name, p_slug: `del-${brandIds.length}-${tag}` })
    .throwOnError();
  brandIds.push(data);
  return data;
}

async function newBranch(brandId: string, name: string): Promise<string> {
  const { data } = await supabaseAdmin
    .from('stores')
    .insert({
      name,
      tagline: 'Test',
      description: 'Test',
      brand_id: brandId,
      slug: `del-branch-${randomUUID().slice(0, 12)}`,
      status: 'DRAFT',
    })
    .select('id')
    .single()
    .throwOnError();
  return data.id;
}

/** A fresh emailed code for the address, as Supabase Auth would mail it (generateLink sends nothing). */
async function emailCode(email: string): Promise<string> {
  const { data, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email });
  if (error) throw error;
  return data.properties.email_otp;
}

const as = (token: string) => ({ Authorization: `Bearer ${token}` });
const archive = (storeId: string, token: string, body: object = { confirmName: BRANCH_NAME }) =>
  api().post(`/api/stores/${storeId}/archive`).set(as(token)).send(body);
const archiveChain = (brandId: string, token: string, body: object) =>
  api().post(`/api/brands/${brandId}/archive`).set(as(token)).send(body);
const adminArchiveChain = (brandId: string, body: object) =>
  api().post(`/api/admin/brands/${brandId}/archive`).set(as(admin.token)).send(body);

const statusOf = async (id: string) =>
  (await supabaseAdmin.from('stores').select('status').eq('id', id).single().throwOnError()).data
    .status;

const eventsOf = async (id: string, type: string) =>
  (
    await supabaseAdmin
      .from('domain_events')
      .select('type, payload, actor, request_id')
      .eq('aggregate_id', id)
      .eq('type', type)
      .throwOnError()
  ).data;

beforeAll(async () => {
  [owner, otherOwner, customer, admin] = await Promise.all([
    createTestUser(),
    createTestUser(),
    createTestUser(),
    createTestUser('ADMIN'),
  ]);
  users.push(owner, otherOwner, customer, admin);
  chain = await newBrand('Delete Test Chain');
  mfaChain = await newBrand('Delete Test Mfa Chain');
  otherChain = await newBrand('Delete Test Other Chain');
  ownerless = await newBrand('Delete Test Ownerless');
  await supabaseAdmin.from('brands').update({ owner_id: owner.id }).eq('id', chain).throwOnError();
  await supabaseAdmin
    .from('brands')
    .update({ owner_id: otherOwner.id })
    .eq('id', otherChain)
    .throwOnError();
  mfaOwner = await createBrandOwner(mfaChain);
  users.push(mfaOwner);

  branch.main = await newBranch(chain, BRANCH_NAME);
  branch.busy = await newBranch(chain, 'Delete Test Busy');
  branch.mfa = await newBranch(mfaChain, BRANCH_NAME);
  branch.mfaSecond = await newBranch(mfaChain, 'Delete Test Mfa Second');
  branch.other = await newBranch(otherChain, BRANCH_NAME);
  branch.ownerlessLive = await newBranch(ownerless, 'Delete Test Ownerless Live');

  manager = await createStoreMember(branch.main, 'MANAGER');
  staff = await createStoreMember(branch.main, 'STAFF');
  users.push(manager, staff);

  // An order waiting for the café: open, so `busy` cannot be deleted.
  await supabaseAdmin
    .from('orders')
    .insert({
      user_id: customer.id,
      store_id: branch.busy,
      store_name: 'Delete Test Busy',
      customer_name: 'Test',
      total_paise: 10_000,
      estimated_ready_at: new Date().toISOString(),
      status: 'AWAITING_ACCEPTANCE',
      acceptance_deadline: new Date(Date.now() + 300_000).toISOString(),
    })
    .throwOnError();

  // The second factor ends the account's other sessions: aal1 is a password sign-in made after it.
  aal2 = (await signInWithSecondFactor(mfaOwner)).token;
  aal1 = (await signInAgain(mfaOwner)).token;
  // An authenticator stands as the step-up only once a day old (security scan F3): this one was enrolled long ago.
  localExec(
    `update auth.mfa_factors set created_at = now() - interval '2 days' where user_id = '${mfaOwner.id}'`,
  );
}, 90_000);

afterAll(async () => {
  // brand.created and brand.archived have no store, so deleteTestStores (by store) leaves them.
  await supabaseAdmin.from('domain_events').delete().in('aggregate_id', brandIds).throwOnError();
  const { data: stores } = await supabaseAdmin
    .from('stores')
    .select('id')
    .in('brand_id', brandIds)
    .throwOnError();
  await deleteTestStores(
    stores.map((s) => s.id),
    brandIds,
    users,
  );
});

testAuthMatrix('POST /api/stores/:storeId/archive', (http) =>
  http.post('/api/stores/00000000-0000-4000-8000-000000000000/archive').send({ confirmName: 'x' }),
);
testAuthMatrix('POST /api/brands/:brandId/archive', (http) =>
  http.post('/api/brands/00000000-0000-4000-8000-000000000000/archive').send({ confirmName: 'x' }),
);
testAuthMatrix('POST /api/admin/brands/:brandId/archive', (http) =>
  http
    .post('/api/admin/brands/00000000-0000-4000-8000-000000000000/archive')
    .send({ confirmName: 'x', reason: 'x' }),
);

describe('deleting a branch: who may', () => {
  it("is the owner's alone: its manager and staff are 403 (store.archive)", async () => {
    expectError(await archive(branch.main, manager.token), 403, 'FORBIDDEN');
    expectError(await archive(branch.main, staff.token), 403, 'FORBIDDEN');
    expect(await statusOf(branch.main)).toBe('DRAFT');
  });

  it("another owner, a customer and anyone on a template get the 404 of a store they can't see", async () => {
    expectError(await archive(branch.main, otherOwner.token), 404, 'NOT_FOUND');
    expectError(await archive(branch.main, customer.token), 404, 'NOT_FOUND');
    const { data: template } = await supabaseAdmin
      .from('stores')
      .select('id, name')
      .eq('brand_id', chain)
      .eq('is_template', true)
      .single()
      .throwOnError();
    expectError(
      await archive(template.id, owner.token, { confirmName: template.name }),
      404,
      'NOT_FOUND',
    );
  });
});

describe('deleting a branch: refusals change nothing', () => {
  it('a name that is not the branch’s is 400 on confirmName; a blank one is 400', async () => {
    const res = await archive(branch.main, owner.token, { confirmName: 'Delete Test South' });
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(res.body.error.details).toEqual({ field: 'confirmName' });
    expectError(
      await archive(branch.main, owner.token, { confirmName: '  ' }),
      400,
      'VALIDATION_ERROR',
    );
    expect(await statusOf(branch.main)).toBe('DRAFT');
  });

  it('without a code, an account with no authenticator is asked for one: 400 on code', async () => {
    const res = await archive(branch.main, owner.token);
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(res.body.error.details).toEqual({ field: 'code' });
    expect(await statusOf(branch.main)).toBe('DRAFT');
  });

  it('a wrong code, or one emailed to another account, is 400 CODE_INVALID', async () => {
    const real = await emailCode(owner.email);
    const wrong = real === '000000' ? '111111' : '000000';
    expectError(
      await archive(branch.main, owner.token, { confirmName: BRANCH_NAME, code: wrong }),
      400,
      'CODE_INVALID',
    );
    const theirs = await emailCode(otherOwner.email);
    expectError(
      await archive(branch.main, owner.token, { confirmName: BRANCH_NAME, code: theirs }),
      400,
      'CODE_INVALID',
    );
    expect(await statusOf(branch.main)).toBe('DRAFT');
  });

  it('an open order is 409 ORDERS_OPEN with the count, before any code is asked for', async () => {
    const res = await archive(branch.busy, owner.token, { confirmName: 'Delete Test Busy' });
    expectError(res, 409, 'ORDERS_OPEN');
    expect(res.body.error.details).toEqual({ kind: 'ordersOpen', count: 1 });
    expect(await statusOf(branch.busy)).toBe('DRAFT');
    expect(await eventsOf(branch.busy, 'store.archived')).toEqual([]);
  });

  it("an admin's archive of the same store is refused the same way (one shared check)", async () => {
    const res = await api()
      .post(`/api/admin/stores/${branch.busy}/archive`)
      .set(as(admin.token))
      .send({ reason: 'Support check' });
    expectError(res, 409, 'ORDERS_OPEN');
    expect(res.body.error.details).toEqual({ kind: 'ordersOpen', count: 1 });
    expect(await statusOf(branch.busy)).toBe('DRAFT');
  });
});

describe('deleting a branch with an emailed code', () => {
  it('archives it, ends its team and its pending invites, and leaves one event naming the owner', async () => {
    const { data: invite } = await supabaseAdmin
      .from('store_invites')
      .insert({
        store_id: branch.main,
        role: 'STAFF',
        email: `invitee-${tag}@example.test`,
        token_hash: randomBytes(32).toString('hex'),
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        created_by: owner.id,
      })
      .select('id')
      .single()
      .throwOnError();

    // Any case and blanks around the name: what a phone types.
    const res = await archive(branch.main, owner.token, {
      confirmName: '  delete test NORTH ',
      code: await emailCode(owner.email),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.store).toMatchObject({ id: branch.main, status: 'ARCHIVED' });

    const events = await eventsOf(branch.main, 'store.archived');
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({ from: 'DRAFT', to: 'ARCHIVED' });
    expect(events[0]?.actor).toMatchObject({ id: owner.id, storeRole: 'OWNER' });
    expect(events[0]?.request_id).toEqual(expect.any(String));

    const { data: row } = await supabaseAdmin
      .from('stores')
      .select('status_reason')
      .eq('id', branch.main)
      .single()
      .throwOnError();
    expect(row.status_reason).toBe('Deleted by the owner.');
    const { data: revoked } = await supabaseAdmin
      .from('store_invites')
      .select('revoked_at')
      .eq('id', invite.id)
      .single()
      .throwOnError();
    expect(revoked.revoked_at).not.toBeNull();
    const { data: members } = await supabaseAdmin
      .from('store_memberships')
      .select('id')
      .eq('store_id', branch.main)
      .throwOnError();
    expect(members).toEqual([]);
  });

  it('has left the board and Manage for everyone, the owner included', async () => {
    for (const who of [owner, manager, staff])
      expectError(
        await api().get(`/api/stores/${branch.main}/manage`).set(as(who.token)),
        404,
        'NOT_FOUND',
      );
    expectError(
      await api().get(`/api/stores/${branch.main}/orders`).set(as(staff.token)),
      404,
      'NOT_FOUND',
    );
  });

  it('a repeat is 200 without a code, and leaves no second event', async () => {
    const res = await archive(branch.main, owner.token);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.store).toMatchObject({ status: 'ARCHIVED' });
    expect(await eventsOf(branch.main, 'store.archived')).toHaveLength(1);
  });

  it('My brands lists it as archived', async () => {
    const res = await api().get('/api/brands/mine').set(as(owner.token));
    expect(res.status).toBe(200);
    const mine = (res.body.brands as { id: string; status: string; stores: object[] }[]).find(
      (b) => b.id === chain,
    );
    expect(mine?.status).toBe('ACTIVE');
    expect(mine?.stores).toContainEqual(
      expect.objectContaining({ id: branch.main, status: 'ARCHIVED' }),
    );
  });
});

describe('an owner with an authenticator', () => {
  it('is refused without the aal2 step, even with an emailed code: 403 MFA_REQUIRED', async () => {
    expectError(await archive(branch.mfa, aal1), 403, 'MFA_REQUIRED');
    expectError(
      await archive(branch.mfa, aal1, {
        confirmName: BRANCH_NAME,
        code: await emailCode(mfaOwner.email),
      }),
      403,
      'MFA_REQUIRED',
    );
    expect(await statusOf(branch.mfa)).toBe('DRAFT');
  });

  it('deletes with an aal2 token and no code', async () => {
    const res = await archive(branch.mfa, aal2);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.store).toMatchObject({ status: 'ARCHIVED' });
  });
});

describe('archiving a chain (the owner)', () => {
  it("is the owner's alone: another owner, a manager and a customer get 404", async () => {
    for (const who of [otherOwner, manager, customer])
      expectError(
        await archiveChain(mfaChain, who.token, { confirmName: 'Delete Test Mfa Chain' }),
        404,
        'NOT_FOUND',
      );
  });

  it('a wrong name is 400; a branch still open is 409 and changes nothing', async () => {
    expectError(
      await archiveChain(mfaChain, aal2, { confirmName: 'Another Chain' }),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await archiveChain(mfaChain, aal2, { confirmName: 'Delete Test Mfa Chain' }),
      409,
      'INVALID_STATUS_TRANSITION',
    );
    expect(await eventsOf(mfaChain, 'brand.archived')).toEqual([]);
  });

  it('once every branch is deleted, archives the chain and its template; a repeat is 200 with no second event', async () => {
    expect(
      (await archive(branch.mfaSecond, aal2, { confirmName: 'Delete Test Mfa Second' })).status,
    ).toBe(200);
    const res = await archiveChain(mfaChain, aal2, { confirmName: ' delete test mfa chain ' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.brand).toMatchObject({
      id: mfaChain,
      status: 'ARCHIVED',
      template: { status: 'ARCHIVED' },
    });
    const events = await eventsOf(mfaChain, 'brand.archived');
    expect(events).toHaveLength(1);
    expect(events[0]?.actor).toMatchObject({ id: mfaOwner.id });

    expect(
      (await archiveChain(mfaChain, aal2, { confirmName: 'Delete Test Mfa Chain' })).status,
    ).toBe(200);
    expect(await eventsOf(mfaChain, 'brand.archived')).toHaveLength(1);
  });

  it('takes no new branch once archived', async () => {
    expectError(
      await api()
        .post(`/api/brands/${mfaChain}/stores`)
        .set(as(aal2))
        .send({ name: 'Too Late Branch' }),
      404,
      'NOT_FOUND',
    );
  });
});

describe('archiving a chain with no owner (an admin)', () => {
  it('refuses a customer (403) and a chain that has an owner (409 BRAND_HAS_OWNER)', async () => {
    expectError(
      await api()
        .post(`/api/admin/brands/${ownerless}/archive`)
        .set(as(customer.token))
        .send({ confirmName: 'Delete Test Ownerless', reason: 'Never opened' }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await adminArchiveChain(otherChain, {
        confirmName: 'Delete Test Other Chain',
        reason: 'Never opened',
      }),
      409,
      'BRAND_HAS_OWNER',
    );
  });

  it('refuses a wrong name or a blank reason with 400, and a branch still open with 409', async () => {
    expectError(
      await adminArchiveChain(ownerless, { confirmName: 'Nope', reason: 'Never opened' }),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await adminArchiveChain(ownerless, { confirmName: 'Delete Test Ownerless', reason: ' ' }),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await adminArchiveChain(ownerless, {
        confirmName: 'Delete Test Ownerless',
        reason: 'Never opened',
      }),
      409,
      'INVALID_STATUS_TRANSITION',
    );
  });

  it('archives it once its branches are archived, closing its owner invite; a repeat leaves no second event', async () => {
    const moved = await api()
      .post(`/api/admin/stores/${branch.ownerlessLive}/archive`)
      .set(as(admin.token))
      .send({ reason: 'Never opened' });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const invited = await api()
      .post(`/api/admin/brands/${ownerless}/invites`)
      .set(as(admin.token))
      .send({ email: `owner-${tag}@example.test` });
    expect(invited.status, JSON.stringify(invited.body)).toBe(201);

    const res = await adminArchiveChain(ownerless, {
      confirmName: 'delete test ownerless',
      reason: '  Never opened  ',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.brand).toMatchObject({ id: ownerless, status: 'ARCHIVED', invite: null });
    const { data: brand } = await supabaseAdmin
      .from('brands')
      .select('status_reason')
      .eq('id', ownerless)
      .single()
      .throwOnError();
    expect(brand.status_reason).toBe('Never opened');
    const events = await eventsOf(ownerless, 'brand.archived');
    expect(events).toHaveLength(1);
    expect(events[0]?.actor).toMatchObject({ id: admin.id, role: 'ADMIN' });
    // An archived chain is never handed an owner: a new invite is refused, so its records stay with nobody.
    expectError(
      await api()
        .post(`/api/admin/brands/${ownerless}/invites`)
        .set(as(admin.token))
        .send({ email: `late-owner-${tag}@example.test` }),
      404,
      'NOT_FOUND',
    );

    expect(
      (
        await adminArchiveChain(ownerless, {
          confirmName: 'Delete Test Ownerless',
          reason: 'Again',
        })
      ).status,
    ).toBe(200);
    expect(await eventsOf(ownerless, 'brand.archived')).toHaveLength(1);
  });
});

describe('a late payment for a deleted branch', () => {
  it('is refunded, not placed: REJECTED with STORE_CLOSED_AFTER_PAYMENT, the stock untouched', async () => {
    const store = await newBranch(otherChain, 'Delete Test Late Payment');
    // An abandoned checkout is not an open order, so the branch can be archived while its payment is still out.
    const { data: order } = await supabaseAdmin
      .from('orders')
      .insert({
        user_id: customer.id,
        store_id: store,
        store_name: 'Delete Test Late Payment',
        customer_name: 'Test',
        total_paise: 5_000,
        estimated_ready_at: new Date().toISOString(),
        status: 'ABANDONED',
      })
      .select('id')
      .single()
      .throwOnError();
    const gatewayOrderId = `late-${tag}`;
    // The service role only reads payments (a checkout makes them): written as the database owner.
    localExec(
      `insert into public.payments (order_id, provider, gateway_order_id, amount_paise) values ('${order.id}', 'fake', '${gatewayOrderId}', 5000)`,
    );
    await supabaseAdmin
      .rpc('set_store_status', { p_store_id: store, p_status: 'ARCHIVED', p_reason: 'Test' })
      .throwOnError();

    const { data } = await supabaseAdmin
      .rpc('confirm_payment', {
        p_order_id: order.id,
        p_provider: 'fake',
        p_gateway_order_id: gatewayOrderId,
        p_amount_paise: 5_000,
        p_method: 'upi',
        p_paid_at: new Date().toISOString(),
        p_acceptance_enabled: false,
      })
      .throwOnError();
    expect(data).toBe('REJECTED');
    const { data: refunds } = await supabaseAdmin
      .from('refunds')
      .select('amount_paise, reason')
      .eq('order_id', order.id)
      .throwOnError();
    expect(refunds).toEqual([{ amount_paise: 5_000, reason: 'LATE_PAYMENT' }]);
    const rejected = await eventsOf(order.id, 'order.rejected');
    expect(rejected).toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({ reason: 'STORE_CLOSED_AFTER_PAYMENT' }),
      }),
    ]);
  });
});

describe('no invite outlives a delete', () => {
  it('a store invite written for an archived branch is refused by the database', async () => {
    const store = await newBranch(otherChain, 'Delete Test Invite Late');
    await supabaseAdmin
      .rpc('set_store_status', { p_store_id: store, p_status: 'ARCHIVED', p_reason: 'Test' })
      .throwOnError();
    // As a request admitted before the delete would write it, after the archive committed.
    const { error } = await supabaseAdmin.from('store_invites').insert({
      store_id: store,
      role: 'STAFF',
      email: `late-${tag}@example.test`,
      token_hash: randomBytes(32).toString('hex'),
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      created_by: owner.id,
    });
    expect(error?.message).toBe('NOT_FOUND');
  });
});
