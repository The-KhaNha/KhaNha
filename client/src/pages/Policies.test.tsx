import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_FALLBACK } from '../features/config/fallbacks';
import type { Config } from '../types/api';

const state = vi.hoisted(() => ({
  legal: null as Config['legal'] | null,
  isLoading: false,
  error: null as null | { message: string; isUnreachable: boolean },
  retry: () => {},
  limits: { maxCancellationFeePercent: 0 },
}));
vi.mock('../features/config/useConfig', () => ({
  useConfig: () => ({ limits: state.limits }),
  useConfigState: () => state,
}));
vi.mock('../features/complaints/OfficerComplaints', () => ({
  OfficerComplaints: () => <p>your complaints</p>,
}));
const { PoliciesPage } = await import('./Policies');
const { useAuthStore } = await import('../features/auth/authStore');

const withLegal = (legal: Partial<Config['legal']>): Config['legal'] => ({
  ...CONFIG_FALLBACK.legal,
  ...legal,
});

describe('PoliciesPage', () => {
  beforeEach(() => {
    state.legal = null;
    state.isLoading = false;
    state.error = null;
    state.retry = vi.fn();
    state.limits.maxCancellationFeePercent = 0;
  });

  it('promises no cancellation fee only while the site allows none', () => {
    state.legal = withLegal({});
    const { container, rerender } = render(<PoliciesPage />, { wrapper: MemoryRouter });
    expect(container).toHaveTextContent('We never charge a fee for cancelling.');
    expect(container).toHaveTextContent('you get back everything you paid for it');

    state.limits.maxCancellationFeePercent = 25;
    rerender(<PoliciesPage />);
    expect(container).not.toHaveTextContent('never charge a fee');
    expect(container).not.toHaveTextContent('never take a fee');
    expect(container).toHaveTextContent('a café may keep a fee of up to 25% of what you paid');
    expect(container).toHaveTextContent(
      'When the café cancels an order, you get back everything you paid for it',
    );
  });

  it('states the free minutes the admin set', () => {
    state.legal = withLegal({ standardCancelMinutes: 7 });
    const { rerender } = render(<PoliciesPage />, { wrapper: MemoryRouter });
    expect(screen.getByText(/for free within 7 minutes of ordering/)).toBeInTheDocument();
    state.legal = withLegal({ standardCancelMinutes: 1 });
    rerender(<PoliciesPage />);
    // Starting the order ends the free time early (domain/cancellation.ts), so the minutes are never promised alone.
    expect(
      screen.getByText(/within 1 minute of ordering, unless the café starts preparing it first/),
    ).toBeInTheDocument();
  });

  it('shows the officer and the seller, each reachable in one tap', () => {
    state.legal = withLegal({
      officerName: 'Asha Rao',
      officerDesignation: 'Manager',
      officerEmail: 'asha@cafe.test',
      officerPhone: '+91 80 4567 8900',
      sellerName: 'Campus Foods',
      sellerAddress: '12 Library Road',
      supportEmail: 'help@cafe.test',
    });
    render(<PoliciesPage />, { wrapper: MemoryRouter });
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByText('12 Library Road')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'asha@cafe.test' })).toHaveAttribute(
      'href',
      'mailto:asha@cafe.test',
    );
    expect(screen.getByRole('link', { name: '+91 80 4567 8900' })).toHaveAttribute(
      'href',
      'tel:+918045678900',
    );
    expect(screen.getByText(/within 48 hours/)).toBeInTheDocument();
  });

  it('leaves out what no admin typed in, labels and promises included', () => {
    state.legal = withLegal({});
    const { container, rerender } = render(<PoliciesPage />, { wrapper: MemoryRouter });
    expect(container.querySelector('dt')).toBeNull();
    expect(screen.queryByText(/officer/i)).toBeNull();
    expect(screen.queryByText('Who runs this service')).toBeNull();

    // A name alone is nobody to write to: no promise about answering.
    state.legal = withLegal({ officerName: 'Asha Rao' });
    rerender(<PoliciesPage />);
    expect([...container.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual(['Name']);
    expect(screen.queryByText(/48 hours/)).toBeNull();
  });

  it('shows a designation saved alone, with no promise to answer', () => {
    state.legal = withLegal({ officerDesignation: 'Manager' });
    render(<PoliciesPage />, { wrapper: MemoryRouter });
    expect(screen.getByText('Manager')).toBeInTheDocument();
    expect(screen.queryByText(/48 hours/)).toBeNull();
  });

  it('keeps a saved copy readable when a refresh fails, and says it may be old', () => {
    state.legal = withLegal({ officerName: 'Asha Rao' });
    state.error = { message: 'offline', isUnreachable: true };
    render(<PoliciesPage />, { wrapper: MemoryRouter });
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Showing your saved policies');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(state.retry).toHaveBeenCalled();
  });

  it('says nothing while the config is loading', () => {
    state.isLoading = true;
    render(<PoliciesPage />, { wrapper: MemoryRouter });
    expect(screen.getByLabelText('Loading policies')).toBeInTheDocument();
    expect(screen.queryByText('Cancelling an order')).toBeNull();
  });

  it('offers a retry when the config never loaded, instead of the fallback as fact', () => {
    state.error = { message: 'offline', isUnreachable: true };
    render(<PoliciesPage />, { wrapper: MemoryRouter });
    expect(screen.queryByText('Cancelling an order')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(state.retry).toHaveBeenCalled();
  });

  it('offers the grievance officer form and the own complaints to a signed-in customer only', () => {
    state.legal = withLegal({});
    const view = render(<PoliciesPage />, { wrapper: MemoryRouter });
    expect(screen.queryByText('your complaints')).toBeNull();
    view.unmount();
    useAuthStore.setState({ user: { id: 'u1' } as never });
    render(<PoliciesPage />, { wrapper: MemoryRouter });
    expect(screen.getByText('your complaints')).toBeInTheDocument();
    useAuthStore.setState({ user: null });
  });

  it('ends with the terms and the privacy policy, not a link to itself', () => {
    state.legal = withLegal({});
    render(<PoliciesPage />, { wrapper: MemoryRouter });
    const nav = screen.getByRole('navigation', { name: 'Legal' });
    expect(nav.querySelectorAll('a')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/legal/terms');
    expect(screen.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/legal/privacy');
  });
});
