// Local only: WhatsApp (P7-B.3a, PRs 19–20). The signed webhook stores each message once against the store whose
// number it was sent to and queues it; the worker links a chat by code and honours STOP. The last test checks no
// number, id, text or code reached a log line. Order updates: whatsapp-updates.test.ts.
import { createHash, randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { DomainEvent } from '../../src/jobs/runner';
import { supabaseAdmin } from '../../src/utils/supabase';
import { createTestUser, expectError, type TestUser } from '../setup/helpers';
import {
  lines,
  APP_SECRET,
  server,
  store,
  numberId,
  users,
  admin,
  customer,
  other,
  app,
  as,
  sign,
  payload,
  post,
  inbound,
  eventsFor,
  drain,
  runJob,
  say,
  sayWithId,
  hashOf,
  seedCode,
  linkCode,
  profileOf,
  useWhatsAppApp,
} from './whatsapp.harness';

useWhatsAppApp();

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
    expect(after.body.store.whatsapp).toEqual({
      number: `9198765${numberId.a.slice(0, 5)}`,
      chatUrl: `https://wa.me/9198765${numberId.a.slice(0, 5)}`,
      shared: false,
    });
    const { data: audit } = await supabaseAdmin
      .from('audit_log')
      .select('actor_id')
      .eq('entity_id', store.a)
      .eq('action', 'store_whatsapp.changed')
      .throwOnError();
    expect(audit.map((row) => row.actor_id)).toEqual([admin.id]);
  });

  it('an admin puts a café on the shared KhaNha number and takes it off, audited; left out, it stays (P16)', async () => {
    const on = await set(admin, store.off, {
      phoneNumberId: null,
      number: null,
      status: 'OFF',
      shared: true,
    });
    expect(on.status).toBe(200);
    expect(on.body.store).toMatchObject({ storeId: store.off, shared: true });
    // An older admin client sends no `shared`: the café stays where it was.
    const kept = await set(admin, store.off, { phoneNumberId: null, number: null, status: 'OFF' });
    expect(kept.body.store.shared).toBe(true);
    const off = await set(admin, store.off, {
      phoneNumberId: null,
      number: null,
      status: 'OFF',
      shared: false,
    });
    expect(off.body.store.shared).toBe(false);
    const { data: audit } = await supabaseAdmin
      .from('audit_log')
      .select('id')
      .eq('entity_id', store.off)
      .eq('action', 'store_whatsapp.changed')
      .throwOnError();
    expect(audit.length).toBeGreaterThanOrEqual(2);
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
    const replies = app.fake.sent.slice(start);
    expect(replies).toHaveLength(2);
    expect(replies.every((r) => r.kind === 'text')).toBe(true);
    const [expired, wrong] = replies;
    expect(expired?.text).toBe(wrong?.text);
    expect((await profileOf(other)).whatsapp_id).toBeNull();
  });

  it('a chat already linked to another account is refused', async () => {
    const { code } = await linkCode(other);
    await say(numberId.a, chat, `LINK ${code}`);
    expect((await profileOf(other)).whatsapp_id).toBeNull();
    expect((await profileOf(customer)).whatsapp_id).toBe(chat);
  });

  // The message runs from the phone to a code the account holder chose: it shows the phone's owner sent some code, not
  // that they own the account. Anyone could set their profile phone to someone else's number and get them to send the
  // pre-filled LINK, then hold that number as proved (security scan F12, 23 December 2026).
  it("the link never proves the phone, even when the chat's number is the profile's", async () => {
    await supabaseAdmin
      .from('profiles')
      .update({ phone: '+919999999999' })
      .eq('id', other.id)
      .throwOnError();
    const { code } = await linkCode(other);
    await say(numberId.a, '919999999999', `LINK ${code}`);
    const linked = await profileOf(other);
    expect(linked.whatsapp_id).toBe('919999999999');
    expect(linked.phone_verified_at).toBeNull();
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

  it("a link leaves every account's proved number as it was", async () => {
    const number = `91${randomInt(1e9, 9e9)}`;
    const [first, second] = await Promise.all([createTestUser(), createTestUser()]);
    users.push(first, second);
    await supabaseAdmin
      .from('profiles')
      .update({ phone: `+${number}` })
      .in('id', [first.id, second.id])
      .throwOnError();
    // The first account proved the number by a code (P15 part 07); the second may link the chat, not the number.
    await supabaseAdmin
      .from('profiles')
      .update({ phone_verified_at: new Date().toISOString() })
      .eq('id', first.id)
      .throwOnError();
    await say(numberId.a, number, `LINK ${(await linkCode(second)).code}`);
    expect(await profileOf(second)).toMatchObject({ whatsapp_id: number, phone_verified_at: null });
    expect((await profileOf(first)).phone_verified_at).not.toBeNull();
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

  it('a STOP sent to a number no store holds is never obeyed, even as an older message of the chat', async () => {
    const user = await createTestUser();
    users.push(user);
    const chatZ = `91${randomInt(1e9, 9e9)}`;
    const { code } = await linkCode(user);
    await say(numberId.a, chatZ, `LINK ${code}`);
    expect((await profileOf(user)).whatsapp_opt_in_at).not.toBeNull();
    // Recorded only: no store holds this number.
    expect((await inbound(String(randomInt(1e9, 9e9)), chatZ, 'STOP')).unknownNumber).toBe(1);
    await say(numberId.a, chatZ, 'hello');
    expect((await profileOf(user)).whatsapp_opt_in_at).not.toBeNull();
  });

  it('a redelivered message costs the sender none of its allowance', async () => {
    const raw = payload(numberId.a, `91${randomInt(1e9, 9e9)}`, 'hello');
    let asked = 0;
    const allowed = (allow: boolean) => () => {
      asked += 1;
      return Promise.resolve(allow);
    };
    const first = await app.receiveWebhook(Buffer.from(raw), sign(raw), 'r1', allowed(true));
    expect(first).toMatchObject({ stored: 1, limited: 0 });
    // Meta retries the batch; the sender is now at the limit, which a stored message never touches.
    const again = await app.receiveWebhook(Buffer.from(raw), sign(raw), 'r2', allowed(false));
    expect(again).toMatchObject({ stored: 0, repeats: 1, limited: 0 });
    expect(asked).toBe(1);
    await drain();
  });

  it('a number that only ends with the profile phone, or a phone written without its country code, verifies nothing', async () => {
    for (const [phone, chatNumber] of [
      ['+4791234567', '494791234567'],
      ['+4791234567', '94791234567'],
      ['9876543210', '919876543210'],
    ] as const) {
      const user = await createTestUser();
      users.push(user);
      await supabaseAdmin.from('profiles').update({ phone }).eq('id', user.id).throwOnError();
      const { code } = await linkCode(user);
      await say(numberId.a, chatNumber, `LINK ${code}`);
      expect(await profileOf(user)).toMatchObject({
        whatsapp_id: chatNumber,
        phone_verified_at: null,
      });
    }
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
