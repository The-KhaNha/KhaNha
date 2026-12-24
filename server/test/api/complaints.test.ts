// Local only: complaints (P7-B.7). A customer reports a collected order to its store inside the window, or writes to the
// grievance officer; the store or, after 48 hours, an admin answers; admins are warned at 25 days. Every change leaves
// one event, a repeat none, and the customer's words reach neither the audit log nor a notification (complaints-logs.test.ts: nor a log line).
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { notifyHandler } from '../../src/jobs/notify';
import type { DomainEvent } from '../../src/jobs/runner';
import { COMPLAINT_KINDS } from '../../src/schemas/complaint.schema';
import { LIMITS, OPEN_COMPLAINTS_MAX } from '../../src/schemas/limits';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createStoreMember,
  createTestUser,
  deleteTestUser,
  expectError,
  localSql,
  testAuthMatrix,
  testStoreIsolation,
  type TestUser,
} from '../setup/helpers';
import {
  auth,
  customer1,
  customer2,
  moveStatus,
  placeOrder,
  staff,
  storeId,
  useOrdersFixture,
} from '../setup/orders';

useOrdersFixture();

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SECRET = 'A hair in the muffin, says Zubin';
const complaint = { kind: 'QUALITY', body: SECRET };
let manager: TestUser;
let admin: TestUser;

beforeAll(async () => {
  [manager, admin] = await Promise.all([
    createStoreMember(storeId, 'MANAGER'),
    createTestUser('ADMIN'),
  ]);
});
afterEach(async () => {
  await supabaseAdmin
    .from('complaints')
    .delete()
    .in('user_id', [customer1.id, customer2.id])
    .throwOnError();
  await settings({ complaint_window_hours: 24, complaint_review_limit: 2 });
});
afterAll(() => Promise.all([manager, admin].map((user) => deleteTestUser(user))));

async function settings(values: {
  complaint_window_hours?: number;
  complaint_review_limit?: number;
}) {
  await supabaseAdmin.from('site_settings').update(values).eq('id', true).throwOnError();
  invalidate();
}

async function collected(user = customer1): Promise<string> {
  const id = (await placeOrder(user)).body.order.id as string;
  for (const status of ['PREPARING', 'READY', 'COLLECTED'] as const)
    expect((await moveStatus(id, status)).status).toBe(200);
  return id;
}
/** The moment `ms` from now; negative for the past. */
const at = (ms: number) => new Date(Date.now() + ms).toISOString();
/** The order as if it had been collected `ms` ago. */
const collectedAgo = (id: string, ms: number) =>
  supabaseAdmin
    .from('orders')
    .update({ pickup_verified_at: at(-ms) })
    .eq('id', id)
    .throwOnError();

const report = (orderId: string, user = customer1, body: object = complaint) =>
  api().post(`/api/orders/${orderId}/complaints`).set(auth(user.token)).send(body);
const write = (body: object = complaint, user = customer1) =>
  api().post('/api/me/complaints').set(auth(user.token)).send(body);
const decide = (id: string, body: object, user = manager) =>
  api().post(`/api/stores/${storeId}/complaints/${id}/decide`).set(auth(user.token)).send(body);
const resolve = (id: string, body: object, user = admin) =>
  api().post(`/api/admin/complaints/${id}/resolve`).set(auth(user.token)).send(body);
const list = async (path: string, user: TestUser) => {
  const res = await api().get(path).set(auth(user.token));
  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toBe('no-store');
  return res.body.complaints as { id: string; [key: string]: unknown }[];
};
const storeList = (user = manager) => list(`/api/stores/${storeId}/complaints`, user);
const adminList = () => list('/api/admin/complaints', admin);

async function reported(user = customer1): Promise<string> {
  const res = await report(await collected(user), user);
  expect(res.status).toBe(201);
  return res.body.complaint.id as string;
}

async function events(id: string) {
  const { data } = await supabaseAdmin
    .from('domain_events')
    .select('id, type, aggregate_id, store_id, payload, actor, request_id, occurred_at')
    .eq('aggregate_id', id)
    .order('occurred_at')
    .throwOnError();
  return data;
}
const eventTypes = async (id: string) => (await events(id)).map((event) => event.type);

