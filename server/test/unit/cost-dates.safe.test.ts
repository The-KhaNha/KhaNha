import { describe, expect, it } from 'vitest';
import {
  addExpenseSchema,
  expensesQuerySchema,
  setCostSchema,
} from '../../src/schemas/cost.schema';

// Every date the cost routes take is refused at the schema when Postgres could not cast it (year 0000, a 31 February),
// so the caller gets a 400 instead of the cast's 500.
const ITEM = '6f1c2b8e-3a4d-4e5f-8a9b-0c1d2e3f4a5b';
const BAD = ['0000-01-01', '2026-02-31', '2026-13-01'];

describe('cost route dates', () => {
  it.each(BAD)('refuses %s in every date field', (day) => {
    expect(
      setCostSchema.safeParse({ menuItemId: ITEM, unitCostPaise: 100, effectiveFrom: day }).success,
    ).toBe(false);
    expect(
      addExpenseSchema.safeParse({ id: ITEM, category: 'RENT', amountPaise: 100, incurredOn: day })
        .success,
    ).toBe(false);
    expect(expensesQuerySchema.safeParse({ from: day }).success).toBe(false);
    expect(expensesQuerySchema.safeParse({ to: day }).success).toBe(false);
  });

  it('accepts a real day, including year 0001', () => {
    expect(
      setCostSchema.safeParse({ menuItemId: ITEM, unitCostPaise: 100, effectiveFrom: '2026-12-26' })
        .success,
    ).toBe(true);
    expect(expensesQuerySchema.safeParse({ from: '0001-01-01', to: '2026-12-26' }).success).toBe(
      true,
    );
  });
});
