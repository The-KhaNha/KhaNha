// Every pgmq queue has a consumer: a queue nobody reads fills up and its events never happen (a merge once nearly
// dropped a handler from the worker's list). Local only: it lists the database's queues.
import { describe, expect, it } from 'vitest';
import { RECONCILER_HANDLERS, WORKER_HANDLERS } from '../../src/jobs/handlers';
import { localSql } from '../setup/helpers';

describe('queue consumers', () => {
  it('every queue is read by exactly one process, and every handler reads a queue that exists', () => {
    const queues = localSql<{ queue_name: string }>('select queue_name from pgmq.list_queues()')
      .map((q) => q.queue_name)
      // The runner and wrapper suites make their own q_test_* queues.
      .filter((name) => !name.startsWith('q_test_'))
      .sort();
    const read = [...WORKER_HANDLERS, ...RECONCILER_HANDLERS].map((h) => h.queue).sort();
    expect(read).toEqual([...new Set(read)]); // no queue read twice
    expect(read).toEqual(queues);
  });
});
