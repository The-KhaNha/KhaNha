// Local only: the shared setup of the WhatsApp chat tests (P7-B.3b/3c, PRs 22–25). Each test file that calls
// useChatApp() loads its own copy of the app whose logger keeps every line (`lines`), its own cafés, numbers and users.
import { randomInt, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { pino, type Logger } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, expect, vi } from 'vitest';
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
import { paidOrderRequest } from '../setup/payments';

export const lines: Record<string, unknown>[] = [];
export const tag = randomUUID().slice(0, 8);
export let server: Server;
export let log: Logger;
export let brandId = '';
export const store = { a: '', b: '' };
export const slug = { a: `wac-a-${tag}`, b: `wac-b-${tag}` };
export const item = { a: '', b: '' };
export const numberId = { a: String(randomInt(1e9, 9e9)), b: String(randomInt(1e9, 9e9)) };
export const users: TestUser[] = [];
export let customer: TestUser;
export let other: TestUser;
export let staffA: TestUser;
export let staffB: TestUser;
export let managerA: TestUser;
export let app: {
  fake: FakeWhatsAppSender;
  invalidate: (key?: string) => void;
  whatsappHandler: typeof import('../../src/jobs/whatsapp').whatsappHandler;
  /** The app's own copy (loaded after the logger mock), so its error handler knows an error a test throws. */
  IntegrationError: typeof import('../../src/utils/errors').IntegrationError;
};

export const as = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
export const sender = () => String(randomInt(1e11, 9e11));
export const SECRET_TEXT = `secret words ${tag}`;
export const NAME = `Asha ${tag}`;

export async function drain(): Promise<DomainEvent<unknown>[]> {
  const { data } = await supabaseAdmin
    .rpc('queue_read', { p_queue: 'q_whatsapp', p_vt_seconds: 0, p_qty: 1000, p_poll_seconds: 0 })
    .throwOnError();
  for (const row of data)
    await supabaseAdmin
      .rpc('queue_delete', { p_queue: 'q_whatsapp', p_msg_id: row.msg_id })
      .throwOnError();
  return data.map((row) => row.message as unknown as DomainEvent<unknown>);
}
export const runJob = (event: DomainEvent<unknown>) =>
  app.whatsappHandler.handle(
    { msgId: 0, attempt: 1, enqueuedAt: new Date().toISOString(), event },
    { log, signal: new AbortController().signal },
  );
/** Delivers a text (or, with `{ tap }`, a tap on a button or row) through the fake, runs its job, returns the answer. */
export async function send(
  key: 'a' | 'b',
  from: string,
  said: string,
  opts: { tap?: boolean } = {},
) {
  const before = app.fake.sent.length;
  const res = await request(server)
    .post('/api/fake-whatsapp/inbound')
    .send({
      phoneNumberId: numberId[key],
      from,
      name: NAME,
      ...(opts.tap ? { replyId: said } : { text: said }),
    });
  expect(res.status).toBe(200);
  for (const event of await drain()) await runJob(event);
  return app.fake.sent.slice(before);
}
export const tap = (key: 'a' | 'b', from: string, id: string) => send(key, from, id, { tap: true });
/** Delivers several messages from one sender, then runs their jobs at once, as the worker's concurrency can. */
export async function sendAtOnce(
  key: 'a' | 'b',
  from: string,
  messages: ({ text: string } | { replyId: string })[],
) {
  for (const message of messages)
    await request(server)
      .post('/api/fake-whatsapp/inbound')
      .send({ phoneNumberId: numberId[key], from, name: NAME, ...message })
      .expect(200);
  await Promise.all((await drain()).map(runJob));
}
export type Sent = FakeWhatsAppSender['sent'][number];
export const words = (sent: Sent[]) => JSON.stringify(sent);
export const rowIds = (message: Sent | undefined) =>
  (
    (message?.interactive?.action as { sections?: { rows: { id: string }[] }[] } | undefined)
      ?.sections ?? []
  ).flatMap((s) => s.rows.map((r) => r.id));
export const chatOf = async (key: 'a' | 'b', from: string) => {
  const { data } = await supabaseAdmin
    .from('whatsapp_chats')
    .select()
    .eq('store_id', store[key])
    .eq('wa_id', from)
    .single()
    .throwOnError();
  return data;
};
export const link = (user: TestUser, from: string) =>
  supabaseAdmin
    .from('profiles')
    .update({ whatsapp_id: from, whatsapp_opt_in_at: new Date().toISOString() })
    .eq('id', user.id)
    .throwOnError();
