import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ManagedMenuItem, OrderWindow } from '../types/api';

const api = vi.hoisted(() => ({
  fetchOrderWindows: vi.fn(),
  createOrderWindow: vi.fn(),
  updateOrderWindow: vi.fn(),
  deleteOrderWindow: vi.fn(),
  changeOrderWindowRun: vi.fn(),
  fetchManagedMenu: vi.fn(),
  fetchModifierGroups: vi.fn(),
}));
vi.mock('../services/preOrders', () => api);
vi.mock('../services/manageMenu', () => ({ fetchManagedMenu: api.fetchManagedMenu }));
vi.mock('../services/manageModifiers', () => ({ fetchModifierGroups: api.fetchModifierGroups }));
const flags = vi.hoisted(() => ({
  features: null as Record<string, boolean> | null,
  failed: null as { message: string; isUnreachable: boolean } | null,
  retry: vi.fn(),
}));
vi.mock('../features/stores/useStores', () => ({ useStoreFeatures: () => flags }));

const { ManagePreOrdersTab } = await import('./ManagePreOrders');

const store = { id: 's1', slug: 'cafe' };
const item = (id: string, name: string) => ({ id, name, archivedAt: null }) as ManagedMenuItem;
const future = (days: number, hour: number) =>
  new Date(Date.now() + days * 86_400_000 + hour * 3_600_000).toISOString();
