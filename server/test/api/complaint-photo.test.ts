// Local only: a complaint's photo (P7-B.7, PR 07b). The customer sends it for their own unanswered complaint, once; the
// worker makes one WebP without metadata; only the people who may read the complaint get its bytes, and only through the
// API: no public path, no /media route. The sweep keeps it until 90 days after the complaint closed.
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mediaStore } from '../../src/integrations/media';
import { mediaHandler, sweepMedia } from '../../src/jobs/media';
import type { QueueMessage } from '../../src/jobs/runner';
import type { TablesUpdate } from '../../src/types/database';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createStoreMember,
  createTestUser,
  deleteTestUser,
  expectError,
  testAuthMatrix,
  type TestUser,
} from '../setup/helpers';
import {
  auth,
  customer1,
  customer2,
  moveStatus,
  placeOrder,
  staff,
  storeId,
  useOrdersFixture,
} from '../setup/orders';

useOrdersFixture();

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const log = pino({ level: 'silent' });
const at = (ms: number) => new Date(Date.now() + ms);
let manager: TestUser;
let otherManager: TestUser;
let admin: TestUser;
let jpeg: Buffer;
let orderId: string;
let complaintId: string;

beforeAll(async () => {
  const { data: other } = await supabaseAdmin
    .from('stores')
    .select('id')
    .neq('id', storeId)
    .eq('is_template', false)
    .limit(1)
    .single()
    .throwOnError();
  [manager, otherManager, admin] = await Promise.all([
    createStoreMember(storeId, 'MANAGER'),
    createStoreMember(other.id, 'MANAGER'),
    createTestUser('ADMIN'),
  ]);
  // A phone's photo: rotated, and carrying who took it and where.
  jpeg = await sharp({ create: { width: 1600, height: 1000, channels: 3, background: '#c0392b' } })
    .jpeg()
    .withMetadata({
      orientation: 6,
      exif: { IFD0: { Copyright: 'secret-owner' }, IFD3: { GPSLatitude: '18/1 31/1 0/1' } },
    })
    .toBuffer();
});
const clear = () =>
  supabaseAdmin
    .from('complaints')
    .delete()
    .in('user_id', [customer1.id, customer2.id])
    .throwOnError();
afterAll(async () => {
  await clear();
  await supabaseAdmin
    .from('media_uploads')
    .delete()
    .eq('visibility', 'PRIVATE')
    .eq('store_id', storeId)
    .throwOnError();
  await Promise.all([manager, otherManager, admin].map((user) => deleteTestUser(user)));
});
beforeEach(async () => {
  await clear();
  orderId = (await placeOrder(customer1)).body.order.id;
  for (const status of ['PREPARING', 'READY', 'COLLECTED'] as const)
    expect((await moveStatus(orderId, status)).status).toBe(200);
  const res = await api()
    .post(`/api/orders/${orderId}/complaints`)
    .set(auth(customer1.token))
    .send({ kind: 'QUALITY', body: 'Cold' });
  expect(res.body.complaint.photo).toBeNull();
  complaintId = res.body.complaint.id;
});

const uploads = (id = complaintId) => `/api/complaints/${id}/photo-uploads`;
const start = (user = customer1, id = complaintId, body: object = {}) =>
  api()
    .post(uploads(id))
    .set(auth(user.token))
    .send({ contentType: 'image/jpeg', byteSize: jpeg.length, ...body });
const put = (uploadId: string, user = customer1, id = complaintId) =>
  api()
    .put(`${uploads(id)}/${uploadId}/file`)
    .set(auth(user.token))
    .set('Content-Type', 'image/jpeg')
    .send(jpeg);
const complete = (uploadId: string, user = customer1, id = complaintId) =>
  api()
    .post(`${uploads(id)}/${uploadId}/complete`)
    .set(auth(user.token))
    .send();
const photo = (user: TestUser, id = complaintId) =>
  api().get(`/api/complaints/${id}/photo`).set(auth(user.token)).buffer(true);

async function sent(): Promise<string> {
  const { uploadId } = (await start()).body;
  expect((await put(uploadId)).status).toBe(204);
  return uploadId;
}
async function attached(): Promise<string> {
  const uploadId = await sent();
  const res = await complete(uploadId);
  expect(res.status).toBe(200);
  expect(res.body.complaint).toMatchObject({ id: complaintId, photo: 'PROCESSING' });
  return uploadId;
}
/** The worker's turn with the upload, as media.uploaded would bring it. */
async function processed(uploadId: string) {
  const message: QueueMessage<{ key?: string }> = {
    msgId: 1,
    attempt: 1,
    enqueuedAt: new Date().toISOString(),
    event: {
      eventId: randomUUID(),
      type: 'media.uploaded',
      aggregateId: uploadId,
      storeId,
      payload: {},
      actor: null,
      requestId: 'test-request',
      occurredAt: new Date().toISOString(),
    },
  };
  await mediaHandler.handle(message, { log, signal: new AbortController().signal });
}
const upload = async (id: string) =>
  (await supabaseAdmin.from('media_uploads').select('*').eq('id', id).maybeSingle().throwOnError())
    .data;
