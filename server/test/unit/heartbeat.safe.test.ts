import { readFileSync } from 'node:fs';
import pino from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROCESS_HEARTBEAT_SECONDS, startHeartbeat } from '../../src/utils/heartbeat';

function capture() {
  const lines: { level: number; msg: string }[] = [];
  const log = pino({ level: 'debug' }, { write: (line: string) => lines.push(JSON.parse(line)) });
  return { log, lines };
}

afterEach(() => vi.useRealTimers());

describe('startHeartbeat', () => {
  it('beats at once and every PROCESS_HEARTBEAT_SECONDS until stopped', async () => {
    vi.useFakeTimers();
    const beat = vi.fn(async () => ({ error: null }));
    const stop = startHeartbeat('worker', ['order.expired'], capture().log, beat);
    expect(beat).toHaveBeenCalledTimes(1);
    expect(beat).toHaveBeenCalledWith('worker', ['order.expired']);
    await vi.advanceTimersByTimeAsync(PROCESS_HEARTBEAT_SECONDS * 1000 * 2);
    expect(beat).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(PROCESS_HEARTBEAT_SECONDS * 1000 * 2);
    expect(beat).toHaveBeenCalledTimes(3);
  });

  it('warns once per outage, a thrown beat included, and says once when it recovers', async () => {
    vi.useFakeTimers();
    const results: unknown[] = [new Error('down'), 'reject', new Error('down'), null, null];
    const beat = vi.fn(async () => {
      const next = results.shift();
      if (next === 'reject') throw new Error('network');
      return { error: next ?? null };
    });
    const { log, lines } = capture();
    const stop = startHeartbeat('api', [], log, beat);
    await vi.advanceTimersByTimeAsync(PROCESS_HEARTBEAT_SECONDS * 1000 * 4);
    stop();
    expect(lines.map((l) => [l.level, l.msg])).toEqual([
      [40, 'Heartbeat failed'],
      [30, 'Heartbeat recorded again'],
    ]);
  });
});

// processes_handle trusts a beat for p_max_age: at least three beats, so one missed or slow beat never pauses a job.
it('the database waits through several missed beats before it pauses a job', () => {
  const sql = readFileSync('supabase/migrations/20261221160000_order_deadlines.sql', 'utf8');
  const minutes = Number(/p_max_age interval default interval '(\d+) minutes'/.exec(sql)?.[1]);
  expect(minutes * 60).toBeGreaterThanOrEqual(PROCESS_HEARTBEAT_SECONDS * 3);
});
