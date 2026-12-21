import 'dotenv/config';
import { startJobProcess } from './jobs/process';
import { reconcileHandler } from './jobs/reconcile';
import { env, refuseUnsafeProduction } from './utils/env';

refuseUnsafeProduction();

// The reconciler process (ADR-005 as amended 17 November 2026; docs/JOBS.md "The reconciler"): the same image and
// runner as the worker, over q_reconciliation only, so its work never waits behind the worker's queues.
startJobProcess('reconciler', [reconcileHandler], env.RECONCILER_HEALTH_PORT);
