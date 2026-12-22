import type { Logger } from 'pino';
import { supabaseAdmin } from './supabase';
import { APP_VERSION } from './version';

/**
 * How often the API and the worker record what they handle (process_heartbeats). A database job that needs a newer
 * process waits for a beat within two minutes (processes_handle, 20261221160000_order_deadlines.sql): four beats, so
 * one missed beat does not pause it (heartbeat.safe.test.ts holds the two together).
 */
export const PROCESS_HEARTBEAT_SECONDS = 30;

/**
 * What this API does that a database job relies on: `cancel.sla_breach`, a customer's full-refund cancel of an order
 * found late (order.service customerCancel), which detect_sla_breaches promises. Add one when a job starts relying on
 * a new API behaviour, and gate the job on `api:<name>` (docs/JOBS.md "Jobs that wait for their processes").
 */
export const API_CAPABILITIES: readonly string[] = ['cancel.sla_breach'];

export type HeartbeatProcess = 'api' | 'worker' | 'reconciler';

type Beat = (
  process: HeartbeatProcess,
  capabilities: readonly string[],
) => PromiseLike<{ error: unknown }>;

const recordBeat: Beat = (process, capabilities) =>
  supabaseAdmin.rpc('record_heartbeat', {
    p_process: process,
    p_version: APP_VERSION,
    p_capabilities: [...capabilities],
  });

/**
 * Beats at once and then every PROCESS_HEARTBEAT_SECONDS until the returned stop. A failed beat is logged once per
 * outage (warn), and its recovery once (info): it runs forever, so never a line per beat.
 */
export function startHeartbeat(
  process: HeartbeatProcess,
  capabilities: readonly string[],
  log: Logger,
  beat: Beat = recordBeat,
): () => void {
  let failing = false;
  const tick = async () => {
    const { error } = await Promise.resolve(beat(process, capabilities)).then(
      (result) => result,
      (err: unknown) => ({ error: err }),
    );
    if (error && !failing) log.warn({ err: error, process }, 'Heartbeat failed');
    if (!error && failing) log.info({ process }, 'Heartbeat recorded again');
    failing = Boolean(error);
  };
  void tick();
  const timer = setInterval(() => void tick(), PROCESS_HEARTBEAT_SECONDS * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
