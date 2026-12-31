// The double-entry ledger (P5 PR 03, docs/PAYMENTS.md "The ledger"): post_journal is its only writer, postings
// never change, and ledger_integrity() finds what must never happen. Destructive (local only): it posts money and
// reaches past the API with localExec.
import { randomUUID } from 'node:crypto';
import * as fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Enums } from '../../src/types/database';
import { supabaseAdmin } from '../../src/utils/supabase';
import { localExec } from '../setup/helpers';
import { customer1, moveStatus, placeOrder, storeId, useOrdersFixture } from '../setup/orders';

useOrdersFixture();

type Account = Enums<'ledger_account_type'>;
interface Line {
  account: Account;
  direction: 'DEBIT' | 'CREDIT';
  amountPaise: number;
  storeId?: string;
}

const line =
  (direction: Line['direction']) =>
  (account: Account, amountPaise: number, store?: string): Line => ({
    account,
    direction,
    amountPaise,
    ...(store && { storeId: store }),
  });
const dr = line('DEBIT');
const cr = line('CREDIT');

function post(
  kind: string,
  orderId: string | null,
  lines: unknown,
  key: string = randomUUID(),
  externalRef?: string | null,
) {
  return supabaseAdmin.rpc('post_journal', {
    p_kind: kind,
    // A posting with no order (a fee, a payout) is valid; the generated types never mark an argument nullable.
    p_order_id: orderId as string,
    p_lines: lines as never,
    p_idempotency_key: key,
    ...(externalRef !== undefined && { p_external_ref: externalRef as string }),
  });
}

async function transactionsWithKey(key: string) {
  const { data } = await supabaseAdmin
    .from('ledger_transactions')
    .select('id')
    .eq('idempotency_key', key)
    .throwOnError();
  return data.length;
}

async function entriesOf(transactionId: string) {
  const { data } = await supabaseAdmin
    .from('ledger_entries')
    .select('direction, amount_paise')
    .eq('transaction_id', transactionId)
    .order('id')
    .throwOnError();
  return data;
}

async function integrity() {
  const { data } = await supabaseAdmin.rpc('ledger_integrity').throwOnError();
  return data;
}

/** Balances keyed `TYPE` or `VENDOR_PAYABLE:<storeId>`, on each account's normal side. */
async function balances(): Promise<Record<string, number>> {
  const { data } = await supabaseAdmin
    .from('ledger_balances')
    .select('type, store_id, balance_paise')
    .throwOnError();
  return Object.fromEntries(
    data.map((b) => [b.store_id ? `${b.type}:${b.store_id}` : b.type, Number(b.balance_paise)]),
  );
}

/**
 * Runs SQL as the owner in a `do` block that must fail, and returns what it said. The failure rolls the block back,
 * so a test can break the ledger, read the result, and leave nothing behind.
 */
function ownerFails(sql: string): string {
  try {
    localExec(sql);
  } catch (err) {
    const { stdout, stderr, message } = err as {
      stdout?: Buffer;
      stderr?: Buffer;
      message: string;
    };
    return `${message}${String(stdout ?? '')}${String(stderr ?? '')}`;
  }
  throw new Error('expected the statement to fail');
}

/** A payment of `amountPaise` with the order's id, the first posting of every paid order. */
const paid = (amountPaise: number) => [
  dr('GATEWAY_CLEARING', amountPaise),
  cr('CUSTOMER_FUNDS', amountPaise),
];

