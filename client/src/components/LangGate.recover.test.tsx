import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useEffectiveLang, useLang, useT } from '../lib/i18n';
import { logger } from '../lib/logger';
import { LangGate } from './LangGate';
import { LangSwitch } from './LangSwitch';

// The chunk is unreachable until a test says the connection is back.
const chunk = vi.hoisted(() => ({ offline: true }));
vi.mock('../i18n/hi', () => ({
  get default() {
    if (chunk.offline) throw new Error('offline');
    return { Save: 'सहेजें' };
  },
}));

// The shell (App) and a page's gate each ask for the language, as on the real screen.
function Shell() {
  return <p data-testid="shell">{useEffectiveLang(true).lang}</p>;
}
function Probe() {
  return <p>{useT()('Save')}</p>;
}

afterEach(() => {
  useLang.setState({ lang: 'en', failures: 0 });
  localStorage.clear();
  vi.restoreAllMocks();
});

// Review of the whole branch: after a failed load the switch still said Hindi, tapping it again did nothing, and the
// shell could stay English after the page recovered.
describe('recovering from a Hindi chunk that would not load', () => {
  it('asks the network once for both the shell and the page, and logs the failure once', async () => {
    const warn = vi.spyOn(logger, 'warn');
    useLang.setState({ lang: 'hi' });
    render(
      <>
        <Shell />
        <LangGate>
          <Probe />
        </LangGate>
      </>,
    );
    expect(await screen.findByText('Save')).toBeInTheDocument();
    expect(screen.getByTestId('shell')).toHaveTextContent('en');
    expect(warn).toHaveBeenCalledTimes(1);
    // Counted once too: a second failure, not the shell and the page each failing, is what offers the reload.
    expect(useLang.getState().failures).toBe(1);
  });

  it('tries again when the saved language is tapped, and the shell and the page come back together', async () => {
    useLang.setState({ lang: 'hi' });
    render(
      <>
        <Shell />
        <LangGate>
          <LangSwitch />
          <Probe />
        </LangGate>
      </>,
    );
    await screen.findByText('Save');

    chunk.offline = false;
    // Hindi is already the saved choice: this tap is the retry.
    fireEvent.click(screen.getByRole('button', { name: 'हिन्दी' }));
    expect(await screen.findByText('सहेजें')).toBeInTheDocument();
    expect(screen.getByTestId('shell')).toHaveTextContent('hi');
    // A load that worked clears the count, so the reload button goes away.
    expect(useLang.getState().failures).toBe(0);
  });
});
