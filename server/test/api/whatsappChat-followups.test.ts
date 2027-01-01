// Local only: the G4 follow-ups (#325's deferred review findings), each pinned. A reply or hand-back is bound to the
// handover the member saw; the café's 24 hours run from Meta's time and from the handover's commit; a reply that may
// have reached the customer keeps the chat in the inbox; a turn answers only from the number it was written to; and a
// chat complaint is limited as the website's are, and its own retry is not refused as a second one.
import { randomInt } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import type { DomainEvent } from '../../src/jobs/runner';
import { supabaseAdmin } from '../../src/utils/supabase';
import { createTestUser, expectError, localExec, localSql } from '../setup/helpers';
import {
  app,
  as,
  chatOf,
  customer,
  drain,
  handedOver,
  link,
  NAME,
  numberId,
  order,
  other,
  runJob,
  send,
  sender,
  server,
  staffA,
  store,
  tag,
  tap,
  useChatApp,
  users,
  words,
} from './whatsappChat.harness';

// Read when the harness loads the app (beforeAll): two complaints per account per window, chat and website alike.
const complaintMax = process.env.RATE_LIMIT_COMPLAINT_MAX;
process.env.RATE_LIMIT_COMPLAINT_MAX = '2';
afterAll(() => {
  process.env.RATE_LIMIT_COMPLAINT_MAX = complaintMax;
});

useChatApp();

const HOUR = 3_600_000;
const hoursAgo = (n: number) => new Date(Date.now() - n * HOUR).toISOString();
const reply = (chatId: string, body: Record<string, unknown>) =>
  request(server)
    .post(`/api/stores/${store.a}/chats/${chatId}/messages`)
    .set(as(staffA))
    .send(body);
const release = (chatId: string, body?: Record<string, unknown>) => {
  const req = request(server)
    .post(`/api/stores/${store.a}/chats/${chatId}/release`)
    .set(as(staffA));
  return body ? req.send(body) : req;
};
/** Stores one message without running its job, and returns the job. */
async function deliver(from: string, message: Record<string, unknown>) {
  await request(server)
    .post('/api/fake-whatsapp/inbound')
    .send({ phoneNumberId: numberId.a, from, name: NAME, ...message })
    .expect(200);
  const [job] = await drain();
  return job as DomainEvent<unknown>;
}

describe('(a) a reply or hand-back is for the handover the member saw', () => {
  it('is refused with 409 CHAT_HANDED_OVER_AGAIN once the customer handed over again, and nothing is sent', async () => {
    const { chat } = await handedOver();
    const seen = chat.handed_over_at as string;
    expect((await reply(chat.id, { body: 'First', handedOverAt: seen })).status).toBe(201);

    // Handed back and handed over again (as the sweep then a new "Message the café" would).
    await supabaseAdmin
      .from('whatsapp_chats')
      .update({ handed_over_at: new Date(Date.now() + 1000).toISOString() })
      .eq('id', chat.id)
      .throwOnError();
    const before = app.fake.sent.length;
    expectError(
      await reply(chat.id, { body: 'Meant for the old one', handedOverAt: seen }),
      409,
      'CHAT_HANDED_OVER_AGAIN',
    );
    expect(app.fake.sent.length).toBe(before);
    expectError(await release(chat.id, { handedOverAt: seen }), 409, 'CHAT_HANDED_OVER_AGAIN');
    expect((await chatOf('a', chat.wa_id)).mode).toBe('STAFF');

    // The member reads the thread again and acts on the handover it now shows.
    const thread = await request(server)
      .get(`/api/stores/${store.a}/chats/${chat.id}/messages`)
      .set(as(staffA));
    const current = thread.body.chat.handedOverAt as string;
    expect((await release(chat.id, { handedOverAt: current })).status).toBe(204);
    expect((await chatOf('a', chat.wa_id)).mode).toBe('BOT');
  });

  it('a client that sends no handover acts on the chat as it is (the deployed inbox)', async () => {
    const { chat } = await handedOver();
    expect((await reply(chat.id, { body: 'Hello' })).status).toBe(201);
    expect((await release(chat.id)).status).toBe(204);
    expectError(await release(chat.id, { handedOverAt: 'yesterday' }), 400, 'VALIDATION_ERROR');
  });
});

