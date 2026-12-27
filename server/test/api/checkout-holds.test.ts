import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { LIMITS } from '../../src/schemas/limits';
import { rupeesToPaise } from '../../src/utils/money';
import type { Json } from '../../src/types/database';
import { supabaseAdmin } from '../../src/utils/supabase';
import {
  localExec,
  localSql,
  resetSiteSettings,
  settle,
  waitForLock,
  type TestUser,
} from '../setup/helpers';
import { customer1, menuItem, placeOrder, storeId, useOrdersFixture } from '../setup/orders';

// P5 PR 05, the holds in SQL (create_checkout, abandon_checkout, expire_holds), at the RPC: no route calls them yet.
useOrdersFixture();

const run = promisify(execFile);
const HOUR_MS = 60 * 60 * 1000;
/** The default policy as the API would snapshot it; SQL stores it as given, so its rules do not matter here. */
const SNAPSHOT_V0 = { version: 0, template: 'STANDARD', summary: 'Standard', rules: [] };

function line(name: string, quantity = 1) {
  const item = menuItem(name);
  return {
    menu_item_id: item.id,
    name: item.name,
    quantity,
    unit_price_paise: rupeesToPaise(item.price),
    modifier_option_ids: [],
  };
}

function checkout(
  user: TestUser,
  lines: ReturnType<typeof line>[],
  extra: { p_policy_version?: number; p_policy_snapshot?: Json; p_idempotency_key?: string } = {},
) {
  return supabaseAdmin.rpc('create_checkout', {
    p_user_id: user.id,
    p_store_id: storeId,
    p_customer_name: 'Hold test',
    p_lines: lines,
    p_hold_seconds: 600,
    p_policy_version: 0,
    p_policy_snapshot: SNAPSHOT_V0,
    ...extra,
  });
}

const abandon = (orderId: string, releaseKey = false) =>
  supabaseAdmin.rpc('abandon_checkout', {
    p_order_id: orderId,
    p_reason: 'CUSTOMER_CANCELLED',
    p_release_key: releaseKey,
  });

const expireAt = (now: Date) =>
  supabaseAdmin.rpc('expire_holds', { p_now: now.toISOString(), p_limit: 1000 });

async function setStock(name: string, stock: number | null): Promise<void> {
  await supabaseAdmin
    .from('menu_items')
    .update({ stock_quantity: stock })
    .eq('id', menuItem(name).id)
    .throwOnError();
}

// A test's leftover holds would give their stock back during a later test's sweep.
afterEach(async () => {
  try {
    await expireAt(new Date(Date.now() + HOUR_MS)).throwOnError();
  } finally {
    await setStock('Blueberry Muffin', null);
  }
});

async function stockOf(name: string): Promise<number | null> {
  const { data } = await supabaseAdmin
    .from('menu_items')
    .select('stock_quantity')
    .eq('id', menuItem(name).id)
    .single()
    .throwOnError();
  return data.stock_quantity;
}

async function order(orderId: string) {
  const { data } = await supabaseAdmin
    .from('orders')
    .select(
      'status, payment_status, hold_expires_at, idempotency_key, cancellation_policy_id, policy_snapshot',
    )
    .eq('id', orderId)
    .single()
    .throwOnError();
  return data;
}

async function eventTypes(orderId: string): Promise<string[]> {
  const { data } = await supabaseAdmin
    .from('domain_events')
    .select('type')
    .eq('aggregate_id', orderId)
    .order('occurred_at')
    .throwOnError();
  return data.map((e) => e.type);
}

