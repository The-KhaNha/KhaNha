// Local only: WhatsApp (P7-B.3a, PRs 19–21). The signed webhook stores each message once against the store whose
// number it was sent to and queues it; the worker links a chat by code and honours STOP; an order update goes once,
// from the order's café's number, to a linked and opted-in chat, under the month's cap. Loads its own copy of the app
// whose logger keeps every line, so the last test can check no number, id, text or code reached one.
import { execFile } from 'node:child_process';
import { createHash, createHmac, randomInt, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { promisify } from 'node:util';
import type { Server } from 'node:http';
import { pino, type Logger } from 'pino';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as LoggerModule from '../../src/utils/logger';
import type { DomainEvent } from '../../src/jobs/runner';
import type { FakeWhatsAppSender } from '../../src/integrations/whatsapp/fake';
import { supabaseAdmin } from '../../src/utils/supabase';
import {
  createStoreMember,
  createTestUser,
  deleteTestStores,
  expectError,
  localSql,
  moveOrder,
  type TestUser,
} from '../setup/helpers';
import { placePaidOrder } from '../setup/payments';

const lines: Record<string, unknown>[] = [];
const tag = randomUUID().slice(0, 8);
const APP_SECRET = 'local-whatsapp-app-secret';
let server: Server;
let log: Logger;
let brandId = '';
const store = { a: '', b: '', off: '' };
const item = { a: '', b: '' };
// Meta's ids for the two cafés' numbers, unique per run.
const numberId = { a: String(randomInt(1e9, 9e9)), b: String(randomInt(1e9, 9e9)) };
const users: TestUser[] = [];
let admin: TestUser;
let staffA: TestUser;
let staffB: TestUser;
let customer: TestUser;
let other: TestUser;
let originalCap = 0;

// Modules of this test's app instance, loaded after the logger mock.
let app: {
  fake: FakeWhatsAppSender;
  useSender: (sender: FakeWhatsAppSender | null) => void;
  invalidate: (key?: string) => void;
  whatsappHandler: typeof import('../../src/jobs/whatsapp').whatsappHandler;
  notifyHandler: typeof import('../../src/jobs/notify').notifyHandler;
  limiter: typeof import('../../src/middleware/rateLimit').whatsappInboundLimiter;
  receiveWebhook: typeof import('../../src/services/whatsapp.service').receiveWebhook;
  IntegrationError: typeof import('../../src/utils/errors').IntegrationError;
  env: typeof import('../../src/utils/env').env;
};

const as = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
const sign = (raw: string) =>
  `sha256=${createHmac('sha256', APP_SECRET).update(raw).digest('hex')}`;
const payload = (
  phoneNumberId: string,
  from: string,
  text: string,
  id = `wamid.${randomUUID()}`,
  /** Meta's business-scoped user id, sent beside the number. */
  fromUserId?: string,
) =>
  JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '1',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '1', phone_number_id: phoneNumberId },
              messages: [
                {
                  from,
                  ...(fromUserId && { from_user_id: fromUserId }),
                  id,
                  timestamp: '1',
                  type: 'text',
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  });
const post = (raw: string, signature?: string) => {
  const req = request(server)
    .post('/api/webhooks/whatsapp')
    .set('Content-Type', 'application/json');
  return (signature === undefined ? req : req.set('X-Hub-Signature-256', signature)).send(raw);
};
/** Delivers one text through the fake route, as Meta would. */
const inbound = async (phoneNumberId: string, from: string, text: string, messageId?: string) => {
  const res = await request(server)
    .post('/api/fake-whatsapp/inbound')
    .send({ phoneNumberId, from, text, ...(messageId && { messageId }) });
  expect(res.status).toBe(200);
  return res.body as { delivered: boolean; stored: number; repeats: number; unknownNumber: number };
};
const eventsFor = async (from: string) => {
  const { data } = await supabaseAdmin
    .from('whatsapp_events')
    .select('id, message_id, store_id, handled_at, body')
    .eq('wa_id', from)
    .order('received_at')
    .throwOnError();
  return data;
};
/** Every message waiting on q_whatsapp, removed from it. Only this suite uses the queue. */
async function drain(): Promise<DomainEvent<{ notificationId?: string }>[]> {
  const { data } = await supabaseAdmin
    .rpc('queue_read', { p_queue: 'q_whatsapp', p_vt_seconds: 0, p_qty: 1000, p_poll_seconds: 0 })
    .throwOnError();
  for (const row of data)
    await supabaseAdmin
      .rpc('queue_delete', { p_queue: 'q_whatsapp', p_msg_id: row.msg_id })
      .throwOnError();
  return data.map((row) => row.message as unknown as DomainEvent<{ notificationId?: string }>);
}
const runJob = (event: DomainEvent<unknown>) =>
  app.whatsappHandler.handle(
    { msgId: 0, attempt: 1, enqueuedAt: new Date().toISOString(), event },
    { log, signal: new AbortController().signal },
  );
