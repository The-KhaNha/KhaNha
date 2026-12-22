import 'dotenv/config';
import { startJobProcess } from './jobs/process';
import { RECONCILER_HANDLERS } from './jobs/handlers';
import { RECONCILER_EVENTS } from './jobs/reconcile';
import { env, refuseUnsafeProduction } from './utils/env';
import { startHeartbeat } from './utils/heartbeat';
import { logger } from './utils/logger';

refuseUnsafeProduction();

// The reconciler process (ADR-005 as amended 17 November 2026; docs/JOBS.md "The reconciler"): the same image and
// runner as the worker, over q_reconciliation only, so its work never waits behind the worker's queues.
// Its beat turns its cron jobs on (docs/JOBS.md "Deployment-aware jobs"): none is queued while no reconciler runs.
const stopHeartbeat = startHeartbeat('reconciler', RECONCILER_EVENTS, logger);
startJobProcess('reconciler', RECONCILER_HANDLERS, env.RECONCILER_HEALTH_PORT, {
  onStop: stopHeartbeat,
});
