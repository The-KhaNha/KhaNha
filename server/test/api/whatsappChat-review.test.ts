// Local only: what CodeRabbit's reviews of the WhatsApp chat (#325) found, each pinned: a turn commits whole, a reply
// is never sent twice nor shown sent without Meta's answer, and the inbox's switches hold on every route.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { DomainEvent } from '../../src/jobs/runner';
import { supabaseAdmin } from '../../src/utils/supabase';
import { expectError, localExec } from '../setup/helpers';
import { describe, expect, it } from 'vitest';
import {
  lines,
  tag,
  server,
  store,
  item,
  numberId,
  customer,
  staffA,
  app,
  as,
  sender,
  SECRET_TEXT,
  NAME,
  drain,
  runJob,
  send,
  tap,
  rowIds,
  chatOf,
  link,
  order,
  setStore,
  handedOver,
  other,
  setFlag,
  staffChat,
  useChatApp,
} from './whatsappChat.harness';

useChatApp();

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

  it('a draft sent twice under one key leaves once; one still pending is 409 REPLY_UNCONFIRMED, never sent again', async () => {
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
    // Meta answered: the reply comes back confirmed, not as the row was saved before the send.
    expect([first.body.message.pending, again.body.message.pending]).toEqual([false, false]);
    expect(app.fake.sent.length - before).toBe(1);

    // Saved, then no answer from Meta (a stop mid-send, or the first request still running): it stays pending.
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
    expectError(retried, 409, 'REPLY_UNCONFIRMED');
    expect(app.fake.sent.length).toBe(sentBefore);
    const { data: row } = await supabaseAdmin
      .from('whatsapp_messages')
      .select('pending')
      .eq('client_key', lostKey)
      .single()
      .throwOnError();
    // Saved is not sent: only Meta's answer confirms it, and the thread shows it pending.
    expect(row.pending).toBe(true);
    const thread = await request(server).get(path).set(as(staffA));
    expect(
      (thread.body.messages as { body: string; pending: boolean }[]).find(
        (m) => m.body === 'Ready now',
      )?.pending,
    ).toBe(true);
  });

  it('a send with no answer from Meta stays pending under its key; a refusal frees the draft', async () => {
    const { chat } = await handedOver();
    const path = `/api/stores/${store.a}/chats/${chat.id}/messages`;
    const timedOut = randomUUID();
    const refused = randomUUID();
    const pendingRows = async (clientKey: string) => {
      const { data } = await supabaseAdmin
        .from('whatsapp_messages')
        .select('pending')
        .eq('client_key', clientKey)
        .throwOnError();
      return data.map((row) => row.pending);
    };
    try {
      app.fake.answer = () =>
        new app.IntegrationError('whatsapp', 'send', true, { cause: 'timeout' });
      expect(
        (
          await request(server)
            .post(path)
            .set(as(staffA))
            .send({ body: 'Soon', clientKey: timedOut })
        ).status,
      ).toBe(503);
      app.fake.answer = () => new app.IntegrationError('whatsapp', 'send', false, { cause: '400' });
      expect(
        (
          await request(server)
            .post(path)
            .set(as(staffA))
            .send({ body: 'Later', clientKey: refused })
        ).status,
      ).toBe(503);
    } finally {
      app.fake.answer = () => null;
    }
    expect(await pendingRows(timedOut)).toEqual([true]);
    expect(await pendingRows(refused)).toEqual([]);
    const before = app.fake.sent.length;
    expectError(
      await request(server).post(path).set(as(staffA)).send({ body: 'Soon', clientKey: timedOut }),
      409,
      'REPLY_UNCONFIRMED',
    );
    expect(
      (await request(server).post(path).set(as(staffA)).send({ body: 'Later', clientKey: refused }))
        .status,
    ).toBe(201);
    expect(app.fake.sent.length - before).toBe(1);
  });

  it('with whatsapp_chat off a reply is 409 WHATSAPP_NOT_AVAILABLE; with the inbox off the thread is 409 CHAT_NOT_IN_INBOX', async () => {
    const { chat } = await handedOver();
    const path = `/api/stores/${store.a}/chats/${chat.id}/messages`;
    const before = app.fake.sent.length;
    await setFlag('whatsapp_chat', false);
    try {
      expectError(
        await request(server).post(path).set(as(staffA)).send({ body: 'Hello' }),
        409,
        'WHATSAPP_NOT_AVAILABLE',
      );
    } finally {
      await setFlag('whatsapp_chat', true);
    }
    expect(app.fake.sent.length).toBe(before);
    await setStore('a', { whatsapp_inbox_enabled: false });
    try {
      expectError(await request(server).get(path).set(as(staffA)), 409, 'CHAT_NOT_IN_INBOX');
    } finally {
      await setStore('a', { whatsapp_inbox_enabled: true });
    }
  });

  it('a STOP whose chat update fails stays unhandled for the retry, so its window still moves', async () => {
    const from = sender();
    // Meta's times are whole seconds: the first message a minute back, so the STOP's window has somewhere to move.
    await request(server)
      .post('/api/fake-whatsapp/inbound')
      .send({ phoneNumberId: numberId.a, from, name: NAME, text: 'hi', sentSecondsAgo: 60 })
      .expect(200);
    for (const event of await drain()) await runJob(event);
    localExec(`create or replace function public.test_fail_touch_${tag}() returns trigger language plpgsql as $f$
      begin if new.wa_id = '${from}' then raise exception 'injected'; end if; return new; end $f$;
      create trigger test_fail_touch_${tag} before update on public.whatsapp_chats
        for each row execute function public.test_fail_touch_${tag}();`);
    let job: DomainEvent<unknown> | undefined;
    try {
      await deliver(from, 'STOP');
      [job] = await drain();
      await expect(runJob(job as DomainEvent<unknown>)).rejects.toThrow();
    } finally {
      localExec(`drop trigger test_fail_touch_${tag} on public.whatsapp_chats;
        drop function public.test_fail_touch_${tag}();`);
    }
    expect((await pendingEvent(from)).handled_at).toBeNull();
    await runJob(job as DomainEvent<unknown>);
    expect((await pendingEvent(from)).handled_at).not.toBeNull();
  });

  it('an ordinary message waits behind an older one that fails; a STOP waits behind a LINK that fails', async () => {
    const { from } = await handedOver();
    const marker = `wait-${tag}`;
    const linkText = 'LINK ABCD2345';
    localExec(`create or replace function public.test_fail_wait_${tag}() returns trigger language plpgsql as $f$
      begin if new.body in ('${marker}', '${linkText}') then raise exception 'injected'; end if; return new; end $f$;
      create trigger test_fail_wait_${tag} before insert on public.whatsapp_messages
        for each row execute function public.test_fail_wait_${tag}();
      create trigger test_fail_wait_link_${tag} before update on public.whatsapp_events
        for each row execute function public.test_fail_wait_${tag}();`);
    try {
      await deliver(from, marker);
      await deliver(from, 'and one more thing');
      const chatJobs = await drain();
      await expect(runJob(chatJobs[chatJobs.length - 1] as DomainEvent<unknown>)).rejects.toThrow();
      expect((await pendingEvent(from)).handled_at).toBeNull();

      const linker = sender();
      await deliver(linker, linkText);
      await deliver(linker, 'STOP');
      const linkJobs = await drain();
      await expect(runJob(linkJobs[linkJobs.length - 1] as DomainEvent<unknown>)).rejects.toThrow();
      expect((await pendingEvent(linker)).handled_at).toBeNull();
    } finally {
      localExec(`drop trigger test_fail_wait_${tag} on public.whatsapp_messages;
        drop trigger test_fail_wait_link_${tag} on public.whatsapp_events;
        drop function public.test_fail_wait_${tag}();`);
    }
  });

  it("an older message that keeps failing does not hold up the sender's STOP", async () => {
    const { from } = await handedOver();
    await link(other, from);
    const marker = `stuck-${tag}`;
    localExec(`create or replace function public.test_fail_older_${tag}() returns trigger language plpgsql as $f$
      begin if new.body = '${marker}' then raise exception 'injected'; end if; return new; end $f$;
      create trigger test_fail_older_${tag} before insert on public.whatsapp_messages
        for each row execute function public.test_fail_older_${tag}();`);
    try {
      await deliver(from, marker);
      await deliver(from, 'STOP');
      const jobs = await drain();
      await runJob(jobs[jobs.length - 1] as DomainEvent<unknown>);
      const { data } = await supabaseAdmin
        .from('profiles')
        .select('whatsapp_opt_in_at')
        .eq('id', other.id)
        .single()
        .throwOnError();
      expect(data.whatsapp_opt_in_at).toBeNull();
    } finally {
      localExec(`drop trigger test_fail_older_${tag} on public.whatsapp_messages;
        drop function public.test_fail_older_${tag}();`);
      await supabaseAdmin
        .from('profiles')
        .update({ whatsapp_id: null })
        .eq('id', other.id)
        .throwOnError();
    }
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

  it('the window runs from when the customer wrote, a STOP included, and an older message never moves it back', async () => {
    // A chat with the staff whose customer wrote 30 hours ago: the window closed.
    const { from, chat } = await staffChat(30);
    // Messages the worker reaches late keep their own time; the older of two, handled last, moves nothing.
    const late = async (hoursAgo: number) => {
      await deliver(from, `still there? ${hoursAgo}`);
      const [job] = await drain();
      const at = new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
      await supabaseAdmin
        .from('whatsapp_events')
        // Late as Meta delivers it late: its own time (sent_at) is the old one.
        .update({ received_at: at, sent_at: at })
        .eq('id', (await pendingEvent(from)).id)
        .throwOnError();
      await runJob(job as DomainEvent<unknown>);
      return at;
    };
    const written = await late(26);
    expect(new Date((await chatOf('a', from)).last_inbound_at).toISOString()).toBe(written);
    await late(28);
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
