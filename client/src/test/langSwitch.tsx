import { render, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { expect } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import hi from '../i18n/hi';
import { LangContext, interpolate, type Lang, type Vars } from '../lib/i18n';

/**
 * Mounts `ui` once, in English, and hands back `speak(lang)`: the same tree, with its state, in another language,
 * which is what LangGate does when staff tap the switch. A text a component kept from before the switch shows here.
 */
export function mountSwitchable(ui: ReactElement) {
  const tree = (lang: Lang) => (
    <MemoryRouter>
      <LangContext.Provider value={lang}>{ui}</LangContext.Provider>
    </MemoryRouter>
  );
  const view = render(tree('en'));
  return { ...view, speak: (lang: Lang) => view.rerender(tree(lang)) };
}

/**
 * English now; the Hindi of the same message after the switch; English again. `shown` finds the element that holds
 * the message, `key` is its English text (a `{placeholder}` is filled from `vars` in both languages).
 */
export async function followsTheSwitch(
  view: ReturnType<typeof mountSwitchable>,
  shown: () => HTMLElement,
  key: string,
  vars?: Vars,
) {
  const english = interpolate(key, vars);
  const hindi = interpolate(hi[key] ?? '', vars);
  expect(hindi, `no Hindi for "${key}"`).not.toBe('');
  expect(shown()).toHaveTextContent(english);
  view.speak('hi');
  await waitFor(() => expect(shown()).toHaveTextContent(hindi));
  expect(shown()).not.toHaveTextContent(english);
  view.speak('en');
  await waitFor(() => expect(shown()).toHaveTextContent(english));
}