describe("(b) a reply Meta may have taken counts as the café's answer", () => {
  it('a chat with a pending reply inside 24 hours is not handed back; one with none is', async () => {
    const insertChat = async (from: string) => {
      const { data } = await supabaseAdmin
        .from('whatsapp_chats')
        .insert({
          store_id: store.a,
          wa_id: from,
          mode: 'STAFF',
          handed_over_at: hoursAgo(25),
          last_inbound_at: hoursAgo(2),
        })
        .select()
        .single()
        .throwOnError();
      return data;
    };
    const answered = await insertChat(sender());
    const silent = await insertChat(sender());
    await supabaseAdmin
      .from('whatsapp_messages')
      .insert({
        chat_id: answered.id,
        store_id: store.a,
        direction: 'OUT',
        body: 'On its way',
        sent_by: staffA.id,
        pending: true,
        created_at: hoursAgo(1),
      })
      .throwOnError();
    await supabaseAdmin.rpc('hand_back_chats').throwOnError();
    expect((await chatOf('a', answered.wa_id)).mode).toBe('STAFF');
    expect((await chatOf('a', silent.wa_id)).mode).toBe('BOT');
  });
});

describe("(c) the café's window runs from when Meta says the customer wrote", () => {
  it('a handover Meta delivered 25 hours late is already closed to replies', async () => {
    const from = sender();
    await runJob(await deliver(from, { replyId: 'CHAT', sentSecondsAgo: 25 * 3600 }));
    const chat = await chatOf('a', from);
    expect(chat.mode).toBe('STAFF');
    expect(new Date(chat.last_inbound_at).getTime()).toBeLessThan(Date.now() - 24 * HOUR);
    expectError(await reply(chat.id, { body: 'Too late?' }), 409, 'CHAT_WINDOW_CLOSED');
  });

  it("a sender's clock ahead of ours never puts the time past when the message came in", async () => {
    const messageId = `wamid.future.${tag}.${randomInt(1e9)}`;
    await supabaseAdmin
      .rpc('record_whatsapp_event', {
        p_message_id: messageId,
        p_phone_number_id: numberId.a,
        p_wa_id: sender(),
        p_sender_phone: sender(),
        p_type: 'text',
        p_body: 'hi',
        p_sent_at: new Date(Date.now() + 10 * HOUR).toISOString(),
      })
      .throwOnError();
    await drain();
    const { data } = await supabaseAdmin
      .from('whatsapp_events')
      .select('sent_at, received_at')
      .eq('message_id', messageId)
      .single()
      .throwOnError();
    expect(new Date(data.sent_at as string).getTime()).toBeLessThanOrEqual(
      new Date(data.received_at).getTime(),
    );
  });
});

describe('(d) a turn answers only from the number the customer wrote to', () => {
  it("a message the worker reaches after the café's number changed is handled and answered by no one", async () => {
    const from = sender();
    const job = await deliver(from, { text: 'hi' });
    const moved = String(randomInt(1e9, 9e9));
    await supabaseAdmin
      .from('stores')
      .update({ whatsapp_phone_number_id: moved })
      .eq('id', store.a)
      .throwOnError();
    app.invalidate();
    const before = app.fake.sent.length;
    try {
      await runJob(job);
    } finally {
      await supabaseAdmin
        .from('stores')
        .update({ whatsapp_phone_number_id: numberId.a })
        .eq('id', store.a)
        .throwOnError();
      app.invalidate();
    }
    expect(app.fake.sent.slice(before)).toEqual([]);
    const { data } = await supabaseAdmin
      .from('whatsapp_events')
      .select('handled_at')
      .eq('id', job.aggregateId)
      .single()
      .throwOnError();
    expect(data.handled_at).not.toBeNull();
  });
});