/** Delivers a message and runs the job it queued, as the worker would. */
async function say(phoneNumberId: string, from: string, text: string) {
  await inbound(phoneNumberId, from, text);
  for (const event of await drain()) await runJob(event);
}
/** Like say(), from a chat Meta names by its business-scoped id as well as its number. */
async function sayWithId(phoneNumberId: string, from: string, fromUserId: string, text: string) {
  const raw = payload(phoneNumberId, from, text, undefined, fromUserId);
  expect((await post(raw, sign(raw))).status).toBe(200);
  for (const event of await drain()) await runJob(event);
}
const hashOf = (code: string) => createHash('sha256').update(code).digest('hex');
/** A live link code for `user`, written straight to the table (no café number needed). */
async function seedCode(user: TestUser) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const code = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('');
  await supabaseAdmin
    .from('whatsapp_link_codes')
    .upsert(
      {
        user_id: user.id,
        code_hash: hashOf(code),
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        used_at: null,
      },
      { onConflict: 'user_id' },
    )
    .throwOnError();
  return code;
}
async function linkCode(user: TestUser, storeId = store.a) {
  const res = await request(server)
    .post('/api/me/whatsapp/link-code')
    .set(as(user))
    .send({ storeId });
  expect(res.status).toBe(201);
  const url = new URL(res.body.link.url as string);
  return { url, code: (url.searchParams.get('text') ?? '').replace('LINK ', '') };
}
const profileOf = async (user: TestUser) => {
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('whatsapp_id, whatsapp_opt_in_at, phone_verified_at')
    .eq('id', user.id)
    .single()
    .throwOnError();
  return data;
};
const setCap = async (cap: number) => {
  await supabaseAdmin
    .from('site_settings')
    .update({ whatsapp_monthly_template_cap: cap })
    .eq('id', true)
    .throwOnError();
};
const setFlag = async (enabled: boolean) => {
  await supabaseAdmin
    .from('feature_flags')
    .update({ enabled })
    .eq('key', 'notifications_whatsapp')
    .throwOnError();
  app.invalidate('feature_flags');
};
/** An order at `key` for `user`, moved by the store's staff to `status`; returns its id. */
async function order(user: TestUser, key: 'a' | 'b', status?: 'READY') {
  const res = await placePaidOrder(
    as(user),
    {
      customerPhone: '9999999999',
      storeId: store[key],
      items: [{ menuItemId: item[key], quantity: 1 }],
    },
    request(server),
  );
  expect(res.status).toBe(201);
  const id = res.body.order.id as string;
  if (status) {
    const by = key === 'a' ? staffA : staffB;
    expect((await moveOrder(request(server), store[key], id, 'PREPARING').set(as(by))).status).toBe(
      200,
    );
    expect((await moveOrder(request(server), store[key], id, status).set(as(by))).status).toBe(200);
  }
  return id;
}
async function eventOf(orderId: string, type: string): Promise<DomainEvent<unknown>> {
  const { data } = await supabaseAdmin
    .from('domain_events')
    .select('id, type, aggregate_id, store_id, payload, actor, request_id, occurred_at')
    .eq('aggregate_id', orderId)
    .eq('type', type)
    .single()
    .throwOnError();
  return {
    eventId: data.id,
    type: data.type,
    aggregateId: data.aggregate_id,
    storeId: data.store_id,
    payload: data.payload,
    actor: data.actor as DomainEvent<unknown>['actor'],
    requestId: data.request_id,
    occurredAt: data.occurred_at,
  };
}
/** Runs the notify handler on the order's event, then every WhatsApp job it queued; returns what the fake sent. */
async function notify(orderId: string, type: string) {
  const before = app.fake.sent.length;
  await app.notifyHandler.handle(
    {
      msgId: 0,
      attempt: 1,
      enqueuedAt: new Date().toISOString(),
      event: await eventOf(orderId, type),
    },
    { log, signal: new AbortController().signal },
  );
  const jobs = await drain();
  for (const job of jobs) await runJob(job);
  return { jobs, sent: app.fake.sent.slice(before) };
}