const saved = (over: Partial<OrderWindow> = {}): OrderWindow => ({
  id: 'w1',
  name: 'Friday ramen night',
  repeatWeekdays: [5],
  onceOn: null,
  opensDaysBefore: 3,
  opensAt: '09:00',
  cutoffDaysBefore: 0,
  cutoffAt: '17:00',
  pickupFrom: '19:30',
  pickupUntil: '20:30',
  maxOrders: 40,
  allowModifiers: true,
  allowNotes: false,
  items: [{ menuItemId: 'i1', maxQty: null, fixedOptionIds: [] }],
  runs: [
    {
      id: 'r1',
      pickupOn: '2026-12-25',
      opensAt: future(1, 0),
      cutoffAt: future(3, 0),
      pickupFrom: future(3, 2),
      pickupUntil: future(3, 3),
      skipped: false,
      changed: false,
      orderCount: 2,
      // Moved by hand before: its own times, not the pre-order's.
      local: {
        opensDaysBefore: 2,
        opensAt: '10:00',
        cutoffDaysBefore: 1,
        cutoffAt: '16:00',
        pickupFrom: '18:00',
        pickupUntil: '19:00',
      },
    },
  ],
  ...over,
});
// A time picker is a button named "<label> <time>": open it, press the option.
const pick = (label: string, time: string) => {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label} `) }));
  fireEvent.click(screen.getByRole('option', { name: time }));
};

beforeEach(() => {
  vi.resetAllMocks();
  flags.features = { order_windows: false };
  flags.failed = null;
  api.fetchOrderWindows.mockResolvedValue([]);
  api.fetchManagedMenu.mockResolvedValue([item('i1', 'Ramen'), item('i2', 'Gyoza')]);
  api.fetchModifierGroups.mockResolvedValue({ groups: [], itemGroupIds: {} });
});

describe('ManagePreOrdersTab', () => {
  it('says customers cannot order yet while the flag is off, and not once it is on', async () => {
    render(<ManagePreOrdersTab store={store} />);
    expect(await screen.findByText(/customers cannot order these yet/)).toBeInTheDocument();
    expect(screen.getByText('No pre-orders yet')).toBeInTheDocument();
  });

  it('does not read a flag missing from the answer as off', async () => {
    flags.features = {};
    render(<ManagePreOrdersTab store={store} />);
    expect(await screen.findByText(/cannot tell whether customers can order/)).toBeInTheDocument();
    expect(screen.queryByText(/customers cannot order these yet/)).toBeNull();
  });

  it('shows a failed flag read with a retry, and keeps editing usable', async () => {
    flags.features = null;
    flags.failed = { message: 'No connection', isUnreachable: true };
    render(<ManagePreOrdersTab store={store} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unable to check whether customers can order pre-orders.',
    );
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(flags.retry).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'New pre-order' })).toBeEnabled();
  });

  it('lists a pre-order with its next pickup and order count', async () => {
    flags.features = { order_windows: true };
    api.fetchOrderWindows.mockResolvedValue([saved()]);
    render(<ManagePreOrdersTab store={store} />);
    expect(await screen.findByText('Friday ramen night')).toBeInTheDocument();
    expect(screen.getByText(/2 orders/)).toBeInTheDocument();
    expect(screen.queryByText(/customers cannot order these yet/)).toBeNull();
  });

  it('sets up the ramen example by tapping, shows the sentence, and saves it', async () => {
    api.createOrderWindow.mockResolvedValue(saved());
    render(<ManagePreOrdersTab store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New pre-order' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Friday ramen night' } });
    fireEvent.change(screen.getByLabelText('Find an item on the menu'), {
      target: { value: 'ram' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Ramen/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Every week' }));
    fireEvent.click(screen.getByRole('button', { name: 'Friday' }));
    pick('Orders open at', '9:00 AM');
    pick('Orders close at', '5:00 PM');
    fireEvent.change(screen.getByLabelText('Most orders per pickup (optional)'), {
      target: { value: '40' },
    });
    fireEvent.click(screen.getByRole('switch', { name: 'Choose item options' }));
    expect(screen.getByTestId('preorder-sentence').textContent).toContain(
      'Customers can order Ramen from Tuesday 09:00 until Friday 17:00',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save pre-order' }));
    await waitFor(() => expect(api.createOrderWindow).toHaveBeenCalled());
    expect(api.createOrderWindow.mock.calls[0]?.[1]).toMatchObject({
      name: 'Friday ramen night',
      repeatWeekdays: [5],
      onceOn: null,
      opensDaysBefore: 3,
      opensAt: '09:00',
      cutoffAt: '17:00',
      maxOrders: 40,
      allowModifiers: true,
      items: [{ menuItemId: 'i1', maxQty: null, fixedOptionIds: [] }],
    });
    // Back to the list, read again.
    await waitFor(() => expect(api.fetchOrderWindows).toHaveBeenCalledTimes(2));
  });

  it('holds Save back until an item and a day are chosen, and warns before a reload on a dirty form', async () => {
    render(<ManagePreOrdersTab store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New pre-order' }));
    const warned = (): boolean => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(warned()).toBe(false);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Tea time' } });
    expect(warned()).toBe(true);
    expect(screen.getByRole('button', { name: 'Save pre-order' })).toBeDisabled();
    expect(screen.getByText('Pick at least one item.')).toBeInTheDocument();
  });

  it('asks for the fixed choice of an item with a required option group while options are off', async () => {
    api.fetchModifierGroups.mockResolvedValue({
      groups: [
        {
          id: 'g1',
          name: 'Broth',
          minSelect: 1,
          maxSelect: 1,
          options: [{ id: 'o1', name: 'Miso', priceDelta: 0, isDefault: false, isAvailable: true }],
        },
      ],
      itemGroupIds: { i1: ['g1'] },
    });
    api.createOrderWindow.mockResolvedValue(saved());
    render(<ManagePreOrdersTab store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New pre-order' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ramen' } });
    fireEvent.click(screen.getByRole('button', { name: /Ramen/ }));
    fireEvent.change(screen.getByLabelText('Pickup date'), { target: { value: '2026-12-25' } });
    expect(screen.getByRole('button', { name: 'Save pre-order' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /^Choice for Ramen, Broth/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Miso' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save pre-order' }));
    await waitFor(() => expect(api.createOrderWindow).toHaveBeenCalled());
    expect(api.createOrderWindow.mock.calls[0]?.[1]).toMatchObject({
      onceOn: '2026-12-25',
      opensAt: null,
      items: [{ menuItemId: 'i1', fixedOptionIds: ['o1'] }],
    });
  });

  it('lets a multi-select group fix several options, up to its maximum', async () => {
    const opt = (id: string, name: string) => ({
      id,
      name,
      priceDelta: 0,
      isDefault: false,
      isAvailable: true,
    });
    api.fetchModifierGroups.mockResolvedValue({
      groups: [
        {
          id: 'g1',
          name: 'Toppings',
          minSelect: 1,
          maxSelect: 2,
          options: [opt('o1', 'Egg'), opt('o2', 'Corn'), opt('o3', 'Nori')],
        },
      ],
      itemGroupIds: { i1: ['g1'] },
    });
    render(<ManagePreOrdersTab store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New pre-order' }));
    fireEvent.click(screen.getByRole('button', { name: /Ramen/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Egg' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Corn' }));
    expect(screen.getByRole('checkbox', { name: 'Egg' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Corn' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Nori' })).toBeDisabled();
  });

  it('stops adding items at the limit', async () => {
    api.fetchManagedMenu.mockResolvedValue(
      Array.from({ length: 51 }, (_, n) => item(`m${n}`, `Dish ${n}`)),
    );
    render(<ManagePreOrdersTab store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New pre-order' }));
    for (let n = 0; n < 50; n++) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Dish ${n}\\s*Add$`) }));
    }
    expect(screen.getByRole('button', { name: /^Dish 50\s*Add$/ })).toBeDisabled();
  });

  it('skips one run and reads the pre-order again', async () => {
    api.fetchOrderWindows.mockResolvedValue([saved()]);
    api.changeOrderWindowRun.mockResolvedValue(saved());
    render(<ManagePreOrdersTab store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Friday ramen night' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    await waitFor(() =>
      expect(api.changeOrderWindowRun).toHaveBeenCalledWith('s1', 'w1', 'r1', { skipped: true }),
    );
    await waitFor(() => expect(api.fetchOrderWindows).toHaveBeenCalledTimes(2));
  });

  it('moves one run alone with its own date, keeping the times it already has', async () => {
    api.fetchOrderWindows.mockResolvedValue([saved()]);
    api.changeOrderWindowRun.mockResolvedValue(saved());
    render(<ManagePreOrdersTab store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Friday ramen night' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Change this one' }));
    const dates = screen.getAllByLabelText('Pickup date');
    fireEvent.change(dates[dates.length - 1]!, { target: { value: '2026-12-26' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save this pickup' }));
    await waitFor(() => expect(api.changeOrderWindowRun).toHaveBeenCalled());
    const body = api.changeOrderWindowRun.mock.calls[0]?.[3];
    // The opening was not touched: it is left out, so the run keeps its own.
    expect(body).not.toHaveProperty('opensAt');
    expect(body).not.toHaveProperty('opensDaysBefore');
    expect(body).toMatchObject({
      pickupOn: '2026-12-26',
      cutoffDaysBefore: 1,
      cutoffAt: '16:00',
      pickupFrom: '18:00',
      pickupUntil: '19:00',
    });
  });

  it('checks a moved pickup against the opening it keeps, not against its old offset', async () => {
    api.fetchOrderWindows.mockResolvedValue([saved()]);
    api.changeOrderWindowRun.mockResolvedValue(saved());
    render(<ManagePreOrdersTab store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Friday ramen night' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Change this one' }));
    // Opens 2 days before the 25th (the 23rd, 10:00). Moved to the 27th, closing 3 days before (the 24th) is after it.
    const dates = screen.getAllByLabelText('Pickup date');
    fireEvent.change(dates[dates.length - 1]!, { target: { value: '2026-12-27' } });
    const closes = screen.getAllByRole('button', { name: /^Orders close (?!at )/ });
    fireEvent.click(closes[closes.length - 1]!);
    fireEvent.click(screen.getByRole('option', { name: '3 days before' }));
    const save = screen.getByRole('button', { name: 'Save this pickup' });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(api.changeOrderWindowRun).toHaveBeenCalled());
    expect(api.changeOrderWindowRun.mock.calls[0]?.[3]).not.toHaveProperty('opensAt');
  });

  it('waits for the option groups before opening the form, with a retry when they fail', async () => {
    api.fetchModifierGroups
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValue({ groups: [], itemGroupIds: {} });
    render(<ManagePreOrdersTab store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New pre-order' }));
    fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByLabelText('Name')).toBeInTheDocument();
  });

  it('shows a loading state, not the form, while the option groups are still coming', async () => {
    api.fetchModifierGroups.mockReturnValue(new Promise(() => {}));
    render(<ManagePreOrdersTab store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New pre-order' }));
    expect(screen.getByLabelText('Loading the item options')).toBeInTheDocument();
    expect(screen.queryByLabelText('Name')).toBeNull();
  });

  it('keeps showing the refresh error with Retry while the form is open', async () => {
    api.fetchOrderWindows.mockResolvedValueOnce([saved()]).mockRejectedValue(new Error('x'));
    api.changeOrderWindowRun.mockResolvedValue(saved());
    render(<ManagePreOrdersTab store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Friday ramen night' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('Showing the saved pre-orders')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('offers a retry when the list fails to load', async () => {
    api.fetchOrderWindows.mockRejectedValueOnce(new Error('x'));
    render(<ManagePreOrdersTab store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByRole('button', { name: 'New pre-order' })).toBeInTheDocument();
  });
});
