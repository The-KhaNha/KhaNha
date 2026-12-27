import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({
  getSupabase: () => Promise.reject(new Error('not in this test')),
  mayHaveSession: () => false,
}));
const { sendEmailCode, verifyAuthenticatorCode } = vi.hoisted(() => ({
  sendEmailCode: vi.fn<(email: string) => Promise<void>>(),
  verifyAuthenticatorCode: vi.fn<(code: string) => Promise<void>>(),
}));
vi.mock('../../services/auth', () => ({ sendEmailCode, verifyAuthenticatorCode }));
const { ApiError } = await import('../../services/api');
const { DeleteFlow } = await import('./DeleteFlow');

const archive = vi.fn<(body: { confirmName: string; code?: string }) => Promise<unknown>>();
const onDone = vi.fn();
const onCancel = vi.fn();

const open = (kind: 'branch' | 'chain' = 'branch') =>
  render(
    <DeleteFlow
      kind={kind}
      name="North Cafe"
      email="owner@example.test"
      archive={archive}
      onDone={onDone}
      onCancel={onCancel}
    />,
  );

/** The first step: the typed name (any case), then the delete button. */
function confirmName(label = 'Delete branch') {
  fireEvent.change(screen.getByLabelText('Type North Cafe to confirm'), {
    target: { value: 'north cafe' },
  });
  fireEvent.click(screen.getByRole('button', { name: label }));
}

const askedForCode = () =>
  new ApiError(400, 'VALIDATION_ERROR', 'Enter the 6-digit code we emailed you.', {
    field: 'code',
  });

beforeEach(() => {
  for (const fn of [archive, onDone, onCancel, sendEmailCode, verifyAuthenticatorCode])
    fn.mockReset();
  sendEmailCode.mockResolvedValue(undefined);
  verifyAuthenticatorCode.mockResolvedValue(undefined);
});

describe('DeleteFlow', () => {
  it('waits for the typed name, says records are kept, and sends the name alone first', async () => {
    archive.mockResolvedValue({});
    open();
    expect(screen.getByText(/Order and payment records are kept/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Delete branch' })).toBeDisabled();
    confirmName();
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(archive).toHaveBeenCalledWith({ confirmName: 'North Cafe' });
  });

  it('asked for a code: emails one on request, then deletes with it', async () => {
    archive.mockRejectedValueOnce(askedForCode()).mockResolvedValueOnce({});
    open();
    confirmName();
    expect(await screen.findByRole('heading', { name: 'Confirm with a code' })).toBeVisible();
    // Nothing is sent until the person asks.
    expect(sendEmailCode).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByText(/We sent a 6-digit code to owner@example.test/)).toBeVisible();
    expect(sendEmailCode).toHaveBeenCalledWith('owner@example.test');

    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '123 456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete branch' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(archive).toHaveBeenLastCalledWith({ confirmName: 'North Cafe', code: '123456' });
  });

  it('refuses a code that is not 6 digits, and shows a wrong one on the field', async () => {
    archive
      .mockRejectedValueOnce(askedForCode())
      .mockRejectedValueOnce(
        new ApiError(400, 'CODE_INVALID', 'That code is wrong or has expired.', { field: 'code' }),
      );
    open();
    confirmName();
    await screen.findByLabelText('Code');
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete branch' }));
    expect(await screen.findByText('Enter the 6-digit code.')).toBeVisible();
    expect(archive).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete branch' }));
    expect(await screen.findByText('That code is wrong or has expired.')).toBeVisible();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('asked for the authenticator: verifies its code, then sends the delete again without one', async () => {
    archive
      .mockRejectedValueOnce(new ApiError(403, 'MFA_REQUIRED', 'Enter the code from your app.'))
      .mockResolvedValueOnce({});
    open('chain');
    expect(screen.getByRole('heading', { name: 'Delete this chain?' })).toBeVisible();
    confirmName('Delete chain');
    expect(
      await screen.findByRole('heading', { name: 'Enter your authenticator code' }),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Email me a code' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '482913' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete chain' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(verifyAuthenticatorCode).toHaveBeenCalledWith('482913');
    expect(archive).toHaveBeenLastCalledWith({ confirmName: 'North Cafe' });
  });

  it('in StrictMode (setup, cleanup, setup) still sends the delete after the authenticator check', async () => {
    archive
      .mockRejectedValueOnce(new ApiError(403, 'MFA_REQUIRED', 'Enter the code.'))
      .mockResolvedValueOnce({});
    render(
      <StrictMode>
        <DeleteFlow
          kind="branch"
          name="North Cafe"
          email="owner@example.test"
          archive={archive}
          onDone={onDone}
          onCancel={onCancel}
        />
      </StrictMode>,
    );
    confirmName();
    await screen.findByLabelText('Code');
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '482913' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete branch' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(archive).toHaveBeenLastCalledWith({ confirmName: 'North Cafe' });
  });

  it('sends no delete when the flow closed (Back) while the authenticator code was being checked', async () => {
    archive.mockRejectedValueOnce(new ApiError(403, 'MFA_REQUIRED', 'Enter the code.'));
    let verified = () => {};
    verifyAuthenticatorCode.mockReturnValueOnce(
      new Promise<void>((resolve) => (verified = resolve)),
    );
    const view = open();
    confirmName();
    await screen.findByLabelText('Code');
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '482913' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete branch' }));
    view.unmount();
    await act(async () => verified());
    expect(archive).toHaveBeenCalledTimes(1);
  });

  it('a wrong authenticator code stays on the step and sends no delete', async () => {
    archive.mockRejectedValueOnce(new ApiError(403, 'MFA_REQUIRED', 'Enter the code.'));
    verifyAuthenticatorCode.mockRejectedValueOnce(
      new ApiError(400, 'CODE_INVALID', 'That code is wrong or has expired.'),
    );
    open();
    confirmName();
    await screen.findByLabelText('Code');
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '111111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete branch' }));
    expect(await screen.findByText('That code is wrong or has expired.')).toBeVisible();
    expect(archive).toHaveBeenCalledTimes(1);
  });

  it("shows open orders with their count, and the server's other refusals as they come", async () => {
    archive
      .mockRejectedValueOnce(
        new ApiError(409, 'ORDERS_OPEN', 'This branch still has 3 open orders.', {
          kind: 'ordersOpen',
          count: 3,
        }),
      )
      .mockRejectedValueOnce(
        new ApiError(400, 'VALIDATION_ERROR', "That isn't this branch's name.", {
          field: 'confirmName',
        }),
      );
    open();
    confirmName();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Open orders or refunds here: 3. Finish them, then try again.',
    );
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete branch' }));
    expect(await screen.findByText("That isn't this branch's name.")).toBeVisible();
  });

  it('Keep cancels', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(onCancel).toHaveBeenCalled();
    expect(archive).not.toHaveBeenCalled();
  });
});