describe('post_journal', () => {
  it('posts balanced lines as one transaction and returns its id', async () => {
    const { data: id, error } = await post('PAYMENT_CONFIRMED', null, paid(20000));
    expect(error).toBeNull();
    expect(await entriesOf(id!)).toEqual([
      { direction: 'DEBIT', amount_paise: 20000 },
      { direction: 'CREDIT', amount_paise: 20000 },
    ]);
    // Undo it the only way the ledger allows, with a reversing transaction, so the integrity check stays clean.
    await post('TEST_REVERSAL', null, [
      dr('CUSTOMER_FUNDS', 20000),
      cr('GATEWAY_CLEARING', 20000),
    ]).throwOnError();
  });

  it('refuses unbalanced lines, and leaves nothing behind', async () => {
    const key = randomUUID();
    const { error } = await post(
      'PAYMENT_CONFIRMED',
      null,
      [dr('GATEWAY_CLEARING', 20000), cr('CUSTOMER_FUNDS', 19900)],
      key,
    );
    expect(error?.message).toBe('LEDGER_UNBALANCED');
    expect(JSON.parse(error!.details)).toEqual({ debitPaise: 20000, creditPaise: 19900 });
    expect(await transactionsWithKey(key)).toBe(0);
  });

  it.each([
    ['one line', [dr('GATEWAY_CLEARING', 100)]],
    ['no lines', []],
    ['not an array', { account: 'GATEWAY_CLEARING' }],
    ['a line that is not an object', ['GATEWAY_CLEARING', cr('CUSTOMER_FUNDS', 100)]],
    ['an unknown account', [dr('CASH' as Account, 100), cr('CUSTOMER_FUNDS', 100)]],
    [
      'an unknown direction',
      [{ ...dr('GATEWAY_CLEARING', 100), direction: 'LEFT' }, cr('CUSTOMER_FUNDS', 100)],
    ],
    ['a zero amount', [dr('GATEWAY_CLEARING', 0), cr('CUSTOMER_FUNDS', 0)]],
    ['a negative amount', [dr('GATEWAY_CLEARING', -100), cr('CUSTOMER_FUNDS', -100)]],
    ['a fraction of a paisa', [dr('GATEWAY_CLEARING', 100.5), cr('CUSTOMER_FUNDS', 100.5)]],
    [
      'an amount as a string',
      [{ ...dr('GATEWAY_CLEARING', 100), amountPaise: '100' }, cr('CUSTOMER_FUNDS', 100)],
    ],
    [
      'an amount past the cap',
      [dr('GATEWAY_CLEARING', 1_000_000_001), cr('CUSTOMER_FUNDS', 1_000_000_001)],
    ],
    ['VENDOR_PAYABLE with no store', [dr('CUSTOMER_FUNDS', 100), cr('VENDOR_PAYABLE', 100)]],
    [
      'VENDOR_PAYABLE for an unknown store',
      [dr('CUSTOMER_FUNDS', 100), cr('VENDOR_PAYABLE', 100, randomUUID())],
    ],
    [
      'VENDOR_PAYABLE for a store id that is not a uuid',
      [dr('CUSTOMER_FUNDS', 100), cr('VENDOR_PAYABLE', 100, 'store-1')],
    ],
    [
      'a store on a platform account',
      [dr('GATEWAY_CLEARING', 100, randomUUID()), cr('CUSTOMER_FUNDS', 100)],
    ],
  ])('refuses %s as LEDGER_INVALID, and leaves nothing behind', async (_name, lines) => {
    const key = randomUUID();
    const { error } = await post('PAYMENT_CONFIRMED', null, lines, key);
    expect(error?.message).toBe('LEDGER_INVALID');
    expect(await transactionsWithKey(key)).toBe(0);
  });

  it.each([
    ['a lower-case kind', { kind: 'payment_confirmed' }],
    ['an empty key', { key: '' }],
    ['an unknown order', { orderId: randomUUID() }],
  ])('refuses %s as LEDGER_INVALID', async (_name, args) => {
    const {
      kind = 'PAYMENT_CONFIRMED',
      key = randomUUID(),
      orderId = null,
    } = args as {
      kind?: string;
      key?: string;
      orderId?: string | null;
    };
    const { error } = await post(kind, orderId, paid(100), key);
    expect(error?.message).toBe('LEDGER_INVALID');
  });

  it('posts a repeated key once, even all at once, and returns the same transaction', async () => {
    const key = randomUUID();
    const lines = [dr('GATEWAY_FEES', 236), cr('GATEWAY_CLEARING', 236)];
    const results = await Promise.all(
      Array.from({ length: 6 }, () => post('FEE_RECORDED', null, lines, key)),
    );
    expect(results.map((r) => r.error)).toEqual(Array(6).fill(null));
    expect(new Set(results.map((r) => r.data)).size).toBe(1);
    expect(await transactionsWithKey(key)).toBe(1);
    expect(await entriesOf(results[0]!.data!)).toHaveLength(2);
  });

  it('refuses a key already posted for another kind or order', async () => {
    const key = randomUUID();
    const { data: first } = await post(
      'FEE_RECORDED',
      null,
      [dr('GATEWAY_FEES', 50), cr('GATEWAY_CLEARING', 50)],
      key,
    );
    const { error } = await post(
      'VENDOR_PAID',
      null,
      [dr('GATEWAY_FEES', 50), cr('GATEWAY_CLEARING', 50)],
      key,
    );
    expect(error?.message).toBe('LEDGER_KEY_REUSED');
    expect(JSON.parse(error!.details)).toEqual({ transactionId: first });
  });

  it("makes a store's VENDOR_PAYABLE on its first posting, once", async () => {
    const lines = [dr('PLATFORM_REVENUE', 100), cr('VENDOR_PAYABLE', 100, storeId)];
    const results = await Promise.all([
      post('TEST_TRANSFER', null, lines),
      post('TEST_TRANSFER', null, lines),
    ]);
    expect(results.map((r) => r.error)).toEqual([null, null]);
    const { data } = await supabaseAdmin
      .from('ledger_accounts')
      .select('id')
      .eq('type', 'VENDOR_PAYABLE')
      .eq('store_id', storeId)
      .throwOnError();
    expect(data).toHaveLength(1);
    await post('TEST_REVERSAL', null, [
      dr('VENDOR_PAYABLE', 200, storeId),
      cr('PLATFORM_REVENUE', 200),
    ]).throwOnError();
  });

  it('refuses a posting that names two stores, and leaves nothing behind', async () => {
    const { data: stores } = await supabaseAdmin
      .from('stores')
      .select('id')
      .order('created_at')
      .limit(2)
      .throwOnError();
    const [a, b] = stores.map((s) => s.id);
    const key = randomUUID();
    const { error } = await post(
      'ORDER_SETTLED',
      null,
      [dr('PLATFORM_REVENUE', 200), cr('VENDOR_PAYABLE', 100, a), cr('VENDOR_PAYABLE', 100, b)],
      key,
    );
    expect(error?.message).toBe('LEDGER_INVALID');
    expect(JSON.parse(error!.details)).toEqual({ reason: 'stores' });
    expect(await transactionsWithKey(key)).toBe(0);
  });
});