const keyOf = async (id: string) => (await upload(id))?.variants as unknown as { key: string }[];
const setComplaint = (values: TablesUpdate<'complaints'>) =>
  supabaseAdmin.from('complaints').update(values).eq('id', complaintId).throwOnError();

testAuthMatrix('GET /api/complaints/:id/photo', (http) =>
  http.get(`/api/complaints/${randomUUID()}/photo`),
);
testAuthMatrix('POST /api/complaints/:id/photo-uploads', (http) =>
  http.post(`/api/complaints/${randomUUID()}/photo-uploads`),
);

describe('sending it', () => {
  it('keeps one private picture without metadata, and one event', async () => {
    const uploadId = await attached();
    await processed(uploadId);
    const row = await upload(uploadId);
    expect(row).toMatchObject({ status: 'PROCESSED', visibility: 'PRIVATE' });
    const key = `private/${complaintId}/variants/${uploadId}.webp`;
    expect(row?.variants).toEqual([{ width: 1000, height: 1600, key }]);
    // The original, with its location, is gone.
    expect(await mediaStore().size(row?.original_key ?? '')).toBeNull();

    const res = await photo(customer1);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.headers['cache-control']).toBe('private, no-store');
    const meta = await sharp(res.body as Buffer).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 1000, height: 1600 });
    expect(meta.exif).toBeUndefined();

    expect((await complete(uploadId)).body.complaint.photo).toBe('READY');
    const { data } = await supabaseAdmin
      .from('domain_events')
      .select('type')
      .eq('aggregate_id', complaintId)
      .eq('type', 'complaint.photo_added')
      .throwOnError();
    expect(data).toHaveLength(1);
  });

  it('is for the customer’s own complaint only, and an upload fits only the one it was started for', async () => {
    expectError(await start(customer2), 404, 'NOT_FOUND');
    expectError(await start(manager), 404, 'NOT_FOUND');
    expectError(await start(customer1, 'nope'), 404, 'NOT_FOUND');
    const uploadId = await sent();
    expectError(await put(uploadId, customer2), 404, 'NOT_FOUND');
    expectError(await complete(uploadId, customer2), 404, 'NOT_FOUND');
    const { body } = await api()
      .post('/api/me/complaints')
      .set(auth(customer1.token))
      .send({ kind: 'OTHER', body: 'Another', orderId });
    expectError(await complete(uploadId, customer1, body.complaint.id), 404, 'NOT_FOUND');
    // The SQL function alone refuses both too.
    for (const args of [
      { p_complaint_id: complaintId, p_user_id: customer2.id },
      { p_complaint_id: body.complaint.id, p_user_id: customer1.id },
    ]) {
      const { error } = await supabaseAdmin.rpc('attach_complaint_photo', {
        ...args,
        p_upload_id: uploadId,
      });
      expect(error?.message).toBe('NOT_FOUND');
    }
  });

  it('once, unless the first could not be processed', async () => {
    const second = await sent();
    const first = await attached();
    expectError(await start(), 400, 'UPLOAD_INVALID');
    expectError(await complete(second), 400, 'UPLOAD_INVALID');
    await supabaseAdmin
      .from('media_uploads')
      .update({ status: 'FAILED', failure: 'not a photo' })
      .eq('id', first)
      .throwOnError();
    expect((await start()).status).toBe(201);
    expect((await complete(second)).body.complaint.photo).toBe('PROCESSING');
  });

  // Uploads started and never attached are not the complaint's photo: unbounded, each completed one was a decode on the
  // single media worker (security scan F9, 23 December 2026).
  // Failed ones count too: a failed decode cost the worker as much, and the sender decides whether bytes decode (F7).
  it('at most three uploads a day for one complaint, failed ones included', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const res = await start();
      expect(res.status).toBe(201);
      ids.push(res.body.uploadId);
    }
    expectError(await start(), 400, 'UPLOAD_INVALID');
    await supabaseAdmin
      .from('media_uploads')
      .update({ status: 'FAILED', failure: 'not a photo' })
      .eq('id', ids[0]!)
      .throwOnError();
    expectError(await start(), 400, 'UPLOAD_INVALID');
  });

  it('an upload that can no longer go on the complaint is refused before it is queued for decoding', async () => {
    const second = await sent();
    await attached();
    const before = (await upload(second))?.status;
    expectError(await complete(second), 400, 'UPLOAD_INVALID');
    expect((await upload(second))?.status).toBe(before);
    const { data } = await supabaseAdmin
      .from('domain_events')
      .select('id')
      .eq('aggregate_id', second)
      .eq('type', 'media.uploaded')
      .throwOnError();
    expect(data).toEqual([]);
  });

  // A retry whose first answer was lost must still finish once the store answered (review of PR 347).
  it('the attached upload still completes again after the complaint is answered', async () => {
    const uploadId = await attached();
    const decided = await api()
      .post(`/api/stores/${storeId}/complaints/${complaintId}/decide`)
      .set(auth(manager.token))
      .send({ decision: 'PUT_RIGHT' });
    expect(decided.status).toBe(200);
    expect(decided.body.complaint.status).toBe('RESOLVED');
    expect((await complete(uploadId)).status).toBe(200);
  });

  it('not once it is answered, and not without an order', async () => {
    const uploadId = await sent();
    await api()
      .post(`/api/stores/${storeId}/complaints/${complaintId}/decide`)
      .set(auth(manager.token))
      .send({ decision: 'PUT_RIGHT' });
    expectError(await start(), 409, 'INVALID_STATUS_TRANSITION');
    expectError(await complete(uploadId), 409, 'INVALID_STATUS_TRANSITION');
    const { body } = await api()
      .post('/api/me/complaints')
      .set(auth(customer1.token))
      .send({ kind: 'OTHER', body: 'The app' });
    expectError(await start(customer1, body.complaint.id), 400, 'UPLOAD_INVALID');
  });

  it('keeps the type and size bounds', async () => {
    expectError(
      await start(customer1, complaintId, { contentType: 'image/gif' }),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await start(customer1, complaintId, { byteSize: 8 * 1024 * 1024 + 1 }),
      400,
      'VALIDATION_ERROR',
    );
  });
});

