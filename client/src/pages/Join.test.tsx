import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  addMembership: vi.fn(),
  addOwnedBrand: vi.fn(),
}));
vi.mock('../features/auth/authStore', () => ({
  selectUser: (s: { user: unknown }) => s.user,
  useAuthStore: Object.assign((select: (s: typeof state) => unknown) => select(state), {
    getState: () => state,
  }),
}));
const accept = vi.hoisted(() => vi.fn());
const acceptOwner = vi.hoisted(() => vi.fn());
vi.mock('../services/manage', () => ({ acceptInvite: accept, acceptOwnerInvite: acceptOwner }));

async function renderJoin() {
  const { JoinPage } = await import('./Join');
  return render(
    <MemoryRouter initialEntries={['/join']}>
      <Routes>
        <Route path="/join" element={<JoinPage />} />
        <Route path="/staff/:slug/manage" element={<p>manage page</p>} />
        <Route path="/staff/:slug" element={<p>staff page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function renderOwnerJoin() {
  const { JoinPage } = await import('./Join');
  return render(
    <MemoryRouter initialEntries={['/join/owner']}>
      <Routes>
        <Route path="/join/owner" element={<JoinPage kind="owner" />} />
        <Route path="/staff" element={<p>manage list</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('/join/owner (P7.4a)', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/join/owner#own456');
  });

  it('accepts through the owner endpoint, records the brand and lands on /staff', async () => {
    state.user = { id: 'u' };
    const brand = { id: 'b', name: 'Waffles', slug: 'waffles' };
    acceptOwner.mockImplementation(async () => {
      expect(window.location.hash).toBe('');
      return brand;
    });
    await renderOwnerJoin();
    expect(await screen.findByText('manage list')).toBeInTheDocument();
    expect(acceptOwner).toHaveBeenCalledWith('own456');
    expect(accept).not.toHaveBeenCalled();
    expect(state.addOwnedBrand).toHaveBeenCalledWith(brand);
  });

  it('records nothing and stays put when the account changes while the accept is out', async () => {
    state.user = { id: 'u' };
    acceptOwner.mockImplementation(async () => {
      state.user = { id: 'someone-else' }; // signed out and in again meanwhile
      return { id: 'b', name: 'Waffles', slug: 'waffles' };
    });
    await renderOwnerJoin();
    await waitFor(() => expect(acceptOwner).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state.addOwnedBrand).not.toHaveBeenCalled();
    expect(screen.queryByText('manage list')).toBeNull();
  });

  it('ignores a refusal that comes back after the account changed', async () => {
    state.user = { id: 'u' };
    const { ApiError } = await import('../services/api');
    acceptOwner.mockImplementation(async () => {
      state.user = { id: 'someone-else' };
      throw new ApiError(404, 'NOT_FOUND', 'That invite is not valid any more.');
    });
    await renderOwnerJoin();
    await waitFor(() => expect(acceptOwner).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByText(/no longer valid/)).toBeNull();
  });

  it('signed out, both links come back to /join/owner', async () => {
    await renderOwnerJoin();
    expect(screen.getByRole('heading', { name: 'Set up your restaurant' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/login?next=%2Fjoin%2Fowner',
    );
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      '/register?next=%2Fjoin%2Fowner',
    );
  });

  it('a token picked up on /join/owner is never sent to the team endpoint', async () => {
    await renderOwnerJoin(); // signed out: the token waits in memory
    window.history.replaceState(null, '', '/join');
    state.user = { id: 'u' };
    const { JoinPage } = await import('./Join');
    render(
      <MemoryRouter initialEntries={['/join']}>
        <Routes>
          <Route path="/join" element={<JoinPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findAllByText(/no longer valid/)).not.toHaveLength(0);
    expect(accept).not.toHaveBeenCalled();
  });

  it('a refused invite shows the invalid-link message', async () => {
    state.user = { id: 'u' };
    const { ApiError } = await import('../services/api');
    acceptOwner.mockRejectedValue(
      new ApiError(404, 'NOT_FOUND', 'That invite is not valid any more.'),
    );
    await renderOwnerJoin();
    expect(await screen.findByText(/no longer valid/)).toBeInTheDocument();
    expect(state.addOwnedBrand).not.toHaveBeenCalled();
  });
});

beforeEach(() => {
  // A fresh module each test: the page keeps the invite token in a module variable.
  vi.resetModules();
  vi.resetAllMocks();
  state.user = null;
  window.history.replaceState(null, '', '/join#tok123');
});

describe('/join', () => {
  it('removes the fragment before it asks the API, and sends the token', async () => {
    state.user = { id: 'u' };
    accept.mockImplementation(async () => {
      expect(window.location.hash).toBe('');
      return { id: 'm', role: 'MANAGER', store: { id: 's', slug: 'cafe', name: 'Cafe' } };
    });
    await renderJoin();
    expect(await screen.findByText('manage page')).toBeInTheDocument();
    expect(accept).toHaveBeenCalledWith('tok123');
    expect(state.addMembership).toHaveBeenCalledWith({
      storeId: 's',
      storeSlug: 'cafe',
      storeName: 'Cafe',
      role: 'MANAGER',
    });
  });

  it('says it is joining while the invite is checked', async () => {
    state.user = { id: 'u' };
    accept.mockReturnValue(new Promise(() => {}));
    await renderJoin();
    expect(screen.getByRole('status')).toHaveTextContent('Joining the team');
  });

  it('does not navigate once the page is gone', async () => {
    state.user = { id: 'u' };
    let resolve!: (m: unknown) => void;
    accept.mockReturnValue(new Promise((r) => (resolve = r)));
    const { JoinPage } = await import('./Join');
    // The router stays: only the page leaves, as when the person taps elsewhere mid-request.
    function Harness() {
      const [on, setOn] = useState(true);
      return (
        <MemoryRouter initialEntries={['/join']}>
          <button onClick={() => setOn(false)}>leave</button>
          <Routes>
            <Route path="/join" element={on ? <JoinPage /> : <p>left</p>} />
            <Route path="/staff/:slug" element={<p>staff page</p>} />
          </Routes>
        </MemoryRouter>
      );
    }
    render(<Harness />);
    fireEvent.click(screen.getByText('leave'));
    resolve({ id: 'm', role: 'STAFF', store: { id: 's', slug: 'cafe', name: 'C' } });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByText('left')).toBeInTheDocument();
    expect(screen.queryByText('staff page')).toBeNull();
  });

  it('sends staff to their store board', async () => {
    state.user = { id: 'u' };
    accept.mockResolvedValue({
      id: 'm',
      role: 'STAFF',
      store: { id: 's', slug: 'cafe', name: 'C' },
    });
    await renderJoin();
    expect(await screen.findByText('staff page')).toBeInTheDocument();
  });

  it('signed out: offers sign in and register, calls nothing, and has already cleared the address', async () => {
    await renderJoin();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/login?next=%2Fjoin',
    );
    expect(screen.getByRole('link', { name: 'Create an account' })).toBeInTheDocument();
    expect(accept).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('');
  });

  it('says only that the link is no longer valid, whatever the refusal was', async () => {
    state.user = { id: 'u' };
    const { ApiError } = await import('../services/api');
    accept.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'someone else’s invite'));
    await renderJoin();
    expect(await screen.findByText(/no longer valid/)).toBeInTheDocument();
    expect(screen.queryByText(/someone else/)).toBeNull();
    // Never a dead end (the 2026-12-04 audit): the page offers a way on.
    expect(screen.getByRole('link', { name: 'Go Home' })).toHaveAttribute('href', '/');
  });

  it('shows the rate-limit message', async () => {
    state.user = { id: 'u' };
    const { ApiError } = await import('../services/api');
    accept.mockRejectedValue(new ApiError(429, 'RATE_LIMITED', 'Too many tries, wait a minute.'));
    await renderJoin();
    await waitFor(() =>
      expect(screen.getByText('Too many tries, wait a minute.')).toBeInTheDocument(),
    );
  });

  it('has nothing to try without a fragment', async () => {
    window.history.replaceState(null, '', '/join');
    state.user = { id: 'u' };
    await renderJoin();
    expect(screen.getByText(/no longer valid/)).toBeInTheDocument();
    expect(accept).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Go Home' })).toHaveAttribute('href', '/');
  });

  it('signed in with no token (a Google round-trip loses it): asks for the invite link again', async () => {
    window.history.replaceState(null, '', '/join');
    state.user = { id: 'u' };
    await renderJoin();
    expect(
      screen.getByText("You're signed in. Open your invite link again to join."),
    ).toBeInTheDocument();
  });

  it('a refused token does not ask for the link again', async () => {
    state.user = { id: 'u' };
    const { ApiError } = await import('../services/api');
    accept.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'gone'));
    await renderJoin();
    expect(await screen.findByText(/no longer valid/)).toBeInTheDocument();
    expect(screen.queryByText(/Open your invite link again/)).toBeNull();
  });
});
