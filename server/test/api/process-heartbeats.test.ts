// Deployment-aware activation (docs/JOBS.md "Jobs that wait for their processes"): a database job that needs a newer
// worker or API waits until one has recorded a recent heartbeat. Destructive (local only): it clears
// process_heartbeats, which a running local API or worker writes again within PROCESS_HEARTBEAT_SECONDS.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { handledEventTypes } from '../../src/domain/notifications';
import { ACCOUNT_SCHEDULED_EVENTS } from '../../src/jobs/accounts';
import { RECONCILER_EVENTS } from '../../src/jobs/reconcile';
import { API_CAPABILITIES, type HeartbeatProcess } from '../../src/utils/heartbeat';
import { supabaseAdmin } from '../../src/utils/supabase';
import { localExec, localSql } from '../setup/helpers';

const clear = () =>
  supabaseAdmin.from('process_heartbeats').delete().neq('process', '').throwOnError();
const beat = (process: HeartbeatProcess, capabilities: string[]) =>
  supabaseAdmin
    .rpc('record_heartbeat', {
      p_process: process,
      p_version: 'test',
      p_capabilities: capabilities,
    })
    .throwOnError();
const handles = async (needs: string[]) =>
  (await supabaseAdmin.rpc('processes_handle', { p_needs: needs }).throwOnError()).data;

/** The command pg_cron runs for a job, exactly as cron.job holds it. */
const command = (job: string) =>
  localSql<{ command: string }>(`select command from cron.job where jobname = '${job}'`)[0]
    ?.command ?? '';

beforeEach(clear);
afterAll(clear);

describe('processes_handle', () => {
  it('needs every process to have beaten recently with the capability', async () => {
    expect(await handles(['worker:order.expired'])).toBe(false); // nobody has beaten
    await beat('worker', ['order.expired']);
    expect(await handles(['worker:order.expired'])).toBe(true);
    expect(await handles(['worker:order.sla_breached'])).toBe(false); // a capability it lacks
    expect(await handles(['worker:order.expired', 'api:cancel.sla_breach'])).toBe(false); // no API yet
    await beat('api', ['cancel.sla_breach']);
    expect(await handles(['worker:order.expired', 'api:cancel.sla_breach'])).toBe(true);
  });

  it('stops trusting a process that stopped beating (a rollback leaves an old one that never beats)', async () => {
    await beat('worker', ['order.expired']);
    localExec(
      `update public.process_heartbeats set seen_at = now() - interval '3 minutes' where process = 'worker'`,
    );
    expect(await handles(['worker:order.expired'])).toBe(false);
  });

  it('a newer beat replaces the older one: the capabilities are the running process', async () => {
    await beat('worker', ['order.expired']);
    await beat('worker', ['order.placed']);
    expect(await handles(['worker:order.expired'])).toBe(false);
  });
});

describe('the deadline jobs wait for their processes', () => {
  it.each(['sla-breaches', 'pickup-windows'])(
    '%s runs nothing until they beat, then runs',
    async (job) => {
      const sql = command(job);
      expect(sql).toMatch(/processes_handle/);
      expect(localSql(sql)).toEqual([]); // the WHERE skipped the sweep
      await beat('worker', handledEventTypes());
      await beat('api', [...API_CAPABILITIES]);
      expect(localSql(sql)).toHaveLength(1); // the sweep ran and returned its count
    },
  );

  // The breach is the customer's right to cancel: a worker that is down (or older) must not hold it back.
  it('sla-breaches waits for the API only, never for the worker', async () => {
    const sql = command('sla-breaches');
    await beat('worker', handledEventTypes());
    expect(localSql(sql)).toEqual([]);
    await clear();
    await beat('api', [...API_CAPABILITIES]);
    expect(localSql(sql)).toHaveLength(1);
  });

  // An older worker takes sessions.sweep_due as an unknown account event and drops it (review of PR 347).
  it('end-idle-sessions emits nothing until a worker that handles it beats, then emits', async () => {
    const sql = command('end-idle-sessions');
    await beat('worker', handledEventTypes());
    await beat('api', [...API_CAPABILITIES]);
    expect(localSql(sql)).toEqual([]);
    await beat('worker', [...handledEventTypes(), ...ACCOUNT_SCHEDULED_EVENTS]);
    expect(localSql(sql)).toHaveLength(1);
  });

  // A host without the reconciler (or rolled back past it) queues nothing it would never read.
  it.each(['recon-sweep', 'recon-settlement'])(
    '%s queues nothing until a reconciler beats, then queues',
    async (job) => {
      const sql = command(job);
      expect(localSql(sql)).toEqual([]);
      await beat('worker', handledEventTypes());
      await beat('api', [...API_CAPABILITIES]);
      expect(localSql(sql)).toEqual([]);
      await beat('reconciler', [...RECONCILER_EVENTS]);
      expect(localSql(sql)).toHaveLength(1);
    },
  );

  it('every capability a scheduled job waits for is one a process advertises', () => {
    const jobs = localSql<{ command: string }>(
      `select command from cron.job where command like '%processes_handle%'`,
    );
    const needs = jobs.flatMap(({ command: sql }) =>
      [...sql.matchAll(/'((?:worker|api|reconciler):[^']+)'/g)].map((m) => m[1] ?? ''),
    );
    expect(needs.length).toBeGreaterThan(0);
    const advertised = new Set([
      ...[...handledEventTypes(), ...ACCOUNT_SCHEDULED_EVENTS].map((type) => `worker:${type}`),
      ...API_CAPABILITIES.map((name) => `api:${name}`),
      ...RECONCILER_EVENTS.map((type) => `reconciler:${type}`),
    ]);
    // A need nobody advertises would keep its job paused for ever.
    expect(needs.filter((need) => !advertised.has(need))).toEqual([]);
  });
});

describe('queue_send_delayed', () => {
  it.each([
    ['another queue', 'q_payments', 'pickup.reminder'],
    ['another message type', 'q_notifications', 'order.ready'],
  ])(
    'refuses %s: only pickup reminders and rating prompts go round emit_event',
    async (_label, queue, type) => {
      const { error } = await supabaseAdmin.rpc('queue_send_delayed', {
        p_queue: queue,
        p_message: { type, eventId: 'x' },
        p_delay_seconds: 60,
      });
      expect(error?.message).toBe('VALIDATION_ERROR');
    },
  );
});
