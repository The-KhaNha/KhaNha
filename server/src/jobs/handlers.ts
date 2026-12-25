import { accountsHandler } from './accounts';
import { analyticsHandler } from './analytics';
import { mediaHandler } from './media';
import { notifyHandler } from './notify';
import { paymentsHandler } from './payments';
import { reconcileHandler } from './reconcile';
import type { JobHandler } from './runner';
import { whatsappHandler } from './whatsapp';

// Who consumes each queue (ADR-005; docs/JOBS.md "Handlers and the runner"). A queue no list names fills up unread:
// queue-consumers.test.ts holds every pgmq queue to one of these.

/** The worker process (worker.ts). */
export const WORKER_HANDLERS: JobHandler<unknown>[] = [
  notifyHandler,
  mediaHandler,
  paymentsHandler,
  accountsHandler,
  whatsappHandler,
  analyticsHandler,
];

/** The reconciler process (reconciler.ts): q_reconciliation only, so its work never waits behind the worker's queues. */
export const RECONCILER_HANDLERS: JobHandler<unknown>[] = [reconcileHandler];
