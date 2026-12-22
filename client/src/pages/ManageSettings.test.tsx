import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canEditSettings } from '../features/manage/manageRules';
import { ApiError } from '../services/api';
import type { User } from '../types/api';

const flags = vi.hoisted(() => ({
  features: null as Record<string, boolean> | null,
  failed: null as Error | null,
  retry: vi.fn(),
}));
vi.mock('../features/stores/useStores', () => ({
  useStoreFeatures: () => ({ features: flags.features, failed: flags.failed, retry: flags.retry }),
}));
const svc = vi.hoisted(() => ({ fetchStoreSettings: vi.fn(), updateStoreSettings: vi.fn() }));
vi.mock('../services/manage', () => svc);
const { ManageSettingsTab } = await import('./ManageSettings');

const saved = {
  maxQuantityPerItem: 10,
  lowStockThreshold: 5,
  staffOrderListLimit: 100,
  lastOrderMinutesBeforeClose: 0,
  etaBaseMinutes: 15,
  etaExtraItemMinutes: 1,
  etaParallelOrders: 2,
  etaQueueMinutes: 3,
  etaBufferMinutes: 3,
  etaMaxMinutes: 90,
  prepGroupMinutes: 5,
  staffCanEditStock: true,
  whatsappInboxEnabled: true,
  pickupWindowMinutes: 30,
};
const field = (name: RegExp) => screen.getByLabelText(name);

beforeEach(() => {
  vi.resetAllMocks();
  flags.features = null;
  flags.failed = null;
  svc.fetchStoreSettings.mockResolvedValue(saved);
});

