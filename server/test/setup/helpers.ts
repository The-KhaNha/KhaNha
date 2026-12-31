import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OrderStatus, Role, StoreRole } from '../../src/types/enums';
import { resetSiteSettings as resetSiteSettingsRow, seedDemo } from '../../scripts/seed';
import { invalidate } from '../../src/utils/cache';
import { env } from '../../src/utils/env';
import { supabaseAdmin } from '../../src/utils/supabase';
import { resolveTestTarget } from './target';
import { api } from './api';
import { sqlStatement } from './sqlStatement';

export interface TestUser {
  id: string;
  email: string;
  password: string;
  /** A real access token, sent as `Authorization: Bearer <token>`. */
  token: string;
}

/** Creates a confirmed user with `role` and signs it in. Pair with `deleteTestUser` in afterAll. */
export async function createTestUser(role: Role = 'CUSTOMER'): Promise<TestUser> {
  const email = `test-${randomUUID()}@example.test`;
  const password = `pw-${randomUUID()}`;
  const { data, error } = await supabaseAdmin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { name: 'Test User', phone: '9999999999' },
  });
  if (error) throw error;

  // The profile trigger makes a CUSTOMER and STAFF is a membership role only, so 'STAFF' means: staff of the oldest
  // store (the profile stays CUSTOMER).
  if (role === 'ADMIN') {
    await supabaseAdmin.from('profiles').update({ role }).eq('id', data.user.id).throwOnError();
  }
  if (role === 'STAFF') {
    await supabaseAdmin
      .from('store_memberships')
      .insert({ user_id: data.user.id, store_id: await oldestStoreId(), role: 'STAFF' })
      .throwOnError();
  }

  const { data: session, error: signInError } = await throwawayClient().auth.signInWithPassword({
    email,
    password,
  });
  if (signInError) throw signInError;

  return { id: data.user.id, email, password, token: session.session.access_token };
}

/** A new account that works at `storeId` as `role`; its profile stays CUSTOMER (store roles are memberships). */
export async function createStoreMember(storeId: string, role: StoreRole): Promise<TestUser> {
  const user = await createTestUser();
  await supabaseAdmin
    .from('store_memberships')
    .insert({ user_id: user.id, store_id: storeId, role })
    .throwOnError();
  return user;
}

/** A new account that owns `brandId`, replacing its owner: use it on a brand the test created. */
export async function createBrandOwner(brandId: string): Promise<TestUser> {
  const user = await createTestUser();
  await supabaseAdmin.from('brands').update({ owner_id: user.id }).eq('id', brandId).throwOnError();
  return user;
}

/** A client that never holds a session past its call, so the shared admin client stays signed out. */
export function throwawayClient() {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Signs `user` in once more: a new auth session (its own `session_id` claim) and refresh token. */
export async function signInAgain(
  user: TestUser,
): Promise<{ token: string; refresh: string; sessionId: string }> {
  const { data, error } = await throwawayClient().auth.signInWithPassword({
    email: user.email,
    password: user.password,
  });
  if (error) throw error;
  const token = data.session.access_token;
  const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as {
    session_id: string;
  };
  return { token, refresh: data.session.refresh_token, sessionId: claims.session_id };
}

/** The 6-digit TOTP code for a base32 secret at `now` (RFC 6238: SHA-1, 30 s steps), as an authenticator app shows. */
export function totpCode(secret: string, now = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of secret.replace(/=+$/, '').toUpperCase())
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)?.map((byte) => parseInt(byte, 2)) ?? []);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0xf;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/**
 * Signs `user` in, enrols a TOTP factor and verifies a code: an access token at `aal2`, as an admin's is after the
 * authenticator step (P7.4a PR 04). Returns that token and the factor's secret.
 */
export async function signInWithSecondFactor(
  user: TestUser,
): Promise<{ token: string; secret: string }> {
  const client = throwawayClient();
  const { error } = await client.auth.signInWithPassword({
    email: user.email,
    password: user.password,
  });
  if (error) throw error;
  const { data: factor, error: enrollError } = await client.auth.mfa.enroll({ factorType: 'totp' });
  if (enrollError) throw enrollError;
  const { error: verifyError } = await client.auth.mfa.challengeAndVerify({
    factorId: factor.id,
    code: totpCode(factor.totp.secret),
  });
  if (verifyError) throw verifyError;
  const { data } = await client.auth.getSession();
  if (!data.session) throw new Error('No session after the second factor');
  return { token: data.session.access_token, secret: factor.totp.secret };
}

