import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Order, OrderReview, Review } from '../../types/api';

const api = vi.hoisted(() => ({ submitReview: vi.fn() }));
vi.mock('../../services/reviews', () => api);

const { ReviewCard } = await import('./ReviewCard');
const { ApiError } = await import('../../services/api');

const soon = new Date(Date.now() + 3_600_000).toISOString();
const order = (review: OrderReview | null) =>
  ({
    id: 'o1',
    status: 'COLLECTED',
    store: { id: 's1', name: 'Campus Cafe', slug: 'cafe' },
    items: [{ id: 'l1', name: 'Cold Coffee' }],
    review,
  }) as unknown as Order;
const sent: Review = {
  id: 'r1',
  orderId: 'o1',
  rating: 4,
  comment: 'Nice',
  tags: ['quick'],
  items: [{ orderItemId: 'l1', liked: true }],
  status: 'PUBLISHED',
  createdAt: soon,
  updatedAt: soon,
  editableUntil: soon,
};
const onSent = vi.fn();
const onRefused = vi.fn();
const show = (review: OrderReview | null) =>
  render(<ReviewCard order={order(review)} onSent={onSent} onRefused={onRefused} />);
const open = (name: string) => {
  const opener = screen.getByRole('button', { name });
  opener.focus();
  fireEvent.click(opener);
  return opener;
};
const star = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send rating' }));

beforeEach(() => vi.resetAllMocks());

describe('ReviewCard', () => {
  it('shows nothing when the order may not be rated', () => {
    const { container } = show(null);
    expect(container).toBeEmptyDOMElement();
  });

  it('will not send without a star, then sends stars, thumb, tag and comment', async () => {
    api.submitReview.mockResolvedValue(sent);
    show({ id: null, until: soon });
    open('Rate your order');
    send();
    expect(screen.getByText('Choose a star rating first.')).toBeInTheDocument();
    expect(api.submitReview).not.toHaveBeenCalled();

    star('4 stars');
    fireEvent.click(screen.getByRole('button', { name: 'Liked Cold Coffee' }));
    fireEvent.click(screen.getByRole('button', { name: 'Quick' }));
    fireEvent.change(screen.getByLabelText('Comment (optional)'), { target: { value: ' Nice ' } });
    send();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.submitReview).toHaveBeenCalledWith('o1', {
      rating: 4,
      comment: 'Nice',
      tags: ['quick'],
      items: [{ orderItemId: 'l1', liked: true }],
    });
    expect(onSent).toHaveBeenCalledWith({
      id: 'r1',
      rating: 4,
      comment: 'Nice',
      tags: ['quick'],
      items: [{ orderItemId: 'l1', liked: true }],
      editableUntil: soon,
    });
  });

  it('edits from the whole review the order carries, so changing the stars keeps the rest', async () => {
    api.submitReview.mockResolvedValue({ ...sent, rating: 2 });
    const { id, rating, comment, tags, items, editableUntil } = sent;
    show({ id, rating, comment, tags, items, editableUntil });
    open('Change rating');
    expect(screen.getByRole('radio', { name: '4 stars' })).toBeChecked();
    // A choice is needed: assistive tech says so before the send.
    expect(screen.getByRole('radio', { name: '4 stars' })).toBeRequired();
    expect(screen.getByLabelText('Comment (optional)')).toHaveValue('Nice');
    star('2 stars');
    send();
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(api.submitReview.mock.calls[0]![1]).toEqual({
      rating: 2,
      comment: 'Nice',
      tags: ['quick'],
      items: [{ orderItemId: 'l1', liked: true }],
    });
  });

  it('says a flagged review shows after a check', async () => {
    api.submitReview.mockResolvedValue({ ...sent, status: 'FLAGGED' });
    const view = show({ id: null, until: soon });
    open('Rate your order');
    star('4 stars');
    send();
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    // The page puts what onSent gave on the order.
    view.rerender(
      <ReviewCard order={order(onSent.mock.calls[0]![0])} onSent={onSent} onRefused={onRefused} />,
    );
    expect(screen.getByText(/will show after a check/)).toBeInTheDocument();
  });

  it.each([
    ['REVIEW_EXISTS', /time to change it is over/],
    ['REVIEW_NOT_ALLOWED', /can no longer be rated/],
  ])('ends the sheet on %s and reads the order again', async (code, text) => {
    api.submitReview.mockRejectedValue(new ApiError(409, code, 'server words'));
    show({ id: null, until: soon });
    open('Rate your order');
    star('5 stars');
    send();
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(onRefused).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Send rating' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('keeps the form and offers Send again when the network fails', async () => {
    api.submitReview.mockRejectedValue(new ApiError(0, 'UNREACHABLE', 'No connection.'));
    show({ id: null, until: soon });
    open('Rate your order');
    star('3 stars');
    send();
    expect(await screen.findByText('No connection.')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '3 stars' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Send rating' })).toBeEnabled();
  });

  it('focuses the first star, keeps Tab inside, and Escape returns focus to the opener', async () => {
    // jsdom lays nothing out, and the trap counts only what has a box.
    const rects = vi
      .spyOn(HTMLElement.prototype, 'getClientRects')
      .mockReturnValue([{}] as unknown as DOMRectList);
    show({ id: null, until: soon });
    const opener = open('Rate your order');
    const dialog = screen.getByRole('dialog', { name: 'Rate your order' });
    await waitFor(() =>
      expect(within(dialog).getByRole('radio', { name: '1 star' })).toHaveFocus(),
    );
    const last = within(dialog).getByRole('button', { name: 'Cancel' });
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    expect(last).not.toHaveFocus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    rects.mockRestore();
  });
});
