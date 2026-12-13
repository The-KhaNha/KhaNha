import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadCatalog } from '../lib/i18n';
import { makeOrder } from '../test/orderFixture';
import { followsTheSwitch, mountSwitchable } from '../test/langSwitch';
import type { ManagedMenuItem, ManagedStore, Store } from '../types/api';

/*
 * An error is made when a request fails and read later, and the language can change in between (LangGate keeps the
 * page mounted through a switch). A screen that kept the translated sentence would show the old language beside the
 * new labels, so each keeps the untranslated message and translates it as it draws it. See lib/errorText.ts.
 */

const api = vi.hoisted(() => ({
  publishStore: vi.fn(),
  unpublishStore: vi.fn(),
  pauseStore: vi.fn(),
  resumeStore: vi.fn(),
  revealCustomerPhone: vi.fn(),
  verifyPickup: vi.fn(),
  collectOrder: vi.fn(),
  fetchStock: vi.fn(),
  changeStock: vi.fn(),
  fetchStoreOrder: vi.fn(),
  fetchStockMovements: vi.fn(),
}));
vi.mock('../services/manageStores', () => ({
  publishStore: api.publishStore,
  unpublishStore: api.unpublishStore,
}));
vi.mock('../services/stores', () => ({ pauseStore: api.pauseStore, resumeStore: api.resumeStore }));
vi.mock('../services/orders', () => ({
  fetchStoreOrder: api.fetchStoreOrder,
  revealCustomerPhone: api.revealCustomerPhone,
  verifyPickup: api.verifyPickup,
  collectOrder: api.collectOrder,
}));
vi.mock('../services/stock', () => ({
  fetchStock: api.fetchStock,
  changeStock: api.changeStock,
  fetchStockMovements: api.fetchStockMovements,
}));
vi.mock('../lib/useBackToClose', () => ({ useBackToClose: () => {} }));
vi.mock('../features/orders/useQrScanner', () => ({
  useQrScanner: () => ({ videoRef: { current: null }, scanning: false }),
}));
vi.mock('../features/manage/usePhotoUpload', () => ({
  usePhotoUpload: () => ({
    status: 'idle',
    preview: null,
    uploadId: null,
    error: null,
    upload: vi.fn(),
    cancel: vi.fn(),
    retry: vi.fn(),
  }),
}));

const { ApiError } = await import('../services/api');
const { GoLive } = await import('../features/manage/GoLive');
const { PauseControl } = await import('../features/orders/PauseControl');
const { OrderDetailSheet } = await import('../features/orders/OrderDetailSheet');
const { VerifyPickup } = await import('../features/orders/VerifyPickup');
const { StockList } = await import('../features/stock/StockList');
const { ItemEditor } = await import('../features/manage/ItemEditor');

beforeAll(async () => {
  expect(await loadCatalog('hi')).toBe(true);
});
beforeEach(() => {
  vi.resetAllMocks();
  api.fetchStoreOrder.mockResolvedValue({ timeline: [] });
  api.fetchStockMovements.mockResolvedValue([]);
});

const refusal = (message: string) => new ApiError(400, 'REFUSED', message);

const draft = { id: 's1', slug: 'north', name: 'North', status: 'DRAFT', isTemplate: false };