describe('(e, f) complaints from the chat', () => {
  const unlink = (id: string) =>
    supabaseAdmin.from('profiles').update({ whatsapp_id: null }).eq('id', id).throwOnError();
  const complaints = async (orderId: string) => {
    const { data } = await supabaseAdmin
      .from('complaints')
      .select('id')
      .eq('order_id', orderId)
      .throwOnError();
    return data.length;
  };

  it('count against the same per-account limit as the website', async () => {
    const from = sender();
    await link(customer, from);
    try {
      const ids = [
        await order(customer, 'a', true),
        await order(customer, 'a', true),
        await order(customer, 'a', true),
      ];
      const said: string[] = [];
      for (const id of ids) {
        await tap('a', from, `R:${id}`);
        said.push(words(await send('a', from, `Problem with ${id}`)));
        await release((await chatOf('a', from)).id);
      }
      expect(await complaints(ids[1] as string)).toBe(1);
      expect(await complaints(ids[2] as string)).toBe(0);
      expect(said[2]).toContain('reported several problems');
    } finally {
      await unlink(customer.id);
    }
  });

  it('a retry of the message whose complaint committed is not refused as a second complaint', async () => {
    const from = sender();
    await link(other, from);
    const text = `cold-${tag}`;
    localExec(`create or replace function public.test_fail_turn_${tag}() returns trigger language plpgsql as $f$
      begin if new.body = '${text}' then raise exception 'injected'; end if; return new; end $f$;
      create trigger test_fail_turn_${tag} before insert on public.whatsapp_messages
        for each row execute function public.test_fail_turn_${tag}();`);
    try {
      const id = await order(other, 'a', true);
      await tap('a', from, `R:${id}`);
      const job = await deliver(from, { text });
      // The complaint opens, then the turn's commit fails: the message stays for the job's retry.
      try {
        await expect(runJob(job)).rejects.toThrow();
      } finally {
        localExec(`drop trigger test_fail_turn_${tag} on public.whatsapp_messages;
          drop function public.test_fail_turn_${tag}();`);
      }
      expect(await complaints(id)).toBe(1);
      const before = app.fake.sent.length;
      await runJob(job);
      expect(words(app.fake.sent.slice(before))).not.toContain('already reported');
      expect(await complaints(id)).toBe(1);
      expect((await chatOf('a', from)).mode).toBe('STAFF');
    } finally {
      await unlink(other.id);
    }
  });
});

describe('(g) the inbox has 24 hours from when the chat reached it', () => {
  it('a handover the worker reached late is stamped when it committed, not when the message came in', async () => {
    const from = sender();
    const job = await deliver(from, { replyId: 'CHAT' });
    await supabaseAdmin
      .from('whatsapp_events')
      .update({ received_at: hoursAgo(2) })
      .eq('id', job.aggregateId)
      .throwOnError();
    await runJob(job);
    const chat = await chatOf('a', from);
    expect(chat.mode).toBe('STAFF');
    expect(new Date(chat.handed_over_at as string).getTime()).toBeGreaterThan(
      new Date(hoursAgo(1)).getTime(),
    );
  });
});