/** Runs the sweep as if complaint `id` were `age` ms old, by its own (the database's) clock. */
const sweep = async (id: string, age: number) => {
  const { data: row } = await supabaseAdmin
    .from('complaints')
    .select('created_at')
    .eq('id', id)
    .single()
    .throwOnError();
  const p_now = new Date(Date.parse(row.created_at) + age + 1).toISOString();
  return (await supabaseAdmin.rpc('escalate_complaints', { p_now }).throwOnError()).data;
};

testAuthMatrix('POST /api/orders/:id/complaints', (http) =>
  http.post(`/api/orders/${randomUUID()}/complaints`),
);
testAuthMatrix('POST /api/me/complaints', (http) => http.post('/api/me/complaints'));
testAuthMatrix('GET /api/me/complaints', (http) => http.get('/api/me/complaints'));
testAuthMatrix('GET /api/admin/complaints', (http) => http.get('/api/admin/complaints'));

testStoreIsolation(
  'GET /api/stores/:storeId/complaints',
  (http, store) => http.get(`/api/stores/${store}/complaints`),
  undefined,
  'MANAGER',
);
testStoreIsolation(
  'POST /api/stores/:storeId/complaints/:complaintId/decide',
  (http, store, id) =>
    http.post(`/api/stores/${store}/complaints/${id}/decide`).send({ decision: 'PUT_RIGHT' }),
  async (store) => {
    const { data } = await supabaseAdmin
      .from('complaints')
      .insert({ user_id: manager.id, store_id: store, kind: 'OTHER', body: 'x', status: 'OPEN' })
      .select('id')
      .single()
      .throwOnError();
    return data.id;
  },
  'MANAGER',
);

