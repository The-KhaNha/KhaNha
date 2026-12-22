import { fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ExceptionList } from '../features/manage/ExceptionList';
import { OpenBranch } from '../features/manage/OpenBranch';
import { WeekGrid } from '../features/manage/WeekGrid';
import { weekFromHours } from '../features/manage/hoursRules';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { ErrorState } from '../components/ErrorState';
import { PageBoundary } from '../components/PageBoundary';
import { AUTO_RELOAD_KEY } from '../lib/reloadPage';
import { NotFoundPage } from '../pages/NotFound';
import { fieldErrorsOf } from '../features/manage/storeProfileRules';
import { OrderDetailSheet } from '../features/orders/OrderDetailSheet';
import { PauseControl } from '../features/orders/PauseControl';
import { VerifyPickup } from '../features/orders/VerifyPickup';
import { StaffBoard } from '../features/orders/StaffBoard';
import { StaffFilters } from '../features/orders/StaffFilters';
import { StaffHeader } from '../features/orders/StaffHeader';
import { OrderTimeline } from '../features/orders/OrderTimeline';
import { STAFF_FILTERS } from '../features/orders/orderStatus';
import { LangContext, loadCatalog, useT } from '../lib/i18n';
import { ApiError } from '../services/api';
import { ManageSettingsTab } from '../pages/ManageSettings';
import { makeOrder } from '../test/orderFixture';

/*
 * Whole screens of the staff section rendered in Hindi with the real catalog: the other tests prove English, the
 * coverage test proves every text has an entry, this proves the screens actually show them.
 */

const settings = vi.hoisted(() => ({
  maxQuantityPerItem: 10,
  lowStockThreshold: 5,
  staffOrderListLimit: 100,
  lastOrderMinutesBeforeClose: 0,
  etaBaseMinutes: 15,
  etaExtraItemMinutes: 1,
  etaParallelOrders: 2,
  etaQueueMinutes: 3,
  etaBufferMinutes: 3,
  etaMaxMinutes: 90,
  prepGroupMinutes: 5,
  pickupWindowMinutes: 30,
}));
vi.mock('../services/manage', () => ({
  fetchStoreSettings: vi.fn().mockResolvedValue(settings),
  updateStoreSettings: vi.fn(),
}));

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

// The camera is not under test here.
vi.mock('../features/orders/useQrScanner', () => ({
  useQrScanner: () => ({ videoRef: { current: null }, scanning: false }),
}));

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
    expect(screen.getByText('ग्राहकों के ऑर्डर देते ही नए ऑर्डर यहाँ अपने-आप दिखेंगे।')).toBeInTheDocument();
    unmount();
    inHindi(
      <StaffBoard
        orders={[]}
        visible={[]}
        isLoading={false}
        error={null}
        filter={STAFF_FILTERS.find((f) => f.key === 'PREPARING')!}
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
        counts={{ ALL: 4, ACCEPT: 0, NEW: 2, PREPARING: 1, READY: 1, COLLECTED: 0 }}
        onChange={() => {}}
      />,
    );
    const group = screen.getByRole('group', { name: 'ऑर्डर फ़िल्टर करें' });
    for (const label of ['सभी', 'नए', 'बन रहा है', 'तैयार', 'हो गया'])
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
          { type: 'collected', at: '2026-12-02T10:12:00.000Z', by: 'customer' },
        ]}
      />,
    );
    expect(screen.getByText('प्राप्त')).toBeInTheDocument();
    expect(screen.getByText('पिकअप के लिए तैयार')).toBeInTheDocument();
    // The member's name is data, not translated.
    expect(screen.getByText(/Asha/)).toBeInTheDocument();
    // The server's fixed word for the customer is translated, unlike a person's name.
    expect(screen.getByText(/ग्राहक/)).toBeInTheDocument();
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

