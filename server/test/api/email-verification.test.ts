import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createTestUser,
  deleteTestUser,
  expectError,
  localExec,
  localSql,
  testAuthMatrix,
  throwawayClient,
  type TestUser,
} from '../setup/helpers';
import { randomUUID } from 'node:crypto';
import {
  auth,
  customer1,
  customer2,
  menuItem,
  placeOrder,
  storeId,
  useOrdersFixture,
} from '../setup/orders';

// P15 parts 03, 04, 05 (the takeover defense) and 06. Codes come from auth.admin.generateLink, so no mail is sent
// (the local stack allows two an hour).
useOrdersFixture();

const extra: TestUser[] = [];
afterAll(async () => {
  await Promise.all(extra.map((user) => deleteTestUser(user)));
});

/** A fresh emailed code for the address, as Supabase Auth would mail it (generateLink sends nothing). */
async function emailCode(email: string): Promise<string> {
  const { data, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email });
  if (error) throw error;
  return data.properties.email_otp;
}

/** A session opened by an emailed code: its token's amr says `otp`, as a phone code's does. */
async function otpToken(email: string): Promise<string> {
  const verified = await throwawayClient().auth.verifyOtp({
    email,
    token: await emailCode(email),
    type: 'email',
  });
  if (verified.error || !verified.data.session) throw verified.error ?? new Error('No session');
  return verified.data.session.access_token;
}

const markVerified = (token: string, code?: string) =>
  api()
    .post('/api/me/email/verified')
    .set(auth(token))
    .send(code === undefined ? {} : { code });

async function verifiedAt(user: TestUser): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('email_verified_at')
    .eq('id', user.id)
    .single()
    .throwOnError();
  return data.email_verified_at;
}

async function events(user: TestUser, type: string) {
  const { data } = await supabaseAdmin
    .from('domain_events')
    .select('type, payload')
    .eq('aggregate_id', user.id)
    .eq('type', type)
    .throwOnError();
  return data;
}

/** What Supabase Auth writes when Google signs in: the identity row (the trigger under test runs on it). */
function addGoogleIdentity(user: TestUser, email = user.email, verified = true): void {
  localExec(
    `insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
     values ('g-${user.id}', '${user.id}',
       jsonb_build_object('sub', 'g-${user.id}', 'email', '${email}', 'email_verified', ${verified}),
       'google', now(), now())`,
  );
}

const unverify = (user: TestUser) =>
  supabaseAdmin
    .from('profiles')
    .update({ email_verified_at: null })
    .eq('id', user.id)
    .throwOnError();

testAuthMatrix('POST /api/me/email/verified', (http) => http.post('/api/me/email/verified'));

