import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COST_LIMITS } from '../../src/schemas/limits';

// The client's COST_LIMITS (features/manage/costRules.ts) is read as text, not imported: it is outside the server's
// rootDir. It holds the bounds a form needs; `expenseListMax` is the server's alone (docs/CONFIGURATION.md).
const source = readFileSync(
  join(__dirname, '../../../client/src/features/manage/costRules.ts'),
  'utf8',
);
const block = /export const COST_LIMITS = \{([^}]*)\}/.exec(source)?.[1];
if (!block) throw new Error('client COST_LIMITS block not found');
const client = Object.fromEntries(
  [...block.matchAll(/(\w+):\s*([\d_]+)/g)].map(([, key, value]) => [
    key,
    Number(value!.replace(/_/g, '')),
  ]),
);

describe('the client cost bounds equal the server COST_LIMITS', () => {
  it('holds the same values', () => {
    const { unitCostMaxPaise, amountMaxPaise, noteMax } = COST_LIMITS;
    expect(client).toEqual({ unitCostMaxPaise, amountMaxPaise, noteMax });
  });
});