describe('the opening hours in Hindi', () => {
  const week = weekFromHours([{ dayOfWeek: 1, opensAt: '09:00', closesAt: '17:00' }]);

  it('names each day, the closed days and the time pickers in Hindi', () => {
    inHindi(<WeekGrid week={week} onChange={() => {}} />);
    expect(screen.getByRole('listitem', { name: 'सोमवार' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^सोमवार खुलने का समय/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^सोमवार बंद होने का समय/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'समय स्लॉट जोड़ें, सोमवार' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'यह समय दूसरे दिनों में कॉपी करें, सोमवार' }),
    ).toBeInTheDocument();
    expect(within(screen.getByRole('listitem', { name: 'मंगलवार' })).getByText('बंद')).toBeVisible();
    expect(screen.getByRole('button', { name: 'सोमवार का स्लॉट 1 हटाएँ' })).toBeInTheDocument();
  });

  it("words the special days in Hindi but prefills the customers' label in English", () => {
    inHindi(
      <ExceptionList
        busy={false}
        onAdd={async () => null}
        onRemove={() => {}}
        exceptions={[
          {
            id: 'e1',
            startsOn: '2026-12-25',
            endsOn: '2026-12-25',
            kind: 'CLOSED',
            opensAt: null,
            closesAt: null,
            label: 'Christmas',
          },
        ]}
      />,
    );
    expect(screen.getByRole('heading', { name: 'विशेष दिन' })).toBeInTheDocument();
    expect(screen.getByText(/2026-12-25 · बंद/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Christmas हटाएँ' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'बंद रहेगा …' }));
    expect(screen.getByLabelText('लेबल')).toHaveValue('Closed for ');
    expect(screen.getByRole('button', { name: 'विशेष दिन जोड़ें' })).toBeInTheDocument();
  });
});

describe('the store forms in Hindi', () => {
  it('shows the settings form, its hints and a validation message in Hindi', async () => {
    inHindi(<ManageSettingsTab storeId="s1" />);
    const field = await screen.findByLabelText(/कम स्टॉक की चेतावनी/);
    expect(screen.getByText('इंतज़ार का समय')).toBeInTheDocument();
    expect(screen.getByText(/पर ~.*दिखता है|आइटम के ऑर्डर पर/)).toBeInTheDocument();
    fireEvent.change(field, { target: { value: 'abc' } });
    expect(await screen.findByText('पूरी संख्या लिखें।')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'सहेजें' })).toBeDisabled();
  });

  it('shows the new-branch form and its length message in Hindi', () => {
    inHindi(<OpenBranch brandId="b1" onOpened={() => {}} onCancel={() => {}} />);
    expect(screen.getByRole('form', { name: 'ब्रांच खोलें' })).toBeInTheDocument();
    expect(screen.getByLabelText('ब्रांच का नाम')).toBeInTheDocument();
    expect(screen.getByLabelText(/वेब पता/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ब्रांच खोलें' }));
    expect(screen.getByText(/कम से कम \d+ अक्षर लिखें/)).toBeInTheDocument();
  });
});

describe('what the server says, in Hindi where it is a fixed sentence', () => {
  it('shows a known server message in Hindi through an error block', () => {
    inHindi(<ErrorState title="x" message="You do not have permission to do that." compact />);
    expect(screen.getByText('आपको यह करने की अनुमति नहीं है।')).toBeInTheDocument();
  });

  it('leaves a message the server built from the order itself as the server wrote it', () => {
    inHindi(<ErrorState title="x" message="Only 3 Tea left: you cannot remove more than that." />);
    expect(
      screen.getByText('Only 3 Tea left: you cannot remove more than that.'),
    ).toBeInTheDocument();
  });

  it('turns a field error from a refused save into Hindi, and keeps an unknown one as it came', () => {
    const { result } = renderHook(() => useT(), {
      wrapper: ({ children }) => <LangContext.Provider value="hi">{children}</LangContext.Provider>,
    });
    const known = new ApiError(
      409,
      'SLUG_TAKEN',
      'Another store already uses that web address. Choose another.',
      { field: 'slug' },
    );
    // The rule keeps the server's words; the screen draws them through t().
    const { slug } = fieldErrorsOf(known).fields;
    expect(slug).toBe('Another store already uses that web address. Choose another.');
    expect(result.current(slug ?? '')).toBe('किसी और स्टोर का वेब पता यही है। कोई दूसरा चुनें।');
    const other = new ApiError(400, 'VALIDATION_ERROR', 'maxQuantityPerItem must be at most 50', {
      field: 'maxQuantityPerItem',
    });
    const unknown = fieldErrorsOf(other).fields.maxQuantityPerItem ?? '';
    expect(result.current(unknown)).toBe('maxQuantityPerItem must be at most 50');
  });
});

// A dialog is drawn into document.body, outside the page's lang="hi" wrapper: it must carry the language itself, for
// screen readers and for the CSS that keeps Hindi type tight (index.css `:lang(hi)`).
describe('dialogs drawn outside the page', () => {
  it.each([
    [
      'a confirmation sheet',
      <ConfirmSheet
        key="c"
        title="x"
        text="y"
        confirmLabel="z"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    ],
    [
      'the pickup check',
      <VerifyPickup
        key="v"
        storeId="s1"
        order={makeOrder({ status: 'READY' })}
        onClose={() => {}}
        onCollected={() => {}}
      />,
    ],
  ])('%s is marked lang="hi" in Hindi and not in English', (_name, dialog) => {
    const { unmount } = inHindi(dialog);
    expect(screen.getByRole('dialog').closest('[lang="hi"]')).not.toBeNull();
    unmount();
    render(<MemoryRouter>{dialog}</MemoryRouter>);
    expect(screen.getByRole('dialog').closest('[lang]')).toBeNull();
  });
});

// Review of the whole branch: these staff-reachable screens were still English in Hindi mode, among them the bar a
// flaky connection puts up when the order sheet's chunk does not arrive.
describe('failure and not-found screens in Hindi', () => {
  const Broken = (): never => {
    throw new TypeError('Importing a module script failed.');
  };

  it('words the chunk-failed bar over the board, and the page-level block, in Hindi', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bar = inHindi(
      <PageBoundary scope="sheet" onDismiss={() => {}}>
        <Broken />
      </PageBoundary>,
    );
    expect(screen.getByText('यह लोड नहीं हुआ। अपना कनेक्शन जाँचें।')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'फिर कोशिश करें' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'बंद करें' })).toBeInTheDocument();
    bar.unmount();

    // The page-level block shows once the page has already reloaded itself (lib/reloadPage.ts); before that, a failed
    // page chunk reloads instead.
    sessionStorage.setItem(AUTO_RELOAD_KEY, String(Date.now()));
    inHindi(
      <PageBoundary>
        <Broken />
      </PageBoundary>,
    );
    expect(screen.getByRole('heading', { name: 'यह पेज लोड नहीं हुआ' })).toBeInTheDocument();
    expect(
      screen.getByText('हम सर्वर तक नहीं पहुँच सके। अपना कनेक्शन जाँचकर फिर कोशिश करें।'),
    ).toBeInTheDocument();
    sessionStorage.removeItem(AUTO_RELOAD_KEY);
  });

  it('words the not-found page in Hindi', () => {
    inHindi(<NotFoundPage />);
    expect(screen.getByRole('heading', { name: 'पेज नहीं मिला' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'होम पर जाएँ' })).toBeInTheDocument();
  });
});
