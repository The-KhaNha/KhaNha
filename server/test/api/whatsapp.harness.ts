// Local only: the shared setup of the WhatsApp tests (P7-B.3a, PRs 19–21). Each test file that calls useWhatsAppApp()
// loads its own copy of the app whose logger keeps every line (`lines`), its own stores, cafés' numbers and users.
import { createHash, createHmac, randomInt, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { pino, type Logger } from 'pino';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, expect, vi } from 'vitest';
import type * as LoggerModule from '../../src/utils/logger';
import type { DomainEvent } from '../../src/jobs/runner';
import type { FakeWhatsAppSender } from '../../src/integrations/whatsapp/fake';
import { supabaseAdmin } from '../../src/utils/supabase';
import {
  createStoreMember,
  createTestUser,
  deleteTestStores,
  moveOrder,
  type TestUser,
} from '../setup/helpers';
import { placePaidOrder } from '../setup/payments';

export const lines: Record<string, unknown>[] = [];
export const tag = randomUUID().slice(0, 8);
export const APP_SECRET = 'local-whatsapp-app-secret';
export let server: Server;
export let log: Logger;
export let brandId = '';
export const store = { a: '', b: '', off: '' };
export const item = { a: '', b: '' };
// Meta's ids for the two cafés' numbers, unique per run.
export const numberId = { a: String(randomInt(1e9, 9e9)), b: String(randomInt(1e9, 9e9)) };
export const users: TestUser[] = [];
export let admin: TestUser;
export let staffA: TestUser;
export let staffB: TestUser;
export let customer: TestUser;
export let other: TestUser;
export let originalCap = 0;

// Modules of this test's app instance, loaded after the logger mock.
export let app: {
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

export const as = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
export const sign = (raw: string) =>
  `sha256=${createHmac('sha256', APP_SECRET).update(raw).digest('hex')}`;
export const payload = (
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
export const post = (raw: string, signature?: string) => {
  const req = request(server)
    .post('/api/webhooks/whatsapp')
    .set('Content-Type', 'application/json');
  return (signature === undefined ? req : req.set('X-Hub-Signature-256', signature)).send(raw);
};
/** Delivers one text through the fake route, as Meta would. */
export const inbound = async (
  phoneNumberId: string,
  from: string,
  text: string,
  messageId?: string,
) => {
  const res = await request(server)
    .post('/api/fake-whatsapp/inbound')
    .send({ phoneNumberId, from, text, ...(messageId && { messageId }) });
  expect(res.status).toBe(200);
  return res.body as { delivered: boolean; stored: number; repeats: number; unknownNumber: number };
};
export const eventsFor = async (from: string) => {
  const { data } = await supabaseAdmin
    .from('whatsapp_events')
    .select('id, message_id, store_id, handled_at, body')
    .eq('wa_id', from)
    .order('received_at')
    .throwOnError();
  return data;
};
/** Every message waiting on q_whatsapp, removed from it. Only this suite uses the queue. */
export async function drain(): Promise<DomainEvent<{ notificationId?: string }>[]> {
  const { data } = await supabaseAdmin
    .rpc('queue_read', { p_queue: 'q_whatsapp', p_vt_seconds: 0, p_qty: 1000, p_poll_seconds: 0 })
    .throwOnError();
  for (const row of data)
    await supabaseAdmin
      .rpc('queue_delete', { p_queue: 'q_whatsapp', p_msg_id: row.msg_id })
      .throwOnError();
  return data.map((row) => row.message as unknown as DomainEvent<{ notificationId?: string }>);
}
export const runJob = (event: DomainEvent<unknown>) =>
  app.whatsappHandler.handle(
    { msgId: 0, attempt: 1, enqueuedAt: new Date().toISOString(), event },
    { log, signal: new AbortController().signal },
  );
/** Delivers a message and runs the job it queued, as the worker would. */
export async function say(phoneNumberId: string, from: string, text: string) {
  await inbound(phoneNumberId, from, text);
  for (const event of await drain()) await runJob(event);
}
/** Like say(), from a chat Meta names by its business-scoped id as well as its number. */
export async function sayWithId(
  phoneNumberId: string,
  from: string,
  fromUserId: string,
  text: string,
) {
  const raw = payload(phoneNumberId, from, text, undefined, fromUserId);
  expect((await post(raw, sign(raw))).status).toBe(200);
  for (const event of await drain()) await runJob(event);
}
export const hashOf = (code: string) => createHash('sha256').update(code).digest('hex');
/** A live link code for `user`, written straight to the table (no café number needed). */
export async function seedCode(user: TestUser) {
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
export async function linkCode(user: TestUser, storeId = store.a) {
  const res = await request(server)
    .post('/api/me/whatsapp/link-code')
    .set(as(user))
    .send({ storeId });
  expect(res.status).toBe(201);
  const url = new URL(res.body.link.url as string);
  return { url, code: (url.searchParams.get('text') ?? '').replace('LINK ', '') };
}
export const profileOf = async (user: TestUser) => {
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('whatsapp_id, whatsapp_opt_in_at, phone_verified_at')
    .eq('id', user.id)
    .single()
    .throwOnError();
  return data;
};
export const setCap = async (cap: number) => {
  await supabaseAdmin
    .from('site_settings')
    .update({ whatsapp_monthly_template_cap: cap })
    .eq('id', true)
    .throwOnError();
};
export const setFlag = async (enabled: boolean) => {
  await supabaseAdmin
    .from('feature_flags')
    .update({ enabled })
    .eq('key', 'notifications_whatsapp')
    .throwOnError();
  app.invalidate('feature_flags');
};
/** An order at `key` for `user`, moved by the store's staff to `status`; returns its id. */
export async function order(user: TestUser, key: 'a' | 'b', status?: 'READY') {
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
export async function eventOf(orderId: string, type: string): Promise<DomainEvent<unknown>> {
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
export async function notify(orderId: string, type: string) {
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

/** Registers the hooks that build this file's app, stores and users, and tear them down. */
export function useWhatsAppApp() {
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
}
