import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderWindow, OrderWindowRun } from '../../types/api';

const api = vi.hoisted(() => ({ changeOrderWindowRun: vi.fn() }));
vi.mock('../../services/preOrders', () => api);

const { PreOrderRuns } = await import('./PreOrderRuns');

const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const run = (local: Partial<OrderWindowRun['local']> = {}): OrderWindowRun => ({
  id: 'r1',
  pickupOn: '2026-12-25',
  opensAt: iso(1),
  cutoffAt: iso(3),
  pickupFrom: iso(3),
  pickupUntil: iso(3),
  skipped: false,
  changed: false,
  orderCount: 0,
  local: {
    opensDaysBefore: 3,
    opensAt: '09:00',
    cutoffDaysBefore: 0,
    cutoffAt: '17:00',
    pickupFrom: '19:30',
    pickupUntil: '20:30',
    ...local,
  },
});
const preOrder = (r: OrderWindowRun) => ({ id: 'w1', runs: [r] }) as unknown as OrderWindow;
const show = (r: OrderWindowRun) => (
  <PreOrderRuns storeId="s1" window={preOrder(r)} onChanged={() => {}} />
);
const openButton = () => screen.getByRole('button', { name: /^Orders open (?!at )/ });
const save = () => screen.getByRole('button', { name: 'Save this pickup' });

beforeEach(() => {
  vi.resetAllMocks();
  api.changeOrderWindowRun.mockResolvedValue({});
});

describe('changing one run', () => {
  it("never sends an opening the manager did not touch, even when a reload brings another manager's", async () => {
    const { rerender } = render(show(run()));
    fireEvent.click(screen.getByRole('button', { name: 'Change this one' }));
    rerender(show(run({ opensDaysBefore: 4, opensAt: '10:00' })));
    fireEvent.click(save());
    await waitFor(() => expect(api.changeOrderWindowRun).toHaveBeenCalled());
    expect(api.changeOrderWindowRun.mock.calls[0]?.[3]).not.toHaveProperty('opensAt');
  });

  it('shows the kept opening as it falls from a moved pickup day', () => {
    render(show(run()));
    fireEvent.click(screen.getByRole('button', { name: 'Change this one' }));
    fireEvent.change(screen.getByLabelText('Pickup date'), { target: { value: '2026-12-27' } });
    expect(openButton()).toHaveTextContent('5 days before');
  });

  it('holds Save back when an opening the manager sets is further out than the API takes', () => {
    render(show(run({ opensDaysBefore: 20 })));
    fireEvent.click(screen.getByRole('button', { name: 'Change this one' }));
    expect(save()).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /^Orders open at / }));
    fireEvent.click(screen.getByRole('option', { name: '10:00 AM' }));
    expect(save()).toBeDisabled();
    expect(screen.getByText('Orders can open at most 13 days before pickup.')).toBeInTheDocument();
  });
});
