import type { RefObject } from 'react';
import type { MenuItem } from '../types/api';
import {
  availableQuantity,
  lineLimit,
  sameKind,
  toCartRun,
  unavailableLabel,
} from '../features/cart/cartRules';
import { useAddToCart } from '../features/cart/useAddToCart';
import { selectLimits, selectQuantityOf, useCartStore } from '../features/cart/cartStore';
import { flyToCart } from '../lib/flyToCart';
import { cardAdd, itemForRun } from '../features/menu/preorderRules';
import { useT } from '../lib/i18n';
import { AddButton } from './AddButton';
import { QuantityStepper, StepperNote } from './QuantityStepper';

interface AddControlProps {
  item: MenuItem;
  /** The card's photo: where the fly-to-cart clone takes off from. */
  photoRef: RefObject<HTMLElement | null>;
  /** Opens the item sheet: an item with choices is added from there, with them (P3.2). */
  onCustomise: () => void;
}

/**
 * The one "order it" control on every menu card (list card and Popular rail alike):
 * a Sold out / Unavailable pill, the filled paprika Add, or the stepper once the item is in the cart.
 * The stepper stops at the item's stock (or the per-order cap) and says so underneath.
 */
export function AddControl({ item, photoRef, onCustomise }: AddControlProps) {
  const quantity = useCartStore(selectQuantityOf(item.id));
  const limits = useCartStore(selectLimits);
  const addToCart = useAddToCart();
  const increment = useCartStore((s) => s.increment);
  const decrement = useCartStore((s) => s.decrement);
  const t = useT();
  const add = cardAdd(item);
  // A pre-order item goes in for its one open run (P7-B.5); an ordinary one for now.
  const run = add.kind === 'ADD' ? add.run : null;
  // The staging journeys tell the two apart: a pre-order waits on the board until its cutoff.
  const testId = item.preorder ? 'journey-add-preorder' : 'journey-add-to-cart';
  // A saved line for another pickup is not this card's to step: Add asks to replace the cart.
  const inThisRun = useCartStore((s) => sameKind(s, run));

  function handleAdd() {
    if (!addToCart(itemForRun(item, run), 1, [], run && toCartRun(run))) return;
    if (photoRef.current) flyToCart(photoRef.current, item.imageUrl);
  }

  // A pre-order item with no open run (not open yet, or its cutoff passed on this device's clock) takes no orders.
  if (!item.isAvailable || add.kind === 'NONE') {
    return (
      <span className="self-center rounded-full bg-surface-2 px-3 py-1.5 text-xs font-semibold text-muted">
        {item.preorder ? t('Not taking orders') : unavailableLabel(item)}
      </span>
    );
  }

  // Its lines differ by their options (or by the pickup it is for), so one stepper here could not say which line it
  // steps: the sheet adds.
  if (add.kind === 'SHEET')
    return (
      <AddButton onAdd={onCustomise} label={`Choose options for ${item.name}`} testId={testId} />
    );

  const maxQuantity = availableQuantity(item);
  const limit = lineLimit(maxQuantity, limits);

  if (quantity > 0 && inThisRun) {
    return (
      <div className="flex flex-col items-end">
        <span className="inline-flex origin-right animate-stepper-in">
          <QuantityStepper
            quantity={quantity}
            max={limit}
            onIncrement={() => increment(item.id)}
            onDecrement={() => decrement(item.id)}
            label={`${item.name} quantity`}
          />
        </span>
        {quantity >= limit && <StepperNote maxQuantity={maxQuantity} className="mt-1" />}
      </div>
    );
  }

  return <AddButton onAdd={handleAdd} label={`Add ${item.name} to cart`} testId={testId} />;
}
