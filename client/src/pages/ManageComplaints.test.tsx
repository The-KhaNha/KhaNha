import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handled } from '../features/complaints/fixtures';

const api = vi.hoisted(() => ({
  fetchStoreComplaints: vi.fn(),
  decideComplaint: vi.fn(),
  fetchComplaintPhoto: vi.fn(),
}));
vi.mock('../services/complaints', () => api);

const { ManageComplaintsTab } = await import('./ManageComplaints');

beforeEach(() => vi.resetAllMocks());

describe('ManageComplaintsTab', () => {
  it('lists the store open complaints, answers one, and reads the list again', async () => {
    // Fresh, so it is always inside the café's 48 hours however late the suite runs.
    const fresh = handled({ createdAt: new Date(Date.now() - 3_600_000).toISOString() });
    api.fetchStoreComplaints.mockResolvedValueOnce([fresh]).mockResolvedValue([]);
    api.decideComplaint.mockResolvedValue(handled({ status: 'RESOLVED', resolution: 'PUT_RIGHT' }));
    render(<ManageComplaintsTab store={{ id: 's1' }} />);
    expect(await screen.findByText('I got a tea, not a coffee')).toBeInTheDocument();
    expect(api.fetchStoreComplaints).toHaveBeenCalledWith('s1', 'open');
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    await waitFor(() => expect(screen.getByText('No open complaints.')).toBeInTheDocument());
    expect(api.decideComplaint).toHaveBeenCalledWith('s1', 'c1', { decision: 'PUT_RIGHT' });
  });

  it('reads the answered ones when asked', async () => {
    api.fetchStoreComplaints.mockResolvedValue([]);
    render(<ManageComplaintsTab store={{ id: 's1' }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Answered' }));
    await waitFor(() => expect(api.fetchStoreComplaints).toHaveBeenCalledWith('s1', 'resolved'));
  });
});
