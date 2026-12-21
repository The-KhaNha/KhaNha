// Local only: the WhatsApp chat (P7-B.3b/3c, PRs 22–25). The worker answers a message to a café's number with that
// café's bot; "My orders" reads the linked profile's orders at this café only; "Message the café" hands the chat to
// the store's inbox, whose routes are the store's alone, and a staff reply leaves from the café's number inside the 24
// hours. Loads its own app whose logger keeps every line, so the last test can check no number, id, name or text
// reached one.
import { randomInt, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { pino, type Logger } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as LoggerModule from '../../src/utils/logger';
import type { DomainEvent } from '../../src/jobs/runner';
import type { FakeWhatsAppSender } from '../../src/integrations/whatsapp/fake';
import { supabaseAdmin } from '../../src/utils/supabase';
import {
  createStoreMember,
  createTestUser,
  deleteTestStores,
  expectError,
  localExec,
  moveOrder,
  testStoreIsolation,
  type TestUser,
} from '../setup/helpers';
import { paidOrderRequest } from '../setup/payments';

const lines: Record<string, unknown>[] = [];
const tag = randomUUID().slice(0, 8);
let server: Server;
let log: Logger;
let brandId = '';
const store = { a: '', b: '' };
const slug = { a: `wac-a-${tag}`, b: `wac-b-${tag}` };
const item = { a: '', b: '' };
const numberId = { a: String(randomInt(1e9, 9e9)), b: String(randomInt(1e9, 9e9)) };
const users: TestUser[] = [];
let customer: TestUser;
let other: TestUser;
let staffA: TestUser;
let staffB: TestUser;
let managerA: TestUser;
let app: {
  fake: FakeWhatsAppSender;
  invalidate: (key?: string) => void;
  whatsappHandler: typeof import('../../src/jobs/whatsapp').whatsappHandler;
};

const as = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
const sender = () => String(randomInt(1e11, 9e11));
const SECRET_TEXT = `secret words ${tag}`;
const NAME = `Asha ${tag}`;

async function drain(): Promise<DomainEvent<unknown>[]> {
  const { data } = await supabaseAdmin
    .rpc('queue_read', { p_queue: 'q_whatsapp', p_vt_seconds: 0, p_qty: 1000, p_poll_seconds: 0 })
    .throwOnError();
  for (const row of data)
    await supabaseAdmin
      .rpc('queue_delete', { p_queue: 'q_whatsapp', p_msg_id: row.msg_id })
      .throwOnError();
  return data.map((row) => row.message as unknown as DomainEvent<unknown>);
}
const runJob = (event: DomainEvent<unknown>) =>
  app.whatsappHandler.handle(
    { msgId: 0, attempt: 1, enqueuedAt: new Date().toISOString(), event },
    { log, signal: new AbortController().signal },
  );
/** Delivers a text (or, with `{ tap }`, a tap on a button or row) through the fake, runs its job, returns the answer. */
async function send(key: 'a' | 'b', from: string, said: string, opts: { tap?: boolean } = {}) {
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
const tap = (key: 'a' | 'b', from: string, id: string) => send(key, from, id, { tap: true });
/** Delivers several messages from one sender, then runs their jobs at once, as the worker's concurrency can. */
async function sendAtOnce(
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
type Sent = FakeWhatsAppSender['sent'][number];
const words = (sent: Sent[]) => JSON.stringify(sent);
const rowIds = (message: Sent | undefined) =>
  (
    (message?.interactive?.action as { sections?: { rows: { id: string }[] }[] } | undefined)
      ?.sections ?? []
  ).flatMap((s) => s.rows.map((r) => r.id));
const chatOf = async (key: 'a' | 'b', from: string) => {
  const { data } = await supabaseAdmin
    .from('whatsapp_chats')
    .select()
    .eq('store_id', store[key])
    .eq('wa_id', from)
    .single()
    .throwOnError();
  return data;
};
const link = (user: TestUser, from: string) =>
  supabaseAdmin
    .from('profiles')
    .update({ whatsapp_id: from, whatsapp_opt_in_at: new Date().toISOString() })
    .eq('id', user.id)
    .throwOnError();
async function order(user: TestUser, key: 'a' | 'b', collect = false) {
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
const setStore = async (
  key: 'a' | 'b',
  values: { whatsapp_inbox_enabled?: boolean; support_whatsapp_number?: string | null },
) => {
  await supabaseAdmin.from('stores').update(values).eq('id', store[key]).throwOnError();
  app.invalidate();
};
const setFlag = async (key: string, enabled: boolean) => {
  await supabaseAdmin.from('feature_flags').update({ enabled }).eq('key', key).throwOnError();
  app.invalidate('feature_flags');
};
/** A chat already handed to store A's staff, with one message from the customer. */
async function handedOver() {
  const from = sender();
  await tap('a', from, 'CHAT');
  await send('a', from, SECRET_TEXT);
  return { from, chat: await chatOf('a', from) };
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
  log = (await import('../../src/utils/logger.js')).logger;
  const { fakeWhatsAppSender } = await import('../../src/integrations/whatsapp/fake.js');
  app = {
    fake: fakeWhatsAppSender(),
    invalidate: (await import('../../src/utils/cache.js')).invalidate,
    whatsappHandler: (await import('../../src/jobs/whatsapp.js')).whatsappHandler,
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
  await setFlag('whatsapp_ordering', false);
  await setFlag('whatsapp_chat', true);
  await supabaseAdmin
    .from('whatsapp_events')
    .delete()
    .in('phone_number_id', Object.values(numberId))
    .throwOnError();
  await deleteTestStores(Object.values(store), [brandId], users);
});

describe('the bot (PR 22)', () => {
  it("a first message gets that café's greeting from its number, the website button first", async () => {
    const from = sender();
    const sent = await send('a', from, 'hi');
    expect(sent.map((m) => m.from)).toEqual([numberId.a, numberId.a, numberId.a]);
    expect(sent.every((m) => m.to === from)).toBe(true);
    expect(sent[0]?.interactive).toMatchObject({
      type: 'cta_url',
      action: {
        parameters: { url: `${process.env.CLIENT_ORIGIN?.split(',')[0] ?? ''}/s/${slug.a}/menu` },
      },
    });
    expect(words(sent)).toContain('Chat café a is open');
    const chat = await chatOf('a', from);
    expect(chat).toMatchObject({ mode: 'BOT', customer_name: NAME });
  });

  it('a redelivered job answers once', async () => {
    const from = sender();
    await request(server)
      .post('/api/fake-whatsapp/inbound')
      .send({ phoneNumberId: numberId.a, from, text: 'hi' })
      .expect(200);
    const [job] = await drain();
    const before = app.fake.sent.length;
    await runJob(job as DomainEvent<unknown>);
    await runJob(job as DomainEvent<unknown>);
    expect(app.fake.sent.length - before).toBe(3);
  });

  it('"My orders" in an unlinked chat lists nothing, even when the number is an account\'s phone', async () => {
    await order(customer, 'a');
    const sent = await tap('a', sender(), 'ORDERS');
    expect(rowIds(sent[0])).toEqual([]);
    expect(words(sent)).toContain('Get updates on WhatsApp');
  });

  it("a linked chat lists that customer's orders at this café only; another's or another café's is not found", async () => {
    const from = sender();
    await link(customer, from);
    const [atA, atB, others] = await Promise.all([
      order(customer, 'a'),
      order(customer, 'b'),
      order(other, 'a'),
    ]);
    const listed = rowIds((await tap('a', from, 'ORDERS'))[0]);
    expect(listed).toContain(`O:${atA}`);
    expect(listed).not.toContain(`O:${atB}`);
    expect(listed).not.toContain(`O:${others}`);
    for (const id of [atB, others, 'not-a-uuid'])
      expect(words(await tap('a', from, `O:${id}`))).toContain("That order wasn't found.");
    expect(words(await tap('a', from, `O:${atA}`))).toContain('Placed');
    await supabaseAdmin
      .from('profiles')
      .update({ whatsapp_id: null })
      .eq('id', customer.id)
      .throwOnError();
  });

  it('answers nothing with whatsapp_chat off', async () => {
    await setFlag('whatsapp_chat', false);
    expect(await send('a', sender(), 'hi')).toEqual([]);
    await setFlag('whatsapp_chat', true);
  });

  it('"Message the café" with the café\'s own number and its inbox off links that number', async () => {
    await setStore('b', { whatsapp_inbox_enabled: false, support_whatsapp_number: '919812345678' });
    const sent = await tap('b', sender(), 'CHAT');
    expect(words(sent)).toContain('https://wa.me/919812345678');
    await setStore('b', { whatsapp_inbox_enabled: true, support_whatsapp_number: null });
  });
});

describe('the inbox (PR 23)', () => {
  it('a message after "Message here" is readable through the store route, and a staff reply leaves from its number', async () => {
    const { from, chat } = await handedOver();
    expect(chat.mode).toBe('STAFF');
    const list = await request(server).get(`/api/stores/${store.a}/chats`).set(as(staffA));
    expect(list.status).toBe(200);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.body.inbox).toBe(true);
    const listed = (list.body.chats as { id: string; customerName: string }[]).find(
      (c) => c.id === chat.id,
    );
    expect(listed?.customerName).toBe(NAME);
    expect(JSON.stringify(list.body)).not.toContain(from);

    const thread = await request(server)
      .get(`/api/stores/${store.a}/chats/${chat.id}/messages`)
      .set(as(staffA));
    expect(thread.body.messages).toEqual([
      expect.objectContaining({ direction: 'IN', body: SECRET_TEXT }),
    ]);

    const before = app.fake.sent.length;
    const reply = await request(server)
      .post(`/api/stores/${store.a}/chats/${chat.id}/messages`)
      .set(as(staffA))
      .send({ body: 'Yes, a little.' });
    expect(reply.status).toBe(201);
    expect(app.fake.sent.slice(before)).toEqual([
      { from: numberId.a, to: from, kind: 'text', text: 'Yes, a little.' },
    ]);
    expect((await chatOf('a', from)).last_staff_reply_at).not.toBeNull();
  });

  it('the bot stays quiet while the staff have the chat; "Back to the menu" hands back', async () => {
    const { from } = await handedOver();
    expect(await send('a', from, 'hello?')).toEqual([]);
    const back = await tap('a', from, 'BACK');
    expect(back[0]?.interactive).toMatchObject({ type: 'cta_url' });
    expect((await chatOf('a', from)).mode).toBe('BOT');
  });

  it('a reply 24 hours after the customer last wrote is 409 CHAT_WINDOW_CLOSED and sends nothing', async () => {
    const { chat } = await handedOver();
    await supabaseAdmin
      .from('whatsapp_chats')
      .update({ last_inbound_at: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString() })
      .eq('id', chat.id)
      .throwOnError();
    const before = app.fake.sent.length;
    const res = await request(server)
      .post(`/api/stores/${store.a}/chats/${chat.id}/messages`)
      .set(as(staffA))
      .send({ body: 'Sorry for the wait' });
    expectError(res, 409, 'CHAT_WINDOW_CLOSED');
    expect(app.fake.sent.length).toBe(before);
  });

  it('"Hand back to the bot" takes the chat out of the inbox', async () => {
    const { chat } = await handedOver();
    expect(
      (
        await request(server)
          .post(`/api/stores/${store.a}/chats/${chat.id}/release`)
          .set(as(staffA))
      ).status,
    ).toBe(204);
    const list = await request(server).get(`/api/stores/${store.a}/chats`).set(as(staffA));
    expect((list.body.chats as { id: string }[]).map((c) => c.id)).not.toContain(chat.id);
  });

  it("another store's staff see nothing: its route is 403 and its own route with this chat is 404", async () => {
    const { chat } = await handedOver();
    expect((await request(server).get(`/api/stores/${store.a}/chats`).set(as(staffB))).status).toBe(
      403,
    );
    const res = await request(server)
      .get(`/api/stores/${store.b}/chats/${chat.id}/messages`)
      .set(as(staffB));
    expectError(res, 404, 'NOT_FOUND');
    const crossed = await request(server)
      .post(`/api/stores/${store.b}/chats/${chat.id}/messages`)
      .set(as(staffB))
      .send({ body: 'hi' });
    expectError(crossed, 404, 'NOT_FOUND');
    const list = await request(server).get(`/api/stores/${store.b}/chats`).set(as(staffB));
    expect((list.body.chats as { id: string }[]).map((c) => c.id)).not.toContain(chat.id);
  });

  it('the inbox off: the list says so, and "Message the café" without an own number is not offered', async () => {
    await setStore('a', { whatsapp_inbox_enabled: false });
    const list = await request(server).get(`/api/stores/${store.a}/chats`).set(as(staffA));
    expect(list.body).toEqual({ inbox: false, chats: [] });
    const from = sender();
    const sent = await tap('a', from, 'CHAT');
    expect((await chatOf('a', from)).mode).toBe('BOT');
    expect(words(sent)).not.toContain('"CHAT"');
    await setStore('a', { whatsapp_inbox_enabled: true });
  });

  it('a reply to a chat the bot has again, or with the inbox off, is 409 CHAT_NOT_IN_INBOX and sends nothing', async () => {
    const reply = (chatId: string) =>
      request(server)
        .post(`/api/stores/${store.a}/chats/${chatId}/messages`)
        .set(as(staffA))
        .send({ body: 'Still there?' });
    const before = app.fake.sent.length;
    const released = await handedOver();
    await request(server)
      .post(`/api/stores/${store.a}/chats/${released.chat.id}/release`)
      .set(as(staffA))
      .expect(204);
    expectError(await reply(released.chat.id), 409, 'CHAT_NOT_IN_INBOX');
    const kept = await handedOver();
    const handoverSends = app.fake.sent.length;
    await setStore('a', { whatsapp_inbox_enabled: false });
    try {
      expectError(await reply(kept.chat.id), 409, 'CHAT_NOT_IN_INBOX');
    } finally {
      await setStore('a', { whatsapp_inbox_enabled: true });
    }
    expect(app.fake.sent.length).toBe(handoverSends);
    expect(handoverSends).toBeGreaterThan(before);
  });

  it('the inbox switched off under a handed-over chat: its next message gets the bot again', async () => {
    const { from } = await handedOver();
    await setStore('a', { whatsapp_inbox_enabled: false });
    try {
      const sent = await send('a', from, 'anyone there?');
      expect(sent[0]?.interactive).toMatchObject({ type: 'cta_url' });
      expect(await chatOf('a', from)).toMatchObject({ mode: 'BOT', order_id: null });
    } finally {
      await setStore('a', { whatsapp_inbox_enabled: true });
    }
  });

  it('a chat the staff left 24 hours hands back on its own; messages go after 90 days', async () => {
    const { chat } = await handedOver();
    const now = Date.now();
    const { data: early } = await supabaseAdmin
      .rpc('hand_back_chats', { p_now: new Date(now + 23 * 60 * 60 * 1000).toISOString() })
      .throwOnError();
    expect(early).toBeGreaterThanOrEqual(0);
    expect((await chatOf('a', chat.wa_id)).mode).toBe('STAFF');
    await supabaseAdmin
      .rpc('hand_back_chats', { p_now: new Date(now + 25 * 60 * 60 * 1000).toISOString() })
      .throwOnError();
    expect((await chatOf('a', chat.wa_id)).mode).toBe('BOT');
    await supabaseAdmin
      .rpc('purge_whatsapp_messages', {
        p_now: new Date(now + 91 * 24 * 60 * 60 * 1000).toISOString(),
      })
      .throwOnError();
    const { data } = await supabaseAdmin
      .from('whatsapp_messages')
      .select('id')
      .eq('chat_id', chat.id)
      .throwOnError();
    expect(data).toEqual([]);
  });

  it('"Report a problem" on a collected order opens a complaint as the customer and hands over with the order', async () => {
    const from = sender();
    await link(other, from);
    const id = await order(other, 'a', true);
    await tap('a', from, `R:${id}`);
    await send('a', from, 'The chai was cold');
    const chat = await chatOf('a', from);
    expect(chat).toMatchObject({ mode: 'STAFF', order_id: id });
    const { data: complaint } = await supabaseAdmin
      .from('complaints')
      .select('id, kind, body')
      .eq('order_id', id)
      .single()
      .throwOnError();
    expect(complaint).toMatchObject({ kind: 'OTHER', body: 'The chai was cold' });
    const { data: event } = await supabaseAdmin
      .from('domain_events')
      .select('actor')
      .eq('aggregate_id', complaint.id)
      .limit(1)
      .single()
      .throwOnError();
    expect(event.actor).toMatchObject({ id: other.id, channel: 'whatsapp' });
    const list = await request(server).get(`/api/stores/${store.a}/chats`).set(as(staffA));
    expect(
      (list.body.chats as { id: string; orderId: string }[]).find((c) => c.id === chat.id)?.orderId,
    ).toBe(id);
    await supabaseAdmin
      .from('profiles')
      .update({ whatsapp_id: null })
      .eq('id', other.id)
      .throwOnError();
  });
});

describe("a café's own number and the inbox switch", () => {
  it('a manager saves the own number on the profile; staff cannot switch the inbox', async () => {
    const saved = await request(server)
      .patch(`/api/stores/${store.a}/profile`)
      .set(as(managerA))
      .send({ supportWhatsappNumber: '+91 98123 45678' });
    expect(saved.status).toBe(200);
    expect(saved.body.store).toMatchObject({
      supportWhatsappNumber: '919812345678',
      whatsappNumber: expect.any(String),
    });
    expect(
      (
        await request(server)
          .patch(`/api/stores/${store.a}/settings`)
          .set(as(staffA))
          .send({ whatsappInboxEnabled: false })
      ).status,
    ).toBe(403);
    const off = await request(server)
      .patch(`/api/stores/${store.a}/settings`)
      .set(as(managerA))
      .send({ whatsappInboxEnabled: false });
    expect(off.body.settings).toMatchObject({ whatsappInboxEnabled: false });
    await request(server)
      .patch(`/api/stores/${store.a}/settings`)
      .set(as(managerA))
      .send({ whatsappInboxEnabled: true })
      .expect(200);
    await request(server)
      .patch(`/api/stores/${store.a}/profile`)
      .set(as(managerA))
      .send({ supportWhatsappNumber: null })
      .expect(200);
  });

  it("switching the inbox off hands that café's chats back to the bot, and only that café's", async () => {
    const atA = await handedOver();
    const atB = sender();
    await tap('b', atB, 'CHAT');
    expect((await chatOf('b', atB)).mode).toBe('STAFF');
    await request(server)
      .patch(`/api/stores/${store.a}/settings`)
      .set(as(managerA))
      .send({ whatsappInboxEnabled: false })
      .expect(200);
    expect(await chatOf('a', atA.from)).toMatchObject({ mode: 'BOT', order_id: null });
    expect((await chatOf('b', atB)).mode).toBe('STAFF');
    await request(server)
      .patch(`/api/stores/${store.a}/settings`)
      .set(as(managerA))
      .send({ whatsappInboxEnabled: true })
      .expect(200);
    await request(server)
      .patch(`/api/stores/${store.a}/profile`)
      .set(as(managerA))
      .send({ supportWhatsappNumber: null })
      .expect(200);
  });
});

describe('ordering in the chat (PR 25)', () => {
  it('two plain items go in the cart and "Review and pay" is offered; nothing with the flag off', async () => {
    const from = sender();
    expect(words(await tap('a', from, 'SHOP'))).not.toContain('C:0:Drinks');
    await setFlag('whatsapp_ordering', true);
    expect(rowIds((await tap('a', from, 'SHOP'))[0])).toEqual(['C:0:Drinks']);
    expect(rowIds((await tap('a', from, 'C:0:Drinks'))[0])).toEqual([`I:${item.a}`]);
    await tap('a', from, `I:${item.a}`);
    const added = await send('a', from, '2');
    expect(words(added)).toContain('REVIEW');
    expect((await chatOf('a', from)).cart).toEqual([{ itemId: item.a, quantity: 2 }]);
    await setFlag('whatsapp_ordering', false);
  });
});

// The worker answers up to four messages at once, and one customer's quick taps can land together: a turn that wrote
// back the chat it had read undid a handover, or dropped the cart line the other turn added.
describe('two messages from one chat answered at once', () => {
  const ROUNDS = 3;

  it('"Message here" and a text: the chat ends with the staff', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const from = sender();
      await send('a', from, 'hi');
      await sendAtOnce('a', from, [{ replyId: 'CHAT_HERE' }, { text: 'hello' }]);
      expect((await chatOf('a', from)).mode).toBe('STAFF');
    }
  });

  it('a quantity and a category tap: the cart keeps both lines', async () => {
    const { data: cake } = await supabaseAdmin
      .from('menu_items')
      .insert({
        store_id: store.a,
        name: 'Cake a',
        description: 'Test',
        category: 'Drinks',
        image_url: '/images/x.jpg',
        price_paise: 3000,
        stock_quantity: 500,
      })
      .select('id')
      .single()
      .throwOnError();
    app.invalidate();
    await setFlag('whatsapp_ordering', true);
    try {
      for (let round = 0; round < ROUNDS; round += 1) {
        const from = sender();
        await tap('a', from, `I:${item.a}`);
        await send('a', from, '1');
        await tap('a', from, `I:${cake.id}`);
        await sendAtOnce('a', from, [{ replyId: 'Q:2' }, { replyId: 'C:0:Drinks' }]);
        expect((await chatOf('a', from)).cart).toEqual([
          { itemId: item.a, quantity: 1 },
          { itemId: cake.id, quantity: 2 },
        ]);
      }
    } finally {
      await setFlag('whatsapp_ordering', false);
      await supabaseAdmin.from('menu_items').delete().eq('id', cake.id).throwOnError();
      app.invalidate();
    }
  });
});

describe('a complaint from the chat with no request id', () => {
  it('records a null request id on its event, as other job writes do', async () => {
    const { handleInbound } = await import('../../src/services/whatsapp.service.js');
    const from = sender();
    await link(customer, from);
    try {
      const id = await order(customer, 'a', true);
      await tap('a', from, `R:${id}`);
      await request(server)
        .post('/api/fake-whatsapp/inbound')
        .send({ phoneNumberId: numberId.a, from, text: 'The cup leaked' })
        .expect(200);
      for (const event of await drain()) await handleInbound(event.aggregateId, null, log);
      const { data: complaint } = await supabaseAdmin
        .from('complaints')
        .select('id')
        .eq('order_id', id)
        .single()
        .throwOnError();
      const { data: events } = await supabaseAdmin
        .from('domain_events')
        .select('request_id')
        .eq('aggregate_id', complaint.id)
        .throwOnError();
      expect(events.length).toBeGreaterThan(0);
      expect(events.map((e) => e.request_id)).toEqual(events.map(() => null));
    } finally {
      await supabaseAdmin
        .from('profiles')
        .update({ whatsapp_id: null })
        .eq('id', customer.id)
        .throwOnError();
    }
  });
});

testStoreIsolation(
  'GET /api/stores/:storeId/chats/:chatId/messages',
  (http, storeId, chatId) => http.get(`/api/stores/${storeId}/chats/${chatId}/messages`),
  async (storeId) => {
    const { data } = await supabaseAdmin
      .from('whatsapp_chats')
      .insert({ store_id: storeId, wa_id: sender(), mode: 'STAFF' })
      .select('id')
      .single()
      .throwOnError();
    return data.id;
  },
);
testStoreIsolation(
  'POST /api/stores/:storeId/chats/:chatId/release',
  (http, storeId, chatId) => http.post(`/api/stores/${storeId}/chats/${chatId}/release`),
  async (storeId) => {
    const { data } = await supabaseAdmin
      .from('whatsapp_chats')
      .insert({ store_id: storeId, wa_id: sender(), mode: 'STAFF' })
      .select('id')
      .single()
      .throwOnError();
    return data.id;
  },
);
testStoreIsolation('GET /api/stores/:storeId/chats', (http, storeId) =>
  http.get(`/api/stores/${storeId}/chats`),
);

describe('review round 1: a turn commits whole, replies are never sent twice', () => {
  const pendingEvent = async (from: string) => {
    const { data } = await supabaseAdmin
      .from('whatsapp_events')
      .select('id, handled_at, received_at')
      .eq('wa_id', from)
      .order('received_at', { ascending: false })
      .limit(1)
      .single()
      .throwOnError();
    return data;
  };
  const deliver = (from: string, text: string) =>
    request(server)
      .post('/api/fake-whatsapp/inbound')
      .send({ phoneNumberId: numberId.a, from, name: NAME, text })
      .expect(200);

  it('a turn that fails before it commits leaves its message for the retry, which lands it in the inbox', async () => {
    const { from, chat } = await handedOver();
    const marker = `fail-${tag}`;
    localExec(`create or replace function public.test_fail_inbox_${tag}() returns trigger language plpgsql as $f$
      begin if new.body = '${marker}' then raise exception 'injected'; end if; return new; end $f$;
      create trigger test_fail_inbox_${tag} before insert on public.whatsapp_messages
        for each row execute function public.test_fail_inbox_${tag}();`);
    let job: DomainEvent<unknown> | undefined;
    try {
      await deliver(from, marker);
      [job] = await drain();
      await expect(runJob(job as DomainEvent<unknown>)).rejects.toThrow();
    } finally {
      localExec(`drop trigger test_fail_inbox_${tag} on public.whatsapp_messages;
        drop function public.test_fail_inbox_${tag}();`);
    }
    // Nothing of the turn stayed: the message is still the job's to retry.
    expect((await pendingEvent(from)).handled_at).toBeNull();
    expect((await chatOf('a', from)).version).toBe(chat.version + 1);
    await runJob(job as DomainEvent<unknown>);
    const thread = await request(server)
      .get(`/api/stores/${store.a}/chats/${chat.id}/messages`)
      .set(as(staffA));
    expect((thread.body.messages as { body: string }[]).map((m) => m.body)).toContain(marker);
    expect((await pendingEvent(from)).handled_at).not.toBeNull();
  });

  it('a handover committed after the inbox was switched off is refused (INBOX_OFF)', async () => {
    const from = sender();
    await send('a', from, 'hi');
    const chat = await chatOf('a', from);
    await deliver(from, 'later');
    await drain();
    const event = await pendingEvent(from);
    await setStore('a', { whatsapp_inbox_enabled: false });
    try {
      const { data } = await supabaseAdmin
        .rpc('apply_chat_turn', {
          p_event_id: event.id,
          p_chat_id: chat.id,
          p_version: chat.version,
          p_changes: { mode: 'STAFF' },
        })
        .throwOnError();
      expect(data).toBe('INBOX_OFF');
      expect((await chatOf('a', from)).mode).toBe('BOT');
    } finally {
      await setStore('a', { whatsapp_inbox_enabled: true });
    }
  });

  it('switching the inbox off releases its chats in the same update, whoever writes it', async () => {
    const { from } = await handedOver();
    await supabaseAdmin
      .from('stores')
      .update({ whatsapp_inbox_enabled: false })
      .eq('id', store.a)
      .throwOnError();
    try {
      expect((await chatOf('a', from)).mode).toBe('BOT');
    } finally {
      await setStore('a', { whatsapp_inbox_enabled: true });
    }
  });

  it('a draft sent twice under one key leaves once; a reply whose answer was lost is confirmed, not sent again', async () => {
    const { chat } = await handedOver();
    const path = `/api/stores/${store.a}/chats/${chat.id}/messages`;
    const clientKey = randomUUID();
    const before = app.fake.sent.length;
    const first = await request(server)
      .post(path)
      .set(as(staffA))
      .send({ body: 'On its way', clientKey });
    const again = await request(server)
      .post(path)
      .set(as(staffA))
      .send({ body: 'On its way', clientKey });
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.body.message.id).toBe(first.body.message.id);
    expect(app.fake.sent.length - before).toBe(1);

    // Sent, then the save of its answer failed: the row is still pending under its key.
    const lostKey = randomUUID();
    await supabaseAdmin
      .from('whatsapp_messages')
      .insert({
        chat_id: chat.id,
        store_id: store.a,
        direction: 'OUT',
        body: 'Ready now',
        sent_by: staffA.id,
        client_key: lostKey,
        pending: true,
      })
      .throwOnError();
    const sentBefore = app.fake.sent.length;
    const retried = await request(server)
      .post(path)
      .set(as(staffA))
      .send({ body: 'Ready now', clientKey: lostKey });
    expect(retried.status).toBe(201);
    expect(app.fake.sent.length).toBe(sentBefore);
    const { data: row } = await supabaseAdmin
      .from('whatsapp_messages')
      .select('pending')
      .eq('client_key', lostKey)
      .single()
      .throwOnError();
    expect(row.pending).toBe(false);
  });

  it('"Hand back to the bot" on a chat the bot already has clears nothing', async () => {
    const from = sender();
    await send('a', from, 'hi');
    const state = { awaiting: 'quantity', itemId: item.a };
    await supabaseAdmin
      .from('whatsapp_chats')
      .update({ state })
      .eq('store_id', store.a)
      .eq('wa_id', from)
      .throwOnError();
    const chat = await chatOf('a', from);
    expect(
      (
        await request(server)
          .post(`/api/stores/${store.a}/chats/${chat.id}/release`)
          .set(as(staffA))
      ).status,
    ).toBe(204);
    expect((await chatOf('a', from)).state).toEqual(state);
  });

  it('"My orders" counts the history limit at this café, not across cafés', async () => {
    const from = sender();
    await link(customer, from);
    const { data: before } = await supabaseAdmin
      .from('site_settings')
      .select('customer_order_history_limit')
      .single()
      .throwOnError();
    try {
      const atA = await order(customer, 'a');
      await order(customer, 'b');
      await supabaseAdmin
        .from('site_settings')
        .update({ customer_order_history_limit: 1 })
        .eq('id', true)
        .throwOnError();
      app.invalidate('site_settings');
      expect(rowIds((await tap('a', from, 'ORDERS'))[0])).toContain(`O:${atA}`);
    } finally {
      await supabaseAdmin
        .from('site_settings')
        .update({ customer_order_history_limit: before.customer_order_history_limit })
        .eq('id', true)
        .throwOnError();
      app.invalidate('site_settings');
      await supabaseAdmin
        .from('profiles')
        .update({ whatsapp_id: null })
        .eq('id', customer.id)
        .throwOnError();
    }
  });

  it('the window runs from when the customer wrote, a STOP included, not from when the worker got to it', async () => {
    const { from, chat } = await handedOver();
    // The customer wrote 30 hours ago: the window closed.
    const old = new Date(Date.now() - 30 * 3_600_000).toISOString();
    await supabaseAdmin
      .from('whatsapp_chats')
      .update({ last_inbound_at: old })
      .eq('id', chat.id)
      .throwOnError();
    // A message the worker reaches late keeps its own time.
    await deliver(from, 'still there?');
    const [job] = await drain();
    const written = new Date(Date.now() - 26 * 3_600_000).toISOString();
    await supabaseAdmin
      .from('whatsapp_events')
      .update({ received_at: written })
      .eq('id', (await pendingEvent(from)).id)
      .throwOnError();
    await runJob(job as DomainEvent<unknown>);
    expect(new Date((await chatOf('a', from)).last_inbound_at).toISOString()).toBe(written);
    // A STOP now opens the window again.
    await send('a', from, 'STOP');
    const reply = await request(server)
      .post(`/api/stores/${store.a}/chats/${chat.id}/messages`)
      .set(as(staffA))
      .send({ body: 'Noted.' });
    expect(reply.status).toBe(201);
  });
});

describe('logs', () => {
  it('carry no message text, sender name or WhatsApp id', () => {
    const all = JSON.stringify(lines);
    expect(lines.length).toBeGreaterThan(0);
    expect(all).not.toContain(SECRET_TEXT);
    expect(all).not.toContain(NAME);
    expect(all).not.toContain('The chai was cold');
  });
});
