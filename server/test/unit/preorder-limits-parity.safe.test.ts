import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ORDER_WINDOW_LIMITS } from '../../src/schemas/limits';

// The client's PRE_ORDER_LIMITS (features/manage/preOrderRules.ts) is read as text, not imported: it is outside the
// server's rootDir. The form, the zod schema and the database check the same bounds (docs/CONFIGURATION.md).
const source = readFileSync(
  join(__dirname, '../../../client/src/features/manage/preOrderRules.ts'),
  'utf8',
);
const block = /export const PRE_ORDER_LIMITS = \{([^}]*)\}/.exec(source)?.[1];
if (!block) throw new Error('client PRE_ORDER_LIMITS block not found');
const client = Object.fromEntries(
  [...block.matchAll(/(\w+):\s*([\d_]+)/g)].map(([, key, value]) => [
    key,
    Number(value!.replace(/_/g, '')),
  ]),
);

describe('the client pre-order bounds equal the server ORDER_WINDOW_LIMITS', () => {
  it('holds the same keys and values', () => {
    expect(client).toEqual({ ...ORDER_WINDOW_LIMITS });
  });
});
