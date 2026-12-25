import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminAuditEntry } from '../../types/api';

const admin = vi.hoisted(() => ({ fetchAdminAudit: vi.fn() }));
vi.mock('../../services/admin', () => admin);

const { AuditLog } = await import('./AuditLog');

function entry(id: number, over: Partial<AdminAuditEntry> = {}): AdminAuditEntry {
  return {
    id,
    occurredAt: '2026-12-24T10:00:00Z',
    actorType: 'USER',
    actorId: 'a1',
    actorRole: 'ADMIN',
    actorName: 'Asha',
    storeId: null,
    action: `feature_flag.updated.${id}`,
    entityType: 'feature_flag',
    entityId: `flag-${id}`,
    changes: null,
    reason: null,
    requestId: null,
    ...over,
  };
}

function Location() {
  const how = useNavigationType();
  return (
    <p data-testid="location" data-how={how}>
      {useLocation().search}
    </p>
  );
}

const renderAt = (search: string) =>
  render(
    <MemoryRouter initialEntries={[`/admin/audit${search}`]}>
      <AuditLog />
      <Location />
    </MemoryRouter>,
  );

describe('AuditLog', () => {
  afterEach(() => vi.resetAllMocks());

  it('reads the filters from the URL on first load', async () => {
    admin.fetchAdminAudit.mockResolvedValue({ entries: [], nextCursor: null });
    renderAt('?entityType=feature_flag&actorId=a1');
    expect(await screen.findByText('Nothing recorded for these filters')).toBeInTheDocument();
    expect(admin.fetchAdminAudit).toHaveBeenCalledWith({
      entityType: 'feature_flag',
      actorId: 'a1',
    });
  });

  it('appends the next page on "Load more", asking before the cursor', async () => {
    admin.fetchAdminAudit
      .mockResolvedValueOnce({ entries: [entry(9)], nextCursor: 9 })
      .mockResolvedValueOnce({ entries: [entry(8)], nextCursor: null });
    renderAt('?entityType=feature_flag');
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('feature_flag.updated.8')).toBeInTheDocument();
    expect(screen.getByText('feature_flag.updated.9')).toBeInTheDocument();
    expect(admin.fetchAdminAudit).toHaveBeenLastCalledWith({
      entityType: 'feature_flag',
      before: 9,
    });
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    // The button is gone: keyboard focus goes to the first row it loaded, not to <body>.
    expect(document.activeElement).toBe(screen.getByText('feature_flag.updated.8').closest('li'));
  });

  it('starts over when a filter changes', async () => {
    admin.fetchAdminAudit
      .mockResolvedValueOnce({ entries: [entry(9)], nextCursor: null })
      .mockReturnValue(new Promise(() => {}));
    renderAt('');
    fireEvent.click(await screen.findByRole('button', { name: 'Only this feature flag flag-9' }));
    await waitFor(() =>
      expect(screen.queryByText('feature_flag.updated.9')).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId('location')).toHaveTextContent(
      '?entityType=feature_flag&entityId=flag-9',
    );
    expect(admin.fetchAdminAudit).toHaveBeenLastCalledWith({
      entityType: 'feature_flag',
      entityId: 'flag-9',
    });
  });

  it('filters by the actor from their name', async () => {
    admin.fetchAdminAudit.mockResolvedValue({ entries: [entry(9)], nextCursor: null });
    renderAt('');
    fireEvent.click(await screen.findByRole('button', { name: 'Only changes by Asha' }));
    expect(screen.getByTestId('location')).toHaveTextContent('?actorId=a1');
  });

  // Each of these remounts the list, taking the pressed button with it: focus must not fall to <body>.
  it('moves focus to the results after a filter button', async () => {
    admin.fetchAdminAudit.mockResolvedValue({ entries: [entry(9)], nextCursor: null });
    renderAt('');
    const results = screen.getByRole('region', { name: 'Matching changes' });
    for (const name of ['Only this feature flag flag-9', 'Only changes by Asha', 'Clear filters']) {
      const button = await screen.findByRole('button', { name });
      button.focus();
      fireEvent.click(button);
      expect(document.activeElement, name).toBe(results);
    }
  });

  it('leaves focus in a filter control while it is being used', () => {
    admin.fetchAdminAudit.mockResolvedValue({ entries: [], nextCursor: null });
    renderAt('');
    const from = screen.getByLabelText('From');
    from.focus();
    fireEvent.change(from, { target: { value: '2026-12-01' } });
    expect(document.activeElement).toBe(from);
  });

  it('shows three change lines, then all of them', async () => {
    const changes = Object.fromEntries(
      ['one', 'two', 'three', 'four', 'five'].map((k) => [k, [1, 2] as [unknown, unknown]]),
    );
    admin.fetchAdminAudit.mockResolvedValue({
      entries: [entry(9, { changes })],
      nextCursor: null,
    });
    renderAt('');
    expect(await screen.findByText('three')).toBeInTheDocument();
    expect(screen.queryByText('four')).not.toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Show all 5' });
    toggle.focus();
    fireEvent.click(toggle);
    expect(screen.getByText('five')).toBeInTheDocument();
    expect(document.activeElement).toBe(toggle);
    expect(toggle).toHaveAccessibleName('Show less');
    fireEvent.click(toggle);
    expect(screen.queryByText('five')).not.toBeInTheDocument();
    expect(toggle).toHaveAccessibleName('Show all 5');
  });

  it('cuts a long unbroken value, which wraps, and shows it whole on "Show full values"', async () => {
    const long = 'x'.repeat(200);
    admin.fetchAdminAudit.mockResolvedValue({
      entries: [entry(9, { changes: { note: [null, long] } })],
      nextCursor: null,
    });
    renderAt('');
    const value = await screen.findByText(`${'x'.repeat(120)}…`);
    expect(value.closest('.wrap-anywhere')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show full values' }));
    expect(screen.getByText(long)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show full values' })).not.toBeInTheDocument();
  });

  it('offers nothing to expand on a short row', async () => {
    admin.fetchAdminAudit.mockResolvedValue({
      entries: [entry(9, { changes: { note: ['a', 'b'] } })],
      nextCursor: null,
    });
    renderAt('');
    await screen.findByText('note');
    expect(screen.queryByRole('button', { name: /^Show/ })).not.toBeInTheDocument();
  });

  it('sends the days as local midnights, "to" the one after, and bounds each date field', async () => {
    admin.fetchAdminAudit.mockResolvedValue({ entries: [], nextCursor: null });
    renderAt('?from=2026-12-01&to=2026-12-02');
    await screen.findByText('Nothing recorded for these filters');
    expect(admin.fetchAdminAudit).toHaveBeenCalledWith({
      from: new Date(2026, 11, 1).toISOString(),
      to: new Date(2026, 11, 3).toISOString(),
    });
    expect(screen.getByLabelText('From')).toHaveAttribute('max', '2026-12-02');
    expect(screen.getByLabelText('To')).toHaveAttribute('min', '2026-12-01');
  });

  it('replaces the history entry for a date, so typing one stacks none', async () => {
    admin.fetchAdminAudit.mockResolvedValue({ entries: [], nextCursor: null });
    renderAt('');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } });
    expect(screen.getByTestId('location')).toHaveTextContent('?from=2026-12-01');
    expect(screen.getByTestId('location')).toHaveAttribute('data-how', 'REPLACE');
  });

  it('keeps the loaded rows when "Load more" fails, and tries again', async () => {
    admin.fetchAdminAudit
      .mockResolvedValueOnce({ entries: [entry(9)], nextCursor: 9 })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ entries: [entry(8)], nextCursor: null });
    renderAt('');
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong.');
    expect(screen.getByText('feature_flag.updated.9')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('feature_flag.updated.8')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('names the actor filtered by, once a row shows the name', async () => {
    admin.fetchAdminAudit.mockResolvedValue({ entries: [entry(9)], nextCursor: null });
    renderAt('?actorId=a1');
    expect(await screen.findByText('Only changes by Asha')).toBeInTheDocument();
  });
});