describe('an error shown in one language follows a switch to the other', () => {
  it('go-live: a refused publish', async () => {
    api.publishStore.mockRejectedValue(refusal('Store not found.'));
    const view = mountSwitchable(
      <GoLive store={draft as ManagedStore} missing={[]} onChanged={() => {}} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await screen.findByRole('alert');
    await followsTheSwitch(view, () => screen.getByRole('alert'), 'Store not found.');
  });

  it('go-live: a failure with no server message, and a server sentence it does not know', async () => {
    api.publishStore.mockRejectedValueOnce(new Error('offline'));
    const view = mountSwitchable(
      <GoLive store={draft as ManagedStore} missing={[]} onChanged={() => {}} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await screen.findByRole('alert');
    await followsTheSwitch(
      view,
      () => screen.getByRole('alert'),
      'Something went wrong. Please try again.',
    );
    api.publishStore.mockRejectedValueOnce(refusal('Brand new server sentence.'));
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Brand new server sentence.'),
    );
    view.speak('hi');
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Brand new server sentence.'),
    );
  });

  it('the pause control: a refused pause', async () => {
    api.pauseStore.mockRejectedValue(refusal('The pause must end in the future.'));
    const open = { id: 's1', openState: 'OPEN', isOpen: true, nextChangeAt: null } as Store;
    function Harness() {
      const [store, setStore] = useState(open);
      return <PauseControl storeId="s1" store={store} mutate={(fn) => setStore(fn)} />;
    }
    const view = mountSwitchable(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Pause orders' }));
    fireEvent.click(screen.getByRole('button', { name: '15 min' }));
    await screen.findByRole('alert');
    await followsTheSwitch(
      view,
      () => screen.getByRole('alert'),
      'The pause must end in the future.',
    );
  });

  it('the order sheet: a phone number that could not be shown', async () => {
    api.revealCustomerPhone.mockRejectedValue(refusal('Order not found.'));
    const view = mountSwitchable(
      <OrderDetailSheet
        storeId="s1"
        order={makeOrder()}
        pending={false}
        offline={false}
        onChangeStatus={() => {}}
        onClose={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Call' }));
    await screen.findByRole('alert');
    await followsTheSwitch(view, () => screen.getByRole('alert'), 'Order not found.');
  });

  it('the pickup check: a code the server could not check', async () => {
    api.verifyPickup.mockRejectedValue(refusal('Order not found.'));
    const view = mountSwitchable(
      <VerifyPickup storeId="s1" order={makeOrder()} onClose={() => {}} onCollected={() => {}} />,
    );
    fireEvent.change(screen.getByLabelText(/6-digit code/i), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check code' }));
    await screen.findByText('Order not found.');
    await followsTheSwitch(
      view,
      () => screen.getByText(/ऑर्डर नहीं मिला।|Order not found\./),
      'Order not found.',
    );
  });

  it('the stock list: a refused change', async () => {
    const item = (id: string, name: string, stockQuantity: number) =>
      ({
        id,
        name,
        category: 'Snacks',
        description: '',
        price: 50,
        imageUrl: null,
        diet: null,
        isAvailable: true,
        isEnabled: true,
        isPopular: false,
        sortOrder: 0,
        stockQuantity,
        archivedAt: null,
      }) as ManagedMenuItem;
    api.fetchStock.mockResolvedValue({ items: [item('b', 'Tea', 2)], lowStockThreshold: 3 });
    api.changeStock.mockRejectedValue(refusal('That stock change is not valid.'));
    const view = mountSwitchable(<StockList store={{ id: 's1', slug: 'cafe' }} />);
    await screen.findByText('Tea');
    fireEvent.click(screen.getByRole('button', { name: 'One less Tea' }));
    await screen.findByRole('alert');
    await followsTheSwitch(
      view,
      () => screen.getByRole('alert'),
      'That stock change is not valid.',
    );
  });

  // A message with a value keeps the value beside its key, so the Hindi sentence has the number too.
  it('the item form: a field error with a number in it, and a server field error', async () => {
    const onSave = vi
      .fn()
      .mockRejectedValue(
        new ApiError(400, 'VALIDATION_ERROR', 'Item not found.', { field: 'name' }),
      );
    const view = mountSwitchable(
      <ItemEditor storeId="s1" item={null} categories={[]} onSave={onSave} onClose={() => {}} />,
    );
    fireEvent.change(screen.getByLabelText(/^Price/), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText(/^Takes longer by/), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    const hint = () => screen.getByText(/0 to \d+|0 से \d+/);
    const max = /to (\d+)/.exec(hint().textContent ?? '')?.[1] ?? '';
    await followsTheSwitch(view, hint, 'Enter a whole number from 0 to {max}.', { max });

    fireEvent.change(screen.getByLabelText(/^Takes longer by/), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Tea' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    await screen.findByText('Item not found.');
    await followsTheSwitch(
      view,
      () => screen.getByText(/Item not found\.|आइटम नहीं मिला।/),
      'Item not found.',
    );
  });
});
