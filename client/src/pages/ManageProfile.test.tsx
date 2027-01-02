import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ManagedStore } from '../types/api';

const api = vi.hoisted(() => ({ updateStoreProfile: vi.fn() }));
vi.mock('../services/manageStores', () => api);

const { ManageProfileTab } = await import('./ManageProfile');
const { ApiError } = await import('../services/api');

const store = {
  id: 's1',
  slug: 'north',
  name: 'North',
  status: 'DRAFT',
  isTemplate: false,
  area: 'Campus',
  address: null,
  contactPhone: null,
  tagline: 'Hot chai',
  description: '',
  tags: [] as string[],
  location: null,
} as ManagedStore;
const onSaved = vi.fn();

beforeEach(() => vi.resetAllMocks());

describe('ManageProfileTab', () => {
  it('saves only what changed and reloads the store', async () => {
    api.updateStoreProfile.mockResolvedValue({ ...store, address: '1 Road' });
    render(<ManageProfileTab store={store} onSaved={onSaved} />);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: ' 1 Road ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.updateStoreProfile).toHaveBeenCalledWith('s1', { addressLine: '1 Road' });
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });

  it("never sends back a field someone else changed meanwhile: only the person's own edit", async () => {
    api.updateStoreProfile.mockResolvedValue({
      ...store,
      name: 'South',
      contactPhone: '9876543210',
    });
    const { rerender } = render(<ManageProfileTab store={store} onSaved={onSaved} />);
    rerender(<ManageProfileTab store={{ ...store, name: 'South' }} onSaved={onSaved} />);
    expect(screen.getByLabelText('Name')).toHaveValue('South');
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '9876543210' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.updateStoreProfile).toHaveBeenCalledWith('s1', { contactPhone: '9876543210' });
  });

  it('Remove sends imageUploadId null with the save, and nothing about the photo otherwise', async () => {
    api.updateStoreProfile.mockResolvedValue({ ...store, imageUrl: null });
    render(
      <ManageProfileTab store={{ ...store, imageUrl: '/media/a-900.webp' }} onSaved={onSaved} />,
    );
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.updateStoreProfile).toHaveBeenCalledWith('s1', { imageUploadId: null });
  });

  it('keeps the saved photo state on screen while the store reload is pending', async () => {
    api.updateStoreProfile.mockResolvedValue({ ...store, imageUrl: null });
    const old = { ...store, imageUrl: '/media/a-900.webp' };
    const { container } = render(<ManageProfileTab store={old} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText('Saved')).toBeInTheDocument());
    // The store prop is still the old one (reload pending): the removed photo must not come back.
    expect(container.querySelector('img')).toBeNull();
  });

  it('hides Saved once the photo is changed again', async () => {
    const old = { ...store, imageUrl: '/media/a-900.webp' };
    api.updateStoreProfile.mockResolvedValue({ ...old, tagline: 'Hot' });
    render(<ManageProfileTab store={old} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText('Tagline'), { target: { value: 'Hot' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText('Saved')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it("shows the API's field error on its field", async () => {
    api.updateStoreProfile.mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'Enter a valid phone number.', {
        field: 'contactPhone',
      }),
    );
    render(<ManageProfileTab store={store} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter a valid phone number.')).toBeInTheDocument();
    expect(screen.getByLabelText('Phone')).toHaveAttribute('aria-invalid', 'true');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("a template has no place or phone: those are each branch's own", () => {
    render(<ManageProfileTab store={{ ...store, isTemplate: true }} onSaved={onSaved} />);
    expect(screen.queryByLabelText('Address')).toBeNull();
    expect(screen.getByLabelText('Tagline')).toBeInTheDocument();
  });
});

describe("ManageProfileTab: the café's WhatsApp", () => {
  it('shows the live number as a wa.me link and a QR code to print', async () => {
    render(
      <ManageProfileTab store={{ ...store, whatsappNumber: '919812345678' }} onSaved={onSaved} />,
    );
    expect(screen.getByRole('link', { name: 'wa.me/919812345678' })).toHaveAttribute(
      'href',
      'https://wa.me/919812345678',
    );
    expect(
      await screen.findByRole('img', { name: 'QR code for your café’s WhatsApp' }),
    ).toBeInTheDocument();
  });

  it('on the shared KhaNha number, links a chat that names the café (P16)', () => {
    const url = `https://wa.me/910000000001?text=${encodeURIComponent('Campus Cafe (campus-cafe)')}`;
    render(
      <ManageProfileTab
        store={{ ...store, whatsappNumber: '910000000001', whatsappChatUrl: url }}
        onSaved={onSaved}
      />,
    );
    expect(screen.getByRole('link', { name: /wa\.me\/910000000001/ })).toHaveAttribute('href', url);
  });

  it('shows nothing without a live number', () => {
    render(<ManageProfileTab store={{ ...store, whatsappNumber: null }} onSaved={onSaved} />);
    expect(screen.queryByRole('link', { name: /wa\.me/ })).not.toBeInTheDocument();
  });

  it("saves the café's own number, and a blank one clears it", async () => {
    api.updateStoreProfile.mockResolvedValue(store);
    render(
      <ManageProfileTab
        store={{ ...store, supportWhatsappNumber: '919812345678' }}
        onSaved={onSaved}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Café WhatsApp number/), { target: { value: ' ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.updateStoreProfile).toHaveBeenCalledWith('s1', { supportWhatsappNumber: null }),
    );
  });
});

describe('ManageProfileTab: cuisine and location', () => {
  afterEach(() => vi.unstubAllGlobals());
  const chip = (name: string) => screen.getByRole('button', { name });
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  it('saves up to three tags, the rest disabled', async () => {
    api.updateStoreProfile.mockResolvedValue(store);
    render(<ManageProfileTab store={store} onSaved={onSaved} />);
    for (const name of ['Chinese', 'Thali', 'Rolls']) fireEvent.click(chip(name));
    expect(chip('Biryani')).toBeDisabled();
    expect(chip('Thali')).toHaveAttribute('aria-pressed', 'true');
    save();
    await waitFor(() =>
      expect(api.updateStoreProfile).toHaveBeenCalledWith('s1', {
        tags: ['chinese', 'thali', 'rolls'],
      }),
    );
  });

  it("fills the location from the device's and saves it; Remove sends null", async () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (ok: PositionCallback) =>
          ok({ coords: { latitude: 12.971599, longitude: 77.594566 } } as GeolocationPosition),
      },
    });
    api.updateStoreProfile.mockResolvedValue({
      ...store,
      location: { lat: 12.9716, lng: 77.59457 },
    });
    render(<ManageProfileTab store={store} onSaved={onSaved} />);
    fireEvent.click(chip('Use this device’s location'));
    expect(screen.getByLabelText('Latitude')).toHaveValue('12.9716');
    save();
    await waitFor(() =>
      expect(api.updateStoreProfile).toHaveBeenCalledWith('s1', {
        location: { lat: 12.9716, lng: 77.59457 },
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Remove location' }));
    save();
    await waitFor(() =>
      expect(api.updateStoreProfile).toHaveBeenLastCalledWith('s1', { location: null }),
    );
  });

  /** A position request left pending until the test answers it. */
  const pendingLocation = () => {
    let ok!: PositionCallback;
    vi.stubGlobal('navigator', {
      geolocation: { getCurrentPosition: (success: PositionCallback) => (ok = success) },
    });
    return () =>
      act(() =>
        ok({ coords: { latitude: 12.971599, longitude: 77.594566 } } as GeolocationPosition),
      );
  };

  it.each(['Latitude', 'Longitude'])(
    'a late position never overwrites an edit of %s made meanwhile',
    (label) => {
      const arrive = pendingLocation();
      render(<ManageProfileTab store={store} onSaved={onSaved} />);
      fireEvent.click(chip('Use this device’s location'));
      fireEvent.change(screen.getByLabelText(label), { target: { value: '10' } });
      arrive();
      expect(screen.getByLabelText(label)).toHaveValue('10');
      const other = label === 'Latitude' ? 'Longitude' : 'Latitude';
      expect(screen.getByLabelText(other)).toHaveValue('');
    },
  );

  it('a late position never brings back a removed location', () => {
    const arrive = pendingLocation();
    render(
      <ManageProfileTab store={{ ...store, location: { lat: 1, lng: 2 } }} onSaved={onSaved} />,
    );
    fireEvent.click(chip('Use this device’s location'));
    fireEvent.click(chip('Remove location'));
    arrive();
    expect(screen.getByLabelText('Latitude')).toHaveValue('');
    expect(screen.getByLabelText('Longitude')).toHaveValue('');
  });

  it('does not send half a location', () => {
    render(<ManageProfileTab store={store} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '12' } });
    save();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter both numbers');
    expect(api.updateStoreProfile).not.toHaveBeenCalled();
  });
});
