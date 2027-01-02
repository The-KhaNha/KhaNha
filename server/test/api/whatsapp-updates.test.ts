// Local only: WhatsApp order updates (P7-B.3a, PR 21): one template per order event, from the order's café's number,
// to a linked and opted-in chat, under the month's cap; and the SQL guards found in review.
import { execFile } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DomainEvent } from '../../src/jobs/runner';
import { supabaseAdmin } from '../../src/utils/supabase';
import { createTestUser, localSql } from '../setup/helpers';
import {
  tag,
  server,
  log,
  store,
  numberId,
  users,
  customer,
  other,
  originalCap,
  app,
  as,
  drain,
  runJob,
  hashOf,
  seedCode,
  profileOf,
  setCap,
  setFlag,
  order,
  eventOf,
  notify,
  useWhatsAppApp,
  linkCode,
  say,
} from './whatsapp.harness';

useWhatsAppApp();

// Both cafés live on their own numbers, and the customer's chat linked and opted in, as the linking tests leave them.
beforeAll(async () => {
  for (const key of ['a', 'b'] as const)
    await supabaseAdmin
      .from('stores')
      .update({
        whatsapp_phone_number_id: numberId[key],
        whatsapp_number: `91${numberId[key]}`,
        whatsapp_status: 'LIVE',
      })
      .eq('id', store[key])
      .throwOnError();
  app.invalidate();
  const { code } = await linkCode(customer);
  await say(numberId.a, `91${randomInt(1e9, 9e9)}`, `LINK ${code}`);
  expect((await profileOf(customer)).whatsapp_id).not.toBeNull();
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

  it('a café on the shared KhaNha number gets its updates queued and sent from that number (P16)', async () => {
    await setCap(1000);
    const platform = (await import('../../src/utils/env.js')).env.WHATSAPP_PLATFORM_PHONE_NUMBER_ID;
    await supabaseAdmin
      .from('stores')
      .update({ whatsapp_status: 'OFF', whatsapp_shared: true })
      .eq('id', store.b)
      .throwOnError();
    app.invalidate();
    try {
      const id = await order(customer, 'b', 'READY');
      const { sent } = await notify(id, 'order.ready');
      expect(sent).toEqual([expect.objectContaining({ from: platform, kind: 'template' })]);
    } finally {
      await supabaseAdmin
        .from('stores')
        .update({ whatsapp_status: 'LIVE', whatsapp_shared: false })
        .eq('id', store.b)
        .throwOnError();
      app.invalidate();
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

describe('SQL guards (review fixes)', () => {
  it('a phone edit in flight finishes before a link reads the phone: the new number is not verified', async () => {
    const user = await createTestUser();
    users.push(user);
    const oldPhone = String(randomInt(6e9, 9e9));
    const newPhone = String(randomInt(6e9, 9e9));
    await supabaseAdmin
      .from('profiles')
      .update({ phone: `+91${oldPhone}`, phone_verified_at: null })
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
        update public.profiles set phone = '+91${newPhone}', phone_verified_at = null where id = '${user.id}';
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
    expect(row).toEqual({ phone: `+91${newPhone}`, phone_verified_at: null });
  }, 60_000);

  it('account deletion forgets the chat, its consent, the verified phone and the link code; an old code links nothing', async () => {
    const user = await createTestUser();
    users.push(user);
    const chat = `91${randomInt(1e9, 9e9)}`;
    await supabaseAdmin
      .from('profiles')
      .update({
        whatsapp_id: chat,
        whatsapp_opt_in_at: new Date().toISOString(),
        phone_verified_at: new Date().toISOString(),
      })
      .eq('id', user.id)
      .throwOnError();
    await seedCode(user);
    await supabaseAdmin
      .from('profiles')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', user.id)
      .throwOnError();
    expect(await profileOf(user)).toMatchObject({
      whatsapp_id: null,
      whatsapp_opt_in_at: null,
      phone_verified_at: null,
    });
    const { data: codes } = await supabaseAdmin
      .from('whatsapp_link_codes')
      .select('user_id')
      .eq('user_id', user.id)
      .throwOnError();
    expect(codes).toEqual([]);
    // A code that outlived the deletion (written after it) still links nothing.
    const late = await seedCode(user);
    const { data } = await supabaseAdmin
      .rpc('link_whatsapp', { p_code_hash: hashOf(late), p_wa_id: chat, p_sender_phone: chat })
      .throwOnError();
    expect(data).toBe('INVALID');
    expect((await profileOf(user)).whatsapp_id).toBeNull();
  });

  it('two LINKs from one chat under its two keys run one at a time: the second is told the chat is taken', async () => {
    const [first, second] = [await createTestUser(), await createTestUser()];
    users.push(first, second);
    const number = `91${randomInt(1e9, 9e9)}`;
    const scoped = `IN.${randomUUID()}`;
    const [codeA, codeB] = [await seedCode(first), await seedCode(second)];
    // The first link (Meta sent only the number) holds its transaction open for 4 s.
    const held = promisify(execFile)('pnpm', [
      'exec',
      'supabase',
      'db',
      'query',
      `/* race-${tag}-${first.id} */ do $$ begin
        perform public.link_whatsapp('${hashOf(codeA)}', '${number}', '${number}');
        perform pg_sleep(4);
      end $$;`,
    ]);
    for (let tries = 0; tries < 20; tries++) {
      const running = localSql<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity
          where query like '%race-${tag}-${first.id}%' and query not like '%pg_stat_activity%'`,
      );
      if (running[0]?.n) break;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    // The same chat, now named by its business-scoped id: a different literal the unique index cannot catch.
    const { data } = await supabaseAdmin
      .rpc('link_whatsapp', { p_code_hash: hashOf(codeB), p_wa_id: scoped, p_sender_phone: number })
      .throwOnError();
    await held;
    expect(data).toBe('TAKEN');
    expect((await profileOf(first)).whatsapp_id).toBe(number);
    expect((await profileOf(second)).whatsapp_id).toBeNull();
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
      // A again in February is a second try, which Meta may also deliver: a second place, and the month is full.
      expect(await claim(a, february)).toBe('CAPPED');
    } finally {
      await supabaseAdmin.from('whatsapp_sends').delete().in('notification_id', [a, b]);
      await setCap(originalCap);
    }
  });

  it('each try of a send takes a place under the cap; a refusal Meta confirmed gives one back', async () => {
    const now = '2031-03-10T10:00:00Z';
    const claim = async (id: string) =>
      (
        await supabaseAdmin
          .rpc('claim_whatsapp_send', { p_notification_id: id, p_store_id: store.a, p_now: now })
          .throwOnError()
      ).data;
    const release = (id: string) =>
      supabaseAdmin.rpc('release_whatsapp_send', { p_notification_id: id }).throwOnError();
    const attempts = async (id: string) =>
      (
        await supabaseAdmin
          .from('whatsapp_sends')
          .select('attempts')
          .eq('notification_id', id)
          .maybeSingle()
          .throwOnError()
      ).data?.attempts ?? 0;
    const [a, b] = [randomUUID(), randomUUID()];
    try {
      await setCap(2);
      // A's first answer was lost, so its retry is a second message Meta may deliver: two places.
      expect(await claim(a)).toBe('CLAIMED');
      expect(await claim(a)).toBe('CLAIMED');
      expect(await attempts(a)).toBe(2);
      expect(await claim(b)).toBe('CAPPED');
      // Meta refused the second try: its place comes back, the first (unknown) stays counted.
      await release(a);
      expect(await attempts(a)).toBe(1);
      expect(await claim(b)).toBe('CLAIMED');
      await release(a);
      expect(await attempts(a)).toBe(0);
    } finally {
      await supabaseAdmin.from('whatsapp_sends').delete().in('notification_id', [a, b]);
      await setCap(originalCap);
    }
  });
});
