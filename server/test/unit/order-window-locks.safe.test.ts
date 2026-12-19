import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The lock order between a pre-order save and the nightly fill (P7-B PR 09). The fill holds window rows FOR SHARE and
// then inserts runs, whose foreign key takes a key-share lock on the store; a save that held its store FOR UPDATE while
// waiting on that window deadlocked (seen with two psql sessions). Concurrency cannot be driven from supabase-js, so
// the lock modes themselves are pinned here.
const sql = readFileSync(
  join(__dirname, '../../supabase/migrations/20261218142543_order_windows.sql'),
  'utf8',
);
const body = (name: string): string => {
  const start = sql.indexOf(`create function public.${name}(`);
  if (start < 0) throw new Error(`${name} not found`);
  return sql.slice(start, sql.indexOf('\n$$;', start));
};
const code = (text: string) => text.replace(/--.*$/gm, '');

describe('pre-order lock order', () => {
  it("the save's store lock lets a run's foreign-key check through", () => {
    const save = code(body('save_order_window'));
    expect(save).toMatch(/from public\.stores where id = p_store_id for no key update;/);
    expect(save).not.toMatch(/public\.stores[^;]*for update/);
  });

  it('the fill locks windows only, never a store row', () => {
    const fill = code(body('fill_order_window_runs'));
    expect(fill).toMatch(/from public\.order_windows w[\s\S]*for share;/);
    expect(fill).not.toMatch(/public\.stores/);
  });
});
