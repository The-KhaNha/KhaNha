// Destructive: changes the site_settings row and inserts orders; resetDemoData() puts both back (local only).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { supabaseAdmin } from '../../src/utils/supabase';
import {
  createTestUser,
  deleteTestUser,
  oldestStoreId,
  resetDemoData,
  testAuthMatrix,
  type TestUser,
  expectError,
  deleteOrders,
  TEST_PENDING_CHECKOUT_CAP,
} from '../setup/helpers';
import { api } from '../setup/api';

let admin: TestUser;
let staff: TestUser;
let customer: TestUser;
const insertedOrderIds: string[] = [];

const bearer = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

beforeAll(async () => {
  await resetDemoData();
  [admin, staff, customer] = await Promise.all([
    createTestUser('ADMIN'),
    createTestUser('STAFF'),
    createTestUser('CUSTOMER'),
  ]);
});

afterAll(async () => {
  if (insertedOrderIds.length > 0) {
    await deleteOrders('id', insertedOrderIds);
  }
  await Promise.all([deleteTestUser(admin), deleteTestUser(staff), deleteTestUser(customer)]);
  await resetDemoData();
});

testAuthMatrix('GET /api/admin/settings', (http) => http.get('/api/admin/settings'));
testAuthMatrix('PATCH /api/admin/settings', (http) =>
  http.patch('/api/admin/settings').send({ customerOrderHistoryLimit: 5 }),
);

describe('admin settings: role', () => {
  it.each([
    ['a customer', () => customer],
    ['staff (a restaurant role, not a site admin)', () => staff],
  ])('403 FORBIDDEN for %s on GET and PATCH', async (_label, who) => {
    const get = await api().get('/api/admin/settings').set(bearer(who()));
    expect(get.status).toBe(403);
    expect(get.body.error.code).toBe('FORBIDDEN');
    const patch = await api()
      .patch('/api/admin/settings')
      .set(bearer(who()))
      .send({ customerOrderHistoryLimit: 5 });
    expectError(patch, 403, 'FORBIDDEN');
  });

  it('an admin has no staff powers', async () => {
    const res = await api()
      .post(`/api/stores/${await oldestStoreId()}/orders/${crypto.randomUUID()}/start`)
      .set(bearer(admin));
    expectError(res, 403, 'FORBIDDEN'); // sees the store, holds no capability there
  });
});