export async function deleteTestUser(user: TestUser | undefined): Promise<void> {
  if (!user) return;
  const { error } = await supabaseAdmin.auth.admin.deleteUser(user.id); // cascades to the profile
  if (error) throw error;
}

/**
 * Wipes orders and restores the demo store, menu and accounts (`pnpm run seed`), in-process: a `tsx` process per call
 * cost a few seconds, about 65 times a run. Local only.
 */
export async function resetDemoData(): Promise<void> {
  if (resolveTestTarget() !== 'local') throw new Error('resetDemoData is destructive: local only.');
  await seedDemo();
  await liftPendingCheckoutCap();
  // The seed rewrote the menu behind the API's back; drop the in-process read cache (utils/cache.ts).
  invalidate();
}

/** site_settings back to the seeded defaults, for a suite that changes nothing else (a full seed costs seconds). */
export async function resetSiteSettings(): Promise<void> {
  if (resolveTestTarget() !== 'local')
    throw new Error('resetSiteSettings is destructive: local only.');
  await resetSiteSettingsRow();
  await liftPendingCheckoutCap();
  invalidate('site_settings');
}

/**
 * The suites' fixture customers leave many unpaid checkouts alive (a hold lasts ten minutes), far past the real cap of
 * unpaid checkouts per customer (max_pending_checkouts, security scan F6). The local test database lifts it to the most
 * the setting allows; checkout-holds.test.ts lowers it to test the cap itself. Never on staging.
 */
export const TEST_PENDING_CHECKOUT_CAP = 50;
export async function liftPendingCheckoutCap(): Promise<void> {
  if (resolveTestTarget() !== 'local') return;
  await supabaseAdmin
    .from('site_settings')
    .update({ max_pending_checkouts: TEST_PENDING_CHECKOUT_CAP })
    .eq('id', true)
    .throwOnError();
}

/**
 * The oldest store: where `createTestUser('STAFF')` works and what tests order from by default. A test that orders
 * "an item" must pick it from this store, or the API refuses it as another store's.
 */
export async function oldestStoreId(): Promise<string> {
  const { data } = await supabaseAdmin
    .from('stores')
    .select('id')
    // A brand template (P3.1) is never orderable, so it is never "the" store.
    .eq('is_template', false)
    .order('created_at')
    .order('id')
    .limit(1)
    .single()
    .throwOnError();
  return data.id;
}

