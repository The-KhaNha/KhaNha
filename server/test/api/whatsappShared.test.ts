// Local only: the shared KhaNha number (P16 PRs 01–03). Café B is put on it (its own number off); a customer chooses
// it from the picker or by its link, is routed there afterwards, can switch, and B's replies carry its name.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DomainEvent } from '../../src/jobs/runner';
import { supabaseAdmin } from '../../src/utils/supabase';
import { expectError } from '../setup/helpers';
import {
  app,
  as,
  drain,
  log,
  numberId,
  sender,
  server,
  slug,
  staffB,
  store,
  useChatApp,
} from './whatsappChat.harness';

useChatApp();

let platform = '';
beforeAll(async () => {
  platform = (await import('../../src/utils/env.js')).env.WHATSAPP_PLATFORM_PHONE_NUMBER_ID ?? '';
  expect(platform).not.toBe('');
  await supabaseAdmin
    .from('stores')
    .update({ whatsapp_shared: true, whatsapp_status: 'OFF' })
    .eq('id', store.b)
    .throwOnError();
  app.invalidate();
});
afterAll(async () => {
  await supabaseAdmin
    .from('stores')
    .update({ whatsapp_shared: false, whatsapp_status: 'LIVE' })
    .eq('id', store.b)
    .throwOnError();
  app.invalidate();
});

const runAll = async () => {
  for (let events = await drain(); events.length > 0; events = await drain())
    for (const event of events)
      await app.whatsappHandler.handle(
        {
          msgId: 0,
          attempt: 1,
          enqueuedAt: new Date().toISOString(),
          event: event as DomainEvent<unknown>,
        },
        { log, signal: new AbortController().signal },
      );
};
/** One message to the shared number, its jobs run; what was sent back. */
async function toShared(from: string, message: { text: string } | { replyId: string }) {
  const before = app.fake.sent.length;
  await request(server)
    .post('/api/fake-whatsapp/inbound')
    .send({ phoneNumberId: platform, from, name: 'Ravi', ...message })
    .expect(200);
  await runAll();
  return app.fake.sent.slice(before);
}
const rows = (sent: { interactive?: Record<string, unknown> }[]) =>
  JSON.stringify(sent.map((s) => s.interactive ?? null));
const routeOf = async (from: string) =>
  (
    await supabaseAdmin
      .from('whatsapp_routes')
      .select('store_id')
      .eq('phone_number_id', platform)
      .eq('wa_id', from)
      .maybeSingle()
      .throwOnError()
  ).data?.store_id ?? null;

