import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Select } from './Select';
import { Sheet } from './Sheet';

describe('Sheet: Escape', () => {
  it('leaves the sheet open while a list inside uses the key, then closes it', () => {
    const onClose = vi.fn();
    render(
      <Sheet labelledBy="t" onClose={onClose}>
        <h2 id="t">Title</h2>
        <Select label="Kind" value="a" options={[{ value: 'a', label: 'A' }]} onChange={() => {}} />
      </Sheet>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Kind/ }));
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole('button', { name: /Kind/ }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Sheet: nested', () => {
  // A browser runs microtasks between one listener and the next, so the confirm unmounts before the sheet under it
  // hears the same Escape (a poll re-rendering the board re-registers that sheet's listener after the confirm's). The
  // top sheet therefore claims the key, and every sheet ignores a claimed Escape.
  it('claims the Escape it closes on, so the sheet under it (listening later) leaves it alone', () => {
    const closeDetail = vi.fn();
    const closeConfirm = vi.fn();
    function Board() {
      const [polls, setPolls] = useState(0);
      return (
        <>
          <button onClick={() => setPolls(polls + 1)}>poll</button>
          <Sheet labelledBy="d" onClose={() => closeDetail(polls)}>
            <h2 id="d">Order</h2>
            <Sheet labelledBy="c" onClose={closeConfirm}>
              <h2 id="c">Cancel this order?</h2>
            </Sheet>
          </Sheet>
        </>
      );
    }
    render(<Board />);
    fireEvent.click(screen.getByRole('button', { name: 'poll', hidden: true }));
    let claimed: boolean | undefined;
    const later = (event: KeyboardEvent) => (claimed = event.defaultPrevented);
    window.addEventListener('keydown', later);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    window.removeEventListener('keydown', later);
    expect(closeConfirm).toHaveBeenCalledOnce();
    expect(closeDetail).not.toHaveBeenCalled();
    expect(claimed).toBe(true);
  });
});

describe('Sheet: width', () => {
  it('is a narrow dialog unless asked to be wide', () => {
    const sheet = (width?: 'wide') => (
      <Sheet labelledBy="t" onClose={() => {}} width={width}>
        <h2 id="t">Title</h2>
      </Sheet>
    );
    const { rerender } = render(sheet());
    expect(screen.getByRole('dialog')).toHaveClass('md:max-w-[420px]');
    rerender(sheet('wide'));
    expect(screen.getByRole('dialog')).toHaveClass('md:max-w-2xl');
    expect(screen.getByRole('dialog')).not.toHaveClass('md:max-w-[420px]');
  });
});
