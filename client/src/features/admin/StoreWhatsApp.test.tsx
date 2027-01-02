import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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
  shared: false,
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
    fireEvent.click(screen.getByRole('button', { name: 'Go live' }));
    await waitFor(() =>
      expect(svc.setStoreWhatsApp).toHaveBeenCalledWith('s1', {
        phoneNumberId: '1065',
        number: '+91 98765 43210',
        status: 'LIVE',
        shared: false,
      }),
    );
    expect(await screen.findByText('+919876543210')).toBeVisible();
    expect(screen.getByText('Live')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('puts a café on the KhaNha number, and its row says so (P16)', async () => {
    svc.fetchStoreWhatsApp.mockResolvedValue([row()]);
    svc.setStoreWhatsApp.mockResolvedValue(row({ shared: true }));
    render(<StoreWhatsApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit WhatsApp for North Cafe' }));
    const form = screen.getByRole('form', { name: 'North Cafe' });
    fireEvent.click(within(form).getByRole('switch', { name: /On the KhaNha number/ }));
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(svc.setStoreWhatsApp).toHaveBeenCalledWith(
        's1',
        expect.objectContaining({ status: 'OFF', shared: true }),
      ),
    );
    expect(await screen.findByText('KhaNha number')).toBeVisible();
  });

  it('asks before going live, and keeping it off sends nothing', async () => {
    render(<StoreWhatsApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit WhatsApp for North Cafe' }));
    fireEvent.click(screen.getByRole('button', { name: /State/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Live' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      screen.getByText(
        'Customers will see Get updates on WhatsApp, and each message counts against the monthly cap.',
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Not yet' }));
    expect(screen.queryByRole('button', { name: 'Go live' })).toBeNull();
    expect(svc.setStoreWhatsApp).not.toHaveBeenCalled();
    expect(screen.getByRole('form', { name: 'North Cafe' })).toBeVisible();
  });

  it('Escape on the open state list closes the list, not the sheet', async () => {
    render(<StoreWhatsApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit WhatsApp for North Cafe' }));
    fireEvent.click(screen.getByRole('button', { name: /State/ }));
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('saves a store that is already live without asking', async () => {
    const live = row({ status: 'LIVE', phoneNumberId: '1', number: '919876543210' });
    svc.fetchStoreWhatsApp.mockResolvedValue([live]);
    svc.setStoreWhatsApp.mockResolvedValue(live);
    render(<StoreWhatsApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit WhatsApp for North Cafe' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('button', { name: 'Go live' })).toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(svc.setStoreWhatsApp).toHaveBeenCalledWith('s1', {
      phoneNumberId: '1',
      number: '919876543210',
      status: 'LIVE',
      shared: false,
    });
  });

  it('shows a save that fails after Back closed the sheet on the store row', async () => {
    let fail: (error: Error) => void = () => undefined;
    svc.setStoreWhatsApp.mockReturnValue(new Promise<Row>((_, reject) => (fail = reject)));
    render(<StoreWhatsApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit WhatsApp for North Cafe' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    act(() => void window.dispatchEvent(new PopStateEvent('popstate', { state: null })));
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => fail(new ApiError(500, 'INTERNAL', 'Down')));
    expect(screen.getByRole('alert')).toHaveTextContent('Not saved: Down');
    // Opening the editor again drops the old message.
    fireEvent.click(screen.getByRole('button', { name: 'Edit WhatsApp for North Cafe' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  /** Saves, closes the sheet with Back while it is in flight, and reopens the same store. */
  async function saveThenBackAndReopen() {
    let resolve: (saved: Row) => void = () => undefined;
    let reject: (error: Error) => void = () => undefined;
    svc.setStoreWhatsApp.mockReturnValueOnce(
      new Promise<Row>((ok, fail) => ((resolve = ok), (reject = fail))),
    );
    render(<StoreWhatsApp />);
    const edit = await screen.findByRole('button', { name: 'Edit WhatsApp for North Cafe' });
    fireEvent.click(edit);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    act(() => void window.dispatchEvent(new PopStateEvent('popstate', { state: null })));
    fireEvent.click(edit);
    return { resolve, reject };
  }

  it('an earlier save that succeeds leaves the reopened editor and its draft', async () => {
    const first = await saveThenBackAndReopen();
    fireEvent.change(screen.getByLabelText(/Phone number id/), { target: { value: '2' } });
    await act(async () => first.resolve(row({ phoneNumberId: '1' })));
    expect(screen.getByLabelText(/Phone number id/)).toHaveValue('2');
  });

  it('drops the failure of a save that a newer successful one replaced', async () => {
    const first = await saveThenBackAndReopen();
    svc.setStoreWhatsApp.mockResolvedValue(row());
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => first.reject(new ApiError(500, 'INTERNAL', 'Down')));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps a failure hidden when an even older save succeeds after the newest one', async () => {
    const first = await saveThenBackAndReopen();
    let fail: (error: Error) => void = () => undefined;
    svc.setStoreWhatsApp.mockReturnValueOnce(new Promise<Row>((_, reject) => (fail = reject)));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    act(() => void window.dispatchEvent(new PopStateEvent('popstate', { state: null })));
    fireEvent.click(screen.getByRole('button', { name: 'Edit WhatsApp for North Cafe' }));
    svc.setStoreWhatsApp.mockResolvedValue(row());
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => first.resolve(row()));
    await act(async () => fail(new ApiError(500, 'INTERNAL', 'Down')));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the newest saved number when an older save answers last', async () => {
    const first = await saveThenBackAndReopen();
    svc.setStoreWhatsApp.mockResolvedValue(row({ number: '919000000002' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('+919000000002')).toBeVisible();
    await act(async () => first.resolve(row({ number: '919000000001' })));
    expect(screen.getByText('+919000000002')).toBeVisible();
    expect(screen.queryByText('+919000000001')).toBeNull();
  });

  it('puts stores waiting for Meta first', async () => {
    svc.fetchStoreWhatsApp.mockResolvedValue([
      row({ status: 'LIVE' }),
      row({ storeId: 's2', storeName: 'South Cafe', status: 'PENDING' }),
    ]);
    render(<StoreWhatsApp />);
    const rows = await screen.findAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('South Cafe');
    expect(rows[0]).toHaveTextContent('Waiting for Meta');
  });

  it('shows the monthly cap with a link to change it', async () => {
    render(<StoreWhatsApp monthlyCap={500} />, { wrapper: MemoryRouter });
    expect(await screen.findByText(/500 WhatsApp order updates a month/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Change the cap' })).toHaveAttribute(
      'href',
      '/admin/settings/whatsapp',
    );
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
    expect(await screen.findByText('+919876543210')).toBeVisible();
    expect(screen.getByRole('form', { name: 'South Cafe' })).toBeVisible();
  });

  it('offers a retry when the list fails to load', async () => {
    svc.fetchStoreWhatsApp.mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Down'));
    render(<StoreWhatsApp />);
    expect(await screen.findByText("WhatsApp numbers didn't load")).toBeInTheDocument();
  });
});
