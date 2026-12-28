import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomInt, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { IntegrationError } from '../../src/utils/errors';
import { requireVerifiedToOrder } from '../../src/services/orderPlacement.service';
import { fakeWhatsAppSender } from '../../src/integrations/whatsapp/fake';
import { useWhatsAppSender } from '../../src/integrations/whatsapp';
import { invalidate } from '../../src/utils/cache';
import { env } from '../../src/utils/env';
import { signStandardWebhook } from '../../src/utils/standardWebhook';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createTestUser,
  deleteAccountByEmail,
  deleteTestUser,
  expectError,
  LOCAL_DB_URL,
  localExec,
  localSql,
  signInAgain,
  throwawayClient,
  type TestUser,
} from '../setup/helpers';
import {
  auth,
  customer1,
  customer2,
  orderBody,
  placeOrder,
  storeId,
  useOrdersFixture,
} from '../setup/orders';

// P15 parts 07 and 08: Supabase Auth's phone code, delivered on WhatsApp by the Send SMS hook; the confirmed number
// copied to the profile; and the order gate. The fake sender records what would have gone to Meta.
useOrdersFixture();

const fake = fakeWhatsAppSender();
const extra: TestUser[] = [];
beforeAll(() => useWhatsAppSender(fake));
afterAll(async () => {
  useWhatsAppSender(null);
  await Promise.all(extra.map((user) => deleteTestUser(user)));
});

/** A number no other test holds: India's code and ten digits, as Supabase Auth stores it (no +). */
const newNumber = () => `91${randomInt(7_000_000_000, 9_999_999_999)}`;

const hook = (
  body: unknown,
  secret = env.AUTH_SMS_HOOK_SECRET as string,
  id = `msg_${randomUUID()}`,
) => {
  const raw = JSON.stringify(body);
  return api()
    .post('/api/webhooks/auth-sms')
    .set(signStandardWebhook(Buffer.from(raw), secret, id))
    .set('Content-Type', 'application/json')
    .send(raw);
};

async function profileOf(user: TestUser) {
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('phone, phone_verified_at')
    .eq('id', user.id)
    .single()
    .throwOnError();
  return data;
}

/** What Supabase Auth writes when a phone change's code is entered (the trigger under test runs on it). */
const confirmPhone = (user: TestUser, phone: string) =>
  localExec(
    `update auth.users set phone = '${phone}', phone_confirmed_at = now() where id = '${user.id}'`,
  );

async function newUser(role: 'CUSTOMER' | 'ADMIN' = 'CUSTOMER') {
  const user = await createTestUser(role);
  extra.push(user);
  return user;
}

/**
 * Every way in a squatter can add to an account whose address they registered but never proved (security scan F1, F4,
 * F23, F26): a proved phone, a linked WhatsApp chat and a live link code, a push subscription, an authenticator factor.
 */
async function squat(user: TestUser) {
  confirmPhone(user, newNumber());
  await supabaseAdmin
    .from('profiles')
    .update({
      email_verified_at: null,
      // The contact number the squatter typed: the owner's order updates would go to it (/break, 23 December 2026).
      phone: newNumber(),
      whatsapp_id: newNumber(),
      whatsapp_opt_in_at: new Date().toISOString(),
    })
    .eq('id', user.id)
    .throwOnError();
  localExec(
    `insert into public.whatsapp_link_codes (user_id, code_hash, expires_at)
       values ('${user.id}', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), now() + interval '1 hour');
     insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
       values ('${user.id}', 'https://push.example.test/${randomUUID()}', 'key', 'secret');
     insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
       values (gen_random_uuid(), '${user.id}', 'squatter', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP')`,
  );
}

