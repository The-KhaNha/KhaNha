import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { OrderDetailSheet } from '../features/orders/OrderDetailSheet';
import { PauseControl } from '../features/orders/PauseControl';
import { StaffBoard } from '../features/orders/StaffBoard';
import { StaffFilters } from '../features/orders/StaffFilters';
import { StaffHeader } from '../features/orders/StaffHeader';
import { OrderTimeline } from '../features/orders/OrderTimeline';
import { STAFF_FILTERS } from '../features/orders/orderStatus';
import { LangContext, loadCatalog } from '../lib/i18n';
import { makeOrder } from '../test/orderFixture';

/*
 * Whole screens of the staff section rendered in Hindi with the real catalog: the other tests prove English, the
 * coverage test proves every text has an entry, this proves the screens actually show them.
 */

vi.mock('../services/orders', () => ({
  fetchStoreOrder: vi.fn().mockResolvedValue({ timeline: [] }),
  revealCustomerPhone: vi.fn(),
}));

// jsdom has none; the filter row's edge fades use it.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

beforeAll(async () => {
  expect(await loadCatalog('hi')).toBe(true);
});

const inHindi = (ui: ReactElement) =>
  render(
    <MemoryRouter>
      <LangContext.Provider value="hi">{ui}</LangContext.Provider>
    </MemoryRouter>,
  );

describe('the staff board in Hindi', () => {
  const board = (orders = [makeOrder({ status: 'PLACED', payment: null })]) => (
    <StaffBoard
      orders={orders}
      visible={orders}
      isLoading={false}
      error={null}
      filter={STAFF_FILTERS[0]!}
      pendingIds={new Set()}
      actionErrors={{}}
      freshIds={new Set()}
      leavingIds={new Set()}
      onRetry={() => {}}
      onShowAll={() => {}}
      onChangeStatus={() => {}}
      now={Date.parse('2026-12-02T10:30:00.000Z')}
    />
  );

  it('shows a ticket with its status, total, actions and age in Hindi, and no English button text', () => {
    inHindi(board());
    const card = screen.getByRole('article');
    expect(within(card).getByText('प्राप्त')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'बनाना शुरू करें' })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'ऑर्डर रद्द करें' })).toBeInTheDocument();
    expect(within(card).getByText('वसूलना है')).toBeInTheDocument();
    expect(within(card).getByText(/30 मिनट पहले/)).toBeInTheDocument();
    expect(card.textContent).not.toMatch(/Start Preparing|Cancel order|ago|To collect/);
    // Data stays as entered: the customer's name and the item.
    expect(within(card).getByText('Anishka')).toBeInTheDocument();
    expect(within(card).getByText(/Cold Coffee/)).toBeInTheDocument();
  });

  it('opens a ticket by an accessible name that carries the token in Hindi', () => {
    inHindi(
      <StaffBoard
        orders={[makeOrder({ status: 'PLACED', payment: null })]}
        visible={[makeOrder({ status: 'PLACED', payment: null })]}
        isLoading={false}
        error={null}
        filter={STAFF_FILTERS[0]!}
        pendingIds={new Set()}
        actionErrors={{}}
        freshIds={new Set()}
        leavingIds={new Set()}
        onRetry={() => {}}
        onShowAll={() => {}}
        onChangeStatus={() => {}}
        onOpen={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'ऑर्डर A-017 खोलें' })).toBeInTheDocument();
  });

  it('words the empty board, and the empty search, in Hindi', () => {
    const { unmount } = inHindi(board([]));
    expect(screen.getByText('अभी कोई ऑर्डर नहीं है।')).toBeInTheDocument();
    expect(
      screen.getByText('ग्राहकों के ऑर्डर देते ही नए ऑर्डर यहाँ अपने-आप दिखेंगे।'),
    ).toBeInTheDocument();
    unmount();
    inHindi(
      <StaffBoard
        orders={[]}
        visible={[]}
        isLoading={false}
        error={null}
        filter={STAFF_FILTERS[2]!}
        pendingIds={new Set()}
        actionErrors={{}}
        freshIds={new Set()}
        leavingIds={new Set()}
        onRetry={() => {}}
        onShowAll={() => {}}
        onChangeStatus={() => {}}
      />,
    );
    // The filter's own name is Hindi inside the sentence: it is the text on the tab.
    expect(screen.getByText('अभी “बन रहा है” में कुछ नहीं है।')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'सभी ऑर्डर दिखाएँ' })).toBeInTheDocument();
  });

  it('names the filter tabs in Hindi and keeps the counts as digits', () => {
    inHindi(
      <StaffFilters
        value="ALL"
        counts={{ ALL: 4, NEW: 2, PREPARING: 1, READY: 1, COLLECTED: 0 }}
        onChange={() => {}}
      />,
    );
    const group = screen.getByRole('group', { name: 'ऑर्डर फ़िल्टर करें' });
    for (const label of ['सभी', 'नए', 'बन रहा है', 'तैयार', 'पूरे हुए'])
      expect(within(group).getByRole('button', { name: new RegExp(`^${label}`) })).toBeVisible();
    expect(within(group).getByRole('button', { name: /^नए\s*2$/ })).toBeInTheDocument();
  });

  it('puts the header status line, sign-out and profile in Hindi', () => {
    inHindi(
      <StaffHeader
        storeName="Campus Cafe"
        updatedAt={Date.now() - 125_000}
        offline={false}
        onLogout={() => {}}
      />,
    );
    expect(screen.getByText(/अपडेट: 2 मिनट पहले/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'लॉग आउट' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'प्रोफ़ाइल' })).toBeInTheDocument();
    expect(screen.getByText(/स्टाफ/)).toBeInTheDocument();
  });

  it('writes the order history in Hindi', () => {
    inHindi(
      <OrderTimeline
        audience="staff"
        entries={[
          { type: 'placed', at: '2026-12-02T10:00:00.000Z', by: 'system' },
          { type: 'ready', at: '2026-12-02T10:10:00.000Z', by: 'Asha' },
        ]}
      />,
    );
    expect(screen.getByText('प्राप्त')).toBeInTheDocument();
    expect(screen.getByText('पिकअप के लिए तैयार')).toBeInTheDocument();
    // The member's name is data, not translated.
    expect(screen.getByText(/Asha/)).toBeInTheDocument();
  });
});

describe('the order sheet and the pause control in Hindi', () => {
  it('shows the sheet with its actions, total and history heading in Hindi', async () => {
    inHindi(
      <OrderDetailSheet
        storeId="s1"
        order={makeOrder({ status: 'PREPARING' })}
        pending={false}
        offline={false}
        onChangeStatus={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'तैयार है' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ऑर्डर रद्द करें' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'कॉल करें' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'इतिहास' })).toBeInTheDocument();
    expect(screen.getByText('कुल')).toBeInTheDocument();
    expect(await screen.findByText('प्राप्त')).toBeInTheDocument();
  });

  it("opens the pause choices in Hindi and leaves the customers' outage message as written", () => {
    inHindi(<PauseControl outage storeId="s1" mutate={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'ऑनलाइन ऑर्डर रोकें' }));
    expect(screen.getByRole('group', { name: 'नए ऑर्डर इतनी देर रोकें' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '15 मिनट' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'जब तक मैं फिर शुरू न करूँ' })).toBeInTheDocument();
    expect(screen.getByLabelText(/ग्राहकों के लिए संदेश/)).toHaveValue(
      'Taking orders in person only for now',
    );
  });
});