beforeAll(async () => {
  vi.resetModules();
  vi.doMock('../../src/utils/logger', async (importOriginal) => {
    const real = await importOriginal<typeof LoggerModule>();
    const logger = pino(
      {
        level: 'debug',
        redact: { paths: real.REDACT_PATHS, censor: '[Redacted]' },
        serializers: real.LOG_SERIALIZERS,
      },
      { write: (line: string) => lines.push(JSON.parse(line) as Record<string, unknown>) },
    );
    return { ...real, logger };
  });
  const { createApp } = await import('../../src/app.js');
  const real = await import('../../src/utils/logger.js');
  log = real.logger;
  const integration = await import('../../src/integrations/whatsapp/index.js');
  const { fakeWhatsAppSender } = await import('../../src/integrations/whatsapp/fake.js');
  app = {
    fake: fakeWhatsAppSender(),
    useSender: integration.useWhatsAppSender,
    invalidate: (await import('../../src/utils/cache.js')).invalidate,
    whatsappHandler: (await import('../../src/jobs/whatsapp.js')).whatsappHandler,
    notifyHandler: (await import('../../src/jobs/notify.js')).notifyHandler,
    limiter: (await import('../../src/middleware/rateLimit.js')).whatsappInboundLimiter,
    receiveWebhook: (await import('../../src/services/whatsapp.service.js')).receiveWebhook,
    IntegrationError: (await import('../../src/utils/errors.js')).IntegrationError,
    env: (await import('../../src/utils/env.js')).env,
  };
  app.useSender(app.fake);
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');

  const { data: brand } = await supabaseAdmin
    .from('brands')
    .insert({ name: 'WhatsApp', slug: `wa-${tag}`, status: 'ACTIVE' })
    .select('id')
    .single()
    .throwOnError();
  brandId = brand.id;
  for (const key of ['a', 'b', 'off'] as const) {
    const { data } = await supabaseAdmin
      .from('stores')
      .insert({
        name: `WA ${key}`,
        slug: `wa-${key}-${tag}`,
        brand_id: brandId,
        status: 'ACTIVE',
        is_open: true,
        tagline: 'Test',
        description: 'A store for whatsapp.test.ts',
      })
      .select('id')
      .single()
      .throwOnError();
    store[key] = data.id;
  }
  for (const key of ['a', 'b'] as const) {
    const { data } = await supabaseAdmin
      .from('menu_items')
      .insert({
        store_id: store[key],
        name: `Item ${key}`,
        description: 'Test',
        category: 'Test',
        image_url: '/images/x.jpg',
        price_paise: 1000,
        stock_quantity: 500,
      })
      .select('id')
      .single()
      .throwOnError();
    item[key] = data.id;
  }
  [admin, customer, other] = await Promise.all([
    createTestUser('ADMIN'),
    createTestUser(),
    createTestUser(),
  ]);
  staffA = await createStoreMember(store.a, 'STAFF');
  staffB = await createStoreMember(store.b, 'STAFF');
  users.push(admin, customer, other, staffA, staffB);
  const { data: settings } = await supabaseAdmin
    .from('site_settings')
    .select('whatsapp_monthly_template_cap')
    .single()
    .throwOnError();
  originalCap = settings.whatsapp_monthly_template_cap;
  await drain();
}, 90_000);

afterEach(() => {
  app.fake.answer = () => null;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.doUnmock('../../src/utils/logger');
  await drain();
  await setCap(originalCap);
  await setFlag(true);
  await supabaseAdmin
    .from('whatsapp_events')
    .delete()
    .in('phone_number_id', Object.values(numberId))
    .throwOnError();
  await supabaseAdmin
    .from('whatsapp_sends')
    .delete()
    .in('store_id', [store.a, store.b])
    .throwOnError();
  await deleteTestStores(Object.values(store), [brandId], users);
});

describe("a store's number (PATCH /api/admin/stores/:storeId/whatsapp)", () => {
  const set = (user: TestUser, storeId: string, body: Record<string, unknown>) =>
    request(server).patch(`/api/admin/stores/${storeId}/whatsapp`).set(as(user)).send(body);

  it('an admin records the number Meta approved and sets it live; the public store shows it, audited', async () => {
    const before = await request(server).get(`/api/stores/${store.a}`);
    expect(before.body.store.whatsapp).toBeNull();
    for (const key of ['a', 'b'] as const) {
      const res = await set(admin, store[key], {
        phoneNumberId: numberId[key],
        number: `+91 98765 ${numberId[key].slice(0, 5)}`,
        status: 'LIVE',
      });
      expect(res.status).toBe(200);
      expect(res.body.store).toMatchObject({ storeId: store[key], status: 'LIVE' });
    }
    // The write invalidated the cached store read.
    const after = await request(server).get(`/api/stores/${store.a}`);
    expect(after.body.store.whatsapp).toEqual({ number: `9198765${numberId.a.slice(0, 5)}` });
    const { data: audit } = await supabaseAdmin
      .from('audit_log')
      .select('actor_id')
      .eq('entity_id', store.a)
      .eq('action', 'store_whatsapp.changed')
      .throwOnError();
    expect(audit.map((row) => row.actor_id)).toEqual([admin.id]);
  });

  it('a number another store holds is 409, an unknown store 404, a customer 403', async () => {
    const taken = await set(admin, store.off, {
      phoneNumberId: numberId.a,
      number: '919876500000',
      status: 'PENDING',
    });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('WHATSAPP_NUMBER_TAKEN');
    expectError(
      await set(admin, randomUUID(), { phoneNumberId: null, number: null, status: 'OFF' }),
      404,
      'NOT_FOUND',
    );
    expect(
      (await set(customer, store.a, { phoneNumberId: null, number: null, status: 'OFF' })).status,
    ).toBe(403);
    // LIVE needs both the id and the number.
    expect(
      (await set(admin, store.off, { phoneNumberId: null, number: null, status: 'LIVE' })).status,
    ).toBe(400);
  });

  it('lists the stores with their numbers for an admin only', async () => {
    const res = await request(server).get('/api/admin/stores/whatsapp').set(as(admin));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.stores).toContainEqual(
      expect.objectContaining({ storeId: store.b, phoneNumberId: numberId.b, status: 'LIVE' }),
    );
    expect((await request(server).get('/api/admin/stores/whatsapp').set(as(customer))).status).toBe(
      403,
    );
  });
});

