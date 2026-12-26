// Inserts its own flags and a second store and removes them afterwards; changes no seeded row.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FLAG_RULES } from '../../src/domain/flagRules';
import { isEnabled } from '../../src/services/flags.service';
import type { AdminAuditPageDto, FeatureFlagDto } from '../../src/types/api';
import { supabaseAdmin } from '../../src/utils/supabase';
import {
  createTestUser,
  deleteTestUser,
  testAuthMatrix,
  type TestUser,
  expectError,
} from '../setup/helpers';
import { api } from '../setup/api';

const STORE_TWICE = randomUUID();

let admin: TestUser;
let staff: TestUser;
let customer: TestUser;
let storeId: string; // the seeded store
let otherStoreId: string; // inserted for this file

const newKey = () => `test_${randomUUID().replaceAll('-', '')}`;
const keys: string[] = [];

async function profileName(id: string): Promise<string> {
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('name')
    .eq('id', id)
    .single()
    .throwOnError();
  return data.name;
}

async function insertFlag(): Promise<string> {
  const key = newKey();
  keys.push(key);
  // A key outside the registry supports no rules; the API runs in this process, so the test's flag is added to it.
  Object.assign(FLAG_RULES, { [key]: ['storeIds', 'roles', 'percent'] });
  await supabaseAdmin
    .from('feature_flags')
    .insert({ key, description: 'A flag for flags.test.ts' })
    .throwOnError();
  return key;
}

const flip = (key: string, user: TestUser, body: object) =>
  api().patch(`/api/admin/flags/${key}`).set('Authorization', `Bearer ${user.token}`).send(body);

beforeAll(async () => {
  const { data: store } = await supabaseAdmin
    .from('stores')
    .select('id, brand_id')
    .order('created_at')
    .order('id')
    .limit(1)
    .single()
    .throwOnError();
  storeId = store.id;
  const { data: other } = await supabaseAdmin
    .from('stores')
    .insert({
      name: 'Flags Test Kiosk',
      slug: `flags-test-kiosk-${randomUUID().slice(0, 8)}`,
      brand_id: store.brand_id,
      tagline: 'Test',
      description: 'A second store for flags.test.ts',
    })
    .select('id')
    .single()
    .throwOnError();
  otherStoreId = other.id;
  [admin, staff, customer] = await Promise.all([
    createTestUser('ADMIN'),
    createTestUser('STAFF'),
    createTestUser('CUSTOMER'),
  ]);
}, 30_000);

afterAll(async () => {
  if (keys.length)
    await supabaseAdmin.from('feature_flags').delete().in('key', keys).throwOnError();
  if (otherStoreId)
    await supabaseAdmin.from('stores').delete().eq('id', otherStoreId).throwOnError();
  await Promise.all([admin, staff, customer].map((user) => deleteTestUser(user)));
});

