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
});
