import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Store } from '../../types/api';
import { ApiError } from '../../services/api';

const api = vi.hoisted(() => ({ pauseStore: vi.fn(), resumeStore: vi.fn() }));
vi.mock('../../services/stores', () => api);
const { PauseControl } = await import('./PauseControl');

const open = { id: 's1', openState: 'OPEN', isOpen: true, nextChangeAt: null } as Store;

function Harness({ initial }: { initial: Store }) {
  const [store, setStore] = useState(initial);
  return <PauseControl storeId="s1" store={store} mutate={(fn) => setStore(fn)} />;
}

describe('PauseControl', () => {
  // The pressed button leaves the screen each time: focus must stay in the control, never fall back to the page.
  it('keeps keyboard focus in the control as its buttons change', async () => {
    api.pauseStore.mockReset().mockReturnValue(new Promise<Store>(() => {}));
    render(<Harness initial={open} />);
    const pauseButton = screen.getByRole('button', { name: 'Pause orders' });
    pauseButton.focus();
    fireEvent.click(pauseButton);
    // The message field first: the presets come after it in the panel.
    expect(document.activeElement).toBe(screen.getByLabelText(/Message for customers/));
    fireEvent.click(screen.getByRole('button', { name: '15 min' }));
    await waitFor(() => expect(screen.getByRole('status')).toBeInTheDocument());
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByRole('group', { name: 'Pause new orders' })).toContainElement(
      document.activeElement as HTMLElement,
    );
  });

  it('shows the pause at once, then Resume brings the store back', async () => {
    let settle: (s: Store) => void = () => {};
    api.pauseStore.mockReturnValue(new Promise<Store>((r) => (settle = r)));
    render(<Harness initial={open} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pause orders' }));
    fireEvent.click(screen.getByRole('button', { name: '30 min' }));
    expect(screen.getByRole('status')).toHaveTextContent('Orders paused · 30 min left');
    expect(api.pauseStore).toHaveBeenCalledWith('s1', { minutes: 30 });
    settle({
      ...open,
      openState: 'PAUSED',
      nextChangeAt: new Date(Date.now() + 1_800_000).toISOString(),
    });

    api.resumeStore.mockResolvedValue(open);
    const resume = await screen.findByRole('button', { name: 'Resume' });
    await waitFor(() => expect(resume).toBeEnabled());
    fireEvent.click(resume);
    expect(await screen.findByRole('button', { name: 'Pause orders' })).toBeInTheDocument();
  });

  it('allows no Resume until the pause answered, so a late answer cannot undo it', () => {
    api.pauseStore.mockReset().mockReturnValue(new Promise<Store>(() => {}));
    api.resumeStore.mockReset();
    render(<Harness initial={open} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pause orders' }));
    fireEvent.click(screen.getByRole('button', { name: '15 min' }));
    const resume = screen.getByRole('button', { name: 'Resume' });
    expect(resume).toBeDisabled();
    fireEvent.click(resume);
    expect(api.resumeStore).not.toHaveBeenCalled();
  });

  it('rolls back and says so when the request fails', async () => {
    api.pauseStore.mockRejectedValue(new ApiError(500, 'INTERNAL', 'Could not pause.'));
    render(<Harness initial={open} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pause orders' }));
    fireEvent.click(screen.getByRole('button', { name: 'Until I resume' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not pause.');
    expect(screen.getByRole('button', { name: 'Pause orders' })).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it("keeps another control's confirmed changes when its own request fails late", async () => {
    const paused = { ...open, openState: 'PAUSED', isOpen: false } as Store;
    let fail!: (e: Error) => void;
    api.pauseStore
      .mockReset()
      .mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
      .mockResolvedValueOnce(paused);
    api.resumeStore
      .mockReset()
      .mockImplementationOnce(() => new Promise((r) => setTimeout(() => r(open), 30)));
    function Two() {
      const [store, setStore] = useState(open);
      const mutate = (fn: (s: Store) => Store) => setStore(fn);
      return (
        <>
          <PauseControl storeId="s1" store={store} mutate={mutate} />
          <PauseControl outage storeId="s1" store={store} mutate={mutate} />
          <p data-testid="state">{store.openState}</p>
        </>
      );
    }
    render(<Two />);
    // The header's pause hangs; meanwhile the outage control resumes, then pauses again, both confirmed.
    fireEvent.click(screen.getByRole('button', { name: 'Pause orders' }));
    fireEvent.click(screen.getByRole('button', { name: 'Until I resume' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Resume' })[1]!);
    // The resume shows this button at once, disabled until its request answers (late, on purpose): a click
    // before then does nothing, so wait for it to be usable.
    const pauseAgain = await screen.findByRole('button', { name: 'Pause online orders' });
    await waitFor(() => expect(pauseAgain).toBeEnabled());
    fireEvent.click(pauseAgain);
    fireEvent.click(screen.getByRole('button', { name: 'Until I resume' }));
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('PAUSED'));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Resume' })).toHaveLength(2));
    fail(new ApiError(500, 'INTERNAL', 'Could not pause.'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not pause.');
    expect(screen.getByTestId('state')).toHaveTextContent('PAUSED');
  });

  it('says so and offers a retry when the store could not be loaded', () => {
    const retry = vi.fn();
    render(<PauseControl storeId="s1" mutate={() => {}} loadFailed onRetry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load the store");
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('asks the store again when a change got no answer', async () => {
    api.pauseStore.mockReset().mockRejectedValue(new ApiError(0, 'UNREACHABLE', 'offline'));
    const retry = vi.fn();
    render(<PauseControl storeId="s1" store={open} mutate={() => {}} onRetry={retry} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pause orders' }));
    fireEvent.click(screen.getByRole('button', { name: '15 min' }));
    await waitFor(() => expect(retry).toHaveBeenCalledOnce());
  });

  it("sends the staff's message as the pause reason, and none when it is blank", async () => {
    api.pauseStore.mockReset().mockReturnValue(new Promise<Store>(() => {}));
    const { unmount } = render(<Harness initial={open} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pause orders' }));
    expect(screen.getByLabelText(/Message for customers/)).toHaveValue('');
    fireEvent.change(screen.getByLabelText(/Message for customers/), {
      target: { value: '  Back soon ' },
    });
    fireEvent.click(screen.getByRole('button', { name: '30 min' }));
    expect(api.pauseStore).toHaveBeenLastCalledWith('s1', { minutes: 30, reason: 'Back soon' });
    unmount();
    render(<Harness initial={open} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pause orders' }));
    fireEvent.click(screen.getByRole('button', { name: '15 min' }));
    expect(api.pauseStore).toHaveBeenLastCalledWith('s1', { minutes: 15 });
  });

  it('caps the message at the server bound', () => {
    render(<Harness initial={open} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pause orders' }));
    expect(screen.getByLabelText(/Message for customers/)).toHaveAttribute('maxLength', '120');
  });

  describe('outage', () => {
    it('pauses with the preset, editable message even when the store never loaded', async () => {
      api.pauseStore.mockReset().mockResolvedValue(open);
      render(<PauseControl outage storeId="s1" loadFailed mutate={() => {}} />);
      expect(screen.queryByText(/pausing is unavailable/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Pause online orders' }));
      const field = screen.getByLabelText(/Message for customers/);
      expect(field).toHaveValue('Taking orders in person only for now');
      fireEvent.change(field, { target: { value: 'Power cut, cash only' } });
      fireEvent.click(screen.getByRole('button', { name: 'Until I resume' }));
      await waitFor(() =>
        expect(api.pauseStore).toHaveBeenCalledWith('s1', { reason: 'Power cut, cash only' }),
      );
    });

    it('shows the pause it made, with Resume, when no store was loaded to update', async () => {
      api.pauseStore
        .mockReset()
        .mockResolvedValue({ ...open, openState: 'PAUSED', isOpen: false, nextChangeAt: null });
      render(<PauseControl outage storeId="s1" loadFailed mutate={() => {}} />);
      fireEvent.click(screen.getByRole('button', { name: 'Pause online orders' }));
      fireEvent.click(screen.getByRole('button', { name: 'Until I resume' }));
      expect(await screen.findByRole('button', { name: /Resume/ })).toBeInTheDocument();
    });

    it("shows the pause's own error when it fails too", async () => {
      api.pauseStore.mockReset().mockRejectedValue(new ApiError(0, 'UNREACHABLE', 'offline'));
      render(<PauseControl outage storeId="s1" mutate={() => {}} />);
      fireEvent.click(screen.getByRole('button', { name: 'Pause online orders' }));
      fireEvent.click(screen.getByRole('button', { name: 'Until I resume' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('No connection');
    });
  });
});
