import 'dotenv/config';
import { accountsHandler } from './jobs/accounts';
import { mediaHandler } from './jobs/media';
import { notifyHandler } from './jobs/notify';
import { paymentsHandler } from './jobs/payments';
import { startJobProcess } from './jobs/process';
import { env, refuseUnsafeProduction } from './utils/env';

refuseUnsafeProduction();

// The worker process (ADR-005). A consumer is added to this list (docs/JOBS.md "Handlers and the runner").
startJobProcess(
  'worker',
  [notifyHandler, mediaHandler, paymentsHandler, accountsHandler],
  env.WORKER_HEALTH_PORT,
);