describe('create_checkout', () => {
  it('holds the stock on a PENDING_PAYMENT order until hold_expires_at, with the policy snapshot', async () => {
    await setStock('Blueberry Muffin', 5);
    try {
      const before = Date.now();
      const { data: orderId, error } = await checkout(customer1, [line('Blueberry Muffin', 2)]);
      expect(error).toBeNull();
      const row = await order(orderId!);
      expect(row).toMatchObject({
        status: 'PENDING_PAYMENT',
        payment_status: 'PENDING',
        cancellation_policy_id: null,
        policy_snapshot: SNAPSHOT_V0,
      });
      const holdMs = new Date(row.hold_expires_at!).getTime() - before;
      expect(holdMs).toBeGreaterThan(590_000);
      expect(holdMs).toBeLessThan(610_000);
      expect(await stockOf('Blueberry Muffin')).toBe(3);
      expect(await eventTypes(orderId!)).toEqual(['order.checkout_started']);
      // Not yet due: the sweep leaves it alone.
      expect((await expireAt(new Date())).data).toBe(0);
      expect((await order(orderId!)).status).toBe('PENDING_PAYMENT');
    } finally {
      await setStock('Blueberry Muffin', null);
    }
  });

  // Security scan 27 December 2026, F6: one customer could hold any number of unpaid checkouts, each taking stock,
  // and keep a store's limited items sold out without paying (ADR-009's bound, never built until now).
  it('refuses a checkout past max_pending_checkouts, gives its stock back, and counts neither replays nor released holds', async () => {
    await supabaseAdmin
      .from('site_settings')
      .update({ max_pending_checkouts: 2 })
      .eq('id', true)
      .throwOnError();
    await setStock('Blueberry Muffin', 10);
    try {
      const keys = [randomUUID(), randomUUID()];
      const held = [];
      for (const key of keys) {
        const { data, error } = await checkout(customer1, [line('Blueberry Muffin')], {
          p_idempotency_key: key,
        });
        expect(error).toBeNull();
        held.push(data as string);
      }
      expect(await stockOf('Blueberry Muffin')).toBe(8);

      const third = await checkout(customer1, [line('Blueberry Muffin')], {
        p_idempotency_key: randomUUID(),
      });
      expect(third.error?.message).toBe('TOO_MANY_PENDING_CHECKOUTS');
      expect(JSON.parse(third.error?.details ?? '{}').retryAfterSeconds).toBeGreaterThan(0);
      expect(await stockOf('Blueberry Muffin')).toBe(8);

      // A retried request answers with its own hold: it is not one more.
      const replay = await checkout(customer1, [line('Blueberry Muffin')], {
        p_idempotency_key: keys[0],
      });
      expect(replay.error).toBeNull();
      expect(replay.data).toBe(held[0]);

      await abandon(String(held[0])).throwOnError();
      const after = await checkout(customer1, [line('Blueberry Muffin')], {
        p_idempotency_key: randomUUID(),
      });
      expect(after.error).toBeNull();
    } finally {
      await resetSiteSettings();
      await setStock('Blueberry Muffin', null);
    }
  });

  it('two checkouts for the last unit at once: exactly one holds it', async () => {
    await setStock('Blueberry Muffin', 1);
    try {
      const results = await Promise.all([
        checkout(customer1, [line('Blueberry Muffin')]),
        checkout(customer1, [line('Blueberry Muffin')]),
      ]);
      expect(results.filter((r) => r.error === null)).toHaveLength(1);
      expect(results.filter((r) => r.error?.message === 'INSUFFICIENT_STOCK')).toHaveLength(1);
      expect(await stockOf('Blueberry Muffin')).toBe(0);
    } finally {
      await setStock('Blueberry Muffin', null);
    }
  });

  it('POLICY_CHANGED when the store saved a new policy since the quote; the version in force is recorded', async () => {
    const { data: version } = await supabaseAdmin
      .rpc('set_cancellation_policy', {
        p_store_id: storeId,
        p_template: 'STRICT',
        p_rules: [{ stage: 'READY', customerMayCancel: false, refundPercent: 0 }],
        p_summary: 'Strict',
      })
      .throwOnError();
    try {
      const stale = await checkout(customer1, [line('Cold Coffee')]);
      expect(stale.error?.message).toBe('POLICY_CHANGED');
      expect(JSON.parse(stale.error!.details)).toEqual({ storeId, version });

      const snapshot = { ...SNAPSHOT_V0, version, template: 'STRICT' };
      const { data: orderId, error } = await checkout(customer1, [line('Cold Coffee')], {
        p_policy_version: version!,
        p_policy_snapshot: snapshot,
      });
      expect(error).toBeNull();
      const row = await order(orderId!);
      expect(row.policy_snapshot).toEqual(snapshot);
      expect(row.cancellation_policy_id).not.toBeNull();
    } finally {
      // The seed does not reset policies: leave the demo store on the default for the other files.
      localExec(
        `do $$ begin
           delete from public.orders where store_id = '${storeId}' and cancellation_policy_id is not null;
           delete from public.cancellation_policies where store_id = '${storeId}';
         end $$`,
      );
    }
  });

  it('refuses a snapshot that is not of the version it names', async () => {
    const { error } = await checkout(customer1, [line('Cold Coffee')], {
      p_policy_snapshot: { ...SNAPSHOT_V0, version: 3 },
    });
    expect(error?.message).toMatch(/p_policy_snapshot must be the policy of p_policy_version/);
  });
});

