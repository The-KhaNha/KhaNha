import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../lib/useFocusTrap';
import { useBackToClose } from '../lib/useBackToClose';
import { cn } from '../lib/cn';
import { useLangAttr } from '../lib/i18n';

// Open sheets by rank: one Escape closes only the top one (a confirm over the detail sheet), as Back does. The rank is
// taken at first render, where a parent comes before the sheet it opens (effects run the other way round).
let lastRank = 0;
const openSheets = new Set<number>();
// One owner of the body scroll lock: per-sheet save/restore leaves it stuck when nested sheets unmount in one commit.
let scrollLocks = 0;
let savedOverflow = '';

interface SheetProps {
  /** Id of the element naming the dialog. */
  labelledBy: string;
  describedBy?: string;
  /** Escape, the backdrop and Android Back. Back always closes (its history entry is already gone). */
  onClose: () => void;
  /** While an action is out: Escape and the backdrop do nothing, the action goes on regardless. */
  locked?: boolean;
  /** `wide`: a dialog wide enough to read across a counter (the staff board's order). */
  width?: 'default' | 'wide';
  /** Extra classes for the panel (a taller sheet scrolls inside itself). */
  className?: string;
  children: ReactNode;
}

/**
 * The shell every bottom sheet shares: a portal with a backdrop, the focus trap, Escape, the body scroll lock and
 * Android Back. A sheet on a phone, a centred card from `md`. Mount it only while it is open; put `data-autofocus`
 * on the element that should take focus first.
 */
export function Sheet({
  labelledBy,
  describedBy,
  onClose,
  locked,
  width = 'default',
  className,
  children,
}: SheetProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);
  const lang = useLangAttr();
  useBackToClose(true, onClose);
  const dismiss = locked ? undefined : onClose;
  const [rank] = useState(() => ++lastRank);

  useEffect(() => {
    openSheets.add(rank);
    return () => {
      openSheets.delete(rank);
    };
  }, [rank]);

  useEffect(() => {
    if (scrollLocks++ === 0) {
      savedOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    return () => {
      if (--scrollLocks === 0) document.body.style.overflow = savedOverflow;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A control inside that used Escape itself (an open Select list) prevented the default.
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (Math.max(...openSheets) !== rank) return;
      // Claimed even when locked: the browser runs microtasks between listeners, so this sheet may already be gone
      // when the one under it hears the same key, and that one must not close too.
      event.preventDefault();
      dismiss?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dismiss, rank]);

  return createPortal(
    <div
      lang={lang}
      className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-6"
    >
      {/* Pointer-only: Escape and the sheet's own buttons are the keyboard and screen-reader ways out. */}
      <div
        aria-hidden="true"
        onClick={dismiss}
        className="absolute inset-0 animate-fade-in bg-overlay/45 backdrop-blur-[2px]"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        className={cn(
          'relative w-full animate-sheet-up rounded-t-card bg-surface p-5 pb-safe shadow-float outline-none md:animate-scale-in md:rounded-card',
          width === 'wide' ? 'md:max-w-2xl' : 'md:max-w-[420px]',
          className,
        )}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