describe('who may see it', () => {
  it('who wrote it and who decides it, an admin only once it is escalated, and nobody else', async () => {
    const uploadId = await attached();
    expectError(await photo(customer1), 404, 'NOT_FOUND'); // not ready yet
    await processed(uploadId);
    for (const user of [customer1, manager]) expect((await photo(user)).status).toBe(200);
    for (const user of [staff, otherManager, customer2, admin])
      expectError(await photo(user), 404, 'NOT_FOUND');
    await setComplaint({
      status: 'ESCALATED',
      escalation_reason: 'REFUND_ASKED',
      escalated_at: at(0).toISOString(),
    });
    expect((await photo(admin)).status).toBe(200);
    // Straight to an admin: the store never sees it.
    await setComplaint({ store_id: null, escalation_reason: 'REVIEW_LIMIT' });
    expectError(await photo(manager), 404, 'NOT_FOUND');
  });

  it('never through /media, and never as a store’s own photo', async () => {
    const uploadId = await attached();
    await processed(uploadId);
    const [variant] = await keyOf(uploadId);
    const key = variant?.key ?? '';
    expect(await mediaStore().size(key)).not.toBeNull();
    expect(() => mediaStore().publicPath(key)).toThrow();
    // A public photo is served from the same folder.
    const shown = `stores/${storeId}/variants/${uploadId}.webp`;
    await mediaStore().write(shown, Buffer.from('x'), 'image/webp');
    expect((await api().get(mediaStore().publicPath(shown))).status).toBe(200);
    await mediaStore().remove(shown);
    for (const path of [
      `/media/${key}`,
      `/media/${key.replace('private', '%70rivate')}`,
      `/media/stores/../${key}`,
      `/media/stores/%2e%2e/${key}`,
    ])
      expect((await api().get(path)).body.error?.message).toMatch(/^No route matches/);
    // The manager can neither look the upload up nor put it on the menu.
    expectError(
      await api().get(`/api/stores/${storeId}/media/uploads/${uploadId}`).set(auth(manager.token)),
      404,
      'NOT_FOUND',
    );
    const item = await api()
      .post(`/api/stores/${storeId}/menu-items`)
      .set(auth(manager.token))
      .send({ name: 'Dosa', price: 80, category: 'Mains', imageUploadId: uploadId });
    expectError(item, 400, 'UPLOAD_INVALID');
  });

  it('a worker that would file it as a public photo is refused', async () => {
    const uploadId = await attached();
    const { error } = await supabaseAdmin.rpc('finish_media_upload', {
      p_upload_id: uploadId,
      p_status: 'PROCESSED',
      p_variants: [{ width: 400, height: 400, key: `stores/${storeId}/variants/a-400.webp` }],
    });
    expect(error?.code).toBe('23514');
    await processed(uploadId);
    expect((await photo(customer1)).status).toBe(200);
  });

  it('a rerun over a picture of other bytes stores and records the same one', async () => {
    const uploadId = await attached();
    const key = `private/${complaintId}/variants/${uploadId}.webp`;
    const earlier = await sharp({
      create: { width: 40, height: 30, channels: 3, background: '#000' },
    })
      .webp()
      .toBuffer();
    await mediaStore().write(key, earlier, 'image/webp');
    await processed(uploadId);
    const stored = await sharp((await mediaStore().read(key)) ?? undefined).metadata();
    expect((await upload(uploadId))?.variants).toEqual([
      { key, width: stored.width, height: stored.height },
    ]);
    expect(stored.width).not.toBe(40);
  });

  it('the database ties visibility to the key', async () => {
    const { error } = await supabaseAdmin.from('media_uploads').insert({
      store_id: storeId,
      original_key: `private/${complaintId}/uploads/${randomUUID()}.jpg`,
      content_type: 'image/jpeg',
      byte_size: 1,
    });
    expect(error?.code).toBe('23514');
  });
});

