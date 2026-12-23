import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLang, useT } from '../lib/i18n';
import { LangGate } from './LangGate';
import { LangSwitch } from './LangSwitch';

// The chunk never loads: a browser that keeps a failed import cached fails every retry the same way.
vi.mock('../i18n/hi', () => {
  throw new Error('offline');
});
const reloadPage = vi.hoisted(() => vi.fn());
vi.mock('../lib/reloadPage', () => ({ reloadPage }));

function Probe() {
  return <p>{useT()('Save')}</p>;
}

afterEach(() => {
  useLang.setState({ lang: 'en', failures: 0 });
  localStorage.clear();
  reloadPage.mockClear();
});

// CodeRabbit on #260: retrying the same module URL can never succeed in a browser that cached the failure, and the
// screen then stays English for good. The first failure keeps the ordinary retry; a second one offers a reload.
describe('LangGate when the Hindi chunk fails again on a retry', () => {
  it('offers a page reload only after a retry has failed, and keeps the saved choice through it', async () => {
    useLang.setState({ lang: 'hi' });
    render(
      <LangGate>
        <LangSwitch />
        <Probe />
      </LangGate>,
    );
    // The first load failed: English, and only the ordinary retry (tapping Hindi).
    expect(await screen.findByText('Save')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reload the page/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'हिन्दी' }));
    const reload = await screen.findByRole('button', { name: /Reload the page/ });
    expect(screen.getByText('Save')).toBeInTheDocument();

    fireEvent.click(reload);
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(useLang.getState().lang).toBe('hi');
    expect(JSON.parse(localStorage.getItem('khanha_lang') ?? '{}')).toMatchObject({
      state: { lang: 'hi' },
    });
  });
});