/** What is left of those ways in, and of the sessions; and whether the inbox now counts as proved. */
function waysIn(user: TestUser) {
  const [row] = localSql<Record<string, number | boolean | string | null>>(
    `select
       (select coalesce(phone, '') from auth.users where id = '${user.id}') as auth_phone,
       (select encrypted_password is not null from auth.users where id = '${user.id}') as password,
       (select phone_verified_at is not null from public.profiles where id = '${user.id}') as phone_verified,
       (select coalesce(phone, '') from public.profiles where id = '${user.id}') as profile_phone,
       (select whatsapp_id from public.profiles where id = '${user.id}') as whatsapp_id,
       (select count(*)::int from public.whatsapp_link_codes where user_id = '${user.id}') as link_codes,
       (select count(*)::int from public.push_subscriptions where user_id = '${user.id}') as push,
       (select count(*)::int from auth.mfa_factors where user_id = '${user.id}') as factors,
       (select count(*)::int from auth.sessions where user_id = '${user.id}') as sessions,
       (select email_verified_at is not null from public.profiles where id = '${user.id}') as email_verified`,
  );
  return row;
}

const gone = {
  auth_phone: '',
  profile_phone: '',
  phone_verified: false,
  whatsapp_id: null,
  link_codes: 0,
  push: 0,
  factors: 0,
  email_verified: true,
};

// The stack's own inbox (supabase/config.toml [local_smtp]): Supabase Auth's emails land there.
const INBOX = `http://127.0.0.1:${
  /\[local_smtp\][^[]*?\nport = (\d+)/.exec(
    readFileSync(join(__dirname, '../../supabase/config.toml'), 'utf8'),
  )?.[1]
}`;

