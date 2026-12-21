import 'dotenv/config';
import { createServer } from 'node:http';
import { accountsHandler } from './jobs/accounts';
import { healthReport, queueFields, readQueueMetrics } from './jobs/health';
import { mediaHandler } from './jobs/media';
import { notifyHandler } from './jobs/notify';
import { paymentsHandler } from './jobs/payments';
import { whatsappHandler } from './jobs/whatsapp';
import { runQueue, type JobHandler } from './jobs/runner';
import { handledEventTypes } from './domain/notifications';
import { env, refuseUnsafeProduction } from './utils/env';
import { startHeartbeat } from './utils/heartbeat';
import { logger } from './utils/logger';
import { logProcessMetrics } from './utils/processMetrics';
import { onShutdown } from './utils/shutdown';
import { APP_VERSION, GIT_COMMIT } from './utils/version';

refuseUnsafeProduction();

// The worker process (ADR-005): one loop per queue consumer, a health endpoint, and a stop that lets jobs finish.
// A consumer is added to this list (docs/JOBS.md "Handlers and the runner").
const HANDLERS: JobHandler<unknown>[] = [
  notifyHandler,
  mediaHandler,
  paymentsHandler,
  accountsHandler,
  whatsappHandler,
];

const stop = new AbortController();
const lastActiveAt = new Map(HANDLERS.map((handler) => [handler.queue, Date.now()]));
const loops = Promise.all(
  HANDLERS.map((handler) =>
    runQueue(handler, {
      signal: stop.signal,
      log: logger,
      onActive: () => lastActiveAt.set(handler.queue, Date.now()),
    }),
  ),
);
// runQueue never throws by design; if it does anyway, a worker that consumes nothing must not look alive.
loops.catch((err: unknown) => {
  logger.error({ err }, 'Worker loop crashed');
  logger.flush(() => process.exit(1));
});

const health = createServer((req, res) => {
  if (req.method !== 'GET' || req.url !== '/health') {
    res.writeHead(404).end();
    return;
  }
  void Promise.all(HANDLERS.map((handler) => readQueueMetrics(handler.queue))).then((metrics) => {
    const { status, body } = healthReport(
      HANDLERS.map((handler, i) => ({
        handler,
        lastActiveAt: lastActiveAt.get(handler.queue) ?? 0,
        metrics: metrics[i] ?? null,
      })),
      Date.now(),
    );
    res
      .writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      .end(JSON.stringify({ ...body, version: APP_VERSION, commit: GIT_COMMIT }));
  });
});
health.listen(env.WORKER_HEALTH_PORT, () => {
  logger.info(
    {
      healthPort: env.WORKER_HEALTH_PORT,
      queues: HANDLERS.map((handler) => handler.queue),
      logLevel: env.LOG_LEVEL,
      version: APP_VERSION,
      commit: GIT_COMMIT,
    },
    'Food Pickup worker running',
  );
});

const queues = HANDLERS.map((handler) => handler.queue);
logProcessMetrics(logger, env.PROCESS_METRICS_LOG_MS, async () =>
  queueFields(queues, await Promise.all(queues.map(readQueueMetrics))),
);

// What this worker can tell people about, for the database jobs that wait for it (utils/heartbeat.ts).
const stopHeartbeat = startHeartbeat('worker', handledEventTypes(), logger);

onShutdown(async () => {
  stopHeartbeat();
  // Reading stops at once; runQueue resolves when the jobs in flight have finished.
  stop.abort();
  await loops;
  await new Promise<void>((resolve) => health.close(() => resolve()));
});
