import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification as AppNotification, NotificationsPage } from '../types/api';

const { fetchNotifications, markNotificationsRead } = vi.hoisted(() => ({
  fetchNotifications: vi.fn<(cursor?: string) => Promise<NotificationsPage>>(),
  markNotificationsRead: vi.fn<() => Promise<void>>(),
}));
vi.mock('../services/notifications', () => ({ fetchNotifications, markNotificationsRead }));
const { ApiError } = await import('../services/api');
const { NotificationsPage: Page } = await import('./Notifications');

const row = (id: string, read: boolean): AppNotification => ({
  id,
  type: 'order.ready',
  title: `Title ${id}`,
  body: `Body ${id}`,
  path: `/orders/${id}`,
  read,
  createdAt: '2026-12-01T10:00:00Z',
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <Page />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  markNotificationsRead.mockResolvedValue();
});

describe('NotificationsPage', () => {
  it('shows a skeleton, then rows that link to their path, unread marked, read once', async () => {
    fetchNotifications.mockResolvedValue({
      notifications: [row('a', false), row('b', true)],
      nextCursor: null,
    });
    renderPage();
    expect(screen.getByLabelText('Loading notifications')).toBeInTheDocument();
    expect(await screen.findByText('Title a')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Title a/ })).toHaveAttribute('href', '/orders/a');
    expect(screen.getAllByText('Unread')).toHaveLength(1);
    await waitFor(() => expect(markNotificationsRead).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('loads more by the cursor', async () => {
    fetchNotifications.mockResolvedValueOnce({ notifications: [row('a', true)], nextCursor: 'c1' });
    fetchNotifications.mockResolvedValueOnce({ notifications: [row('b', true)], nextCursor: null });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Title b')).toBeInTheDocument();
    expect(fetchNotifications).toHaveBeenLastCalledWith('c1');
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('a failed Load more keeps the rows and offers the offline retry', async () => {
    fetchNotifications.mockResolvedValueOnce({ notifications: [row('a', true)], nextCursor: 'c1' });
    fetchNotifications.mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', 'You are offline.'));
    fetchNotifications.mockResolvedValueOnce({ notifications: [row('b', true)], nextCursor: null });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText("Couldn't load more notifications.")).toBeInTheDocument();
    expect(screen.getByText('Title a')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    // The retry control stays where it was (and keeps a keyboard user's focus) until the page arrives.
    expect(screen.getByText("Couldn't load more notifications.")).toBeInTheDocument();
    expect(await screen.findByText('Title b')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load more notifications.")).not.toBeInTheDocument();
  });

  it('says so when there are none', async () => {
    fetchNotifications.mockResolvedValue({ notifications: [], nextCursor: null });
    renderPage();
    expect(await screen.findByText('No notifications yet.')).toBeInTheDocument();
  });

  it('shows an error with a retry', async () => {
    fetchNotifications.mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Boom'));
    fetchNotifications.mockResolvedValueOnce({ notifications: [row('a', true)], nextCursor: null });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('Title a')).toBeInTheDocument();
  });
});
