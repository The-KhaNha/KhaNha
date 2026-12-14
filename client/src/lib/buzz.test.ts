import { afterEach, describe, expect, it, vi } from 'vitest';
import { buzz } from './buzz';

const sources = import.meta.glob(['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

function stubNavigator(hasBeenActive: boolean | undefined) {
  const vibrate = vi.fn(() => true);
  vi.stubGlobal('navigator', {
    vibrate,
    userActivation: hasBeenActive === undefined ? undefined : { hasBeenActive },
  });
  return vibrate;
}

afterEach(() => vi.unstubAllGlobals());

describe('buzz', () => {
  it('stays still before the person has tapped the page (Chrome would log an error)', () => {
    const vibrate = stubNavigator(false);
    buzz([40, 60, 40]);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('vibrates once the page has been tapped', () => {
    const vibrate = stubNavigator(true);
    buzz([40, 60, 40]);
    expect(vibrate).toHaveBeenCalledWith([40, 60, 40]);
  });

  it('still vibrates where the browser does not report user activation', () => {
    const vibrate = stubNavigator(undefined);
    buzz(200);
    expect(vibrate).toHaveBeenCalledWith(200);
  });

  it('is the only caller of navigator.vibrate in client/src', () => {
    const hits = Object.entries(sources)
      .filter(([file, text]) => !file.endsWith('/lib/buzz.ts') && /navigator\.vibrate/.test(text))
      .map(([file]) => file);
    expect(hits, 'call buzz() from lib/buzz.ts').toEqual([]);
  });
});
