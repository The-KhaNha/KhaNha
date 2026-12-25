import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACTIVE_STATUSES,
  FINISHED_STATUSES,
  HIDDEN_STATUSES,
  LISTED_STATUSES,
  ORDER_MACHINE,
  TERMINAL_STATUSES,
  exitsOf,
  refusedMoveMessage,
  sourcesOf,
  type OrderActor,
} from '../../src/domain/orderMachine';
import { ORDER_STATUSES, type OrderStatus } from '../../src/types/enums';

// The lifecycle diagram (plans/P5_PAYMENTS.md "The model P5 builds"), written out move by move so a changed machine
// fails here. Every pair of states and every actor not listed must be refused.
const MOVES: [from: OrderStatus, to: OrderStatus, by: OrderActor[]][] = [
  ['PENDING_PAYMENT', 'PLACED', ['SYSTEM']],
  ['PENDING_PAYMENT', 'AWAITING_ACCEPTANCE', ['SYSTEM']],
  ['PENDING_PAYMENT', 'ABANDONED', ['CUSTOMER', 'SYSTEM']],
  ['ABANDONED', 'PLACED', ['SYSTEM']],
  ['ABANDONED', 'AWAITING_ACCEPTANCE', ['SYSTEM']],
  ['ABANDONED', 'REJECTED', ['SYSTEM']],
  ['AWAITING_ACCEPTANCE', 'PLACED', ['STAFF']],
  ['AWAITING_ACCEPTANCE', 'REJECTED', ['STAFF', 'SYSTEM']],
  ['AWAITING_ACCEPTANCE', 'CANCELLED', ['CUSTOMER']],
  ['PLACED', 'PREPARING', ['STAFF']],
  ['PLACED', 'CANCELLED', ['STAFF', 'CUSTOMER']],
  ['PREPARING', 'READY', ['STAFF']],
  ['PREPARING', 'CANCELLED', ['STAFF', 'CUSTOMER']],
  ['READY', 'COLLECTED', ['STAFF']],
  ['READY', 'EXPIRED', ['SYSTEM']],
  ['EXPIRED', 'COLLECTED', ['STAFF']],
];
const ACTORS: OrderActor[] = ['STAFF', 'CUSTOMER', 'SYSTEM'];
const allowed = (from: OrderStatus, to: OrderStatus, by: OrderActor) =>
  MOVES.some(([f, t, actors]) => f === from && t === to && actors.includes(by));

describe('the order machine', () => {
  const cells = ORDER_STATUSES.flatMap((from) =>
    ORDER_STATUSES.flatMap((to) => ACTORS.map((by) => [from, to, by] as const)),
  );

  it.each(cells)('%s → %s by %s', (from, to, by) => {
    expect(ORDER_MACHINE[from][to]?.includes(by) ?? false).toBe(allowed(from, to, by));
    expect(exitsOf(from, by).includes(to)).toBe(allowed(from, to, by));
    expect(sourcesOf(to, by).includes(from)).toBe(allowed(from, to, by));
  });

  it('has a row for every state, and only the terminal ones have no exit', () => {
    expect(Object.keys(ORDER_MACHINE).sort()).toEqual([...ORDER_STATUSES].sort());
    expect([...TERMINAL_STATUSES].sort()).toEqual(['CANCELLED', 'COLLECTED', 'REJECTED']);
    for (const s of ORDER_STATUSES)
      expect(Object.keys(ORDER_MACHINE[s]).length === 0).toBe(TERMINAL_STATUSES.includes(s));
  });

  it('no state moves to itself, and every state is reachable from checkout', () => {
    for (const s of ORDER_STATUSES) expect(ORDER_MACHINE[s][s]).toBeUndefined();
    const reached = new Set<OrderStatus>(['PENDING_PAYMENT']);
    for (let grew = true; grew;) {
      grew = false;
      for (const from of reached)
        for (const to of Object.keys(ORDER_MACHINE[from]) as OrderStatus[])
          if (!reached.has(to)) {
            reached.add(to);
            grew = true;
          }
    }
    expect([...reached].sort()).toEqual([...ORDER_STATUSES].sort());
  });

  it('hides the unpaid and abandoned states, and splits the rest into active and finished', () => {
    expect([...HIDDEN_STATUSES].sort()).toEqual(['ABANDONED', 'PENDING_PAYMENT']);
    expect([...ACTIVE_STATUSES].sort()).toEqual([
      'AWAITING_ACCEPTANCE',
      'PLACED',
      'PREPARING',
      'READY',
    ]);
    expect([...FINISHED_STATUSES].sort()).toEqual([
      'CANCELLED',
      'COLLECTED',
      'EXPIRED',
      'REJECTED',
    ]);
    expect([...ACTIVE_STATUSES, ...FINISHED_STATUSES].sort()).toEqual([...LISTED_STATUSES].sort());
  });
});

// The client keeps its own copy of the hidden states (features/orders/orderStatus.ts) for the staff filters: a state
// hidden here and not there would be counted on the board's tabs.
describe("the client's copy", () => {
  it('HIDDEN_STATUSES in client orderStatus.ts equals the order machine', () => {
    const source = readFileSync(
      join(__dirname, '../../../client/src/features/orders/orderStatus.ts'),
      'utf8',
    );
    const literal = /export const HIDDEN_STATUSES[^=]*=\s*\[([^\]]*)\]/.exec(source)?.[1] ?? '';
    const client = [...literal.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
    expect(client.sort()).toEqual([...HIDDEN_STATUSES].sort());
  });
});

// /break (23 Dec): the staff 409 read "cannot move from CANCELLED to REJECTED", the enum's spelling.
describe('refusedMoveMessage', () => {
  it('says the move in words staff read', () => {
    expect(refusedMoveMessage(1007, 'CANCELLED', 'REJECTED')).toBe(
      'Order #1007 is cancelled, so it cannot be rejected.',
    );
    expect(refusedMoveMessage(1001, 'READY', 'PREPARING')).toBe(
      'Order #1001 is ready, so it cannot be started.',
    );
  });

  it('never shows an enum spelling for any pair', () => {
    for (const from of ORDER_STATUSES)
      for (const to of ORDER_STATUSES)
        expect(refusedMoveMessage(1, from, to)).not.toMatch(/[A-Z]{2,}|_/);
  });
});
