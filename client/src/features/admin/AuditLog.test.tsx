import { MemoryRouter, useLocation } from 'react-router-dom';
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
  return <p data-testid="location">{useLocation().search}</p>;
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
  });

  it('starts over when a filter changes', async () => {
    admin.fetchAdminAudit
      .mockResolvedValueOnce({ entries: [entry(9)], nextCursor: null })
      .mockReturnValue(new Promise(() => {}));
    renderAt('');
    fireEvent.click(await screen.findByRole('button', { name: 'Only this' }));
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
    fireEvent.click(await screen.findByRole('button', { name: 'Asha' }));
    expect(screen.getByTestId('location')).toHaveTextContent('?actorId=a1');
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
    fireEvent.click(screen.getByRole('button', { name: 'Show all 5' }));
    expect(screen.getByText('five')).toBeInTheDocument();
  });

  it('wraps a long unbroken value and keeps the whole of it in the title', async () => {
    const long = 'x'.repeat(200);
    admin.fetchAdminAudit.mockResolvedValue({
      entries: [entry(9, { changes: { note: [null, long] } })],
      nextCursor: null,
    });
    renderAt('');
    const value = await screen.findByTitle(long);
    expect(value).toHaveTextContent(`${'x'.repeat(120)}…`);
    expect(value.closest('.wrap-anywhere')).not.toBeNull();
  });
});