describe('the ledger never changes', () => {
  // Rows for the owner's updates and deletes to hit: a row trigger only fires on a row, so with an empty ledger the
  // statements would succeed on nothing, guards or not.
  beforeAll(async () => {
    await post('FEE_RECORDED', null, [
      dr('GATEWAY_FEES', 5),
      cr('GATEWAY_CLEARING', 5),
    ]).throwOnError();
  });

  it('is read-only to the secret key: no insert, update or delete', async () => {
    const { data: id } = await post('FEE_RECORDED', null, [
      dr('GATEWAY_FEES', 10),
      cr('GATEWAY_CLEARING', 10),
    ]);
    const writes = [
      supabaseAdmin.from('ledger_entries').update({ amount_paise: 1 }).eq('transaction_id', id!),
      supabaseAdmin.from('ledger_entries').delete().eq('transaction_id', id!),
      supabaseAdmin.from('ledger_transactions').update({ kind: 'X_X' }).eq('id', id!),
      supabaseAdmin.from('ledger_transactions').delete().eq('id', id!),
      supabaseAdmin.from('ledger_accounts').insert({ type: 'GATEWAY_FEES' }),
      supabaseAdmin.from('database_environment').insert({ name: 'staging' }),
    ];
    for (const { error } of await Promise.all(writes)) expect(error?.code).toBe('42501');
    expect(await entriesOf(id!)).toEqual([
      { direction: 'DEBIT', amount_paise: 10 },
      { direction: 'CREDIT', amount_paise: 10 },
    ]);
  });

  it.each([
    [
      'update an entry',
      'update public.ledger_entries set amount_paise = amount_paise + 1',
      'ledger_entries',
    ],
    ['delete an entry', 'delete from public.ledger_entries', 'ledger_entries'],
    [
      'update a transaction',
      "update public.ledger_transactions set kind = 'EDITED'",
      'ledger_transactions',
    ],
    ['delete a transaction', 'delete from public.ledger_transactions', 'ledger_transactions'],
    ['update an account', 'update public.ledger_accounts set type = type', 'ledger_accounts'],
    ['delete an account', 'delete from public.ledger_accounts', 'ledger_accounts'],
    ['truncate the entries', 'truncate public.ledger_entries', 'ledger_entries'],
    [
      'truncate the transactions',
      'truncate public.ledger_transactions cascade',
      'ledger_transactions',
    ],
  ])('refuses the owner too: %s', (_name, sql, table) => {
    // The table's own guard, not a cascade's: truncating the transactions also reaches the entries.
    expect(ownerFails(sql)).toContain(`${table} is append-only`);
  });
});

