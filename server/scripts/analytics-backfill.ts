// `pnpm run analytics:backfill -- --from 2026-01-01 [--to 2026-01-31] [--production]`: marks every café's days dirty,
// and the database's every-minute sweep rebuilds them from the orders (docs/ANALYTICS.md). Safe to repeat.
// Production only with --production, which the user runs.
import { z } from 'zod';
import { env } from '../src/utils/env';
import { logger } from '../src/utils/logger';
import { supabaseAdmin } from '../src/utils/supabase';

const flag = (name: string) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};

async function main(): Promise<void> {
  const production = process.argv.includes('--production');
  if (env.APP_ENV === 'production' && !production)
    throw new Error('APP_ENV is production: pass --production to rebuild its analytics.');
  if (env.APP_ENV !== 'production' && production)
    throw new Error(`--production was passed but APP_ENV is ${env.APP_ENV}.`);

  const { from, to } = z
    .object({ from: z.iso.date(), to: z.iso.date().optional() })
    .parse({ from: flag('--from'), to: flag('--to') });
  const { data: days } = await supabaseAdmin
    // p_store_id null: every café. The generated type cannot say a parameter takes null.
    .rpc('mark_analytics_dirty', { p_store_id: null as unknown as string, p_from: from, p_to: to })
    .throwOnError();
  logger.info({ appEnv: env.APP_ENV, from, to, days }, 'Store days marked for rebuild');
}

main().catch((error: unknown) => {
  logger.error({ err: error }, 'Analytics backfill failed');
  process.exitCode = 1;
});
