import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Costs, expenses and margins are private to MANAGER and OWNER (P7.2): they have their own DTOs and are never a field
// of a menu, store or order payload. Every DTO with a cost or expense field is named here; a new name is a decision.
const PRIVATE_DTOS = ['CostsDto', 'ExpenseDto', 'UnitCostDto'];

const source = readFileSync(join(__dirname, '../../src/types/api.ts'), 'utf8');
// Each exported declaration with its body: from its keyword to the next one.
const declarations = source.split(/^export /m).slice(1);
const PRIVATE_FIELD = /^\s*\w*(cost|cogs|margin|expense)\w*\??:/im;

describe('no public payload carries a cost', () => {
  it('only the private DTOs have a cost, expense or margin field', () => {
    const holders = declarations
      .filter((text) => PRIVATE_FIELD.test(text))
      .map((text) => /^(?:interface|type) (\w+)/.exec(text)?.[1]);
    expect(holders.sort()).toEqual(expect.arrayContaining(['CostsDto', 'UnitCostDto']));
    expect(holders.filter((name) => !PRIVATE_DTOS.includes(String(name)))).toEqual([]);
  });

  it('no other DTO embeds a private one', () => {
    const embedding = declarations
      .filter((text) => !PRIVATE_DTOS.some((name) => text.startsWith(`interface ${name} `)))
      .filter((text) => PRIVATE_DTOS.some((name) => new RegExp(`\\b${name}\\b`).test(text)));
    expect(embedding).toEqual([]);
  });
});