describe('ledger_integrity', () => {
  it('flags a transaction that does not balance, or has a single line', () => {
    // Only the owner, past post_journal, could write these; the failing block rolls them back.
    const out = ownerFails(`do $$
      declare t1 uuid; t2 uuid; a uuid; b uuid; v text;
      begin
        insert into public.ledger_accounts (type) values ('GATEWAY_FEES'), ('GATEWAY_CLEARING') on conflict do nothing;
        select id into a from public.ledger_accounts where type = 'GATEWAY_FEES';
        select id into b from public.ledger_accounts where type = 'GATEWAY_CLEARING';
        insert into public.ledger_transactions (kind, idempotency_key) values ('BROKEN', gen_random_uuid()::text)
          returning id into t1;
        insert into public.ledger_entries (transaction_id, account_id, direction, amount_paise)
          values (t1, a, 'DEBIT', 100), (t1, b, 'CREDIT', 99);
        insert into public.ledger_transactions (kind, idempotency_key) values ('BROKEN', gen_random_uuid()::text)
          returning id into t2;
        insert into public.ledger_entries (transaction_id, account_id, direction, amount_paise)
          values (t2, a, 'DEBIT', 100);
        select string_agg(violation, ',' order by violation) into v from public.ledger_integrity()
         where ref_id in (t1, t2);
        raise exception 'found:%', v;
      end $$`);
    expect(out).toContain('found:UNBALANCED_TRANSACTION,UNBALANCED_TRANSACTION');
  });

  it('flags REFUNDS_PAYABLE paid out before it was owed, until it is reversed', async () => {
    const { data: id } = await post('REFUND_PROCESSED', null, [
      dr('REFUNDS_PAYABLE', 700),
      cr('GATEWAY_CLEARING', 700),
    ]);
    expect(id).toBeTruthy();
    expect(await integrity()).toEqual([
      expect.objectContaining({
        violation: 'NEGATIVE_BALANCE',
        detail: { type: 'REFUNDS_PAYABLE', balancePaise: -700 },
      }),
    ]);
    await post('TEST_REVERSAL', null, [
      dr('GATEWAY_CLEARING', 700),
      cr('REFUNDS_PAYABLE', 700),
    ]).throwOnError();
    expect(await integrity()).toEqual([]);
  });

  it("checks what an order holds against its state: its total while it is being made, nothing once it's settled", async () => {
    const { body } = await placeOrder(customer1);
    const { data: order } = await supabaseAdmin
      .from('orders')
      .select('id, total_paise')
      .eq('id', body.order.id)
      .single()
      .throwOnError();
    const total = Number(order.total_paise);

    // Paid through confirm_payment (P5 PR 08), which posted PAYMENT_CONFIRMED for the total.
    expect(await integrity()).toEqual([]);

    // A part payment held for an order being made is wrong.
    const { data: extra } = await post('PAYMENT_CONFIRMED', order.id, paid(100));
    expect(await integrity()).toEqual([
      {
        violation: 'ORDER_FUNDS_MISMATCH',
        ref_id: order.id,
        detail: { status: 'PLACED', heldPaise: total + 100, expectedPaise: total },
      },
    ]);
    await post('TEST_REVERSAL', order.id, [
      dr('CUSTOMER_FUNDS', 100),
      cr('GATEWAY_CLEARING', 100),
    ]).throwOnError();
    expect(extra).toBeTruthy();
    expect(await integrity()).toEqual([]);

    // Collecting settles the store's share in the same transaction (P5 PR 18): nothing is left held.
    for (const next of ['PREPARING', 'READY', 'COLLECTED'] as const)
      await moveStatus(order.id, next).expect(200);
    const { data: settled } = await supabaseAdmin
      .from('ledger_transactions')
      .select('id')
      .eq('order_id', order.id)
      .eq('kind', 'ORDER_SETTLED')
      .throwOnError();
    expect(settled).toHaveLength(1);
    expect(await integrity()).toEqual([]);

    // Money still held for a collected order is wrong.
    await post('TEST_HELD', order.id, [
      dr('GATEWAY_CLEARING', total),
      cr('CUSTOMER_FUNDS', total),
    ]).throwOnError();
    expect(await integrity()).toEqual([
      expect.objectContaining({
        violation: 'ORDER_FUNDS_MISMATCH',
        detail: { status: 'COLLECTED', heldPaise: total, expectedPaise: 0 },
      }),
    ]);
    await post('TEST_REVERSAL', order.id, [
      dr('CUSTOMER_FUNDS', total),
      cr('GATEWAY_CLEARING', total),
    ]).throwOnError();
    expect(await integrity()).toEqual([]);
  });
});

