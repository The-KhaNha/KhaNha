import { useEffect } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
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
const released = vi.hoisted(() => ({ calls: {} as Record<string, () => void> }));
vi.mock('../features/whatsapp/ChatThread', () => ({
  ChatThread: ({
    chatId,
    backTo,
    onReleased,
  }: {
    chatId: string;
    backTo?: string;
    onReleased: () => void;
  }) => {
    // As the real one: the answer comes back to the handler of the render the tap was on.
    released.calls[chatId] = onReleased;
    return (
      <>
        <p>Thread {chatId}</p>
        {backTo && <a href={backTo}>All chats</a>}
      </>
    );
  },
}));
vi.mock('../features/orders/StaffNewOrderNotice', () => ({
  StaffNewOrderNotice: ({ storeId }: { storeId: string }) => <p>Order watch {storeId}</p>,
}));
const brandsRead = vi.hoisted(() => ({ data: null, error: null, reload: () => {} }));
vi.mock('../features/manage/useManage', () => ({ useMyBrands: () => brandsRead }));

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
const go = { to: (_path: string) => {} };
const Where = () => {
  const navigate = useNavigate();
  useEffect(() => {
    go.to = (path) => void navigate(path);
  });
  return <output>{useLocation().pathname}</output>;
};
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

  it('keeps watching for new orders while the chats are open', () => {
    screenWidth(false);
    open('/staff/cafe/chats/c1');
    expect(screen.getByText('Order watch s1')).toBeInTheDocument();
  });

  it('after a hand-back, goes to the list only if that chat is still the open one', () => {
    screenWidth(true);
    open('/staff/cafe/chats/c1');
    const first = released.calls['c1']!;
    fireEvent.click(screen.getByRole('link', { name: /Ravi/ }));
    act(() => first());
    expect(screen.getByRole('status')).toHaveTextContent('/staff/cafe/chats/c2');
    act(() => released.calls['c2']!());
    expect(screen.getByRole('status')).toHaveTextContent(/\/chats$/);
  });

  it('does not pull someone back from the board after a late hand-back', () => {
    screenWidth(true);
    open('/staff/cafe/chats/c1');
    const first = released.calls['c1']!;
    act(() => go.to('/staff/cafe'));
    act(() => first());
    expect(screen.getByText('The board')).toBeInTheDocument();
  });

  it('while an owner’s stores load, a phone shows the header with Back and a loading state', () => {
    screenWidth(false);
    useAuthStore.setState({
      token: 't',
      user: { role: 'CUSTOMER', ownedBrands: ['b1'], memberships: [] } as never,
    });
    open('/staff/cafe/chats/c1');
    expect(screen.getByLabelText('Loading chats')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back' }).closest('header')).not.toHaveClass('sr-only');
  });
});
