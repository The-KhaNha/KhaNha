import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CATALOG_WAIT_MS, useLang, useT } from '../lib/i18n';
import { LangGate } from './LangGate';

const chunk = vi.hoisted(() => {
  let release: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { ready, release: () => release() };
});
vi.mock('../i18n/hi', async () => {
  await chunk.ready;
  return { default: { Save: 'सहेजें' } };
});

function Probe() {
  return <p>{useT()('Save')}</p>;
}

afterEach(() => {
  useLang.setState({ lang: 'en' });
  localStorage.clear();
});

describe('LangGate on a first visit with Hindi saved', () => {
  // CodeRabbit on #260: picking English, typing, then Hindi again before the chunk lands put the placeholder back and
  // threw the form away. Once a page has shown, a language change never unmounts it.
  it('never goes back to the placeholder once the page has shown', () => {
    useLang.setState({ lang: 'hi' });
    render(
      <LangGate>
        <Probe />
        <input aria-label="Note" />
      </LangGate>,
    );
    expect(screen.getByLabelText(/Loading/)).toBeInTheDocument();
    act(() => useLang.getState().setLang('en'));
    const note = screen.getByLabelText('Note');
    fireEvent.change(note, { target: { value: 'abc' } });
    act(() => useLang.getState().setLang('hi'));
    expect(screen.queryByLabelText(/Loading/)).toBeNull();
    expect(screen.getByLabelText('Note')).toBe(note);
    expect(note).toHaveValue('abc');
  });

  // CodeRabbit on #260: a chunk that neither arrives nor fails kept the board behind its placeholder, with the
  // language switch inside it. The wait is bounded; the page then shows in English and turns Hindi if it lands later.
  it('stops waiting after CATALOG_WAIT_MS and shows the page in English', () => {
    vi.useFakeTimers();
    try {
      useLang.setState({ lang: 'hi' });
      render(
        <LangGate>
          <Probe />
        </LangGate>,
      );
      expect(screen.getByLabelText(/Loading/)).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(CATALOG_WAIT_MS));
      expect(screen.queryByLabelText(/Loading/)).toBeNull();
      expect(screen.getByText('Save')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a loading placeholder, not English, until the chunk arrives, then the Hindi page', async () => {
    useLang.setState({ lang: 'hi' });
    const { container } = render(
      <LangGate>
        <Probe />
      </LangGate>,
    );
    expect(screen.getByLabelText(/Loading/)).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText('Save')).toBeNull();

    chunk.release();
    expect(await screen.findByText('सहेजें')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Loading/)).toBeNull();
    expect(container.querySelector('[lang="hi"]')).not.toBeNull();
  });
});