// psql straight at the local database: `supabase db query` costs a CLI process (~1.1 s) per call, and the suites make
// over a hundred of them. The port is the CLI's own (supabase/config.toml [db]); the local password is fixed.
const LOCAL_DB_PORT = /\[db\][^[]*?\nport = (\d+)/.exec(
  readFileSync(join(__dirname, '../../supabase/config.toml'), 'utf8'),
)?.[1];
if (!LOCAL_DB_PORT) throw new Error('supabase/config.toml has no [db] port');
export const LOCAL_DB_URL = `postgresql://postgres:postgres@127.0.0.1:${LOCAL_DB_PORT}/postgres`;

/** Runs SQL through psql; a database error is thrown with the database's own message (psql prints it on stderr). */
function psql(sql: string): string {
  if (resolveTestTarget() !== 'local')
    throw new Error('localSql reaches past the API: local only.');
  try {
    return execFileSync(
      'psql',
      [LOCAL_DB_URL, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? '');
    throw new Error(stderr.trim() || String(error), { cause: error });
  }
}

/**
 * Runs one SQL statement on the local database as `postgres`, for what the API cannot reach: pgmq, `cron.job`, the
 * catalogs. A query (or a write with `returning`) gives its rows as JSON values; any other statement (`truncate`)
 * gives none. One statement only: several would hide all but one result. Local only.
 */
export function localSql<Row>(sql: string): Row[] {
  const { body, returnsRows } = sqlStatement(sql);
  if (!returnsRows) {
    psql(body);
    return [];
  }
  // The newlines keep a trailing `--` comment from swallowing the closing parenthesis.
  const out = psql(`with t as (\n${body}\n) select coalesce(json_agg(t), '[]'::json) from t`);
  // Anything but a JSON array throws: an empty fallback once let the lockdown test pass without checking anything.
  const rows = JSON.parse(out) as unknown;
  if (!Array.isArray(rows)) throw new Error(`localSql: not a row list: ${out.slice(0, 200)}`);
  return rows as Row[];
}

/** Runs statements that return no rows (a `do` block, a transaction) on the local database as `postgres`. Local only. */
export function localExec(sql: string): void {
  psql(sql);
}

/**
 * Deletes orders a test made, with what points at them since P5: their ledger postings, refunds and payment. `column`
 * picks the orders: by id, by store or by customer. The service role may only read payments and refunds, and the
 * ledger is append-only, so the delete runs through `localExec` with the ledger's guards off for the one transaction,
 * as reset_demo_orders does. That costs a CLI process per call, and most suites' teardown (deleteTestStores) has no
 * order at all: the Data API checks first, and nothing runs when nothing matches. Local only when an order is found.
 */
export async function deleteOrders(
  column: 'id' | 'store_id' | 'user_id',
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  if (!ids.every((id) => /^[0-9a-f-]{36}$/i.test(id)))
    throw new Error('deleteOrders takes uuids only.');
  const { count } = await supabaseAdmin
    .from('orders')
    .select('id', { count: 'exact', head: true })
    .in(column, ids)
    .throwOnError();
  if (!count) return;
  const orders = `(select id from public.orders where ${column} in (${ids.map((id) => `'${id}'`).join(', ')}))`;
  localExec(`do $$ begin
    alter table public.ledger_entries disable trigger ledger_entries_no_change;
    alter table public.ledger_transactions disable trigger ledger_transactions_no_change;
    delete from public.ledger_entries
     where transaction_id in (select id from public.ledger_transactions where order_id in ${orders});
    delete from public.ledger_transactions where order_id in ${orders};
    alter table public.ledger_entries enable trigger ledger_entries_no_change;
    alter table public.ledger_transactions enable trigger ledger_transactions_no_change;
    delete from public.refunds where order_id in ${orders};
    delete from public.payments where order_id in ${orders};
    -- A review points at its order (P7.5); its thumbs cascade.
    delete from public.store_reviews where order_id in ${orders};
    delete from public.orders where id in ${orders};
  end $$`);
}

/** Deletes an account created through `POST /api/auth/register` (not `createTestUser`), by email. */
export async function deleteAccountByEmail(email: string): Promise<void> {
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .eq('email', email.toLowerCase())
    .maybeSingle()
    .throwOnError();
  if (profile) await supabaseAdmin.auth.admin.deleteUser(profile.id); // cascades to the profile
}

function base64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/**
 * A syntactically well-formed JWT (three base64url segments) that local Supabase never signed:
 * passes format checks but fails signature verification against the project's JWKS, so it behaves
 * like a token from another project or an expired/tampered one.
 */
export function foreignJwt(): string {
  const header = base64url({ alg: 'HS256', typ: 'JWT' });
  const payload = base64url({
    sub: randomUUID(),
    aud: 'authenticated',
    role: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  const signature = randomBytes(32).toString('base64url');
  return `${header}.${payload}.${signature}`;
}

/**
 * Asserts a failed API response: the status, the stable error envelope and its code, and no leaked internals.
 * A bare status check is not enough: the catch-all 404 (`notFoundHandler`) answers `NOT_FOUND` for a deleted or
 * renamed route, so a 404 must also prove the route was reached and refused the resource ("No route matches" is
 * the catch-all's message).
 */
export function expectError(
  res: { status: number; body: unknown },
  status: number,
  code: string,
): void {
  expect(res.status).toBe(status);
  const { details, ...rest } = (res.body as { error?: Record<string, unknown> }).error ?? {};
  expect({ error: rest }).toEqual({ error: { code, message: expect.any(String) } });
  if (details !== undefined) expect(typeof details).toBe('object');
  const text = JSON.stringify(res.body);
  expect(text).not.toMatch(
    /\bat .+:\d+:\d+|node_modules|\bselect\b.+\bfrom\b|syntax error|PGRST|stack/i,
  );
  if (status === 404)
    expect((res.body as { error: { message: string } }).error.message).not.toMatch(
      /^No route matches/,
    );
}

/**
 * The shared 401 `UNAUTHORIZED` matrix (check 1) for one protected route: no header, a malformed
 * scheme, a well-formed-but-unsigned JWT, and a valid token whose user was deleted.
 */
export function testAuthMatrix(
  routeLabel: string,
  makeRequest: (http: ReturnType<typeof api>) => request.Test,
): void {
  describe(`${routeLabel} — auth`, () => {
    it.each([
      ['no Authorization header', undefined],
      ['a malformed scheme ("Token x")', 'Token x'],
      ['"Bearer" with nothing after it', 'Bearer'],
      ['"Bearer garbage"', 'Bearer garbage'],
    ])('%s → 401 UNAUTHORIZED', async (_label, header) => {
      const req = makeRequest(api());
      const res = await (header !== undefined ? req.set('Authorization', header) : req);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: { code: 'UNAUTHORIZED', message: expect.any(String) } });
    });

    it('a well-formed JWT local Supabase did not sign → 401 UNAUTHORIZED', async () => {
      const res = await makeRequest(api()).set('Authorization', `Bearer ${foreignJwt()}`);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: { code: 'UNAUTHORIZED', message: expect.any(String) } });
    });

    it('a valid token whose user was deleted → 401 UNAUTHORIZED', async () => {
      const user = await createTestUser();
      await deleteTestUser(user);
      const res = await makeRequest(api()).set('Authorization', `Bearer ${user.token}`);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: { code: 'UNAUTHORIZED', message: expect.any(String) } });
    });
  });
}

