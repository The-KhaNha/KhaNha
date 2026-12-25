import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUDIT_ENTITY_TYPES } from '../../src/schemas/admin.schema';

// The client's AUDIT_ENTITY_TYPES (features/admin/auditRules.ts) is read as text, not imported: it is outside the
// server's rootDir. The admin's filter offers exactly what GET /api/admin/audit accepts (docs/CONFIGURATION.md).
const source = readFileSync(
  join(__dirname, '../../../client/src/features/admin/auditRules.ts'),
  'utf8',
);
const block = /export const AUDIT_ENTITY_TYPES = \[([^\]]*)\]/.exec(source)?.[1];
if (!block) throw new Error('client AUDIT_ENTITY_TYPES list not found');
const client = [...block.matchAll(/'(\w+)'/g)].map(([, type]) => type);

describe('the client audit entity types equal the server AUDIT_ENTITY_TYPES', () => {
  it('holds the same types in the same order', () => {
    expect(client).toEqual([...AUDIT_ENTITY_TYPES]);
  });
});
