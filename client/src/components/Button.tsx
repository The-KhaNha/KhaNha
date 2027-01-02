import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import { cn } from '../lib/cn';

export type ButtonVariant =
  'primary' | 'secondary' | 'ghost' | 'ghost-danger' | 'tint' | 'danger' | 'success';
export type ButtonSize = 'md' | 'lg';

interface StyleProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  /**
   * An auto-width button whose label may wrap at large text (it grows taller, never wider than its row). For a label
   * that can meet a 360px screen's edge at 200% text in a row that cannot give it room (owner pages; 2026-12-04 E1).
   */
  wrap?: boolean;
}

const base =
  'inline-flex items-center justify-center gap-2 rounded-control font-semibold select-none ' +
  'transition-[background-color,color,translate,scale,box-shadow,opacity] duration-[120ms] ease-out active:scale-[0.97] ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-bg ' +
  'disabled:pointer-events-none disabled:opacity-50';

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-brand-500 text-white shadow-brand hover:bg-brand-deep hover:shadow-brand-hover',
  secondary: 'bg-surface text-ink border border-line shadow-hairline hover:bg-surface-2',
  ghost: 'bg-transparent text-muted hover:text-ink hover:bg-surface-2',
  /** A quiet destructive action beside the main one ("Clear cart", "Cancel order"): slate on hover, never red. */
  'ghost-danger': 'bg-transparent text-muted hover:text-cancel-700 hover:bg-surface-2',
  /** Tinted paprika pill for secondary brand actions ("Order Again"). */
  tint: 'bg-brand-50 text-brand-700 hover:bg-brand-100',
  danger: 'bg-cancel-50 text-cancel-700 hover:bg-cancel-500/20',
  /** Transient confirmation state ("Added", "Paid"). Not for resting CTAs. */
  success: 'bg-success-500 text-white shadow-success',
};

const sizes: Record<ButtonSize, string> = {
  md: 'px-4 text-body',
  lg: 'px-6 text-base',
};

// An auto-width button sizes to its one-line label. A full-width one cannot grow sideways, so at large text its label
// wraps and the button grows taller instead of the words running past its edges (the e2e smoke checks both at 200%).
// `wrap` gives an auto-width button that same behaviour, capped at its row's width.
const heights: Record<ButtonSize, string> = { md: 'h-11', lg: 'h-14' };
const growHeights: Record<ButtonSize, string> = { md: 'min-h-11', lg: 'min-h-14' };

export function buttonClasses(
  { variant = 'primary', size = 'md', fullWidth = false, wrap = false }: StyleProps,
  extra?: string,
) {
  return cn(
    base,
    variants[variant],
    sizes[size],
    fullWidth
      ? cn('w-full py-2 text-center', growHeights[size])
      : wrap
        ? cn('max-w-full py-2 text-center', growHeights[size])
        : cn('whitespace-nowrap', heights[size]),
    extra,
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, StyleProps {
  loading?: boolean;
  iconLeft?: ReactNode;
  iconRight?: ReactNode;
  /** For a caller that moves focus to the button (React 19 passes it as a prop). */
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant,
  size,
  fullWidth,
  wrap,
  loading = false,
  iconLeft,
  iconRight,
  className,
  children,
  disabled,
  type = 'button',
  onClick,
  ...rest
}: ButtonProps) {
  // Loading is aria-disabled, not disabled: a disabled button drops keyboard focus to <body> mid-submit, so the
  // person loses their place. The click (and the form submit an Enter key sends through it) is swallowed instead.
  return (
    <button
      type={type}
      className={buttonClasses({ variant, size, fullWidth, wrap }, className)}
      disabled={disabled}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      // Pressing submit must not blur the field: the error a blur shows moves this button out from under the press, and
      // the click is lost. The submit checks every field anyway.
      onMouseDown={type === 'submit' ? (event) => event.preventDefault() : undefined}
      onClick={(event) => {
        if (loading) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      {...rest}
    >
      {loading ? (
        <LoaderCircle className="h-[1.15em] w-[1.15em] animate-spin" aria-hidden />
      ) : (
        iconLeft
      )}
      {children}
      {iconRight}
    </button>
  );
}

export interface ButtonLinkProps extends LinkProps, StyleProps {
  iconLeft?: ReactNode;
  iconRight?: ReactNode;
}

/** A router Link styled exactly like a Button. */
export function ButtonLink({
  variant,
  size,
  fullWidth,
  wrap,
  iconLeft,
  iconRight,
  className,
  children,
  ...rest
}: ButtonLinkProps) {
  return (
    <Link className={buttonClasses({ variant, size, fullWidth, wrap }, className)} {...rest}>
      {iconLeft}
      {children}
      {iconRight}
    </Link>
  );
}