/**
 * Removes what a test made on its own stores: their events and orders, the users (with their orders at any store),
 * the stores' menus, then the stores and brands. Nothing cascades from a store to its orders or events.
 */
export async function deleteTestStores(
  storeIds: string[],
  brandIds: string[],
  users: TestUser[],
): Promise<void> {
  await supabaseAdmin.from('domain_events').delete().in('store_id', storeIds).throwOnError();
  const userIds = users.map((user) => user.id);
  // Complaints point at orders: they go first.
  await supabaseAdmin.from('complaints').delete().in('store_id', storeIds).throwOnError();
  await supabaseAdmin.from('complaints').delete().in('user_id', userIds).throwOnError();
  await deleteOrders('store_id', storeIds);
  await deleteOrders('user_id', userIds);
  await supabaseAdmin.from('stock_movements').delete().in('store_id', storeIds).throwOnError();
  await supabaseAdmin.from('media_uploads').delete().in('store_id', storeIds).throwOnError();
  // After the orders and movements: both point at the items. Nothing cascades from a store to its menu.
  await supabaseAdmin.from('menu_items').delete().in('store_id', storeIds).throwOnError();
  // A branch's groups are copied with its items (copy_template_modifiers); options and links cascade.
  await supabaseAdmin.from('modifier_groups').delete().in('store_id', storeIds).throwOnError();
  await Promise.all(users.map((user) => deleteTestUser(user)));
  // A settled order (P5 PR 18) or a kept fee made the store's VENDOR_PAYABLE; its entries went with the orders, and
  // the account is as append-only as they are.
  if (storeIds.length > 0 && storeIds.every((id) => /^[0-9a-f-]{36}$/i.test(id)))
    localExec(`do $$ begin
      alter table public.ledger_accounts disable trigger ledger_accounts_no_change;
      delete from public.ledger_accounts where store_id in (${storeIds.map((id) => `'${id}'`).join(', ')});
      alter table public.ledger_accounts enable trigger ledger_accounts_no_change;
    end $$`);
  await supabaseAdmin.from('stores').delete().in('id', storeIds).throwOnError();
  await supabaseAdmin.from('brands').delete().in('id', brandIds).throwOnError();
  invalidate();
}

// The board's commands (P6.4): since P6 PR 5 the only way an order moves through the API.
const COMMAND_FOR: Partial<Record<OrderStatus, string>> = {
  // Acceptance (P5.5): accept leads to PLACED, reject (with a reason) to REJECTED.
  PLACED: 'accept',
  REJECTED: 'reject',
  PREPARING: 'start',
  READY: 'ready',
  CANCELLED: 'cancel',
  COLLECTED: 'collect',
};
/** The statuses a command moves an order to. */
export const MOVE_TARGETS = Object.keys(COMMAND_FOR) as OrderStatus[];

/** Moves an order to `status` the way the board does; COLLECTED is a hand-over checked by name (MANUAL). */
export function moveOrder(
  http: ReturnType<typeof api>,
  storeId: string,
  orderId: string,
  status: OrderStatus,
): request.Test {
  const command = COMMAND_FOR[status];
  if (!command) throw new Error(`No command moves an order to ${status}.`);
  const req = http.post(`/api/stores/${storeId}/orders/${orderId}/${command}`);
  if (status === 'COLLECTED') return req.send({ method: 'MANUAL' });
  return status === 'REJECTED' ? req.send({ reason: 'OTHER' }) : req;
}

