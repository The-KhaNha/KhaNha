import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FLAG_RULES } from '../../src/domain/flagRules';

// An admin who may not be technical reads each flag's description on Feature switches. The migrations write them, a
// later one replacing an earlier; this replays them in order and checks what the screen shows today.
const dir = join(__dirname, '../../supabase/migrations');
const descriptions = new Map<string, string>();
for (const file of readdirSync(dir).sort()) {
  const sql = readFileSync(join(dir, file), 'utf8');
  for (const insert of sql.matchAll(
    /insert into public\.feature_flags \(key, description, enabled, client_visible\)\s*values([\s\S]*?);/g,
  ))
    for (const row of insert[1]!.matchAll(/\(\s*'([a-z0-9_]+)'\s*,\s*'((?:[^']|'')*)'/g))
      descriptions.set(row[1]!, row[2]!);
  for (const update of sql.matchAll(
    /update public\.feature_flags set description =\s*'((?:[^']|'')*)'\s*where key = '([a-z0-9_]+)'/g,
  ))
    descriptions.set(update[2]!, update[1]!);
}

const names = readFileSync(
  join(__dirname, '../../../client/src/features/admin/flagRules.ts'),
  'utf8',
);

describe('feature flag descriptions', () => {
  it('finds the flags the migrations create', () => {
    expect(descriptions.size).toBeGreaterThanOrEqual(14);
  });

  it('are plain words: no phase numbers, error codes, statuses or service names', () => {
    for (const [key, text] of descriptions) {
      expect(text, key).not.toMatch(
        /\bP\d|\b[A-Z]{2,}_[A-Z_]+\b|\bSES\b|\bVAPID\b|\bSupabase\b|\bAPI\b/,
      );
      expect(text.length, key).toBeLessThanOrEqual(260);
    }
  });

  it('each has an entry saying which rules it can honour, and no entry is left over', () => {
    expect(Object.keys(FLAG_RULES).sort()).toEqual([...descriptions.keys()].sort());
  });

  it('each has a plain name on the Feature switches screen', () => {
    for (const key of descriptions.keys()) expect(names, key).toMatch(new RegExp(`\\n  ${key}: '`));
  });
});
