// touch_session and purge_session_activity through their RPCs, with the clock passed as p_now (ADR-011 follow-up).
// touch_session accepts only a session live in auth.sessions, so each case signs in for one of its own.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accountsHandler } from '../../src/jobs/accounts';
import type { QueueMessage } from '../../src/jobs/runner';
import { logger } from '../../src/utils/logger';
import { supabaseAdmin } from '../../src/utils/supabase';
import {
  createTestUser,
  deleteTestUser,
  localExec,
  signInAgain,
  type TestUser,
} from '../setup/helpers';

const DAY_MS = 24 * 60 * 60 * 1000;
// A fixed clock, so "days later" never depends on when the suite runs.
const T0 = new Date('2020-01-01T12:00:00Z').getTime();
const at = (days: number): string => new Date(T0 + days * DAY_MS).toISOString();
let user: TestUser;

beforeAll(async () => {
  user = await createTestUser();
});

afterAll(async () => {
  await deleteTestUser(user); // cascades to its auth sessions and session_activity rows
});

async function touch(sessionId: string, days: number): Promise<boolean> {
  const { data } = await supabaseAdmin
    .rpc('touch_session', {
      p_session_id: sessionId,
      p_user_id: user.id,
      p_idle: '7 days',
      p_now: at(days),
    })
    .throwOnError();
  return data;
}

/** A new, live auth session of `user`. */
async function liveSession(): Promise<string> {
  return (await signInAgain(user)).sessionId;
}

/** A session_activity row written directly, for a session id auth.sessions may not hold. */
async function seen(sessionId: string, days: number): Promise<void> {
  await supabaseAdmin
    .from('session_activity')
    .upsert({ session_id: sessionId, user_id: user.id, last_seen_at: at(days) })
    .throwOnError();
}

async function lastSeen(sessionId: string): Promise<string | undefined> {
  const { data } = await supabaseAdmin
    .from('session_activity')
    .select('last_seen_at')
    .eq('session_id', sessionId)
    .maybeSingle()
    .throwOnError();
  return data ? new Date(data.last_seen_at).toISOString() : undefined;
}

describe('touch_session', () => {
  it('accepts a live session never seen, and starts its clock', async () => {
    const session = await liveSession();
    expect(await touch(session, 0)).toBe(true);
    expect(await lastSeen(session)).toBe(at(0));
  });

  it('accepts a session used within the idle window, and restarts its clock', async () => {
    const session = await liveSession();
    await touch(session, 0);
    expect(await touch(session, 6.9)).toBe(true);
    expect(await lastSeen(session)).toBe(at(6.9));
    // The week counts from the last use, not from the sign-in.
    expect(await touch(session, 13)).toBe(true);
  });

  it('refuses a session idle longer than the window, and leaves it idle', async () => {
    const session = await liveSession();
    await touch(session, 0);
    expect(await touch(session, 7.1)).toBe(false);
    expect(await lastSeen(session)).toBe(at(0));
    // Refused for good: a later request on the same session is still idle.
    expect(await touch(session, 8)).toBe(false);
  });

  it('never moves the clock backwards', async () => {
    const session = await liveSession();
    await touch(session, 2);
    expect(await touch(session, 1)).toBe(true);
    expect(await lastSeen(session)).toBe(at(2));
  });

  it('refuses a session gone from auth.sessions, even one used a moment ago, and records nothing', async () => {
    // Signed out or revoked: its access token is still valid for up to an hour.
    const recent = randomUUID();
    await seen(recent, 0);
    expect(await touch(recent, 0.01)).toBe(false);
    expect(await lastSeen(recent)).toBe(at(0));
    // And once the purge has dropped its row, it is not "never seen".
    const unknown = randomUUID();
    expect(await touch(unknown, 0)).toBe(false);
    expect(await lastSeen(unknown)).toBeUndefined();
  });
});

describe('purge_session_activity', () => {
  it('deletes the rows whose session Supabase Auth no longer holds', async () => {
    const ended = randomUUID(); // no auth.sessions row: signed out, revoked or never real
    await seen(ended, 0);
    const { data: deleted } = await supabaseAdmin.rpc('purge_session_activity').throwOnError();
    expect(deleted).toBeGreaterThanOrEqual(1);
    expect(await lastSeen(ended)).toBeUndefined();
  });

  it('keeps the row of a live session however old its last use', async () => {
    // Purging it would make the session "never seen" again, and its refresh token usable after any idle time.
    const live = await liveSession();
    await touch(live, 0); // 2020: older than any age a purge could keep
    await supabaseAdmin.rpc('purge_session_activity').throwOnError();
    expect(await lastSeen(live)).toBe(at(0));
  });
});

// Security scan F14 (23 December 2026): touch_session refuses an idle session only when the API sees it again. A refresh
// token taken from an idle device worked against Supabase Auth for good; the daily sweep (sessions.sweep_due on
// q_accounts) ends it there.
describe('end_idle_sessions', () => {
  const exists = async (sessionId: string) =>
    (
      await supabaseAdmin
        .rpc('touch_session', {
          p_session_id: sessionId,
          p_user_id: user.id,
          p_idle: '100000 days',
          p_now: new Date().toISOString(),
        })
        .throwOnError()
    ).data;

  it('ends a session idle past the window by its last request, and keeps a recent one', async () => {
    const [idle, recent] = [await liveSession(), await liveSession()];
    const now = new Date();
    await seen(idle, (now.getTime() - T0) / DAY_MS - 8);
    await seen(recent, (now.getTime() - T0) / DAY_MS - 1);
    const { data: ended } = await supabaseAdmin
      .rpc('end_idle_sessions', { p_idle: '7 days', p_now: now.toISOString() })
      .throwOnError();
    expect(ended).toBeGreaterThanOrEqual(1);
    expect(await exists(idle)).toBe(false);
    expect(await exists(recent)).toBe(true);
  });

  it('ends one the API never saw by when it began, however often it was refreshed', async () => {
    const session = await liveSession();
    // Begun eight days ago and refreshed since, with no request ever seen: the refresh does not count.
    localExec(
      `update auth.sessions set created_at = now() - interval '8 days', refreshed_at = now() where id = '${session}'`,
    );
    await supabaseAdmin
      .rpc('end_idle_sessions', { p_idle: '7 days', p_now: new Date().toISOString() })
      .throwOnError();
    expect(await exists(session)).toBe(false);
  });

  it('the daily sessions.sweep_due on q_accounts runs it with SESSION_IDLE_DAYS', async () => {
    const session = await liveSession();
    localExec(
      `update auth.sessions set created_at = now() - interval '400 days' where id = '${session}'`,
    );
    const message = {
      msgId: 1,
      attempt: 1,
      enqueuedAt: new Date().toISOString(),
      event: {
        eventId: randomUUID(),
        type: 'sessions.sweep_due',
        aggregateId: randomUUID(),
        payload: {},
      },
    } as unknown as QueueMessage<unknown>;
    await accountsHandler.handle(message, { log: logger, signal: new AbortController().signal });
    expect(await exists(session)).toBe(false);
  });
});
