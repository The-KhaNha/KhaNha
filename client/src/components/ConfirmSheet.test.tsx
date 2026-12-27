import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmSheet } from './ConfirmSheet';
import { Sheet } from './Sheet';

function renderSheet(busy: boolean) {
  const onCancel = vi.fn();
  render(
    <ConfirmSheet
      title="Leave Cafe?"
      text="You lose its orders and tools at once."
      confirmLabel="Leave"
      onConfirm={vi.fn()}
      onCancel={onCancel}
      busy={busy}
    />,
  );
  const keep = screen.getByRole('button', { name: 'Keep' });
  const backdrop = screen.getByRole('dialog').previousElementSibling as Element;
  return { onCancel, keep, backdrop };
}

describe('ConfirmSheet', () => {
  it('a step that is not destructive confirms in the brand colour, with its own cancel label', () => {
    render(
      <ConfirmSheet
        title="Go live?"
        text="Customers will see it."
        confirmLabel="Go live"
        cancelLabel="Not yet"
        tone="primary"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Not yet' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Go live' })).toHaveClass('bg-brand-500');
    expect(screen.getByRole('button', { name: 'Go live' })).not.toHaveClass('bg-cancel-50');
  });

  it('Keep, Escape and the backdrop close it', () => {
    const { onCancel, keep, backdrop } = renderSheet(false);
    fireEvent.click(keep);
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(backdrop);
    expect(onCancel).toHaveBeenCalledTimes(3);
  });

  it('while its action is out, Keep, Escape and the backdrop do nothing: the action goes on regardless', () => {
    const { onCancel, keep, backdrop } = renderSheet(true);
    expect(keep).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(keep);
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(backdrop);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('keeps Tab inside the dialog and closes on Android Back', async () => {
    // The earlier tests' sheets are still taking their history entries back off.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const { onCancel } = renderSheet(false);
    // jsdom has no layout, so the trap falls back to the dialog itself: focus must not escape to the page.
    document.body.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(screen.getByRole('dialog')).toHaveFocus();
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('over another sheet: one Escape closes only the top one, and its Tab never hands focus to the one below', async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
    // jsdom has no layout: give every element a box so each trap sees its buttons.
    const boxes = vi
      .spyOn(HTMLElement.prototype, 'getClientRects')
      .mockReturnValue([{}] as unknown as DOMRectList);
    const onClose = vi.fn();
    const onCancel = vi.fn();
    render(
      <Sheet labelledBy="outer" onClose={onClose}>
        <h2 id="outer">Order</h2>
        <button type="button">Outer</button>
        <ConfirmSheet
          title="Cancel this order?"
          text="It cannot be undone."
          confirmLabel="Yes, cancel order"
          onConfirm={vi.fn()}
          onCancel={onCancel}
          busy={false}
        />
      </Sheet>,
    );
    const stolen = vi.fn();
    screen.getByRole('button', { name: 'Outer' }).addEventListener('focus', stolen);
    screen.getByRole('button', { name: 'Keep' }).focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(stolen).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    boxes.mockRestore();
  });

  it('leaves the page scrollable when nested sheets unmount in one commit', () => {
    const { unmount } = render(
      <Sheet labelledBy="outer" onClose={vi.fn()}>
        <h2 id="outer">Order</h2>
        <Sheet labelledBy="inner" onClose={vi.fn()}>
          <h2 id="inner">Confirm</h2>
        </Sheet>
      </Sheet>,
    );
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('');
  });
});

describe('ConfirmSheet children', () => {
  it('draws them between the text and the buttons, and can hold Confirm off', () => {
    render(
      <ConfirmSheet
        title="Pick"
        text="Why?"
        confirmLabel="Go"
        confirmDisabled
        onConfirm={() => {}}
        onCancel={() => {}}
      >
        <p>a picker</p>
      </ConfirmSheet>,
    );
    expect(screen.getByText('a picker')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go' })).toBeDisabled();
  });
});

describe('ConfirmSheet typed confirmation (confirmWord, reasonMax)', () => {
  function renderTyped() {
    const onConfirm = vi.fn();
    render(
      <ConfirmSheet
        title="Suspend this store?"
        text="It leaves the store list."
        confirmLabel="Suspend"
        confirmWord="north-cafe"
        reasonMax={10}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    return {
      onConfirm,
      confirm: screen.getByRole('button', { name: 'Suspend' }),
      word: screen.getByLabelText('Type north-cafe to confirm'),
      reason: screen.getByLabelText(/Reason/),
    };
  }

  it('waits for the word (any case, blanks around it, as the server takes it) and a reason, then hands over the reason trimmed', () => {
    const { onConfirm, confirm, word, reason } = renderTyped();
    expect(confirm).toBeDisabled();
    fireEvent.change(reason, { target: { value: '  Health  ' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(word, { target: { value: 'north-caf' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(word, { target: { value: ' North-Cafe ' } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith('Health');
  });

  it('holds Confirm off for a blank reason, and caps the reason at reasonMax', () => {
    const { confirm, word, reason } = renderTyped();
    fireEvent.change(word, { target: { value: 'north-cafe' } });
    fireEvent.change(reason, { target: { value: '   ' } });
    expect(confirm).toBeDisabled();
    expect(reason).toHaveAttribute('maxLength', '10');
  });

  it('asks for neither without the props, and confirms with no reason', () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmSheet
        title="Leave?"
        text="Sure?"
        confirmLabel="Leave"
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(onConfirm).toHaveBeenCalledWith(undefined);
  });
});
