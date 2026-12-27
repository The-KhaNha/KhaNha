import { describe, expect, it } from 'vitest';
import {
  chooseRun,
  preorderCancelSummary,
  preorderCancelUntil,
  RUNS_LISTED,
  runsForItem,
  type PreorderRun,
  type PreorderWindow,
} from '../../src/domain/preorder';
import { ORDER_STATUSES } from '../../src/types/enums';

const NOW = new Date('2026-12-22T06:00:00Z'); // Tue 11:30 IST
const h = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);

const run = (id: string, opens: number, cutoff: number, pickup: number): PreorderRun => ({
  id,
  opensAt: h(opens),
  cutoffAt: h(cutoff),
  pickupFrom: h(pickup),
  pickupUntil: h(pickup + 1),
});

const window = (id: string, items: string[], runs: PreorderRun[]): PreorderWindow => ({
  id,
  name: id,
  maxOrders: null,
  allowModifiers: false,
  allowNotes: false,
  items: new Map(items.map((item) => [item, { maxQty: null, fixedOptionIds: [] }])),
  runs,
});

const friday = window('friday', ['ramen', 'gyoza'], [run('fri', -1, 72, 80)]);
const saturday = window('saturday', ['ramen'], [run('sat', -1, 90, 100)]);
const later = window('later', ['mochi'], [run('mochi-1', 5, 30, 40)]);

describe('chooseRun', () => {
  it('is ordinary for a cart with no pre-order item', () => {
    expect(chooseRun([friday], ['coffee'], undefined, NOW)).toEqual({ kind: 'ORDINARY' });
  });

  it('picks the soonest open run whose window has every item when the client named none', () => {
    const choice = chooseRun([saturday, friday], ['ramen'], undefined, NOW);
    expect(choice).toMatchObject({ kind: 'RUN', run: { id: 'fri' } });
    expect(chooseRun([saturday, friday], ['ramen', 'gyoza'], undefined, NOW)).toMatchObject({
      kind: 'RUN',
      run: { id: 'fri' },
    });
  });

  it('keeps the run the client named', () => {
    expect(chooseRun([saturday, friday], ['ramen'], 'sat', NOW)).toMatchObject({
      kind: 'RUN',
      run: { id: 'sat' },
    });
  });

  it('is MIXED for a pre-order item with an ordinary one, or items of two windows', () => {
    expect(chooseRun([friday], ['ramen', 'coffee'], undefined, NOW)).toEqual({
      kind: 'MIXED',
      menuItemId: 'coffee',
    });
    expect(chooseRun([friday, later], ['gyoza', 'mochi'], undefined, NOW)).toMatchObject({
      kind: 'MIXED',
    });
    expect(chooseRun([friday], ['ramen', 'coffee'], 'fri', NOW)).toEqual({
      kind: 'MIXED',
      menuItemId: 'coffee',
    });
  });

  it('is CLOSED for a named run not open yet or unknown, and for a pre-order with no open run', () => {
    expect(chooseRun([later], ['mochi'], 'mochi-1', NOW)).toEqual({
      kind: 'CLOSED',
      runId: 'mochi-1',
    });
    expect(chooseRun([later], ['mochi'], 'gone', NOW)).toEqual({ kind: 'CLOSED', runId: 'gone' });
    expect(chooseRun([later], ['mochi'], undefined, NOW)).toEqual({
      kind: 'CLOSED',
      menuItemId: 'mochi',
    });
  });

  it('closes a run exactly at its cutoff', () => {
    const atCutoff = h(72);
    expect(chooseRun([friday], ['gyoza'], 'fri', new Date(atCutoff.getTime() - 1))).toMatchObject({
      kind: 'RUN',
    });
    expect(chooseRun([friday], ['gyoza'], 'fri', atCutoff)).toMatchObject({ kind: 'CLOSED' });
  });
});

describe('runsForItem', () => {
  it('lists every open run, soonest pickup first', () => {
    expect(runsForItem([saturday, friday], 'ramen', NOW).map((r) => r.run.id)).toEqual([
      'fri',
      'sat',
    ]);
  });

  it('lists only the next run to open when none is open, and nothing for an item in no pre-order', () => {
    expect(runsForItem([later], 'mochi', NOW)).toEqual([
      expect.objectContaining({ open: false, run: expect.objectContaining({ id: 'mochi-1' }) }),
    ]);
    expect(runsForItem([friday], 'coffee', NOW)).toEqual([]);
  });
});

describe('preorderCancelSummary', () => {
  it('names the cutoff in the store’s clock, absolutely', () => {
    expect(preorderCancelSummary(new Date('2026-12-25T11:30:00Z'), 'Asia/Kolkata')).toBe(
      'Free to cancel until Fri, 25 Dec, 5:00 pm. After that, no cancellation or refund.',
    );
  });
});

describe('preorderCancelUntil', () => {
  const cutoff_at = '2026-12-25T11:30:00Z';
  it('is the cutoff, or the pickup a move gave it when that is later', () => {
    expect(preorderCancelUntil({ cutoff_at, cancel_until: null }).toISOString()).toBe(
      '2026-12-25T11:30:00.000Z',
    );
    expect(
      preorderCancelUntil({ cutoff_at, cancel_until: '2026-12-26T14:00:00Z' }).toISOString(),
    ).toBe('2026-12-26T14:00:00.000Z');
    // A move to an earlier pickup never shortens what the customer was promised at checkout's cutoff.
    expect(
      preorderCancelUntil({ cutoff_at, cancel_until: '2026-12-25T09:00:00Z' }).toISOString(),
    ).toBe('2026-12-25T11:30:00.000Z');
  });
});

describe('RUNS_LISTED', () => {
  it("keeps the lane's status counts, a row per run and status, under the Data API's 1000-row cap", () => {
    expect(RUNS_LISTED).toBeGreaterThan(0);
    expect(RUNS_LISTED * ORDER_STATUSES.length).toBeLessThanOrEqual(1000);
  });
});
