import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { managedReview } from '../features/reviews/fixtures';
import { ApiError } from '../services/api';

const api = vi.hoisted(() => ({ fetchManagedReviews: vi.fn(), reportReview: vi.fn() }));
vi.mock('../services/reviewModeration', () => api);

const { ManageReviewsTab } = await import('./ManageReviews');

const page = (reviews: ReturnType<typeof managedReview>[], nextCursor: string | null = null) => ({
  reviews,
  nextCursor,
});
const show = () => render(<ManageReviewsTab store={{ id: 's1' }} />);

beforeEach(() => vi.resetAllMocks());

describe('ManageReviewsTab', () => {
  it('lists comments and tags, asks the server for one rating and loads older pages', async () => {
    api.fetchManagedReviews.mockImplementation(
      async (_store: string, rating: number | null, cursor?: string) =>
        rating === 2
          ? page([managedReview({ id: 'r2', rating: 2, comment: 'Cold tea' })])
          : cursor
            ? page([managedReview({ id: 'r3', rating: 4, comment: 'Older one' })])
            : page([managedReview()], 'c1'),
    );
    show();
    expect(await screen.findByText('Hot and quick')).toBeInTheDocument();
    expect(screen.getByText('Great taste')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Older one')).toBeInTheDocument();
    expect(api.fetchManagedReviews).toHaveBeenLastCalledWith('s1', null, 'c1');
    fireEvent.click(screen.getByRole('button', { name: '2 out of 5 stars' }));
    expect(await screen.findByText('Cold tea')).toBeInTheDocument();
    expect(screen.queryByText('Hot and quick')).not.toBeInTheDocument();
    expect(api.fetchManagedReviews).toHaveBeenLastCalledWith('s1', 2, undefined);
  });

  it('says when no review has the chosen rating', async () => {
    api.fetchManagedReviews.mockImplementation(async (_store: string, rating: number | null) =>
      page(rating === 1 ? [] : [managedReview()]),
    );
    show();
    expect(await screen.findByText('Hot and quick')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '1 out of 5 stars' }));
    expect(await screen.findByText('No reviews with this rating.')).toBeInTheDocument();
  });

  it('reports with a reason, keeps a refusal on the sheet, and shows the row as flagged', async () => {
    api.fetchManagedReviews.mockResolvedValue(page([managedReview()]));
    api.reportReview
      .mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'Review not found.'))
      .mockResolvedValue(
        managedReview({
          status: 'FLAGGED',
          reported: { reason: 'Rude words', at: '2026-12-20T11:00:00.000Z' },
        }),
      );
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Report' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(screen.getByText('Give a reason.')).toBeInTheDocument();
    expect(api.reportReview).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: ' Rude words ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText('Review not found.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText('Reported: Rude words')).toBeInTheDocument();
    expect(api.reportReview).toHaveBeenLastCalledWith('s1', 'r1', 'Rude words');
    expect(screen.getByText('Waiting for an admin')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Report' })).not.toBeInTheDocument();
  });

  it('drops a reported row that no longer has the filtered rating, keeping the rest', async () => {
    api.fetchManagedReviews.mockResolvedValue(
      page(
        [
          managedReview({ rating: 5, comment: 'Changed my mind' }),
          managedReview({ id: 'r2', rating: 5, comment: 'Still great' }),
        ],
        'c1',
      ),
    );
    api.reportReview.mockResolvedValue(
      managedReview({ rating: 1, comment: 'Changed my mind', status: 'FLAGGED' }),
    );
    show();
    fireEvent.click(await screen.findByRole('button', { name: '5 out of 5 stars' }));
    await screen.findByText('Changed my mind');
    fireEvent.click(screen.getAllByRole('button', { name: 'Report' })[0]!);
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Rude words' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await waitFor(() => expect(screen.queryByText('Changed my mind')).not.toBeInTheDocument());
    expect(screen.getByText('Still great')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Load more' })).toBeInTheDocument();
  });

  it('shows the empty state', async () => {
    api.fetchManagedReviews.mockResolvedValue(page([]));
    show();
    expect(await screen.findByText('No reviews yet.')).toBeInTheDocument();
  });

  it('offers a retry when the list fails', async () => {
    api.fetchManagedReviews
      .mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Broke.'))
      .mockResolvedValue(page([managedReview()]));
    show();
    expect(await screen.findByText("We couldn't load the reviews.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('Hot and quick')).toBeInTheDocument();
  });
});
