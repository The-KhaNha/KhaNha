import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canEditPolicy, MANAGE_TABS } from '../features/manage/manageRules';
import { templateRules } from '../features/policy/policyRules';
import { ApiError } from '../services/api';
import type { CancellationPolicy, User } from '../types/api';

const state = vi.hoisted(() => ({
  policy: null as CancellationPolicy | null,
  maxFee: 0,
  error: null as ApiError | null,
  mutate: vi.fn(),
  retry: vi.fn(),
}));
vi.mock('../features/stores/useStores', async () => {
  const { useState } = await import('react');
  return {
    // As the real hook: the saved policy comes back through `mutate`.
    useStoreByRef: () => {
      const [saved, setPolicy] = useState<CancellationPolicy | null>(null);
      const policy = saved ?? state.policy;
      return {
        store: policy && { cancellationPolicy: policy },
        isLoading: false,
        error: state.error,
        retry: state.retry,
        mutate: (
          change: (s: { cancellationPolicy: CancellationPolicy } | undefined) => unknown,
        ) => {
          state.mutate();
          const next = change({ cancellationPolicy: policy! }) as {
            cancellationPolicy: CancellationPolicy;
          };
          setPolicy(next.cancellationPolicy);
        },
      };
    },
  };
});
vi.mock('../features/config/useConfig', () => ({
  useConfig: () => ({
    limits: { maxLinesPerOrder: 20, maxCancellationFeePercent: state.maxFee },
    legal: { standardCancelMinutes: 5 },
  }),
}));
const svc = vi.hoisted(() => ({ setCancellationPolicy: vi.fn() }));
vi.mock('../services/manage', () => svc);
const { ManagePolicyTab } = await import('./ManagePolicy');

const standard: CancellationPolicy = {
  version: 1,
  template: 'STANDARD',
  summary: 'x',
  rules: templateRules('STANDARD', 5),
};
const store = { id: 's1', slug: 'cafe' };
const leave = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(() => {
  vi.resetAllMocks();
  state.policy = standard;
  state.maxFee = 0;
  state.error = null;
});

