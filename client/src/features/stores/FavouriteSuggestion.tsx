import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { answeredSuggestions, rememberAnsweredSuggestion } from './favouriteMemory';
import { useFavouriteStores } from './useFavouriteStores';

/**
 * "Add Campus Cafe to My restaurants?" on a collected order, for a store the server suggests (two collected orders).
 * Either answer is remembered on the device, so it is asked once; a refused add keeps the card, with the reason.
 */
export function FavouriteSuggestion({ store }: { store: { id: string; name: string } }) {
  const favourites = useFavouriteStores();
  const [answered, setAnswered] = useState(() => answeredSuggestions().includes(store.id));
  const [added, setAdded] = useState(false);
  const answer = () => {
    rememberAnsweredSuggestion(store.id);
    setAnswered(true);
  };
  const ask =
    !answered &&
    favourites.suggestedStoreIds.includes(store.id) &&
    !favourites.storeIds.includes(store.id);
  const message = favourites.errorOf(store.id);

  return (
    <>
      <p role="status" className="sr-only">
        {added && `${store.name} added to My restaurants`}
      </p>
      {ask && (
        <Card>
          <h3 className="font-bold wrap-anywhere">Add {store.name} to My restaurants?</h3>
          {message && (
            <p role="status" className="mt-1 text-caption text-muted">
              {message}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              onClick={() =>
                void favourites.toggle(store.id).then((refused) => {
                  if (refused) return;
                  rememberAnsweredSuggestion(store.id);
                  setAdded(true);
                })
              }
            >
              Add
            </Button>
            <Button variant="ghost" onClick={answer}>
              Not now
            </Button>
          </div>
        </Card>
      )}
    </>
  );
}
