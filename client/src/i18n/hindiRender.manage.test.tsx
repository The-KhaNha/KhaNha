import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { GoLive } from '../features/manage/GoLive';
import { ItemEditor } from '../features/manage/ItemEditor';
import { PushSheet } from '../features/manage/PushSheet';
import { ModifierGroupEditor } from '../features/manage/ModifierGroupEditor';
import { StockList } from '../features/stock/StockList';
import { LangContext, loadCatalog } from '../lib/i18n';
import { ManageTeamTab } from '../pages/ManageTeam';
import type { ManagedStore, User } from '../types/api';

/* The menu, stock, team and go-live screens in Hindi, with the real catalog (see hindiRender.test.tsx). */

vi.mock('../features/manage/usePhotoUpload', () => ({
  usePhotoUpload: () => ({
    status: 'idle',
    preview: null,
    uploadId: null,
    error: null,
    upload: vi.fn(),
    cancel: vi.fn(),
    retry: vi.fn(),
  }),
}));

const stock = vi.hoisted(() => {
  const item = (id: string, name: string, stockQuantity: number | null) => ({
    id,
    name,
    category: 'Snacks',
    description: '',
    price: 50,
    imageUrl: null,
    diet: null,
    isAvailable: stockQuantity !== 0,
    isEnabled: true,
    isPopular: false,
    sortOrder: 0,
    stockQuantity,
    archivedAt: null,
  });
  return { items: [item('a', 'Tea', 2), item('b', 'Water', null)], lowStockThreshold: 3 };
});
vi.mock('../services/stock', () => ({
  fetchStock: vi.fn().mockResolvedValue(stock),
  changeStock: vi.fn(),
  fetchStockMovements: vi.fn().mockResolvedValue([]),
}));

const team = vi.hoisted(() => ({
  members: [
    { id: 'm3', userId: 'u3', name: 'Sam Staff', email: 'sam@x.test', role: 'STAFF', joinedAt: '' },
  ],
  invites: [
    {
      id: 'i2',
      email: 'new@x.test',
      role: 'STAFF',
      expiresAt: '2026-12-01T00:00:00Z',
      createdAt: '',
    },
  ],
}));
vi.mock('../services/manage', () => ({
  fetchTeam: vi.fn().mockResolvedValue(team),
  createInvite: vi.fn(),
  revokeInvite: vi.fn(),
  removeMember: vi.fn(),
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

describe('the menu editors in Hindi', () => {
  it('words the item form, its diet choices and a price error in Hindi', () => {
    inHindi(
      <ItemEditor
        storeId="s1"
        item={null}
        categories={['Drinks']}
        onSave={async () => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'आइटम जोड़ें' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^नाम/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^कीमत \(₹\)/)).toBeInTheDocument();
    for (const diet of ['चिह्नित नहीं', 'वेज', 'अंडा', 'नॉन-वेज'])
      expect(screen.getByRole('button', { name: diet })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'फ़ोटो जोड़ें' })).toBeInTheDocument();
    expect(screen.getByLabelText('लोकप्रिय के रूप में दिखाएँ')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'आइटम जोड़ें' }));
    expect(screen.getByText('कीमत पूरे रुपये में लिखें।')).toBeInTheDocument();
  });

  it('words the choice form in Hindi, with a validation message', () => {
    inHindi(<ModifierGroupEditor group={null} onSave={async () => {}} onClose={() => {}} />);
    expect(screen.getByRole('dialog', { name: 'नया विकल्प' })).toBeInTheDocument();
    expect(screen.getByLabelText(/कम से कम चुनें/)).toBeInTheDocument();
    expect(screen.getByLabelText('ऑप्शन 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ऑप्शन जोड़ें' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/कम से कम चुनें/), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'विकल्प जोड़ें' }));
    expect(screen.getByText('पूरी संख्या लिखें।')).toBeInTheDocument();
  });
});

describe('go-live, stock and the team in Hindi', () => {
  const store = (status: ManagedStore['status']) =>
    ({ id: 's1', slug: 'north', name: 'North', status, isTemplate: false }) as ManagedStore;

  it('lists the go-live checks in Hindi and holds Publish', () => {
    inHindi(<GoLive store={store('DRAFT')} missing={['address']} onChanged={() => {}} />);
    const card = screen.getByRole('region', { name: 'लाइव करें' });
    expect(within(card).getByRole('link', { name: /एक पता: अभी ज़रूरी/ })).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /खुलने का समय: पूरा/ })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'प्रकाशित करें' })).toBeDisabled();
  });

  it('shows the live card with Unpublish in Hindi', () => {
    inHindi(<GoLive store={store('ACTIVE')} missing={[]} onChanged={() => {}} />);
    expect(screen.getByText('लाइव है।')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'प्रकाशन हटाएँ' })).toBeInTheDocument();
  });

  it('shows the stock rows, their state and their buttons in Hindi', async () => {
    inHindi(<StockList store={{ id: 's1', slug: 'cafe' }} />);
    expect(await screen.findByText('Tea')).toBeInTheDocument();
    const row = screen.getByText('Tea').closest('li')!;
    expect(within(row).getByText(/कम बचा है/)).toBeInTheDocument();
    expect(within(row).getByLabelText('Tea: 2 बचे')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'तय करें' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'खत्म है' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Tea एक कम' })).toBeInTheDocument();
    expect(screen.getByLabelText('Water: गिना नहीं जाता')).toBeInTheDocument();
  });

  it('shows the team, the invite form and the remove question in Hindi, names left as they are', async () => {
    const owner = {
      id: 'me',
      role: 'CUSTOMER',
      memberships: [],
      ownedBrands: [{ id: 'b1', name: 'B', slug: 'b' }],
    } as unknown as User;
    inHindi(
      <ManageTeamTab
        store={{ id: 's1', brand: { id: 'b1', name: 'B', slug: 'b' } }}
        user={owner}
      />,
    );
    expect(await screen.findByText('Sam Staff')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'किसी को आमंत्रित करें' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'खुले आमंत्रण' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'आमंत्रण लिंक बनाएँ' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^ईमेल/), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'आमंत्रण लिंक बनाएँ' }));
    expect(screen.getByText('यह ईमेल पता सही नहीं लगता।')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sam Staff हटाएँ' }));
    expect(screen.getByText('टीम से हटाएँ?')).toBeInTheDocument();
    expect(
      screen.getByText('Sam Staff की इस स्टोर तक पहुँच तुरंत खत्म हो जाएगी।'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'रहने दें' })).toBeInTheDocument();
  });
});

describe('the editors drawn outside the page', () => {
  it.each([
    [
      'the item form',
      <ItemEditor
        key="i"
        storeId="s1"
        item={null}
        categories={[]}
        onSave={async () => {}}
        onClose={() => {}}
      />,
    ],
    [
      'the choice form',
      <ModifierGroupEditor key="m" group={null} onSave={async () => {}} onClose={() => {}} />,
    ],
    [
      'the push sheet',
      <PushSheet
        key="p"
        brandId="b1"
        item={
          {
            id: 'i1',
            name: 'Tea',
            category: 'Drinks',
            price: 10,
            description: '',
            imageUrl: null,
            diet: null,
          } as unknown as Parameters<typeof PushSheet>[0]['item']
        }
        branches={[]}
        onClose={() => {}}
      />,
    ],
  ])('%s is marked lang="hi" in Hindi', (_name, dialog) => {
    inHindi(dialog);
    expect(screen.getByRole('dialog').closest('[lang="hi"]')).not.toBeNull();
  });
});
