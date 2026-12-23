import 'dotenv/config';
import { handledEventTypes } from './domain/notifications';
import { ACCOUNT_SCHEDULED_EVENTS } from './jobs/accounts';
import { WORKER_HANDLERS } from './jobs/handlers';
import { startJobProcess } from './jobs/process';
import { env, refuseUnsafeProduction } from './utils/env';
import { startHeartbeat } from './utils/heartbeat';
import { logger } from './utils/logger';

refuseUnsafeProduction();

// What this worker can tell people about, for the database jobs that wait for it (utils/heartbeat.ts).
const stopHeartbeat = startHeartbeat(
  'worker',
  [...handledEventTypes(), ...ACCOUNT_SCHEDULED_EVENTS],
  logger,
);

// The worker process (ADR-005). A consumer is added to WORKER_HANDLERS (jobs/handlers.ts).
startJobProcess('worker', WORKER_HANDLERS, env.WORKER_HEALTH_PORT, { onStop: stopHeartbeat });
