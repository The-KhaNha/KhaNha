import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

// The red is the brand's, so danger is the deeper paprika tint: slate already means "cancelled" or "off".
const tones = {
  success: 'bg-success-50 text-success-700',
  warning: 'bg-gold-50 text-gold-700',
  // The ring tells it from `brand`, whose fill is only one tint lighter.
  danger: 'bg-brand-100 text-brand-700 ring-1 ring-inset ring-brand-500/40',
  neutral: 'bg-surface-2 text-muted',
  brand: 'bg-brand-50 text-brand-700',
  // "Off", as a cancelled order is.
  slate: 'bg-cancel-50 text-cancel-700',
};

export type PillTone = keyof typeof tones;

interface PillProps {
  tone: PillTone;
  children: ReactNode;
  className?: string;
}

export function Pill({ tone, children, className }: PillProps) {
  return (
    <span
      className={cn(
        'whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
