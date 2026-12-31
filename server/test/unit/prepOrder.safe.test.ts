import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { prepOrder, type PrepOrder } from '../../src/domain/prepOrder';

const START = Date.parse('2026-12-16T06:30:00Z');

/** An order `minute` minutes in; each line is `dish`, `dish:category` or `dish:category:quantity`. */
const order = (id: string, minute: number, ...lines: string[]): PrepOrder => ({
  id,
  createdAt: new Date(START + minute * 60_000).toISOString(),
  lines: lines.map((line) => {
    const [dish = '', category, quantity] = line.split(':');
    return {
      menuItemId: dish,
      name: `Dish ${dish}`,
      category: category || null,
      quantity: Number(quantity ?? 1),
    };
  }),
});
const line = (orders: PrepOrder[], minutes: number) => {
  const places = prepOrder(orders, minutes);
  return [...places].sort(([, a], [, b]) => a.position - b.position).map(([id]) => id);
};
const batchOf = (orders: PrepOrder[], id: string, minutes = 5) =>
  prepOrder(orders, minutes).get(id)?.batch;

/** A queue of up to 25 orders over half an hour, from a menu small enough that dishes and categories repeat. */
const queues = fc
  .array(
    fc.record({
      minute: fc.integer({ min: 0, max: 30 }),
      dishes: fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 1, maxLength: 3 }),
    }),
    { maxLength: 25 },
  )
  .map((rows) =>
    rows.map(({ minute, dishes }, i) =>
      // Dishes 0-1, 2-3 and 4-5 share a category.
      order(`o${i}`, minute, ...dishes.map((dish) => `${dish}:c${Math.floor(dish / 2)}`)),
    ),
  );
const minutes = fc.integer({ min: 0, max: 30 });
const oldestFirst = (orders: PrepOrder[]) =>
  [...orders].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).map((o) => o.id);

describe('prepOrder: the line', () => {
  it('places every order exactly once, from 0', () => {
    fc.assert(
      fc.property(queues, minutes, (orders, gap) => {
        const places = prepOrder(orders, gap);
        expect([...places.keys()].sort()).toEqual(orders.map((o) => o.id).sort());
        expect([...places.values()].map((p) => p.position)).toEqual(orders.map((_, i) => i));
      }),
    );
  });

  it('is oldest first with no batches at 0, whatever was ordered', () => {
    fc.assert(
      fc.property(queues, (orders) => {
        expect(line(orders, 0)).toEqual(oldestFirst(orders));
        expect([...prepOrder(orders, 0).values()].every((p) => p.batch === null)).toBe(true);
      }),
    );
  });

  it('is oldest first with no batches when every gap is at least the setting', () => {
    fc.assert(
      fc.property(queues, fc.integer({ min: 1, max: 30 }), (orders, gap) => {
        const apart = orders.map((o, i) => ({ ...order(o.id, i * gap), lines: o.lines }));
        expect(line(apart, gap)).toEqual(apart.map((o) => o.id));
        expect([...prepOrder(apart, gap).values()].every((p) => p.batch === null)).toBe(true);
      }),
    );
  });

  it('never puts an order behind one placed the setting or more after it', () => {
    fc.assert(
      fc.property(queues, minutes, (orders, gap) => {
        const at = new Map(orders.map((o) => [o.id, Date.parse(o.createdAt)]));
        const ids = line(orders, gap);
        for (const [i, earlier] of ids.entries())
          for (const later of ids.slice(i + 1))
            expect(at.get(earlier)! - at.get(later)!).toBeLessThan(Math.max(gap * 60_000, 1));
      }),
    );
  });

  it('puts alike dishes together only within the gap', () => {
    expect(line([order('a1', 0, 'A'), order('b', 1, 'B'), order('a2', 2, 'A')], 5)).toEqual([
      'a1',
      'a2',
      'b',
    ]);
    expect(line([order('a1', 0, 'A'), order('b', 5, 'B'), order('a2', 10, 'A')], 5)).toEqual([
      'a1',
      'b',
      'a2',
    ]);
  });

  it('prefers the same dish, then the same category, then the oldest', () => {
    const orders = [
      order('first', 0, 'A:noodles'),
      order('other', 1, 'X:drinks'),
      order('category', 2, 'B:noodles'),
      order('dish', 3, 'A:noodles'),
    ];
    expect(line(orders, 5)).toEqual(['first', 'dish', 'category', 'other']);
  });

  it('gives a tie to the older order', () => {
    const orders = [
      order('first', 0, 'A'),
      order('b', 1, 'B'),
      order('late', 3, 'A'),
      order('early', 2, 'A'),
    ];
    expect(line(orders, 5)).toEqual(['first', 'early', 'late', 'b']);
  });

  it('matches a line with no category on its dish only', () => {
    const orders = [order('a', 0, 'A'), order('b', 1, 'B:c'), order('x', 2, 'X')];
    expect(line(orders, 5)).toEqual(['a', 'b', 'x']);
    expect([...prepOrder(orders, 5).values()].map((p) => p.batch)).toEqual([null, null, null]);
  });

  it("measures the gap from the group's first order, so a steady rush cannot hold the oldest back", () => {
    const rush = [order('b', 0, 'B'), ...[3, 6, 9].map((m) => order(`a${m}`, m, 'A'))];
    const orders = [order('a0', 0, 'A'), ...rush];
    expect(line(orders, 5)).toEqual(['a0', 'a3', 'b', 'a6', 'a9']);
  });
});

describe('prepOrder: the batches', () => {
  it('counts every unit of the dish the neighbours share', () => {
    const orders = [order('1', 0, 'A:c:2', 'B:d'), order('2', 1, 'X:e'), order('3', 2, 'A:c:3')];
    const batch = { kind: 'ITEM', label: 'Dish A', quantity: 5 };
    expect(batchOf(orders, '1')).toEqual(batch);
    expect(batchOf(orders, '3')).toEqual(batch);
    expect(batchOf(orders, '2')).toBeNull();
  });

  it('names the category when the dishes differ, and the dish when both would do', () => {
    const differ = [order('1', 0, 'A:noodles'), order('2', 1, 'B:noodles:2')];
    expect(batchOf(differ, '1')).toEqual({ kind: 'CATEGORY', label: 'noodles', quantity: 3 });
    const same = [order('1', 0, 'A:noodles'), order('2', 1, 'A:noodles')];
    expect(batchOf(same, '1')).toEqual({ kind: 'ITEM', label: 'Dish A', quantity: 2 });
  });

  it('names the shared dish with the most units', () => {
    const orders = [order('1', 0, 'A', 'B::2'), order('2', 1, 'A', 'B::2')];
    expect(batchOf(orders, '1')).toEqual({ kind: 'ITEM', label: 'Dish B', quantity: 4 });
  });

  it('only batches orders that really share the named dish or category, side by side', () => {
    fc.assert(
      fc.property(queues, minutes, (orders, gap) => {
        const places = prepOrder(orders, gap);
        const byId = new Map(orders.map((o) => [o.id, o]));
        const ids = [...places].sort(([, a], [, b]) => a.position - b.position).map(([id]) => id);
        ids.forEach((id, i) => {
          const batch = places.get(id)?.batch;
          if (!batch) return;
          const has = (o: PrepOrder) =>
            o.lines.some((l) => (batch.kind === 'ITEM' ? l.name : l.category) === batch.label);
          expect(has(byId.get(id)!)).toBe(true);
          const beside = [ids[i - 1], ids[i + 1]].filter(
            (other) => other !== undefined && places.get(other)?.batch === batch,
          );
          expect(beside.length).toBeGreaterThan(0);
        });
      }),
    );
  });
});