describe('POST /api/me/email/verified', () => {
  it('takes only the emailed code: none is 400, a wrong one is CODE_INVALID', async () => {
    const user = await createTestUser();
    extra.push(user);
    expectError(await markVerified(user.token), 400, 'VALIDATION_ERROR');
    expectError(await markVerified(user.token, '000000'), 400, 'CODE_INVALID');
    expect(await verifiedAt(user)).toBeNull();
  });

  // Since the security scan (F4, 23 December 2026) the database records it: Supabase Auth spending the emailed code is
  // the proof (handle_inbox_code_proved). The API still trusts no token's amr (a phone code's looks the same).
  it('a sign-in by an emailed code proves the inbox, and a wrong code after it changes nothing', async () => {
    const user = await createTestUser();
    extra.push(user);
    const token = await otpToken(user.email);
    expect(await verifiedAt(user)).not.toBeNull();
    expect(await events(user, 'account.email_verified')).toEqual([
      { type: 'account.email_verified', payload: { method: 'otp' } },
    ]);
    expect((await markVerified(token, '000000')).status).toBe(200);
  });

  // The API spends the code with Supabase Auth too: its own check must not look like a takeover reclaim, which would
  // clear this person's password and end their sessions.
  it("the API's own code check keeps the account's password, phone and sessions", async () => {
    const user = await createTestUser();
    extra.push(user);
    const code = await emailCode(user.email);
    expect((await markVerified(user.token, code)).status).toBe(200);
    const [row] = localSql<{ password: boolean; sessions: number }>(
      `select (select encrypted_password is not null from auth.users where id = '${user.id}') as password,
              (select count(*)::int from auth.sessions where user_id = '${user.id}') as sessions`,
    );
    expect(row).toMatchObject({ password: true });
    expect(row?.sessions).toBeGreaterThan(0);
  });

  it('marks the email verified after an emailed code, once', async () => {
    const user = await createTestUser();
    extra.push(user);
    const code = await emailCode(user.email);

    const first = await markVerified(user.token, code);
    expect(first.status).toBe(200);
    expect(first.body.user.emailVerified).toBe(true);
    expect(await verifiedAt(user)).not.toBeNull();
    expect(await events(user, 'account.email_verified')).toEqual([
      { type: 'account.email_verified', payload: { method: 'otp' } },
    ]);

    // A repeat is 200 and emits nothing.
    const again = await markVerified(user.token, code);
    expect(again.status).toBe(200);
    expect(await events(user, 'account.email_verified')).toHaveLength(1);
  });

  it("refuses a code for an address that is no longer the profile's", async () => {
    const user = await createTestUser();
    extra.push(user);
    const code = await emailCode(user.email);
    await supabaseAdmin
      .from('profiles')
      .update({ email: `other-${user.email}` })
      .eq('id', user.id)
      .throwOnError();
    expectError(await markVerified(user.token, code), 400, 'CODE_INVALID');
    expect(await verifiedAt(user)).toBeNull();
  });

  it('refuses a proof whose address changed before it was recorded', async () => {
    const user = await createTestUser();
    extra.push(user);
    const code = await emailCode(user.email);
    const realRpc = supabaseAdmin.rpc.bind(supabaseAdmin);
    // The address moves between the proof check and the write: the write finds nothing to verify.
    vi.spyOn(supabaseAdmin, 'rpc').mockImplementation(((fn: string, args: object) =>
      fn !== 'mark_email_verified'
        ? realRpc(fn as never, args as never)
        : {
            throwOnError: async () => {
              await supabaseAdmin
                .from('profiles')
                .update({ email: `moved-${user.email}` })
                .eq('id', user.id)
                .throwOnError();
              return realRpc(fn as never, args as never).throwOnError();
            },
          }) as never);
    expectError(await markVerified(user.token, code), 400, 'EMAIL_PROOF_INVALID');
    vi.restoreAllMocks();
    expect(await verifiedAt(user)).toBeNull();
  });

  it("a second account's proof never verifies the first", async () => {
    const [first, second] = [await createTestUser(), await createTestUser()];
    extra.push(first, second);
    // The second's code, sent by the first, is checked against the first's address: it proves nothing.
    expectError(
      await markVerified(first.token, await emailCode(second.email)),
      400,
      'CODE_INVALID',
    );
    expect((await markVerified(second.token, await emailCode(second.email))).status).toBe(200);
    expect(await verifiedAt(first)).toBeNull();
    expect(await verifiedAt(second)).not.toBeNull();
  });
});

describe('Google proving the address (part 05)', () => {
  it('on a never-verified password account: clears the password, ends every session, verifies', async () => {
    const user = await createTestUser();
    extra.push(user);
    const other = await throwawayClient().auth.signInWithPassword({
      email: user.email,
      password: user.password,
    });
    if (other.error) throw other.error;

    addGoogleIdentity(user);

    expect(await verifiedAt(user)).not.toBeNull();
    const old = await throwawayClient().auth.signInWithPassword({
      email: user.email,
      password: user.password,
    });
    expect(old.error?.code).toBe('invalid_credentials');
    const refreshed = await throwawayClient().auth.refreshSession({
      refresh_token: other.data.session.refresh_token,
    });
    expect(refreshed.error).not.toBeNull();
    expect(await events(user, 'account.secured')).toHaveLength(1);
    expect(await events(user, 'account.email_verified')).toEqual([
      { type: 'account.email_verified', payload: { method: 'google' } },
    ]);
  });

  it('leaves an account already verified alone', async () => {
    const user = await createTestUser();
    extra.push(user);
    await supabaseAdmin
      .from('profiles')
      .update({ email_verified_at: new Date().toISOString() })
      .eq('id', user.id)
      .throwOnError();
    addGoogleIdentity(user);
    const login = await throwawayClient().auth.signInWithPassword({
      email: user.email,
      password: user.password,
    });
    expect(login.error).toBeNull();
    expect(await events(user, 'account.secured')).toHaveLength(0);
  });

  it("proves nothing when Google has not verified the address, or it is not the profile's", async () => {
    const [unverified, other] = [await createTestUser(), await createTestUser()];
    extra.push(unverified, other);
    addGoogleIdentity(unverified, unverified.email, false);
    addGoogleIdentity(other, `someone-else-${other.email}`);
    expect(await verifiedAt(unverified)).toBeNull();
    expect(await verifiedAt(other)).toBeNull();
    for (const user of [unverified, other]) {
      const login = await throwawayClient().auth.signInWithPassword({
        email: user.email,
        password: user.password,
      });
      expect(login.error).toBeNull();
    }
  });
});

