import { Plus } from 'lucide-react';
import { cn } from '../lib/cn';

interface AddButtonProps {
  onAdd: () => void;
  disabled?: boolean;
  className?: string;
  /** The accessible name; pass one naming the item ("Add Chai to cart") so a list of buttons can tell cards apart. */
  label?: string;
  /** A stable hook for the staging journeys (docs/TESTING.md), which never read copy. */
  testId?: string;
}

/**
 * Filled paprika "+ Add" pill: the one "order it" trigger beside every photo.
 * Feedback lives elsewhere (photo flight, stepper swap, cart badge), so this button stays quiet.
 */
export function AddButton({
  onAdd,
  disabled = false,
  className,
  label = 'Add to cart',
  testId,
}: AddButtonProps) {
  return (
    <button
      type="button"
      onClick={onAdd}
      disabled={disabled}
      aria-label={label}
      data-testid={testId}
      className={cn(
        'inline-flex h-11 min-w-[5.25rem] items-center justify-center gap-1 rounded-full bg-brand-500 px-4 text-body font-bold text-white shadow-brand',
        'transition-[background-color,translate,scale,box-shadow] duration-[120ms] ease-out hover:bg-brand-deep hover:shadow-brand-hover active:scale-[0.94]',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface',
        'disabled:opacity-50',
        className,
      )}
    >
      <Plus className="h-4 w-4" strokeWidth={2.75} aria-hidden />
      Add
    </button>
  );
}
