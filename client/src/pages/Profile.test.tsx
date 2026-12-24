import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../types/api';

vi.mock('../lib/supabase', () => ({
  getSupabase: () => Promise.reject(new Error('not in this test')),
  mayHaveSession: () => false,
}));
const { leaveStore } = vi.hoisted(() => ({
  leaveStore: vi.fn<(storeId: string) => Promise<void>>(),
}));
vi.mock('../services/manage', () => ({ leaveStore }));
// The sign-out the store starts needs no supabase-js here.
const { updateMe, fetchMe, deleteMe, requestPhoneChange, confirmPhoneChange } = vi.hoisted(() => ({
  updateMe: vi.fn<(input: { phone: string }) => Promise<{ user: User }>>(),
  requestPhoneChange: vi.fn<(phone: string) => Promise<void>>(),
  confirmPhoneChange: vi.fn<(phone: string, code: string) => Promise<void>>(),
  fetchMe: vi.fn<() => Promise<{ user: User }>>(),
  deleteMe: vi.fn<() => Promise<void>>(),
}));
vi.mock('../services/auth', () => ({
  updateMe,
  fetchMe,
  requestPhoneChange,
  confirmPhoneChange,
  resendPhoneCode: vi.fn(),
  sendEmailCode: vi.fn(() => new Promise(() => {})),
  requestEmailChange: vi.fn(),
  deleteMe,
  signIn: vi.fn(),
  signOut: vi.fn(async () => {}),
  register: vi.fn(),
}));
const { ApiError } = await import('../services/api');
const { useAuthStore } = await import('../features/auth/authStore');
const { ProfilePage } = await import('./Profile');

// The page shows the account, the stores it works at (each can be left) and signs out; the phone number is the one
// field that can be changed here.
const customer = (over: Partial<User> = {}): User => ({
  id: 'u1',
  name: 'Anishka Rao',
  email: 'a@example.com',
  emailVerified: true,
  phone: null,
  role: 'CUSTOMER',
  createdAt: '2026-11-01T00:00:00Z',
  memberships: [],
  ownedBrands: [],
  ...over,
});

const logout = vi.fn();
const hydrate = vi.fn(() => Promise.resolve());
function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/profile']}>
      <Routes>
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/" element={<p>Home page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  sessionStorage.clear();
  logout.mockReset();
  hydrate.mockClear();
  leaveStore.mockReset();
  deleteMe.mockReset();
  useAuthStore.setState({ user: null, token: null, logout, hydrate });
});

const user = customer;

describe('the profile page', () => {
  it('asks a signed-out visitor to sign in, returning here after', () => {
    renderPage();
    expect(screen.getByText("You're not signed in")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/login?next=%2Fprofile',
    );
    expect(screen.queryByRole('button', { name: 'Log out' })).not.toBeInTheDocument();
  });

  it('hides Order history in the staff section: it is a customer page', () => {
    // After the sign-in: a session starting forgets the shell's memory (forgetShellMemory).
    useAuthStore.setState({ user: user() });
    sessionStorage.setItem('khanha_section', 'staff');
    renderPage();
    expect(screen.queryByRole('link', { name: /Order history/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Notifications/ })).toBeInTheDocument();
  });

  it('shows the name, email and a missing phone as such', () => {
    useAuthStore.setState({ user: user() });
    renderPage();
    expect(screen.getByRole('heading', { name: 'Anishka Rao' })).toBeInTheDocument();
    expect(screen.getByText('a@example.com')).toBeInTheDocument();
    expect(screen.getByText('No phone added')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Order history/ })).toHaveAttribute('href', '/orders');
    expect(screen.queryByText(/Staff dashboard|Admin dashboard/)).not.toBeInTheDocument();
  });

  it('shows the phone when there is one', () => {
    useAuthStore.setState({ user: user({ phone: '9876543210' }) });
    renderPage();
    expect(screen.getByText('9876543210')).toBeInTheDocument();
    expect(screen.queryByText('No phone added')).not.toBeInTheDocument();
  });

  it('offers the staff dashboard to a member of a store, and the admin one only to an admin', () => {
    useAuthStore.setState({
      user: user({
        role: 'STAFF',
        memberships: [{ storeId: 's1', storeSlug: 'cafe', storeName: 'Cafe', role: 'STAFF' }],
      }),
    });
    const { unmount } = renderPage();
    expect(screen.getByRole('link', { name: /Staff dashboard/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Admin dashboard/ })).not.toBeInTheDocument();
    unmount();

    useAuthStore.setState({ user: user({ role: 'ADMIN' }) });
    renderPage();
    expect(screen.getByRole('link', { name: /Admin dashboard/ })).toBeInTheDocument();
  });

  it('logs out and returns to the home page', async () => {
    useAuthStore.setState({ user: user() });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
    expect(logout).toHaveBeenCalledOnce();
    expect(await screen.findByText('Home page')).toBeInTheDocument();
  });
});

