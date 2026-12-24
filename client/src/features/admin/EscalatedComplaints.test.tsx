import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LIST_MAX } from '../complaints/complaintRules';
import { handled } from '../complaints/fixtures';

const api = vi.hoisted(() => ({
  fetchEscalated: vi.fn(),
  resolveComplaint: vi.fn(),
  fetchComplaintPhoto: vi.fn(),
}));
vi.mock('../../services/complaints', () => api);

const { EscalatedComplaints } = await import('./EscalatedComplaints');
const { AdminGateContext } = await import('./adminGate');
const { useEscalatedComplaints } = await import('../complaints/useComplaints');

/** The console around the page: it holds the open read, and the page arrives once `page` is set. */
function Console({ page }: { page: boolean }) {
  const openComplaints = useEscalatedComplaints('open');
  const site = { settings: null, isLoading: false, error: null, retry: vi.fn(), mutate: vi.fn() };
  return (
    <AdminGateContext.Provider value={{ recheck: vi.fn(), site, openComplaints }}>
      {openComplaints.data && <p>console loaded</p>}
      {page && <EscalatedComplaints />}
    </AdminGateContext.Provider>
  );
}

const openReads = () => api.fetchEscalated.mock.calls.filter(([view]) => view === 'open').length;

beforeEach(() => vi.resetAllMocks());

describe('EscalatedComplaints', () => {
  it('says a full page may hide more on the Open button', async () => {
    api.fetchEscalated.mockResolvedValue(
      Array.from({ length: LIST_MAX }, (_, i) => handled({ id: `c${i}`, status: 'ESCALATED' })),
    );
    render(<EscalatedComplaints />);
    expect(await screen.findByRole('button', { name: `Open (${LIST_MAX}+)` })).toBeInTheDocument();
  });

  it('lists what reached the platform and resolves one, never offering the refund hand-over', async () => {
    api.fetchEscalated
      .mockResolvedValueOnce([
        handled({ status: 'ESCALATED', escalationReason: 'GRIEVANCE_OFFICER' }),
      ])
      .mockResolvedValue([]);
    api.resolveComplaint.mockResolvedValue(
      handled({ status: 'RESOLVED', resolution: 'DECLINED', resolutionNote: 'No' }),
    );
    render(<EscalatedComplaints />);
    expect(await screen.findByText('Written to the grievance officer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open (1)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    fireEvent.click(screen.getByRole('button', { name: /Put it right/ }));
    expect(screen.queryByRole('option', { name: 'Ask an admin for a refund' })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: 'Decline' }));
    fireEvent.change(screen.getByLabelText('Note for the customer'), { target: { value: 'No' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    await waitFor(() =>
      expect(api.resolveComplaint).toHaveBeenCalledWith('c1', { decision: 'DECLINED', note: 'No' }),
    );
    expect(await screen.findByText('No open complaints.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Escalated complaints' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Answered' }));
    expect(screen.getByRole('button', { name: 'Open' })).toBeInTheDocument();
  });

  it('refreshes an already loaded console read once, and reads Answered itself', async () => {
    api.fetchEscalated.mockResolvedValue([handled({ status: 'ESCALATED' })]);
    const { rerender } = render(<Console page={false} />);
    await screen.findByText('console loaded');
    api.fetchEscalated.mockClear();
    // The refresh never settles: what shows is the console's list.
    api.fetchEscalated.mockImplementation((view: string) =>
      view === 'open' ? new Promise(() => {}) : Promise.resolve([]),
    );
    rerender(<Console page />);
    expect(screen.getByRole('button', { name: 'Open (1)' })).toBeInTheDocument();
    await waitFor(() => expect(openReads()).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: 'Answered' }));
    await waitFor(() => expect(api.fetchEscalated).toHaveBeenCalledWith('resolved'));
    expect(openReads()).toBe(1);
  });

  it('refreshes the console read again on each switch back to Open', async () => {
    api.fetchEscalated.mockResolvedValue([]);
    render(<Console page />);
    await screen.findByText('No open complaints.');
    api.fetchEscalated.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Answered' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(openReads()).toBe(1));
  });

  it('does not restart the console read still in flight on a direct link', async () => {
    api.fetchEscalated.mockResolvedValue([]);
    render(<Console page />);
    expect(await screen.findByText('No open complaints.')).toBeInTheDocument();
    expect(openReads()).toBe(1);
  });
});
