import { useCallback, useEffect, useRef, useState, type AnimationEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check, ShoppingBag, X } from 'lucide-react';
import type { MenuItem, ModifierGroup } from '../../types/api';
import { Button } from '../../components/Button';
import { FoodPhoto } from '../../components/FoodPhoto';
import { PopularBadge } from '../../components/PopularBadge';
import { Price } from '../../components/Price';
import { QuantityStepper, StepperNote } from '../../components/QuantityStepper';
import { StockPill } from '../../components/StockPill';
import { IconButton } from '../../components/IconButton';
import { cn } from '../../lib/cn';
import { useFocusTrap } from '../../lib/useFocusTrap';
import { useBackToClose } from '../../lib/useBackToClose';
import { scrollBehavior, useReducedMotion } from '../../lib/useReducedMotion';
import { useAddToCart } from '../cart/useAddToCart';
import { availableQuantity, lineLimit, openRuns, toCartRun } from '../cart/cartRules';
import { selectLimits, selectQuantityOf, useCartStore } from '../cart/cartStore';
import { ModifierPicker } from './ModifierPicker';
import { PreorderNote, PreorderWhen } from './PreorderNote';
import { itemForRun, optionsOffered } from './preorderRules';
import { useT } from '../../lib/i18n';
import {
  chosenOptions,
  defaultSelection,
  itemGroups,
  missingGroups,
  type Selection,
} from './modifierRules';

interface ItemDetailSheetProps {
  item: MenuItem | null;
  onClose: () => void;
  /** The menu's modifier groups (`MenuResponse.modifierGroups`): the item's choices are picked here. */
  groups?: Record<string, ModifierGroup>;
}

type Phase = 'open' | 'added' | 'closing';

/** How long the green "Added" state holds before the sheet slides away. */
const ADDED_HOLD_MS = 600;
/** Safety net in case animationend never fires (e.g. the tab is hidden). */
const CLOSE_FALLBACK_MS = 400;

/**
 * Bottom sheet on phones, centred dialog on desktop. Escape and the backdrop close it.
 * Focus moves to the close button on open, stays inside while open, and returns to the card afterwards.
 * "Add to Cart" flips the CTA green, holds, then the sheet animates out before unmounting.
 * The local count can only go as high as what is left after what the cart already holds.
 */
