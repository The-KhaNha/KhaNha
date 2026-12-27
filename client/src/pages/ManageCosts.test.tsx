import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Costs, Expense } from '../types/api';

const api = vi.hoisted(() => ({
  fetchCosts: vi.fn(),
  setCost: vi.fn(),
  fetchExpenses: vi.fn(),
  addExpense: vi.fn(),
  deleteExpense: vi.fn(),
}));
vi.mock('../services/manageCosts', () => api);
const hours = vi.hoisted(() => ({ fetchManagedHours: vi.fn() }));
vi.mock('../services/manageStores', () => hours);

const { ManageCostsTab } = await import('./ManageCosts');
const { ApiError } = await import('../services/api');
const { todayIn } = await import('../features/manage/costRules');

const costs: Costs = {
  timezone: 'Asia/Kolkata',
  items: [
    {
      menuItemId: 'm1',
      name: 'Masala Dosa',
      category: 'South',
      modifierGroupIds: ['g1'],
      cost: { unitCostPaise: 2250, effectiveFrom: '2026-12-03', source: 'OWN' },
    },
    { menuItemId: 'm2', name: 'Idli', category: 'South', modifierGroupIds: [], cost: null },
  ],
  modifierGroups: [{ id: 'g1', name: 'Extras', options: [{ id: 'o1', name: 'Ghee', cost: null }] }],
};
const rent: Expense = {
  id: 'e1',
  category: 'RENT',
  amountPaise: 1500000,
  incurredOn: '2026-12-01',
  recurrence: 'MONTHLY',
  note: 'Shop 4',
  createdAt: '2026-12-01T05:00:00Z',
};
const today = todayIn('Asia/Kolkata');

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function open() {
  render(<ManageCostsTab store={{ id: 's1' }} />);
  await screen.findByText('Masala Dosa');
}

beforeEach(() => {
  vi.resetAllMocks();
  hours.fetchManagedHours.mockResolvedValue({ timezone: 'Asia/Kolkata' });
  api.fetchCosts.mockResolvedValue(costs);
  api.fetchExpenses.mockResolvedValue([rent]);
});

describe('ManageCostsTab: item costs', () => {
  it('lists each item with its cost and since, and its add-ons under it', async () => {
    await open();
    expect(screen.getByText('₹22.50 since 3 Dec 2026')).toBeInTheDocument();
    const dosa = screen.getByText('Masala Dosa').closest('li')!;
    expect(within(dosa).getByText('Ghee')).toBeInTheDocument();
    expect(within(dosa).getByText('Extras')).toBeInTheDocument();
  });

  it('saves an edit with its day in paise, then reloads', async () => {
    api.setCost.mockResolvedValue(undefined);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the cost of Masala Dosa' }));
    expect(screen.getByLabelText('From which day')).toHaveAttribute('max', today);
    type('Cost (₹)', '24.5');
    type('From which day', '2026-12-10');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.fetchCosts).toHaveBeenCalledTimes(2));
    expect(api.setCost).toHaveBeenCalledWith('s1', {
      menuItemId: 'm1',
      unitCostPaise: 2450,
      effectiveFrom: '2026-12-10',
    });
    expect(screen.queryByLabelText('Cost (₹)')).toBeNull();
  });

  it('a save closes only its own editor: another opened meanwhile keeps its draft', async () => {
    let finish = () => {};
    api.setCost.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the cost of Masala Dosa' }));
    type('Cost (₹)', '24');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit the cost of Idli' }));
    expect(screen.getByRole('form', { name: 'Cost of Idli' })).toBeInTheDocument();
    type('Cost (₹)', '9');
    finish();
    await waitFor(() => expect(api.fetchCosts).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText('Cost (₹)')).toHaveValue('9');
  });

  it('a save closes only the opening it came from, not the same row opened again', async () => {
    let finish = () => {};
    api.setCost.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the cost of Masala Dosa' }));
    type('Cost (₹)', '24');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit the cost of Idli' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit the cost of Masala Dosa' }));
    type('Cost (₹)', '30');
    finish();
    await waitFor(() => expect(api.fetchCosts).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('form', { name: 'Cost of Masala Dosa' })).toBeInTheDocument();
    expect(screen.getByLabelText('Cost (₹)')).toHaveValue('30');
  });

  it('a form open across the café’s midnight takes the new day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      // 23:59 in Kolkata, then two minutes later: a new café day.
      vi.setSystemTime(new Date('2026-12-20T18:29:00Z'));
      api.setCost.mockResolvedValue(undefined);
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Edit the cost of Idli' }));
      expect(screen.getByLabelText('From which day')).toHaveAttribute('max', '2026-12-20');
      vi.setSystemTime(new Date('2026-12-20T18:31:00Z'));
      type('Cost (₹)', '10');
      type('From which day', '2026-12-21');
      expect(screen.getByLabelText('From which day')).toHaveAttribute('max', '2026-12-21');
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() =>
        expect(api.setCost).toHaveBeenCalledWith('s1', {
          menuItemId: 'm2',
          unitCostPaise: 1000,
          effectiveFrom: '2026-12-21',
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("names an add-on's id, not the item's", async () => {
    api.setCost.mockResolvedValue(undefined);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the cost of Ghee' }));
    type('Cost (₹)', '5');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.setCost).toHaveBeenCalledWith('s1', {
        optionId: 'o1',
        unitCostPaise: 500,
        effectiveFrom: today,
      }),
    );
  });

  it('refuses a bad amount and a day after today before asking the server', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the cost of Idli' }));
    type('Cost (₹)', 'ten');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Enter an amount in rupees, like 12 or 12.50.')).toBeInTheDocument();
    type('Cost (₹)', '10');
    type('From which day', '2999-01-01');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Choose a day from 2020 up to today.')).toBeInTheDocument();
    expect(api.setCost).not.toHaveBeenCalled();
  });

  it('keeps the form open with the reason when the server refuses', async () => {
    api.setCost.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Item not found.'));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the cost of Idli' }));
    type('Cost (₹)', '10');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Item not found.')).toBeInTheDocument();
    expect(screen.getByLabelText('Cost (₹)')).toHaveValue('10');
  });

  it('filters to the items with no cost', async () => {
    await open();
    fireEvent.click(screen.getByRole('switch', { name: 'Only items with no cost (1)' }));
    expect(screen.queryByText('Masala Dosa')).toBeNull();
    expect(screen.getByText('Idli')).toBeInTheDocument();
  });

  it('says so when the costs fail to load, and retries', async () => {
    api.fetchCosts.mockRejectedValueOnce(new ApiError(500, 'X', 'Server down'));
    render(<ManageCostsTab store={{ id: 's1' }} />);
    expect(await screen.findByText('Server down')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Masala Dosa')).toBeInTheDocument();
  });
});

