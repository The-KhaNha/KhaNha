import { Star } from 'lucide-react';
import { cn } from '../lib/cn';

interface StarInputProps {
  /** Names the group and its radios. */
  label: string;
  name: string;
  /** 1–5; 0: none chosen. */
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  /** Tells assistive tech a choice is needed before the form can be sent. */
  required?: boolean;
}

/**
 * Five stars as native radios: one tab stop, arrow keys move the choice, each a 44px target. The first focus of a
 * sheet lands on the chosen star (or the first).
 */
export function StarInput({ label, name, value, onChange, disabled, required }: StarInputProps) {
  return (
    <fieldset disabled={disabled}>
      <legend className="text-sm font-semibold">{label}</legend>
      <div className="mt-1 flex">
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="relative grid h-12 w-12 cursor-pointer place-items-center">
            <input
              type="radio"
              name={name}
              value={n}
              checked={value === n}
              required={required}
              onChange={() => onChange(n)}
              aria-label={n === 1 ? '1 star' : `${n} stars`}
              data-autofocus={n === (value || 1) || undefined}
              className="peer absolute inset-0 cursor-pointer appearance-none rounded-full focus-visible:ring-2 focus-visible:ring-focus"
            />
            <Star
              aria-hidden
              className={cn(
                'pointer-events-none h-8 w-8 transition-transform duration-150 peer-active:scale-90',
                n <= value ? 'fill-gold-500 text-gold-500' : 'text-hint',
              )}
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}