describe('reporting an order to its store', () => {
  it('is acknowledged at once, shown to the customer and the managers, and leaves one event', async () => {
    const orderId = await collected();
    const res = await report(orderId);
    expect(res.status).toBe(201);
    const { id } = res.body.complaint;
    expect(res.body.complaint).toEqual({
      id,
      order: {
        id: orderId,
        orderNumber: expect.any(Number),
        pickupToken: expect.any(String),
        storeName: expect.any(String),
      },
      ...complaint,
      status: 'OPEN',
      resolution: null,
      resolutionNote: null,
      photo: null,
      createdAt: expect.any(String),
      resolvedAt: null,
    });
    const { data: row } = await supabaseAdmin
      .from('complaints')
      .select('created_at, acknowledged_at')
      .eq('id', id)
      .single()
      .throwOnError();
    expect(row.acknowledged_at).toBe(row.created_at);
    expect(await eventTypes(id)).toEqual(['complaint.opened']);
    expect((await list('/api/me/complaints', customer1)).map((c) => c.id)).toEqual([id]);
    expect(await list('/api/me/complaints', customer2)).toEqual([]);
    expect(await storeList()).toMatchObject([
      { id, customerName: 'Test User', escalationReason: null, storeNote: null },
    ]);
    // The store's to decide: an admin does not see it yet.
    expect(await adminList()).toEqual([]);
  });

  it('is taken until complaint_window_hours after collection, then refused', async () => {
    await settings({ complaint_window_hours: 2 });
    const late = await collected();
    await collectedAgo(late, 2 * HOUR + 1000);
    expectError(await report(late), 409, 'COMPLAINT_WINDOW_CLOSED');
    const inTime = await collected();
    await collectedAgo(inTime, 2 * HOUR - 60_000);
    expect((await report(inTime)).status).toBe(201);
  });

  it('refuses an order not collected yet, and hides one that is not the caller’s', async () => {
    const open = (await placeOrder(customer1)).body.order.id;
    expectError(await report(open), 409, 'COMPLAINT_WINDOW_CLOSED');
    const theirs = await collected(customer1);
    expectError(await report(theirs, customer2), 404, 'NOT_FOUND');
    // Staff can read the order, but it is not theirs to complain about.
    expectError(await report(theirs, staff), 404, 'NOT_FOUND');
    expectError(await report('nope'), 404, 'NOT_FOUND');
    expectError(await report(randomUUID()), 404, 'NOT_FOUND');
  });

  it('takes an order once, even from two taps at the same moment or after the answer', async () => {
    const orderId = await collected();
    const both = await Promise.all([report(orderId), report(orderId)]);
    expect(both.map((res) => res.status).sort()).toEqual([201, 409]);
    const [{ id } = { id: '' }] = await storeList();
    expect(await eventTypes(id)).toEqual(['complaint.opened']);
    expect((await decide(id, { decision: 'DECLINED', note: 'Not ours.' })).status).toBe(200);
    expectError(await report(orderId), 409, 'COMPLAINT_EXISTS');
    // The way to disagree with the store.
    expect((await write({ ...complaint, orderId })).status).toBe(201);
    expectError(await write({ ...complaint, orderId }), 409, 'COMPLAINT_EXISTS');
  });

  it('goes straight to an admin once more than complaint_review_limit were upheld in 30 days', async () => {
    await settings({ complaint_review_limit: 1 });
    const upheld = async () => {
      const id = await reported();
      expect((await decide(id, { decision: 'PUT_RIGHT' })).status).toBe(200);
      return id;
    };
    const first = await upheld();
    await upheld();
    expect((await report(await collected())).body.complaint.status).toBe('ESCALATED');
    expect(await adminList()).toMatchObject([{ escalationReason: 'REVIEW_LIMIT' }]);
    // The store learns nothing, here or in its audit: it would be that the customer has a history elsewhere.
    expect(await storeList()).toEqual([]);
    const [{ id, order }] = (await adminList()) as [{ id: string; order: { id: string } }];
    const audit = await api()
      .get(`/api/stores/${storeId}/audit`)
      .query({ entityType: 'complaint', entityId: id })
      .set(auth(manager.token));
    expect(audit.body.entries).toEqual([]);
    // Still once per order when the limit no longer sends it to an admin.
    await settings({ complaint_review_limit: 20 });
    expectError(await report(order.id), 409, 'COMPLAINT_EXISTS');
    await settings({ complaint_review_limit: 1 });
    // Another customer's complaints are unaffected, and an old one stops counting.
    expect((await report(await collected(customer2), customer2)).body.complaint.status).toBe(
      'OPEN',
    );
    await supabaseAdmin
      .from('complaints')
      .update({ resolved_at: at(-30 * DAY - 1000) })
      .eq('id', first)
      .throwOnError();
    expect((await report(await collected())).body.complaint.status).toBe('OPEN');
  });

  it.each([
    [{ ...complaint, kind: 'RUDE' }, 'kind must be one of'],
    [{ kind: 'LATE' }, ''],
    [{ ...complaint, body: ' ​ ' }, 'Please tell us what went wrong.'],
    [{ ...complaint, body: 'x'.repeat(1001) }, 'under 1000 characters'],
  ])('refuses %j', async (body, message) => {
    const res = await report(randomUUID(), customer1, body);
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(res.body.error.message).toContain(message);
  });

  it('the database takes every kind the API does', () => {
    const [row] = localSql<{ def: string }>(
      `select string_agg(pg_get_constraintdef(oid), ' ') as def from pg_constraint
        where conrelid = 'public.complaints'::regclass and conname = 'complaints_kind_check'`,
    );
    const kinds = [...(row?.def ?? '').matchAll(/'([A-Z_]+)'/g)].map((match) => match[1]);
    expect(kinds.sort()).toEqual([...COMPLAINT_KINDS].sort());
  });
});

describe('writing to the grievance officer', () => {
  it('works with no order and for an order past the window; no store ever sees it', async () => {
    const general = (await write()).body.complaint;
    expect(general).toMatchObject({ order: null, status: 'ESCALATED' });
    const orderId = await collected();
    await collectedAgo(orderId, 10 * DAY);
    const about = (await write({ ...complaint, orderId })).body.complaint;
    expect(about.order.id).toBe(orderId);
    expect(await storeList()).toEqual([]);
    expectError(await decide(about.id, { decision: 'PUT_RIGHT' }), 404, 'NOT_FOUND');
    expect((await adminList()).map((c) => [c.id, c.escalationReason])).toEqual([
      [general.id, 'GRIEVANCE_OFFICER'],
      [about.id, 'GRIEVANCE_OFFICER'],
    ]);
  });

  it('takes at most OPEN_COMPLAINTS_MAX unanswered ones from one customer, even sent together', async () => {
    const sent = await Promise.all(Array.from({ length: OPEN_COMPLAINTS_MAX + 2 }, () => write()));
    const opened = sent.filter((res) => res.status === 201);
    expect(opened).toHaveLength(OPEN_COMPLAINTS_MAX);
    expectError(await write(), 409, 'COMPLAINT_EXISTS');
    expect((await write(complaint, customer2)).status).toBe(201);
    // A store's complaint is not held back by them, and an answer makes room.
    expect((await report(await collected())).status).toBe(201);
    const { id } = opened[0]?.body.complaint ?? {};
    expect((await resolve(id, { decision: 'PUT_RIGHT' })).status).toBe(200);
    expect((await write()).status).toBe(201);
  });

  it('hides someone else’s order', async () => {
    expectError(
      await write({ ...complaint, orderId: await collected(customer2) }),
      404,
      'NOT_FOUND',
    );
    expect(await adminList()).toEqual([]);
  });
});