/** The cheapest valid posting and its reversal: together they leave the books as they were. */
const fee = (amountPaise: number) => [
  dr('GATEWAY_FEES', amountPaise),
  cr('GATEWAY_CLEARING', amountPaise),
];
const unfee = (amountPaise: number) => [
  dr('GATEWAY_CLEARING', amountPaise),
  cr('GATEWAY_FEES', amountPaise),
];

describe('post_journal bounds', () => {
  it.each([
    ['AB', true],
    ['A', false],
    ['A_', true],
    ['A' + 'B'.repeat(39), true],
    ['A' + 'B'.repeat(40), false],
    ['_AB', false],
    ['A1', false],
    ['AB\n', false],
    ['', false],
  ])('kind %j is accepted: %s', async (kind, ok) => {
    const { error } = await post(kind, null, fee(1));
    if (ok) {
      expect(error).toBeNull();
      await post('TEST_REVERSAL', null, unfee(1)).throwOnError();
    } else {
      expect(error?.message).toBe('LEDGER_INVALID');
    }
  });

  it.each([
    ['a 1 character key', 1, true],
    ['a 200 character key', 200, true],
    ['a 201 character key', 201, false],
  ])('%s: accepted is %s', async (_name, length, ok) => {
    const key = `${randomUUID()}${'k'.repeat(length)}`.slice(-length);
    const { error } = await post('FEE_RECORDED', null, fee(1), key);
    if (ok) {
      expect(error).toBeNull();
      await post('TEST_REVERSAL', null, unfee(1)).throwOnError();
    } else {
      expect(error?.message).toBe('LEDGER_INVALID');
      expect(await transactionsWithKey(key)).toBe(0);
    }
  });

  it.each([
    ['absent', undefined, true],
    ['null', null, true],
    ['empty', '', false],
    ['200 characters', 'r'.repeat(200), true],
    ['201 characters', 'r'.repeat(201), false],
  ])('external_ref %s: accepted is %s', async (_name, ref, ok) => {
    const key = randomUUID();
    const { error } = await post('FEE_RECORDED', null, fee(1), key, ref);
    if (ok) {
      expect(error).toBeNull();
      const { data } = await supabaseAdmin
        .from('ledger_transactions')
        .select('external_ref')
        .eq('idempotency_key', key)
        .single()
        .throwOnError();
      expect(data.external_ref).toBe(ref ?? null);
      await post('TEST_REVERSAL', null, unfee(1)).throwOnError();
    } else {
      expect(error?.message).toBe('LEDGER_INVALID');
      expect(await transactionsWithKey(key)).toBe(0);
    }
  });

  it('a refused call beside a valid one, on different keys, posts only the valid one', async () => {
    const [okKey, badKey] = [randomUUID(), randomUUID()];
    const [good, bad] = await Promise.all([
      post('FEE_RECORDED', null, fee(3), okKey),
      post('FEE_RECORDED', null, [dr('GATEWAY_FEES', 3), cr('GATEWAY_CLEARING', 2)], badKey),
    ]);
    expect(good.error).toBeNull();
    expect(bad.error?.message).toBe('LEDGER_UNBALANCED');
    expect(await transactionsWithKey(okKey)).toBe(1);
    expect(await transactionsWithKey(badKey)).toBe(0);
    expect(await entriesOf(good.data!)).toHaveLength(2);
    await post('TEST_REVERSAL', null, unfee(3)).throwOnError();
  });
});

