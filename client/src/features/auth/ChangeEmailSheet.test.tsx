import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../../types/api';

vi.mock('../../lib/supabase', () => ({
  getSupabase: () => Promise.reject(new Error('not in this test')),
  mayHaveSession: () => false,
}));
const { requestEmailChange, confirmEmailChange, fetchMe } = vi.hoisted(() => ({
  requestEmailChange: vi.fn<(email: string) => Promise<void>>(),
  confirmEmailChange: vi.fn<(email: string, code: string) => Promise<boolean>>(),
  fetchMe: vi.fn<() => Promise<{ user: User }>>(),
}));
vi.mock('../../services/auth', () => ({
  requestEmailChange,
  confirmEmailChange,
  fetchMe,
  signIn: vi.fn(),
  signOut: vi.fn(async () => {}),
  register: vi.fn(),
}));
const { ApiError } = await import('../../services/api');
const { useAuthStore } = await import('./authStore');
const { ChangeEmailSheet } = await import('./ChangeEmailSheet');

const user = (email: string): User => ({
  id: 'u1',
  name: 'Ravi',
  email,
  emailVerified: true,
  phone: null,
  role: 'CUSTOMER',
  createdAt: '2026-11-01T00:00:00Z',
  memberships: [],
  ownedBrands: [],
});

const onChanged = vi.fn();
const onClose = vi.fn();
const open = () =>
  render(<ChangeEmailSheet email="old@example.com" onChanged={onChanged} onClose={onClose} />);

async function toCodes() {
  open();
  fireEvent.change(screen.getByLabelText('New email'), { target: { value: 'new@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send codes' }));
  await screen.findByLabelText('Code sent to old@example.com');
}

beforeEach(() => {
  requestEmailChange.mockReset();
  requestEmailChange.mockResolvedValue(undefined);
  confirmEmailChange.mockReset();
  fetchMe.mockReset();
  fetchMe.mockResolvedValue({ user: user('new@example.com') });
  onChanged.mockReset();
  onClose.mockReset();
  useAuthStore.setState({ user: user('old@example.com'), token: 't' });
});

describe('ChangeEmailSheet', () => {
  it('refuses the address the account already has, before sending anything', () => {
    open();
    fireEvent.change(screen.getByLabelText('New email'), { target: { value: 'OLD@example.com ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send codes' }));
    expect(screen.getByText('That is already your email.')).toBeVisible();
    expect(requestEmailChange).not.toHaveBeenCalled();
  });

  it('shows EMAIL_TAKEN on the address field', async () => {
    requestEmailChange.mockRejectedValueOnce(
      new ApiError(
        409,
        'EMAIL_TAKEN',
        'An account with this email already exists. Try signing in.',
        {
          field: 'email',
        },
      ),
    );
    open();
    fireEvent.change(screen.getByLabelText('New email'), {
      target: { value: 'taken@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send codes' }));
    expect(await screen.findByText(/already exists/)).toBeVisible();
    expect(screen.getByLabelText('New email')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getAllByText(/already exists/)).toHaveLength(1);
  });

  it('sends both codes, each for its own address, then reads the profile and reports the change', async () => {
    confirmEmailChange.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await toCodes();
    expect(screen.getByText(/Both inboxes got a code/)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Code sent to old@example.com'), {
      target: { value: '111111' },
    });
    fireEvent.change(screen.getByLabelText('Code sent to new@example.com'), {
      target: { value: '222222' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Change email' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith('new@example.com'));
    expect(confirmEmailChange.mock.calls).toEqual([
      ['old@example.com', '111111'],
      ['new@example.com', '222222'],
    ]);
    expect(useAuthStore.getState().user?.email).toBe('new@example.com');
  });

  it('when the profile read after the change fails, waits and retries only that read', async () => {
    confirmEmailChange.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    fetchMe.mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', "We couldn't reach the server."));
    await toCodes();
    fireEvent.change(screen.getByLabelText('Code sent to old@example.com'), {
      target: { value: '111111' },
    });
    fireEvent.change(screen.getByLabelText('Code sent to new@example.com'), {
      target: { value: '222222' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Change email' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Your email changed, but we couldn't refresh your profile.",
    );
    expect(onChanged).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user?.email).toBe('old@example.com');

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith('new@example.com'));
    expect(confirmEmailChange).toHaveBeenCalledTimes(2);
    expect(fetchMe).toHaveBeenCalledTimes(2);
    expect(useAuthStore.getState().user?.email).toBe('new@example.com');
  });

  it('on a retry, sends only the code that was not yet accepted', async () => {
    confirmEmailChange
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(
        new ApiError(400, 'CODE_INVALID', 'That code is wrong or has expired.'),
      )
      .mockResolvedValueOnce(true);
    await toCodes();
    fireEvent.change(screen.getByLabelText('Code sent to old@example.com'), {
      target: { value: '111111' },
    });
    fireEvent.change(screen.getByLabelText('Code sent to new@example.com'), {
      target: { value: '999999' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Change email' }));
    expect(await screen.findByText('That code is wrong or has expired.')).toBeVisible();
    expect(screen.getByLabelText('Code sent to new@example.com')).toHaveAttribute(
      'aria-invalid',
      'true',
    );

    fireEvent.change(screen.getByLabelText('Code sent to new@example.com'), {
      target: { value: '222222' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Change email' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(confirmEmailChange.mock.calls).toEqual([
      ['old@example.com', '111111'],
      ['new@example.com', '999999'],
      ['new@example.com', '222222'],
    ]);
  });
});
