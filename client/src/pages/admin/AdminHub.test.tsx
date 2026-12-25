import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_SECTIONS, adminHref } from '../../features/admin/adminRules';
import { handled } from '../../features/complaints/fixtures';

const api = vi.hoisted(() => ({ fetchEscalated: vi.fn() }));
vi.mock('../../services/complaints', () => api);

const { AdminHubPage } = await import('./AdminHub');
const { AdminGateContext } = await import('../../features/admin/adminGate');
const { useEscalatedComplaints } = await import('../../features/complaints/useComplaints');

/** What the hub takes from the console: its open-complaints read. */
function Console() {
  const openComplaints = useEscalatedComplaints('open');
  const site = { settings: null, isLoading: false, error: null, retry: vi.fn(), mutate: vi.fn() };
  return (
    <AdminGateContext.Provider value={{ recheck: vi.fn(), site, openComplaints }}>
      <AdminHubPage />
    </AdminGateContext.Provider>
  );
}

const renderHub = () =>
  render(
    <MemoryRouter>
      <Console />
    </MemoryRouter>,
  );

const complaintsRow = () => screen.getByRole('link', { name: /Complaints/ });

beforeEach(() => vi.resetAllMocks());

describe('AdminHubPage', () => {
  it('keeps the section list usable when the complaints read fails', async () => {
    api.fetchEscalated.mockRejectedValue(new Error('offline'));
    renderHub();
    await waitFor(() => expect(api.fetchEscalated).toHaveBeenCalledWith('open'));
    // Let the rejection reach the hub and re-render it, so the assertions see the error state.
    await act(() => api.fetchEscalated.mock.results[0]?.value.catch(() => {}));
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(
      expect.arrayContaining(ADMIN_SECTIONS.map((s) => adminHref(s.path))),
    );
    expect(complaintsRow()).not.toHaveTextContent(/\d|Oldest/);
  });

  it('shows the open count and the oldest wait on the Complaints row', async () => {
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
    api.fetchEscalated.mockResolvedValue([
      handled({ id: 'a', createdAt: hoursAgo(2) }),
      handled({ id: 'b', createdAt: hoursAgo(31) }),
    ]);
    renderHub();
    await waitFor(() => expect(complaintsRow()).toHaveTextContent('Oldest waiting 31 h'));
    expect(complaintsRow()).toHaveTextContent('2');
  });
});