describe('the sweep', () => {
  it('keeps it until 90 days after the complaint closed', async () => {
    const uploadId = await attached();
    await processed(uploadId);
    const [variant] = await keyOf(uploadId);
    const key = variant?.key ?? '';
    await sweepMedia(at(25 * HOUR), { log });
    expect(await upload(uploadId)).not.toBeNull();
    await setComplaint({
      status: 'RESOLVED',
      resolution: 'PUT_RIGHT',
      resolved_at: at(-89 * DAY).toISOString(),
    });
    await sweepMedia(at(25 * HOUR), { log });
    expect(await mediaStore().size(key)).not.toBeNull();
    await setComplaint({ resolved_at: at(-91 * DAY).toISOString() });
    await sweepMedia(at(25 * HOUR), { log });
    expect(await upload(uploadId)).toBeNull();
    expect(await mediaStore().size(key)).toBeNull();
    expectError(await photo(customer1), 404, 'NOT_FOUND');
  });

  it('a photo that failed stays with its complaint and does not hold the sweep up', async () => {
    const uploadId = await attached();
    await supabaseAdmin
      .from('media_uploads')
      .update({
        status: 'FAILED',
        failure: 'not a photo',
        created_at: at(-900 * DAY).toISOString(),
      })
      .eq('id', uploadId)
      .throwOnError();
    const { data } = await supabaseAdmin
      .rpc('media_sweep_candidates', { p_limit: 1 })
      .throwOnError();
    expect(data.map((row) => row.upload_id)).not.toContain(uploadId);
  });

  it('one about to be swept can no longer be attached', async () => {
    const uploadId = await sent();
    await supabaseAdmin
      .from('media_uploads')
      .update({ created_at: at(-23 * HOUR - 60_000).toISOString() })
      .eq('id', uploadId)
      .throwOnError();
    expectError(await complete(uploadId), 400, 'UPLOAD_INVALID');
  });

  it('takes the picture of a job that died before recording it', async () => {
    const uploadId = await sent();
    const key = `private/${complaintId}/variants/${uploadId}.webp`;
    await mediaStore().write(key, Buffer.from('x'), 'image/webp');
    await sweepMedia(at(25 * HOUR), { log });
    expect(await mediaStore().size(key)).toBeNull();
  });

  it('counts that day from when it was started, however late it was processed', async () => {
    const uploadId = await sent();
    await supabaseAdmin
      .from('media_uploads')
      .update({
        status: 'PROCESSED',
        variants: [],
        created_at: at(-25 * HOUR).toISOString(),
        processed_at: at(-HOUR).toISOString(),
      })
      .eq('id', uploadId)
      .throwOnError();
    await sweepMedia(at(0), { log });
    expect(await upload(uploadId)).toBeNull();
  });

  it('takes one sent but never attached after a day', async () => {
    const uploadId = await sent();
    const key = (await upload(uploadId))?.original_key ?? '';
    await sweepMedia(at(23 * HOUR), { log });
    expect(await upload(uploadId)).not.toBeNull();
    await sweepMedia(at(25 * HOUR), { log });
    expect(await upload(uploadId)).toBeNull();
    expect(await mediaStore().size(key)).toBeNull();
  });
});
