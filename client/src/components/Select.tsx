import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '../lib/cn';
import { useT } from '../lib/i18n';

export interface SelectOption {
  value: string;
  label: string;
  /** Options sharing a group sit under its heading; ungrouped ones come first. */
  group?: string;
}

interface SelectProps {
  /** The field's accessible name (read before the current value). */
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  /** Shown while `value` matches no option. */
  placeholder?: string;
  disabled?: boolean;
  /** Classes for the wrapper: width and margins. */
  className?: string;
}

// Room the popover needs below the button before it opens upward (its max height plus a margin).
const POPOVER_ROOM = 272;
// Widest the popover grows; past this on the right edge it aligns to the button's right side.
const POPOVER_WIDTH = 288;

/**
 * A dropdown that replaces the native `<select>`, whose option list the browser draws in its own style. A button
 * opening a listbox with optional groups; arrows, Home/End, Enter/Space, Escape and first-letter type-ahead work, and
 * it flips upward when there is no room below.
 */
export function Select({
  label,
  value,
  options,
  onChange,
  placeholder,
  disabled = false,
  className,
}: SelectProps) {
  const t = useT();
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [placement, setPlacement] = useState({ up: false, right: false });

  const groups = [...new Set(options.flatMap((o) => (o.group ? [o.group] : [])))];
  const sections = [
    { group: undefined as string | undefined, items: options.filter((o) => !o.group) },
    ...groups.map((group) => ({ group, items: options.filter((o) => o.group === group) })),
  ].filter((s) => s.items.length > 0);
  const flat = sections.flatMap((s) => s.items);
  const selected = flat.find((o) => o.value === value);
  const optionId = (index: number) => `${id}-opt-${index}`;

  const openList = () => {
    setActive(
      Math.max(
        0,
        flat.findIndex((o) => o.value === value),
      ),
    );
    setOpen(true);
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };
  const choose = (index: number) => {
    const option = flat[index];
    if (option && option.value !== value) onChange(option.value);
    close(true);
  };

  useLayoutEffect(() => {
    if (!open || !rootRef.current) return;
    const rect = rootRef.current.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom;
    setPlacement({
      up: below < POPOVER_ROOM && rect.top > below,
      right: rect.left + POPOVER_WIDTH > window.innerWidth,
    });
    listRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    // Placement is fixed at open time, so the page moving under the list (scroll outside it, resize) closes it.
    const scrolled = (event: Event) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const resized = () => setOpen(false);
    document.addEventListener('pointerdown', away);
    window.addEventListener('scroll', scrolled, true);
    window.addEventListener('resize', resized);
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('scroll', scrolled, true);
      window.removeEventListener('resize', resized);
    };
  }, [open]);

  // Keeps the active option in view while arrowing through a long list.
  useEffect(() => {
    const list = listRef.current;
    const el = open ? document.getElementById(`${id}-opt-${active}`) : null;
    if (!list || !el) return;
    if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop;
    else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight;
  }, [open, active, id]);

  const onListKey = (event: React.KeyboardEvent) => {
    const last = flat.length - 1;
    const move = (to: number) => {
      event.preventDefault();
      setActive(Math.min(last, Math.max(0, to)));
    };
    switch (event.key) {
      case 'ArrowDown':
        return move(active + 1);
      case 'ArrowUp':
        return move(active - 1);
      case 'Home':
        return move(0);
      case 'End':
        return move(last);
      case 'Enter':
      case ' ':
        event.preventDefault();
        return choose(active);
      case 'Escape':
        event.preventDefault();
        return close(true);
      case 'Tab':
        return close(false);
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const letter = event.key.toLowerCase();
      for (let step = 1; step <= flat.length; step++) {
        const index = (active + step) % flat.length;
        if (flat[index]?.label.toLowerCase().startsWith(letter)) return move(index);
      }
    }
  };

  let index = -1;
  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <span id={`${id}-label`} className="sr-only">
        {label}
      </span>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-labelledby={`${id}-label ${id}-value`}
        onClick={() => (open ? close(false) : openList())}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            openList();
          }
        }}
        className={cn(
          'flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-hint bg-surface px-3 text-left text-body text-ink outline-none',
          'transition-[border-color,box-shadow] duration-150 hover:border-brand-500 active:bg-surface-2',
          'focus-visible:border-brand-500 focus-visible:ring-4 focus-visible:ring-brand-500/20',
          'disabled:cursor-not-allowed disabled:opacity-60',
          open && 'border-brand-500 ring-4 ring-brand-500/20',
        )}
      >
        <span id={`${id}-value`} className={cn('min-w-0 truncate', !selected && 'text-hint')}>
          {selected?.label ?? placeholder ?? t('Select')}
        </span>
        <ChevronDown
          className={cn('h-4 w-4 shrink-0 text-muted transition-transform', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      {open && (
        // Keeps focus on the list while an option is pressed: a blur would close it before the click lands.
        <div
          onMouseDown={(event) => event.preventDefault()}
          className={cn(
            'absolute z-30 w-max min-w-full max-w-72 animate-fade-in overflow-hidden rounded-xl border border-line bg-surface shadow-float',
            placement.up ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
            placement.right ? 'right-0' : 'left-0',
          )}
        >
          <ul
            ref={listRef}
            id={`${id}-list`}
            role="listbox"
            tabIndex={-1}
            aria-labelledby={`${id}-label`}
            aria-activedescendant={optionId(active)}
            onKeyDown={onListKey}
            className="max-h-64 overflow-y-auto overscroll-contain py-1 outline-none"
          >
            {sections.map((section, sectionIndex) => {
              const items = section.items.map((option) => {
                index += 1;
                const i = index;
                const isSelected = option.value === value;
                return (
                  <li
                    key={option.value}
                    id={optionId(i)}
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => choose(i)}
                    onPointerMove={() => i !== active && setActive(i)}
                    className={cn(
                      'flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 text-body text-ink active:bg-brand-50',
                      i === active && 'bg-surface-2',
                      isSelected && 'font-semibold text-brand-700',
                    )}
                  >
                    <span className="min-w-0 break-words">{option.label}</span>
                    {isSelected && <Check className="h-4 w-4 shrink-0" aria-hidden />}
                  </li>
                );
              });
              return section.group ? (
                <li key={section.group} role="presentation">
                  <p
                    id={`${id}-g-${sectionIndex}`}
                    className="px-3 pb-1 pt-2 text-caption font-bold uppercase tracking-wide text-muted"
                  >
                    {section.group}
                  </p>
                  <ul role="group" aria-labelledby={`${id}-g-${sectionIndex}`}>
                    {items}
                  </ul>
                </li>
              ) : (
                items
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
