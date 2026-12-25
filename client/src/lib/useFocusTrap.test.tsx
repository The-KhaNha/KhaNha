import { act, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it } from 'vitest';
import { useFocusTrap } from './useFocusTrap';

function Dialog({ label, children }: { label: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true);
  return (
    <div ref={ref} role="dialog" aria-label={label} tabIndex={-1}>
      {children}
    </div>
  );
}

function Page({ item, replace }: { item: boolean; replace: boolean }) {
  return (
    <>
      <button type="button">Card</button>
      {item && (
        <Dialog label="Item">
          <button type="button" data-autofocus>
            Add to Cart
          </button>
        </Dialog>
      )}
      {replace && (
        <Dialog label="Replace">
          <button type="button" data-autofocus>
            Go to my cart
          </button>
        </Dialog>
      )}
    </>
  );
}

const nextFrame = () => act(() => new Promise((resolve) => requestAnimationFrame(resolve)));

describe('useFocusTrap', () => {
  it('returns focus to its opener when it closes', async () => {
    const { rerender } = render(<Page item={false} replace={false} />);
    screen.getByRole('button', { name: 'Card' }).focus();
    rerender(<Page item replace={false} />);
    await nextFrame();
    expect(screen.getByRole('button', { name: 'Add to Cart' })).toHaveFocus();
    rerender(<Page item={false} replace={false} />);
    expect(screen.getByRole('button', { name: 'Card' })).toHaveFocus();
  });

  it('leaves focus in a dialog that opened as it closed, which then returns it to the first opener', async () => {
    // The item sheet's add opened the replace sheet, then the item sheet closed behind it (P7-B.5 ui-verifier).
    const { rerender } = render(<Page item={false} replace={false} />);
    screen.getByRole('button', { name: 'Card' }).focus();
    rerender(<Page item replace={false} />);
    await nextFrame();
    rerender(<Page item replace />);
    await nextFrame();
    rerender(<Page item={false} replace />);
    expect(screen.getByRole('button', { name: 'Go to my cart' })).toHaveFocus();
    rerender(<Page item={false} replace={false} />);
    expect(screen.getByRole('button', { name: 'Card' })).toHaveFocus();
  });
});