describe('review round 1 (#340)', () => {
  it('a new handover committed while a reply is being reserved stops the reply: 409, nothing sent, the key free', async () => {
    const { chat } = await handedOver();
    const seen = chat.handed_over_at as string;
    // Fires inside the reply's insert: as if the customer handed the chat over again just before it.
    localExec(`create or replace function public.test_rehandover_${tag}() returns trigger language plpgsql as $f$
      begin update public.whatsapp_chats set handed_over_at = now() + interval '1 second' where id = new.chat_id;
      return new; end $f$;
      create trigger test_rehandover_${tag} before insert on public.whatsapp_messages
        for each row when (new.direction = 'OUT') execute function public.test_rehandover_${tag}();`);
    const before = app.fake.sent.length;
    try {
      expectError(
        await reply(chat.id, { body: 'For the old one', handedOverAt: seen, clientKey: chat.id }),
        409,
        'CHAT_HANDED_OVER_AGAIN',
      );
    } finally {
      localExec(`drop trigger test_rehandover_${tag} on public.whatsapp_messages;
        drop function public.test_rehandover_${tag}();`);
    }
    expect(app.fake.sent.length).toBe(before);
    const { data } = await supabaseAdmin
      .from('whatsapp_messages')
      .select('id')
      .eq('chat_id', chat.id)
      .eq('direction', 'OUT')
      // A staff reply's row; the bot's answers are kept too since P16.
      .eq('from_bot', false)
      .throwOnError();
    expect(data).toEqual([]);
  });

  it('a hand-back that changed nothing while the staff still have the chat is 409, never 204', async () => {
    const { chat } = await handedOver();
    // The database keeps microseconds; a time equal to the millisecond passes the first check, then matches no row.
    const exact = '2026-12-22T10:00:00.123456+00:00';
    await supabaseAdmin
      .from('whatsapp_chats')
      .update({ handed_over_at: exact })
      .eq('id', chat.id)
      .throwOnError();
    expectError(
      await release(chat.id, { handedOverAt: '2026-12-22T10:00:00.123Z' }),
      409,
      'CHAT_HANDED_OVER_AGAIN',
    );
    expect((await chatOf('a', chat.wa_id)).mode).toBe('STAFF');
    // Already with the bot: a repeated hand-back is still 204.
    expect((await release(chat.id, { handedOverAt: exact })).status).toBe(204);
    expect((await release(chat.id, { handedOverAt: exact })).status).toBe(204);
  });

  it("a message to the café's new number is answered even while the worker's cached store has the old one", async () => {
    const from = sender();
    await send('a', from, 'hi'); // the store is in the worker's cache now
    const moved = String(randomInt(1e9, 9e9));
    await supabaseAdmin
      .from('stores')
      .update({ whatsapp_phone_number_id: moved })
      .eq('id', store.a)
      .throwOnError();
    const before = app.fake.sent.length;
    try {
      await request(server)
        .post('/api/fake-whatsapp/inbound')
        .send({ phoneNumberId: moved, from, name: NAME, text: 'menu' })
        .expect(200);
      for (const event of await drain()) await runJob(event);
    } finally {
      await supabaseAdmin
        .from('stores')
        .update({ whatsapp_phone_number_id: numberId.a })
        .eq('id', store.a)
        .throwOnError();
      app.invalidate();
    }
    expect(app.fake.sent.length).toBeGreaterThan(before);
  });

  it("a grievance officer's complaint in the same words is not the chat's own complaint", async () => {
    const { orderComplaintOpenedBy } = await import('../../src/services/complaint.service.js');
    const id = await order(other, 'a', true);
    const body = `to the officer ${tag}`;
    const res = await request(server)
      .post('/api/me/complaints')
      .set(as(other))
      .send({ kind: 'OTHER', body, orderId: id });
    expect(res.status).toBe(201);
    expect(
      await orderComplaintOpenedBy(other.id, id, body, res.headers['x-request-id'] ?? null),
    ).toBeNull();
  });

  // The same words reported on the website first are not a chat message's retry (review of #340): only the request
  // that opened the complaint matches it.
  it("the store's complaint in the same words, written on the website, is not the chat message's own", async () => {
    const { orderComplaintOpenedBy } = await import('../../src/services/complaint.service.js');
    const id = await order(other, 'a', true);
    const body = `on the website ${tag}`;
    const res = await request(server)
      .post(`/api/orders/${id}/complaints`)
      .set(as(other))
      .send({ kind: 'OTHER', body });
    expect(res.status).toBe(201);
    expect(await orderComplaintOpenedBy(other.id, id, body, 'chat-message-request')).toBeNull();
    const [{ request_id: opener } = { request_id: null }] = localSql<{ request_id: string | null }>(
      `select request_id from public.domain_events where type = 'complaint.opened'
         and aggregate_id = '${res.body.complaint.id}'`,
    );
    expect(await orderComplaintOpenedBy(other.id, id, body, opener)).toEqual({ toStore: true });
  });
});