describe('ManageSettingsTab', () => {
  it('sends only the changed field and confirms the save', async () => {
    svc.updateStoreSettings.mockResolvedValue({ ...saved, lowStockThreshold: 8 });
    render(<ManageSettingsTab storeId="s1" />);
    const input = await screen.findByLabelText(/Low-stock/);
    fireEvent.change(input, { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(svc.updateStoreSettings).toHaveBeenCalledWith('s1', { lowStockThreshold: 8 });
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it("shows the API's own bounds message when it refuses a value", async () => {
    svc.updateStoreSettings.mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'maxQuantityPerItem must be at most 50'),
    );
    render(<ManageSettingsTab storeId="s1" />);
    const input = await screen.findByLabelText(/Most of one item/);
    fireEvent.change(input, { target: { value: '99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('at most 50');
    fireEvent.change(input, { target: { value: '40' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('still warns before a reload when one value changed and another input was emptied', async () => {
    render(<ManageSettingsTab storeId="s1" />);
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    fireEvent.change(await screen.findByLabelText(/Low-stock/), { target: { value: '8' } });
    fireEvent.change(field(/Stop orders/), { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(leave()).toBe(true);
    fireEvent.change(field(/Low-stock/), { target: { value: '5' } });
    fireEvent.change(field(/Stop orders/), { target: { value: '0' } });
    expect(leave()).toBe(false);
  });

  it('keeps Save off for a non-number and offers a retry when the load fails', async () => {
    svc.fetchStoreSettings.mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'boom'));
    render(<ManageSettingsTab storeId="s1" />);
    fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    fireEvent.change(await screen.findByLabelText(/Stop orders/), { target: { value: 'x' } });
    expect(screen.getByText('Enter a whole number.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled());
    expect(field(/Stop orders/)).toBeInTheDocument();
  });
});

describe('canEditSettings', () => {
  const store = { id: 's1', brand: { id: 'b1', name: 'B', slug: 'b' } };
  const base = { role: 'CUSTOMER', memberships: [], ownedBrands: [] } as unknown as User;
  it('is for the owner and a manager, never an admin or staff', () => {
    expect(canEditSettings({ ...base, ownedBrands: [store.brand] }, store)).toBe(true);
    const member = (role: 'MANAGER' | 'STAFF') =>
      ({ ...base, memberships: [{ storeId: 's1', storeSlug: 's', storeName: 'S', role }] }) as User;
    expect(canEditSettings(member('MANAGER'), store)).toBe(true);
    expect(canEditSettings(member('STAFF'), store)).toBe(false);
    expect(canEditSettings({ ...base, role: 'ADMIN' }, store)).toBe(false);
  });
});

describe('ManageSettingsTab wait time', () => {
  it('shows one number when the longest wait cuts the example', async () => {
    render(<ManageSettingsTab storeId="s1" />);
    await screen.findByText(/a 2-item order shows/);
    fireEvent.change(field(/One order takes/), { target: { value: '60' } });
    fireEvent.change(field(/Never promise more than/), { target: { value: '60' } });
    expect(
      screen.getByText('With 4 orders ahead, a 2-item order shows ~60 min'),
    ).toBeInTheDocument();
  });

  it('shows the live example and refuses a longest wait below one order', async () => {
    render(<ManageSettingsTab storeId="s1" />);
    expect(
      await screen.findByText('With 4 orders ahead, a 2-item order shows ~22–25 min'),
    ).toBeInTheDocument();
    fireEvent.change(field(/Never promise more than/), { target: { value: '12' } });
    expect(screen.getByText('Must be at least what one order takes.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(field(/One order takes/), { target: { value: '10' } });
    fireEvent.change(field(/Never promise more than/), { target: { value: '60' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });
});

describe('ManageSettingsTab pickup window', () => {
  it('shows "Collect within" with the flag off, refuses an out-of-bounds value and saves a valid one', async () => {
    svc.updateStoreSettings.mockResolvedValue({ ...saved, pickupWindowMinutes: 45 });
    render(<ManageSettingsTab storeId="s1" />);
    const window = await screen.findByLabelText(/Collect within/);
    expect(window).toHaveValue('30');
    fireEvent.change(window, { target: { value: '5' } });
    expect(screen.getByText(/between 10 and 240/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(window, { target: { value: '45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(svc.updateStoreSettings).toHaveBeenCalledWith('s1', { pickupWindowMinutes: 45 });
  });
});

describe('the WhatsApp inbox switch', () => {
  it('is hidden while whatsapp_chat is off for this store', async () => {
    flags.features = { whatsapp_chat: false };
    render(<ManageSettingsTab storeId="s1" />);
    await screen.findByLabelText(/Low-stock/);
    expect(screen.queryByRole('switch', { name: 'WhatsApp inbox' })).toBeNull();
  });

  it('saves as it flips, and shows the refusal', async () => {
    flags.features = { whatsapp_chat: true };
    svc.updateStoreSettings.mockResolvedValueOnce({ ...saved, whatsappInboxEnabled: false });
    render(<ManageSettingsTab storeId="s1" />);
    const toggle = await screen.findByRole('switch', { name: 'WhatsApp inbox' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);
    expect(svc.updateStoreSettings).toHaveBeenCalledWith('s1', { whatsappInboxEnabled: false });
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
    svc.updateStoreSettings.mockRejectedValueOnce(new ApiError(403, 'FORBIDDEN', 'No.'));
    fireEvent.click(toggle);
    expect(await screen.findByRole('alert')).toHaveTextContent('No.');
  });

  it('keeps its own value when a slower form save answers with the older one', async () => {
    flags.features = { whatsapp_chat: true };
    let answerSwitch: (v: typeof saved) => void = () => {};
    let answerForm: (v: typeof saved) => void = () => {};
    svc.updateStoreSettings
      .mockReturnValueOnce(new Promise((r) => (answerSwitch = r)))
      .mockReturnValueOnce(new Promise((r) => (answerForm = r)));
    render(<ManageSettingsTab storeId="s1" />);
    const toggle = await screen.findByRole('switch', { name: 'WhatsApp inbox' });
    fireEvent.click(toggle);
    fireEvent.change(field(/Low-stock/), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    answerSwitch({ ...saved, whatsappInboxEnabled: false });
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
    answerForm({ ...saved, lowStockThreshold: 8 }); // read before the flip: still says on
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(field(/Low-stock/)).toHaveValue('8');
  });
});

describe('ManageSettingsTab acceptance settings', () => {
  const withAcceptance = {
    ...saved,
    acceptanceMode: 'AUTO',
    acceptanceTimeoutSeconds: 300,
    slaBufferMinutes: 10,
    pickupWindowMinutes: 30,
  };

  it('hides them while the flag is off', async () => {
    svc.fetchStoreSettings.mockResolvedValue(withAcceptance);
    render(<ManageSettingsTab storeId="s1" />);
    await screen.findByLabelText(/Low-stock/);
    expect(screen.queryByText('Accepting orders')).toBeNull();
  });

  it('saves a changed mode and timeout when the flag is on, and refuses an out-of-bounds one', async () => {
    flags.features = { acceptance_flow: true };
    svc.fetchStoreSettings.mockResolvedValue(withAcceptance);
    svc.updateStoreSettings.mockResolvedValue({ ...withAcceptance, acceptanceMode: 'ALL' });
    render(<ManageSettingsTab storeId="s1" />);
    const timeout = await screen.findByLabelText(/Time to answer/);
    fireEvent.change(timeout, { target: { value: '30' } });
    expect(screen.getByText(/between 60 and 900/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(timeout, { target: { value: '120' } });
    fireEvent.click(screen.getByLabelText(/Ask for every order/));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(svc.updateStoreSettings).toHaveBeenCalledWith('s1', {
      acceptanceMode: 'ALL',
      acceptanceTimeoutSeconds: 120,
    });
  });

  it('keeps the form and offers Retry when the feature read failed, instead of reading it as off', async () => {
    flags.failed = new Error('down');
    svc.fetchStoreSettings.mockResolvedValue(withAcceptance);
    render(<ManageSettingsTab storeId="s1" />);
    await screen.findByLabelText(/Low-stock/);
    expect(screen.queryByText('Accepting orders')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(flags.retry).toHaveBeenCalledTimes(1);
  });

  it('shows the server-normalised value after a save, so the form is clean again', async () => {
    flags.features = { acceptance_flow: true };
    svc.fetchStoreSettings.mockResolvedValue(withAcceptance);
    svc.updateStoreSettings.mockResolvedValue({ ...withAcceptance, acceptanceTimeoutSeconds: 120 });
    render(<ManageSettingsTab storeId="s1" />);
    const timeout = await screen.findByLabelText(/Time to answer/);
    fireEvent.change(timeout, { target: { value: '0120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved');
    expect(screen.getByLabelText(/Time to answer/)).toHaveValue('120');
  });
});