/** The 6-digit code in the newest email to `to` since `since`, waiting briefly for Supabase Auth to send it. */
async function emailedCode(to: string, since: number): Promise<string> {
  for (let tries = 0; tries < 50; tries++) {
    const found = (await (
      await fetch(`${INBOX}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)
    ).json()) as { messages: { ID: string; Created: string }[] };
    const latest = found.messages.find((m) => Date.parse(m.Created) >= since - 1000);
    if (latest) {
      const message = (await (await fetch(`${INBOX}/api/v1/message/${latest.ID}`)).json()) as {
        Text: string;
      };
      const code = /\b(\d{6})\b/.exec(message.Text)?.[1];
      if (code) return code;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('No code reached the inbox');
}

describe('the Send SMS hook (part 07)', () => {
  it('delivers the code on WhatsApp from the platform number to the number being proved, once', async () => {
    const user = await newUser();
    const phone = newNumber();
    const before = fake.sent.length;
    const res = await hook({ user: { id: user.id }, sms: { otp: '123456', phone } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({});
    expect(fake.sent.slice(before)).toEqual([
      {
        from: env.WHATSAPP_PLATFORM_PHONE_NUMBER_ID,
        to: phone,
        kind: 'template',
        template: {
          name: 'phone_code',
          language: 'en',
          bodyParams: ['123456'],
          urlButtonSuffix: '123456',
        },
      },
    ]);
  });

  it('an unsigned call, or one signed with another secret, is 401 and sends nothing', async () => {
    const user = await newUser();
    const body = { user: { id: user.id }, sms: { otp: '123456', phone: newNumber() } };
    const before = fake.sent.length;
    const unsigned = await api()
      .post('/api/webhooks/auth-sms')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(body));
    expectError(unsigned, 401, 'UNAUTHORIZED');
    const other = `v1,whsec_${Buffer.from('not-the-hook-secret-at-all-12345').toString('base64')}`;
    expectError(await hook(body, other), 401, 'UNAUTHORIZED');
    expect(fake.sent.length).toBe(before);
  });

  it('sends an admin nothing, nor a number another customer has proved', async () => {
    const admin = await newUser('ADMIN');
    const holder = await newUser();
    const asker = await newUser();
    const phone = newNumber();
    confirmPhone(holder, phone);
    const before = fake.sent.length;
    expectError(
      await hook({ user: { id: admin.id }, sms: { otp: '123456', phone: newNumber() } }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await hook({ user: { id: asker.id }, sms: { otp: '123456', phone } }),
      409,
      'PHONE_TAKEN',
    );
    expect(fake.sent.length).toBe(before);
  });

  // A billed template to a premium number abroad is the costliest send of all (security scan F3).
  it('sends nothing to a number outside PHONE_CODE_COUNTRY_CODES', async () => {
    const user = await newUser();
    const before = fake.sent.length;
    expectError(
      await hook({
        user: { id: user.id },
        sms: { otp: '123456', phone: `44${randomInt(1e9, 9e9)}` },
      }),
      403,
      'FORBIDDEN',
    );
    expect(fake.sent.length).toBe(before);
  });

  // Supabase Auth's own limits left one account free to send all day, to any number (security scan F3, F8).
  it("refuses a code past the day's bound for the account, and sends nothing", async () => {
    const user = await newUser();
    localExec(
      `insert into public.phone_code_sends (user_id, phone_hash, sent_at)
         select '${user.id}', md5(random()::text), now() from generate_series(1, ${env.RATE_LIMIT_PHONE_CODE_USER_MAX})`,
    );
    const before = fake.sent.length;
    const res = await hook({ user: { id: user.id }, sms: { otp: '123456', phone: newNumber() } });
    expectError(res, 429, 'RATE_LIMITED');
    // Its bounds count the last day, so waiting a minute changes nothing.
    expect(res.body.error.message).toContain('tomorrow');
    expect(fake.sent.length).toBe(before);
  });

  // A signed call delivered again (Supabase Auth retrying, or a replay inside the signature window) is the same send.
  it('a call delivered twice under one webhook-id sends one code and counts once', async () => {
    const user = await newUser();
    const body = { user: { id: user.id }, sms: { otp: '123456', phone: newNumber() } };
    const id = `msg_${randomUUID()}`;
    const before = fake.sent.length;
    expect((await hook(body, undefined, id)).status).toBe(200);
    const again = await hook(body, undefined, id);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({});
    expect(fake.sent.length).toBe(before + 1);
    const sends = localSql<{ n: number }>(
      `select count(*)::int as n from public.phone_code_sends where user_id = '${user.id}'`,
    );
    expect(sends[0]?.n).toBe(1);
  });

  // A send Meta refused is no send: the same call delivered again tries once more, and both attempts count.
  it('a call whose send failed is sent when it is delivered again, and both attempts count', async () => {
    const user = await newUser();
    const body = { user: { id: user.id }, sms: { otp: '123456', phone: newNumber() } };
    const id = `msg_${randomUUID()}`;
    const before = fake.sent.length;
    fake.answer = () => new Error('Meta is down');
    try {
      expect((await hook(body, undefined, id)).status).not.toBe(200);
    } finally {
      fake.answer = () => null;
    }
    expect((await hook(body, undefined, id)).status).toBe(200);
    expect(fake.sent.length).toBe(before + 1);
    const sends = localSql<{ n: number }>(
      `select count(*)::int as n from public.phone_code_sends where user_id = '${user.id}'`,
    );
    expect(sends[0]?.n).toBe(2);
  });

  // A send whose answer never came may have reached them: the same call delivered again must not send a second code.
  it('a call whose send outcome is unknown is not sent again when it is delivered again', async () => {
    const user = await newUser();
    const body = { user: { id: user.id }, sms: { otp: '123456', phone: newNumber() } };
    const id = `msg_${randomUUID()}`;
    const before = fake.sent.length;
    fake.answer = () =>
      new IntegrationError('whatsapp', 'send', true, {
        cause: new Error('timed out'),
        unknownOutcome: true,
      });
    try {
      expect((await hook(body, undefined, id)).status).not.toBe(200);
    } finally {
      fake.answer = () => null;
    }
    expect((await hook(body, undefined, id)).status).toBe(200);
    expect(fake.sent.length).toBe(before);
  });

  it('claim_phone_code bounds each account, each number and the day, and forgets sends older than a day', async () => {
    const [a, b] = [await newUser(), await newUser()];
    const phone = newNumber();
    const claim = async (
      user: TestUser,
      number: string,
      bounds: [number, number, number],
      at?: Date,
    ) =>
      (
        await supabaseAdmin
          .rpc('claim_phone_code', {
            p_user_id: user.id,
            p_phone: number,
            p_user_max: bounds[0],
            p_phone_max: bounds[1],
            p_daily_max: bounds[2],
            ...(at ? { p_now: at.toISOString() } : {}),
          })
          .throwOnError()
      ).data;
    const n =
      localSql<{ n: number }>('select count(*)::int as n from public.phone_code_sends')[0]?.n ?? 0;
    expect(await claim(a, phone, [1, 1, n + 10])).toBe('OK');
    expect(await claim(a, newNumber(), [1, 5, n + 10])).toBe('USER');
    expect(await claim(b, phone, [5, 1, n + 10])).toBe('PHONE');
    expect(await claim(b, newNumber(), [5, 5, n + 1])).toBe('SITE');
    // A day on, the account and the number are free again.
    expect(await claim(a, phone, [1, 1, 1000], new Date(Date.now() + 25 * 3_600_000))).toBe('OK');
  });
});

describe('a number Supabase Auth confirmed (part 07)', () => {
  it("becomes the profile's, verified, with one event that holds no number", async () => {
    const user = await newUser();
    const phone = newNumber();
    confirmPhone(user, phone);
    const profile = await profileOf(user);
    expect(profile.phone).toBe(`+${phone}`);
    expect(profile.phone_verified_at).not.toBeNull();
    const { data: events } = await supabaseAdmin
      .from('domain_events')
      .select('payload')
      .eq('aggregate_id', user.id)
      .eq('type', 'account.phone_verified')
      .throwOnError();
    expect(events).toEqual([{ payload: { method: 'whatsapp' } }]);
  });

  it('does not prove a number another customer proved meanwhile (one person, one phone)', async () => {
    const holder = await newUser();
    const user = await newUser();
    const phone = newNumber();
    // The holder proved it by a WhatsApp link, which leaves Supabase Auth's own record alone.
    await supabaseAdmin
      .from('profiles')
      .update({ phone: `+${phone}`, phone_verified_at: new Date().toISOString() })
      .eq('id', holder.id)
      .throwOnError();
    // The confirmation fails, so Supabase Auth's own record rolls back with it: no false "verified".
    expect(() => confirmPhone(user, phone)).toThrow(/PHONE_TAKEN/);
    expect((await profileOf(user)).phone_verified_at).toBeNull();
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(user.id);
    expect(error).toBeNull();
    expect(data.user?.phone_confirmed_at ?? null).toBeNull();
  });

  it('a number changed without a code (PATCH /api/me) takes the old confirmed one out of Supabase Auth', async () => {
    const user = await newUser();
    confirmPhone(user, newNumber());
    expect(
      (await api().patch('/api/me').set(auth(user.token)).send({ phone: '9812345670' })).status,
    ).toBe(200);
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(user.id);
    expect(error).toBeNull();
    // No longer a way in by code.
    expect(data.user?.phone ?? '').toBe('');
  });

  it('a phone change without a code never waits on Supabase Auth confirming a number (no deadlock)', async () => {
    const user = await newUser();
    // A number Supabase Auth confirmed earlier, which the change below takes out.
    confirmPhone(user, newNumber());
    // Another session holds the Auth user for 2 s, as Supabase Auth does while it confirms a number.
    const holder = spawn('psql', [
      LOCAL_DB_URL,
      '-X',
      '-q',
      '-c',
      `begin; select 1 from auth.users where id = '${user.id}' for update; select pg_sleep(2); commit;`,
    ]);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const started = performance.now();
    const res = await api().patch('/api/me').set(auth(user.token)).send({ phone: '9812345671' });
    // Holding the profile while waiting for the Auth user would close a circle with the confirmation.
    expect(performance.now() - started).toBeLessThan(1000);
    expect(res.status).toBe(200);
    await once(holder, 'exit');
  });

  it("leaves an admin's profile alone (an admin never verifies a phone)", async () => {
    const admin = await newUser('ADMIN');
    const before = await profileOf(admin);
    confirmPhone(admin, newNumber());
    expect(await profileOf(admin)).toEqual(before);
  });

  it('everything a squatter set up goes when Google takes the account back (the takeover defense)', async () => {
    const user = await newUser();
    await squat(user);
    // What Supabase Auth writes when Google proves the address (handle_google_identity runs on it).
    localExec(
      `insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
       values ('g-${user.id}', '${user.id}',
         jsonb_build_object('sub', 'g-${user.id}', 'email', '${user.email}', 'email_verified', true),
         'google', now(), now())`,
    );
    expect(waysIn(user)).toEqual({ ...gone, password: false, sessions: 0 });
  });

  // Forgot password proves the inbox as Google does: the squatter's phone, chat, push and factor went on working before
  // (security scan F4, F23), and the factor blocked the owner's new password at aal1 (F26).
  it('a reset code from the inbox takes the account back the same way, and its own session sets the password', async () => {
    const user = await newUser();
    await squat(user);
    const since = Date.now();
    const owner = throwawayClient();
    expect((await owner.auth.resetPasswordForEmail(user.email)).error).toBeNull();
    const proved = await owner.auth.verifyOtp({
      email: user.email,
      token: await emailedCode(user.email, since),
      type: 'recovery',
    });
    expect(proved.error).toBeNull();
    // The squatter's password and sessions are gone; the session the code opened is the only one.
    expect(waysIn(user)).toEqual({ ...gone, password: false, sessions: 1 });
    expect((await owner.auth.updateUser({ password: 'the-owners-own-1' })).error).toBeNull();
    const again = await throwawayClient().auth.signInWithPassword({
      email: user.email,
      password: 'the-owners-own-1',
    });
    expect(again.error).toBeNull();
    // Only the first proof does it: a later reset leaves the owner's own phone alone.
    confirmPhone(user, newNumber());
    const later = Date.now();
    expect((await owner.auth.resetPasswordForEmail(user.email)).error).toBeNull();
    await owner.auth.verifyOtp({
      email: user.email,
      token: await emailedCode(user.email, later),
      type: 'recovery',
    });
    expect(waysIn(user)).toMatchObject({ phone_verified: true });
  });

  // The API's own check names the code it spends: a squatter's wrong code exempts nothing (review of PR 347).
  // /break, 23 December 2026: the squatter's access token, valid for up to an hour, kept working on the API for the
  // minutes the idle check caches "ok": enough to link their chat again or delete the account.
  it("the squatter's token is refused at once after the reclaim, and the owner's own works", async () => {
    const user = await newUser();
    await squat(user);
    // The squatter's session was just used: its "ok" is cached on this process.
    expect((await api().get('/api/auth/me').set(auth(user.token))).status).toBe(200);
    // Tokens carry whole seconds: one issued in the reclaim's own second still passes, by design (the owner's is).
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const since = Date.now();
    const owner = throwawayClient();
    expect((await owner.auth.resetPasswordForEmail(user.email)).error).toBeNull();
    const proved = await owner.auth.verifyOtp({
      email: user.email,
      token: await emailedCode(user.email, since),
      type: 'recovery',
    });
    expect(proved.error).toBeNull();
    expectError(await api().get('/api/auth/me').set(auth(user.token)), 401, 'UNAUTHORIZED');
    expectError(
      await api().post('/api/me/whatsapp/link-code').set(auth(user.token)).send({ storeId }),
      401,
      'UNAUTHORIZED',
    );
    const ownToken = proved.data.session?.access_token ?? '';
    expect((await api().get('/api/auth/me').set(auth(ownToken))).status).toBe(200);
  });

  // Review of PR 348: a token from the reclaim's own second passes the iat check (the owner's must), so a cached "ok"
  // from before the reclaim must not carry the squatter's deleted session through.
  it("a squatter's token from the reclaim's own second is refused once its session is gone", async () => {
    const user = await newUser();
    const { token } = await signInAgain(user);
    const iat = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString())
      .iat as number;
    // Its "ok" is cached before the reclaim; how late in the second that was does not matter (review of PR 348).
    expect((await api().get('/api/auth/me').set(auth(token))).status).toBe(200);
    // What forget_unproved_ways_in leaves: the sessions gone, the stamp in the token's own second. At its start, so
    // the cached check is later than the stamp: a check's time cannot show it saw the sessions gone.
    localExec(
      `delete from auth.sessions where user_id = '${user.id}';
       update public.profiles set sessions_revoked_at = to_timestamp(${iat}) where id = '${user.id}'`,
    );
    expectError(await api().get('/api/auth/me').set(auth(token)), 401, 'UNAUTHORIZED');
  });

  it("a squatter's code check in flight does not spare the owner's reset", async () => {
    const user = await newUser();
    await squat(user);
    await supabaseAdmin
      .rpc('hold_email_code_check', { p_user_id: user.id, p_code: '000000', p_seconds: 60 })
      .throwOnError();
    const since = Date.now();
    const owner = throwawayClient();
    expect((await owner.auth.resetPasswordForEmail(user.email)).error).toBeNull();
    const proved = await owner.auth.verifyOtp({
      email: user.email,
      token: await emailedCode(user.email, since),
      type: 'recovery',
    });
    expect(proved.error).toBeNull();
    expect(waysIn(user)).toEqual({ ...gone, password: false, sessions: 1 });
  });

  // A password change clears recovery_token as a spent code does (review of PR 347): a squatter who asked for a reset
  // and then changed the password while signed in proved no inbox.
  it('a password change with a reset pending proves nothing and clears nothing', async () => {
    const user = await newUser();
    // A proved phone only: a squatter's authenticator would itself make Supabase Auth refuse the change at aal1.
    confirmPhone(user, newNumber());
    await supabaseAdmin
      .from('profiles')
      .update({ email_verified_at: null })
      .eq('id', user.id)
      .throwOnError();
    const squatter = throwawayClient();
    expect(
      (await squatter.auth.signInWithPassword({ email: user.email, password: user.password }))
        .error,
    ).toBeNull();
    expect((await throwawayClient().auth.resetPasswordForEmail(user.email)).error).toBeNull();
    expect((await squatter.auth.updateUser({ password: 'the-squatters-2' })).error).toBeNull();
    expect(waysIn(user)).toMatchObject({ email_verified: false, phone_verified: true });
  });

  it("an admin's authenticator stays when the inbox is first proved", async () => {
    const admin = await newUser('ADMIN');
    await squat(admin);
    localExec(`update auth.users set recovery_token = 'pending' where id = '${admin.id}'`);
    // What Supabase Auth writes when it accepts the emailed code.
    localExec(`update auth.users set recovery_token = '' where id = '${admin.id}'`);
    expect(waysIn(admin)).toMatchObject({ factors: 1, email_verified: true });
  });

  it('PATCH /api/me stores a bare number with +91 and clears the mark', async () => {
    const user = await newUser();
    confirmPhone(user, newNumber());
    const res = await api().patch('/api/me').set(auth(user.token)).send({ phone: '98123 45678' });
    expect(res.status).toBe(200);
    expect(res.body.user.phoneVerified).toBe(false);
    expect(await profileOf(user)).toEqual({ phone: '+919812345678', phone_verified_at: null });
  });
});

const portFree = (port: number) =>
  new Promise<boolean>((resolve) => {
    const probe = createServer()
      .once('error', () => resolve(false))
      .once('listening', () => probe.close(() => resolve(true)))
      .listen(port, '0.0.0.0');
  });

describe('end to end through Supabase Auth (part 07)', () => {
  // supabase/config.toml points the hook at the API on 8000: this file listens there itself, so a local dev server
  // on that port (whose sender is not this file's fake) skips the walk.
  let hookServer: Server | undefined;
  afterAll(async () => {
    const running = hookServer;
    if (running) await new Promise<void>((resolve) => running.close(() => resolve()));
  });

  /** The code the fake delivered to `phone` since `from`, waiting briefly for Supabase Auth's call. */
  async function codeFor(phone: string, from: number): Promise<string> {
    for (let tries = 0; tries < 50; tries++) {
      const sent = fake.sent.slice(from).find((m) => m.to === phone && m.kind === 'template');
      if (sent?.template) return sent.template.bodyParams[0] as string;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('No code reached the fake');
  }

  it('changes the number by a code on WhatsApp, then signs in with it', async (ctx) => {
    if (!(await portFree(8000))) ctx.skip();
    hookServer = createApp().listen(8000, '0.0.0.0');
    await once(hookServer, 'listening');

    const user = await newUser();
    const phone = newNumber();
    const client = throwawayClient();
    const signedIn = await client.auth.signInWithPassword({
      email: user.email,
      password: user.password,
    });
    expect(signedIn.error).toBeNull();

    let from = fake.sent.length;
    const asked = await client.auth.updateUser({ phone });
    expect(asked.error).toBeNull();
    const verified = await client.auth.verifyOtp({
      phone,
      token: await codeFor(phone, from),
      type: 'phone_change',
    });
    expect(verified.error).toBeNull();
    const profile = await profileOf(user);
    expect(profile.phone).toBe(`+${phone}`);
    expect(profile.phone_verified_at).not.toBeNull();

    // A confirmed number is a way in too (the user, 22 December 2026), but never a way to a new account.
    from = fake.sent.length;
    const other = throwawayClient();
    expect((await other.auth.signInWithOtp({ phone })).error).toBeNull();
    const session = await other.auth.verifyOtp({
      phone,
      token: await codeFor(phone, from),
      type: 'sms',
    });
    expect(session.data.user?.id).toBe(user.id);
    const stranger = await throwawayClient().auth.signInWithOtp({ phone: newNumber() });
    expect(stranger.error).not.toBeNull();
  });
});

const setFlagOnce = async (key: string, enabled: boolean) => {
  await supabaseAdmin.from('feature_flags').update({ enabled }).eq('key', key).throwOnError();
  invalidate('feature_flags');
};

// TODO 59 (the user, 28 December 2026): a verified number is the limit on throwaway accounts, so nobody signs up with,
// or switches to, a number another account has verified. An unverified one still may: typing a number proves nothing.
describe('one person, one phone: signing up and changing the number', () => {
  const verify = (user: TestUser, phone: string) =>
    supabaseAdmin
      .from('profiles')
      .update({ phone: `+${phone}`, phone_verified_at: new Date().toISOString() })
      .eq('id', user.id)
      .throwOnError();
  const register = (phone: string, typed = phone.slice(2)) => {
    const email = `test-${randomUUID()}@example.test`;
    return {
      email,
      res: api()
        .post('/api/auth/register')
        .send({ name: 'Phone Tester', email, password: 'validpw1', phone: typed }),
    };
  };

  it('refuses to register with a number another account verified, and creates nothing', async () => {
    const holder = await newUser();
    const phone = newNumber();
    await verify(holder, phone);
    // As typed locally, and with the international prefix (00), which is stored as typed (+0091…).
    for (const typed of [phone.slice(2), `00${phone}`]) {
      const { email, res } = register(phone, typed);
      const answer = await res;
      expectError(answer, 409, 'PHONE_TAKEN');
      expect(answer.body.error.details).toEqual({ field: 'phone' });
      const { data } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .eq('email', email)
        .throwOnError();
      expect(data).toEqual([]);
    }
  });

  it('registers with a number another account only typed (not verified)', async () => {
    const holder = await newUser();
    const phone = newNumber();
    await supabaseAdmin
      .from('profiles')
      .update({ phone: `+${phone}`, phone_verified_at: null })
      .eq('id', holder.id)
      .throwOnError();
    const { email, res } = register(phone);
    try {
      expect((await res).status).toBe(201);
    } finally {
      await deleteAccountByEmail(email);
    }
  });

  it('refuses to change to a number another account verified, and keeps the old one', async () => {
    const holder = await newUser();
    const user = await newUser();
    const phone = newNumber();
    await verify(holder, phone);
    const before = (await profileOf(user)).phone;
    const res = await api()
      .patch('/api/me')
      .set(auth(user.token))
      .send({ phone: phone.slice(2) });
    expectError(res, 409, 'PHONE_TAKEN');
    expect((await profileOf(user)).phone).toBe(before);
    // Its own verified number again is no change, and no refusal.
    const again = await api()
      .patch('/api/me')
      .set(auth(holder.token))
      .send({ phone: phone.slice(2) });
    expect(again.status).toBe(200);
    expect(await profileOf(holder)).toMatchObject({ phone: `+${phone}` });
    expect((await profileOf(holder)).phone_verified_at).not.toBeNull();
  });
});

describe('verify_phone_to_order (part 08)', () => {
  it('does not ask an admin still owed a second factor, who counts as a customer meanwhile', async () => {
    const admin = await newUser('ADMIN');
    await setFlagOnce('verify_phone_to_order', true);
    const asCustomer = {
      id: admin.id,
      role: 'CUSTOMER' as const,
      memberships: [],
      ownedBrandIds: [],
    };
    await expect(
      requireVerifiedToOrder({ ...asCustomer, adminMfaPending: true }, storeId),
    ).resolves.toBeUndefined();
    await expect(requireVerifiedToOrder(asCustomer, storeId)).rejects.toMatchObject({
      code: 'VERIFICATION_REQUIRED',
    });
  });

  it('a retry of a checkout whose order kept a bare number is still a replay', async () => {
    const idempotencyKey = randomUUID();
    const first = await placeOrder(customer2, { customerPhone: '9123456780', idempotencyKey });
    expect(first.status).toBe(201);
    // An order placed before numbers kept their country code.
    localExec(
      `update public.orders set customer_phone = '9123456780' where id = '${first.body.order.id as string}'`,
    );
    const again = await placeOrder(customer2, { customerPhone: '9123456780', idempotencyKey });
    expect(again.status).toBe(201);
    expect(again.body.order.id).toBe(first.body.order.id);
    // A whole international number saved without its +, retried with it.
    const key = randomUUID();
    const placed = await placeOrder(customer2, {
      customerPhone: '+447700900123',
      idempotencyKey: key,
    });
    localExec(
      `update public.orders set customer_phone = '447700900123' where id = '${placed.body.order.id as string}'`,
    );
    const retried = await placeOrder(customer2, {
      customerPhone: '+447700900123',
      idempotencyKey: key,
    });
    expect(retried.body.order.id).toBe(placed.body.order.id);
  });

  const setFlag = async (key: string, enabled: boolean) => {
    await supabaseAdmin.from('feature_flags').update({ enabled }).eq('key', key).throwOnError();
    invalidate('feature_flags');
  };
  const unverify = (user: TestUser) =>
    supabaseAdmin
      .from('profiles')
      .update({ email_verified_at: null, phone_verified_at: null })
      .eq('id', user.id)
      .throwOnError();
  afterEach(async () => {
    await setFlag('verify_phone_to_order', false);
    await setFlag('verify_email_to_order', false);
  });

  it('refuses an unproved number with details.phone, and takes the proved one only', async () => {
    await setFlag('verify_phone_to_order', true);
    await unverify(customer1);
    const refused = await placeOrder(customer1);
    expectError(refused, 403, 'VERIFICATION_REQUIRED');
    expect(refused.body.error.details).toEqual({ kind: 'verification', email: false, phone: true });

    const phone = newNumber();
    confirmPhone(customer1, phone);
    expect((await placeOrder(customer1, { customerPhone: `+${phone}` })).status).toBe(201);
    // The same number without its + is the proved one; another number is not.
    expect((await placeOrder(customer1, { customerPhone: phone })).status).toBe(201);
    expectError(
      await placeOrder(customer1, { customerPhone: '9123456780' }),
      403,
      'VERIFICATION_REQUIRED',
    );
  });

  it('names both when the email and the number are missing', async () => {
    await setFlag('verify_phone_to_order', true);
    await setFlag('verify_email_to_order', true);
    await unverify(customer2);
    const refused = await placeOrder(customer2);
    expect(refused.body.error.details).toEqual({ kind: 'verification', email: true, phone: true });
  });

  it('does not ask an admin, even with a number a customer has proved', async () => {
    await setFlag('verify_phone_to_order', true);
    const holder = await newUser();
    const phone = newNumber();
    confirmPhone(holder, phone);
    const admin = await newUser('ADMIN');
    await supabaseAdmin
      .from('profiles')
      .update({ phone: `+${phone}` })
      .eq('id', admin.id)
      .throwOnError();
    // Past the gate: a stale policy is checked after it, so no order is left behind (the ledger keeps orders forever).
    const res = await api()
      .post('/api/checkout')
      .set(auth(admin.token))
      .send({
        ...orderBody({ customerPhone: `+${phone}` }),
        idempotencyKey: randomUUID(),
        policyVersion: 999_999,
      });
    expectError(res, 409, 'POLICY_CHANGED');
  });
});