describe('the shared KhaNha number', () => {
  it('asks which café, then routes the customer to the one they tap', async () => {
    const from = sender();
    const asked = await toShared(from, { text: 'hi' });
    expect(rows(asked)).toContain(`STORE:${store.b}`);
    // Café A keeps its own number: it is not on the shared one.
    expect(rows(asked)).not.toContain(`STORE:${store.a}`);
    expect(await routeOf(from)).toBeNull();

    const greeted = await toShared(from, { replyId: `STORE:${store.b}` });
    expect(await routeOf(from)).toBe(store.b);
    expect(greeted.length).toBeGreaterThan(0);
    expect(greeted.every((s) => s.from === platform)).toBe(true);
    expect(JSON.stringify(greeted)).toContain('SWITCH');

    // Routed from now on: the next message is café B's without asking.
    const next = await toShared(from, { text: 'menu' });
    expect(rows(next)).not.toContain('STORE:');
    const { data: chat } = await supabaseAdmin
      .from('whatsapp_chats')
      .select('id')
      .eq('store_id', store.b)
      .eq('wa_id', from)
      .maybeSingle()
      .throwOnError();
    expect(chat).not.toBeNull();
  });

  it('starts on the café its link names, and trusts no tap for a café that is not on the number', async () => {
    const linked = sender();
    await toShared(linked, { text: `Chat café b (${slug.b})` });
    expect(await routeOf(linked)).toBe(store.b);

    const forged = sender();
    const again = await toShared(forged, { replyId: `STORE:${store.a}` });
    expect(await routeOf(forged)).toBeNull();
    expect(rows(again)).toContain(`STORE:${store.b}`);
  });

  it('switches café: the route goes and the picker asks again', async () => {
    const from = sender();
    await toShared(from, { replyId: `STORE:${store.b}` });
    expect(await routeOf(from)).toBe(store.b);
    const asked = await toShared(from, { replyId: 'SWITCH' });
    expect(await routeOf(from)).toBeNull();
    expect(rows(asked)).toContain(`STORE:${store.b}`);
  });

  it("sends the staff's replies from the shared number with the café's name first (D6)", async () => {
    const from = sender();
    await toShared(from, { replyId: `STORE:${store.b}` });
    await toShared(from, { replyId: 'CHAT' });
    await toShared(from, { text: 'Is the tea ready?' });
    const { data: chat } = await supabaseAdmin
      .from('whatsapp_chats')
      .select('id, mode')
      .eq('store_id', store.b)
      .eq('wa_id', from)
      .single()
      .throwOnError();
    expect(chat.mode).toBe('STAFF');
    const before = app.fake.sent.length;
    const res = await request(server)
      .post(`/api/stores/${store.b}/chats/${chat.id}/messages`)
      .set(as(staffB))
      .send({ body: 'Two minutes.' });
    expect(res.status).toBe(201);
    // Stored as written; sent with the café's name.
    expect(res.body.message.body).toBe('Two minutes.');
    const [sent] = app.fake.sent.slice(before);
    expect(sent).toMatchObject({ from: platform, kind: 'text' });
    expect(sent?.text).toMatch(/^\*Chat café b[^*]*:\* Two minutes\.$/);
  });

  it("switches to the café another café's link names, handing the first café's staff chat back", async () => {
    // Café A joins the shared number for this test (its own number off).
    await supabaseAdmin
      .from('stores')
      .update({ whatsapp_shared: true, whatsapp_status: 'OFF' })
      .eq('id', store.a)
      .throwOnError();
    app.invalidate();
    try {
      const from = sender();
      await toShared(from, { replyId: `STORE:${store.b}` });
      await toShared(from, { replyId: 'CHAT' });
      await toShared(from, { text: `Chat café a (${slug.a})` });
      expect(await routeOf(from)).toBe(store.a);
      const { data: left } = await supabaseAdmin
        .from('whatsapp_chats')
        .select('mode')
        .eq('store_id', store.b)
        .eq('wa_id', from)
        .single()
        .throwOnError();
      expect(left.mode).toBe('BOT');
    } finally {
      await supabaseAdmin
        .from('stores')
        .update({ whatsapp_shared: false, whatsapp_status: 'LIVE' })
        .eq('id', store.a)
        .throwOnError();
      app.invalidate();
    }
  });

  it('asks again when the remembered café went LIVE on its own number', async () => {
    const from = sender();
    await toShared(from, { replyId: `STORE:${store.b}` });
    await supabaseAdmin
      .from('stores')
      .update({ whatsapp_status: 'LIVE' })
      .eq('id', store.b)
      .throwOnError();
    app.invalidate();
    try {
      const asked = await toShared(from, { text: 'hello?' });
      // Never silent: the picker answers (café B answers on its own number now, so it is not listed).
      expect(asked.length).toBeGreaterThan(0);
      expect(rows(asked)).not.toContain(`STORE:${store.b}`);
    } finally {
      await supabaseAdmin
        .from('stores')
        .update({ whatsapp_status: 'OFF' })
        .eq('id', store.b)
        .throwOnError();
      app.invalidate();
    }
  });

  it("refuses a reply that the café prefix would push past WhatsApp's limit (D6)", async () => {
    const from = sender();
    await toShared(from, { replyId: `STORE:${store.b}` });
    await toShared(from, { replyId: 'CHAT' });
    await toShared(from, { text: 'Hello' });
    const { data: chat } = await supabaseAdmin
      .from('whatsapp_chats')
      .select('id')
      .eq('store_id', store.b)
      .eq('wa_id', from)
      .single()
      .throwOnError();
    const res = await request(server)
      .post(`/api/stores/${store.b}/chats/${chat.id}/messages`)
      .set(as(staffB))
      .send({ body: 'x'.repeat(4096) });
    expectError(res, 400, 'VALIDATION_ERROR');
  });

  it('sends a message to the café the customer chose by the time it is handled, not when it arrived', async () => {
    const from = sender();
    await toShared(from, { replyId: `STORE:${store.b}` });
    // Recorded for café B (its route then)...
    await request(server)
      .post('/api/fake-whatsapp/inbound')
      .send({ phoneNumberId: platform, from, text: 'second thoughts' })
      .expect(200);
    // ...then the customer's choice moves before the job runs: the message follows it.
    await supabaseAdmin
      .from('whatsapp_routes')
      .update({ store_id: store.a })
      .eq('phone_number_id', platform)
      .eq('wa_id', from)
      .throwOnError();
    await supabaseAdmin
      .from('stores')
      .update({ whatsapp_shared: true, whatsapp_status: 'OFF' })
      .eq('id', store.a)
      .throwOnError();
    app.invalidate();
    try {
      await runAll();
      const { data: messages } = await supabaseAdmin
        .from('whatsapp_messages')
        .select('store_id, body')
        .eq('body', 'second thoughts')
        .throwOnError();
      expect(messages.map((m) => m.store_id)).toEqual([store.a]);
    } finally {
      await supabaseAdmin
        .from('stores')
        .update({ whatsapp_shared: false, whatsapp_status: 'LIVE' })
        .eq('id', store.a)
        .throwOnError();
      app.invalidate();
    }
  });

  it("keeps a customer's café when another café merely holds the shared number's id without being LIVE", async () => {
    const from = sender();
    await toShared(from, { replyId: `STORE:${store.b}` });
    await supabaseAdmin
      .from('stores')
      .update({ whatsapp_phone_number_id: platform, whatsapp_status: 'OFF' })
      .eq('id', store.a)
      .throwOnError();
    app.invalidate();
    try {
      await toShared(from, { text: 'still B?' });
      const { data: event } = await supabaseAdmin
        .from('whatsapp_events')
        .select('store_id')
        .eq('body', 'still B?')
        .single()
        .throwOnError();
      expect(event.store_id).toBe(store.b);
    } finally {
      await supabaseAdmin
        .from('stores')
        .update({ whatsapp_phone_number_id: numberId.a, whatsapp_status: 'LIVE' })
        .eq('id', store.a)
        .throwOnError();
      app.invalidate();
    }
  });

  it('answers a tap on an earlier picker even with a café chosen', async () => {
    const from = sender();
    await toShared(from, { replyId: `STORE:${store.b}` });
    const paged = await toShared(from, { replyId: 'STORES:0' });
    expect(rows(paged)).toContain(`STORE:${store.b}`);
  });

  it('closes a staff chat whose café the customer no longer has (a switch whose turn failed after the route went)', async () => {
    const from = sender();
    await toShared(from, { replyId: `STORE:${store.b}` });
    await toShared(from, { replyId: 'CHAT' });
    await toShared(from, { text: 'need help' });
    await supabaseAdmin
      .from('whatsapp_routes')
      .delete()
      .eq('phone_number_id', platform)
      .eq('wa_id', from)
      .throwOnError();
    await toShared(from, { text: 'hello?' });
    const { data: chat } = await supabaseAdmin
      .from('whatsapp_chats')
      .select('mode')
      .eq('store_id', store.b)
      .eq('wa_id', from)
      .single()
      .throwOnError();
    expect(chat.mode).toBe('BOT');
  });

  it('handles every earlier message first: a later one follows a café switch still waiting', async () => {
    await supabaseAdmin
      .from('stores')
      .update({ whatsapp_shared: true, whatsapp_status: 'OFF' })
      .eq('id', store.a)
      .throwOnError();
    app.invalidate();
    try {
      const from = sender();
      await toShared(from, { replyId: `STORE:${store.b}` });
      for (const text of [`Chat café a (${slug.a})`, 'where is my tea'])
        await request(server)
          .post('/api/fake-whatsapp/inbound')
          .send({ phoneNumberId: platform, from, text })
          .expect(200);
      // The newest message's job runs first (the worker's order is not the customer's).
      const jobs = (await drain()).reverse();
      for (const job of jobs)
        await app.whatsappHandler.handle(
          {
            msgId: 0,
            attempt: 1,
            enqueuedAt: new Date().toISOString(),
            event: job as DomainEvent<unknown>,
          },
          { log, signal: new AbortController().signal },
        );
      const { data: messages } = await supabaseAdmin
        .from('whatsapp_messages')
        .select('store_id')
        .eq('body', 'where is my tea')
        .throwOnError();
      expect(messages.map((m) => m.store_id)).toEqual([store.a]);
    } finally {
      await supabaseAdmin
        .from('stores')
        .update({ whatsapp_shared: false, whatsapp_status: 'LIVE' })
        .eq('id', store.a)
        .throwOnError();
      app.invalidate();
    }
  });

  it("gives a shared café's page the shared number's link, naming the café", async () => {
    const res = await request(server).get(`/api/stores/${slug.b}`).expect(200);
    const whatsapp = (res.body.store ?? res.body).whatsapp as { chatUrl: string; shared: boolean };
    expect(whatsapp.shared).toBe(true);
    expect(decodeURIComponent(whatsapp.chatUrl)).toContain(`(${slug.b})`);
  });
});
