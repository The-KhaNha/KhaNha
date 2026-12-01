// Destructive: creates a throwaway queue and writes dead letters (local only).
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { supabaseAdmin } from '../../src/utils/supabase';
import {
  createTestUser,
  deleteTestUser,
  localExec,
  localSql,
  type TestUser,
} from '../setup/helpers';

const Q = 'q_test_wrappers';
let operator: TestUser | undefined;

beforeAll(() => {
  localSql(`select pgmq.create('${Q}')`);
});

// A test that fails part-way leaves its message behind; the next test must not read it as its own.
afterEach(() => {
  localSql(`select pgmq.purge_queue('${Q}')`);
});

afterAll(async () => {
  await supabaseAdmin.from('job_failures').delete().eq('queue_name', Q).throwOnError();
  localSql(`select pgmq.drop_queue('${Q}')`);
  // After the job_failures rows that reference it.
  await deleteTestUser(operator);
});

function send(message: object): void {
  localSql(`select * from pgmq.send('${Q}', '${JSON.stringify(message)}')`);
}

async function read(pollSeconds = 0) {
  const { data } = await supabaseAdmin
    .rpc('queue_read', { p_queue: Q, p_vt_seconds: 30, p_qty: 10, p_poll_seconds: pollSeconds })
    .throwOnError();
  return data;
}

/**
 * A read that expects a message: pgmq shows one once its vt is at or before clock_timestamp(), and a wall clock that
 * steps backwards (WSL corrects its clock by a second or more) can hide a message sent a moment ago. Waits for it.
 */
function readVisible(pollSeconds = 0) {
  return vi.waitFor(
    async () => {
      const messages = await read(pollSeconds);
      if (messages.length === 0) throw new Error('no message visible yet');
      return messages;
    },
    { timeout: 5000, interval: 100 },
  );
}

async function depth(): Promise<number> {
  const { data } = await supabaseAdmin.rpc('queue_metrics', { p_queue: Q }).single().throwOnError();
  return data.queue_length;
}