describe('admin settings: read and validate', () => {
  it('returns the defaults after a reseed', async () => {
    const res = await api().get('/api/admin/settings').set(bearer(admin));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      settings: {
        customerOrderHistoryLimit: 20,
        maxLinesPerOrder: 30,
        orderPollMs: 4000,
        ordersPollMs: 8000,
        staffBoardPollMs: 4000,
        clientErrorSamplePercent: 100,
        maxCancellationFeePercent: 0,
        standardCancelMinutes: 1,
        holdTtlSeconds: 600,
        defaultCommissionBps: 0,
        complaintWindowHours: 24,
        reviewWindowDays: 7,
        ratingMinCount: 5,
        ratingPriorMean: 4,
        ratingPriorWeight: 10,
        complaintReviewLimit: 2,
        orderWindowHorizonWeeks: 4,
        pickupReminderMinutes: 30,
        whatsappMonthlyTemplateCap: 0,
        // The seed's 5, lifted for the suites' fixture customers (test/setup/helpers.ts).
        maxPendingCheckouts: TEST_PENDING_CHECKOUT_CAP,
        discoveryRadiusKm: 5,
        storeRankWeightDistance: 50,
        storeRankWeightRating: 30,
        storeRankWeightPopularity: 20,
        maxFavouriteStores: 50,
        maxActiveAnnouncements: 3,
        maxBannerSlides: 5,
        newItemDays: 7,
        trendingWindowMinutes: 120,
        trendingMinOrders: 5,
        usualsMinOrders: 2,
        usualsHalfLifeDays: 30,
        grievanceOfficerName: '',
        grievanceOfficerDesignation: '',
        grievanceOfficerEmail: '',
        grievanceOfficerPhone: '',
        sellerLegalName: '',
        sellerAddress: '',
        supportEmail: '',
        minClientVersion: '0.0.0',
        updatedAt: expect.any(String),
      },
    });
  });

  it.each([
    [{}, 'Send at least one setting'],
    [{ customerOrderHistoryLimit: 0 }, 'at least 1'],
    [{ customerOrderHistoryLimit: 201 }, 'at most 200'],
    [{ customerOrderHistoryLimit: '20' }, 'must be a number'],
    [{ maxLinesPerOrder: 0 }, 'Items per order must be at least 1'],
    [{ maxLinesPerOrder: 101 }, 'Items per order must be at most 100'],
    [{ orderPollMs: 1999 }, 'Order page refresh must be at least 2000'],
    [{ ordersPollMs: 60_001 }, 'Order list refresh must be at most 60000'],
    [{ staffBoardPollMs: 2500.5 }, 'Staff board refresh must be a whole number'],
    [{ staffBoardPollMs: '4000' }, 'Staff board refresh must be a number'],
    [{ clientErrorSamplePercent: -1 }, 'Error reporting sample must be at least 0'],
    [{ clientErrorSamplePercent: 101 }, 'Error reporting sample must be at most 100'],
    [{ clientErrorSamplePercent: '50' }, 'Error reporting sample must be a number'],
    [{ clientErrorSamplePercent: 50.5 }, 'Error reporting sample must be a whole number'],
    [{ maxCancellationFeePercent: -1 }, 'Maximum cancellation fee must be at least 0'],
    [{ maxCancellationFeePercent: 101 }, 'Maximum cancellation fee must be at most 100'],
    [{ standardCancelMinutes: 0 }, 'Free cancellation must be at least 1'],
    [{ standardCancelMinutes: 61 }, 'Free cancellation must be at most 60'],
    [{ standardCancelMinutes: 1.5 }, 'Free cancellation must be a whole number'],
    [{ holdTtlSeconds: 119 }, 'Checkout hold must be at least 120'],
    [{ holdTtlSeconds: 1801 }, 'Checkout hold must be at most 1800'],
    [{ defaultCommissionBps: -1 }, 'Default commission must be at least 0'],
    [{ defaultCommissionBps: 5001 }, 'Default commission must be at most 5000'],
    [{ complaintWindowHours: 0 }, 'Complaint window must be at least 1'],
    [{ complaintWindowHours: 169 }, 'Complaint window must be at most 168'],
    [{ reviewWindowDays: 0 }, 'Rating window must be at least 1'],
    [{ reviewWindowDays: 31 }, 'Rating window must be at most 30'],
    [{ ratingMinCount: 0 }, 'Ratings before a score shows must be at least 1'],
    [{ ratingPriorMean: 5.5 }, 'Starting score must be at most 5'],
    [{ ratingPriorWeight: 1001 }, 'Starting score weight must be at most 1000'],
    [{ complaintReviewLimit: -1 }, 'Complaint review limit must be at least 0'],
    [{ complaintReviewLimit: 21 }, 'Complaint review limit must be at most 20'],
    [{ orderWindowHorizonWeeks: 0 }, 'Pre-order weeks ahead must be at least 1'],
    [{ orderWindowHorizonWeeks: 13 }, 'Pre-order weeks ahead must be at most 12'],
    [{ usualsMinOrders: 0 }, 'Usuals orders must be at least 1'],
    [{ usualsMinOrders: 11 }, 'Usuals orders must be at most 10'],
    [{ usualsHalfLifeDays: 6 }, 'Usuals half-life must be at least 7'],
    [{ usualsHalfLifeDays: 181 }, 'Usuals half-life must be at most 180'],
    [{ pickupReminderMinutes: 4 }, 'Pre-order pickup reminder must be at least 5'],
    [{ pickupReminderMinutes: 241 }, 'Pre-order pickup reminder must be at most 240'],
    [{ whatsappMonthlyTemplateCap: -1 }, 'WhatsApp messages a month must be at least 0'],
    [
      { whatsappMonthlyTemplateCap: 1_000_001 },
      'WhatsApp messages a month must be at most 1000000',
    ],
    [{ maxActiveAnnouncements: 11 }, 'Posted slides per store must be at most 10'],
    [{ maxBannerSlides: 0 }, 'Slides on a banner must be at least 1'],
    [{ newItemDays: 31 }, 'New item days must be at most 30'],
    [{ trendingWindowMinutes: 29 }, 'Trending window must be at least 30'],
    [{ trendingMinOrders: 101 }, 'Trending orders must be at most 100'],
    [{ grievanceOfficerName: 'x'.repeat(81) }, 'Grievance officer name must be at most 80'],
    [{ grievanceOfficerDesignation: 'x'.repeat(81) }, 'designation must be at most 80'],
    [{ grievanceOfficerEmail: 'not an email' }, 'must be a valid email address'],
    [{ grievanceOfficerPhone: '12345' }, 'must be a valid phone number'],
    [{ sellerLegalName: 'x'.repeat(121) }, 'Seller legal name must be at most 120'],
    [{ sellerAddress: 'x'.repeat(301) }, 'Seller address must be at most 300'],
    [{ supportEmail: 'help@' }, 'Support email must be a valid email address'],
    [{ minClientVersion: '1.2' }, 'must look like 1.2.3'],
    [{ minClientVersion: '1.2.3-beta' }, 'must look like 1.2.3'],
    [{ minClientVersion: 123 }, 'must be text'],
    [{ discoveryRadiusKm: 0 }, 'Near you radius must be at least 1'],
    [{ discoveryRadiusKm: 51 }, 'Near you radius must be at most 50'],
    [{ maxFavouriteStores: 0 }, 'Stores in My restaurants must be at least 1'],
    [{ maxFavouriteStores: 201 }, 'Stores in My restaurants must be at most 200'],
    [{ storeRankWeightDistance: 101 }, 'Distance weight must be at most 100'],
    // site_settings_store_rank_weights_sum: a lone weight, or three that miss 100, never reach the database.
    [{ storeRankWeightDistance: 60 }, 'three ranking weights together'],
    [
      { storeRankWeightDistance: 50, storeRankWeightRating: 30, storeRankWeightPopularity: 21 },
      'adding up to 100',
    ],
  ])('400 VALIDATION_ERROR for %j', async (body, message) => {
    const res = await api().patch('/api/admin/settings').set(bearer(admin)).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.message).toContain(message);
  });

  it('accepts the bounds themselves', async () => {
    const res = await api()
      .patch('/api/admin/settings')
      .set(bearer(admin))
      .send({ customerOrderHistoryLimit: 200 });
    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({
      customerOrderHistoryLimit: 200,
    });
  });
});

