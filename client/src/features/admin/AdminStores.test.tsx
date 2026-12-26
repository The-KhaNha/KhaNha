import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminStore } from '../../types/api';

const svc = vi.hoisted(() => ({ fetchAdminStores: vi.fn(), moveStore: vi.fn() }));
vi.mock('../../services/admin', () => svc);
const { AdminStores } = await import('./AdminStores');
const { ApiError } = await import('../../services/api');

const store = (extra: Partial<AdminStore> = {}): AdminStore => ({
  id: 's1',
  name: 'North Cafe',
  slug: 'north-cafe',
  brand: { id: 'b1', name: 'Brew' },
  status: 'ACTIVE',
  statusReason: null,
  statusChangedAt: null,
  missing: [],
  ...extra,
});

const renderList = () =>
  render(
    <MemoryRouter>
      <AdminStores />
    </MemoryRouter>,
  );

describe('AdminStores', () => {
  beforeEach(() => {
    svc.fetchAdminStores.mockReset().mockResolvedValue({ stores: [store()], nextCursor: null });
    svc.moveStore.mockReset();
  });

  it('lists each store with its brand, status, readiness and the moves its status allows', async () => {
    svc.fetchAdminStores.mockResolvedValue({
      stores: [
        store(),
        store({
          id: 's2',
          name: 'South Cafe',
          status: 'SUSPENDED',
          statusReason: 'Health inspection',
          missing: ['hours'],
        }),
        store({ id: 's3', name: 'Old Cafe', status: 'ARCHIVED' }),
      ],
      nextCursor: null,
    });
    renderList();
    const north = (await screen.findByText('North Cafe')).closest('li') as HTMLElement;
    expect(within(north).getByText('Live')).toBeVisible();
    expect(within(north).getByText('Ready to publish')).toBeVisible();
    expect(within(north).getByRole('button', { name: 'Suspend North Cafe' })).toBeVisible();
    expect(within(north).getByRole('link', { name: 'View North Cafe' })).toHaveAttribute(
      'href',
      '/admin/stores/s1',
    );
    const south = screen.getByText('South Cafe').closest('li') as HTMLElement;
    expect(within(south).getByText('Health inspection')).toBeVisible();
    expect(within(south).getByText('Missing hours')).toBeVisible();
    expect(within(south).getByRole('button', { name: 'Restore South Cafe' })).toBeVisible();
    const old = screen.getByText('Old Cafe').closest('li') as HTMLElement;
    expect(within(old).queryByRole('button')).toBeNull();
  });

  it('suspends only after the slug and a reason are typed, and shows the answer', async () => {
    svc.moveStore.mockResolvedValue(
      store({ status: 'SUSPENDED', statusReason: 'Health inspection' }),
    );
    renderList();
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend North Cafe' }));
    const dialog = screen.getByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Suspend' });
    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: 'Health inspection' },
    });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Type north-cafe to confirm'), {
      target: { value: 'north-cafe' },
    });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(svc.moveStore).toHaveBeenCalledWith('s1', 'suspend', 'Health inspection'),
    );
    expect(await screen.findByText('Suspended')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it("keeps the sheet open with the server's refusal", async () => {
    svc.moveStore.mockRejectedValue(
      new ApiError(409, 'INVALID_STATUS_TRANSITION', 'Only a live store can be suspended.'),
    );
    renderList();
    fireEvent.click(await screen.findByRole('button', { name: 'Archive North Cafe' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Closed' } });
    fireEvent.change(within(dialog).getByLabelText('Type north-cafe to confirm'), {
      target: { value: 'north-cafe' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Only a live store can be suspended.',
    );
  });

  it('shows an empty state, and an error with a retry', async () => {
    svc.fetchAdminStores.mockResolvedValueOnce({ stores: [], nextCursor: null });
    const { unmount } = renderList();
    expect(await screen.findByText('No stores yet')).toBeVisible();
    unmount();
    svc.fetchAdminStores.mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Down'));
    renderList();
    expect(await screen.findByText("Stores didn't load")).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Try again/i }));
    expect(await screen.findByText('North Cafe')).toBeVisible();
  });

  it('loads the next page after the last', async () => {
    svc.fetchAdminStores
      .mockResolvedValueOnce({ stores: [store()], nextCursor: 50 })
      .mockResolvedValueOnce({
        stores: [store({ id: 's2', name: 'South Cafe' })],
        nextCursor: null,
      });
    renderList();
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('South Cafe')).toBeVisible();
    expect(svc.fetchAdminStores).toHaveBeenLastCalledWith(undefined, 50);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  const pickStatus = (name: string) => {
    fireEvent.click(screen.getByRole('button', { name: /^Status/ }));
    fireEvent.click(screen.getByRole('option', { name }));
  };

  it('starts a filtered list again from its first page after a change', async () => {
    const south = store({ id: 's2', name: 'South Cafe' });
    svc.fetchAdminStores.mockResolvedValue({ stores: [store()], nextCursor: 50 });
    svc.moveStore.mockResolvedValue(store({ status: 'SUSPENDED' }));
    renderList();
    await screen.findByText('North Cafe');
    pickStatus('Live');
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend North Cafe' }));
    svc.fetchAdminStores.mockClear().mockResolvedValue({ stores: [south], nextCursor: null });
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Closed' } });
    fireEvent.change(within(dialog).getByLabelText('Type north-cafe to confirm'), {
      target: { value: 'north-cafe' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend' }));
    expect(await screen.findByText('South Cafe')).toBeVisible();
    expect(screen.queryByText('North Cafe')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Status/ })).toHaveTextContent('Live');
    expect(svc.fetchAdminStores.mock.calls).toEqual([['ACTIVE']]);
  });

  /** Fills a move's sheet and confirms it. */
  function confirmMove(name: string, slug: string, label: string) {
    fireEvent.click(screen.getByRole('button', { name: `${label} ${name}` }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Closed' } });
    fireEvent.change(within(dialog).getByLabelText(`Type ${slug} to confirm`), {
      target: { value: slug },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: label }));
  }
  // Android Back: the sheet listens for it even while busy.
  const back = () => act(() => window.dispatchEvent(new PopStateEvent('popstate')));

  it.each(['answer', 'refusal'])(
    "leaves another store's sheet alone when a closed sheet's move gets its %s",
    async (outcome) => {
      const south = store({ id: 's2', name: 'South Cafe', slug: 'south-cafe' });
      svc.fetchAdminStores.mockResolvedValue({ stores: [store(), south], nextCursor: null });
      let settle = () => {};
      svc.moveStore.mockReturnValue(
        new Promise((resolve, reject) => {
          settle = () =>
            outcome === 'answer'
              ? resolve(store({ status: 'SUSPENDED' }))
              : reject(new ApiError(409, 'INVALID_STATUS_TRANSITION', 'Refused.'));
        }),
      );
      renderList();
      await screen.findByText('South Cafe');
      confirmMove('North Cafe', 'north-cafe', 'Suspend');
      back();
      fireEvent.click(screen.getByRole('button', { name: 'Suspend South Cafe' }));
      expect(within(screen.getByRole('dialog')).getByText(/South Cafe/)).toBeVisible();
      await act(async () => settle());
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText(/South Cafe/)).toBeVisible();
      expect(within(dialog).queryByRole('alert')).toBeNull();
      expect(within(dialog).getByRole('button', { name: 'Suspend' })).not.toHaveAttribute(
        'aria-busy',
        'true',
      );
    },
  );

  it('reloads under the filter picked while a move was on its way', async () => {
    let settle = () => {};
    svc.moveStore.mockReturnValue(
      new Promise((resolve) => (settle = () => resolve(store({ status: 'SUSPENDED' })))),
    );
    renderList();
    await screen.findByText('North Cafe');
    confirmMove('North Cafe', 'north-cafe', 'Suspend');
    back();
    pickStatus('Live');
    await waitFor(() => expect(svc.fetchAdminStores).toHaveBeenLastCalledWith('ACTIVE'));
    svc.fetchAdminStores.mockClear().mockResolvedValue({ stores: [], nextCursor: null });
    await act(async () => settle());
    // Under "Live" the suspended store no longer belongs: the list starts again rather than keeping it.
    await waitFor(() => expect(svc.fetchAdminStores.mock.calls).toEqual([['ACTIVE']]));
  });

  it.each(['page', 'failure'])(
    'ignores a late next %s asked under another filter',
    async (outcome) => {
      let settle = () => {};
      const late = new Promise((resolve, reject) => {
        settle = () =>
          outcome === 'page'
            ? resolve({ stores: [store({ id: 's2', name: 'Late Cafe' })], nextCursor: 100 })
            : reject(new ApiError(500, 'INTERNAL', 'Late failure'));
      });
      svc.fetchAdminStores.mockImplementation((status?: string, cursor?: number) =>
        cursor ? late : Promise.resolve({ stores: [store()], nextCursor: status ? null : 50 }),
      );
      renderList();
      fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
      pickStatus('Suspended');
      await waitFor(() => expect(screen.queryByRole('button', { name: /Load more/ })).toBeNull());
      await act(async () => {
        settle();
        await late.catch(() => {});
      });
      expect(screen.queryByText('Late Cafe')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.queryByRole('button', { name: /Load more|Try again/ })).toBeNull();
    },
  );
});
