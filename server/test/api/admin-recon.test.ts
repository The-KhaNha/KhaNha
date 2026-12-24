// P5 PR 21: the admin's reconciliation routes. Auth, role, validation and 404 for each; resolving an exception and
// retrying a MANUAL_REVIEW refund are audited, and a repeat changes nothing. Destructive (local only).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createTestUser,
  deleteTestUser,
  expectError,
  localExec,
  testAuthMatrix,
  type TestUser,
} from '../setup/helpers';
import { auth, customer1, moveStatus, placeOrder, useOrdersFixture } from '../setup/orders';

useOrdersFixture();
let admin: TestUser;
let exceptionId: string;

beforeAll(async () => {
  admin = await createTestUser('ADMIN');
  exceptionId = randomUUID();
  localExec(
    `do $$ begin delete from public.recon_items; delete from public.recon_exceptions; delete from public.recon_runs;
      insert into public.recon_exceptions (id, kind, key, provider, detail)
      values ('${exceptionId}', 'AMOUNT_MISMATCH', 'AMOUNT_MISMATCH:fake:PAYMENT:${exceptionId}', 'fake',
              '{"theirAmountPaise": 1100, "ourAmountPaise": 1000}'); end $$`,
  );
}, 30_000);
afterAll(() => deleteTestUser(admin));

const exceptionsPath = '/api/admin/recon/exceptions';
const resolvePath = (id: string) => `${exceptionsPath}/${id}/resolve`;
const retryPath = (id: string) => `/api/admin/refunds/${id}/retry`;

testAuthMatrix('GET /api/admin/recon/exceptions', (http) => http.get(exceptionsPath));
testAuthMatrix('POST /api/admin/recon/exceptions/:id/resolve', (http) =>
  http.post(resolvePath(randomUUID())).send({ note: 'x' }),
);
testAuthMatrix('GET /api/admin/refunds', (http) => http.get('/api/admin/refunds'));
testAuthMatrix('POST /api/admin/refunds/:id/retry', (http) => http.post(retryPath(randomUUID())));

/** A store-cancelled paid order's refund, given up as MANUAL_REVIEW by its last attempt. */
async function refundInReview(): Promise<string> {
  const res = await placeOrder(customer1);
  expect(res.status).toBe(201);
  const orderId = (res.body as { order: { id: string } }).order.id;
  expect((await moveStatus(orderId, 'CANCELLED')).status).toBe(200);
  const { data } = await supabaseAdmin
    .from('refunds')
    .select('id')
    .eq('order_id', orderId)
    .single()
    .throwOnError();
  await supabaseAdmin.rpc('begin_refund_attempt', { p_refund_id: data.id }).throwOnError();
  await supabaseAdmin
    .rpc('mark_refund_retry', { p_refund_id: data.id, p_error: 'Error: test', p_give_up: true })
    .throwOnError();
  return data.id;
}

const audits = async (entityId: string, action: string) =>
  (
    await supabaseAdmin
      .from('audit_log')
      .select('actor_type, actor_id, changes')
      .eq('entity_id', entityId)
      .eq('action', action)
      .throwOnError()
  ).data;