describe('review round 2 (#340)', () => {
  /** A customer of their own: the chat's complaint allowance (2 here) is theirs alone. */
  const freshCustomer = async () => {
    const user = await createTestUser();
    users.push(user);
    return user;
  };

  it('a retry after the complaint window closed still owns the complaint its first try opened', async () => {
    const who = await freshCustomer();
    const from = sender();
    await link(who, from);
    const text = `late-${tag}`;
    const id = await order(who, 'a', true);
    await tap('a', from, `R:${id}`);
    const job = await deliver(from, { text });
    localExec(`create or replace function public.test_fail_late_${tag}() returns trigger language plpgsql as $f$
      begin if new.body = '${text}' then raise exception 'injected'; end if; return new; end $f$;
      create trigger test_fail_late_${tag} before insert on public.whatsapp_messages
        for each row execute function public.test_fail_late_${tag}();`);
    try {
      await expect(runJob(job)).rejects.toThrow();
    } finally {
      localExec(`drop trigger test_fail_late_${tag} on public.whatsapp_messages;
        drop function public.test_fail_late_${tag}();`);
    }
    // The window closes before the job's retry.
    await supabaseAdmin
      .from('orders')
      .update({ pickup_verified_at: hoursAgo(24 * 60) })
      .eq('id', id)
      .throwOnError();
    const before = app.fake.sent.length;
    await runJob(job);
    expect(words(app.fake.sent.slice(before))).not.toContain('can no longer be reported');
    expect((await chatOf('a', from)).mode).toBe('STAFF');
  });

  it("an order complaint an admin took for REVIEW_LIMIT is the chat's own, and says the admin has it", async () => {
    const { orderComplaintOpenedBy } = await import('../../src/services/complaint.service.js');
    const who = await freshCustomer();
    const id = await order(who, 'a', true);
    const body = `review limit ${tag}`;
    const { data } = await supabaseAdmin
      .from('complaints')
      .insert({
        user_id: who.id,
        order_id: id,
        store_id: null,
        kind: 'OTHER',
        body,
        status: 'ESCALATED',
        escalation_reason: 'REVIEW_LIMIT',
        escalated_at: new Date().toISOString(),
      })
      .select('id')
      .single()
      .throwOnError();
    // What open_complaint records with the complaint: its event, with the request that opened it.
    localExec(
      `insert into public.domain_events (type, aggregate_type, aggregate_id, payload, request_id)
         values ('complaint.opened', 'complaint', '${data.id}', '{}', 'chat-${tag}')`,
    );
    expect(await orderComplaintOpenedBy(who.id, id, body, `chat-${tag}`)).toEqual({
      toStore: false,
    });
    expect(await orderComplaintOpenedBy(who.id, id, body, `another-${tag}`)).toBeNull();
  });

  it('a reply whose check after reserving fails frees its key: the same draft is sent, not REPLY_UNCONFIRMED', async () => {
    const { chat } = await handedOver();
    // Fires inside the reply's insert: the chat moves to the other café, so the re-read finds no chat here (404).
    localExec(`create or replace function public.test_move_chat_${tag}() returns trigger language plpgsql as $f$
      begin update public.whatsapp_chats set store_id = '${store.b}' where id = new.chat_id; return new; end $f$;
      create trigger test_move_chat_${tag} before insert on public.whatsapp_messages
        for each row when (new.direction = 'OUT') execute function public.test_move_chat_${tag}();`);
    try {
      expectError(await reply(chat.id, { body: 'Hello', clientKey: chat.id }), 404, 'NOT_FOUND');
    } finally {
      localExec(`drop trigger test_move_chat_${tag} on public.whatsapp_messages;
        drop function public.test_move_chat_${tag}();`);
    }
    const { data } = await supabaseAdmin
      .from('whatsapp_messages')
      .select('id')
      .eq('chat_id', chat.id)
      .eq('direction', 'OUT')
      // A staff reply's row; the bot's answers are kept too since P16.
      .eq('from_bot', false)
      .throwOnError();
    expect(data).toEqual([]);
  });
});
