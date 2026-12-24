import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { cn } from '../lib/cn';
import { PHOTO_RETRY_DELAYS_MS } from '../lib/photo';
import { useSharperPhoto } from '../lib/useSharperPhoto';

interface FoodPhotoProps {
  src: string | null;
  alt?: string;
  /** Size + radius live here (e.g. "h-28 w-28 rounded-control"). */
  className?: string;
  /** Extra classes for the <img> itself (hover scale, zoom-in). */
  imgClassName?: string;
  /** Grey out unavailable items. */
  muted?: boolean;
  eager?: boolean;
  /**
   * The photo's sizes (`MenuItem.imageSrcSet`, "/media/… 400w, /media/… 900w"). Without it (a cart line, an order item)
   * they are derived from the widest variant's URL (lib/photo.ts photoSrcSet).
   */
  srcSet?: string | null;
  /** Only the gold Popular badge is allowed on top of a food photo. */
  children?: ReactNode;
}

const HeldContext = createContext(false);

/** The URL for try `tries` (0 is the first load) of a photo first shown as `shown`: after that, the file the API named. */
function retryUrl(shown: string, src: string | null, tries: number): string {
  const full = src ?? shown;
  if (tries === 0) return shown;
  if (tries === 1 && full !== shown) return full;
  return `${full}${full.includes('?') ? '&' : '?'}retry=${tries}`;
}

/**
 * While `held`, every FoodPhoto inside shows its placeholder instead of downloading its photo. A page wraps its lists
 * in it until its largest image (the store cover) has loaded, so on a slow connection the cover gets the bandwidth
 * first instead of sharing it with every photo discovered at the same moment. Photos keep their boxes, so nothing shifts.
 */
export function FoodPhotoGate({ held, children }: { held: boolean; children: ReactNode }) {
  return <HeldContext.Provider value={held}>{children}</HeldContext.Provider>;
}

/**
 * Every food photo in the app: object-cover, a +6% saturation lift so sauces and crema pop,
 * and a hairline inset ring so pale foods never bleed into white cards.
 * Storefront photos do NOT use this component.
 */
export const FoodPhoto = forwardRef<HTMLSpanElement, FoodPhotoProps>(function FoodPhoto(
  { src, alt = '', className, imgClassName, muted = false, eager = false, srcSet, children },
  ref,
) {
  const held = useContext(HeldContext);
  // The 400px file first; a sharper one swaps in later when this box needs it (lib/useSharperPhoto.ts).
  const { src: shown, attach } = useSharperPhoto(src, srcSet);
  const [failed, setFailed] = useState<{ for: string | null; tries: number }>({
    for: null,
    tries: 0,
  });
  const tries = failed.for === shown ? failed.tries : 0;
  const retry = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(retry.current), []);
  const onError = (event: { currentTarget: HTMLImageElement }) => {
    // Hidden, never the browser's broken-image box: the placeholder shows until a try loads.
    event.currentTarget.style.visibility = 'hidden';
    const next = { for: shown, tries: tries + 1 };
    const delay = PHOTO_RETRY_DELAYS_MS[tries];
    window.clearTimeout(retry.current);
    if (delay === undefined) setFailed(next);
    else retry.current = window.setTimeout(() => setFailed(next), delay);
  };
  const gaveUp = tries > PHOTO_RETRY_DELAYS_MS.length;
  return (
    <span
      ref={ref}
      data-food-photo
      className={cn(
        'relative block overflow-hidden bg-surface-2',
        muted && 'opacity-60',
        className,
      )}
    >
      {shown && !held && !gaveUp && (
        <img
          // A new photo or a new try is a new element, so a hidden failed one never carries over.
          key={`${shown}#${tries}`}
          ref={attach}
          src={retryUrl(shown, src, tries)}
          onError={onError}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          className={cn(
            'h-full w-full object-cover saturate-[1.06]',
            muted && 'grayscale',
            imgClassName,
          )}
        />
      )}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-photo-edge"
      />
      {children}
    </span>
  );
});