describe('changing the email (part 04)', () => {
  it('moves the profile to the new address, verified, with one event and no address kept', async () => {
    const user = await createTestUser();
    extra.push(user);
    const newEmail = `new-${user.email}`;
    const { data, error } = await supabaseAdmin.auth.admin.generateLink({
      type: 'email_change_new',
      email: user.email,
      newEmail,
    });
    if (error) throw error;
    const client = throwawayClient();
    await client.auth.signInWithPassword({ email: user.email, password: user.password });
    const verified = await client.auth.verifyOtp({
      email: newEmail,
      token: data.properties.email_otp,
      type: 'email_change',
    });
    expect(verified.error).toBeNull();

    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('email, email_verified_at')
      .eq('id', user.id)
      .single()
      .throwOnError();
    expect(profile.email).toBe(newEmail);
    expect(profile.email_verified_at).not.toBeNull();
    expect(await events(user, 'account.email_changed')).toEqual([
      { type: 'account.email_changed', payload: {} },
    ]);
    const { data: audit } = await supabaseAdmin
      .from('audit_log')
      .select('changes')
      .eq('entity_id', user.id)
      .throwOnError();
    expect(JSON.stringify(audit)).not.toContain('@');
  });
});

describe('an address set without the codes (part 04)', () => {
  it('moves the profile but leaves it unverified', async () => {
    const user = await createTestUser();
    extra.push(user);
    await supabaseAdmin
      .from('profiles')
      .update({ email_verified_at: new Date().toISOString() })
      .eq('id', user.id)
      .throwOnError();
    const newEmail = `direct-${user.email}`;
    const { error } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
      email: newEmail,
      email_confirm: true,
    });
    if (error) throw error;
    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('email, email_verified_at')
      .eq('id', user.id)
      .single()
      .throwOnError();
    expect(profile.email).toBe(newEmail);
    expect(profile.email_verified_at).toBeNull();
  });
});

describe('verify_email_to_order (part 06)', () => {
  const setFlag = async (enabled: boolean) => {
    await supabaseAdmin
      .from('feature_flags')
      .update({ enabled, rules: enabled ? { storeIds: [storeId] } : {} })
      .eq('key', 'verify_email_to_order')
      .throwOnError();
    invalidate('feature_flags');
  };
  afterEach(() => setFlag(false));

  it('orders as before while the flag is off', async () => {
    await unverify(customer1);
    expect((await placeOrder(customer1)).status).toBe(201);
  });

  it('refuses an unverified account with what is missing, and takes it once verified', async () => {
    await setFlag(true);
    await unverify(customer2);
    const refused = await placeOrder(customer2);
    expectError(refused, 403, 'VERIFICATION_REQUIRED');
    expect(refused.body.error.details).toEqual({ kind: 'verification', email: true, phone: false });

    expect((await markVerified(customer2.token, await emailCode(customer2.email))).status).toBe(
      200,
    );
    expect((await placeOrder(customer2)).status).toBe(201);
  });

  it('refuses the paid checkout the same way', async () => {
    await setFlag(true);
    await unverify(customer1);
    const refused = await api()
      .post('/api/checkout')
      .set(auth(customer1.token))
      .send({
        storeId,
        customerPhone: '9123456780',
        items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 1 }],
        idempotencyKey: randomUUID(),
        policyVersion: 0,
      });
    expectError(refused, 403, 'VERIFICATION_REQUIRED');
  });
});

describe('the before_user_created hook (part 05)', () => {
  // Sign-up is open for Google; the hook refuses every other provider. Raises (and so fails the test) on a wrong answer.
  it('lets Google make an account and refuses email, phone and a missing provider', () => {
    const answer = (provider: string | null) =>
      `public.hook_before_user_created(jsonb_build_object('user', jsonb_build_object('app_metadata', jsonb_build_object('provider', ${provider === null ? 'null' : `'${provider}'`}))))`;
    localExec(`do $$ begin
      if ${answer('google')} <> '{}'::jsonb then raise exception 'google refused'; end if;
      if (${answer('email')}) -> 'error' ->> 'http_code' is distinct from '403' then raise exception 'email allowed'; end if;
      if (${answer('phone')}) -> 'error' ->> 'http_code' is distinct from '403' then raise exception 'phone allowed'; end if;
      if (${answer(null)}) -> 'error' ->> 'http_code' is distinct from '403' then raise exception 'no provider allowed'; end if;
    end $$`);
  });
});