describe('admin settings: configuration fields', () => {
  it('takes the discovery settings at their bounds and shows them in GET /api/config', async () => {
    for (const body of [
      {
        discoveryRadiusKm: 1,
        maxFavouriteStores: 1,
        storeRankWeightDistance: 100,
        storeRankWeightRating: 0,
        storeRankWeightPopularity: 0,
      },
      {
        discoveryRadiusKm: 50,
        maxFavouriteStores: 200,
        storeRankWeightDistance: 0,
        storeRankWeightRating: 0,
        storeRankWeightPopularity: 100,
      },
    ]) {
      const res = await api().patch('/api/admin/settings').set(bearer(admin)).send(body);
      expect(res.status).toBe(200);
      expect(res.body.settings).toMatchObject(body);
      const { discovery } = (await api().get('/api/config')).body;
      expect(discovery).toMatchObject({
        radiusKm: body.discoveryRadiusKm,
        rankWeights: {
          distance: body.storeRankWeightDistance,
          rating: body.storeRankWeightRating,
          popularity: body.storeRankWeightPopularity,
        },
      });
    }
  });

  it('accepts every new field at its bounds and returns them', async () => {
    const low = {
      maxLinesPerOrder: 1,
      orderPollMs: 2000,
      ordersPollMs: 2000,
      staffBoardPollMs: 2000,
      clientErrorSamplePercent: 0,
    };
    const high = {
      maxLinesPerOrder: 100,
      orderPollMs: 60_000,
      ordersPollMs: 60_000,
      staffBoardPollMs: 60_000,
      clientErrorSamplePercent: 100,
    };
    for (const body of [low, high]) {
      const res = await api().patch('/api/admin/settings').set(bearer(admin)).send(body);
      expect(res.status).toBe(200);
      expect(res.body.settings).toMatchObject(body);
    }
  });

  it('a sample-percent PATCH shows in GET /api/config at once and leaves one audit row', async () => {
    const config0 = await api().get('/api/config').expect(200); // also warms the settings cache
    const before: number = config0.body.clientErrors.samplePercent;
    const next = before === 37 ? 38 : 37; // a real change, whatever an earlier test left
    const requestId = randomUUID();
    await api()
      .patch('/api/admin/settings')
      .set(bearer(admin))
      .set('x-request-id', requestId)
      .send({ clientErrorSamplePercent: next })
      .expect(200);
    const config = await api().get('/api/config').expect(200);
    expect(config.body.clientErrors).toEqual({ samplePercent: next });

    const { data } = await supabaseAdmin
      .from('audit_log')
      .select('action, actor_id, changes')
      .eq('request_id', requestId)
      .throwOnError();
    expect(data).toEqual([
      {
        action: 'site_settings.changed',
        actor_id: admin.id,
        changes: { client_error_sample_percent: [before, next] },
      },
    ]);
  });

  it('changes only the fields sent', async () => {
    const before = (await api().get('/api/admin/settings').set(bearer(admin))).body.settings;
    const res = await api()
      .patch('/api/admin/settings')
      .set(bearer(admin))
      .send({ ordersPollMs: 12_000 });
    expect(res.status).toBe(200);
    expect(res.body.settings).toEqual({
      ...before,
      ordersPollMs: 12_000,
      updatedAt: expect.any(String),
    });
  });
});