describe('GET /api/admin/flags', () => {
  const list = (user: TestUser) =>
    api().get('/api/admin/flags').set('Authorization', `Bearer ${user.token}`);
  const find = async (key: string) =>
    ((await list(admin).expect(200)).body.flags as FeatureFlagDto[]).find((f) => f.key === key);

  it('lists every flag by key, and names who flipped one last', async () => {
    const key = await insertFlag();
    expect(await find(key)).toMatchObject({ enabled: false, updatedBy: null, updatedByName: null });
    await flip(key, admin, { enabled: true, rules: { storeIds: [storeId] } }).expect(200);
    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('name')
      .eq('id', admin.id)
      .single()
      .throwOnError();
    expect(await find(key)).toMatchObject({
      enabled: true,
      rules: { storeIds: [storeId] },
      updatedBy: admin.id,
      updatedByName: profile.name,
    });
    const keysListed = ((await list(admin)).body.flags as FeatureFlagDto[]).map((f) => f.key);
    expect(keysListed).toEqual([...keysListed].sort());
  });

  it('stays out of the browser’s cache: it names admins', async () => {
    expect((await list(admin).expect(200)).headers['cache-control']).toBe('no-store');
  });

  it('is not served from the flags cache: a change made elsewhere shows at once', async () => {
    const key = await insertFlag();
    await isEnabled(key, {});
    await find(key);
    await supabaseAdmin
      .from('feature_flags')
      .update({ enabled: true })
      .eq('key', key)
      .throwOnError();
    expect((await find(key))?.enabled).toBe(true);
  });

  it('switching off a flag limited to one store keeps its limit for the next time', async () => {
    const key = await insertFlag();
    await flip(key, admin, { enabled: true, rules: { storeIds: [storeId] } }).expect(200);
    await flip(key, admin, { enabled: false }).expect(200);
    expect(await find(key)).toMatchObject({ enabled: false, rules: { storeIds: [storeId] } });
  });

  it.each([
    ['a role that is not a list', { roles: 'ADMIN' }],
    ['a percent over 100', { percent: 500 }],
    ['a string', 'everyone'],
  ])('sends null for hand-edited rules that do not parse: %s', async (_label, rules) => {
    const key = await insertFlag();
    const { error } = await supabaseAdmin
      .from('feature_flags')
      .update({ enabled: true, rules })
      .eq('key', key);
    expect(error).toBeNull();
    expect(await find(key)).toMatchObject({ enabled: true, rules: null });
  });

  it('a switched-off flag leaves the public config at once', async () => {
    const key = await insertFlag();
    const served = async () =>
      ((await api().get('/api/config').expect(200)).body.features as Record<string, boolean>)[key];
    await flip(key, admin, { enabled: true, clientVisible: true }).expect(200);
    expect(await served()).toBe(true);
    await flip(key, admin, { enabled: false }).expect(200);
    expect(await served()).toBe(false);
  });

  it('every shipped flag says what happens when it is off', async () => {
    for (const key of ['modifiers', 'notifications_push', 'pickup_qr'])
      expect((await find(key))?.description).toMatch(/When off, /);
  });

  it.each([
    ['a customer', () => customer],
    ['a staff member', () => staff],
  ])('403 FORBIDDEN for %s', async (_label, who) => {
    expectError(await list(who()), 403, 'FORBIDDEN');
  });

  testAuthMatrix('GET /api/admin/flags', (http) => http.get('/api/admin/flags'));
});

