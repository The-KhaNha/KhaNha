// Local only: a store's cancellation policy (P5 PR 04): the route, versions, the store and menu payloads and their
// cache, the audit row and the event, immutability, the site maximum, and the copy a new branch starts with.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  customRules,
  summarise,
  templateRules,
  type PolicyRule,
} from '../../src/domain/cancellation';
import type { CancellationPolicyDto, StoreDto } from '../../src/types/api';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createBrandOwner,
  createStoreMember,
  createTestUser,
  deleteTestStores,
  deleteTestUser,
  expectError,
  localExec,
  testAuthMatrix,
  testStoreIsolation,
  waitForLock,
  type TestUser,
} from '../setup/helpers';

const tag = randomUUID().slice(0, 8);
let brandId = '';
let storeId = '';
const storeIds: string[] = [];
let manager: TestUser;
let staff: TestUser;
let owner: TestUser;
let admin: TestUser;
const as = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
const put = (body: object, user = manager, id = storeId) =>
  api().put(`/api/stores/${id}/cancellation-policy`).set(as(user)).send(body);
const shown = async (path = '') =>
  ((await api().get(`/api/stores/${storeId}${path}`).expect(200)).body.store as StoreDto)
    .cancellationPolicy;
const versions = async (id = storeId) =>
  (
    await supabaseAdmin
      .from('cancellation_policies')
      .select('version, template, is_active, created_by')
      .eq('store_id', id)
      .order('version')
      .throwOnError()
  ).data;
const events = async (id = storeId) =>
  (
    await supabaseAdmin
      .from('domain_events')
      .select('actor, request_id, payload')
      .eq('store_id', id)
      .eq('type', 'policy.changed')
      .order('occurred_at')
      .throwOnError()
  ).data;
const auditRows = async () =>
  (
    await supabaseAdmin
      .from('audit_log')
      .select('actor_id, request_id, changes')
      .eq('store_id', storeId)
      .eq('action', 'cancellation_policy.changed')
      .order('id')
      .throwOnError()
  ).data;