describe('admin settings: minimum client version', () => {
  it('accepts a plain semver version, returns it and stores it', async () => {
    // 0.0.0 is the seeded default, so it would pass even if the field were ignored. The 9.9.9 header keeps this
    // client above the minimum it sets, so the restore below is not gated with a 426.
    const patch = (minClientVersion: string) =>
      api()
        .patch('/api/admin/settings')
        .set(bearer(admin))
        .set('X-Client-Version', '9.9.9')
        .send({ minClientVersion });
    const stored = async () =>
      (
        await supabaseAdmin
          .from('site_settings')
          .select('min_client_version')
          .single()
          .throwOnError()
      ).data.min_client_version;
    try {
      const res = await patch('1.2.3');
      expect(res.status).toBe(200);
      expect(res.body.settings.minClientVersion).toBe('1.2.3');
      expect(await stored()).toBe('1.2.3');
    } finally {
      await patch('0.0.0');
    }
    expect(await stored()).toBe('0.0.0');
  });
});

describe('admin settings: the limits apply to the next request', () => {
  beforeAll(async () => {
    const { data: store } = await supabaseAdmin
      .from('stores')
      .select('id')
      .order('created_at')
      .order('id')
      .limit(1)
      .single()
      .throwOnError();
    const now = Date.now();
    const rows = Array.from({ length: 5 }, (_, i) => ({
      user_id: customer.id,
      store_id: store.id,
      store_name: 'Campus Cafe',
      customer_name: 'Settings Test',
      total_paise: 10000,
      note: `settings-${i}`,
      estimated_ready_at: new Date(now + 600_000).toISOString(),
      created_at: new Date(now + i * 1000).toISOString(),
    }));
    const { data } = await supabaseAdmin.from('orders').insert(rows).select('id').throwOnError();
    insertedOrderIds.push(...data.map((row) => row.id));
  });

  it('a new customer history limit shows up at once, newest first', async () => {
    const saved = await api()
      .patch('/api/admin/settings')
      .set(bearer(admin))
      .send({ customerOrderHistoryLimit: 3 });
    expect(saved.status).toBe(200);

    const res = await api().get('/api/orders').set(bearer(customer));
    expect(res.body.orders.map((o: { note: string }) => o.note)).toEqual([
      'settings-4',
      'settings-3',
      'settings-2',
    ]);
  });

  it('records who changed it and when', async () => {
    const before = (await api().get('/api/admin/settings').set(bearer(admin))).body.settings;
    await api()
      .patch('/api/admin/settings')
      .set(bearer(admin))
      .send({ customerOrderHistoryLimit: 50 });
    const { data } = await supabaseAdmin
      .from('site_settings')
      .select('updated_by, updated_at')
      .single()
      .throwOnError();
    expect(data.updated_by).toBe(admin.id);
    expect(Date.parse(data.updated_at)).toBeGreaterThanOrEqual(Date.parse(before.updatedAt));
  });
});
