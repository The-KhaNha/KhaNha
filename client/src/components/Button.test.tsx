import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Button, buttonClasses } from './Button';

describe('Button while loading', () => {
  it('keeps keyboard focus, is announced as busy, and ignores clicks and the form submit they carry', () => {
    const onClick = vi.fn();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    const { rerender } = render(
      <form onSubmit={onSubmit}>
        <Button type="submit" onClick={onClick}>
          Pay
        </Button>
      </form>,
    );
    const button = screen.getByRole('button', { name: 'Pay' });
    button.focus();

    rerender(
      <form onSubmit={onSubmit}>
        <Button type="submit" onClick={onClick} loading>
          Pay
        </Button>
      </form>,
    );
    expect(document.activeElement).toBe(button);
    expect(button).not.toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');

    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('works normally when not loading', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('Button wrap', () => {
  // At 200% text a one-line label ran past the edge of a 360px screen on the owner pages (2026-12-04 audit, E1).
  it('keeps an auto-width label on one line by default, and lets it wrap and grow taller with wrap', () => {
    const one = buttonClasses({});
    expect(one).toContain('whitespace-nowrap');
    expect(one).toContain('h-11');
    const wraps = buttonClasses({ wrap: true });
    expect(wraps).not.toContain('whitespace-nowrap');
    expect(wraps.split(' ')).not.toContain('h-11');
    expect(wraps).toContain('min-h-11');
    expect(wraps).toContain('max-w-full');
    expect(wraps).toContain('text-center');
  });
});