describe('abandon_checkout', () => {
  it('gives the stock back once; a repeat is false and emits nothing', async () => {
    await setStock('Blueberry Muffin', 5);
    try {
      const { data: orderId } = await checkout(customer1, [line('Blueberry Muffin', 2)]);
      expect((await abandon(orderId!)).data).toBe(true);
      expect(await stockOf('Blueberry Muffin')).toBe(5);
      expect((await abandon(orderId!)).data).toBe(false);
      expect(await stockOf('Blueberry Muffin')).toBe(5);
      expect((await order(orderId!)).status).toBe('ABANDONED');
      expect(await eventTypes(orderId!)).toEqual(['order.checkout_started', 'order.abandoned']);
      const { data: lines } = await supabaseAdmin
        .from('order_items')
        .select('reserved_quantity')
        .eq('order_id', orderId!)
        .throwOnError();
      expect(lines.map((l) => l.reserved_quantity)).toEqual([0]);
    } finally {
      await setStock('Blueberry Muffin', null);
    }
  });

  it('keeps the idempotency key unless asked to release it, so a retry starts a new checkout', async () => {
    const kept = randomUUID();
    const { data: first } = await checkout(customer1, [line('Cold Coffee')], {
      p_idempotency_key: kept,
    });
    await abandon(first!);
    expect(
      (await checkout(customer1, [line('Cold Coffee')], { p_idempotency_key: kept })).data,
    ).toBe(first);

    const released = randomUUID();
    const { data: second } = await checkout(customer1, [line('Cold Coffee')], {
      p_idempotency_key: released,
    });
    await abandon(second!, true);
    expect((await order(second!)).idempotency_key).toBeNull();
    const { data: retry } = await checkout(customer1, [line('Cold Coffee')], {
      p_idempotency_key: released,
    });
    expect(retry).not.toBe(second);
    expect((await order(retry!)).status).toBe('PENDING_PAYMENT');
  });

  it('refuses an order that is no longer waiting for payment', async () => {
    const placed = await placeOrder(customer1);
    const { error } = await abandon(placed.body.order.id as string);
    expect(error?.message).toBe('INVALID_STATUS_TRANSITION');
  });

  it('a hold let go while a second checkout waits for its stock lets that checkout through', async () => {
    await setStock('Blueberry Muffin', 1);
    let releasing: Promise<unknown> = Promise.resolve();
    try {
      const { data: held } = await checkout(customer1, [line('Blueberry Muffin')]);
      expect(await stockOf('Blueberry Muffin')).toBe(0);

      // The abandon holds the item's row lock for a few seconds before it commits.
      releasing = run('pnpm', [
        'exec',
        'supabase',
        'db',
        'query',
        `do $$ begin
           perform public.abandon_checkout('${held}', 'CUSTOMER_CANCELLED');
           perform pg_advisory_xact_lock(7771);
           perform pg_sleep(4);
         end $$`,
      ]);
      waitForLock(7771, 'the abandon');

      const started = performance.now();
      const waiting = await checkout(customer1, [line('Blueberry Muffin')]);
      await releasing;
      expect(waiting.error).toBeNull();
      // It waited for the abandon, then saw the unit it gave back.
      expect(performance.now() - started).toBeGreaterThan(1000);
      expect(await stockOf('Blueberry Muffin')).toBe(0);
    } finally {
      await settle(releasing);
      await setStock('Blueberry Muffin', null);
    }
  }, 40_000);
});

