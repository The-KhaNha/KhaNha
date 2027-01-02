import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../../components/Button';
import { formatDayTime } from '../../lib/format';
import { useStoreZone } from '../../lib/storeTimeZone';
import { useT, type Translate } from '../../lib/i18n';
import { useFocusTrap } from '../../lib/useFocusTrap';
import { useBackToClose } from '../../lib/useBackToClose';
import type { CartRun } from './cartStore';

type ReplaceCartSheetProps = {
  onReplace: () => void;
  /** Keep the current cart: also Escape and the backdrop. */
  onKeep: () => void;
} & (
  | {
      /** The store the cart holds now, and the one the customer is adding from. */
      fromName: string;
      toName: string;
      runs?: undefined;
    }
  | {
      /** A cart is ASAP (null) or one pre-order run (P7-B.5): what it holds, and what the item is for. */
      runs: { from: CartRun | null; to: CartRun | null };
      /** "Go to my cart": place the current cart first. */
      onCheckout: () => void;
    }
);

/** "Ramen night, pickup 25 Dec, 7:30 PM", or "now" for an ordinary cart. */
function runText(run: CartRun | null, t: Translate, timeZone?: string): string {
  return run
    ? t('{name}, pickup {when}', {
        name: run.name,
        when: formatDayTime(run.pickupFrom, undefined, t, timeZone),
      })
    : t('now');
}

/**
 * "Start a new cart?": adding from another store, or an item for another pickup (a pre-order's run, or now), asks first.
 * The ItemDetailSheet pattern; mount it only while the question is open. Keep, or "Go to my cart", is the safe default
 * and takes the first focus.
 */
export function ReplaceCartSheet(props: ReplaceCartSheetProps) {
  const { onReplace, onKeep } = props;
  const t = useT();
  // Both runs are the one store's: its zone, as the rest of the page shows its times.
  const zone = useStoreZone();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);
  // Back keeps the cart, as dismissing the question does.
  useBackToClose(true, onKeep);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onKeep();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [onKeep]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-6">
      <button
        type="button"
        aria-label="Close"
        onClick={onKeep}
        tabIndex={-1}
        className="absolute inset-0 animate-fade-in bg-overlay/45 backdrop-blur-[2px]"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="replace-cart-title"
        aria-describedby="replace-cart-text"
        tabIndex={-1}
        className="relative max-h-[90dvh] w-full animate-sheet-up overflow-y-auto overscroll-contain rounded-t-card bg-surface p-5 pb-safe shadow-float outline-none md:max-w-[420px] md:animate-scale-in md:rounded-card"
      >
        <h2 id="replace-cart-title" className="text-title font-extrabold leading-tight">
          {props.runs ? t('One pickup per cart') : 'Start a new cart?'}
        </h2>
        <p
          id="replace-cart-text"
          className="mt-2 wrap-anywhere text-body leading-relaxed text-muted"
        >
          {props.runs
            ? t(
                'Your cart is for {from}. This item is for {to}. Place your cart first, or clear it to add this.',
                {
                  from: runText(props.runs.from, t, zone),
                  to: runText(props.runs.to, t, zone),
                },
              )
            : `Your cart has items from ${props.fromName}. Adding from ${props.toName} replaces them.`}
        </p>
        <div className="mt-5 space-y-2 pb-2">
          {props.runs ? (
            <>
              <Button size="lg" fullWidth data-autofocus onClick={props.onCheckout}>
                {t('Go to my cart')}
              </Button>
              <Button size="lg" fullWidth variant="secondary" onClick={onReplace}>
                {t('Clear my cart and add this')}
              </Button>
            </>
          ) : (
            <>
              <Button size="lg" fullWidth data-autofocus onClick={onKeep}>
                Keep my cart
              </Button>
              <Button size="lg" fullWidth variant="secondary" onClick={onReplace}>
                Replace with {props.toName}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
