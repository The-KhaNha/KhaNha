// Local only: the WhatsApp chat (P7-B.3b/3c, PRs 22–25). The worker answers a message to a café's number with that
// café's bot; "My orders" reads the linked profile's orders at this café only; "Message the café" hands the chat to
// the store's inbox, whose routes are the store's alone, and a staff reply leaves from the café's number inside the 24
// hours. Loads its own app whose logger keeps every line, so the last test can check no number, id, name or text
// reached one.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { DomainEvent } from '../../src/jobs/runner';
import { supabaseAdmin } from '../../src/utils/supabase';
import { expectError, testStoreIsolation } from '../setup/helpers';
import { describe, expect, it } from 'vitest';
import {
  lines,
  server,
  log,
  store,
  slug,
  item,
  numberId,
  customer,
  other,
  staffA,
  staffB,
  managerA,
  app,
  as,
  sender,
  SECRET_TEXT,
  NAME,
  drain,
  runJob,
  send,
  tap,
  sendAtOnce,
  words,
  rowIds,
  chatOf,
  link,
  order,
  setStore,
  setFlag,
  handedOver,
  staffChat,
  useChatApp,
} from './whatsappChat.harness';

useChatApp();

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

describe("the chat page's history (P16 PR 04)", () => {
  it('lists a chat the staff never had, with its newest message, and its thread holds the bot turns', async () => {
    const from = sender();
    await send('a', from, `hello ${SECRET_TEXT}`);
    const chat = await chatOf('a', from);
    expect(chat.mode).toBe('BOT');
    const list = await request(server).get(`/api/stores/${store.a}/chats`).set(as(staffA));
    expect(list.status).toBe(200);
    const listed = (
      list.body.chats as { id: string; mode: string; lastMessage: { fromBot: boolean } | null }[]
    ).find((c) => c.id === chat.id);
    expect(listed).toMatchObject({ mode: 'BOT', lastMessage: { direction: 'OUT', fromBot: true } });
    expect(JSON.stringify(list.body)).not.toContain(from);

    const thread = await request(server)
      .get(`/api/stores/${store.a}/chats/${chat.id}/messages`)
      .set(as(staffA));
    expect(thread.status).toBe(200);
    const messages = thread.body.messages as {
      direction: string;
      body: string;
      fromBot: boolean;
    }[];
    expect(messages[0]).toMatchObject({
      direction: 'IN',
      body: `hello ${SECRET_TEXT}`,
      fromBot: false,
    });
    expect(messages.slice(1).every((m) => m.direction === 'OUT' && m.fromBot)).toBe(true);
    expect(messages.length).toBeGreaterThan(1);

    // A reply to a chat the bot has is still refused: the page reads it, the staff cannot answer it.
    const reply = await request(server)
      .post(`/api/stores/${store.a}/chats/${chat.id}/messages`)
      .set(as(staffA))
      .send({ body: 'Hi there' });
    expectError(reply, 409, 'CHAT_NOT_IN_INBOX');
  });

  it('pages the thread back with before, and the list by its cursor', async () => {
    const from = sender();
    await send('a', from, 'first');
    await send('a', from, 'second');
    const chat = await chatOf('a', from);
    const all = await request(server)
      .get(`/api/stores/${store.a}/chats/${chat.id}/messages`)
      .set(as(staffA));
    const messages = all.body.messages as { body: string; createdAt: string }[];
    const newest = messages.at(-1);
    const older = await request(server)
      .get(`/api/stores/${store.a}/chats/${chat.id}/messages`)
      .query({ before: newest?.createdAt })
      .set(as(staffA));
    expect(older.status).toBe(200);
    expect(older.body.messages).toEqual(messages.slice(0, -1));

    // The list's keyset: a page of one, then the page after it starts with the next chat.
    const { data: first } = await supabaseAdmin
      .rpc('list_store_chats', { p_store_id: store.a, p_limit: 1 })
      .throwOnError();
    const top = first[0];
    if (!top) throw new Error('store A has chats by now');
    const { data: next } = await supabaseAdmin
      .rpc('list_store_chats', {
        p_store_id: store.a,
        p_before_at: top.last_inbound_at,
        p_before_id: top.id,
        p_limit: 1,
      })
      .throwOnError();
    expect(next[0]?.id).not.toBe(top.id);
    if (next[0])
      expect(Date.parse(next[0].last_inbound_at)).toBeLessThanOrEqual(
        Date.parse(top.last_inbound_at),
      );

    const page = await request(server)
      .get(`/api/stores/${store.a}/chats`)
      .query({ before: `${top.last_inbound_at}_${top.id}` })
      .set(as(staffA));
    expect(page.status).toBe(200);
    expect((page.body.chats as { id: string }[]).map((c) => c.id)).not.toContain(top.id);
  });

  it('keeps a chat the staff have on the first page, behind a full page of newer bot chats', async () => {
    const { chat } = await handedOver();
    // In the past, so the chats later tests make stay on top: the staff's chat an hour ago, 100 bot chats since.
    await supabaseAdmin
      .from('whatsapp_chats')
      .update({ last_inbound_at: new Date(Date.now() - 60 * 60_000).toISOString() })
      .eq('id', chat.id)
      .throwOnError();
    const since = new Date(Date.now() - 30 * 60_000).toISOString();
    await supabaseAdmin
      .from('whatsapp_chats')
      .insert(
        Array.from({ length: 100 }, () => ({
          store_id: store.a,
          wa_id: sender(),
          last_inbound_at: since,
        })),
      )
      .throwOnError();
    const list = await request(server).get(`/api/stores/${store.a}/chats`).set(as(staffA));
    expect(list.status).toBe(200);
    const listed = (list.body.chats as { id: string; mode: string }[]).find(
      (c) => c.id === chat.id,
    );
    expect(listed?.mode).toBe('STAFF');
    expect(list.body.nextCursor).not.toBeNull();
  });

  it('refuses a cursor or a time that is not one', async () => {
    const bad = await request(server)
      .get(`/api/stores/${store.a}/chats`)
      .query({ before: 'yesterday' })
      .set(as(staffA));
    expectError(bad, 400, 'VALIDATION_ERROR');
    // The right shape with an impossible time is refused here, not by the database (a 500).
    const impossible = await request(server)
      .get(`/api/stores/${store.a}/chats`)
      .query({ before: `2027-99-99T99:99:99Z_${randomUUID()}` })
      .set(as(staffA));
    expectError(impossible, 400, 'VALIDATION_ERROR');
    const chat = (await handedOver()).chat;
    const badTime = await request(server)
      .get(`/api/stores/${store.a}/chats/${chat.id}/messages`)
      .query({ before: 'not-a-time' })
      .set(as(staffA));
    expectError(badTime, 400, 'VALIDATION_ERROR');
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
    // The whole chat since P16: the tap that handed it over (its label; the fake sends the id as the title), the
    // bot's answer, then what the customer wrote to the staff.
    const messages = thread.body.messages as {
      direction: string;
      body: string;
      kind: string;
      fromBot: boolean;
    }[];
    expect(messages[0]).toMatchObject({
      direction: 'IN',
      kind: 'tap',
      body: 'CHAT',
      fromBot: false,
    });
    expect(messages.at(-1)).toMatchObject({
      direction: 'IN',
      kind: 'text',
      body: SECRET_TEXT,
      fromBot: false,
    });
    const between = messages.slice(1, -1);
    expect(between.length).toBeGreaterThan(0);
    expect(between.every((m) => m.direction === 'OUT' && m.fromBot)).toBe(true);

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
    const { chat } = await staffChat(25);
    const before = app.fake.sent.length;
    const res = await request(server)
      .post(`/api/stores/${store.a}/chats/${chat.id}/messages`)
      .set(as(staffA))
      .send({ body: 'Sorry for the wait' });
    expectError(res, 409, 'CHAT_WINDOW_CLOSED');
    expect(app.fake.sent.length).toBe(before);
  });

  it('"Hand back to the bot" gives the chat back to the bot; it stays listed', async () => {
    const { chat } = await handedOver();
    expect(
      (
        await request(server)
          .post(`/api/stores/${store.a}/chats/${chat.id}/release`)
          .set(as(staffA))
      ).status,
    ).toBe(204);
    const list = await request(server).get(`/api/stores/${store.a}/chats`).set(as(staffA));
    // It stays listed since P16 (every chat is), now with the bot: no longer one the staff answer.
    const listed = (list.body.chats as { id: string; mode: string }[]).find(
      (c) => c.id === chat.id,
    );
    expect(listed?.mode).toBe('BOT');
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
    expect(list.body).toEqual({ inbox: false, chats: [], nextCursor: null });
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
    await setFlag('whatsapp_ordering', false);
    expect(words(await tap('a', from, 'SHOP'))).not.toContain('C:0:Drinks');
    await setFlag('whatsapp_ordering', true);
    expect(rowIds((await tap('a', from, 'SHOP'))[0])).toEqual(['C:0:Drinks']);
    expect(rowIds((await tap('a', from, 'C:0:Drinks'))[0])).toEqual([`I:${item.a}`]);
    await tap('a', from, `I:${item.a}`);
    const added = await send('a', from, '2');
    expect(words(added)).toContain('REVIEW');
    expect((await chatOf('a', from)).cart).toEqual([{ itemId: item.a, quantity: 2 }]);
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

describe('logs', () => {
  it('carry no message text, sender name or WhatsApp id', () => {
    const all = JSON.stringify(lines);
    expect(lines.length).toBeGreaterThan(0);
    expect(all).not.toContain(SECRET_TEXT);
    expect(all).not.toContain(NAME);
    expect(all).not.toContain('The chai was cold');
  });
});