describe('expire_holds', () => {
  it('abandons an expired hold and returns its stock exactly once, in full even past the stock cap', async () => {
    const cap = LIMITS.menuItem.stockMax;
    await setStock('Blueberry Muffin', 5);
    try {
      const { data: orderId } = await checkout(customer1, [line('Blueberry Muffin', 2)]);
      // Restocked to the cap while the customer was paying.
      await setStock('Blueberry Muffin', cap);

      const later = new Date(Date.now() + HOUR_MS);
      expect((await expireAt(later)).data).toBeGreaterThanOrEqual(1);
      expect(await stockOf('Blueberry Muffin')).toBe(cap + 2);
      expect((await order(orderId!)).status).toBe('ABANDONED');

      expect((await expireAt(later)).data).toBe(0);
      expect(await stockOf('Blueberry Muffin')).toBe(cap + 2);
      const { data: events } = await supabaseAdmin
        .from('domain_events')
        .select('type, actor, payload')
        .eq('aggregate_id', orderId!)
        .eq('type', 'order.abandoned')
        .throwOnError();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        actor: { type: 'SCHEDULER' },
        payload: { from: 'PENDING_PAYMENT', to: 'ABANDONED', reason: 'HOLD_EXPIRED' },
      });
    } finally {
      await setStock('Blueberry Muffin', null);
    }
  });

  it('runs every minute from pg_cron, and the run history is trimmed nightly', () => {
    const jobs = localSql<{ jobname: string; schedule: string }>(
      "select jobname, schedule from cron.job where jobname in ('order-deadlines', 'purge-cron-history') order by jobname",
    );
    expect(jobs).toEqual([
      { jobname: 'order-deadlines', schedule: '* * * * *' },
      { jobname: 'purge-cron-history', schedule: '57 21 * * *' },
    ]);
  });
});

