import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StagingTeam as StagingTeamData, User } from '../../types/api';

const svc = vi.hoisted(() => ({ fetchStagingTeam: vi.fn(), assignStagingTeam: vi.fn() }));
vi.mock('../../services/admin', () => svc);
const { StagingTeam } = await import('./StagingTeam');
const { ApiError } = await import('../../services/api');
const { useAuthStore, currentSessionEpoch } = await import('../auth/authStore');

const team: StagingTeamData = {
  people: [
    { id: 'u-admin', name: 'Asha', email: 'asha@x.test', role: 'ADMIN' },
    { id: 'u-cust', name: 'Ravi', email: 'ravi@x.test', role: 'CUSTOMER' },
  ],
  stores: [{ id: 's1', name: 'Library Café', brandName: 'Chai Point' }],
};

function choose(field: string, option: RegExp) {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${field}`) }));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

beforeEach(() => {
  vi.resetAllMocks();
  svc.fetchStagingTeam.mockResolvedValue(team);
  svc.assignStagingTeam.mockResolvedValue(undefined);
});

describe('StagingTeam', () => {
  it('renders nothing where the API has no such route (production)', async () => {
    svc.fetchStagingTeam.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Not found'));
    const { container } = render(<StagingTeam onOwnerChanged={vi.fn()} />);
    expect(screen.getByLabelText('Loading accounts and stores')).toBeInTheDocument();
    await vi.waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('lists admins first, assigns, and confirms', async () => {
    const onOwnerChanged = vi.fn();
    render(<StagingTeam onOwnerChanged={onOwnerChanged} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Person/ }));
    expect(screen.getByRole('group', { name: 'Admins' })).toHaveTextContent('asha@x.test');
    fireEvent.click(screen.getByRole('option', { name: /Asha/ }));
    choose('Store', /Library Café/);
    choose('Role', /Manager/);
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Asha is now manager at Library Café.',
    );
    expect(svc.assignStagingTeam).toHaveBeenCalledWith({
      userId: 'u-admin',
      storeId: 's1',
      role: 'MANAGER',
    });
    expect(onOwnerChanged).not.toHaveBeenCalled();
  });

  it('an owner change tells the page, so the Restaurants list reloads', async () => {
    const onOwnerChanged = vi.fn();
    render(<StagingTeam onOwnerChanged={onOwnerChanged} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Person/ }));
    fireEvent.click(screen.getByRole('option', { name: /Ravi/ }));
    choose('Store', /Library Café/);
    choose('Role', /Owner/);
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    await screen.findByRole('status');
    expect(onOwnerChanged).toHaveBeenCalledTimes(1);
  });

  it('explains the missing prerequisite instead of an empty form', async () => {
    svc.fetchStagingTeam.mockResolvedValue({ ...team, stores: [] });
    render(<StagingTeam onOwnerChanged={vi.fn()} />);
    expect(await screen.findByText('No stores to assign to')).toBeInTheDocument();
    expect(screen.getByText(/once its owner has added it/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument();
  });

  it('a self-assignment reads the profile afresh, under the session it started in', async () => {
    useAuthStore.setState({ user: { id: 'u-admin' } as User, token: 't' });
    const refreshProfile = vi.fn().mockResolvedValue(undefined);
    useAuthStore.setState({ refreshProfile });
    render(<StagingTeam onOwnerChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Person/ }));
    fireEvent.click(screen.getByRole('option', { name: /Asha/ }));
    choose('Store', /Library Café/);
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    await screen.findByRole('status');
    expect(refreshProfile).toHaveBeenCalledWith(currentSessionEpoch());
  });

  it('shows the API refusal', async () => {
    svc.assignStagingTeam.mockRejectedValue(
      new ApiError(404, 'NOT_FOUND', 'That store does not exist.'),
    );
    render(<StagingTeam onOwnerChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Person/ }));
    fireEvent.click(screen.getByRole('option', { name: /Ravi/ }));
    choose('Store', /Library Café/);
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That store does not exist.');
  });
});
