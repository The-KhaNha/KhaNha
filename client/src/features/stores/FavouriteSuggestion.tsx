import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { currentSessionEpoch } from '../auth/authStore';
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
  // The add puts the store in storeIds before the server answers: the card stays until it does, focus with it.
  const [pending, setPending] = useState(false);
  const actions = useRef<HTMLDivElement>(null);
  const confirmation = useRef<HTMLParagraphElement>(null);
  const takeFocus = useRef(false);
  useEffect(() => {
    if (added && takeFocus.current) confirmation.current?.focus();
  }, [added]);
  const answer = () => {
    rememberAnsweredSuggestion(store.id);
    setAnswered(true);
  };
  const ask =
    pending ||
    (!answered &&
      favourites.suggestedStoreIds.includes(store.id) &&
      !favourites.storeIds.includes(store.id));
  const message = favourites.errorOf(store.id);

  const add = async () => {
    const epoch = currentSessionEpoch();
    setPending(true);
    const refused = await favourites.toggle(store.id);
    setPending(false);
    // A sign-out meanwhile cleared this device's memory; the old account's answer must not be written back into it.
    if (refused !== null || epoch !== currentSessionEpoch()) return;
    // Only if the person has not moved on: the button is about to go, and focus would fall to <body>.
    const held = document.activeElement;
    takeFocus.current = held === document.body || Boolean(actions.current?.contains(held));
    answer();
    setAdded(true);
  };

  return (
    <>
      <p
        ref={confirmation}
        role="status"
        tabIndex={-1}
        className={
          added
            ? 'rounded-control text-center text-caption text-muted wrap-anywhere focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none'
            : 'sr-only'
        }
      >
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
          <div ref={actions} className="mt-3 flex flex-wrap gap-2">
            <Button loading={pending} onClick={() => void add()}>
              Add
            </Button>
            <Button variant="ghost" disabled={pending} onClick={answer}>
              Not now
            </Button>
          </div>
        </Card>
      )}
    </>
  );
}