describe('answering', () => {
  it('the store decides once: a repeat is 200 with no event, another answer is refused', async () => {
    const id = await reported();
    expectError(await decide(id, { decision: 'DECLINED' }), 400, 'VALIDATION_ERROR');
    const res = await decide(id, { decision: 'DECLINED', note: 'We remade it.' });
    expect(res.body.complaint).toMatchObject({
      status: 'RESOLVED',
      resolution: 'DECLINED',
      resolutionNote: 'We remade it.',
      resolvedAt: expect.any(String),
    });
    expect((await decide(id, { decision: 'DECLINED', note: 'Again' })).status).toBe(200);
    expectError(await decide(id, { decision: 'PUT_RIGHT' }), 409, 'INVALID_STATUS_TRANSITION');
    expect(await eventTypes(id)).toEqual(['complaint.opened', 'complaint.decided']);
    expect(await list('/api/me/complaints', customer1)).toMatchObject([
      { resolution: 'DECLINED', resolutionNote: 'We remade it.' },
    ]);
    expect(await storeList()).toEqual([]);
    expect(await list(`/api/stores/${storeId}/complaints?status=resolved`, manager)).toHaveLength(
      1,
    );
  });

  it('two managers answering at once: one answer stands, one event', async () => {
    const id = await reported();
    const both = await Promise.all([
      decide(id, { decision: 'PUT_RIGHT' }),
      decide(id, { decision: 'DECLINED', note: 'No.' }),
    ]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(await eventTypes(id)).toEqual(['complaint.opened', 'complaint.decided']);
  });

  it('asking for a refund hands it to an admin, whose note about it the customer never sees', async () => {
    const id = await reported();
    const ask = { decision: 'REFUND_ASKED', note: 'We ran out, please refund.' };
    expect((await decide(id, ask)).body.complaint).toMatchObject({
      status: 'ESCALATED',
      escalationReason: 'REFUND_ASKED',
      storeNote: ask.note,
    });
    expect((await decide(id, ask)).status).toBe(200);
    expectError(await decide(id, { decision: 'PUT_RIGHT' }), 409, 'INVALID_STATUS_TRANSITION');
    expect(JSON.stringify(await list('/api/me/complaints', customer1))).not.toContain(ask.note);

    expectError(await resolve(id, { decision: 'REFUND_ASKED' }), 400, 'VALIDATION_ERROR');
    expect((await resolve(id, { decision: 'PUT_RIGHT', note: 'Refunded.' })).status).toBe(200);
    expect((await resolve(id, { decision: 'PUT_RIGHT' })).status).toBe(200);
    // The store's own request again is still fine; the admin's answer is not the store's to repeat.
    expect((await decide(id, ask)).body.complaint.resolution).toBe('PUT_RIGHT');
    expectError(await decide(id, { decision: 'PUT_RIGHT' }), 409, 'INVALID_STATUS_TRANSITION');
    expect(await eventTypes(id)).toEqual([
      'complaint.opened',
      'complaint.escalated',
      'complaint.resolved',
    ]);
  });

  it('is for managers and admins only, each at their own stage', async () => {
    const id = await reported();
    for (const user of [staff, customer1, admin])
      expectError(await decide(id, { decision: 'PUT_RIGHT' }, user), 403, 'FORBIDDEN');
    expectError(await resolve(id, { decision: 'PUT_RIGHT' }, manager), 403, 'FORBIDDEN');
    // Still with the store.
    expectError(await resolve(id, { decision: 'PUT_RIGHT' }), 404, 'NOT_FOUND');
    expectError(await resolve('nope', { decision: 'PUT_RIGHT' }), 404, 'NOT_FOUND');
    expect(await eventTypes(id)).toEqual(['complaint.opened']);
  });
});

describe('the sweep', () => {
  it('escalates at 48 hours, warns once at 25 days, and leaves an answered one alone', async () => {
    const id = await reported();
    const done = await reported(customer2);
    await decide(done, { decision: 'PUT_RIGHT' });

    expect(await sweep(id, 48 * HOUR - 60_000)).toBe(0);
    expect(await sweep(id, 48 * HOUR)).toBe(1);
    expect(await adminList()).toMatchObject([{ id, escalationReason: 'STORE_TIMEOUT' }]);
    expectError(await decide(id, { decision: 'PUT_RIGHT' }), 409, 'INVALID_STATUS_TRANSITION');

    expect(await sweep(id, 25 * DAY - 60_000)).toBe(0);
    expect(await sweep(id, 25 * DAY)).toBe(1);
    expect(await sweep(id, 25 * DAY + 60_000)).toBe(0);
    expect(await eventTypes(id)).toEqual([
      'complaint.opened',
      'complaint.escalated',
      'complaint.overdue',
    ]);
    expect((await resolve(id, { decision: 'DECLINED', note: 'Too late.' })).status).toBe(200);
    expect(await eventTypes(done)).toEqual(['complaint.opened', 'complaint.decided']);
  });

  it('a store past its 48 hours cannot answer, even before the sweep has run', async () => {
    const id = await reported();
    const aged = (ms: number) =>
      supabaseAdmin
        .from('complaints')
        .update({ created_at: at(-ms) })
        .eq('id', id)
        .throwOnError();
    await aged(48 * HOUR + 60_000);
    expectError(await decide(id, { decision: 'PUT_RIGHT' }), 409, 'INVALID_STATUS_TRANSITION');
    expect(await eventTypes(id)).toEqual(['complaint.opened']);
    await aged(48 * HOUR - 60_000);
    expect((await decide(id, { decision: 'PUT_RIGHT' })).status).toBe(200);
  });

  it('the store’s list has what it can still answer first', async () => {
    const old = await reported();
    await sweep(old, 48 * HOUR);
    const fresh = await reported();
    expect((await storeList()).map((c) => c.id)).toEqual([fresh, old]);
  });

  it('runs from pg_cron in a job of its own, apart from the one that gives held stock back', () => {
    const jobs = localSql<{ schedule: string; command: string }>(
      "select schedule, command from cron.job where command like '%escalate_complaints%'",
    );
    expect(jobs).toEqual([
      { schedule: '*/10 * * * *', command: 'select public.escalate_complaints()' },
    ]);
  });
});

describe('who is told, and what is kept', () => {
  const handle = async (id: string, type: string) => {
    const event = (await events(id)).find((row) => row.type === type);
    if (!event) throw new Error(`No ${type}`);
    await notifyHandler.handle(
      {
        msgId: 0,
        attempt: 1,
        enqueuedAt: event.occurred_at,
        event: {
          eventId: event.id,
          type,
          aggregateId: id,
          storeId: event.store_id,
          payload: event.payload,
          actor: event.actor as DomainEvent<unknown>['actor'],
          requestId: event.request_id,
          occurredAt: event.occurred_at,
        },
      },
      { log: pino({ level: 'silent' }), signal: new AbortController().signal },
    );
    const { data } = await supabaseAdmin
      .from('notifications')
      .select('user_id, type, title, body, data')
      .eq('event_id', event.id)
      .throwOnError();
    expect(JSON.stringify(data)).not.toContain(SECRET);
    const typesOf = (user: TestUser) =>
      data.filter((row) => row.user_id === user.id).map((row) => row.type);
    return {
      customer: typesOf(customer1),
      manager: typesOf(manager),
      staff: typesOf(staff),
      admin: typesOf(admin),
    };
  };

  it('the customer, the managers and the admins each hear what is theirs; staff nothing', async () => {
    const id = await reported();
    expect(await handle(id, 'complaint.opened')).toEqual({
      customer: ['complaint.acknowledged'],
      manager: ['complaint.new'],
      staff: [],
      admin: [],
    });
    await sweep(id, 48 * HOUR);
    const escalated = {
      customer: [],
      manager: ['complaint.escalated'],
      staff: [],
      admin: ['complaint.admin'],
    };
    expect(await handle(id, 'complaint.escalated')).toEqual(escalated);
    // Delivered twice by the queue: still one row each.
    expect(await handle(id, 'complaint.escalated')).toEqual(escalated);
    await sweep(id, 25 * DAY);
    expect(await handle(id, 'complaint.overdue')).toMatchObject({
      manager: [],
      admin: ['complaint.overdue'],
    });
    await resolve(id, { decision: 'PUT_RIGHT' });
    expect(await handle(id, 'complaint.resolved')).toMatchObject({
      customer: ['complaint.answered'],
      manager: [],
      admin: [],
    });
  });

  it('an admin who also manages the store is told it needs them, not that it went elsewhere', async () => {
    await supabaseAdmin
      .from('store_memberships')
      .insert({ user_id: admin.id, store_id: storeId, role: 'MANAGER' })
      .throwOnError();
    try {
      const id = await reported();
      expect((await handle(id, 'complaint.opened')).admin).toEqual(['complaint.new']);
      await sweep(id, 48 * HOUR);
      expect((await handle(id, 'complaint.escalated')).admin).toEqual(['complaint.admin']);
      // The worker was behind: the opening's own event does not ask the admins a second time.
      const late = await reported();
      await sweep(late, 48 * HOUR);
      expect((await handle(late, 'complaint.opened')).admin).toEqual([]);
    } finally {
      await supabaseAdmin.from('store_memberships').delete().eq('user_id', admin.id).throwOnError();
    }
  });

  it('one past the review limit tells the admins, and no manager', async () => {
    await settings({ complaint_review_limit: 0 });
    await decide(await reported(), { decision: 'PUT_RIGHT' });
    expect(await handle(await reported(), 'complaint.opened')).toMatchObject({
      customer: ['complaint.acknowledged'],
      manager: [],
      admin: ['complaint.admin'],
    });
  });

  it('a complaint to the officer tells the admins, never a store', async () => {
    const { id } = (await write({ ...complaint, orderId: await collected() })).body.complaint;
    expect(await handle(id, 'complaint.opened')).toEqual({
      customer: ['complaint.acknowledged'],
      manager: [],
      staff: [],
      admin: ['complaint.admin'],
    });
  });

  it('audits each change with who made it, and keeps every word of it out', async () => {
    const id = await reported();
    await decide(id, { decision: 'DECLINED', note: `No: ${SECRET}` });
    const res = await api()
      .get(`/api/stores/${storeId}/audit`)
      .query({ entityType: 'complaint', entityId: id })
      .set(auth(manager.token));
    expect(res.status).toBe(200);
    expect(res.body.entries).toHaveLength(2);
    expect(res.body.entries[0]).toMatchObject({
      actorId: manager.id,
      changes: { status: ['OPEN', 'RESOLVED'], resolution: [null, 'DECLINED'] },
    });
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    expect(JSON.stringify(await events(id))).not.toContain(SECRET);
  });
});

describe('the complaint lists stop at LIMITS.complaint.listMax', () => {
  const { listMax } = LIMITS.complaint;
  let ids: string[] = []; // oldest first

  // Straight into the table: the API's open-complaint limit would stop this long before the cap. afterEach removes them.
  async function fill() {
    const { data } = await supabaseAdmin
      .from('complaints')
      .insert(
        Array.from({ length: listMax + 1 }, (_, i) => ({
          user_id: customer1.id,
          kind: 'OTHER',
          body: 'cap',
          status: 'ESCALATED',
          escalation_reason: 'GRIEVANCE_OFFICER',
          escalated_at: at(0),
          // Older than anything another file may have left, so the admin's oldest-first page starts with these.
          created_at: at(-400 * DAY + i * 1000),
        })),
      )
      .select('id, created_at')
      .throwOnError();
    ids = data.sort((a, b) => a.created_at.localeCompare(b.created_at)).map((row) => row.id);
  }

  it("the customer's own list keeps the newest", async () => {
    await fill();
    const own = await list('/api/me/complaints', customer1);
    expect(own.map((c) => c.id)).toEqual(ids.slice(1).reverse());
  });

  it("the admin's open list keeps the oldest waiting", async () => {
    await fill();
    expect((await adminList()).map((c) => c.id)).toEqual(ids.slice(0, listMax));
  });
});