export function ItemDetailSheet({ item, onClose, groups }: ItemDetailSheetProps) {
  const addToCart = useAddToCart();
  const cartQuantity = useCartStore(selectQuantityOf(item?.id ?? ''));
  const cartRun = useCartStore((s) => s.run);
  const limits = useCartStore(selectLimits);
  const reducedMotion = useReducedMotion();
  const [quantity, setQuantity] = useState(1);
  const [phase, setPhase] = useState<Phase>('open');
  // The first item starts at its defaults too: the reset below runs only when the item changes.
  const [selection, setSelection] = useState<Selection>(() =>
    item ? defaultSelection(itemGroups(item, groups)) : {},
  );
  // Set once the customer tries to add with a required choice still open: those groups then say so.
  const [tried, setTried] = useState(false);
  // The pickup a pre-order item is added for (P7-B.5): the soonest open one until another is tapped. Once shown it
  // stays chosen: a run that closes is said so, never swapped for a later pickup.
  const [runId, setRunId] = useState<string | null>(null);
  // Bumped when a tap finds the run closed since the last render, to redraw it as closed.
  const [, setRefusedTaps] = useState(0);
  const t = useT();
  const holdTimer = useRef<number | undefined>(undefined);
  const fallbackTimer = useRef<number | undefined>(undefined);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, item !== null);
  useBackToClose(item !== null, onClose);

  const requestClose = useCallback(() => setPhase('closing'), []);

  // A new item starts fresh; reset during render rather than in the effect below.
  const [shownItem, setShownItem] = useState(item);
  if (item !== shownItem) {
    setShownItem(item);
    setQuantity(1);
    setPhase('open');
    setSelection(item ? defaultSelection(itemGroups(item, groups)) : {});
    setTried(false);
    setRunId(null);
  }

  useEffect(() => {
    if (!item) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(holdTimer.current);
      window.clearTimeout(fallbackTimer.current);
    };
  }, [item, requestClose]);

  // Fallback so the sheet always unmounts even if the exit animation event is lost.
  useEffect(() => {
    if (phase !== 'closing') return;
    fallbackTimer.current = window.setTimeout(onClose, CLOSE_FALLBACK_MS);
    return () => window.clearTimeout(fallbackTimer.current);
  }, [phase, onClose]);

  if (!item) return null;

  // A pre-order item is sold for one of its open runs, never for now; a run may fix its options.
  const preorder = Boolean(item.preorder);
  const runs = openRuns(item);
  if (runId === null && runs[0]) setRunId(runs[0].runId);
  const run = runs.find((r) => r.runId === runId) ?? null;
  const runClosedSince = runId !== null && run === null;
  const unavailable = !item.isAvailable;
  const maxQuantity = availableQuantity(item);
  // How many more can still go in the cart: the stock (or per-order cap) minus what is already there. A cart for
  // another pickup is replaced, not added to (AddToCartProvider asks), so it takes nothing off.
  const inCart = (cartRun?.runId ?? null) === (run?.runId ?? null) ? cartQuantity : 0;
  const room = Math.max(0, lineLimit(maxQuantity, limits) - inCart);
  const canAdd = !unavailable && room > 0 && (!preorder || run !== null);
  // The stepper's note explains the limit; while it shows, the "Only N left" chip would only repeat it.
  const showNote = !unavailable && quantity >= room;
  const closing = phase === 'closing';
  const added = phase === 'added';
  const titleId = `item-${item.id}-title`;
  const offered = optionsOffered(run);
  const fixedChoices = run && !offered ? run.fixedChoices : [];
  const choices = offered ? itemGroups(item, groups) : [];
  const options = chosenOptions(choices, selection);
  const priced = itemForRun(item, run);
  const unitPrice = options.reduce((sum, o) => sum + o.priceDelta, priced.price);
  const missing = missingGroups(choices, selection);

  function handleAdd() {
    if (!item || phase !== 'open' || !canAdd) return;
    // The cutoff may have passed since this was drawn.
    if (run && !openRuns(item).some((r) => r.runId === run.runId))
      return setRefusedTaps((n) => n + 1);
    if (missing.length > 0) {
      setTried(true);
      dialogRef.current
        ?.querySelector(`[data-group="${missing[0]?.id}"]`)
        ?.scrollIntoView?.({ block: 'center', behavior: scrollBehavior() });
      return;
    }
    // Asked first (another store's cart): the replace sheet takes over, so this one just closes.
    if (!addToCart(priced, Math.min(quantity, room), options, run && toCartRun(run)))
      return requestClose();
    setPhase('added');
    holdTimer.current = window.setTimeout(requestClose, ADDED_HOLD_MS);
  }

  function handleAnimationEnd(event: AnimationEvent<HTMLDivElement>) {
    if (closing && event.target === event.currentTarget) onClose();
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-6">
      <button
        type="button"
        aria-label="Close"
        onClick={requestClose}
        tabIndex={-1}
        className={cn(
          'absolute inset-0 bg-overlay/45 backdrop-blur-[2px]',
          closing ? 'animate-fade-out' : 'animate-fade-in',
        )}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onAnimationEnd={handleAnimationEnd}
        className={cn(
          'relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-card bg-surface shadow-float outline-none md:max-w-[480px] md:rounded-card',
          closing
            ? 'animate-sheet-down md:animate-fade-out'
            : 'animate-sheet-up md:animate-scale-in',
        )}
      >
        {/* The photo scrolls with the text: pinned, at large text it and the footer left the pickup choices a strip
            too small for one (the break test of 26 December 2026). Close stays pinned to the sheet. */}
        <IconButton
          label="Close"
          tone="floating"
          onClick={requestClose}
          data-autofocus
          className="absolute right-3 top-3 z-10"
          icon={<X className="h-5 w-5" aria-hidden />}
        />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="relative">
            <FoodPhoto
              src={item.imageUrl}
              srcSet={item.imageSrcSet}
              alt={item.name}
              eager
              muted={unavailable}
              className="aspect-[4/3] w-full rounded-none"
              imgClassName={cn('origin-center', !reducedMotion && 'animate-photo-zoom')}
            >
              {item.isPopular && !unavailable && (
                <PopularBadge className="left-4 top-4 px-2 py-1 text-2xs" />
              )}
            </FoodPhoto>
            {/* Cream fade so the photo melts into the text (no dark scrim on food). */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-surface to-transparent"
            />
            <span
              aria-hidden
              className="absolute left-1/2 top-2 h-1 w-9 -translate-x-1/2 rounded-full bg-white/85 md:hidden"
            />
          </div>

          <div className="px-5 pt-1 animate-fade-up [animation-delay:40ms]">
            <p className="eyebrow text-muted">{item.category}</p>
            <h2 id={titleId} className="mt-1 wrap-anywhere text-title font-extrabold leading-tight">
              {item.name}
            </h2>
            <p className="mt-2 text-body leading-relaxed text-muted">{item.description}</p>
            {item.likedPercent != null && (
              <p className="mt-2 text-caption font-semibold text-muted">
                {item.likedPercent}% liked
              </p>
            )}
            {runClosedSince && (
              <p role="status" className="mt-3 text-caption font-semibold text-gold-700">
                {runs.length > 0
                  ? t('That pickup is no longer taking orders. Choose another one.')
                  : t('That pickup is no longer taking orders.')}
              </p>
            )}
            {runs.length > 1 || (runClosedSince && runs.length > 0) ? (
              <fieldset className="mt-4">
                <legend className="text-sm font-extrabold text-ink">{t('Which pickup?')}</legend>
                <div className="mt-1 space-y-1">
                  {runs.map((r) => (
                    <label key={r.runId} className="flex min-h-11 items-start gap-3 py-1.5">
                      <input
                        type="radio"
                        name={`pickup-${item.id}`}
                        className="mt-0.5 h-5 w-5 shrink-0 accent-brand-500"
                        checked={r.runId === run?.runId}
                        onChange={() => setRunId(r.runId)}
                      />
                      <span className="min-w-0">
                        <span className="block font-semibold">{r.name}</span>
                        <PreorderWhen run={r} className="text-caption text-muted" />
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : (
              <PreorderNote item={item} className="mt-3" />
            )}
            {preorder && !offered && itemGroups(item, groups).length > 0 && (
              <p className="mt-3 text-caption text-muted">
                {fixedChoices.length > 0
                  ? t('Made with {choices} for this pre-order.', {
                      choices: fixedChoices.join(', '),
                    })
                  : t('Made one way for this pre-order.')}
              </p>
            )}
            <div className="mt-5 flex items-center justify-between gap-4">
              <div className="flex flex-col items-start">
                <Price value={unitPrice} className="text-title font-extrabold leading-none" />
                {!showNote && <StockPill item={item} className="mt-2.5" />}
              </div>
              {unavailable ? (
                <span className="rounded-full bg-surface-2 px-3 py-1.5 text-xs font-semibold text-muted">
                  {item.stockQuantity === 0 ? 'Sold out' : 'Currently unavailable'}
                </span>
              ) : room === 0 ? (
                <StepperNote maxQuantity={maxQuantity} inCart={inCart} className="text-right" />
              ) : (
                <div className="flex flex-col items-end">
                  <QuantityStepper
                    tone="neutral"
                    size="md"
                    quantity={quantity}
                    max={room}
                    onIncrement={() => setQuantity((q) => Math.min(room, q + 1))}
                    onDecrement={() => setQuantity((q) => Math.max(1, q - 1))}
                  />
                  {showNote && (
                    <StepperNote maxQuantity={maxQuantity} inCart={inCart} className="mt-1.5" />
                  )}
                </div>
              )}
            </div>
            {choices.length > 0 && !unavailable && (
              <ModifierPicker
                groups={choices}
                selection={selection}
                onChange={setSelection}
                missing={new Set(tried ? missing.map((g) => g.id) : [])}
                itemId={item.id}
              />
            )}
            <div className="h-4" aria-hidden />
          </div>
        </div>

        <div className="shrink-0 border-t border-line/70 p-4 pb-safe animate-fade-up [animation-delay:80ms]">
          <div className="pb-2">
            <Button
              data-testid="journey-sheet-add"
              size="lg"
              fullWidth
              variant={added ? 'success' : 'primary'}
              disabled={!canAdd || closing}
              onClick={handleAdd}
              iconLeft={
                added ? (
                  <Check className="h-5 w-5 animate-check-pop" strokeWidth={3} aria-hidden />
                ) : (
                  <ShoppingBag className="h-5 w-5" aria-hidden />
                )
              }
            >
              {unavailable ? (
                item.stockQuantity === 0 ? (
                  'Sold out'
                ) : (
                  'Currently unavailable'
                )
              ) : room === 0 ? (
                'Already in your cart'
              ) : added ? (
                'Added'
              ) : (
                <>
                  Add to Cart <span className="text-white/70">·</span>{' '}
                  <Price value={unitPrice * Math.min(quantity, room)} />
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