describe('ManagePolicyTab', () => {
  it('shows each template with its sentence, and saves the one chosen', async () => {
    svc.setCancellationPolicy.mockResolvedValue({ ...standard, version: 2, template: 'STRICT' });
    render(<ManagePolicyTab store={store} />);
    expect(screen.getByText('No cancellation once your order is placed.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Before preparing starts: a full refund within 5 minutes of paying, then no cancellation.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Strict/));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(svc.setCancellationPolicy).toHaveBeenCalledWith('s1', { template: 'STRICT' });
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(state.mutate).toHaveBeenCalled();
  });

  it('hides the refund percentage while the site allows no fee, and sends full refunds', async () => {
    svc.setCancellationPolicy.mockResolvedValue(standard);
    render(<ManagePolicyTab store={store} />);
    fireEvent.click(screen.getByLabelText(/Custom/));
    expect(screen.queryByLabelText(/Refund \(%\)/)).not.toBeInTheDocument();
    // The preview the customer will read, beside the Standard template's own sentence.
    expect(
      screen.getAllByText(/Before preparing starts: a full refund within 5 minutes of paying/),
    ).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(svc.setCancellationPolicy).toHaveBeenCalled());
    const body = svc.setCancellationPolicy.mock.calls[0]![1] as {
      rules: { refundPercent: number }[];
    };
    expect(
      body.rules.filter((r) => r.refundPercent > 0).every((r) => r.refundPercent === 100),
    ).toBe(true);
  });

  it('asks for the percentage while the site allows a fee, and holds it above the floor', () => {
    state.maxFee = 30;
    render(<ManagePolicyTab store={store} />);
    fireEvent.click(screen.getByLabelText(/Custom/));
    const percent = screen.getAllByLabelText(/Refund \(%\)/)[0]!;
    fireEvent.change(percent, { target: { value: '50' } });
    expect(screen.getByText('Enter 70 to 100.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(percent, { target: { value: '80' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('warns before leaving with an unsaved choice, and not after it is saved', async () => {
    svc.setCancellationPolicy.mockResolvedValue({ ...standard, template: 'FLEXIBLE' });
    render(<ManagePolicyTab store={store} />);
    expect(leave()).toBe(false);
    fireEvent.click(screen.getByLabelText(/Flexible/));
    expect(leave()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved');
    // The listener goes in a passive effect, which can run just after "Saved" reaches the DOM.
    await waitFor(() => expect(leave()).toBe(false));
  });

  it('shows the server refusal and keeps the form', async () => {
    svc.setCancellationPolicy.mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'A refund cannot grow.'),
    );
    render(<ManagePolicyTab store={store} />);
    fireEvent.click(screen.getByLabelText(/Flexible/));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('A refund cannot grow.');
  });

  it('follows a refreshed policy while the form is untouched, and never saves over it stale', () => {
    const strict = { ...standard, version: 2, template: 'STRICT' as const, rules: [] };
    const { rerender } = render(<ManagePolicyTab store={store} />);
    expect(screen.getByLabelText(/Standard/)).toBeChecked();
    state.policy = strict;
    rerender(<ManagePolicyTab store={store} />);
    expect(screen.getByLabelText(/Strict/)).toBeChecked();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('keeps an edit made before a refresh, and compares to the newest policy', () => {
    const { rerender } = render(<ManagePolicyTab store={store} />);
    fireEvent.click(screen.getByLabelText(/Flexible/));
    state.policy = { ...standard, version: 2, template: 'FLEXIBLE', rules: [] };
    rerender(<ManagePolicyTab store={store} />);
    expect(screen.getByLabelText(/Flexible/)).toBeChecked();
    // The edit now equals the loaded policy: nothing left to save.
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('keeps CUSTOM chosen after a custom field is edited, whatever template a refresh brings', () => {
    state.policy = { ...standard, template: 'CUSTOM' };
    const { rerender } = render(<ManagePolicyTab store={store} />);
    const windowField = screen.getAllByLabelText('Free window (minutes after paying)')[0];
    if (!windowField) throw new Error('no free-window field');
    fireEvent.change(windowField, { target: { value: '7' } });
    state.policy = { ...standard, version: 2, template: 'STRICT', rules: [] };
    rerender(<ManagePolicyTab store={store} />);
    expect(screen.getByLabelText(/Custom/)).toBeChecked();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('shows a refresh error with a retry while a cached policy fills the form', () => {
    state.error = new ApiError(0, 'UNREACHABLE', 'offline');
    render(<ManagePolicyTab store={store} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/Couldn't refresh the policy/);
    expect(screen.getByLabelText(/Standard/)).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(state.retry).toHaveBeenCalled();
  });

  it('shows a custom policy the form cannot represent read-only, until it is replaced', async () => {
    state.policy = {
      version: 3,
      template: 'CUSTOM',
      summary: 'Free within 5 minutes, then a full refund.',
      rules: [
        { stage: 'PLACED', customerMayCancel: true, refundPercent: 100, withinMinutesOfPayment: 5 },
        { stage: 'PLACED', customerMayCancel: true, refundPercent: 100 },
        { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
      ],
    };
    render(<ManagePolicyTab store={store} />);
    expect(screen.getByText(/rules the editor can't show/)).toBeInTheDocument();
    expect(screen.getByText(/Free within 5 minutes, then a full refund\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Replace with a simpler policy' }));
    expect(screen.getByLabelText(/Custom/)).toBeChecked();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(svc.setCancellationPolicy).not.toHaveBeenCalled();
  });

  it('shows a retry when the store did not load', () => {
    state.policy = null;
    render(<ManagePolicyTab store={store} />);
    expect(screen.getByRole('button', { name: /Try Again/i })).toBeInTheDocument();
  });
});

describe('the Cancellation tab', () => {
  const user = (over: Partial<User>) =>
    ({ ownedBrands: [], memberships: [], role: 'CUSTOMER', ...over }) as unknown as User;
  const s = { id: 's1', brand: { id: 'b1', name: 'B', slug: 'b' } };
  it('exists, for the roles holding policy.edit only', () => {
    expect(MANAGE_TABS.some((t) => t.path === 'policy')).toBe(true);
    expect(canEditPolicy(user({ ownedBrands: [{ id: 'b1' }] as never }), s)).toBe(true);
    expect(
      canEditPolicy(user({ memberships: [{ storeId: 's1', role: 'MANAGER' }] as never }), s),
    ).toBe(true);
    expect(
      canEditPolicy(user({ memberships: [{ storeId: 's1', role: 'STAFF' }] as never }), s),
    ).toBe(false);
    expect(canEditPolicy(user({ role: 'ADMIN' }), s)).toBe(false);
  });
});
