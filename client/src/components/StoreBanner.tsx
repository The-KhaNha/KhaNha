import { useRef, useState, type KeyboardEvent } from 'react';
import {
  CalendarClock,
  ChefHat,
  Clock,
  Flame,
  Megaphone,
  Moon,
  PartyPopper,
  Sparkles,
  Tag,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { BannerSlide, BannerSlideKind } from '../types/api';
import { dismissSlide, dismissedSlides } from '../features/stores/bannerDismissals';
import { cn } from '../lib/cn';
import { scrollBehavior } from '../lib/useReducedMotion';
import { FoodPhoto } from './FoodPhoto';
import { IconButton } from './IconButton';

/** What each kind is called and how its text slide looks. Presentation only: the server decides what shows. */
const KINDS: Record<BannerSlideKind, { label: string; icon: LucideIcon; tone: string }> = {
  CLOSING_SOON: { label: 'Closing soon', icon: Clock, tone: 'bg-brand-50 text-brand-700' },
  PREORDER: { label: 'Pre-order', icon: CalendarClock, tone: 'bg-gold-50 text-gold-700' },
  OPEN_LATE: { label: 'Open late', icon: Moon, tone: 'bg-gold-50 text-gold-700' },
  SPECIAL: { label: "Today's special", icon: ChefHat, tone: 'bg-brand-50 text-brand-700' },
  HOLIDAY: { label: 'Holiday special', icon: PartyPopper, tone: 'bg-gold-50 text-gold-700' },
  ANNOUNCEMENT: { label: 'News', icon: Megaphone, tone: 'bg-surface-2 text-ink' },
  PROMOTION: { label: 'Promoted', icon: Tag, tone: 'bg-success-50 text-success-700' },
  TRENDING: { label: 'Trending', icon: Flame, tone: 'bg-brand-50 text-brand-700' },
  NEW: { label: 'New', icon: Sparkles, tone: 'bg-success-50 text-success-700' },
};

const POSTED: BannerSlideKind[] = ['SPECIAL', 'HOLIDAY', 'ANNOUNCEMENT', 'PROMOTION'];

interface StoreBannerProps {
  slides: BannerSlide[];
  /** Opens a slide's item; without it (the store list, the editor's preview) a slide has no button. */
  onOpenItem?: (menuItemId: string) => void;
  /** The editor's preview: every slide shows and none can be hidden. */
  preview?: boolean;
}

/**
 * The store banner (P7-B.4): full-width slides the customer swipes (CSS scroll-snap, dots, arrow keys), never moving
 * on its own. Nothing at all without slides, so it reserves no space. Slides share the tallest one's height, so a
 * photo arriving later shifts nothing; only the first photo loads eagerly.
 */
export function StoreBanner({ slides, onOpenItem, preview = false }: StoreBannerProps) {
  const scroller = useRef<HTMLUListElement>(null);
  const [hidden, setHidden] = useState<string[]>(() => (preview ? [] : dismissedSlides()));
  const [active, setActive] = useState(0);
  const shown = slides.filter((s) => !hidden.includes(s.id));
  if (shown.length === 0) return null;
  const current = Math.min(active, shown.length - 1);

  const go = (index: number) => {
    const el = scroller.current;
    if (!el) return;
    const to = Math.max(0, Math.min(shown.length - 1, index));
    el.scrollTo({ left: to * el.clientWidth, behavior: scrollBehavior() });
    setActive(to);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowRight') go(current + 1);
    else if (event.key === 'ArrowLeft') go(current - 1);
    else return;
    event.preventDefault();
  };
  const hide = (id: string) => {
    dismissSlide(id);
    setHidden((ids) => [...ids, id]);
  };

  return (
    <section aria-roledescription="carousel" aria-label="What's on" className="pt-4">
      <ul
        ref={scroller}
        tabIndex={shown.length > 1 ? 0 : undefined}
        aria-label={shown.length > 1 ? 'Slides, use the arrow keys to move' : undefined}
        onKeyDown={onKeyDown}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.clientWidth > 0) setActive(Math.round(el.scrollLeft / el.clientWidth));
        }}
        className="no-scrollbar flex snap-x snap-mandatory overflow-x-auto rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        {shown.map((slide, i) => (
          <Slide
            key={slide.id}
            slide={slide}
            position={`${i + 1} of ${shown.length}`}
            eager={i === 0}
            onOpenItem={onOpenItem}
            onHide={!preview && POSTED.includes(slide.kind) ? () => hide(slide.id) : undefined}
          />
        ))}
      </ul>
      {shown.length > 1 && (
        <div className="flex justify-center">
          {shown.map((slide, i) => (
            <button
              key={slide.id}
              type="button"
              aria-label={`Slide ${i + 1} of ${shown.length}`}
              aria-current={i === current ? 'true' : undefined}
              onClick={() => go(i)}
              className="group grid h-11 w-8 place-items-center focus-visible:outline-none"
            >
              <span
                aria-hidden
                className={cn(
                  'block h-2 rounded-full transition-[width,background-color] duration-200 group-focus-visible:ring-2 group-focus-visible:ring-focus',
                  i === current ? 'w-5 bg-brand-600' : 'w-2 bg-line',
                )}
              />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function Slide({
  slide,
  position,
  eager,
  onOpenItem,
  onHide,
}: {
  slide: BannerSlide;
  position: string;
  eager: boolean;
  onOpenItem?: (menuItemId: string) => void;
  onHide?: () => void;
}) {
  const { label, icon: Icon, tone } = KINDS[slide.kind];
  const photo = slide.imageUrl !== null;
  const itemId = slide.menuItemId;
  return (
    <li
      aria-roledescription="slide"
      aria-label={position}
      className={cn(
        'relative flex min-h-[8.5rem] w-full shrink-0 snap-center overflow-hidden rounded-card',
        photo ? 'border border-line bg-surface text-ink' : tone,
      )}
    >
      <div className={cn('flex min-w-0 flex-1 flex-col p-4', onHide && 'pr-12')}>
        <p className="eyebrow inline-flex items-center gap-1.5">
          <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {label}
        </p>
        <p className="mt-1 text-lg font-extrabold leading-tight wrap-anywhere">{slide.title}</p>
        {slide.body && <p className="mt-0.5 line-clamp-2 text-sm wrap-anywhere">{slide.body}</p>}
        {itemId && onOpenItem && (
          <button
            type="button"
            onClick={() => onOpenItem(itemId)}
            className="mt-auto inline-flex min-h-11 items-center self-start pt-2 text-sm font-bold underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            Order now
          </button>
        )}
      </div>
      {/* Beside the text, never under it: nothing but the Popular badge sits on a food photo. */}
      {photo && (
        <FoodPhoto
          src={slide.imageUrl}
          eager={eager}
          sizes="(min-width: 768px) 260px, 40vw"
          className="aspect-[4/3] w-2/5 shrink-0 md:w-[260px]"
        />
      )}
      {onHide && (
        <IconButton
          label="Hide this"
          icon={<X className="h-4 w-4" aria-hidden />}
          tone="floating"
          onClick={onHide}
          className="absolute right-1 top-1"
        />
      )}
    </li>
  );
}