describe('holds: limits and guards', () => {
  it('expire_holds takes at most p_limit holds, oldest first, and the next run takes the rest', async () => {
    await setStock('Blueberry Muffin', 5);
    try {
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        ids.push((await checkout(customer1, [line('Blueberry Muffin')])).data!);
      }
      const later = new Date(Date.now() + HOUR_MS).toISOString();
      expect((await supabaseAdmin.rpc('expire_holds', { p_now: later, p_limit: 2 })).data).toBe(2);
      const statuses = await Promise.all(ids.map(async (id) => (await order(id)).status));
      expect(statuses).toEqual(['ABANDONED', 'ABANDONED', 'PENDING_PAYMENT']);
      expect((await supabaseAdmin.rpc('expire_holds', { p_now: later, p_limit: 2 })).data).toBe(1);
      expect(await stockOf('Blueberry Muffin')).toBe(5);
    } finally {
      await setStock('Blueberry Muffin', null);
    }
  });

  it('expire_holds skips a hold another transaction has locked, and takes it on the next run', async () => {
    await setStock('Blueberry Muffin', 5);
    let locking: Promise<unknown> = Promise.resolve();
    try {
      const { data: held } = await checkout(customer1, [line('Blueberry Muffin')]);
      locking = run('pnpm', [
        'exec',
        'supabase',
        'db',
        'query',
        `do $$ begin
           perform 1 from public.orders where id = '${held}' for update;
           perform pg_advisory_xact_lock(7772);
           perform pg_sleep(5);
         end $$`,
      ]);
      waitForLock(7772, 'the order lock');
      const started = performance.now();
      const later = new Date(Date.now() + HOUR_MS);
      expect((await expireAt(later)).data).toBe(0);
      // Skipped, not waited for.
      expect(performance.now() - started).toBeLessThan(3000);
      expect((await order(held!)).status).toBe('PENDING_PAYMENT');
      await locking;
      expect((await expireAt(later)).data).toBe(1);
      expect((await order(held!)).status).toBe('ABANDONED');
      expect(await stockOf('Blueberry Muffin')).toBe(5);
    } finally {
      await settle(locking);
      await setStock('Blueberry Muffin', null);
    }
  }, 40_000);

  it('purge_cron_history deletes only runs older than p_keep, measured from the injected p_now', () => {
    let output = '';
    try {
      localExec(
        `do $$
       declare v_left integer;
       begin
         insert into cron.job_run_details (runid, jobid, command, status, start_time, end_time) values
           (-7771, -777, 'x', 'succeeded', now() - interval '3 days', now() - interval '3 days'),
           (-7772, -777, 'x', 'succeeded', now() - interval '1 day', now() - interval '1 day');
         -- Judged from a p_now ten days on, both are older than two days.
         perform public.purge_cron_history(now() + interval '10 days', '2 days');
         select count(*) into v_left from cron.job_run_details where jobid = -777;
         if v_left <> 0 then raise exception 'future p_now left % rows', v_left; end if;
         insert into cron.job_run_details (runid, jobid, command, status, start_time, end_time) values
           (-7773, -777, 'x', 'succeeded', now() - interval '3 days', now() - interval '3 days'),
           (-7774, -777, 'x', 'succeeded', now() - interval '1 day', now() - interval '1 day');
         perform public.purge_cron_history(now(), '2 days');
         select count(*) into v_left from cron.job_run_details where jobid = -777;
         if v_left <> 1 then raise exception 'expected the 1-day-old row only, left %', v_left; end if;
         -- The far-future purge also deleted unrelated local runs: raising rolls the whole block back, on success too.
         raise exception 'purge_test_rolled_back';
       end $$`,
      );
    } catch (e) {
      // localExec throws with the database's own message.
      output = (e as Error).message;
    }
    // Any other message is an assertion of the block failing.
    expect(output).toMatch(/purge_test_rolled_back/);
    expect(
      localSql<{ n: number }>(
        'select count(*)::int as n from cron.job_run_details where jobid = -777',
      )[0]!.n,
    ).toBe(0);
  });

  it('the database refuses a PENDING_PAYMENT order with no hold_expires_at', async () => {
    const placed = await placeOrder(customer1);
    const { error } = await supabaseAdmin
      .from('orders')
      .update({ status: 'PENDING_PAYMENT', hold_expires_at: null })
      .eq('id', placed.body.order.id as string);
    expect(error?.message).toMatch(/orders_pending_payment_has_hold|PENDING_PAYMENT/);
  });

  it.each([119, 1801])('the database refuses hold_ttl_seconds = %i', async (value) => {
    const { error } = await supabaseAdmin
      .from('site_settings')
      .update({ hold_ttl_seconds: value })
      .not('id', 'is', null);
    expect(error?.code).toBe('23514');
  });
});

describe('the sweep and lock order', () => {
  // A sweep abandons many holds in one transaction. Each abandon locks its own order's items in id order, but those
  // locks last until the sweep commits: without locking the whole batch's items first, a sweep holding a higher id
  // and wanting a lower one deadlocks with a checkout holding the lower and wanting the higher.
  it('a sweep over holds on two items and a checkout taking both, in id order, never deadlock', async () => {
    await Promise.all([setStock('Blueberry Muffin', 5), setStock('Cold Coffee', 5)]);
    let taking: Promise<{ stdout: string }> | undefined;
    try {
      const [low, high] = ['Blueberry Muffin', 'Cold Coffee'].sort((a, b) =>
        menuItem(a).id < menuItem(b).id ? -1 : 1,
      ) as [string, string];
      // The older hold (swept first) is on the higher id, the newer on the lower.
      const { data: first } = await checkout(customer1, [line(high)]);
      const { data: second } = await checkout(customer1, [line(low)]);

      // A checkout's order of taking rows: the lower id, a pause, then the higher one.
      const takingRun = run('pnpm', [
        'exec',
        'supabase',
        'db',
        'query',
        `do $$ begin
           perform 1 from public.menu_items where id = '${menuItem(low).id}' for no key update;
           perform pg_advisory_xact_lock(7773);
           perform pg_sleep(3);
           perform 1 from public.menu_items where id = '${menuItem(high).id}' for no key update;
         end $$`,
      ]);
      taking = takingRun;
      waitForLock(7773, 'the checkout');

      const sweep = await expireAt(new Date(Date.now() + HOUR_MS));
      // The CLI exits non-zero on a SQL error, with the error in its output.
      const taken = await takingRun.then(
        (r) => r.stdout,
        (e: { stdout?: string; message: string }) => `${e.stdout ?? ''} ${e.message}`,
      );
      expect(sweep.error).toBeNull();
      expect(taken).not.toMatch(/error/i);
      expect((await order(first!)).status).toBe('ABANDONED');
      expect((await order(second!)).status).toBe('ABANDONED');
    } finally {
      if (taking) await settle(taking);
      await setStock('Cold Coffee', null);
    }
  }, 40_000);
});

