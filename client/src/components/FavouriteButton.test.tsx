import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Favourites } from '../features/stores/useFavouriteStores';
import { FavouriteButton } from './FavouriteButton';

const store = { id: 's1', name: 'Cafe' };
let refuse: () => void;

/** As on the home page: a kept store is drawn under another parent, so its heart is a new element each move. */
function Page() {
  const [storeIds, setStoreIds] = useState<string[]>([]);
  const favourites = {
    signedIn: true,
    isLoading: false,
    storeIds,
    errorOf: () => '',
    toggle: () => {
      setStoreIds([store.id]);
      return new Promise<string>((resolve) => {
        refuse = () => {
          setStoreIds([]);
          resolve('No.');
        };
      });
    },
  } as unknown as Favourites;
  const heart = <FavouriteButton store={store} favourites={favourites} />;
  return (
    <>
      <button>Elsewhere</button>
      {storeIds.length ? <section>{heart}</section> : <div>{heart}</div>}
    </>
  );
}

const heart = () => screen.getByRole('button', { name: /My restaurants/ });
const frame = () => act(() => vi.advanceTimersToNextFrame());

async function keepByKeyboard() {
  render(
    <MemoryRouter>
      <Page />
    </MemoryRouter>,
  );
  heart().focus();
  fireEvent.click(heart());
  await frame();
  expect(heart()).toHaveAccessibleName('Remove Cafe from My restaurants');
  expect(heart()).toHaveFocus();
}

describe('FavouriteButton focus', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('follows the heart when a refusal moves the card back', async () => {
    await keepByKeyboard();
    await act(async () => refuse());
    await frame();
    expect(heart()).toHaveAccessibleName('Add Cafe to My restaurants');
    expect(heart()).toHaveFocus();
  });

  it('leaves focus where the user has moved it', async () => {
    await keepByKeyboard();
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();
    await act(async () => refuse());
    await frame();
    expect(elsewhere).toHaveFocus();
  });
});