describe('PATCH /api/admin/flags/:key', () => {
  it('a flag limited to one store is on for that store only', async () => {
    const key = await insertFlag();
    const res = await flip(key, admin, { enabled: true, rules: { storeIds: [storeId] } });
    expect(res.status).toBe(200);
    expect(res.body.flag).toMatchObject<Partial<FeatureFlagDto>>({
      key,
      enabled: true,
      clientVisible: false,
      rules: { storeIds: [storeId] },
      updatedBy: admin.id,
    });
    expect(await isEnabled(key, { storeId })).toBe(true);
    expect(await isEnabled(key, { storeId: otherStoreId })).toBe(false);
  });

  it('a flip shows on the next evaluation, though the flags were cached just before', async () => {
    const key = await insertFlag();
    expect(await isEnabled(key, {})).toBe(false); // loads the flags into the read cache
    await flip(key, admin, { enabled: true }).expect(200);
    expect(await isEnabled(key, {})).toBe(true);
  });

  it('writes one audit row naming the admin who flipped it', async () => {
    const key = await insertFlag();
    const requestId = randomUUID();
    await flip(key, admin, { enabled: true, clientVisible: true })
      .set('x-request-id', requestId)
      .expect(200);
    const { data } = await supabaseAdmin
      .from('audit_log')
      .select('actor_type, actor_id, actor_role, action, entity_type, entity_id, changes')
      .eq('request_id', requestId)
      .throwOnError();
    expect(data).toEqual([
      {
        actor_type: 'USER',
        actor_id: admin.id,
        actor_role: 'ADMIN',
        action: 'feature_flag.changed',
        entity_type: 'feature_flag',
        entity_id: key,
        changes: { enabled: [false, true], client_visible: [false, true] },
      },
    ]);
  });

  it('the admin audit read shows the flip with the admin named', async () => {
    const key = await insertFlag();
    await flip(key, admin, { enabled: true }).expect(200);
    const res = await api()
      .get('/api/admin/audit')
      .query({ entityType: 'feature_flag', entityId: key })
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    const { entries } = res.body as AdminAuditPageDto;
    expect(entries[0]).toMatchObject({ action: 'feature_flag.changed', actorId: admin.id });
    expect(entries[0]?.actorName).toBe(await profileName(admin.id));
  });

  it('the response carries exactly the FeatureFlagDto keys', async () => {
    const key = await insertFlag();
    const res = await flip(key, admin, { enabled: true });
    expect(Object.keys(res.body.flag).sort()).toEqual(
      [
        'key',
        'description',
        'enabled',
        'clientVisible',
        'rules',
        'supportedRules',
        'updatedAt',
        'updatedBy',
        'updatedByName',
      ].sort(),
    );
  });

  it('rules {} clears targeting, so the flag is on everywhere again', async () => {
    const key = await insertFlag();
    await flip(key, admin, { enabled: true, rules: { storeIds: [storeId] } }).expect(200);
    expect(await isEnabled(key, { storeId: otherStoreId })).toBe(false);
    const res = await flip(key, admin, { rules: {} });
    expect(res.status).toBe(200);
    expect(res.body.flag.rules).toEqual({});
    expect(await isEnabled(key, { storeId: otherStoreId })).toBe(true);
  });

  it('a percent rule is off with no user', async () => {
    const key = await insertFlag();
    await flip(key, admin, { enabled: true, rules: { percent: 100 } }).expect(200);
    expect(await isEnabled(key, {})).toBe(false);
  });

  it('refuses a rule the flag cannot honour, and stores nothing', async () => {
    const key = await insertFlag();
    Object.assign(FLAG_RULES, { [key]: ['storeIds'] });
    const res = await flip(key, admin, { enabled: true, rules: { percent: 5 } });
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(await isEnabled(key, {})).toBe(false);
  });

  it('an unknown key is 404', async () => {
    const res = await flip(newKey(), admin, { enabled: true });
    expectError(res, 404, 'NOT_FOUND');
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it.each([
    ['an empty body', {}],
    ['a non-boolean enabled', { enabled: 'yes' }],
    ['a misspelt rule', { rules: { storeId: [randomUUID()] } }],
    ['a percent over 100', { rules: { percent: 101 } }],
    ['a negative percent', { rules: { percent: -1 } }],
    ['a fractional percent', { rules: { percent: 1.5 } }],
    ['an empty roles list', { rules: { roles: [] } }],
    ['an unknown role', { rules: { roles: ['OWNER'] } }],
    ['a store id that is not a uuid', { rules: { storeIds: ['main'] } }],
    ['a repeated store id', { rules: { storeIds: [STORE_TWICE, STORE_TWICE] } }],
    ['a repeated role', { rules: { roles: ['STAFF', 'STAFF'] } }],
    ['more roles than exist', { rules: { roles: ['STAFF', 'ADMIN', 'CUSTOMER', 'STAFF'] } }],
  ])('400 VALIDATION_ERROR for %s', async (_label, body) => {
    // No flag exists under this key: validation answers before the lookup does.
    const res = await flip(newKey(), admin, body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it.each([
    ['a customer', () => customer],
    ['a staff member', () => staff],
  ])('403 FORBIDDEN for %s', async (_label, who) => {
    // No flag exists under this key: the role check answers before the lookup does.
    const res = await flip(newKey(), who(), { enabled: true });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  testAuthMatrix('PATCH /api/admin/flags/:key', (http) =>
    http.patch(`/api/admin/flags/${newKey()}`).send({ enabled: true }),
  );
});
