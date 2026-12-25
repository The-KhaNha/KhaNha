import { softDeleteAuthUser } from '../services/auth.service';
import { env } from '../utils/env';
import { supabaseAdmin } from '../utils/supabase';
import { SLOW_POLL_SECONDS, type JobHandler } from './runner';

/**
 * `q_accounts` (docs/JOBS.md "Account events"): `account.deleted` (aggregate: the profile) soft-deletes the auth user,
 * and `sessions.sweep_due` (daily) ends the sessions idle past SESSION_IDLE_DAYS.
 * DELETE /api/me tries it first; this makes sure it lands when Supabase Auth failed then. Idempotent: a user already
 * soft-deleted is skipped. A Supabase Auth failure retries, from a minute up to an hour apart, for about a day.
 */
/** The scheduled events accountsHandler handles: part of the worker's heartbeat, which their cron jobs wait for. */
export const ACCOUNT_SCHEDULED_EVENTS = ['sessions.sweep_due'] as const;

export const accountsHandler: JobHandler<unknown> = {
  queue: 'q_accounts',
  concurrency: 1,
  // Nobody waits on it: a minute's delay costs nothing.
  pollSeconds: SLOW_POLL_SECONDS,
  visibilityTimeoutSec: 60,
  maxAttempts: 30,
  backoff: { baseSec: 60, maxSec: 3600 },
  async handle({ event }, { log }) {
    if (event.type === 'sessions.sweep_due') {
      // Daily, from pg_cron: sessions idle past SESSION_IDLE_DAYS end even when the API never sees them again
      // (security scan F14). One that fails is retried; the next day's sweep catches up anyway.
      const { data: ended } = await supabaseAdmin
        .rpc('end_idle_sessions', { p_idle: `${env.SESSION_IDLE_DAYS} days` })
        .throwOnError();
      log.info({ ended }, 'Idle sessions ended');
      return;
    }
    if (event.type !== 'account.deleted') {
      log.warn({ eventType: event.type }, 'Accounts event not handled');
      return;
    }
    await softDeleteAuthUser(event.aggregateId);
  },
};
