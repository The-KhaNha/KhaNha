import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { complaint } from './fixtures';

const api = vi.hoisted(() => ({
  fetchMyComplaints: vi.fn(),
  fetchComplaintPhoto: vi.fn(),
  reportOrder: vi.fn(),
  writeToOfficer: vi.fn(),
}));
vi.mock('../../services/complaints', () => api);
vi.mock('../manage/usePhotoUpload', () => ({
  usePhotoUpload: () => ({ status: 'idle', error: null, upload: vi.fn(), retry: vi.fn() }),
}));

const { ReportProblem } = await import('./ReportProblem');
const { ApiError } = await import('../../services/api');

const show = () =>
  render(
    <MemoryRouter>
      <ReportProblem order={{ id: 'o1', orderNumber: 12 }} />
    </MemoryRouter>,
  );

beforeEach(() => vi.resetAllMocks());

describe('ReportProblem', () => {
  it('offers the report when nothing was reported about this order, and opens the sheet', async () => {
    api.fetchMyComplaints.mockResolvedValue([complaint({ order: null })]);
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Report a problem' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it.each([
    ['OPEN', null, null, 'Received'],
    ['ESCALATED', null, null, 'With our team'],
    ['RESOLVED', 'PUT_RIGHT', 'We have sent the right one.', 'Put right'],
    ['RESOLVED', 'DECLINED', 'The order was checked at the counter.', 'Declined'],
  ] as const)(
    'shows a %s complaint (%s) with its answer',
    async (status, resolution, note, label) => {
      api.fetchMyComplaints.mockResolvedValue([
        complaint({ status, resolution, resolutionNote: note }),
      ]);
      show();
      expect(await screen.findByText(label)).toBeInTheDocument();
      if (note) expect(screen.getByText(note)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Report a problem' })).not.toBeInTheDocument();
      const escape = screen.queryByText('Not settled? Contact the grievance officer');
      if (status === 'RESOLVED') expect(escape).toHaveAttribute('href', '/policies');
      else expect(escape).toBeNull();
    },
  );

  it.each([
    ['OPEN', null, true],
    ['ESCALATED', null, true],
    ['OPEN', 'FAILED', true],
    ['OPEN', 'READY', false],
    ['RESOLVED', null, false],
    ['RESOLVED', 'FAILED', false],
  ] as const)('a %s complaint whose photo is %s offers one: %s', async (status, photo, offered) => {
    api.fetchMyComplaints.mockResolvedValue([
      complaint({ status, photo, resolution: status === 'RESOLVED' ? 'DECLINED' : null }),
    ]);
    api.fetchComplaintPhoto.mockReturnValue(new Promise(() => {}));
    show();
    await screen.findByText(/Received|With our team|Declined/);
    expect(screen.queryByRole('button', { name: /photo/i }) !== null).toBe(offered);
  });

  it('says so when the complaints do not load, and retries', async () => {
    api.fetchMyComplaints.mockRejectedValueOnce(new ApiError(500, 'X', 'Server down'));
    api.fetchMyComplaints.mockResolvedValue([]);
    show();
    expect(await screen.findByText('Server down')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('button', { name: 'Report a problem' })).toBeInTheDocument();
  });
});