describe('holds under lock waits', () => {
  // How long the other session holds the row. The API's requests wait for it under PostgREST's lock_timeout (8 s, on
  // `authenticator`): a hold of 8 s once timed the waiting request out instead of letting it through.
  // Long enough that a request plainly waited (the tests look for over 1.5 s), well inside that limit.
  const HOLD_SECONDS = 3;

  it('holds well inside the lock_timeout the waiting request runs under', () => {
    const [row] = localSql<{ ms: number }>(
      `select extract(epoch from (split_part(c, '=', 2))::interval) * 1000 as ms
         from pg_roles, unnest(rolconfig) as c where rolname = 'authenticator' and c like 'lock_timeout=%'`,
    );
    expect(row?.ms).toBeGreaterThan(0);
    expect(HOLD_SECONDS * 1000).toBeLessThan((row?.ms ?? 0) / 2);
  });

  /** Holds the item's row lock for HOLD_SECONDS in another session; resolves when that session ends. */
  function holdItemLock(name: string, key: number) {
    return run('pnpm', [
      'exec',
      'supabase',
      'db',
      'query',
      `do $$ begin
         perform 1 from public.menu_items where id = '${menuItem(name).id}' for no key update;
         perform pg_advisory_xact_lock(${key});
         perform pg_sleep(${HOLD_SECONDS});
       end $$`,
    ]);
  }

  it('the hold starts when the checkout writes the order, not when it began waiting for stock', async () => {
    await setStock('Blueberry Muffin', 5);
    const locking = holdItemLock('Blueberry Muffin', 7774);
    try {
      waitForLock(7774, 'the item lock');
      const { data: orderId, error } = await checkout(customer1, [line('Blueberry Muffin')]);
      expect(error).toBeNull();
      const { data } = await supabaseAdmin
        .from('orders')
        .select('created_at, hold_expires_at')
        .eq('id', orderId!)
        .single()
        .throwOnError();
      // created_at is the transaction's start, before the wait; the full 600 s must remain after it.
      const holdMs =
        new Date(data.hold_expires_at!).getTime() - new Date(data.created_at).getTime();
      expect(holdMs).toBeGreaterThan(600_000 + 1500);
    } finally {
      await settle(locking);
    }
  }, 40_000);

  it('an abandon locks an item it reserved even after the item stopped being stock-tracked', async () => {
    await setStock('Blueberry Muffin', 5);
    const { data: orderId } = await checkout(customer1, [line('Blueberry Muffin')]);
    await setStock('Blueberry Muffin', null);
    const locking = holdItemLock('Blueberry Muffin', 7775);
    try {
      waitForLock(7775, 'the item lock');
      const started = performance.now();
      expect((await abandon(orderId!)).data).toBe(true);
      // It waited for the row: every reserved item is locked in id order, tracked now or not, so a sweep's or a
      // cancel's lock order cannot change under it when stock tracking is switched off.
      expect(performance.now() - started).toBeGreaterThan(1500);
      expect(await stockOf('Blueberry Muffin')).toBeNull();
    } finally {
      await settle(locking);
    }
  }, 40_000);
});