describe('the webhook', () => {
  it('does not exist with no provider (production until a number is live), nor does the fake route', async () => {
    const before = app.env.WHATSAPP_PROVIDER;
    app.env.WHATSAPP_PROVIDER = 'none';
    try {
      const raw = payload(numberId.a, '919000000000', 'hello');
      // Not mounted at all, so the catch-all 404 is the expected answer (expectError would refuse it).
      const unmounted = {
        status: 404,
        body: { error: { code: 'NOT_FOUND', message: expect.stringMatching(/^No route matches/) } },
      };
      expect(await post(raw, sign(raw))).toMatchObject(unmounted);
      expect(await request(server).get('/api/webhooks/whatsapp')).toMatchObject(unmounted);
      const fake = await request(server)
        .post('/api/fake-whatsapp/inbound')
        .send({ phoneNumberId: numberId.a, from: '919000000000', text: 'hi' });
      expect(fake).toMatchObject(unmounted);
    } finally {
      app.env.WHATSAPP_PROVIDER = before;
    }
  });

  it("answers Meta's verification challenge only with the right token", async () => {
    const get = (token: string) =>
      request(server).get('/api/webhooks/whatsapp').query({
        'hub.mode': 'subscribe',
        'hub.verify_token': token,
        'hub.challenge': '1158201444',
      });
    const ok = await get('local-whatsapp-verify-token');
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('1158201444');
    expect((await get('wrong-token')).status).toBe(403);
  });

  it('refuses an unsigned and a wrongly signed call, and stores nothing', async () => {
    const from = `91${randomInt(1e9, 9e9)}`;
    const raw = payload(numberId.a, from, 'hello');
    const unsigned = await post(raw);
    expect(unsigned.status).toBe(401);
    // Refused before its body is read: the connection goes with the unread bytes.
    expect(unsigned.headers.connection).toBe('close');
    expect((await post(raw, `sha256=${'0'.repeat(64)}`)).status).toBe(401);
    // Signed over other bytes: the body was changed on the way.
    expect((await post(raw.replace('hello', 'hellO'), sign(raw))).status).toBe(401);
    expect(await eventsFor(from)).toEqual([]);
    expect(await drain()).toEqual([]);
  });

  it('stores a signed message once against the store whose number it was sent to, queues it, and answers first', async () => {
    const from = `91${randomInt(1e9, 9e9)}`;
    const raw = payload(numberId.a, from, 'hello');
    expect((await post(raw, sign(raw))).status).toBe(200);
    // Meta's retry of the same delivery.
    expect((await post(raw, sign(raw))).status).toBe(200);
    const rows = await eventsFor(from);
    expect(rows.map((row) => [row.store_id, row.handled_at])).toEqual([[store.a, null]]);
    // Answered before the handler ran: the job waits on the queue, the row is not handled.
    const jobs = await drain();
    expect(jobs.map((job) => [job.type, job.aggregateId, job.storeId])).toEqual([
      ['whatsapp.received', rows[0]?.id, store.a],
    ]);
    // Nothing personal in the event.
    expect(jobs[0]?.payload).toEqual({});
    await runJob(jobs[0] as DomainEvent<unknown>);
    await runJob(jobs[0] as DomainEvent<unknown>);
    expect((await eventsFor(from))[0]?.handled_at).not.toBeNull();
  });

  it("a message to store B's number never lands on store A, and a number no store holds is recorded only", async () => {
    const from = `91${randomInt(1e9, 9e9)}`;
    await inbound(numberId.b, from, 'to b');
    const unknownId = String(randomInt(1e9, 9e9));
    const unknown = await inbound(unknownId, from, 'to nobody');
    expect(unknown).toMatchObject({ delivered: true, unknownNumber: 1, stored: 0 });
    const rows = await eventsFor(from);
    expect(rows.map((row) => row.store_id)).toEqual([store.b, null]);
    expect((await drain()).map((job) => job.storeId)).toEqual([store.b]);
    await supabaseAdmin
      .from('whatsapp_events')
      .delete()
      .eq('phone_number_id', unknownId)
      .throwOnError();
  });

  it('drops messages past the per-sender limit before storing them', async () => {
    const allowed = app.limiter(2);
    const from = `91${randomInt(1e9, 9e9)}`;
    const raw = (n: number) => Buffer.from(payload(numberId.a, from, `m${n}`));
    const counts = [];
    for (const n of [1, 2, 3]) {
      const body = raw(n);
      counts.push(await app.receiveWebhook(body, sign(body.toString()), 'req', allowed));
    }
    expect(counts.map((c) => c?.limited)).toEqual([0, 0, 1]);
    expect(await eventsFor(from)).toHaveLength(2);
    // Another sender has its own count.
    expect(await allowed('someone-else')).toBe(true);
    await drain();
  });
});

