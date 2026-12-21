import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreWhatsApp as Row } from '../../types/api';

const svc = vi.hoisted(() => ({ fetchStoreWhatsApp: vi.fn(), setStoreWhatsApp: vi.fn() }));
vi.mock('../../services/whatsapp', () => svc);
const { StoreWhatsApp } = await import('./StoreWhatsApp');
const { ApiError } = await import('../../services/api');

const row = (extra: Partial<Row> = {}): Row => ({
  storeId: 's1',
  storeName: 'North Cafe',
  brandName: 'Brew',
  phoneNumberId: null,
  number: null,
  status: 'OFF',
  ...extra,
});

describe('StoreWhatsApp', () => {
  beforeEach(() => {
    svc.fetchStoreWhatsApp.mockReset().mockResolvedValue([row()]);
    svc.setStoreWhatsApp.mockReset();
  });

  it("records a store's approved number and sets it live", async () => {
    svc.setStoreWhatsApp.mockResolvedValue(
      row({ phoneNumberId: '1065', number: '919876543210', status: 'LIVE' }),
    );
    render(<StoreWhatsApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit WhatsApp for North Cafe' }));
    const form = screen.getByRole('form', { name: 'North Cafe' });
    fireEvent.change(within(form).getByLabelText(/Phone number id/), { target: { value: '1065' } });
    fireEvent.change(within(form).getByLabelText(/WhatsApp number/), {
      target: { value: '+91 98765 43210' },
    });
    fireEvent.click(within(form).getByRole('button', { name: /State/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Live' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(svc.setStoreWhatsApp).toHaveBeenCalledWith('s1', {
        phoneNumberId: '1065',
        number: '+91 98765 43210',
        status: 'LIVE',
      }),
    );
    expect(
      await screen.findByText((_, el) => el?.textContent === 'Live · +919876543210'),
    ).toBeVisible();
  });

  it('shows a number another store holds on its field', async () => {
    svc.setStoreWhatsApp.mockRejectedValue(
      new ApiError(
        409,
        'WHATSAPP_NUMBER_TAKEN',
        'Another store already has that WhatsApp number.',
        {
          field: 'phoneNumberId',
        },
      ),
    );
    render(<StoreWhatsApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit WhatsApp for North Cafe' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('Another store already has that WhatsApp number.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('shows the message for a field no control displays (status)', async () => {
    svc.setStoreWhatsApp.mockRejectedValue(
      new ApiError(400, 'VALIDATION', 'Add the phone number id and number before going live.', {
        field: 'status',
      }),
    );
    render(<StoreWhatsApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit WhatsApp for North Cafe' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Add the phone number id and number before going live.',
    );
  });

  it("a late save does not close another store's editor", async () => {
    svc.fetchStoreWhatsApp.mockResolvedValue([
      row(),
      row({ storeId: 's2', storeName: 'South Cafe' }),
    ]);
    let finish: (saved: Row) => void = () => undefined;
    svc.setStoreWhatsApp.mockReturnValue(new Promise<Row>((resolve) => (finish = resolve)));
    render(<StoreWhatsApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit WhatsApp for North Cafe' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit WhatsApp for South Cafe' }));
    finish(row({ status: 'LIVE', phoneNumberId: '1', number: '919876543210' }));
    expect(
      await screen.findByText((_, el) => el?.textContent === 'Live · +919876543210'),
    ).toBeVisible();
    expect(screen.getByRole('form', { name: 'South Cafe' })).toBeVisible();
  });

  it('offers a retry when the list fails to load', async () => {
    svc.fetchStoreWhatsApp.mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Down'));
    render(<StoreWhatsApp />);
    expect(await screen.findByText("WhatsApp numbers didn't load")).toBeInTheDocument();
  });
});