describe('ledger_balances sign', () => {
  // Debiting an account raises a debit-normal balance and lowers a credit-normal one.
  it.each([
    ['GATEWAY_CLEARING', 777],
    ['GATEWAY_FEES', 777],
    ['CUSTOMER_FUNDS', -777],
    ['VENDOR_PAYABLE', -777],
    ['PLATFORM_REVENUE', -777],
    ['REFUNDS_PAYABLE', -777],
  ] as const)('a debit of %s moves its balance by %i', async (type, delta) => {
    const store = type === 'VENDOR_PAYABLE' ? storeId : undefined;
    const key = store ? `${type}:${store}` : type;
    const other: Account = type === 'GATEWAY_FEES' ? 'GATEWAY_CLEARING' : 'GATEWAY_FEES';
    const before = (await balances())[key] ?? 0;
    await post('TEST_TRANSFER', null, [dr(type, 777, store), cr(other, 777)]).throwOnError();
    expect(((await balances())[key] ?? 0) - before).toBe(delta);
    await post('TEST_REVERSAL', null, [cr(type, 777, store), dr(other, 777)]).throwOnError();
    expect(((await balances())[key] ?? 0) - before).toBe(0);
  });
});

describe('ledger_integrity for a finished order', () => {
  // A cancel asks for the refund of what was paid in its own transaction (cancel_order), so the order is never left
  // holding the customer's money: it sits in REFUNDS_PAYABLE until the provider pays it back.
  it('a cancelled paid order holds nothing: its refund moved the money to REFUNDS_PAYABLE', async () => {
    const { body } = await placeOrder(customer1);
    const { data: order } = await supabaseAdmin
      .from('orders')
      .select('id, total_paise')
      .eq('id', body.order.id)
      .single()
      .throwOnError();
    const payableBefore = (await balances()).REFUNDS_PAYABLE ?? 0;
    await moveStatus(order.id, 'CANCELLED').expect(200);
    expect(await integrity()).toEqual([]);
    expect(((await balances()).REFUNDS_PAYABLE ?? 0) - payableBefore).toBe(
      Number(order.total_paise),
    );
  });
});