// Through the admin route, as an admin saves it: its write must drop every cached payload that shows a refund.
const setMaximum = async (percent: number) => {
  await api()
    .patch('/api/admin/settings')
    .set(as(admin))
    .send({ maxCancellationFeePercent: percent })
    .expect(200);
};
const ownerFails = (sql: string): string => {
  try {
    localExec(sql);
  } catch (err) {
    const { stdout, stderr, message } = err as {
      stdout?: Buffer;
      stderr?: Buffer;
      message?: string;
    };
    return `${message}${String(stdout ?? '')}${String(stderr ?? '')}`;
  }
  throw new Error('the statement succeeded');
};
const custom = {
  template: 'CUSTOM',
  rules: [
    { stage: 'PLACED', withinMinutesOfPayment: 5, customerMayCancel: true, refundPercent: 100 },
    { stage: 'PLACED', customerMayCancel: true, refundPercent: 70 },
    { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
  ],
};

beforeAll(async () => {
  const { data: brand } = await supabaseAdmin
    .from('brands')
    .insert({ name: 'Policy', slug: `policy-${tag}`, status: 'ACTIVE' })
    .select('id')
    .single()
    .throwOnError();
  brandId = brand.id;
  const { data: store } = await supabaseAdmin
    .from('stores')
    .insert({
      name: 'Policy store',
      slug: `policy-${tag}`,
      brand_id: brandId,
      status: 'ACTIVE',
      is_open: true,
      tagline: 'Test',
      description: 'A store for cancellation-policy.test.ts',
    })
    .select('id')
    .single()
    .throwOnError();
  storeId = store.id;
  storeIds.push(storeId);
  manager = await createStoreMember(storeId, 'MANAGER');
  staff = await createStoreMember(storeId, 'STAFF');
  owner = await createBrandOwner(brandId);
  admin = await createTestUser('ADMIN');
  // Most cases here need a fee to exist; the last block runs at the site's real maximum, 0.
  await setMaximum(50);
}, 60_000);

afterAll(async () => {
  await setMaximum(0);
  await deleteTestStores(storeIds, [brandId], [manager, staff, owner]);
  await deleteTestUser(admin);
});

testAuthMatrix('PUT /api/stores/:storeId/cancellation-policy', (http) =>
  http.put(`/api/stores/${randomUUID()}/cancellation-policy`).send({ template: 'FLEXIBLE' }),
);
testStoreIsolation(
  'PUT /api/stores/:storeId/cancellation-policy',
  (http, id) => http.put(`/api/stores/${id}/cancellation-policy`).send({ template: 'FLEXIBLE' }),
  undefined,
  'MANAGER',
);

describe('PUT /api/stores/:storeId/cancellation-policy', () => {
  it('a store with no policy shows STANDARD as version 0, on the store and the menu', async () => {
    const policy = await shown();
    expect(policy).toMatchObject({ version: 0, template: 'STANDARD' });
    expect(policy.rules).toEqual(templateRules('STANDARD'));
    expect(await shown('/menu')).toEqual(policy);
  });

  it('staff may not change it (403), and nothing is saved', async () => {
    expectError(await put({ template: 'STRICT' }, staff), 403, 'FORBIDDEN');
    expect(await versions()).toEqual([]);
  });

  it.each([
    ['an unknown template', { template: 'LENIENT' }],
    ['CUSTOM without rules', { template: 'CUSTOM' }],
    ['rules on a template', { template: 'STRICT', rules: custom.rules }],
    ['an unknown field', { template: 'STRICT', note: 'x' }],
    [
      'a rule for READY',
      {
        template: 'CUSTOM',
        rules: [...custom.rules, { stage: 'READY', customerMayCancel: true, refundPercent: 100 }],
      },
    ],
    [
      'a fee above the maximum',
      {
        template: 'CUSTOM',
        rules: [custom.rules[1], custom.rules[2]].map((r) => ({
          ...r,
          refundPercent: r!.customerMayCancel ? 40 : 0,
        })),
      },
    ],
    [
      'a refund that grows into preparing',
      {
        template: 'CUSTOM',
        rules: [
          custom.rules[1],
          { stage: 'PREPARING', customerMayCancel: true, refundPercent: 90 },
        ],
      },
    ],
  ])('refuses %s (400) and saves nothing', async (_label, body) => {
    expectError(await put(body), 400, 'VALIDATION_ERROR');
    expect(await versions()).toEqual([]);
  });

  it('saves version 1, shows on the next store and menu read (cache dropped), with its audit row and event', async () => {
    await shown(); // warm the store and menu caches
    await shown('/menu');
    const requestId = randomUUID();
    const res = await put({ template: 'FLEXIBLE' }).set('x-request-id', requestId);
    expect(res.status).toBe(200);
    const saved = res.body.cancellationPolicy as CancellationPolicyDto;
    expect(saved).toMatchObject({ version: 1, template: 'FLEXIBLE' });
    expect(saved.summary).toBe(
      'Before preparing starts: a full refund. No cancellation once preparing starts.',
    );
    expect(await shown()).toEqual(saved);
    expect(await shown('/menu')).toEqual(saved);
    expect(await versions()).toEqual([
      { version: 1, template: 'FLEXIBLE', is_active: true, created_by: manager.id },
    ]);
    const [event] = await events();
    expect(event).toMatchObject({ request_id: requestId, payload: { version: 1 } });
    expect((event!.actor as { id: string }).id).toBe(manager.id);
    expect(await auditRows()).toMatchObject([{ actor_id: manager.id, request_id: requestId }]);
  });

  it('saving the active policy again is a 200 that writes nothing and announces nothing', async () => {
    const res = await put({ template: 'FLEXIBLE' });
    expect(res.status).toBe(200);
    expect(res.body.cancellationPolicy.version).toBe(1);
    expect(await versions()).toHaveLength(1);
    expect(await events()).toHaveLength(1);
    expect(await auditRows()).toHaveLength(1);
  });

  it('a custom policy is the next version; the last one is retired, and only the active one is shown', async () => {
    const res = await put(custom, owner);
    expect(res.status).toBe(200);
    expect(res.body.cancellationPolicy).toMatchObject({ version: 2, template: 'CUSTOM' });
    expect(res.body.cancellationPolicy.summary).toBe(
      'Before preparing starts: a full refund within 5 minutes of paying, then 70% back. No cancellation once preparing starts.',
    );
    expect((await versions()).map((v) => [v.version, v.is_active])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect((await shown()).version).toBe(2);
  });

  it('saves racing on one store take distinct versions and leave exactly one active', async () => {
    const results = await Promise.all(
      (['STRICT', 'STANDARD', 'FLEXIBLE'] as const).map((template) => put({ template })),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    const rows = await versions();
    expect(rows.map((r) => r.version)).toEqual([1, 2, 3, 4, 5]);
    expect(rows.filter((r) => r.is_active)).toHaveLength(1);
    expect((await shown()).version).toBe(5);
  });

  it('a saved version cannot be changed or brought back, even by the owner of the database', () => {
    const where = `store_id = '${storeId}' and version = 1`;
    expect(
      ownerFails(`update public.cancellation_policies set rules = '[]'::jsonb where ${where}`),
    ).toContain('never changed, only retired');
    expect(
      ownerFails(`update public.cancellation_policies set is_active = true where ${where}`),
    ).toContain('never changed, only retired');
  });

  it('the API role cannot write the table; only set_cancellation_policy can', async () => {
    const { error } = await supabaseAdmin
      .from('cancellation_policies')
      .insert({ store_id: storeId, version: 99, template: 'STRICT', rules: [], summary: 'x' });
    expect(error?.code).toBe('42501');
  });

  it('the longest custom policy the rules allow is saved, summary and all', async () => {
    const windows = (stage: string, refunds: number[]) =>
      refunds.map((refundPercent, i) => ({
        stage,
        ...(i < 3 && { withinMinutesOfPayment: 1438 + i }),
        customerMayCancel: true,
        refundPercent,
      }));
    const res = await put({
      template: 'CUSTOM',
      rules: [...windows('PLACED', [99, 98, 97, 96]), ...windows('PREPARING', [95, 94, 93, 92])],
    });
    expect(res.status).toBe(200);
    expect(res.body.cancellationPolicy.template).toBe('CUSTOM');
  });

  it('a lower site maximum raises the refund shown on the next store and menu read, and refuses a policy above it', async () => {
    expect((await put(custom)).status).toBe(200);
    await shown(); // warm the store and menu caches
    await shown('/menu');
    await setMaximum(20);
    try {
      expect((await shown()).summary).toContain('then 80% back');
      expect((await shown('/menu')).summary).toContain('then 80% back');
      expectError(await put(custom), 400, 'VALIDATION_ERROR');
    } finally {
      await setMaximum(50);
    }
  });
});

describe('a new branch', () => {
  it('starts with its brand template’s policy, as its own version 1', async () => {
    const { data: templateId } = await supabaseAdmin
      .rpc('ensure_brand_template', { p_brand_id: brandId })
      .throwOnError();
    storeIds.push(templateId);
    // The owner sets the template's policy: policy.edit is one of the template's capabilities.
    expect((await put(custom, owner, templateId)).status).toBe(200);
    const { data: branchId } = await supabaseAdmin
      .rpc('create_store_from_template', {
        p_brand_id: brandId,
        p_name: 'Branch',
        p_slug: `policy-branch-${tag}`,
      })
      .throwOnError();
    storeIds.push(branchId);
    expect(await versions(branchId)).toEqual([
      { version: 1, template: 'CUSTOM', is_active: true, created_by: null },
    ]);
    const { data: copy } = await supabaseAdmin
      .from('cancellation_policies')
      .select('rules')
      .eq('store_id', branchId)
      .single()
      .throwOnError();
    const { data: source } = await supabaseAdmin
      .from('cancellation_policies')
      .select('rules')
      .eq('store_id', templateId)
      .eq('is_active', true)
      .single()
      .throwOnError();
    expect(copy.rules).toEqual(source.rules);
    expect(await events(branchId)).toHaveLength(1);
  });

  it('starts with the default when its template has no policy', async () => {
    const { data: brand } = await supabaseAdmin
      .from('brands')
      .insert({ name: 'Policy bare', slug: `policy-bare-${tag}`, status: 'ACTIVE' })
      .select('id')
      .single()
      .throwOnError();
    const { data: source } = await supabaseAdmin
      .from('stores')
      .insert({
        name: 'Bare source',
        slug: `policy-bare-src-${tag}`,
        brand_id: brand.id,
        status: 'ACTIVE',
        tagline: 'Test',
        description: 'The source of a template with no policy',
      })
      .select('id')
      .single()
      .throwOnError();
    storeIds.push(source.id);
    const { data: branchId } = await supabaseAdmin
      .rpc('create_store_from_template', {
        p_brand_id: brand.id,
        p_name: 'Bare branch',
        p_slug: `policy-bare-branch-${tag}`,
      })
      .throwOnError();
    const { data: template } = await supabaseAdmin
      .from('brands')
      .select('template_store_id')
      .eq('id', brand.id)
      .single()
      .throwOnError();
    storeIds.push(branchId, template.template_store_id!);
    expect(await versions(branchId)).toEqual([]);
    await deleteTestStores([source.id, branchId, template.template_store_id!], [brand.id], []);
  });
});

describe('no cancellation fees (P7-B PR 05)', () => {
  const migration = readFileSync(
    join(__dirname, '../../supabase/migrations/20261216150641_no_cancellation_fee.sql'),
    'utf8',
  );
  // localExec takes one statement at a time; the column's default needs no second run.
  const migrate = () => {
    localExec(/^update public\.site_settings .*;$/m.exec(migration)![0]);
    localExec(migration.slice(migration.indexOf('do $$')));
  };
  /** Saves a policy as it was before the fee went, straight through the writer. */
  const saveOld = async (id: string, template: string, rules: PolicyRule[]) => {
    await supabaseAdmin
      .rpc('set_cancellation_policy', {
        p_store_id: id,
        p_template: template,
        p_rules: rules,
        p_summary: summarise(rules),
      })
      .throwOnError();
  };
  const oldStandard = customRules([
    { stage: 'PLACED', withinMinutesOfPayment: 2, customerMayCancel: true, refundPercent: 100 },
    { stage: 'PLACED', customerMayCancel: true, refundPercent: 50 },
    { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
  ]);

  it('gives a STANDARD store one new version with the new rules, once, and leaves a FLEXIBLE one alone', async () => {
    const { data: other } = await supabaseAdmin
      .from('stores')
      .insert({
        name: 'Flexible store',
        slug: `policy-flex-${tag}`,
        brand_id: brandId,
        tagline: 'Test',
        description: 'A FLEXIBLE store for cancellation-policy.test.ts',
      })
      .select('id')
      .single()
      .throwOnError();
    storeIds.push(other.id);
    await saveOld(storeId, 'STANDARD', oldStandard);
    await saveOld(other.id, 'FLEXIBLE', templateRules('FLEXIBLE'));
    const [before, announced] = [await versions(), await events()];

    migrate();
    migrate(); // a second run finds nothing to change

    expect(await versions()).toHaveLength(before.length + 1);
    expect(await events()).toHaveLength(announced.length + 1);
    expect(await versions(other.id)).toHaveLength(1);
    const { data: rows } = await supabaseAdmin
      .from('cancellation_policies')
      .select('rules, summary, is_active')
      .eq('store_id', storeId)
      .order('version', { ascending: false })
      .limit(2)
      .throwOnError();
    const rules = templateRules('STANDARD');
    expect(rows[0]).toEqual({ rules, summary: summarise(rules), is_active: true });
    // The version an order may have agreed to is retired, not rewritten.
    expect(rows[1]).toEqual({
      rules: oldStandard,
      summary: summarise(oldStandard),
      is_active: false,
    });
  });

  it('leaves a store whose manager saved another policy while the migration ran', async () => {
    await saveOld(storeId, 'STANDARD', oldStandard);
    const flexible = templateRules('FLEXIBLE');
    // The manager's save, not yet committed: the migration still reads STANDARD, then waits for the store's lock.
    const saving = promisify(execFile)('pnpm', [
      'exec',
      'supabase',
      'db',
      'query',
      `do $$ begin
         perform public.set_cancellation_policy('${storeId}', 'FLEXIBLE', '${JSON.stringify(flexible)}'::jsonb,
                                                '${summarise(flexible)}');
         perform pg_advisory_xact_lock(7776);
         perform pg_sleep(8);
       end $$`,
    ]);
    try {
      waitForLock(7776, 'the save');
      const started = performance.now();
      migrate();
      expect(performance.now() - started).toBeGreaterThan(1500); // it did wait for the save
      expect((await versions()).at(-1)).toMatchObject({ template: 'FLEXIBLE', is_active: true });
    } finally {
      await saving.catch(() => undefined);
    }
    await saveOld(storeId, 'STANDARD', templateRules('STANDARD'));
  }, 40_000);

  it('then the site maximum is 0: a policy with a fee is refused, and STANDARD saved again changes nothing', async () => {
    const { data: settings } = await supabaseAdmin
      .from('site_settings')
      .select('max_cancellation_fee_percent')
      .single()
      .throwOnError();
    expect(settings.max_cancellation_fee_percent).toBe(0);
    await setMaximum(0); // the migration wrote past the API's settings cache
    expectError(await put(custom), 400, 'VALIDATION_ERROR');
    const count = (await versions()).length;
    expect((await put({ template: 'STANDARD' })).status).toBe(200);
    expect(await versions()).toHaveLength(count);
  });
});
