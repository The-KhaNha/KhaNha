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
        'flex items-center gap-3 px-5 text-body font-semibold transition-colors hover:bg-surface-2 active:bg-line/60',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus',
        // A hint adds a line, so that row grows instead of clipping at large text.
        hint ? 'min-h-16 py-2' : 'h-16',
        className,
      )}
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-600">
        {icon}
      </span>
      {/* A word wider than the row at large text breaks rather than spilling past the row ("Notifications" at 200%). */}
      <span className="min-w-0 flex-1 wrap-break-word">
        <span className="block">{label}</span>
        {hint && <span className="block text-caption font-normal text-muted">{hint}</span>}
      </span>
      {count && <Pill tone="brand">{count}</Pill>}
      <ChevronRight className="h-5 w-5 shrink-0 text-muted" aria-hidden />
    </NavLink>
  );
}
