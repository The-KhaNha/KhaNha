import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/api';
import type { WhatsAppChat, WhatsAppChatPreview } from '../../types/api';
import { ChatList } from './ChatList';
import { useChatList, type useChats } from './useChats';

const svc = vi.hoisted(() => ({ fetchChats: vi.fn(), fetchChatThread: vi.fn() }));
vi.mock('../../services/whatsapp', () => svc);

const hours = (n: number) => new Date(Date.now() + n * 60 * 60 * 1000).toISOString();
const chat = (over: Partial<WhatsAppChat> = {}): WhatsAppChat => ({
  id: 'c1',
  customerName: 'Asha',
  orderId: null,
  orderToken: null,
  mode: 'STAFF',
  lastInboundAt: hours(-1),
  handedOverAt: hours(-1),
  windowClosesAt: hours(23),
  lastMessage: null,
  ...over,
});
const last = (over: Partial<WhatsAppChatPreview>): WhatsAppChatPreview => ({
  body: 'hello',
  at: hours(-1),
  direction: 'IN',
  fromBot: false,
  kind: 'text',
  ...over,
});
const read = (over: Partial<ReturnType<typeof useChats>> = {}) =>
  ({
    data: { inbox: true, chats: [chat()], nextCursor: null },
    isLoading: false,
    error: null,
    updatedAt: 1,
    reload: vi.fn(),
    mutate: vi.fn(),
    ...over,
  }) as ReturnType<typeof useChats>;
const page = (chats: WhatsAppChat[], nextCursor: string | null = null) =>
  read({ data: { inbox: true, chats, nextCursor } });

function Harness({ chats, selected }: { chats: ReturnType<typeof useChats>; selected?: string }) {
  const list = useChatList('s1', chats);
  return <ChatList chats={chats} list={list} base="/staff/cafe/chats" selectedId={selected} />;
}
const el = (chats: ReturnType<typeof useChats>, selected?: string) => (
  <MemoryRouter>
    <Harness chats={chats} selected={selected} />
  </MemoryRouter>
);
const row = (name: RegExp) => screen.getByRole('link', { name });

beforeEach(() => vi.resetAllMocks());

