import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicReview } from '../../types/api';

const api = vi.hoisted(() => ({ fetchStoreReviews: vi.fn() }));
vi.mock('../../services/reviews', () => api);

const { StoreReviews } = await import('./StoreReviews');
const { ApiError } = await import('../../services/api');

const review = (id: string, author: string): PublicReview => ({
  id,
  rating: 4,
  comment: 'Fast and hot',
  tags: ['great_taste'],
  items: [{ menuItemId: 'i1', name: 'Cold Coffee', liked: true }],
  createdAt: '2026-12-20T10:00:00Z',
  author,
});

beforeEach(() => vi.resetAllMocks());

describe('StoreReviews', () => {
  it('shows a skeleton, then the reviews, and pages on Show more', async () => {
    api.fetchStoreReviews
      .mockResolvedValueOnce({ reviews: [review('r1', 'Asha S.')], nextCursor: 'c1' })
      .mockResolvedValueOnce({ reviews: [review('r2', 'Ravi K.')], nextCursor: null });
    render(<StoreReviews storeRef="cafe" />);
    expect(screen.getByLabelText('Loading reviews')).toBeInTheDocument();
    expect(await screen.findByText('Asha S.')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '4 out of 5 stars' })).toBeInTheDocument();
    expect(screen.getByText('Great taste')).toBeInTheDocument();
    expect(screen.getByText('Liked Cold Coffee')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show more reviews' }));
    expect(await screen.findByText('Ravi K.')).toBeInTheDocument();
    expect(api.fetchStoreReviews).toHaveBeenLastCalledWith('cafe', 'c1');
    expect(screen.queryByRole('button', { name: 'Show more reviews' })).not.toBeInTheDocument();
  });

  it('says when there are none', async () => {
    api.fetchStoreReviews.mockResolvedValue({ reviews: [], nextCursor: null });
    render(<StoreReviews storeRef="cafe" />);
    expect(await screen.findByText('No reviews yet.')).toBeInTheDocument();
  });

  it('offers a retry when the load fails', async () => {
    api.fetchStoreReviews
      .mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Something broke.'))
      .mockResolvedValueOnce({ reviews: [review('r1', 'Asha S.')], nextCursor: null });
    render(<StoreReviews storeRef="cafe" />);
    expect(await screen.findByText('Unable to load the reviews.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(await screen.findByText('Asha S.')).toBeInTheDocument();
  });
});
