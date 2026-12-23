import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHARPER_PHOTO_TIMEOUT_MS, useSharperPhoto } from './useSharperPhoto';

const SRCSET = '/a-400.webp 400w, /a-900.webp 900w';

// Off-screen images the hook fetches: the test decides when each one loads.
const fetched: {
  src: string;
  fetchPriority?: string;
  onload?: () => void;
  onerror?: () => void;
}[] = [];
class FakeImage {
  src = '';
  fetchPriority = '';
  decoding = '';
  onload?: () => void;
  onerror?: () => void;
  constructor() {
    fetched.push(this);
  }
  decode() {
    return Promise.resolve();
  }
}

const observers: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
/** Every observed photo scrolls into view. */
const showAll = () => act(() => observers.forEach((seen) => seen([{ isIntersecting: true }])));
class FakeObserver {
  constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
    observers.push(callback);
  }
  observe() {}
  disconnect() {}
}

function Photo({ width = 328, srcSet = SRCSET }: { width?: number; srcSet?: string }) {
  const { src, attach } = useSharperPhoto('/a-900.webp', srcSet);
  return (
    <img
      alt=""
      src={src ?? undefined}
      ref={(img) => {
        if (img) {
          img.getBoundingClientRect = () => ({ width }) as DOMRect;
          Object.defineProperty(img, 'complete', { value: true, configurable: true });
          Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
        }
        attach(img);
      }}
    />
  );
}

const shown = (container: HTMLElement) => container.querySelector('img')?.getAttribute('src');

// A second: enough for the idle waits and the queue, well inside the 30 s give-up.
async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
}

describe('useSharperPhoto', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetched.length = 0;
    observers.length = 0;
    vi.stubGlobal('Image', FakeImage);
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    vi.stubGlobal('devicePixelRatio', 2);
    Object.defineProperty(navigator, 'connection', { value: undefined, configurable: true });
  });
  afterEach(async () => {
    // Every download a test left unanswered times out (and the next queued one after it), so the shared queue is empty
    // for the next test.
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows the 400px file first and swaps in the sharper one only once it has loaded and decoded', async () => {
    const { container } = render(<Photo />);
    expect(shown(container)).toBe('/a-400.webp');
    expect(fetched).toHaveLength(0); // nothing until the photo is in view
    showAll();
    await flush();
    expect(fetched.map((f) => [f.src, f.fetchPriority])).toEqual([['/a-900.webp', 'low']]);
    expect(shown(container)).toBe('/a-400.webp'); // still downloading
    await act(async () => fetched[0]!.onload?.());
    await flush();
    expect(shown(container)).toBe('/a-900.webp');
  });

  it('fetches one sharper photo at a time', async () => {
    render(
      <>
        <Photo />
        <Photo srcSet="/b-400.webp 400w, /b-900.webp 900w" />
      </>,
    );
    showAll();
    await flush();
    // Both photos are in view, but the second waits for the first.
    expect(fetched.length).toBeLessThanOrEqual(1);
  });

  it('keeps the 400px file when it already covers the box on this screen', async () => {
    const { container } = render(<Photo width={112} />);
    showAll();
    await flush();
    expect(fetched).toHaveLength(0);
    expect(shown(container)).toBe('/a-400.webp');
  });

  it('fetches nothing sharper when the person asked to save data', async () => {
    Object.defineProperty(navigator, 'connection', {
      value: { saveData: true },
      configurable: true,
    });
    const { container } = render(<Photo />);
    showAll();
    await flush();
    expect(fetched).toHaveLength(0);
    expect(shown(container)).toBe('/a-400.webp');
  });

  it('gives up on a sharper photo that never arrives, and goes on with the next', async () => {
    render(
      <>
        <Photo />
        <Photo srcSet="/b-400.webp 400w, /b-900.webp 900w" />
      </>,
    );
    showAll();
    await flush();
    expect(fetched.map((f) => f.src)).toEqual(['/a-900.webp']);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SHARPER_PHOTO_TIMEOUT_MS);
    });
    await flush();
    expect(fetched.map((f) => f.src)).toEqual(['', '/b-900.webp']);
  });

  it('stops the download when its photo leaves the screen, and goes on with the next at once', async () => {
    const leaving = render(<Photo />);
    render(<Photo srcSet="/b-400.webp 400w, /b-900.webp 900w" />);
    showAll();
    await flush();
    expect(fetched.map((f) => f.src)).toEqual(['/a-900.webp']);
    leaving.unmount();
    await flush(); // far short of SHARPER_PHOTO_TIMEOUT_MS
    expect(fetched.map((f) => f.src)).toEqual(['', '/b-900.webp']);
  });

  it('keeps the 400px file when the sharper one fails to load', async () => {
    const { container } = render(<Photo />);
    showAll();
    await flush();
    await act(async () => fetched[0]!.onerror?.());
    await flush();
    expect(shown(container)).toBe('/a-400.webp');
  });
});
