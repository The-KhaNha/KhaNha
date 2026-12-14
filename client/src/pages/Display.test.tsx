import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fetchStoreDisplay = vi.hoisted(() => vi.fn());
vi.mock('../services/stores', () => ({ fetchStoreDisplay }));

const { ApiError } = await import('../services/api');
const { DisplayPage } = await import('./Display');
const { QUICK_RETRY } = await import('../lib/useResource');

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/display/campus-cafe']}>
      <Routes>
        <Route path="/display/:storeSlug" element={<DisplayPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('DisplayPage', () => {
  afterEach(() => {
    fetchStoreDisplay.mockReset();
    vi.useRealTimers();
  });

  it('shows the store and the READY tokens, and nothing about who ordered', async () => {
    vi.useFakeTimers();
    fetchStoreDisplay.mockResolvedValue({ storeName: 'Campus Cafe', ready: ['A-017', 'A-019'] });
    renderPage();
    await advance(0);
    expect(screen.getByText('Now serving')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Campus Cafe' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['A-017', 'A-019']);
    expect(fetchStoreDisplay).toHaveBeenCalledWith('campus-cafe');
  });

  it('says it is calm when nothing is ready', async () => {
    vi.useFakeTimers();
    fetchStoreDisplay.mockResolvedValue({ storeName: 'Campus Cafe', ready: [] });
    renderPage();
    await advance(0);
    expect(screen.getByText('Nothing ready yet.')).toBeInTheDocument();
  });

  it('polls, and a token leaves when it is collected', async () => {
    vi.useFakeTimers();
    fetchStoreDisplay
      .mockResolvedValueOnce({ storeName: 'Campus Cafe', ready: ['A-017', 'A-019'] })
      .mockResolvedValue({ storeName: 'Campus Cafe', ready: ['A-019'] });
    renderPage();
    await advance(0);
    await advance(4000);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['A-019']);
  });

  it('keeps the last tokens with a Reconnecting mark when a poll fails', async () => {
    vi.useFakeTimers();
    fetchStoreDisplay
      .mockResolvedValueOnce({ storeName: 'Campus Cafe', ready: ['A-017'] })
      .mockRejectedValue(new ApiError(0, 'UNREACHABLE', 'offline'));
    renderPage();
    await advance(0);
    await advance(4000);
    expect(screen.getByText('A-017')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Reconnecting');
  });

  it('announces token changes through a persistent polite live region', async () => {
    vi.useFakeTimers();
    fetchStoreDisplay.mockResolvedValue({ storeName: 'Campus Cafe', ready: ['A-017'] });
    renderPage();
    await advance(0);
    expect(screen.getByRole('region', { name: 'Ready for pickup' })).toHaveAttribute(
      'aria-live',
      'polite',
    );
  });

  it('drops the tokens for the not-found state when a store stops trading mid-poll', async () => {
    vi.useFakeTimers();
    fetchStoreDisplay
      .mockResolvedValueOnce({ storeName: 'Campus Cafe', ready: ['A-017'] })
      .mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'gone'));
    renderPage();
    await advance(0);
    await advance(4000);
    expect(screen.queryByText('A-017')).not.toBeInTheDocument();
    expect(screen.getByText("We couldn't find this store.")).toBeInTheDocument();
  });

  it('shows an error with a retry when the first load fails', async () => {
    vi.useFakeTimers();
    fetchStoreDisplay.mockRejectedValue(new ApiError(0, 'UNREACHABLE', 'offline'));
    renderPage();
    // A first load cut off that fast is tried once more before its error shows (useResource QUICK_RETRY).
    await advance(QUICK_RETRY.delayMs);
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(screen.queryByText('Now serving')).not.toBeInTheDocument();
  });
});
