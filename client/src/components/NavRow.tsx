import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { cn } from '../lib/cn';
import { Pill } from './Pill';

interface NavRowProps {
  to: string;
  icon: ReactNode;
  label: string;
  hint?: string;
  count?: string;
  className?: string;
}

export function NavRow({ to, icon, label, hint, count, className }: NavRowProps) {
  return (
    <NavLink
      to={to}
      className={cn(
        // A minimum, not a fixed height: at large text the row grows instead of covering the next one.
        'flex min-h-16 items-center gap-3 px-5 py-2 text-body font-semibold transition-colors hover:bg-surface-2 active:bg-line/60',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus',
        className,
      )}
    >
      {/* The icons give way before the label does: it keeps its longest word whole at large text. */}
      <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-50 text-brand-600">
        {icon}
      </span>
      {/* The count drops under the label when the two cannot share the row. */}
      <span className="flex flex-1 flex-wrap items-center gap-x-3">
        <span className="flex-1">
          <span className="block">{label}</span>
          {hint && <span className="block text-caption font-normal text-muted">{hint}</span>}
        </span>
        {count && <Pill tone="brand">{count}</Pill>}
      </span>
      <ChevronRight className="h-5 w-5 text-muted" aria-hidden />
    </NavLink>
  );
}
