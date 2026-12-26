import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrepList, StoreRun } from '../../types/api';
import { ApiError } from '../../services/api';
import { makeOrder } from '../../test/orderFixture';
import { StaffPreorders } from './StaffPreorders';

const api = vi.hoisted(() => ({ fetchPrepList: vi.fn(), moveRun: vi.fn() }));
vi.mock('../../services/preOrders', () => api);

const run = (over: Partial<StoreRun> = {}): StoreRun => ({
  id: 'r1',
  windowId: 'w1',
  name: 'Ramen night',
  pickupOn: '2026-12-25',
  cutoffAt: '2026-12-25T10:00:00.000Z',
  pickupFrom: '2026-12-25T14:00:00.000Z',
  pickupUntil: '2026-12-25T15:00:00.000Z',
  closed: false,
  orders: { total: 23, placed: 23, preparing: 0, ready: 0 },
  ...over,
});

const prepList: PrepList = {
  runId: 'r1',
  orders: 2,
  items: [
    {
      menuItemId: 'i1',
      name: 'Shoyu ramen',
      quantity: 3,
      options: [{ group: 'Egg', name: 'Extra', quantity: 2 }],
      notes: ['no nori'],
    },
  ],
};

const waiting = makeOrder({
  status: 'PLACED',
  preorder: {
    runId: 'r1',
    name: 'Ramen night',
    pickupFrom: '2026-12-25T14:00:00.000Z',
    pickupUntil: '2026-12-25T15:00:00.000Z',
  },
});

const onMoved = vi.fn();
const lane = (runs: StoreRun[]) =>
  render(
    <StaffPreorders
      storeId="s1"
      runs={runs}
      waiting={[waiting]}
      searching={false}
      error={null}
      offline={false}
      onRetry={() => {}}
      onMoved={onMoved}
      cards={(orders) => orders.map((o) => <p key={o.id}>ticket {o.id}</p>)}
    />,
  );

beforeEach(() => {
  vi.clearAllMocks();
  api.fetchPrepList.mockResolvedValue(prepList);
  api.moveRun.mockResolvedValue({ moved: 2 });
});

describe('the Pre-orders lane', () => {
  it('is collapsed before the cutoff, with no batch buttons or prep list', () => {
    lane([run()]);
    const toggle = screen.getByRole('button', { name: /Ramen night · .*23 orders so far/ });
    expect(screen.queryByText('ticket o1')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start batch' })).toBeNull();
    expect(api.fetchPrepList).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(screen.getByText('ticket o1')).toBeInTheDocument();
  });

  it('shows the prep list after the cutoff, and moves the batch only once confirmed', async () => {
    lane([run({ closed: true, orders: { total: 2, placed: 2, preparing: 0, ready: 0 } })]);
    expect(await screen.findByText('Shoyu ramen')).toBeInTheDocument();
    expect(screen.getByText('2 × Egg: Extra')).toBeInTheDocument();
    expect(screen.getByText('“no nori”')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Batch ready' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Start batch' }));
    expect(api.moveRun).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Start batch' }),
    );
    await waitFor(() => expect(onMoved).toHaveBeenCalled());
    expect(api.moveRun).toHaveBeenCalledWith('s1', 'r1', 'PREPARING');
  });

  it("shows the server's refusal and reloads", async () => {
    api.moveRun.mockRejectedValue(
      new ApiError(409, 'INVALID_STATUS_TRANSITION', 'Orders are still open.'),
    );
    lane([run({ closed: true, orders: { total: 2, placed: 0, preparing: 2, ready: 0 } })]);
    fireEvent.click(screen.getByRole('button', { name: 'Batch ready' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Batch ready' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Orders are still open.');
    expect(onMoved).toHaveBeenCalled();
  });

  it('shows the notes grouped, with their quantities and tokens', async () => {
    api.fetchPrepList.mockResolvedValue({
      ...prepList,
      items: [
        {
          ...prepList.items[0],
          noteGroups: [{ note: 'no nori', quantity: 2, tokens: ['A-001', 'A-002'] }],
        },
      ],
    });
    lane([run({ closed: true })]);
    expect(await screen.findByText('2 × “no nori” · Tokens: A-001, A-002')).toBeInTheDocument();
    expect(screen.queryByText('“no nori”')).toBeNull();
  });

  it('prints the list alone', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    lane([run({ closed: true })]);
    fireEvent.click(await screen.findByRole('button', { name: 'Print prep list' }));
    expect(print).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-print-only]')).toHaveTextContent('Shoyu ramen');
    // The pickup, so a weekly run's sheets are told apart.
    expect(document.querySelector('[data-print-only]')).toHaveTextContent(/Pickup/);
    fireEvent(window, new Event('afterprint'));
    expect(document.querySelector('[data-print-only]')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('shows a failed read and its retry over an earlier answer', () => {
    const onRetry = vi.fn();
    for (const runs of [[run()], []]) {
      const view = render(
        <StaffPreorders
          storeId="s1"
          runs={runs}
          waiting={[]}
          searching={false}
          error={new ApiError(0, 'UNKNOWN', 'No connection.')}
          offline={false}
          onRetry={onRetry}
          onMoved={onMoved}
          cards={() => null}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      view.unmount();
    }
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
});
