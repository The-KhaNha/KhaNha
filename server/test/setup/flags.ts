import { afterAll, beforeAll } from 'vitest';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';

/** Sets a feature flag for the whole file and puts it back afterwards; the flags read cache is cleared both times. */
export function useFlag(key: string, enabled: boolean): void {
  let before: boolean | undefined;
  const set = async (value: boolean) => {
    await supabaseAdmin
      .from('feature_flags')
      .update({ enabled: value })
      .eq('key', key)
      .throwOnError();
    invalidate();
  };
  beforeAll(async () => {
    const { data } = await supabaseAdmin
      .from('feature_flags')
      .select('enabled')
      .eq('key', key)
      .single()
      .throwOnError();
    before = data.enabled;
    await set(enabled);
  });
  afterAll(async () => {
    if (before !== undefined) await set(before);
  });
}
