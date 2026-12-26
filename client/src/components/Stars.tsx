import { Star } from 'lucide-react';
import { cn } from '../lib/cn';

/** Read-only stars for one review: five glyphs, `value` of them filled, named for a screen reader. */
export function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span
      role="img"
      aria-label={`${value} out of 5 stars`}
      className={cn('inline-flex', className)}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          aria-hidden
          className={cn('h-4 w-4', n <= value ? 'fill-gold-500 text-gold-500' : 'text-hint')}
        />
      ))}
    </span>
  );
}