export async function order(user: TestUser, key: 'a' | 'b', collect = false) {
  // Placed and paid through checkout (POST /api/orders is retired).
  const res = await paidOrderRequest(request(server))
    .set(as(user))
    .send({
      customerPhone: '9999999999',
      storeId: store[key],
      items: [{ menuItemId: item[key], quantity: 1 }],
    });
  expect(res.status).toBe(201);
  const id = res.body.order.id as string;
  if (collect)
    for (const status of ['PREPARING', 'READY', 'COLLECTED'] as const)
      expect(
        (
          await moveOrder(request(server), store[key], id, status).set(
            as(key === 'a' ? staffA : staffB),
          )
        ).status,
      ).toBe(200);
  return id;
}
export const setStore = async (
  key: 'a' | 'b',
  values: { whatsapp_inbox_enabled?: boolean; support_whatsapp_number?: string | null },
) => {
  await supabaseAdmin.from('stores').update(values).eq('id', store[key]).throwOnError();
  app.invalidate();
};
export const setFlag = async (key: string, enabled: boolean) => {
  await supabaseAdmin.from('feature_flags').update({ enabled }).eq('key', key).throwOnError();
  app.invalidate('feature_flags');
};
/** A chat already handed to store A's staff, with one message from the customer. */
export async function handedOver() {
  const from = sender();
  await tap('a', from, 'CHAT');
  await send('a', from, SECRET_TEXT);
  return { from, chat: await chatOf('a', from) };
}

/**
 * A chat with store A's staff whose customer last wrote `hours` ago. Inserted: an update never moves the window back.
 */
export async function staffChat(hours: number) {
  const from = sender();
  const { data: chat } = await supabaseAdmin
    .from('whatsapp_chats')
    .insert({
      store_id: store.a,
      wa_id: from,
      mode: 'STAFF',
      last_inbound_at: new Date(Date.now() - hours * 3_600_000).toISOString(),
    })
    .select()
    .single()
    .throwOnError();
  return { from, chat };
}

/** Registers the file's setup and teardown: the app, two cafés with a live number and a menu item each, the users. */
export function useChatApp() {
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
    log = (await import('../../src/utils/logger.js')).logger;
    const { fakeWhatsAppSender } = await import('../../src/integrations/whatsapp/fake.js');
    app = {
      fake: fakeWhatsAppSender(),
      invalidate: (await import('../../src/utils/cache.js')).invalidate,
      whatsappHandler: (await import('../../src/jobs/whatsapp.js')).whatsappHandler,
      IntegrationError: (await import('../../src/utils/errors.js')).IntegrationError,
    };
    (await import('../../src/integrations/whatsapp/index.js')).useWhatsAppSender(app.fake);
    server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');

    const { data: brand } = await supabaseAdmin
      .from('brands')
      .insert({ name: 'WA chat', slug: `wac-${tag}`, status: 'ACTIVE' })
      .select('id')
      .single()
      .throwOnError();
    brandId = brand.id;
    for (const key of ['a', 'b'] as const) {
      const { data } = await supabaseAdmin
        .from('stores')
        .insert({
          name: `Chat café ${key}`,
          slug: slug[key],
          brand_id: brandId,
          status: 'ACTIVE',
          is_open: true,
          tagline: 'Test',
          description: 'A store for whatsappChat.test.ts',
          contact_phone: '+919876543210',
          whatsapp_phone_number_id: numberId[key],
          whatsapp_number: `9198${randomInt(1e7, 9e7)}`,
          whatsapp_status: 'LIVE',
        })
        .select('id')
        .single()
        .throwOnError();
      store[key] = data.id;
      const { data: menuItem } = await supabaseAdmin
        .from('menu_items')
        .insert({
          store_id: data.id,
          name: `Chai ${key}`,
          description: 'Test',
          category: 'Drinks',
          image_url: '/images/x.jpg',
          price_paise: 2000,
          stock_quantity: 500,
        })
        .select('id')
        .single()
        .throwOnError();
      item[key] = menuItem.id;
    }
    [customer, other] = await Promise.all([createTestUser(), createTestUser()]);
    staffA = await createStoreMember(store.a, 'STAFF');
    staffB = await createStoreMember(store.b, 'STAFF');
    managerA = await createStoreMember(store.a, 'MANAGER');
    users.push(customer, other, staffA, staffB, managerA);
    await drain();
  }, 90_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    vi.doUnmock('../../src/utils/logger');
    await drain();
    // Both ship on (whatsapp_ordering since the cart handoff, PR 26).
    await setFlag('whatsapp_ordering', true);
    await setFlag('whatsapp_chat', true);
    await supabaseAdmin
      .from('whatsapp_events')
      .delete()
      .in('phone_number_id', Object.values(numberId))
      .throwOnError();
    await deleteTestStores(Object.values(store), [brandId], users);
  });
}