describe('linking a chat (PR 20)', () => {
  const chat = `91${randomInt(1e9, 9e9)}`;

  it('a store with no live number is 409 WHATSAPP_NOT_AVAILABLE', async () => {
    const res = await request(server)
      .post('/api/me/whatsapp/link-code')
      .set(as(customer))
      .send({ storeId: store.off });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('WHATSAPP_NOT_AVAILABLE');
  });

  it('a number that merely equals the profile phone links nothing', async () => {
    await say(numberId.a, '919999999999', 'hi, it is me');
    expect(await profileOf(customer)).toMatchObject({ whatsapp_id: null, phone_verified_at: null });
  });

  it('a code links once, is stored hashed, and a second chat sending it gets nothing', async () => {
    const { url, code } = await linkCode(customer);
    expect(url.host).toBe('wa.me');
    expect(url.pathname).toBe(`/9198765${numberId.a.slice(0, 5)}`);
    const { data: stored } = await supabaseAdmin
      .from('whatsapp_link_codes')
      .select('code_hash')
      .eq('user_id', customer.id)
      .single()
      .throwOnError();
    expect(stored.code_hash).toBe(createHash('sha256').update(code).digest('hex'));
    expect(JSON.stringify(stored)).not.toContain(code);

    const sentBefore = app.fake.sent.length;
    await say(numberId.a, chat, `LINK ${code.toLowerCase()}`);
    // The customer's profile phone is 9999999999: this chat's number is not it, so nothing is verified.
    expect(await profileOf(customer)).toMatchObject({ whatsapp_id: chat, phone_verified_at: null });
    expect(app.fake.sent.slice(sentBefore)).toEqual([
      expect.objectContaining({ from: numberId.a, to: chat, kind: 'text' }),
    ]);

    const second = `91${randomInt(1e9, 9e9)}`;
    await say(numberId.a, second, `LINK ${code}`);
    expect((await profileOf(customer)).whatsapp_id).toBe(chat);
    const me = await request(server).get('/api/auth/me').set(as(customer));
    expect(me.body.user.whatsapp).toEqual({ linked: true, updates: true });
  });

  it('a wrong code answers the same as an expired one', async () => {
    const { code } = await linkCode(other);
    await supabaseAdmin
      .from('whatsapp_link_codes')
      .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq('user_id', other.id)
      .throwOnError();
    const chatX = `91${randomInt(1e9, 9e9)}`;
    const start = app.fake.sent.length;
    await say(numberId.a, chatX, `LINK ${code}`);
    await say(numberId.a, chatX, 'LINK ZZZZ2345');
    const [expired, wrong] = app.fake.sent.slice(start);
    expect(expired?.text).toBe(wrong?.text);
    expect((await profileOf(other)).whatsapp_id).toBeNull();
  });

  it('a chat already linked to another account is refused', async () => {
    const { code } = await linkCode(other);
    await say(numberId.a, chat, `LINK ${code}`);
    expect((await profileOf(other)).whatsapp_id).toBeNull();
    expect((await profileOf(customer)).whatsapp_id).toBe(chat);
  });

  it("the link verifies the phone when the chat's number is the profile's", async () => {
    const { code } = await linkCode(other);
    await say(numberId.a, '919999999999', `LINK ${code}`);
    const linked = await profileOf(other);
    expect(linked.whatsapp_id).toBe('919999999999');
    expect(linked.phone_verified_at).not.toBeNull();
    // A changed number is not verified any more.
    expect(
      (await request(server).patch('/api/me').set(as(other)).send({ phone: '9888888888' })).status,
    ).toBe(200);
    expect((await profileOf(other)).phone_verified_at).toBeNull();
    expect((await request(server).delete('/api/me/whatsapp').set(as(other))).status).toBe(204);
    expect(await profileOf(other)).toMatchObject({ whatsapp_id: null, whatsapp_opt_in_at: null });
  });

  it('a STOP whose job runs before the LINK sent ahead of it still ends the consent', async () => {
    const chatY = `91${randomInt(1e9, 9e9)}`;
    // Its own account: `other` carries links from the tests above.
    const user = await createTestUser();
    users.push(user);
    await inbound(numberId.a, chatY, `LINK ${await seedCode(user)}`);
    await inbound(numberId.a, chatY, 'STOP');
    const jobs = await drain();
    expect(jobs).toHaveLength(2);
    // Delivered out of order: the worker runs the jobs concurrently.
    for (const job of jobs.reverse()) await runJob(job);
    expect(await profileOf(user)).toMatchObject({ whatsapp_id: chatY, whatsapp_opt_in_at: null });
    expect((await eventsFor(chatY)).every((e) => e.handled_at)).toBe(true);
    await request(server).delete('/api/me/whatsapp').set(as(user));
  });

  it('a number verified on one account is not verified again on another', async () => {
    const number = `91${randomInt(1e9, 9e9)}`;
    const [first, second] = await Promise.all([createTestUser(), createTestUser()]);
    users.push(first, second);
    await supabaseAdmin
      .from('profiles')
      .update({ phone: `+${number}` })
      .in('id', [first.id, second.id])
      .throwOnError();
    await say(numberId.a, number, `LINK ${(await linkCode(first)).code}`);
    expect((await profileOf(first)).phone_verified_at).not.toBeNull();
    // The first account lets the chat go but keeps its verified number; the second may link the chat, not the number.
    expect((await request(server).delete('/api/me/whatsapp').set(as(first))).status).toBe(204);
    await say(numberId.a, number, `LINK ${(await linkCode(second)).code}`);
    expect(await profileOf(second)).toMatchObject({ whatsapp_id: number, phone_verified_at: null });
    await request(server).delete('/api/me/whatsapp').set(as(second));
  });

  it('a chat linked by its number alone is the same chat when Meta later sends its id: STOP and TAKEN see it', async () => {
    const number = `91${randomInt(1e9, 9e9)}`;
    const bsuid = `IN.${randomUUID()}`;
    const [first, second] = await Promise.all([createTestUser(), createTestUser()]);
    users.push(first, second);
    await say(numberId.a, number, `LINK ${await seedCode(first)}`);
    expect((await profileOf(first)).whatsapp_id).toBe(number);
    // The id is new, the number is the linked one: another account may not take the chat.
    const { data: taken } = await supabaseAdmin
      .rpc('link_whatsapp', {
        p_code_hash: hashOf(await seedCode(second)),
        p_wa_id: bsuid,
        p_sender_phone: number,
      })
      .throwOnError();
    expect(taken).toBe('TAKEN');

    const start = app.fake.sent.length;
    await sayWithId(numberId.b, number, bsuid, 'STOP');
    // The link moved to the id, and its consent is off.
    expect(await profileOf(first)).toMatchObject({ whatsapp_id: bsuid, whatsapp_opt_in_at: null });
    expect(app.fake.sent.slice(start).map((m) => m.text)).toEqual([
      expect.stringContaining('are off'),
    ]);
    // Once Meta has an id for a person, every message carries it (docs/adr/013): a later LINK from the same chat
    // arrives with the id and the number, and the chat stays the first account's.
    await sayWithId(numberId.a, number, bsuid, `LINK ${await seedCode(second)}`);
    expect((await profileOf(second)).whatsapp_id).toBeNull();

    // STOP from a chat no account holds does not claim updates were turned off.
    const stranger = app.fake.sent.length;
    await sayWithId(numberId.a, `91${randomInt(1e9, 9e9)}`, `IN.${randomUUID()}`, 'stop');
    expect(app.fake.sent.slice(stranger).map((m) => m.text)).toEqual([
      expect.stringContaining('not linked'),
    ]);
  });

  it('a LINK job delivered again after its link committed answers linked, not invalid', async () => {
    const chatR = `91${randomInt(1e9, 9e9)}`;
    const user = await createTestUser();
    users.push(user);
    const code = await seedCode(user);
    await inbound(numberId.a, chatR, `LINK ${code}`);
    const [job] = (await drain()) as DomainEvent<unknown>[];
    const start = app.fake.sent.length;
    await runJob(job as DomainEvent<unknown>);
    // The worker died before marking the message handled: the queue delivers it again.
    await supabaseAdmin
      .from('whatsapp_events')
      .update({ handled_at: null })
      .eq('id', job?.aggregateId ?? '')
      .throwOnError();
    await runJob(job as DomainEvent<unknown>);
    const [first, again] = app.fake.sent.slice(start).map((m) => m.text);
    expect(first).toContain('is linked');
    expect(again).toBe(first);
    // Another chat sending the used code is still refused.
    const { data } = await supabaseAdmin
      .rpc('link_whatsapp', {
        p_code_hash: hashOf(code),
        p_wa_id: `91${randomInt(1e9, 9e9)}`,
        p_sender_phone: null as unknown as string,
      })
      .throwOnError();
    expect(data).toBe('INVALID');
  });

  it('two accounts linking one chat at once: one is linked, the other told the chat is taken', async () => {
    const [first, second] = await Promise.all([createTestUser(), createTestUser()]);
    users.push(first, second);
    for (let round = 0; round < 10; round += 1) {
      const chatR = `91${randomInt(1e9, 9e9)}`;
      const codes = await Promise.all([seedCode(first), seedCode(second)]);
      const answers = await Promise.all(
        codes.map(async (code) => {
          const { data } = await supabaseAdmin
            .rpc('link_whatsapp', {
              p_code_hash: hashOf(code),
              p_wa_id: chatR,
              p_sender_phone: chatR,
            })
            .throwOnError();
          return data;
        }),
      );
      expect(answers.sort()).toEqual(['LINKED', 'TAKEN']);
      await supabaseAdmin
        .from('profiles')
        .update({ whatsapp_id: null })
        .in('id', [first.id, second.id])
        .throwOnError();
    }
  });

  it("an admin's linked chat never verifies the admin's phone", async () => {
    const number = `91${randomInt(1e9, 9e9)}`;
    await supabaseAdmin
      .from('profiles')
      .update({ phone: `+${number}` })
      .eq('id', admin.id)
      .throwOnError();
    await say(numberId.a, number, `LINK ${await seedCode(admin)}`);
    expect(await profileOf(admin)).toMatchObject({ whatsapp_id: number, phone_verified_at: null });
    await request(server).delete('/api/me/whatsapp').set(as(admin));
  });

  it("STOP in café B's chat clears the consent the link through café A gave, and nothing else", async () => {
    await say(numberId.b, chat, 'stop');
    const after = await profileOf(customer);
    expect(after).toMatchObject({ whatsapp_id: chat, whatsapp_opt_in_at: null });
    // The Profile switch turns updates back on; it is the caller's own row only.
    expect(
      (await request(server).patch('/api/me/whatsapp').set(as(customer)).send({ updates: true }))
        .status,
    ).toBe(204);
    expect((await profileOf(customer)).whatsapp_opt_in_at).not.toBeNull();
    expectError(
      await request(server).patch('/api/me/whatsapp').set(as(other)).send({ updates: true }),
      404,
      'NOT_FOUND',
    );
  });
});

