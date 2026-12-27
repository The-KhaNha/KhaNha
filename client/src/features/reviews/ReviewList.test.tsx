import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/api';
import { ReviewList } from './ReviewList';
import { managedReview } from './fixtures';

describe('ReviewList', () => {
  it("keeps the saved rows and shows the server's message when a refresh fails", () => {
    const review = managedReview();
    render(
      <ReviewList
        read={{
          data: { reviews: [review], nextCursor: null },
          error: new ApiError(403, 'FORBIDDEN', 'You no longer manage this café.'),
          isLoading: false,
          reload: vi.fn(),
          mutate: vi.fn(),
          updatedAt: null,
          loadMore: vi.fn(),
          loadingMore: false,
          moreError: null,
        }}
        rows={[review]}
        emptyTitle="None"
        actions={() => null}
      />,
    );
    expect(screen.getByText('Showing the saved list')).toBeInTheDocument();
    expect(screen.getByText('You no longer manage this café.')).toBeInTheDocument();
    expect(screen.getByText('Hot and quick')).toBeInTheDocument();
  });
});