describe('ChatList', () => {
  it('names each chat with its state, token and link, marks the open one, never a number', () => {
    render(
      el(
        page([
          chat({ orderToken: 'A12' }),
          chat({ id: 'c2', customerName: null, mode: 'BOT' }),
          chat({ id: 'c3', customerName: 'Ravi', windowClosesAt: hours(-1) }),
        ]),
        'c2',
      ),
    );
    expect(within(row(/Asha/)).getByText('With you')).toBeInTheDocument();
    expect(within(row(/Asha/)).getByText('Order A12')).toBeInTheDocument();
    expect(row(/Asha/)).toHaveAttribute('href', '/staff/cafe/chats/c1');
    expect(within(row(/WhatsApp customer/)).getByText('With the bot')).toBeInTheDocument();
    expect(row(/WhatsApp customer/)).toHaveAttribute('aria-current', 'page');
    expect(within(row(/Ravi/)).getByText('Closed')).toBeInTheDocument();
    expect(row(/Ravi/)).not.toHaveAttribute('aria-current');
  });

  it('previews the last message: the bot marked, a kind named, a tap as its label', () => {
    render(
      el(
        page([
          chat({ lastMessage: last({ body: 'Welcome', direction: 'OUT', fromBot: true }) }),
          chat({ id: 'c2', lastMessage: last({ body: 'audio', kind: 'other' }) }),
          chat({ id: 'c3', lastMessage: last({ body: 'Message the café', kind: 'tap' }) }),
        ]),
      ),
    );
    expect(screen.getByText('Bot: Welcome')).toBeInTheDocument();
    expect(screen.getByText('Voice message')).toBeInTheDocument();
    expect(screen.queryByText('audio')).not.toBeInTheDocument();
    expect(screen.getByText('Message the café')).toBeInTheDocument();
  });

  it('tells the thread it was opened from the list, except beside it', () => {
    const State = () => <output>{JSON.stringify(useLocation().state)}</output>;
    const chats = page([chat()]);
    render(
      <MemoryRouter>
        <Harness chats={chats} />
        <State />
      </MemoryRouter>,
    );
    fireEvent.click(row(/Asha/));
    expect(screen.getByText('{"fromList":true}')).toBeInTheDocument();
  });

  it('loads older pages by the cursor, keeping one row per chat', async () => {
    svc.fetchChats.mockResolvedValue({
      inbox: true,
      chats: [
        chat({ lastInboundAt: hours(-5) }),
        chat({ id: 'c9', customerName: 'Old', mode: 'BOT', lastInboundAt: hours(-9) }),
      ],
      nextCursor: null,
    });
    render(el(page([chat()], 'cur_1')));
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('link', { name: /Old/ })).toBeInTheDocument();
    expect(svc.fetchChats).toHaveBeenCalledWith('s1', 'cur_1');
    expect(screen.getAllByRole('link', { name: /Asha/ })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('a failed older page says so and retries', async () => {
    svc.fetchChats.mockRejectedValue(new ApiError(0, 'UNREACHABLE', 'offline'));
    render(el(page([chat()], 'cur_1')));
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    const retry = await screen.findByRole('button', { name: /try again/i });
    expect(screen.getByRole('alert').querySelector('.lucide-wifi-off')).toBeInTheDocument();
    fireEvent.click(retry);
    expect(svc.fetchChats).toHaveBeenCalledTimes(2);
  });

  it('a kept chat pushed off the first page stays; one the staff no longer have reads as the bot', () => {
    const { rerender } = render(el(page([chat({ lastInboundAt: hours(-2) })])));
    rerender(el(page([chat({ id: 'c2', customerName: 'New', mode: 'BOT' })])));
    expect(within(row(/Asha/)).getByText('With the bot')).toBeInTheDocument();
    expect(row(/New/)).toBeInTheDocument();
  });

  it('after a pause that skipped chats, pages again from the new first page', async () => {
    svc.fetchChats.mockResolvedValue({ inbox: true, chats: [], nextCursor: null });
    const { rerender } = render(el(page([chat({ lastInboundAt: hours(-9) })], 'cur_1')));
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument(),
    );
    const at = hours(-2);
    // A staff chat the first page adds from long ago is no sign of overlap.
    const added = chat({ id: 'c3', customerName: 'Ravi', lastInboundAt: hours(-20) });
    const fresh = chat({ id: 'c2', customerName: 'New', lastInboundAt: at });
    rerender(el(page([fresh, added], `${at}_c2`)));
    expect(screen.queryByRole('link', { name: /Asha/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(svc.fetchChats).toHaveBeenLastCalledWith('s1', `${at}_c2`);
  });

  it('with as many staff chats as the first page adds, one missing from it keeps its mode', () => {
    const { rerender } = render(el(page([chat()])));
    const others = Array.from({ length: 100 }, (_, i) =>
      chat({ id: `s${i}`, customerName: `Other ${i}` }),
    );
    rerender(el(page(others)));
    expect(within(row(/Asha/)).getByText('With you')).toBeInTheDocument();
  });

  it('says when there are none, shows loading rows, and offers a retry when the list fails', () => {
    const { rerender } = render(el(page([])));
    expect(screen.getByText('No chats yet')).toBeInTheDocument();
    rerender(el(read({ data: null, isLoading: true })));
    expect(screen.getByLabelText('Loading chats')).toBeInTheDocument();
    const reload = vi.fn();
    rerender(el(read({ data: null, error: new ApiError(0, 'NETWORK_ERROR', 'offline'), reload })));
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(reload).toHaveBeenCalled();
  });

  it('keeps the loaded list when its poll fails, with a notice and a retry', () => {
    const reload = vi.fn();
    render(el(read({ error: new ApiError(0, 'UNREACHABLE', 'offline'), reload })));
    expect(row(/Asha/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(reload).toHaveBeenCalled();
  });
});
