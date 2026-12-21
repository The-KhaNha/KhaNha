import { softDeleteAuthUser } from '../services/auth.service';
import type { JobHandler } from './runner';

/**
 * `q_accounts` (docs/JOBS.md "Account events"): `account.deleted` (aggregate: the profile) soft-deletes the auth user.
 * DELETE /api/me tries it first; this makes sure it lands when Supabase Auth failed then. Idempotent: a user already
 * soft-deleted is skipped. A Supabase Auth failure retries, from a minute up to an hour apart, for about a day.
 */
export const accountsHandler: JobHandler<unknown> = {
  queue: 'q_accounts',
  concurrency: 1,
  visibilityTimeoutSec: 60,
  maxAttempts: 30,
  backoff: { baseSec: 60, maxSec: 3600 },
  async handle({ event }, { log }) {
    if (event.type !== 'account.deleted') {
      log.warn({ eventType: event.type }, 'Accounts event not handled');
      return;
    }
    await softDeleteAuthUser(event.aggregateId);
  },
};
