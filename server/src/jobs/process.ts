import { createServer } from 'node:http';
import { logger } from '../utils/logger';
import { env } from '../utils/env';
import { logProcessMetrics } from '../utils/processMetrics';
import { onShutdown } from '../utils/shutdown';
import { APP_VERSION, GIT_COMMIT } from '../utils/version';
import { healthReport, queueFields, readQueueMetrics } from './health';
import { runQueue, type JobHandler } from './runner';

/**
 * A job process (ADR-005): one loop per queue consumer, a health endpoint, and a stop that lets jobs finish. The
 * worker and the reconciler are this with their own handlers and port (docs/JOBS.md "Handlers and the runner").
 */
export function startJobProcess(
  name: string,
  handlers: JobHandler<unknown>[],
  healthPort: number,
  // Run first when the process is told to stop (the worker's heartbeat): onShutdown takes one stop per process.
  { onStop }: { onStop?: () => void } = {},
): void {
  const stop = new AbortController();
  const lastActiveAt = new Map(handlers.map((handler) => [handler.queue, Date.now()]));
  const loops = Promise.all(
    handlers.map((handler) =>
      runQueue(handler, {
        signal: stop.signal,
        log: logger,
        onActive: () => lastActiveAt.set(handler.queue, Date.now()),
      }),
    ),
  );
  // runQueue never throws by design; if it does anyway, a process that consumes nothing must not look alive.
  loops.catch((err: unknown) => {
    logger.error({ err, process: name }, 'Worker loop crashed');
    logger.flush(() => process.exit(1));
  });

  const health = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/health') {
      res.writeHead(404).end();
      return;
    }
    void Promise.all(handlers.map((handler) => readQueueMetrics(handler.queue))).then((metrics) => {
      const { status, body } = healthReport(
        handlers.map((handler, i) => ({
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
  health.listen(healthPort, () => {
    logger.info(
      {
        process: name,
        healthPort,
        queues: handlers.map((handler) => handler.queue),
        logLevel: env.LOG_LEVEL,
        version: APP_VERSION,
        commit: GIT_COMMIT,
      },
      // One constant message for both processes: `process` tells them apart.
      'Food Pickup worker running',
    );
  });

  const queues = handlers.map((handler) => handler.queue);
  logProcessMetrics(logger, env.PROCESS_METRICS_LOG_MS, async () =>
    queueFields(queues, await Promise.all(queues.map(readQueueMetrics))),
  );

  onShutdown(async () => {
    onStop?.();
    // Reading stops at once; runQueue resolves when the jobs in flight have finished.
    stop.abort();
    await loops;
    await new Promise<void>((resolve) => health.close(() => resolve()));
  });
}