describe('queue wrappers', () => {
  // 0 takes pgmq.read, 1 pgmq.read_with_poll, which with 0 would never read anything.
  it.each([0, 1])('a %i s poll reads a waiting message and hides it', async (poll) => {
    send({ poll });
    const messages = await readVisible(poll);
    expect(messages).toEqual([
      {
        msg_id: expect.any(Number),
        read_ct: 1,
        enqueued_at: expect.any(String),
        message: { poll },
      },
    ]);
    expect(await read()).toEqual([]); // hidden for its 30 s visibility timeout

    await supabaseAdmin
      .rpc('queue_delete', { p_queue: Q, p_msg_id: messages[0]!.msg_id })
      .throwOnError();
    expect(await depth()).toBe(0);
  });

  it('a retry brings a message back with one more read; a dead letter records it and empties the queue', async () => {
    send({ job: 'retry' });
    const first = (await readVisible())[0]!;
    await supabaseAdmin
      .rpc('queue_retry', { p_queue: Q, p_msg_id: first.msg_id, p_delay_seconds: 0 })
      .throwOnError();
    const second = (await readVisible())[0]!;
    expect(second).toMatchObject({ msg_id: first.msg_id, read_ct: 2 });
    expect(await depth()).toBe(1);

    const { data: recorded } = await supabaseAdmin
      .rpc('queue_dead_letter', {
        p_queue: Q,
        p_msg_id: second.msg_id,
        p_message: second.message,
        p_attempts: second.read_ct,
        p_error: 'handler gave up',
      })
      .throwOnError();
    expect(recorded).toBe(true);
    expect(await depth()).toBe(0);
    const { data } = await supabaseAdmin
      .from('job_failures')
      .select('queue_name, message, attempts, last_error, resolved_at')
      .eq('queue_name', Q)
      .throwOnError();
    expect(data).toEqual([
      {
        queue_name: Q,
        message: { job: 'retry' },
        attempts: 2,
        last_error: 'handler gave up',
        resolved_at: null,
      },
    ]);
  });

  it('does not dead-letter a message another reader already handled and deleted', async () => {
    send({ job: 'raced' });
    const msg = (await readVisible())[0]!;
    await supabaseAdmin.rpc('queue_delete', { p_queue: Q, p_msg_id: msg.msg_id }).throwOnError();
    const args = { p_queue: Q, p_msg_id: msg.msg_id, p_message: msg.message, p_attempts: 1 };
    const { data: recorded } = await supabaseAdmin
      .rpc('queue_dead_letter', { ...args, p_error: 'late' })
      .throwOnError();
    expect(recorded).toBe(false);
    const { data } = await supabaseAdmin.from('job_failures').select('id').eq('last_error', 'late');
    expect(data).toEqual([]);
  });

  it('p_qty limits a read, and queue_delete reports false for a missing message', async () => {
    send({ n: 1 });
    send({ n: 2 });
    send({ n: 3 });
    const { data } = await supabaseAdmin
      .rpc('queue_read', { p_queue: Q, p_vt_seconds: 30, p_qty: 2, p_poll_seconds: 0 })
      .throwOnError();
    expect(data).toHaveLength(2);
    expect(await depth()).toBe(3); // hidden messages still count as queued

    const { data: gone } = await supabaseAdmin
      .rpc('queue_delete', { p_queue: Q, p_msg_id: data[0]!.msg_id })
      .throwOnError();
    expect(gone).toBe(true);
    const { data: again } = await supabaseAdmin
      .rpc('queue_delete', { p_queue: Q, p_msg_id: data[0]!.msg_id })
      .throwOnError();
    expect(again).toBe(false);

    const rest = (await readVisible())[0]!; // the third, still visible
    for (const id of [data[1]!.msg_id, rest.msg_id]) {
      await supabaseAdmin.rpc('queue_delete', { p_queue: Q, p_msg_id: id }).throwOnError();
    }
    expect(await depth()).toBe(0);
  });

  /** Sends, reads and dead-letters one message; returns its job_failures id. */
  async function deadLetter(message: Record<string, string>): Promise<number> {
    send(message);
    const msg = (await readVisible())[0]!;
    await supabaseAdmin
      .rpc('queue_dead_letter', {
        p_queue: Q,
        p_msg_id: msg.msg_id,
        p_message: msg.message,
        p_attempts: msg.read_ct,
        p_error: 'resolve me',
      })
      .throwOnError();
    const { data } = await supabaseAdmin
      .from('job_failures')
      .select('id')
      .eq('queue_name', Q)
      .contains('message', message)
      .single()
      .throwOnError();
    return data.id;
  }

  async function resolvedAt(id: number): Promise<string | null> {
    const { data } = await supabaseAdmin
      .from('job_failures')
      .select('resolved_at')
      .eq('id', id)
      .single()
      .throwOnError();
    return data.resolved_at;
  }

  it('resolve_job_failure with replay sends the message back once and closes the row; a second call changes nothing', async () => {
    const id = await deadLetter({ job: 'replay' });
    const resolve = () =>
      supabaseAdmin.rpc('resolve_job_failure', { p_id: id, p_replay: true }).throwOnError();

    expect((await resolve()).data).toBe(true);
    expect(await resolvedAt(id)).not.toBeNull();
    expect((await resolve()).data).toBe(false);
    expect(await depth()).toBe(1); // replayed once, not twice

    const replayed = await readVisible();
    expect(replayed).toEqual([expect.objectContaining({ read_ct: 1, message: { job: 'replay' } })]);
    await supabaseAdmin
      .rpc('queue_delete', { p_queue: Q, p_msg_id: replayed[0]!.msg_id })
      .throwOnError();
  });

  it('resolve_job_failure without replay only closes the row, and records the operator when given', async () => {
    const id = await deadLetter({ job: 'close' });
    operator = await createTestUser();
    const { data } = await supabaseAdmin
      .rpc('resolve_job_failure', { p_id: id, p_replay: false, p_resolved_by: operator.id })
      .throwOnError();
    expect(data).toBe(true);
    expect(await resolvedAt(id)).not.toBeNull();
    const { data: row } = await supabaseAdmin
      .from('job_failures')
      .select('resolved_by')
      .eq('id', id)
      .single()
      .throwOnError();
    expect(row.resolved_by).toBe(operator.id);
    expect(await depth()).toBe(0);
  });

  it('resolve_job_failure refuses an unknown id', async () => {
    const { error } = await supabaseAdmin.rpc('resolve_job_failure', {
      p_id: 2_147_483_647,
      p_replay: true,
    });
    expect(error?.message).toBe('NOT_FOUND');
  });

  it('queue_metrics reports the oldest message age', async () => {
    send({ job: 'age' });
    // Back-dated, not slept: the age is computed from enqueued_at.
    // Back-dated well past the bound, so a wall clock that steps back a second or two still reads it as old.
    localExec(`update pgmq.q_${Q} set enqueued_at = now() - interval '30 seconds'`);
    const { data } = await supabaseAdmin
      .rpc('queue_metrics', { p_queue: Q })
      .single()
      .throwOnError();
    expect(data.queue_length).toBe(1);
    expect(data.oldest_msg_age_sec).toBeGreaterThanOrEqual(20);
    const msg = (await readVisible())[0]!;
    await supabaseAdmin.rpc('queue_delete', { p_queue: Q, p_msg_id: msg.msg_id }).throwOnError();
  });
});