describe('ManageCostsTab: expenses', () => {
  it('lists them, and a template has none', async () => {
    await open();
    expect(await screen.findByText('Rent · ₹15,000')).toBeInTheDocument();
    expect(screen.getByText('1 Dec 2026 · Monthly')).toBeInTheDocument();
    expect(screen.getByText('Shop 4')).toBeInTheDocument();
  });

  it('offers no expenses on a brand template', async () => {
    render(<ManageCostsTab store={{ id: 's1', isTemplate: true }} />);
    await screen.findByText('Masala Dosa');
    expect(screen.queryByRole('heading', { name: 'Expenses' })).toBeNull();
    expect(api.fetchExpenses).not.toHaveBeenCalled();
  });

  it('lists a brand template’s costs without its opening hours, which a template cannot read', async () => {
    hours.fetchManagedHours.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Store not found.'));
    render(<ManageCostsTab store={{ id: 's1', isTemplate: true }} />);
    await screen.findByText('Masala Dosa');
    fireEvent.click(screen.getByRole('button', { name: 'Edit the cost of Idli' }));
    expect(screen.getByLabelText('From which day')).toHaveAttribute('max', today);
    expect(hours.fetchManagedHours).not.toHaveBeenCalled();
  });

  it('adds one, keeping its id across a retry, then reloads', async () => {
    api.addExpense.mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', 'No connection.'));
    api.addExpense.mockResolvedValue({ expense: rent });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Add expense' }));
    type('Amount (₹)', '120.50');
    type('Note', ' Gas ');
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }));
    expect(await screen.findByText('No connection.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }));
    await waitFor(() => expect(screen.queryByLabelText('Amount (₹)')).toBeNull());
    const [first, second] = api.addExpense.mock.calls;
    expect(first).toEqual([
      's1',
      {
        id: expect.any(String),
        category: 'OTHER',
        amountPaise: 12050,
        incurredOn: today,
        recurrence: 'ONE_TIME',
        note: 'Gas',
      },
    ]);
    expect(second).toEqual(first);
    expect(api.fetchExpenses.mock.calls.length).toBeGreaterThan(1);
  });

  it('deletes one after asking, then reloads', async () => {
    api.deleteExpense.mockResolvedValue(undefined);
    await open();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Delete the Rent expense of ₹15,000' }),
    );
    expect(api.deleteExpense).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete expense' }));
    await waitFor(() => expect(api.fetchExpenses).toHaveBeenCalledTimes(2));
    expect(api.deleteExpense).toHaveBeenCalledWith('s1', 'e1');
  });

  it('shows why a delete was refused', async () => {
    api.deleteExpense.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Expense not found.'));
    await open();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Delete the Rent expense of ₹15,000' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete expense' }));
    expect(await screen.findByText('Expense not found.')).toBeInTheDocument();
  });
});
