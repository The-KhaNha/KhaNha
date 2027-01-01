import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../features/auth/authStore';
import { StaffChatsPage } from './StaffChats';

const TWO_PANES = '(min-width: 48rem)';

const chats = vi.hoisted(() => ({
  data: { inbox: true, chats: [] as unknown[], nextCursor: null },
  isLoading: false,
  error: null,
  reload: vi.fn(),
}));
vi.mock('../features/whatsapp/useChats', () => ({
  useChats: () => chats,
  useChatList: () => ({ chats: chats.data.chats, hasMore: false }),
}));
vi.mock('../features/whatsapp/ChatThread', () => ({
  ChatThread: ({ chatId, backTo }: { chatId: string; backTo?: string }) => (
    <>
      <p>Thread {chatId}</p>
      {backTo && <a href={backTo}>All chats</a>}
    </>
  ),
}));

const chat = (id: string, customerName: string) => ({
  id,
  customerName,
  mode: 'STAFF',
  orderToken: null,
  lastInboundAt: new Date().toISOString(),
  windowClosesAt: new Date(Date.now() + 3_600_000).toISOString(),
  lastMessage: null,
});
const screenWidth = (wide: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide && query === TWO_PANES,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
const Where = () => <output>{useLocation().pathname}</output>;
const open = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/staff/:storeSlug/chats/:chatId?" element={<StaffChatsPage />} />
        <Route path="/staff/:storeSlug" element={<p>The board</p>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );

beforeEach(() => {
  chats.data = { inbox: true, chats: [chat('c1', 'Asha'), chat('c2', 'Ravi')], nextCursor: null };
  useAuthStore.setState({
    token: 't',
    user: {
      role: 'CUSTOMER',
      ownedBrands: [],
      memberships: [{ storeId: 's1', storeSlug: 'cafe', storeName: 'Cafe', role: 'STAFF' }],
    } as never,
  });
});

describe('StaffChatsPage', () => {
  it('on a wide screen keeps the list beside the thread and switches chats', () => {
    screenWidth(true);
    open('/staff/cafe/chats');
    expect(screen.getByText('Pick a chat to read it')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /Asha/ }));
    expect(screen.getByText('Thread c1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /Ravi/ }));
    expect(screen.getByText('Thread c2')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Asha/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'All chats' })).not.toBeInTheDocument();
  });

  it('on a phone shows one pane: the list, then the thread with a way back', () => {
    screenWidth(false);
    open('/staff/cafe/chats');
    expect(screen.queryByText('Pick a chat to read it')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /Asha/ }));
    expect(screen.getByText('Thread c1')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Ravi/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All chats' })).toHaveAttribute(
      'href',
      '/staff/cafe/chats',
    );
  });

  it('says when the inbox is off', () => {
    screenWidth(false);
    chats.data = { inbox: false, chats: [], nextCursor: null };
    open('/staff/cafe/chats');
    expect(screen.getByText('The WhatsApp inbox is off')).toBeInTheDocument();
  });

  it('sends someone with no role at this store to the board, which decides', () => {
    screenWidth(false);
    open('/staff/other/chats');
    expect(screen.getByText('The board')).toBeInTheDocument();
  });
});