describe('order updates (PR 21)', () => {
  it('nothing goes while the monthly cap is 0', async () => {
    await setCap(0);
    const id = await order(customer, 'a', 'READY');
    const { sent } = await notify(id, 'order.ready');
    expect(sent).toEqual([]);
  });

  it("READY sends one template from the order's café's number, and a repeated READY none", async () => {
    await setCap(1000);
    for (const key of ['a', 'b'] as const) {
      const id = await order(customer, key, 'READY');
      const first = await notify(id, 'order.ready');
      expect(first.jobs.map((job) => Object.keys(job.payload))).toEqual([['notificationId']]);
      expect(first.sent).toEqual([
        expect.objectContaining({
          from: numberId[key],
          to: (await profileOf(customer)).whatsapp_id,
          kind: 'template',
          template: expect.objectContaining({ name: 'order_ready', urlButtonSuffix: id }),
        }),
      ]);
      // The event again, and the same job again: nothing more.
      expect((await notify(id, 'order.ready')).sent).toEqual([]);
      for (const job of first.jobs) await runJob(job);
      expect(app.fake.sent.filter((m) => m.template?.urlButtonSuffix === id)).toHaveLength(1);
    }
  });

  it('an unlinked or opted-out customer, a café with no live number, and the flag off send nothing', async () => {
    expect((await notify(await order(other, 'a', 'READY'), 'order.ready')).sent).toEqual([]);
    await request(server).patch('/api/me/whatsapp').set(as(customer)).send({ updates: false });
    expect((await notify(await order(customer, 'a', 'READY'), 'order.ready')).sent).toEqual([]);
    await request(server).patch('/api/me/whatsapp').set(as(customer)).send({ updates: true });

    await supabaseAdmin
      .from('stores')
      .update({ whatsapp_status: 'PENDING' })
      .eq('id', store.b)
      .throwOnError();
    expect((await notify(await order(customer, 'b', 'READY'), 'order.ready')).sent).toEqual([]);
    await supabaseAdmin
      .from('stores')
      .update({ whatsapp_status: 'LIVE' })
      .eq('id', store.b)
      .throwOnError();

    await setFlag(false);
    expect((await notify(await order(customer, 'a', 'READY'), 'order.ready')).sent).toEqual([]);
    await setFlag(true);
  });

  it('stops at the cap', async () => {
    const { count } = await supabaseAdmin
      .from('whatsapp_sends')
      .select('*', { count: 'exact', head: true })
      .gte(
        'claimed_at',
        new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString(),
      )
      .throwOnError();
    await setCap((count ?? 0) + 1);
    expect((await notify(await order(customer, 'a', 'READY'), 'order.ready')).sent).toHaveLength(1);
    expect((await notify(await order(customer, 'a', 'READY'), 'order.ready')).sent).toEqual([]);
    await setCap(1000);
  });

  it('a refused send gives its place under the cap back; an unknown outcome keeps it', async () => {
    const { count } = await supabaseAdmin
      .from('whatsapp_sends')
      .select('*', { count: 'exact', head: true })
      .gte(
        'claimed_at',
        new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString(),
      )
      .throwOnError();
    await setCap((count ?? 0) + 1);
    const failOnce = async (retryable: boolean, attempt: number) => {
      const id = await order(customer, 'a', 'READY');
      app.fake.answer = () =>
        new app.IntegrationError('whatsapp', 'send', retryable, { cause: new Error('refused') });
      await app.notifyHandler.handle(
        {
          msgId: 0,
          attempt: 1,
          enqueuedAt: new Date().toISOString(),
          event: await eventOf(id, 'order.ready'),
        },
        { log, signal: new AbortController().signal },
      );
      const [job] = await drain();
      const failure = await app.whatsappHandler
        .handle(
          {
            msgId: 0,
            attempt,
            enqueuedAt: new Date().toISOString(),
            event: job as DomainEvent<unknown>,
          },
          { log, signal: new AbortController().signal },
        )
        .catch((err: unknown) => err);
      expect(failure).toBeInstanceOf(app.IntegrationError);
      app.fake.answer = () => null;
    };
    // Meta refused it (not retryable): its place is free again.
    await failOnce(false, 1);
    // A retryable failure on the last attempt may be an accepted send whose answer was lost: its place stays taken.
    await failOnce(true, app.whatsappHandler.maxAttempts);
    expect((await notify(await order(customer, 'a', 'READY'), 'order.ready')).sent).toEqual([]);
    await setCap(1000);
  });

  it('a provider failure is retryable, and the retry sends once', async () => {
    const id = await order(customer, 'a', 'READY');
    app.fake.answer = () =>
      new app.IntegrationError('whatsapp', 'send', true, {
        cause: new Error('WhatsApp answered 503'),
      });
    await app.notifyHandler.handle(
      {
        msgId: 0,
        attempt: 1,
        enqueuedAt: new Date().toISOString(),
        event: await eventOf(id, 'order.ready'),
      },
      { log, signal: new AbortController().signal },
    );
    const [job] = await drain();
    const failure = await runJob(job as DomainEvent<unknown>).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(app.IntegrationError);
    expect((failure as { retryable: boolean }).retryable).toBe(true);
    expect(app.whatsappHandler.maxAttempts).toBeGreaterThan(1);
    app.fake.answer = () => null;
    await runJob(job as DomainEvent<unknown>);
    await runJob(job as DomainEvent<unknown>);
    expect(app.fake.sent.filter((m) => m.template?.urlButtonSuffix === id)).toHaveLength(1);
  });
});