describe('changing the phone number (an admin, who never verifies one: saved as is)', () => {
  const user = (over: Partial<User> = {}) => customer({ role: 'ADMIN', ...over });
  const openSheet = (name: string) => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name }));
    return within(screen.getByRole('dialog', { name }));
  };
  beforeEach(() => {
    updateMe.mockReset();
    fetchMe.mockReset();
  });

  it('saves it, shows what the server stored and closes', async () => {
    useAuthStore.setState({ user: user({ phone: '9876543210' }) });
    updateMe.mockResolvedValue({ user: user({ phone: '9123456780' }) });
    const sheet = openSheet('Change phone number');
    expect(sheet.getByLabelText('Phone')).toHaveValue('9876543210');
    fireEvent.change(sheet.getByLabelText('Phone'), { target: { value: ' 91234 56780 ' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('9123456780')).toBeInTheDocument();
    expect(updateMe).toHaveBeenCalledWith({ phone: '+919123456780' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('refuses a blank one without asking the server', () => {
    useAuthStore.setState({ user: user() });
    const sheet = openSheet('Add a phone number');
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    expect(sheet.getByText('Please enter your phone number.')).toBeInTheDocument();
    expect(updateMe).not.toHaveBeenCalled();
  });

  it('keeps the sheet, the typing and a way to try again when the save fails', async () => {
    useAuthStore.setState({ user: user() });
    updateMe.mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', "We couldn't reach the server."));
    const sheet = openSheet('Add a phone number');
    fireEvent.change(sheet.getByLabelText('Phone'), { target: { value: '9876543210' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    expect(await sheet.findByRole('alert')).toHaveTextContent("We couldn't reach the server.");
    expect(sheet.getByLabelText('Phone')).not.toHaveAttribute('aria-invalid', 'true');
    expect(sheet.getByLabelText('Phone')).toHaveValue('9876543210');
    updateMe.mockResolvedValueOnce({ user: user({ phone: '9876543210' }) });
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('puts an error the server tags with the phone field on that field, not in the alert', async () => {
    useAuthStore.setState({ user: user() });
    updateMe.mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION_ERROR', 'That phone number is not valid.', { field: 'phone' }),
    );
    const sheet = openSheet('Add a phone number');
    fireEvent.change(sheet.getByLabelText('Phone'), { target: { value: '9876543210' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    expect(await sheet.findByText('That phone number is not valid.')).toBeInTheDocument();
    expect(sheet.getByLabelText('Phone')).toHaveAttribute('aria-invalid', 'true');
  });

  it('a save that lands after Back closed the sheet does not close a newer one', async () => {
    useAuthStore.setState({ user: user() });
    // Let the earlier tests' own history pops land, or the popstate below is taken for one of them.
    await new Promise((resolve) => setTimeout(resolve, 50));
    let land: (value: { user: User }) => void = () => {};
    updateMe.mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
    const first = openSheet('Add a phone number');
    fireEvent.change(first.getByLabelText('Phone'), { target: { value: '9876543210' } });
    fireEvent.click(first.getByRole('button', { name: 'Save' }));
    // Android Back closes the sheet even while it is saving.
    act(() => void window.dispatchEvent(new PopStateEvent('popstate', { state: null })));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Add a phone number' }));
    const second = within(screen.getByRole('dialog', { name: 'Add a phone number' }));
    fireEvent.change(second.getByLabelText('Phone'), { target: { value: '9123456780' } });
    // With no newer save, the late answer still reaches the profile, through a fresh read.
    fetchMe.mockResolvedValueOnce({ user: user({ phone: '9876543210' }) });
    await act(async () => land({ user: user({ phone: '9876543210' }) }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(second.getByLabelText('Phone')).toHaveValue('9123456780');
    await waitFor(() => expect(useAuthStore.getState().user?.phone).toBe('9876543210'));
    expect(fetchMe).toHaveBeenCalledOnce();
  });

  it('an earlier save that lands after a newer one does not replace it', async () => {
    useAuthStore.setState({ user: user() });
    await new Promise((resolve) => setTimeout(resolve, 50));
    let landA: (value: { user: User }) => void = () => {};
    updateMe.mockReturnValueOnce(new Promise((resolve) => (landA = resolve)));
    const first = openSheet('Add a phone number');
    fireEvent.change(first.getByLabelText('Phone'), { target: { value: '9876543210' } });
    fireEvent.click(first.getByRole('button', { name: 'Save' }));
    act(() => void window.dispatchEvent(new PopStateEvent('popstate', { state: null })));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    updateMe.mockResolvedValueOnce({ user: user({ phone: '9123456780' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Add a phone number' }));
    const second = within(screen.getByRole('dialog', { name: 'Add a phone number' }));
    fireEvent.change(second.getByLabelText('Phone'), { target: { value: '9123456780' } });
    fireEvent.click(second.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('9123456780')).toBeInTheDocument();
    // The server holds B, so a read answers B whatever order the saves resolved in.
    fetchMe.mockResolvedValue({ user: user({ phone: '9123456780' }) });
    await act(async () => landA({ user: user({ phone: '9876543210' }) }));
    expect(useAuthStore.getState().user?.phone).toBe('9123456780');
    expect(screen.getByText('9123456780')).toBeInTheDocument();
    expect(screen.queryByText('9876543210')).not.toBeInTheDocument();
  });
});

describe('proving a number (a customer, P15 part 07)', () => {
  beforeEach(() => {
    requestPhoneChange.mockReset();
    confirmPhoneChange.mockReset();
    fetchMe.mockReset();
    updateMe.mockReset();
  });
  const openSheet = () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Add a phone number' }));
    return within(screen.getByRole('dialog', { name: 'Add a phone number' }));
  };

  it('sends a code on WhatsApp, then makes the number theirs once it is entered', async () => {
    useAuthStore.setState({ user: customer() });
    requestPhoneChange.mockResolvedValue();
    confirmPhoneChange.mockResolvedValue();
    fetchMe.mockResolvedValue({ user: customer({ phone: '+919123456780', phoneVerified: true }) });
    const sheet = openSheet();
    fireEvent.change(sheet.getByLabelText('Phone'), { target: { value: '91234 56780' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Send code' }));
    await waitFor(() => expect(requestPhoneChange).toHaveBeenCalledWith('+919123456780'));
    const code = within(await screen.findByRole('dialog', { name: 'Verify your number' }));
    expect(code.getByText(/to \+919123456780 on WhatsApp/)).toBeInTheDocument();
    fireEvent.change(code.getByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.click(code.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(confirmPhoneChange).toHaveBeenCalledWith('+919123456780', '123456'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(useAuthStore.getState().user?.phone).toBe('+919123456780');
    expect(updateMe).not.toHaveBeenCalled();
  });

  it('asks the code for the number as the picker shows it (+91), for a number saved without its code', async () => {
    useAuthStore.setState({ user: customer({ phone: '9876543210' }) });
    requestPhoneChange.mockResolvedValue();
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Verify phone number' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Verify your phone number' }));
    fireEvent.click(sheet.getByRole('button', { name: 'Send code' }));
    await waitFor(() => expect(requestPhoneChange).toHaveBeenCalledWith('+919876543210'));
  });

  it('shows a number another account proved on the field, and stays on it', async () => {
    useAuthStore.setState({ user: customer() });
    requestPhoneChange.mockRejectedValueOnce(
      new ApiError(409, 'PHONE_TAKEN', 'This number is already verified on another account.', {
        field: 'phone',
      }),
    );
    const sheet = openSheet();
    fireEvent.change(sheet.getByLabelText('Phone'), { target: { value: '9123456780' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Send code' }));
    expect(
      await sheet.findByText('This number is already verified on another account.'),
    ).toBeInTheDocument();
    expect(sheet.getByLabelText('Phone')).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('your stores', () => {
  const cafe = { storeId: 's1', storeSlug: 'cafe', storeName: 'Cafe', role: 'STAFF' as const };
  const deli = { storeId: 's2', storeSlug: 'deli', storeName: 'Deli', role: 'MANAGER' as const };

  it('lists each store with its role; a customer and an owner without memberships see no list', () => {
    useAuthStore.setState({ user: user({ role: 'STAFF', memberships: [cafe, deli] }) });
    const { unmount } = renderPage();
    const list = screen.getByRole('region', { name: 'Your stores' });
    expect(within(list).getByText('Cafe')).toBeInTheDocument();
    expect(within(list).getByText('Manager')).toBeInTheDocument();
    expect(within(list).getAllByRole('button', { name: /^Leave / })).toHaveLength(2);
    unmount();

    useAuthStore.setState({
      user: user({ ownedBrands: [{ id: 'b1', name: 'Brand', slug: 'brand' }] }),
    });
    renderPage();
    expect(screen.queryByRole('region', { name: 'Your stores' })).not.toBeInTheDocument();
  });

  it('leaves after the confirmation: the store goes from the list and from the account', async () => {
    leaveStore.mockResolvedValueOnce(undefined);
    useAuthStore.setState({ user: user({ role: 'STAFF', memberships: [cafe, deli] }) });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Leave Cafe' }));
    expect(leaveStore).not.toHaveBeenCalled();
    const sheet = screen.getByRole('dialog', { name: 'Leave Cafe?' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Leave' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Leave Cafe?' })).not.toBeInTheDocument(),
    );
    expect(leaveStore).toHaveBeenCalledExactlyOnceWith('s1');
    expect(useAuthStore.getState().user?.memberships).toEqual([deli]);
    expect(screen.queryByText('Cafe')).not.toBeInTheDocument();
    expect(screen.getByText('Deli')).toBeInTheDocument();
    expect(hydrate).not.toHaveBeenCalled();
  });

  it('keeps the store when the sheet is closed', () => {
    useAuthStore.setState({ user: user({ role: 'STAFF', memberships: [cafe] }) });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Leave Cafe' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(leaveStore).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user?.memberships).toEqual([cafe]);
  });

  it("a refusal keeps the store and shows the server's message", async () => {
    leaveStore.mockRejectedValueOnce(
      new ApiError(403, 'FORBIDDEN', 'You cannot do that at this store.'),
    );
    useAuthStore.setState({ user: user({ role: 'STAFF', memberships: [cafe] }) });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Leave Cafe' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Leave Cafe?' })).getByRole('button', {
        name: 'Leave',
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('You cannot do that at this store.');
    expect(useAuthStore.getState().user?.memberships).toEqual([cafe]);
    // The account is read again, so a store already left (or already removed) drops out of the list.
    expect(hydrate).toHaveBeenCalledOnce();
  });

  it('keeps the refusal visible when the re-read leaves no stores', async () => {
    leaveStore.mockRejectedValueOnce(
      new ApiError(403, 'FORBIDDEN', 'You cannot do that at this store.'),
    );
    // A manager already removed this account: the re-read returns no memberships.
    hydrate.mockImplementationOnce(() => {
      useAuthStore.setState({ user: user({ role: 'STAFF', memberships: [] }) });
      return Promise.resolve();
    });
    useAuthStore.setState({ user: user({ role: 'STAFF', memberships: [cafe] }) });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Leave Cafe' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Leave Cafe?' })).getByRole('button', {
        name: 'Leave',
      }),
    );
    await waitFor(() => expect(screen.queryByText('Cafe')).not.toBeInTheDocument());
    expect(screen.getByRole('alert')).toHaveTextContent('You cannot do that at this store.');
  });

  it('a leave that returns after the account changed leaves the new account alone', async () => {
    let finish: () => void = () => {};
    leaveStore.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    useAuthStore.setState({ user: user({ role: 'STAFF', memberships: [cafe] }) });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Leave Cafe' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Leave Cafe?' })).getByRole('button', {
        name: 'Leave',
      }),
    );
    // Sign out (the real one, so the session ends) and sign in as another account with the same store.
    useAuthStore.setState({ logout: useAuthStore.getInitialState().logout });
    act(() => useAuthStore.getState().logout());
    act(() => useAuthStore.setState({ user: user({ id: 'u2', memberships: [cafe] }) }));
    finish();
    await waitFor(() => expect(leaveStore).toHaveBeenCalledOnce());
    await act(async () => {});
    expect(useAuthStore.getState().user?.memberships).toEqual([cafe]);
  });

  describe('deleting the account (ROADMAP P9.4)', () => {
    it('asks first, then deletes, signs out and says the account is gone', async () => {
      deleteMe.mockResolvedValueOnce(undefined);
      logout.mockImplementation(() => useAuthStore.setState({ user: null, token: null }));
      useAuthStore.setState({ user: user(), token: 't' });
      renderPage();

      fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
      const sheet = screen.getByRole('dialog', { name: 'Delete your account?' });
      expect(deleteMe).not.toHaveBeenCalled();
      fireEvent.click(within(sheet).getByRole('button', { name: 'Delete account' }));

      expect(await screen.findByText('Your account has been deleted')).toBeInTheDocument();
      expect(deleteMe).toHaveBeenCalledTimes(1);
      expect(logout).toHaveBeenCalledTimes(1);
    });

    it('Keep leaves the account alone', () => {
      useAuthStore.setState({ user: user(), token: 't' });
      renderPage();
      fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
      fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(deleteMe).not.toHaveBeenCalled();
    });

    it('shows a refusal as the server words it and keeps the account signed in', async () => {
      deleteMe.mockRejectedValueOnce(
        new ApiError(409, 'ACCOUNT_IN_USE', 'You have an order in progress.'),
      );
      useAuthStore.setState({ user: user(), token: 't' });
      renderPage();
      fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete account' }),
      );
      expect(await screen.findByRole('alert')).toHaveTextContent('You have an order in progress.');
      expect(logout).not.toHaveBeenCalled();
      expect(screen.getByText('Anishka Rao')).toBeInTheDocument();
    });
  });
});

describe('the email on the profile', () => {
  it('marks a verified email and offers only a change', () => {
    useAuthStore.setState({ user: user() });
    renderPage();
    expect(screen.getByText('Verified')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Verify email' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change email' })).toBeVisible();
  });

  it('offers to verify an unverified email, in a sheet', async () => {
    useAuthStore.setState({ user: user({ emailVerified: false }) });
    renderPage();
    expect(screen.queryByText('Verified')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Verify email' }));
    expect(await screen.findByRole('dialog', { name: 'Verify your email' })).toBeVisible();
  });

  it('opens the change sheet', async () => {
    useAuthStore.setState({ user: user() });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Change email' }));
    expect(await screen.findByRole('dialog', { name: 'Change email' })).toBeVisible();
  });
});
