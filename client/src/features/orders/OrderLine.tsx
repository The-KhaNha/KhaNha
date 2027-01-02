import { FoodPhoto } from '../../components/FoodPhoto';
import { Price } from '../../components/Price';
import { cn } from '../../lib/cn';
import type { OrderItem } from '../../types/api';
import { orderLineOptions } from '../menu/modifierRules';

interface OrderLineProps {
  item: OrderItem;
  /** `tile`: the board's small tile. `sheet`: the opened order, read across a counter. */
  size: 'tile' | 'sheet';
  /** The dish's photo (the placeholder when it has none); the caller leaves it off when no line has one. */
  photo?: boolean;
  price?: boolean;
}

/** One line of a kitchen's order: quantity and name large, then what to do differently. */
export function OrderLine({ item, size, photo = false, price = false }: OrderLineProps) {
  const sheet = size === 'sheet';
  // The kitchen makes the line from this: never a muted footnote.
  const options = orderLineOptions(item);
  return (
    <li className="flex flex-wrap items-start gap-3">
      {photo && (
        <FoodPhoto src={item.imageUrl ?? null} className="h-16 w-16 shrink-0 rounded-control" />
      )}
      <span className="min-w-0 flex-[1_1_8rem] wrap-anywhere">
        <span className={cn('font-extrabold tabular-nums', sheet ? 'text-title' : 'text-xl')}>
          {item.quantity} ×
        </span>{' '}
        <span className={cn('font-bold', sheet ? 'text-xl' : 'text-lead')}>{item.name}</span>
        {options && (
          <span className={cn('block font-semibold', sheet ? 'text-lead' : 'text-body')}>
            {options}
          </span>
        )}
        {item.note && (
          <span
            className={cn(
              'block font-bold text-gold-700',
              sheet ? 'mt-1 w-fit rounded-control bg-gold-50 px-2 py-1 text-lead' : 'text-body',
            )}
          >
            <bdi>{item.note}</bdi>
          </span>
        )}
      </span>
      {price && <Price value={item.lineTotal} className="ml-auto shrink-0 text-lead text-muted" />}
    </li>
  );
}