it('no number, WhatsApp id, message text or link code reached a log line', async () => {
  const { code } = await linkCode(other);
  const chat = `91${randomInt(1e9, 9e9)}`;
  await say(numberId.a, chat, `LINK ${code}`);
  await say(numberId.a, chat, 'my secret order text');
  const all = JSON.stringify(lines);
  expect(lines.length).toBeGreaterThan(0);
  for (const value of [chat, code, 'my secret order text', '919999999999', APP_SECRET])
    expect(all).not.toContain(value);
});

describe('SQL guards (review fixes)', () => {
  it('a phone edit in flight finishes before a link reads the phone: the new number is not verified', async () => {
    const user = await createTestUser();
    users.push(user);
    const oldPhone = String(randomInt(6e9, 9e9));
    const newPhone = String(randomInt(6e9, 9e9));
    await supabaseAdmin
      .from('profiles')
      .update({ phone: oldPhone, phone_verified_at: null })
      .eq('id', user.id)
      .throwOnError();
    const code = await seedCode(user);
    // The edit (clearing verification, as PATCH /me does) holds the row for 4 s before it commits.
    const edit = promisify(execFile)('pnpm', [
      'exec',
      'supabase',
      'db',
      'query',
      `/* race-${tag}-${user.id} */ do $$ begin
        update public.profiles set phone = '${newPhone}', phone_verified_at = null where id = '${user.id}';
        perform pg_sleep(4);
      end $$;`,
    ]);
    for (let tries = 0; tries < 20; tries++) {
      const held = localSql<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity
          where query like '%race-${tag}-${user.id}%' and query not like '%pg_stat_activity%'`,
      );
      if (held[0]?.n) break;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    const { data } = await supabaseAdmin
      .rpc('link_whatsapp', {
        p_code_hash: hashOf(code),
        p_wa_id: `91${oldPhone}`,
        p_sender_phone: `91${oldPhone}`,
      })
      .throwOnError();
    await edit;
    expect(data).toBe('LINKED');
    const { data: row } = await supabaseAdmin
      .from('profiles')
      .select('phone, phone_verified_at')
      .eq('id', user.id)
      .single()
      .throwOnError();
    expect(row).toEqual({ phone: newPhone, phone_verified_at: null });
  }, 60_000);

  it('an unsent claim from an earlier month is re-admitted under the new month cap', async () => {
    const claim = async (id: string, now: string) => {
      const { data } = await supabaseAdmin
        .rpc('claim_whatsapp_send', {
          p_notification_id: id,
          p_store_id: store.a,
          p_now: now,
        })
        .throwOnError();
      return data;
    };
    const [a, b] = [randomUUID(), randomUUID()];
    const january = '2031-01-31T23:59:00Z';
    const february = '2031-02-01T00:05:00Z';
    try {
      await setCap(1);
      expect(await claim(a, january)).toBe('CLAIMED');
      // A's retry in February takes February's only place; B then finds the month full.
      expect(await claim(a, february)).toBe('CLAIMED');
      expect(await claim(b, february)).toBe('CAPPED');
      // A again in February is the same place, not a second one.
      expect(await claim(a, february)).toBe('CLAIMED');
      expect(await claim(b, february)).toBe('CAPPED');
    } finally {
      await supabaseAdmin.from('whatsapp_sends').delete().in('notification_id', [a, b]);
      await setCap(originalCap);
    }
  });
});
