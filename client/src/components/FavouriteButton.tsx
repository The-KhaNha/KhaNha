import { Heart } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { Favourites } from '../features/stores/useFavouriteStores';
import { cn } from '../lib/cn';
import { IconButton } from './IconButton';

export interface FavouriteButtonProps {
  store: { id: string; name: string };
  favourites: Favourites;
}

/**
 * The 44px heart that keeps a store in My restaurants. A signed-out tap goes to sign-in and back. A refused change is
 * said in place, on its own line: the parent must be a wrapping flex row.
 */
export function FavouriteButton({ store, favourites }: FavouriteButtonProps) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const kept = favourites.storeIds.includes(store.id);
  const message = favourites.errorOf(store.id);

  return (
    <>
      <IconButton
        label={
          kept ? `Remove ${store.name} from My restaurants` : `Add ${store.name} to My restaurants`
        }
        aria-pressed={kept}
        data-favourite={store.id}
        disabled={favourites.isLoading}
        className="mr-1"
        icon={
          <Heart className={cn('h-5 w-5', kept && 'fill-brand-600 text-brand-600')} aria-hidden />
        }
        onClick={(e) => {
          if (!favourites.signedIn) {
            navigate(`/login?next=${encodeURIComponent(pathname + search)}`);
            return;
          }
          // A tap keeps the page where it is; the keyboard (detail 0) follows its focus.
          const preventScroll = e.detail > 0;
          // A card that moves between sections takes the focused heart with it, leaving focus on the body.
          // Focus anywhere else is the user's own move.
          const refocus = () =>
            requestAnimationFrame(() => {
              if (document.activeElement !== document.body) return;
              document
                .querySelector<HTMLElement>(`[data-favourite="${CSS.escape(store.id)}"]`)
                ?.focus({ preventScroll });
            });
          // A refusal moves the card back, so hand focus over again.
          void favourites.toggle(store.id).then((refusal) => refusal && refocus());
          refocus();
        }}
      />
      <p
        role="status"
        className={message ? 'basis-full px-3 pb-2 text-caption text-muted' : 'sr-only'}
      >
        {message}
      </p>
    </>
  );
}