describe('conservation', () => {
  // The platform's own accounts and a store's: none of them is held to an order or must stay positive, so any
  // sequence of balanced postings is valid here.
  const ACCOUNTS: Account[] = [
    'GATEWAY_CLEARING',
    'VENDOR_PAYABLE',
    'PLATFORM_REVENUE',
    'GATEWAY_FEES',
  ];
  const DEBIT_NORMAL = new Set<Account>(['GATEWAY_CLEARING', 'GATEWAY_FEES']);
  const keyOf = (a: Account) => (a === 'VENDOR_PAYABLE' ? `${a}:${storeId}` : a);
  const lineOf = (account: Account, direction: Line['direction'], amountPaise: number) =>
    line(direction)(account, amountPaise, account === 'VENDOR_PAYABLE' ? storeId : undefined);
  // A transaction is one to three transfers, each a debit and a credit of the same amount.
  const transfer = fc.record({
    from: fc.constantFrom(...ACCOUNTS),
    to: fc.constantFrom(...ACCOUNTS),
    amountPaise: fc.integer({ min: 1, max: 5_000_000 }),
  });
  const transaction = fc.array(transfer, { minLength: 1, maxLength: 3 });

  it('any sequence of balanced postings moves each balance by exactly its lines, and the books still balance', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(transaction, { minLength: 1, maxLength: 4 }), async (postings) => {
        const before = await balances();
        const expected = new Map<string, number>();
        for (const transfers of postings) {
          const lines = transfers.flatMap((t) => [
            lineOf(t.from, 'DEBIT', t.amountPaise),
            lineOf(t.to, 'CREDIT', t.amountPaise),
          ]);
          await post('TEST_TRANSFER', null, lines).throwOnError();
          for (const l of lines) {
            const sign = (l.direction === 'DEBIT') === DEBIT_NORMAL.has(l.account) ? 1 : -1;
            const k = keyOf(l.account);
            expected.set(k, (expected.get(k) ?? 0) + sign * l.amountPaise);
          }
        }
        const after = await balances();
        // Every account, not only the ones the lines name: an untouched account must not move.
        for (const k of new Set([
          ...Object.keys(before),
          ...Object.keys(after),
          ...expected.keys(),
        ]))
          expect([k, (after[k] ?? 0) - (before[k] ?? 0)]).toEqual([k, expected.get(k) ?? 0]);

        // Through the API client, not localSql: a CLI process per run cost ~1.2 s and timed the property out.
        const { data: rows } = await supabaseAdmin
          .from('ledger_balances')
          .select('debit_paise, credit_paise')
          .throwOnError();
        const sum = (k: 'debit_paise' | 'credit_paise') =>
          rows.reduce((t, r) => t + Number(r[k]), 0);
        expect(sum('debit_paise')).toBe(sum('credit_paise'));
      }),
      { numRuns: 15 },
    );
  });
});

describe('at the end', () => {
  it('nothing this file posted broke an invariant', async () => {
    expect(await integrity()).toEqual([]);
  });

  it("the demo reset wipes the ledger with the orders, keeping only the platform's five empty accounts", async () => {
    // Its own order and posting to remove, so the case proves something when run alone.
    const { body } = await placeOrder(customer1);
    await post('TEST_TRANSFER', body.order.id, [
      dr('PLATFORM_REVENUE', 100),
      cr('VENDOR_PAYABLE', 100, storeId),
    ]).throwOnError();

    await supabaseAdmin.rpc('reset_demo_orders').throwOnError();
    const { count: orders } = await supabaseAdmin
      .from('orders')
      .select('*', { count: 'exact', head: true })
      .throwOnError();
    expect(orders).toBe(0);
    for (const table of ['ledger_entries', 'ledger_transactions'] as const) {
      const { count } = await supabaseAdmin
        .from(table)
        .select('*', { count: 'exact', head: true })
        .throwOnError();
      expect(count).toBe(0);
    }
    // The platform's accounts exist before any posting, so two first postings never race to create them (a
    // deadlock that would fail a payment); only a store's VENDOR_PAYABLE is made on first use.
    const { data: accounts } = await supabaseAdmin
      .from('ledger_accounts')
      .select('type, store_id')
      .throwOnError();
    expect(accounts.map((a) => [a.type, a.store_id]).sort()).toEqual(
      [
        ['CUSTOMER_FUNDS', null],
        ['GATEWAY_CLEARING', null],
        ['GATEWAY_FEES', null],
        ['PLATFORM_REVENUE', null],
        ['REFUNDS_PAYABLE', null],
      ].sort(),
    );
    // The guards are back on after the reset.
    expect(ownerFails('truncate public.ledger_entries')).toContain('append-only');
  });

  it('the demo reset refuses a database not marked local or staging, as production is', async () => {
    localExec('delete from public.database_environment');
    try {
      const { error } = await supabaseAdmin.rpc('reset_demo_orders');
      expect(error?.message).toBe('DEMO_RESET_REFUSED');
    } finally {
      localExec(
        "insert into public.database_environment (name) values ('local') on conflict do nothing",
      );
    }
    // 'production' cannot even be written.
    expect(
      ownerFails("insert into public.database_environment (name) values ('production')"),
    ).toContain('database_environment_name_check');
  });
});
