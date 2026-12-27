import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/api';
import { managedReview } from '../reviews/fixtures';

const api = vi.hoisted(() => ({ fetchFlaggedReviews: vi.fn(), moderateReview: vi.fn() }));
vi.mock('../../services/reviewModeration', () => api);

const { FlaggedReviews } = await import('./FlaggedReviews');

const flagged = managedReview({ status: 'FLAGGED' });

beforeEach(() => vi.resetAllMocks());

describe('FlaggedReviews', () => {
  it.each([
    ['Publish', 'PUBLISHED'],
    ['Hide', 'HIDDEN'],
  ])('%s sends the reason and reads the queue again', async (label, status) => {
    api.fetchFlaggedReviews
      .mockResolvedValueOnce({ reviews: [flagged], nextCursor: null })
      .mockResolvedValue({ reviews: [], nextCursor: null });
    api.moderateReview.mockResolvedValue(managedReview({ status: status as 'HIDDEN' }));
    render(<FlaggedReviews />);
    expect(await screen.findByText('Chai Point')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: label }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Checked' } });
    // The card's button and the sheet's share a name; the sheet's is the later one.
    fireEvent.click(screen.getAllByRole('button', { name: label }).at(-1) as HTMLElement);
    expect(await screen.findByText('No flagged reviews.')).toBeInTheDocument();
    expect(api.moderateReview).toHaveBeenCalledWith('r1', status, 'Checked');
    await waitFor(() => expect(api.fetchFlaggedReviews).toHaveBeenCalledTimes(2));
  });

  it('keeps a refused decision on the sheet and the review on the list', async () => {
    api.fetchFlaggedReviews.mockResolvedValue({ reviews: [flagged], nextCursor: null });
    api.moderateReview.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Review not found.'));
    render(<FlaggedReviews />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hide' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Abusive' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Hide' }).at(-1) as HTMLElement);
    expect(await screen.findByText('Review not found.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Hot and quick')).toBeInTheDocument();
  });
});