describe('admin reconciliation routes', () => {
  it('403 FORBIDDEN for a customer on every route', async () => {
    const as = auth(customer1.token);
    expectError(await api().get(exceptionsPath).set(as), 403, 'FORBIDDEN');
    expectError(
      await api().post(resolvePath(exceptionId)).set(as).send({ note: 'done' }),
      403,
      'FORBIDDEN',
    );
    expectError(await api().get('/api/admin/refunds').set(as), 403, 'FORBIDDEN');
    expectError(await api().post(retryPath(randomUUID())).set(as), 403, 'FORBIDDEN');
  });

  it('400 for a bad filter or note', async () => {
    const as = auth(admin.token);
    expectError(await api().get(`${exceptionsPath}?status=all`).set(as), 400, 'VALIDATION_ERROR');
    expectError(await api().get('/api/admin/refunds?state=LOST').set(as), 400, 'VALIDATION_ERROR');
    expectError(
      await api().post(resolvePath(exceptionId)).set(as).send({}),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await api().post(resolvePath(exceptionId)).set(as).send({ note: '   ' }),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await api()
        .post(resolvePath(exceptionId))
        .set(as)
        .send({ note: 'x'.repeat(501) }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('404 for an unknown or malformed id', async () => {
    const as = auth(admin.token);
    expectError(
      await api().post(resolvePath(randomUUID())).set(as).send({ note: 'done' }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await api().post(resolvePath('nope')).set(as).send({ note: 'done' }),
      404,
      'NOT_FOUND',
    );
    expectError(await api().post(retryPath(randomUUID())).set(as), 404, 'NOT_FOUND');
    expectError(await api().post(retryPath('nope')).set(as), 404, 'NOT_FOUND');
  });

  it('lists the open exception, resolves it with an audited note, and a repeat changes nothing', async () => {
    const as = auth(admin.token);
    const open = await api().get(exceptionsPath).set(as);
    expect(open.status).toBe(200);
    expect(open.headers['cache-control']).toBe('no-store');
    expect(open.body.exceptions).toEqual([
      expect.objectContaining({ id: exceptionId, kind: 'AMOUNT_MISMATCH', resolvedAt: null }),
    ]);

    const res = await api()
      .post(resolvePath(exceptionId))
      .set(as)
      .send({ note: '  Provider corrected it.  ' });
    expect(res.status).toBe(200);
    expect(res.body.exception).toMatchObject({
      id: exceptionId,
      resolvedAt: expect.any(String),
      resolvedBy: admin.id,
      resolutionNote: 'Provider corrected it.',
    });
    const again = await api().post(resolvePath(exceptionId)).set(as).send({ note: 'Another note' });
    expect(again.status).toBe(200);
    expect(again.body.exception.resolutionNote).toBe('Provider corrected it.');

    const rows = await audits(exceptionId, 'recon_exception.resolved');
    expect(rows).toEqual([expect.objectContaining({ actor_type: 'USER', actor_id: admin.id })]);
    expect((await api().get(exceptionsPath).set(as)).body.exceptions).toEqual([]);
    const resolved = await api().get(`${exceptionsPath}?status=resolved`).set(as);
    expect(resolved.body.exceptions).toEqual([expect.objectContaining({ id: exceptionId })]);
  });

  it('retries a MANUAL_REVIEW refund (audited, one refund.requested), a repeat changes nothing, a processed one is 409', async () => {
    const as = auth(admin.token);
    const refundId = await refundInReview();
    const review = await api().get('/api/admin/refunds?state=MANUAL_REVIEW').set(as);
    expect(review.status).toBe(200);
    expect(review.body.refunds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: refundId, state: 'MANUAL_REVIEW', lastError: 'Error: test' }),
      ]),
    );

    const events = async () =>
      (
        await supabaseAdmin
          .from('domain_events')
          .select('actor')
          .eq('type', 'refund.requested')
          .eq('aggregate_id', refundId)
          // Oldest first: after[1] is the retry's (rows come back in no set order).
          .order('occurred_at')
          .throwOnError()
      ).data;
    expect(await events()).toHaveLength(1);
    const res = await api().post(retryPath(refundId)).set(as);
    expect(res.status).toBe(200);
    expect(res.body.refund).toMatchObject({ id: refundId, state: 'REQUESTED' });
    expect((await api().post(retryPath(refundId)).set(as)).status).toBe(200);
    const after = await events();
    expect(after).toHaveLength(2);
    expect(after[1]?.actor).toMatchObject({ type: 'USER', id: admin.id });
    expect(await audits(refundId, 'refund.state_changed')).toEqual([
      expect.objectContaining({
        actor_type: 'USER',
        actor_id: admin.id,
        changes: { state: ['MANUAL_REVIEW', 'REQUESTED'] },
      }),
    ]);
    // The default list is every refund not yet processed.
    const open = await api().get('/api/admin/refunds').set(as);
    expect(open.body.refunds).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: refundId })]),
    );

    localExec(
      `update public.refunds set state = 'PROCESSED', processed_at = now() where id = '${refundId}'`,
    );
    expectError(await api().post(retryPath(refundId)).set(as), 409, 'INVALID_STATUS_TRANSITION');
  });
});