/**
 * The tenant matrix every store route runs (P2.3), on two stores of two brands it makes itself. `send` calls the route
 * for `storeId`, addressing `resourceId`; `resource(storeId)` makes one of the route's resources there (omit it for a
 * route that addresses none, such as a list). Staff of store A on store B's route → 403; A's staff reaching B's
 * resource through A's route → 404; the other brand's owner → 403; a customer → 403; anonymous → 401; and A's staff
 * on A's own resource get through, so the refusals are not vacuous.
 */
export function testStoreIsolation(
  label: string,
  send: (http: ReturnType<typeof api>, storeId: string, resourceId: string) => request.Test,
  resource?: (storeId: string) => Promise<string>,
  // The role of store A's member: STAFF, or MANAGER for a route a staff member may not call.
  memberRole: StoreRole = 'STAFF',
): void {
  describe(`${label} — store isolation`, () => {
    const tag = randomUUID().slice(0, 8);
    const brandIds: string[] = [];
    const users: TestUser[] = [];
    const store = { a: '', b: '' };
    const resourceOf = { a: '', b: '' };
    let staffA: TestUser;
    let ownerB: TestUser;
    let customer: TestUser;

    beforeAll(async () => {
      const { data: brands } = await supabaseAdmin
        .from('brands')
        .insert(
          ['a', 'b'].map((key) => ({
            name: `Iso ${key}`,
            slug: `iso-${key}-${tag}`,
            status: 'ACTIVE' as const,
          })),
        )
        .select('id, slug')
        .throwOnError();
      brandIds.push(...brands.map((brand) => brand.id));
      const { data: stores } = await supabaseAdmin
        .from('stores')
        .insert(
          brands.map((brand) => ({
            name: `Isolation ${brand.slug}`,
            slug: `store-${brand.slug}`,
            brand_id: brand.id,
            status: 'ACTIVE' as const,
            tagline: 'Test',
            description: 'A store for testStoreIsolation',
          })),
        )
        .select('id, slug')
        .throwOnError();
      for (const key of ['a', 'b'] as const) {
        store[key] = stores.find((row) => row.slug === `store-iso-${key}-${tag}`)?.id ?? '';
        resourceOf[key] = resource ? await resource(store[key]) : randomUUID();
      }
      staffA = await createStoreMember(store.a, memberRole);
      ownerB = await createBrandOwner(brandIds[1] ?? '');
      customer = await createTestUser();
      users.push(staffA, ownerB, customer);
    }, 60_000);

    afterAll(() => deleteTestStores(Object.values(store), brandIds, users));

    const call = (who: TestUser | null, storeKey: 'a' | 'b', resourceKey: 'a' | 'b') => {
      const req = send(api(), store[storeKey], resourceOf[resourceKey]);
      return who ? req.set('Authorization', `Bearer ${who.token}`) : req;
    };

    it('anonymous → 401', async () => {
      expect((await call(null, 'a', 'a')).status).toBe(401);
    });
    it.each([
      ['a customer', () => customer],
      ["the other brand's owner", () => ownerB],
    ])('%s → 403', async (_who, who) => {
      const res = await call(who(), 'a', 'a');
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
    it("store A's staff on store B's route → 403", async () => {
      expect((await call(staffA, 'b', 'b')).status).toBe(403);
    });
    // Registered only when there is a resource to cross: a runIf left a permanently skipped placeholder per route.
    if (resource !== undefined)
      it("store A's staff reaching B's resource through A's route → 404", async () => {
        const res = await call(staffA, 'a', 'b');
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
      });
    it("store A's staff on A's own route get through", async () => {
      expect((await call(staffA, 'a', 'a')).status).toBeLessThan(300);
    });
  });
}

/** `GET` path of the oldest store's menu (the stores routes take an id or a slug). */
export async function menuPath(): Promise<string> {
  return `/api/stores/${await oldestStoreId()}/menu`;
}

/**
 * Waits until a background `do` block holds advisory lock `key`. The block takes it only after its real lock, so a
 * granted advisory lock proves the real one is held (a running statement alone may not have got that far).
 */
export function waitForLock(key: number, what: string): void {
  const deadline = performance.now() + 20_000;
  while (
    localSql<{ n: number }>(
      `select count(*)::int as n from pg_locks where locktype = 'advisory' and objid = ${key} and granted`,
    )[0]!.n === 0
  ) {
    if (performance.now() > deadline) throw new Error(`${what} never took its lock`);
  }
}

/** Awaits a background `do` block even when an assertion failed first, so it cannot leak into the next test. */
export const settle = (p: Promise<unknown>) => p.then(undefined, () => undefined);
