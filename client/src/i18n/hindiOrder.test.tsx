import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { LangContext, loadCatalog } from '../lib/i18n';
import { makeOrder } from '../test/orderFixture';
import type { User } from '../types/api';

/*
 * A sentence with a value is one key with a placeholder, so Hindi can put the value where its grammar wants it. Built
 * from two pieces ("Collect" beside a price) it could only follow the English order.
 */

const api = vi.hoisted(() => ({ verifyPickup: vi.fn(), fetchTeam: vi.fn() }));
vi.mock('../services/orders', () => ({ verifyPickup: api.verifyPickup, collectOrder: vi.fn() }));
vi.mock('../services/manage', () => ({
  fetchTeam: api.fetchTeam,
  createInvite: vi.fn(),
  revokeInvite: vi.fn(),
  removeMember: vi.fn(),
}));
vi.mock('../lib/useBackToClose', () => ({ useBackToClose: () => {} }));
vi.mock('../features/orders/useQrScanner', () => ({
  useQrScanner: () => ({ videoRef: { current: null }, scanning: false }),
}));

const { VerifyPickup } = await import('../features/orders/VerifyPickup');
const { ManageTeamTab } = await import('../pages/ManageTeam');

beforeAll(async () => {
  expect(await loadCatalog('hi')).toBe(true);
});

const inHindi = (ui: React.ReactElement) =>
  render(
    <MemoryRouter>
      <LangContext.Provider value="hi">{ui}</LangContext.Provider>
    </MemoryRouter>,
  );

describe('word order in Hindi', () => {
  it('puts the amount to collect before the verb: "₹240 वसूलें"', async () => {
    const order = makeOrder();
    api.verifyPickup.mockResolvedValue([order]);
    inHindi(<VerifyPickup storeId="s1" order={order} onClose={() => {}} onCollected={() => {}} />);
    fireEvent.change(screen.getByLabelText(/6 अंकों|6-digit/), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'कोड जाँचें' }));
    expect(await screen.findByText(/वसूलें/)).toHaveTextContent(/^₹240 वसूलें$/);
  });

  it('puts the time an invite ends before the verb: "… को समाप्त होगा"', async () => {
    api.fetchTeam.mockResolvedValue({
      members: [],
      invites: [
        {
          id: 'i2',
          email: 'new@x.test',
          role: 'STAFF',
          expiresAt: '2026-12-01T00:00:00Z',
          createdAt: '',
        },
      ],
    });
    const store = { id: 's1', brand: { id: 'b1', name: 'B', slug: 'b' } };
    const owner = {
      id: 'me',
      role: 'CUSTOMER',
      memberships: [],
      ownedBrands: [store.brand],
    } as unknown as User;
    inHindi(<ManageTeamTab store={store} user={owner} />);
    const row = (await screen.findByText(/को समाप्त होगा/)).textContent ?? '';
    expect(row).toMatch(/^स्टाफ · .*\d.* को समाप्त होगा$/);
  });
});
