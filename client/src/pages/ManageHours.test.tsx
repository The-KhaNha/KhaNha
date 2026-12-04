import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreScheduleResponse, User } from '../types/api';

const api = vi.hoisted(() => ({
  fetchStoreHours: vi.fn(),
  saveStoreHours: vi.fn(),
  createScheduleException: vi.fn(),
  deleteScheduleException: vi.fn(),
}));
vi.mock('../services/stores', () => api);
// The editor reads the week through the manage route (any status); the writes stay on services/stores.
vi.mock('../services/manageStores', () => ({ fetchManagedHours: api.fetchStoreHours }));
const state = vi.hoisted(() => ({ user: null as User | null }));
const reloadStores = vi.hoisted(() => vi.fn());
vi.mock('../features/auth/authStore', () => ({
  useAuthStore: (select: (s: typeof state) => unknown) => select(state),
}));
// The shell owns the store list; the hours page must not open a second copy of it (onChanged reloads it).
vi.mock('../features/stores/useStores', () => ({ useStores: reloadStores }));

const { ManageHoursPage } = await import('./ManageHours');
const { ApiError } = await import('../services/api');
const { canAddInterval } = await import('../features/manage/hoursRules');

const store = { id: 's1', brand: { id: 'b1', name: 'B', slug: 'b' } };
const membership = { storeId: 's1', storeSlug: 's1', storeName: 'S', role: 'MANAGER' } as const;
const manager = { role: 'CUSTOMER', memberships: [membership], ownedBrands: [] } as unknown as User;
const week = (hours: StoreScheduleResponse['hours'] = [], exceptions = []) =>
  ({ timezone: 'Asia/Kolkata', hours, exceptions }) as StoreScheduleResponse;
const monday = { dayOfWeek: 1, opensAt: '09:00', closesAt: '17:00' };
const onChanged = vi.fn();
// A time picker is a button named "<label> <time>": open it, press the option.
const pick = (label: string, time: string) => {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label} `) }));
  fireEvent.click(screen.getByRole('option', { name: time }));
};
const show = () => render(<ManageHoursPage store={store} onChanged={onChanged} />);

beforeEach(() => {
  vi.resetAllMocks();
  state.user = manager;
  api.fetchStoreHours.mockResolvedValue(week([monday]));
});

describe('ManageHoursPage', () => {
  it('offers no interval past the end of the day', () => {
    expect(canAddInterval([{ opensAt: '18:00', closesAt: '23:59' }])).toBe(false);
    expect(canAddInterval([{ opensAt: '22:00', closesAt: '02:00' }])).toBe(false);
    expect(canAddInterval([{ opensAt: '09:00', closesAt: '17:00' }])).toBe(true);
  });

  it('shows a skeleton while loading', () => {
    api.fetchStoreHours.mockReturnValue(new Promise(() => {}));
    show();
    expect(screen.getByLabelText('Loading the hours')).toBeInTheDocument();
  });

  it('says so when no hours are set yet', async () => {
    api.fetchStoreHours.mockResolvedValue(week());
    show();
    expect(await screen.findByText('No opening hours yet')).toBeInTheDocument();
  });

  it('offers a retry when the hours fail to load', async () => {
    api.fetchStoreHours.mockRejectedValueOnce(new ApiError(500, 'X', 'Server down'));
    show();
    expect(await screen.findByText('Server down')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByRole('button', { name: 'Monday opens 9:00 AM' })).toBeInTheDocument();
  });

  it('edits and saves the whole week, then reloads the hours, the store and the list', async () => {
    api.saveStoreHours.mockResolvedValue(week());
    show();
    await screen.findByRole('button', { name: 'Monday closes 5:00 PM' });
    pick('Monday closes', '6:00 PM');
    fireEvent.click(screen.getByRole('button', { name: 'Add time slot, Tuesday' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save hours' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(api.saveStoreHours).toHaveBeenCalledWith('s1', [
      { dayOfWeek: 1, opensAt: '09:00', closesAt: '18:00' },
      { dayOfWeek: 2, opensAt: '09:00', closesAt: '17:00' },
    ]);
    expect(reloadStores).not.toHaveBeenCalled();
    // reloadAll() calls onChanged right after reload(), whose fetch starts in an effect React runs a task later:
    // waiting for onChanged alone can see one call.
    await waitFor(() => expect(api.fetchStoreHours).toHaveBeenCalledTimes(2));
  });

  it("shows the server's overlap error inline and keeps the edit", async () => {
    api.saveStoreHours.mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'Monday 09:00-17:00 overlaps Monday 16:00-20:00.'),
    );
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Add time slot, Monday' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save hours' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('overlaps');
    expect(screen.getAllByRole('button', { name: /^Monday opens / })).toHaveLength(2);
  });

  it('copies a day to the days ticked in the sheet, then removes an interval', async () => {
    show();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Copy this time to other days, Monday' }),
    );
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getAllByRole('checkbox')).toHaveLength(6);
    for (const box of sheet.getAllByRole('checkbox')) expect(box).toBeChecked();
    fireEvent.click(sheet.getByRole('checkbox', { name: 'Sunday' }));
    fireEvent.click(sheet.getByRole('button', { name: 'Copy' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByRole('button', { name: /^\w+ opens / })).toHaveLength(6);
    expect(screen.queryByRole('button', { name: 'Remove Sunday interval 1' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Saturday interval 1' }));
    expect(screen.getAllByRole('button', { name: /^\w+ opens / })).toHaveLength(5);
  });

  it('adds a special day from a preset and removes one', async () => {
    const day = '2030-01-01';
    const holiday = { id: 'e1', startsOn: day, endsOn: day, kind: 'CLOSED', label: 'Holiday' };
    api.fetchStoreHours.mockResolvedValue(
      week([monday], [{ ...holiday, opensAt: null, closesAt: null }] as never),
    );
    api.createScheduleException.mockResolvedValue({});
    api.deleteScheduleException.mockRejectedValue(
      new ApiError(500, 'INTERNAL', 'Could not remove.'),
    );
    show();
    await screen.findByRole('button', { name: 'Monday closes 5:00 PM' });
    pick('Monday closes', '6:00 PM');
    fireEvent.click(await screen.findByRole('button', { name: 'Closed for …' }));
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Closed for Diwali' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add special day' }));
    await waitFor(() => expect(api.createScheduleException).toHaveBeenCalled());
    const body = api.createScheduleException.mock.calls[0]![1];
    expect(body).toMatchObject({ kind: 'CLOSED', label: 'Closed for Diwali' });
    expect(body.opensAt).toBeUndefined();
    await waitFor(() => expect(api.fetchStoreHours).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: 'Monday closes 6:00 PM' })).toBeInTheDocument();

    const row = screen.getByText('Holiday').closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Remove Holiday' }));
    await waitFor(() => expect(api.deleteScheduleException).toHaveBeenCalledWith('s1', 'e1'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not remove.');
  });

  it('warns before a reload while a special-day draft is open', async () => {
    api.fetchStoreHours.mockResolvedValue(week([monday], []));
    show();
    const unload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    fireEvent.click(await screen.findByRole('button', { name: 'Closed for …' }));
    expect(unload()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(unload()).toBe(false);
  });

  it('offers an admin no editor, and never loads the hours for them', () => {
    state.user = { ...manager, role: 'ADMIN', memberships: [] };
    show();
    expect(
      screen.getByText(/Only the store's manager or owner can edit hours/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save hours' })).toBeNull();
    expect(api.fetchStoreHours).not.toHaveBeenCalled();
  });
});
